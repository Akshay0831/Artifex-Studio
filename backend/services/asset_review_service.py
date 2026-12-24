import base64
import binascii
import hashlib
import io
import time
from typing import Dict, Optional, Sequence, Tuple
from uuid import uuid4

import numpy as np
from PIL import Image, UnidentifiedImageError

from models.asset_pipeline_schemas import (
    AssetPipelineProjectStateV1,
    AssetSlotV1,
    CandidateDecisionRequestV1,
    CandidateRecordV1,
    CandidateValidationReportV1,
    CandidateValidationRequestV1,
    ChannelProfileV1,
    RigRecipeV1,
    ReviewStateV1,
    ValidationCheckV1,
    VariantSetV1,
)
from services.channel_mask_service import ChannelMaskError, channel_mask_service
from services.depth_normal_service import DepthNormalError, depth_normal_service
from services.exact_slot_service import ExactSlotError, exact_slot_service


class AssetReviewError(ValueError):
    def __init__(self, code: str, message: str, status_code: int = 422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class AssetReviewService:
    MAX_ASSET_BYTES = 8 * 1024 * 1024
    MAX_TOTAL_ASSET_BYTES = 24 * 1024 * 1024
    MAX_IMAGE_DIMENSION = 1024

    def validate_candidate(
        self,
        state: AssetPipelineProjectStateV1,
        request: CandidateValidationRequestV1,
        *,
        raw_assets: Optional[Dict[str, bytes]] = None,
    ) -> CandidateRecordV1:
        rig_recipe, channel_profile, variant_set = self._resolve_definitions(state)
        slot = next(
            (part for part in rig_recipe.parts if part.part_id == request.part_id),
            None,
        )
        if slot is None:
            raise AssetReviewError(
                "unknown_candidate_part",
                "Candidate part is not defined by the active rig recipe",
            )
        provider_recipe = next(
            (
                recipe
                for recipe in state.provider_recipes
                if recipe.recipe_id == request.provider_recipe_id
            ),
            None,
        )
        if provider_recipe is None:
            raise AssetReviewError(
                "unknown_provider_recipe",
                "Candidate provider recipe is not configured in this project",
            )
        if request.variant_id is not None and (
            variant_set is None
            or not any(
                variant.variant_id == request.variant_id
                for variant in variant_set.variants
            )
        ):
            raise AssetReviewError(
                "unknown_candidate_variant",
                "Candidate variant is not defined by the active variant set",
            )

        review_state = state.review_state
        existing = (
            next(
                (
                    candidate
                    for candidate in review_state.candidates
                    if candidate.candidate_id == request.candidate_id
                ),
                None,
            )
            if review_state is not None
            else None
        )
        if existing is not None:
            if (
                existing.part_id != request.part_id
                or existing.variant_id != request.variant_id
                or existing.provider_recipe_id != request.provider_recipe_id
            ):
                raise AssetReviewError(
                    "candidate_identity_conflict",
                    "Candidate identity cannot be reused for different content roles",
                    status_code=409,
                )
            if existing.status != "pending":
                raise AssetReviewError(
                    "candidate_decision_finalized",
                    "A reviewed candidate cannot be revalidated",
                    status_code=409,
                )

        if raw_assets is None:
            raw_assets = self._decode_payload(request)
        else:
            self._validate_raw_assets(raw_assets)
        checksum = self.candidate_checksum(raw_assets)
        images, image_errors = self._decode_images(raw_assets, slot.width, slot.height)
        checks = [
            ValidationCheckV1(
                check_id="candidate_configuration",
                status="passed",
                message="Part, variant, and provider recipe match the project configuration",
            ),
            self._validate_required_channels(
                request,
                slot,
                provider_recipe.channel_requirements,
                channel_profile,
            ),
            self._validate_slot_geometry(request, slot, images, image_errors),
            self._validate_color_masks(images, image_errors, channel_profile),
            self._validate_alpha_channel(images, image_errors, channel_profile),
            self._validate_depth_map(images, image_errors, channel_profile),
            self._validate_normal_map(images, image_errors, channel_profile),
        ]
        report = CandidateValidationReportV1(
            schema_version=1,
            candidate_checksum=checksum,
            result=(
                "failed"
                if any(check.status == "failed" for check in checks)
                else "passed"
            ),
            checks=checks,
        )
        return CandidateRecordV1(
            candidate_id=request.candidate_id,
            part_id=request.part_id,
            variant_id=request.variant_id,
            provider_recipe_id=request.provider_recipe_id,
            checksum=checksum,
            status="pending",
            validation_report=report,
        )

    def validate_candidate_content(
        self,
        state: AssetPipelineProjectStateV1,
        candidate_id: str,
        part_id: str,
        variant_id: Optional[str],
        provider_recipe_id: str,
        raw_assets: Dict[str, bytes],
    ) -> CandidateRecordV1:
        self._validate_raw_assets(raw_assets)
        request = CandidateValidationRequestV1.model_validate(
            {
                "schema_version": 1,
                "candidate_id": candidate_id,
                "part_id": part_id,
                "variant_id": variant_id,
                "provider_recipe_id": provider_recipe_id,
                "assets": {
                    role: base64.b64encode(data).decode("ascii")
                    for role, data in raw_assets.items()
                },
            }
        )
        return self.validate_candidate(
            state.model_copy(update={"review_state": None}),
            request,
            raw_assets=raw_assets,
        )

    def decode_candidate_assets(
        self, request: CandidateValidationRequestV1
    ) -> Dict[str, bytes]:
        return self._decode_payload(request)

    @staticmethod
    def add_candidate(
        review_state: Optional[ReviewStateV1],
        candidate: CandidateRecordV1,
    ) -> ReviewStateV1:
        if review_state is None:
            return ReviewStateV1(
                schema_version=1,
                review_id=f"review.{uuid4().hex}",
                candidates=[candidate],
            )
        candidates = [
            candidate
            if current.candidate_id == candidate.candidate_id
            else current
            for current in review_state.candidates
        ]
        if not any(
            current.candidate_id == candidate.candidate_id
            for current in review_state.candidates
        ):
            candidates.append(candidate)
        try:
            return ReviewStateV1(
                schema_version=1,
                review_id=review_state.review_id,
                candidates=candidates,
            )
        except ValueError as error:
            raise AssetReviewError(
                "review_state_invalid",
                "Candidate would exceed the review-state limits",
            ) from error

    @staticmethod
    def decide_candidate(
        review_state: Optional[ReviewStateV1],
        candidate_id: str,
        decision: CandidateDecisionRequestV1,
    ) -> ReviewStateV1:
        if review_state is None:
            raise AssetReviewError(
                "candidate_not_found",
                "Candidate does not exist in this project's review state",
                status_code=404,
            )
        candidate_index = next(
            (
                index
                for index, candidate in enumerate(review_state.candidates)
                if candidate.candidate_id == candidate_id
            ),
            None,
        )
        if candidate_index is None:
            raise AssetReviewError(
                "candidate_not_found",
                "Candidate does not exist in this project's review state",
                status_code=404,
            )
        candidate = review_state.candidates[candidate_index]
        if candidate.status != "pending":
            raise AssetReviewError(
                "candidate_decision_finalized",
                "Candidate has already received a final review decision",
                status_code=409,
            )
        if decision.action == "approve" and (
            candidate.validation_report is None
            or candidate.validation_report.result != "passed"
        ):
            raise AssetReviewError(
                "candidate_validation_failed",
                "Only candidates with a passing server validation report can be approved",
                status_code=409,
            )
        updated = candidate.model_copy(
            update={
                "status": "approved" if decision.action == "approve" else "rejected",
                "reason": decision.reason,
                "reviewed_at": time.time(),
            }
        )
        candidates = list(review_state.candidates)
        candidates[candidate_index] = updated
        return ReviewStateV1(
            schema_version=review_state.schema_version,
            review_id=review_state.review_id,
            candidates=candidates,
        )

    @staticmethod
    def _resolve_definitions(
        state: AssetPipelineProjectStateV1,
    ) -> Tuple[RigRecipeV1, ChannelProfileV1, Optional[VariantSetV1]]:
        if state.asset_pack is not None:
            rig_recipe = state.asset_pack.rig_recipe
            channel_profile = state.asset_pack.channel_profile
            variant_set = state.asset_pack.variant_set
        else:
            rig_recipe = state.rig_recipe
            channel_profile = state.channel_profile
            variant_set = state.variant_set
        if rig_recipe is None or channel_profile is None:
            raise AssetReviewError(
                "candidate_configuration_missing",
                "Asset validation requires an active rig recipe and channel profile",
            )
        return rig_recipe, channel_profile, variant_set

    @classmethod
    def _decode_payload(
        cls,
        request: CandidateValidationRequestV1,
    ) -> Dict[str, bytes]:
        raw_assets: Dict[str, bytes] = {}
        total_bytes = 0
        for role, encoded in request.assets.items():
            try:
                data = base64.b64decode(encoded, validate=True)
            except (binascii.Error, ValueError) as error:
                raise AssetReviewError(
                    "invalid_candidate_asset",
                    f"Candidate '{role}' is not valid base64 data",
                ) from error
            if base64.b64encode(data).decode("ascii") != encoded:
                raise AssetReviewError(
                    "invalid_candidate_asset",
                    f"Candidate '{role}' must use canonical base64 encoding",
                )
            if len(data) > cls.MAX_ASSET_BYTES:
                raise AssetReviewError(
                    "candidate_asset_too_large",
                    f"Candidate '{role}' exceeds the 8 MiB per-image limit",
                    status_code=413,
                )
            total_bytes += len(data)
            if total_bytes > cls.MAX_TOTAL_ASSET_BYTES:
                raise AssetReviewError(
                    "candidate_assets_too_large",
                    "Candidate image data exceeds the 24 MiB total limit",
                    status_code=413,
                )
            raw_assets[role] = data
        return raw_assets

    @classmethod
    def _validate_raw_assets(cls, assets: Dict[str, bytes]) -> None:
        if not assets or "base_rgb" not in assets or len(assets) > 7:
            raise AssetReviewError(
                "invalid_candidate_asset",
                "Candidate assets require base_rgb and may contain at most seven channels",
            )
        total_bytes = 0
        allowed_roles = {
            "base_rgb",
            "primary",
            "secondary",
            "tertiary",
            "depth",
            "normal",
            "alpha",
        }
        for role, data in assets.items():
            if role not in allowed_roles or not isinstance(data, bytes):
                raise AssetReviewError(
                    "invalid_candidate_asset",
                    "Candidate channel data is invalid",
                )
            if len(data) > cls.MAX_ASSET_BYTES:
                raise AssetReviewError(
                    "candidate_asset_too_large",
                    f"Candidate '{role}' exceeds the 8 MiB per-image limit",
                    status_code=413,
                )
            total_bytes += len(data)
        if total_bytes > cls.MAX_TOTAL_ASSET_BYTES:
            raise AssetReviewError(
                "candidate_assets_too_large",
                "Candidate image data exceeds the 24 MiB total limit",
                status_code=413,
            )

    @staticmethod
    def candidate_checksum(assets: Dict[str, bytes]) -> str:
        digest = hashlib.sha256()
        for role in sorted(assets):
            role_bytes = role.encode("ascii")
            data = assets[role]
            digest.update(len(role_bytes).to_bytes(2, "big"))
            digest.update(role_bytes)
            digest.update(len(data).to_bytes(8, "big"))
            digest.update(data)
        return digest.hexdigest()

    @staticmethod
    def _checksum(assets: Dict[str, bytes]) -> str:
        return AssetReviewService.candidate_checksum(assets)

    @classmethod
    def _decode_images(
        cls,
        assets: Dict[str, bytes],
        expected_width: int,
        expected_height: int,
    ) -> Tuple[Dict[str, Image.Image], Dict[str, str]]:
        images: Dict[str, Image.Image] = {}
        errors: Dict[str, str] = {}
        for role, data in assets.items():
            try:
                with Image.open(io.BytesIO(data)) as image:
                    if image.format != "PNG":
                        raise ValueError("Candidate channels must be PNG images")
                    width, height = image.size
                    if (
                        width <= 0
                        or height <= 0
                        or width > cls.MAX_IMAGE_DIMENSION
                        or height > cls.MAX_IMAGE_DIMENSION
                    ):
                        raise ValueError(
                            "Candidate image dimensions exceed the 1024-pixel limit"
                        )
                    if image.size != (expected_width, expected_height):
                        raise ValueError(
                            "Candidate image dimensions must match the configured slot"
                        )
                    image.load()
                    images[role] = image.copy()
            except (
                OSError,
                ValueError,
                SyntaxError,
                EOFError,
                UnidentifiedImageError,
                Image.DecompressionBombError,
            ) as error:
                errors[role] = str(error)
        return images, errors

    @staticmethod
    def _validate_required_channels(
        request: CandidateValidationRequestV1,
        slot: AssetSlotV1,
        provider_channels: Sequence[str],
        profile: ChannelProfileV1,
    ) -> ValidationCheckV1:
        required = {
            "base_rgb",
            "primary",
            "secondary",
            "tertiary",
            "alpha",
            *slot.required_channels,
            *provider_channels,
            *(channel.role for channel in profile.channels if channel.required),
        }
        missing = sorted(required - set(request.assets))
        if missing:
            return ValidationCheckV1(
                check_id="required_channels",
                status="failed",
                message="Missing required channels: " + ", ".join(missing),
            )
        return ValidationCheckV1(
            check_id="required_channels",
            status="passed",
            message="All configured and core channels are present",
        )

    @staticmethod
    def _validate_slot_geometry(
        request: CandidateValidationRequestV1,
        slot: AssetSlotV1,
        images: Dict[str, Image.Image],
        image_errors: Dict[str, str],
    ) -> ValidationCheckV1:
        if "base_rgb" not in images:
            return ValidationCheckV1(
                check_id="slot_geometry",
                status="failed",
                message=image_errors.get("base_rgb", "Base image is missing"),
            )
        try:
            exact_slot_service.process(
                request.assets["base_rgb"],
                slot.model_dump(mode="json"),
                render_scale=1,
            )
        except ExactSlotError as error:
            return ValidationCheckV1(
                check_id="slot_geometry",
                status="failed",
                message=error.message,
            )
        return ValidationCheckV1(
            check_id="slot_geometry",
            status="passed",
            message="Base image matches exact slot dimensions, alpha, and opaque bounds",
        )

    @staticmethod
    def _validate_color_masks(
        images: Dict[str, Image.Image],
        image_errors: Dict[str, str],
        profile: ChannelProfileV1,
    ) -> ValidationCheckV1:
        required = {"primary", "secondary", "tertiary"}
        if "base_rgb" not in images:
            message = image_errors.get("base_rgb", "Base image is missing")
            status = "failed"
        elif not required.issubset(images):
            missing = sorted(required - set(images))
            message = ", ".join(
                f"{role}: {image_errors[role]}"
                for role in missing
                if role in image_errors
            ) or "One or more color masks are missing"
            status = "failed"
        else:
            try:
                channel_mask_service.validate(
                    images["base_rgb"],
                    {
                        role: images[role]
                        for role in ("primary", "secondary", "tertiary")
                    },
                    profile,
                )
            except ChannelMaskError as error:
                message = error.message
                status = "failed"
            else:
                message = "Primary, secondary, and tertiary masks pass range, alpha, and overlap checks"
                status = "passed"
        return ValidationCheckV1(
            check_id="color_masks",
            status=status,
            message=message,
        )

    @staticmethod
    def _validate_alpha_channel(
        images: Dict[str, Image.Image],
        image_errors: Dict[str, str],
        profile: ChannelProfileV1,
    ) -> ValidationCheckV1:
        base = images.get("base_rgb")
        alpha_image = images.get("alpha")
        definition = next(
            (channel for channel in profile.channels if channel.role == "alpha"),
            None,
        )
        if base is None or alpha_image is None or definition is None:
            role = "base_rgb" if base is None else "alpha"
            message = image_errors.get(role, "Base alpha or alpha channel is missing")
            status = "failed"
        elif (
            base.mode != "RGBA"
            or alpha_image.mode != "L"
            or definition.encoding not in {"binary", "grayscale"}
        ):
            message = "Base image must be RGBA and alpha channel must be grayscale"
            status = "failed"
        else:
            values = np.asarray(alpha_image)
            base_alpha = np.asarray(base.getchannel("A"))
            in_range = (
                values.min() >= definition.range_min
                and values.max() <= definition.range_max
            )
            binary_valid = definition.encoding != "binary" or np.isin(
                values,
                (definition.range_min, definition.range_max),
            ).all()
            if not in_range or not binary_valid or not np.array_equal(values, base_alpha):
                message = "Alpha channel must match base alpha and its declared encoding/range"
                status = "failed"
            else:
                message = "Separate alpha channel matches the base image alpha"
                status = "passed"
        return ValidationCheckV1(
            check_id="alpha_channel",
            status=status,
            message=message,
        )

    @staticmethod
    def _validate_depth_map(
        images: Dict[str, Image.Image],
        image_errors: Dict[str, str],
        profile: ChannelProfileV1,
    ) -> ValidationCheckV1:
        depth_definition = next(
            (channel for channel in profile.channels if channel.role == "depth"),
            None,
        )
        if depth_definition is None:
            if "depth" in images or "depth" in image_errors:
                return ValidationCheckV1(
                    check_id="depth_map",
                    status="failed",
                    message="Depth image is supplied but the channel profile does not declare depth",
                )
            return ValidationCheckV1(
                check_id="depth_map",
                status="skipped",
                message="Depth channel is not configured",
            )
        if "depth" not in images:
            status = (
                "failed"
                if depth_definition.required or "depth" in image_errors
                else "skipped"
            )
            return ValidationCheckV1(
                check_id="depth_map",
                status=status,
                message=image_errors.get("depth", "Optional depth channel is absent"),
            )
        base = images.get("base_rgb")
        if base is None:
            return ValidationCheckV1(
                check_id="depth_map",
                status="failed",
                message=image_errors.get("base_rgb", "Base image is unavailable"),
            )
        try:
            depth_normal_service.validate_depth(base, images["depth"], profile)
        except DepthNormalError as error:
            return ValidationCheckV1(
                check_id="depth_map",
                status="failed",
                message=error.message,
            )
        return ValidationCheckV1(
            check_id="depth_map",
            status="passed",
            message="Depth encoding, dimensions, range, and alpha bounds are valid",
        )

    @staticmethod
    def _validate_normal_map(
        images: Dict[str, Image.Image],
        image_errors: Dict[str, str],
        profile: ChannelProfileV1,
    ) -> ValidationCheckV1:
        normal_definition = next(
            (channel for channel in profile.channels if channel.role == "normal"),
            None,
        )
        if normal_definition is None:
            if "normal" in images or "normal" in image_errors:
                return ValidationCheckV1(
                    check_id="normal_map",
                    status="failed",
                    message="Normal image is supplied but the channel profile does not declare normal",
                )
            return ValidationCheckV1(
                check_id="normal_map",
                status="skipped",
                message="Normal channel is not configured",
            )
        if "normal" not in images:
            status = (
                "failed"
                if normal_definition.required or "normal" in image_errors
                else "skipped"
            )
            return ValidationCheckV1(
                check_id="normal_map",
                status=status,
                message=image_errors.get("normal", "Optional normal channel is absent"),
            )
        base = images.get("base_rgb")
        if base is None:
            return ValidationCheckV1(
                check_id="normal_map",
                status="failed",
                message=image_errors.get("base_rgb", "Base image is unavailable"),
            )
        try:
            depth_normal_service.validate_normal(base, images["normal"], profile)
        except DepthNormalError as error:
            return ValidationCheckV1(
                check_id="normal_map",
                status="failed",
                message=error.message,
            )
        return ValidationCheckV1(
            check_id="normal_map",
            status="passed",
            message="Normal encoding, dimensions, vectors, and alpha are valid",
        )


asset_review_service = AssetReviewService()
