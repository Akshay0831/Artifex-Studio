import hashlib
import io
import json
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Dict, Mapping, Tuple

from pydantic import ValidationError

from models.asset_pipeline_schemas import (
    AssetPackCandidateApprovalV1,
    AssetPackManifest,
    AssetPackV1,
    AssetPipelineProjectStateV1,
    CandidateRecordV1,
    ChecksumsV1,
    PartFileReference,
)
from services.asset_review_service import AssetReviewError, asset_review_service


class AssetPackError(ValueError):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class AssetPackImport:
    pack: AssetPackV1
    candidate_assets: Dict[str, Dict[str, bytes]]
    candidates: Tuple[CandidateRecordV1, ...]


class AssetPackService:
    MAX_BUNDLE_BYTES = 512 * 1024 * 1024
    MAX_ENTRY_BYTES = 24 * 1024 * 1024
    MAX_ENTRIES = 4098
    MAX_COMPRESSION_RATIO = 200
    ROLE_FILENAMES = {
        "base_rgb": "base.png",
        "primary": "primary-mask.png",
        "secondary": "secondary-mask.png",
        "tertiary": "tertiary-mask.png",
        "alpha": "alpha.png",
        "depth": "depth.png",
        "normal": "normal.png",
    }

    @classmethod
    def _json_bytes(cls, value: object) -> bytes:
        return json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")

    @staticmethod
    def _sha256(data: bytes) -> str:
        return hashlib.sha256(data).hexdigest()

    @staticmethod
    def _unique_json_pairs(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate JSON property: {key}")
            result[key] = value
        return result

    @classmethod
    def _decode_json(cls, data: bytes, filename: str):
        try:
            return json.loads(
                data.decode("utf-8"),
                object_pairs_hook=cls._unique_json_pairs,
            )
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            raise AssetPackError(f"Asset pack file '{filename}' is invalid JSON") from error

    @classmethod
    def _candidate_path(cls, candidate: CandidateRecordV1, role: str) -> str:
        filename = cls.ROLE_FILENAMES[role]
        base = f"parts/{candidate.part_id}"
        if candidate.variant_id is not None:
            base += f"/variants/{candidate.variant_id}"
        return f"{base}/{filename}"

    @staticmethod
    def _resolve_project_definitions(state: AssetPipelineProjectStateV1):
        pack = state.asset_pack
        style_profile = state.style_profile or (
            pack.style_profile if pack is not None else None
        )
        rig_recipe = state.rig_recipe or (
            pack.rig_recipe if pack is not None else None
        )
        variant_set = state.variant_set or (
            pack.variant_set if pack is not None else None
        )
        channel_profile = state.channel_profile or (
            pack.channel_profile if pack is not None else None
        )
        palette = state.palette or (pack.palette if pack is not None else None)
        provider_recipes = state.provider_recipes or (
            pack.provider_recipes if pack is not None else []
        )
        if (
            style_profile is None
            or rig_recipe is None
            or variant_set is None
            or channel_profile is None
            or palette is None
        ):
            raise AssetPackError(
                "Asset-pack export requires a style profile, rig recipe, variant set, channel profile, and palette",
                status_code=409,
            )
        if not provider_recipes:
            raise AssetPackError(
                "Asset-pack export requires configured provider recipes",
                status_code=409,
            )
        return (
            pack,
            style_profile,
            rig_recipe,
            variant_set,
            channel_profile,
            palette,
            provider_recipes,
        )

    def export_pack(
        self,
        project_id: str,
        state: AssetPipelineProjectStateV1,
        candidate_assets: Mapping[str, Mapping[str, bytes]],
    ) -> bytes:
        (
            existing_pack,
            style_profile,
            rig_recipe,
            variant_set,
            channel_profile,
            palette,
            configured_recipes,
        ) = self._resolve_project_definitions(state)
        if state.review_state is None:
            raise AssetPackError(
                "Asset-pack export requires approved candidate reviews",
                status_code=409,
            )

        approved = [
            candidate
            for candidate in state.review_state.candidates
            if candidate.status == "approved"
        ]
        if not approved:
            raise AssetPackError(
                "Asset-pack export requires approved candidates",
                status_code=409,
            )
        part_keys = [(candidate.part_id, candidate.variant_id) for candidate in approved]
        if len(set(part_keys)) != len(part_keys):
            raise AssetPackError(
                "Only one approved candidate may exist for each part and variant",
                status_code=409,
            )

        rig_part_ids = {part.part_id for part in rig_recipe.parts}
        base_part_ids = {
            candidate.part_id
            for candidate in approved
            if candidate.variant_id is None
        }
        if rig_part_ids != base_part_ids:
            raise AssetPackError(
                "Export requires one approved base candidate for every rig part",
                status_code=409,
            )

        recipes_by_id = {recipe.recipe_id: recipe for recipe in configured_recipes}
        payload_files = {
            "style_profile.json": self._json_bytes(
                style_profile.model_dump(mode="json")
            ),
            "rig_recipe.json": self._json_bytes(rig_recipe.model_dump(mode="json")),
            "variants.json": self._json_bytes(variant_set.model_dump(mode="json")),
            "channel_profile.json": self._json_bytes(
                channel_profile.model_dump(mode="json")
            ),
            "palette.json": self._json_bytes(palette.model_dump(mode="json")),
        }
        part_references = []
        candidate_recipes = {}
        used_candidate_ids = set()
        for candidate in sorted(
            approved,
            key=lambda item: (item.part_id, item.variant_id or ""),
        ):
            if (
                candidate.candidate_id in used_candidate_ids
                or candidate.validation_report is None
                or candidate.validation_report.result != "passed"
                or candidate.reviewed_at is None
            ):
                raise AssetPackError(
                    f"Approved candidate '{candidate.candidate_id}' has incomplete review provenance",
                    status_code=409,
                )
            assets = candidate_assets.get(candidate.candidate_id)
            if assets is None:
                raise AssetPackError(
                    f"Approved candidate '{candidate.candidate_id}' has no persisted image files",
                    status_code=409,
                )
            recipe = recipes_by_id.get(candidate.provider_recipe_id)
            if recipe is None:
                raise AssetPackError(
                    f"Approved candidate '{candidate.candidate_id}' references an unavailable provider recipe",
                    status_code=409,
                )

            try:
                validated = asset_review_service.validate_candidate_content(
                    state,
                    candidate.candidate_id,
                    candidate.part_id,
                    candidate.variant_id,
                    candidate.provider_recipe_id,
                    dict(assets),
                )
            except AssetReviewError as error:
                raise AssetPackError(
                    f"Approved candidate '{candidate.candidate_id}' no longer matches the project configuration: {error.message}",
                    status_code=409,
                ) from error
            if (
                validated.checksum != candidate.checksum
                or validated.validation_report is None
                or validated.validation_report.result != "passed"
                or candidate.validation_report.candidate_checksum
                != validated.checksum
            ):
                raise AssetPackError(
                    f"Approved candidate '{candidate.candidate_id}' failed export-time validation",
                    status_code=409,
                )

            role_paths = {}
            for role, data in assets.items():
                if role not in self.ROLE_FILENAMES:
                    raise AssetPackError(
                        f"Candidate '{candidate.candidate_id}' contains an unsupported channel"
                    )
                path = self._candidate_path(candidate, role)
                if path in payload_files:
                    raise AssetPackError("Asset pack contains a colliding file path")
                payload_files[path] = data
                if role in {"base_rgb", "primary", "secondary", "tertiary", "alpha"}:
                    role_paths[role] = path

            report = validated.validation_report
            if report is None:
                raise AssetPackError("Export-time candidate validation has no report")
            approval = AssetPackCandidateApprovalV1(
                candidate_id=candidate.candidate_id,
                provider_recipe_id=candidate.provider_recipe_id,
                checksum=validated.checksum,
                status="approved",
                reason=candidate.reason,
                reviewed_at=candidate.reviewed_at,
                validation_report=report,
            )
            part_references.append(
                PartFileReference(
                    part_id=candidate.part_id,
                    variant_id=candidate.variant_id,
                    approval=approval,
                    base_path=role_paths["base_rgb"],
                    channel_paths=role_paths,
                    depth_path=(
                        self._candidate_path(candidate, "depth")
                        if "depth" in assets
                        else None
                    ),
                    normal_path=(
                        self._candidate_path(candidate, "normal")
                        if "normal" in assets
                        else None
                    ),
                )
            )
            candidate_recipes[candidate.provider_recipe_id] = recipe
            used_candidate_ids.add(candidate.candidate_id)

        payload_files["provider_recipes.json"] = self._json_bytes(
            [
                recipe.model_dump(mode="json")
                for recipe in sorted(
                    candidate_recipes.values(), key=lambda item: item.recipe_id
                )
            ]
        )
        pack_id = (
            existing_pack.manifest.pack_id
            if existing_pack is not None
            else f"assetpack.{project_id.replace('-', '')}"
        )
        checksums_id = f"checksums.{self._sha256(pack_id.encode('utf-8'))[:16]}"
        manifest = AssetPackManifest(
            schema_version=1,
            pack_id=pack_id,
            style_profile_id=style_profile.profile_id,
            rig_recipe_id=rig_recipe.rig_recipe_id,
            variant_set_id=variant_set.variant_set_id,
            channel_profile_id=channel_profile.channel_profile_id,
            palette_id=palette.palette_id,
            checksums_id=checksums_id,
            files=sorted(payload_files),
            parts=part_references,
        )
        manifest_bytes = self._json_bytes(manifest.model_dump(mode="json"))
        checksums = ChecksumsV1(
            schema_version=1,
            checksums_id=checksums_id,
            files={
                path: self._sha256(data)
                for path, data in payload_files.items()
            }
            | {"manifest.json": self._sha256(manifest_bytes)},
        )
        try:
            AssetPackV1(
                schema_version=1,
                manifest=manifest,
                style_profile=style_profile,
                rig_recipe=rig_recipe,
                variant_set=variant_set,
                channel_profile=channel_profile,
                palette=palette,
                provider_recipes=sorted(
                    candidate_recipes.values(), key=lambda item: item.recipe_id
                ),
                checksums=checksums,
            )
        except ValidationError as error:
            raise AssetPackError(
                "Approved candidates do not form a valid neutral asset pack",
                status_code=409,
            ) from error

        archive_files = {
            "manifest.json": manifest_bytes,
            **payload_files,
            "checksums.json": self._json_bytes(checksums.model_dump(mode="json")),
        }
        return self._write_archive(archive_files)

    def _write_archive(self, files: Mapping[str, bytes]) -> bytes:
        expanded_size = sum(len(data) for data in files.values())
        if expanded_size > self.MAX_BUNDLE_BYTES:
            raise AssetPackError("Asset pack exceeds the configured size limit", 413)
        buffer = io.BytesIO()
        with zipfile.ZipFile(
            buffer,
            "w",
            compression=zipfile.ZIP_STORED,
            allowZip64=True,
        ) as archive:
            archive.comment = b""
            for filename in sorted(files):
                info = zipfile.ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_STORED
                info.create_system = 0
                info.external_attr = 0
                info.internal_attr = 0
                info.extra = b""
                info.comment = b""
                archive.writestr(info, files[filename])
        bundle = buffer.getvalue()
        if len(bundle) > self.MAX_BUNDLE_BYTES:
            raise AssetPackError("Asset pack exceeds the configured size limit", 413)
        return bundle

    def _read_entry(
        self,
        archive: zipfile.ZipFile,
        info: zipfile.ZipInfo,
        remaining_bytes: int,
    ) -> bytes:
        if info.file_size > self.MAX_ENTRY_BYTES:
            raise AssetPackError("Asset pack contains an oversized file", 413)
        if info.file_size and (
            info.compress_size == 0
            or info.file_size > info.compress_size * self.MAX_COMPRESSION_RATIO
        ):
            raise AssetPackError("Asset pack contains an excessive compression ratio")
        chunks = []
        size = 0
        try:
            with archive.open(info, "r") as source:
                while True:
                    chunk = source.read(min(1024 * 1024, remaining_bytes - size + 1))
                    if not chunk:
                        break
                    size += len(chunk)
                    if (
                        size > self.MAX_ENTRY_BYTES
                        or size > remaining_bytes
                    ):
                        raise AssetPackError(
                            "Asset pack expands beyond the configured size limit",
                            413,
                        )
                    chunks.append(chunk)
        except (OSError, RuntimeError, zipfile.BadZipFile) as error:
            raise AssetPackError("Asset pack contains a corrupt file") from error
        if size != info.file_size:
            raise AssetPackError("Asset pack file size does not match its ZIP metadata")
        return b"".join(chunks)

    def import_pack(self, bundle: bytes) -> AssetPackImport:
        if not bundle or len(bundle) > self.MAX_BUNDLE_BYTES:
            raise AssetPackError("Asset pack is empty or exceeds the size limit", 413)
        try:
            archive = zipfile.ZipFile(io.BytesIO(bundle))
        except (OSError, zipfile.BadZipFile) as error:
            raise AssetPackError("Asset pack is not a valid ZIP archive") from error

        with archive:
            entries = archive.infolist()
            if not entries or len(entries) > self.MAX_ENTRIES:
                raise AssetPackError("Asset pack contains an invalid number of files")
            names = set()
            casefold_names = set()
            for entry in entries:
                path = PurePosixPath(entry.filename)
                mode = entry.external_attr >> 16
                if (
                    entry.filename in names
                    or entry.filename.casefold() in casefold_names
                    or path.is_absolute()
                    or path.as_posix() != entry.filename
                    or "\\" in entry.filename
                    or ".." in path.parts
                    or entry.is_dir()
                    or (mode & 0o170000) == 0o120000
                    or entry.flag_bits & 0x1
                    or entry.compress_type
                    not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}
                    or entry.file_size < 0
                    or entry.compress_size < 0
                ):
                    raise AssetPackError(
                        "Asset pack contains an unsafe, duplicate, or unsupported ZIP entry"
                    )
                names.add(entry.filename)
                casefold_names.add(entry.filename.casefold())

            if "manifest.json" not in names or "checksums.json" not in names:
                raise AssetPackError("Asset pack requires manifest.json and checksums.json")
            file_data = {}
            remaining_bytes = self.MAX_BUNDLE_BYTES
            for entry in entries:
                data = self._read_entry(archive, entry, remaining_bytes)
                remaining_bytes -= len(data)
                file_data[entry.filename] = data

        try:
            manifest_data = self._decode_json(file_data["manifest.json"], "manifest.json")
            manifest = AssetPackManifest.model_validate(manifest_data)
            checksums_data = self._decode_json(
                file_data["checksums.json"], "checksums.json"
            )
            checksums = ChecksumsV1.model_validate(checksums_data)
            if (
                "manifest.json" in manifest.files
                or "checksums.json" in manifest.files
            ):
                raise AssetPackError(
                    "Manifest files must list data files only; checksums.json is excluded"
                )
            expected_entries = {
                "manifest.json",
                "checksums.json",
                *manifest.files,
            }
            if names != expected_entries:
                raise AssetPackError(
                    "Asset pack ZIP entries do not match manifest.files"
                )
            expected_checksums = {*manifest.files, "manifest.json"}
            if set(checksums.files) != expected_checksums:
                raise AssetPackError(
                    "checksums.json must cover all data files and manifest.json only"
                )
            for filename, expected_digest in checksums.files.items():
                if self._sha256(file_data[filename]) != expected_digest:
                    raise AssetPackError(
                        f"Asset pack checksum mismatch for '{filename}'"
                    )
            if manifest_data.get("checksums_id") != checksums.checksums_id:
                raise AssetPackError("Asset pack checksum-set ID does not match")
            pack = AssetPackV1.model_validate(
                {
                    "schema_version": 1,
                    "manifest": manifest_data,
                    "style_profile": self._decode_json(
                        file_data["style_profile.json"], "style_profile.json"
                    ),
                    "rig_recipe": self._decode_json(
                        file_data["rig_recipe.json"], "rig_recipe.json"
                    ),
                    "variant_set": self._decode_json(
                        file_data["variants.json"], "variants.json"
                    ),
                    "channel_profile": self._decode_json(
                        file_data["channel_profile.json"], "channel_profile.json"
                    ),
                    "palette": self._decode_json(
                        file_data["palette.json"], "palette.json"
                    ),
                    "provider_recipes": self._decode_json(
                        file_data["provider_recipes.json"], "provider_recipes.json"
                    ),
                    "checksums": checksums_data,
                }
            )
        except (KeyError, ValidationError, TypeError) as error:
            raise AssetPackError("Asset pack does not match schema version 1") from error

        candidate_assets = {}
        candidates = []
        validation_state = AssetPipelineProjectStateV1(
            schema_version=1,
            asset_pack=pack,
            provider_recipes=pack.provider_recipes,
        )
        for part in pack.manifest.parts:
            role_paths = {
                **part.channel_paths,
                **(
                    {"depth": part.depth_path}
                    if part.depth_path is not None
                    else {}
                ),
                **(
                    {"normal": part.normal_path}
                    if part.normal_path is not None
                    else {}
                ),
            }
            assets = {
                role: file_data[path]
                for role, path in role_paths.items()
            }
            approval = part.approval
            actual_checksum = asset_review_service.candidate_checksum(assets)
            if actual_checksum != approval.checksum:
                raise AssetPackError(
                    f"Candidate '{approval.candidate_id}' checksum does not match its channel files"
                )
            try:
                candidate = asset_review_service.validate_candidate_content(
                    validation_state,
                    approval.candidate_id,
                    part.part_id,
                    part.variant_id,
                    approval.provider_recipe_id,
                    assets,
                )
            except (AssetReviewError, ValidationError) as error:
                raise AssetPackError(
                    f"Candidate '{approval.candidate_id}' could not be revalidated"
                ) from error
            candidate_assets[approval.candidate_id] = assets
            candidates.append(candidate)

        return AssetPackImport(
            pack=pack,
            candidate_assets=candidate_assets,
            candidates=tuple(candidates),
        )


asset_pack_service = AssetPackService()
