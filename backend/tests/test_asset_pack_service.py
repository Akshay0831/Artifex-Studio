import base64
import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import routes.project.projects as project_routes
from app import app
from models.asset_pipeline_schemas import (
    AssetPipelineProjectStateV1,
    CandidateDecisionRequestV1,
    CandidateValidationRequestV1,
)
from services.asset_pack_service import AssetPackError, AssetPackService
from services.asset_review_service import asset_review_service
from services.project_asset_service import ProjectAssetService


CORE_ROLES = ("base_rgb", "primary", "secondary", "tertiary", "alpha")


def pack_project_state():
    return AssetPipelineProjectStateV1.model_validate(
        {
            "schema_version": 1,
            "style_profile": {
                "schema_version": 1,
                "profile_id": "style.review",
                "base_model_capability": "text_to_image",
                "checkpoint_hash": "a" * 64,
                "prompt_trigger_tokens": ["high-resolution pixel art"],
                "negative_prompt": "blur, antialias",
                "native_pixel_grid": {
                    "native_width": 16,
                    "native_height": 16,
                    "pixel_size": 1,
                    "render_scale": 1,
                },
                "palette_policy": {
                    "palette_id": "palette.review",
                    "max_colors": 16,
                    "dither": False,
                    "preserve_alpha": True,
                },
                "alpha_policy": {"mode": "binary"},
                "antialiasing": "off",
                "candidate_count": 1,
                "seed_policy": {"mode": "random"},
                "postprocess_pipeline": ["pixel_grid"],
            },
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
                        "required_channels": list(CORE_ROLES),
                        "prompt": "pixel-art torso",
                        "candidate_count": 1,
                        "retry_count": 0,
                        "validation_rules": ["exact_slot", "alpha_bounds"],
                    }
                ],
            },
            "variant_set": {
                "schema_version": 1,
                "variant_set_id": "variants.review",
                "variants": [
                    {
                        "variant_id": "variant.red",
                        "axes": {"primary_color": "red"},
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
                        "encoding": (
                            "rgba"
                            if role == "base_rgb"
                            else "binary"
                            if role == "alpha"
                            else "grayscale"
                        ),
                        "width": 16,
                        "height": 16,
                        "range_min": 0,
                        "range_max": 255,
                        "required": True,
                    }
                    for role in CORE_ROLES
                ],
            },
            "palette": {
                "schema_version": 1,
                "palette_id": "palette.review",
                "colors": ["#000000", "#FFFFFF"],
                "max_colors": 16,
                "dither": False,
                "preserve_alpha": True,
            },
            "provider_recipes": [
                {
                    "schema_version": 1,
                    "recipe_id": "recipe.review",
                    "provider_id": "provider.local",
                    "capability_id": "text_to_image",
                    "api_contract_version": "1.0.0",
                    "workflow_hash": "b" * 64,
                    "model_hash": "c" * 64,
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
                    "channel_requirements": list(CORE_ROLES),
                }
            ],
        }
    )


def candidate_request(candidate_id="candidate.torso", variant_id=None):
    base = Image.new("RGBA", (16, 16), (90, 90, 90, 255))
    base.putpixel((0, 0), (0, 0, 0, 0))
    masks = {
        role: Image.new("L", (16, 16), 0)
        for role in ("primary", "secondary", "tertiary")
    }
    masks["primary"].putpixel((1, 1), 255)
    masks["secondary"].putpixel((2, 1), 255)
    masks["tertiary"].putpixel((3, 1), 255)
    images = {"base_rgb": base, **masks, "alpha": base.getchannel("A")}
    assets = {}
    raw_assets = {}
    for role, image in images.items():
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        raw_assets[role] = buffer.getvalue()
        assets[role] = base64.b64encode(raw_assets[role]).decode("ascii")
    request = CandidateValidationRequestV1(
        schema_version=1,
        candidate_id=candidate_id,
        part_id="part.torso",
        variant_id=variant_id,
        provider_recipe_id="recipe.review",
        assets=assets,
    )
    return request, raw_assets


def approved_state_and_assets():
    service = asset_review_service
    state = pack_project_state()
    request, assets = candidate_request()
    candidate = service.validate_candidate(state, request)
    pending = service.add_candidate(None, candidate)
    reviewed = service.decide_candidate(
        pending,
        candidate.candidate_id,
        CandidateDecisionRequestV1(action="approve"),
    )
    return state.model_copy(update={"review_state": reviewed}), {
        candidate.candidate_id: assets
    }


def test_asset_pack_export_is_deterministic_and_imports_as_pending():
    service = AssetPackService()
    state, candidate_assets = approved_state_and_assets()

    first = service.export_pack(
        "5fb169d7-5443-4110-acfe-41b8f334ab5e",
        state,
        candidate_assets,
    )
    second = service.export_pack(
        "5fb169d7-5443-4110-acfe-41b8f334ab5e",
        state,
        candidate_assets,
    )
    imported = service.import_pack(first)

    assert first == second
    assert imported.pack.manifest.pack_id == "assetpack.5fb169d754434110acfe41b8f334ab5e"
    assert imported.candidates is not None
    assert len(imported.candidates) == 1
    assert imported.candidates[0].status == "pending"
    assert imported.candidates[0].validation_report is not None
    assert imported.candidates[0].validation_report.result == "passed"
    assert imported.candidate_assets == candidate_assets


def test_asset_pack_export_requires_approved_base_candidate_for_each_part():
    service = AssetPackService()
    state, candidate_assets = approved_state_and_assets()
    assert state.review_state is not None
    pending = state.review_state.candidates[0].model_copy(
        update={"status": "pending", "reviewed_at": None}
    )
    state = state.model_copy(
        update={
            "review_state": state.review_state.model_copy(
                update={"candidates": [pending]}
            )
        }
    )

    with pytest.raises(AssetPackError, match="approved candidates"):
        service.export_pack(
            "5fb169d7-5443-4110-acfe-41b8f334ab5e",
            state,
            candidate_assets,
        )


def test_asset_pack_routes_round_trip_persist_candidates_as_pending(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = service.create_project("Pack source", "", [], {})
    state, candidate_assets = approved_state_and_assets()
    service.save_asset_pipeline_state(
        project["id"],
        state.model_dump(mode="json"),
        allow_review_update=True,
    )
    for candidate_id, assets in candidate_assets.items():
        service.store_candidate_assets(project["id"], candidate_id, assets)

    client = TestClient(app)
    exported = client.get(
        f"/api/projects/{project['id']}/asset-pipeline/pack"
    )

    assert exported.status_code == 200
    assert exported.headers["content-type"] == "application/zip"
    imported = client.post(
        "/api/projects/asset-packs/import",
        files={"file": ("asset-pack.zip", exported.content, "application/zip")},
    )

    assert imported.status_code == 201
    imported_project_id = imported.json()["id"]
    imported_state = service.get_asset_pipeline_state(imported_project_id)
    assert imported_state is not None
    assert imported_state["review_state"]["candidates"][0]["status"] == "pending"
    assert service.list_candidate_asset_files(imported_project_id) == candidate_assets


def test_asset_pack_import_rejects_tampered_channel_data():
    service = AssetPackService()
    state, candidate_assets = approved_state_and_assets()
    bundle = service.export_pack(
        "5fb169d7-5443-4110-acfe-41b8f334ab5e",
        state,
        candidate_assets,
    )
    with zipfile.ZipFile(io.BytesIO(bundle), "r") as source:
        files = {
            name: source.read(name)
            for name in source.namelist()
        }
    image_path = next(name for name in files if name.endswith("/base.png"))
    changed = bytearray(files[image_path])
    changed[-1] ^= 1
    files[image_path] = bytes(changed)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_STORED) as target:
        for name, data in files.items():
            target.writestr(name, data)

    with pytest.raises(AssetPackError, match="checksum mismatch"):
        service.import_pack(buffer.getvalue())


def test_asset_pack_manifest_excludes_checksum_file_and_checks_manifest_bytes():
    service = AssetPackService()
    state, candidate_assets = approved_state_and_assets()
    bundle = service.export_pack(
        "5fb169d7-5443-4110-acfe-41b8f334ab5e",
        state,
        candidate_assets,
    )

    with zipfile.ZipFile(io.BytesIO(bundle), "r") as archive:
        manifest = json.loads(archive.read("manifest.json"))
        checksums = json.loads(archive.read("checksums.json"))

    assert "checksums.json" not in manifest["files"]
    assert set(checksums["files"]) == {*manifest["files"], "manifest.json"}
