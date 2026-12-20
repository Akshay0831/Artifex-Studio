import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from models.asset_pipeline_schemas import (
    AssetPackV1,
    ChannelProfileV1,
    ProviderRecipeV1,
    RigRecipeV1,
)


def valid_asset_pack():
    return {
        "schema_version": 1,
        "manifest": {
            "schema_version": 1,
            "pack_id": "pack.alpha",
            "style_profile_id": "style.alpha",
            "rig_recipe_id": "rig.alpha",
            "variant_set_id": "variants.alpha",
            "channel_profile_id": "channels.alpha",
            "palette_id": "palette.alpha",
            "checksums_id": "checksums.alpha",
            "files": [
                "style_profile.json",
                "rig_recipe.json",
                "variants.json",
                "channel_profile.json",
                "palette.json",
                "provider_recipes.json",
                "parts/part_alpha/base.png",
                "parts/part_alpha/primary.png",
                "parts/part_alpha/secondary.png",
                "parts/part_alpha/tertiary.png",
                "parts/part_alpha/alpha.png",
            ],
            "parts": [
                {
                    "part_id": "part.alpha",
                    "variant_id": None,
                    "approval": {
                        "candidate_id": "candidate.alpha",
                        "provider_recipe_id": "recipe.alpha",
                        "checksum": "c" * 64,
                        "status": "approved",
                        "reason": None,
                        "reviewed_at": 1.0,
                        "validation_report": {
                            "schema_version": 1,
                            "candidate_checksum": "c" * 64,
                            "result": "passed",
                            "checks": [
                                {
                                    "check_id": "candidate_configuration",
                                    "status": "passed",
                                    "message": "Configuration is valid",
                                }
                            ],
                        },
                    },
                    "base_path": "parts/part_alpha/base.png",
                    "channel_paths": {
                        "base_rgb": "parts/part_alpha/base.png",
                        "primary": "parts/part_alpha/primary.png",
                        "secondary": "parts/part_alpha/secondary.png",
                        "tertiary": "parts/part_alpha/tertiary.png",
                        "alpha": "parts/part_alpha/alpha.png",
                    },
                }
            ],
        },
        "style_profile": {
            "schema_version": 1,
            "profile_id": "style.alpha",
            "base_model_capability": "text_to_image",
            "checkpoint_hash": "a" * 64,
            "prompt_trigger_tokens": ["alpha pixel art"],
            "negative_prompt": "blur, antialias",
            "native_pixel_grid": {
                "native_width": 128,
                "native_height": 128,
                "pixel_size": 1,
                "render_scale": 1,
            },
            "palette_policy": {
                "palette_id": "palette.alpha",
                "max_colors": 16,
                "dither": False,
                "preserve_alpha": True,
            },
            "alpha_policy": {"mode": "binary"},
            "antialiasing": "off",
            "candidate_count": 4,
            "seed_policy": {"mode": "fixed", "fixed_seed": 42},
            "postprocess_pipeline": ["pixel_grid", "palette_quantize"],
        },
        "rig_recipe": {
            "schema_version": 1,
            "rig_recipe_id": "rig.alpha",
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
                    "slot_id": "slot.part_alpha",
                    "part_id": "part.alpha",
                    "bone_id": "root",
                    "width": 128,
                    "height": 128,
                    "anchor": {"x": 64, "y": 64},
                    "allowed_opaque_bounds": {
                        "min_x": 0,
                        "min_y": 0,
                        "max_x": 127,
                        "max_y": 127,
                    },
                    "required_channels": ["base_rgb", "alpha"],
                    "prompt": "alpha part",
                    "candidate_count": 4,
                    "retry_count": 2,
                    "validation_rules": ["exact_slot", "alpha_bounds"],
                }
            ],
        },
        "variant_set": {
            "schema_version": 1,
            "variant_set_id": "variants.alpha",
            "variants": [
                {
                    "variant_id": "variant.base",
                    "axes": {"palette": "palette.alpha"},
                }
            ],
        },
        "channel_profile": {
            "schema_version": 1,
            "channel_profile_id": "channels.alpha",
            "channels": [
                {
                    "channel_id": "channel.base_rgb",
                    "role": "base_rgb",
                    "encoding": "rgba",
                    "width": 128,
                    "height": 128,
                    "range_min": 0,
                    "range_max": 255,
                    "required": True,
                },
                {
                    "channel_id": "channel.primary",
                    "role": "primary",
                    "encoding": "grayscale",
                    "width": 128,
                    "height": 128,
                    "range_min": 0,
                    "range_max": 255,
                    "required": True,
                },
                {
                    "channel_id": "channel.secondary",
                    "role": "secondary",
                    "encoding": "grayscale",
                    "width": 128,
                    "height": 128,
                    "range_min": 0,
                    "range_max": 255,
                    "required": True,
                },
                {
                    "channel_id": "channel.tertiary",
                    "role": "tertiary",
                    "encoding": "grayscale",
                    "width": 128,
                    "height": 128,
                    "range_min": 0,
                    "range_max": 255,
                    "required": True,
                },
                {
                    "channel_id": "channel.alpha",
                    "role": "alpha",
                    "encoding": "binary",
                    "width": 128,
                    "height": 128,
                    "range_min": 0,
                    "range_max": 255,
                    "required": True,
                },
            ],
        },
        "palette": {
            "schema_version": 1,
            "palette_id": "palette.alpha",
            "colors": ["#000000", "#FFFFFF"],
            "max_colors": 16,
            "dither": False,
            "preserve_alpha": True,
        },
        "provider_recipes": [
            {
                "schema_version": 1,
                "recipe_id": "recipe.alpha",
                "provider_id": "provider.local",
                "capability_id": "text_to_image",
                "api_contract_version": "1.0.0",
                "workflow_hash": "d" * 64,
                "model_hash": "e" * 64,
                "input_mapping": {"prompt": "1.inputs.text"},
                "output_mapping": {"image": "9.images"},
                "hardware_profile": "local_gpu",
                "quality_tier": "high",
                "timeout_seconds": 300,
                "retry_count": 2,
                "cancellation_policy": "cancel",
                "idempotency_policy": "caller",
                "seed_policy": {"mode": "random"},
                "dimensions": {
                    "native_width": 128,
                    "native_height": 128,
                    "pixel_size": 1,
                    "render_scale": 1,
                },
                "channel_requirements": ["base_rgb", "alpha"],
            }
        ],
        "checksums": {
            "schema_version": 1,
            "checksums_id": "checksums.alpha",
            "files": {
                path: "a" * 64
                for path in [
                    "manifest.json",
                    "style_profile.json",
                    "rig_recipe.json",
                    "variants.json",
                    "channel_profile.json",
                    "palette.json",
                    "provider_recipes.json",
                    "parts/part_alpha/base.png",
                    "parts/part_alpha/primary.png",
                    "parts/part_alpha/secondary.png",
                    "parts/part_alpha/tertiary.png",
                    "parts/part_alpha/alpha.png",
                ]
            },
        },
    }


def test_valid_asset_pack_v1_round_trips():
    pack = AssetPackV1.model_validate(valid_asset_pack())

    assert pack.manifest.pack_id == "pack.alpha"
    assert pack.rig_recipe.parts[0].part_id == "part.alpha"
    assert pack.model_dump()["schema_version"] == 1


def test_published_asset_pack_json_schema_matches_model():
    schema_path = (
        Path(__file__).parent.parent / "schemas" / "asset_pack_v1.schema.json"
    )
    published_schema = json.loads(schema_path.read_text(encoding="utf-8"))
    generated_schema = AssetPackV1.model_json_schema()
    generated_schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"

    assert published_schema == generated_schema


def test_asset_pack_v1_rejects_wrong_schema_version():
    data = valid_asset_pack()
    data["schema_version"] = 2

    with pytest.raises(ValidationError):
        AssetPackV1.model_validate(data)


def test_asset_pack_v1_rejects_unknown_fields():
    data = valid_asset_pack()
    data["manifest"]["unknown"] = "forbidden"

    with pytest.raises(ValidationError):
        AssetPackV1.model_validate(data)


def test_asset_pack_v1_rejects_missing_resource_checksum():
    data = valid_asset_pack()
    del data["checksums"]["files"]["parts/part_alpha/base.png"]

    with pytest.raises(ValidationError, match="Checksums must cover"):
        AssetPackV1.model_validate(data)


def test_rig_recipe_rejects_unknown_parent_and_cycle():
    data = valid_asset_pack()["rig_recipe"]
    data["bones"] = [
        {
            "bone_id": "root",
            "parent_bone_id": "missing",
            "rest_x": 0.0,
            "rest_y": 0.0,
            "rest_rotation_degrees": 0.0,
            "tip_length": 1.0,
        }
    ]

    with pytest.raises(ValidationError, match="unknown parent"):
        RigRecipeV1.model_validate(data)

    data["bones"] = [
        {
            "bone_id": "root",
            "parent_bone_id": "child",
            "rest_x": 0.0,
            "rest_y": 0.0,
            "rest_rotation_degrees": 0.0,
            "tip_length": 1.0,
        },
        {
            "bone_id": "child",
            "parent_bone_id": "root",
            "rest_x": 0.0,
            "rest_y": 0.0,
            "rest_rotation_degrees": 0.0,
            "tip_length": 1.0,
        },
    ]

    with pytest.raises(ValidationError, match="cycle"):
        RigRecipeV1.model_validate(data)


def test_channel_profile_requires_primary_secondary_and_tertiary():
    data = valid_asset_pack()["channel_profile"]
    data["channels"] = [
        channel
        for channel in data["channels"]
        if channel["role"] != "tertiary"
    ]

    with pytest.raises(ValidationError, match="tertiary"):
        ChannelProfileV1.model_validate(data)


def test_provider_recipe_rejects_invalid_contract_version():
    data = {
        "schema_version": 1,
        "recipe_id": "recipe.alpha",
        "provider_id": "provider.comfyui",
        "capability_id": "text_to_image",
        "api_contract_version": "2",
        "workflow_hash": "a" * 64,
        "model_hash": "b" * 64,
        "input_mapping": {"prompt": "1.inputs.text"},
        "output_mapping": {"image": "9.images"},
        "hardware_profile": "local_gpu",
        "quality_tier": "high",
        "timeout_seconds": 300,
        "retry_count": 2,
        "cancellation_policy": "cancel",
        "idempotency_policy": "caller",
        "seed_policy": {"mode": "random"},
        "dimensions": {
            "native_width": 128,
            "native_height": 128,
            "pixel_size": 1,
            "render_scale": 1,
        },
        "channel_requirements": ["base_rgb", "alpha"],
    }

    with pytest.raises(ValidationError):
        ProviderRecipeV1.model_validate(data)
