import base64
import io

from PIL import Image
import pytest

from models.asset_pipeline_schemas import (
    AssetPipelineProjectStateV1,
    CandidateDecisionRequestV1,
    CandidateValidationRequestV1,
)
from services.asset_review_service import AssetReviewError, AssetReviewService


def review_state():
    roles = ("base_rgb", "primary", "secondary", "tertiary", "alpha")
    channel_encodings = {
        "base_rgb": "rgba",
        "alpha": "binary",
    }
    return AssetPipelineProjectStateV1.model_validate(
        {
            "schema_version": 1,
            "rig_recipe": {
                "schema_version": 1,
                "rig_recipe_id": "rig.review",
                "bones": [
                    {
                        "bone_id": "root",
                        "rest_x": 0.0,
                        "rest_y": 0.0,
                        "rest_rotation_degrees": 0.0,
                        "tip_length": 1.0,
                    }
                ],
                "parts": [
                    {
                        "slot_id": "slot.torso",
                        "part_id": "part.torso",
                        "bone_id": "root",
                        "width": 16,
                        "height": 16,
                        "anchor": {"x": 8, "y": 8},
                        "allowed_opaque_bounds": {
                            "min_x": 0,
                            "min_y": 0,
                            "max_x": 15,
                            "max_y": 15,
                        },
                        "required_channels": list(roles),
                        "prompt": "pixel-art torso",
                        "candidate_count": 1,
                        "retry_count": 0,
                        "validation_rules": ["exact_slot", "alpha_bounds"],
                    }
                ],
            },
            "channel_profile": {
                "schema_version": 1,
                "channel_profile_id": "channels.review",
                "channels": [
                    {
                        "channel_id": f"channel.{role}",
                        "role": role,
                        "encoding": channel_encodings.get(role, "grayscale"),
                        "width": 16,
                        "height": 16,
                        "range_min": 0,
                        "range_max": 255,
                        "required": True,
                    }
                    for role in roles
                ],
            },
            "provider_recipes": [
                {
                    "schema_version": 1,
                    "recipe_id": "recipe.review",
                    "provider_id": "provider.local",
                    "capability_id": "text_to_image",
                    "api_contract_version": "1.0.0",
                    "workflow_hash": "a" * 64,
                    "model_hash": "b" * 64,
                    "input_mapping": {"prompt": "1.inputs.text"},
                    "output_mapping": {"image": "9.images"},
                    "hardware_profile": "local_gpu",
                    "quality_tier": "high",
                    "timeout_seconds": 60,
                    "retry_count": 0,
                    "cancellation_policy": "cancel",
                    "idempotency_policy": "caller",
                    "seed_policy": {"mode": "random"},
                    "dimensions": {
                        "native_width": 16,
                        "native_height": 16,
                        "pixel_size": 1,
                        "render_scale": 1,
                    },
                    "channel_requirements": list(roles),
                }
            ],
        }
    )


def candidate_request(overlap_masks=False):
    base = Image.new("RGBA", (16, 16), (90, 90, 90, 255))
    base.putpixel((0, 0), (0, 0, 0, 0))
    masks = {
        role: Image.new("L", (16, 16), 0)
        for role in ("primary", "secondary", "tertiary")
    }
    masks["primary"].putpixel((1, 1), 255)
    masks["secondary"].putpixel((1 if overlap_masks else 2, 1), 255)
    masks["tertiary"].putpixel((3, 1), 255)
    images = {
        "base_rgb": base,
        **masks,
        "alpha": base.getchannel("A"),
    }
    encoded = {}
    for role, image in images.items():
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        encoded[role] = base64.b64encode(buffer.getvalue()).decode("ascii")
    return CandidateValidationRequestV1.model_validate(
        {
            "schema_version": 1,
            "candidate_id": "candidate.torso",
            "part_id": "part.torso",
            "provider_recipe_id": "recipe.review",
            "assets": encoded,
        }
    )


def test_candidate_validation_runs_existing_slot_mask_and_alpha_owners():
    service = AssetReviewService()
    candidate = service.validate_candidate(review_state(), candidate_request())
    report = candidate.validation_report

    assert candidate.status == "pending"
    assert report is not None
    assert report.result == "passed"
    assert len(candidate.checksum) == 64
    assert {
        check.check_id: check.status
        for check in report.checks
    } == {
        "candidate_configuration": "passed",
        "required_channels": "passed",
        "slot_geometry": "passed",
        "color_masks": "passed",
        "alpha_channel": "passed",
        "depth_map": "skipped",
        "normal_map": "skipped",
    }


def test_candidate_content_revalidates_approved_bytes_without_trusting_review_state():
    service = AssetReviewService()
    request = candidate_request()
    assets = {
        role: base64.b64decode(encoded)
        for role, encoded in request.assets.items()
    }
    candidate = service.validate_candidate(review_state(), request)
    approved_state = service.add_candidate(None, candidate)
    approved_state = service.decide_candidate(
        approved_state,
        candidate.candidate_id,
        CandidateDecisionRequestV1(action="approve"),
    )
    state_with_review = review_state().model_copy(
        update={"review_state": approved_state}
    )

    revalidated = service.validate_candidate_content(
        state_with_review,
        request.candidate_id,
        request.part_id,
        request.variant_id,
        request.provider_recipe_id,
        assets,
    )

    assert revalidated.status == "pending"
    assert revalidated.checksum == candidate.checksum
    assert revalidated.validation_report == candidate.validation_report


def test_failed_validation_cannot_be_approved_but_can_be_rejected():
    service = AssetReviewService()
    candidate = service.validate_candidate(
        review_state(),
        candidate_request(overlap_masks=True),
    )
    pending = service.add_candidate(None, candidate)
    report = candidate.validation_report
    assert report is not None
    assert report.result == "failed"

    with pytest.raises(AssetReviewError, match="passing server validation"):
        service.decide_candidate(
            pending,
            candidate.candidate_id,
            CandidateDecisionRequestV1(action="approve"),
        )

    rejected = service.decide_candidate(
        pending,
        candidate.candidate_id,
        CandidateDecisionRequestV1(
            action="reject",
            reason="Color masks overlap",
        ),
    )
    assert rejected.candidates[0].status == "rejected"
    assert rejected.candidates[0].reviewed_at is not None
