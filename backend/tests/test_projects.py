import base64
import hashlib
import io
import json
import zipfile
from uuid import uuid4

import numpy as np
import pytest
import soundfile
from fastapi.testclient import TestClient
from PIL import Image

import routes.project.projects as project_routes
from app import app
from models.asset_pipeline_schemas import AssetPipelineProjectStateV1
from services.project_asset_service import ProjectAssetService


client = TestClient(app)


def image_bytes(width=3, height=2):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color=(20, 40, 60)).save(buffer, format="PNG")
    return buffer.getvalue()


def audio_bytes(seconds=1):
    buffer = io.BytesIO()
    soundfile.write(
        buffer,
        np.zeros(8000 * seconds, dtype=np.float32),
        8000,
        format="WAV",
    )
    return buffer.getvalue()


def create_project():
    response = client.post(
        "/api/projects",
        json={"name": "Reference project", "config": {"seed": 7}},
    )
    assert response.status_code == 200
    return response.json()


def normalized_asset_pipeline_state(state):
    return AssetPipelineProjectStateV1.model_validate(state).model_dump(mode="json")


def candidate_review_state(
    include_surface_maps=False,
    require_surface_maps=True,
):
    core_roles = ["base_rgb", "primary", "secondary", "tertiary", "alpha"]
    roles = list(core_roles)
    if include_surface_maps:
        roles.extend(("depth", "normal"))
    required_roles = list(core_roles)
    if include_surface_maps and require_surface_maps:
        required_roles.extend(("depth", "normal"))
    encodings = {
        "base_rgb": "rgba",
        "alpha": "binary",
        "normal": "rgba",
    }
    channels = [
        {
            "channel_id": f"channel.{role}",
            "role": role,
            "encoding": (
                "grayscale"
                if role == "depth"
                else encodings.get(role, "grayscale")
            ),
            "width": 16,
            "height": 16,
            "range_min": 0,
            "range_max": 255,
            "required": role in required_roles,
        }
        for role in roles
    ]
    channel_profile = {
        "schema_version": 1,
        "channel_profile_id": "channels.review",
        "channels": channels,
    }
    if include_surface_maps:
        channel_profile["depth_map_metadata"] = {
            "schema_version": 1,
            "near_value": 0,
            "far_value": 255,
            "invert_source": False,
        }
        channel_profile["normal_map_metadata"] = {
            "schema_version": 1,
            "coordinate_space": "image_tangent",
            "x_positive": "right",
            "y_positive": "up",
            "z_positive": "toward_viewer",
            "channel_order": "rgb_xyz",
            "value_encoding": "unorm8",
        }
    return {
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
                    "required_channels": required_roles,
                    "prompt": "high-resolution pixel-art torso",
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
                    "variant_id": "variant.base",
                    "axes": {"palette": "palette.review"},
                }
            ],
        },
        "channel_profile": channel_profile,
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
                "channel_requirements": required_roles,
            }
        ],
    }


def candidate_image_payload(
    overlap_masks=False,
    include_surface_maps=False,
    invalid_depth=False,
):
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
    if include_surface_maps:
        depth = Image.new("L", (16, 16), 128)
        depth.putpixel((0, 0), 255)
        if invalid_depth:
            depth.putpixel((0, 0), 0)
        images["depth"] = depth
        images["normal"] = Image.new(
            "RGBA",
            (16, 16),
            (128, 128, 255, 255),
        )
    payload = {}
    for role, image in images.items():
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        payload[role] = base64.b64encode(buffer.getvalue()).decode("ascii")
    return {
        "schema_version": 1,
        "candidate_id": "candidate.torso",
        "part_id": "part.torso",
        "variant_id": "variant.base",
        "provider_recipe_id": "recipe.review",
        "assets": payload,
    }


def test_project_crud_persists_across_service_instances(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)

    created = create_project()
    updated_response = client.put(
        f"/api/projects/{created['id']}",
        json={
            "name": "Updated project",
            "description": "Persisted description",
            "tags": ["test"],
            "config": {"seed": 9},
        },
    )
    assert updated_response.status_code == 200

    restored_service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", restored_service)
    restored = client.get(f"/api/projects/{created['id']}")

    assert restored.status_code == 200
    assert restored.json()["name"] == "Updated project"
    assert restored.json()["config"] == {"seed": 9}
    assert len(client.get("/api/projects").json()["projects"]) == 1
    assert json.loads(
        (tmp_path / created["id"] / "config.json").read_text(encoding="utf-8")
    ) == {"seed": 9}


def test_editor_state_api_persists_per_project_and_enforces_size_limit(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path, max_editor_state_bytes=32)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/editor-state"

    assert client.get(endpoint).status_code == 204
    state = b"\x00Yjs editor state"
    saved = client.put(endpoint, content=state)

    assert saved.status_code == 200
    assert saved.json() == {"status": "saved", "size_bytes": len(state)}
    assert client.get(endpoint).content == state


def test_asset_pipeline_state_api_persists_and_rejects_invalid_state(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/asset-pipeline-state"
    state = {
        "schema_version": 1,
        "provider_recipes": [],
    }

    assert client.get(endpoint).status_code == 204
    saved = client.put(endpoint, json=state)

    assert saved.status_code == 200
    normalized = normalized_asset_pipeline_state(state)
    assert saved.json() == normalized
    assert client.get(endpoint).json() == normalized

    restored_service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", restored_service)
    assert client.get(endpoint).json() == normalized

    invalid = client.put(endpoint, json={"schema_version": 2})
    assert invalid.status_code == 422


def test_asset_pipeline_state_enforces_size_limit(tmp_path):
    service = ProjectAssetService(
        tmp_path,
        max_asset_pipeline_state_bytes=32,
    )
    project = service.create_project("State size", "", [], {})

    with pytest.raises(ValueError, match="configured byte limit"):
        service.save_asset_pipeline_state(
            project["id"],
            {
                "schema_version": 1,
                "provider_recipes": [],
                "review_state": {
                    "schema_version": 1,
                    "review_id": "review",
                    "candidates": [
                        {
                            "candidate_id": "candidate",
                            "part_id": "part",
                            "provider_recipe_id": "recipe",
                            "checksum": "a" * 64,
                            "status": "pending",
                        }
                    ],
                },
            },
        )


def test_candidate_validation_and_human_approval_are_persisted_and_guarded(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/asset-pipeline-state"
    configured = client.put(endpoint, json=candidate_review_state())
    assert configured.status_code == 200

    validate_url = (
        f"/api/projects/{project['id']}/asset-pipeline/candidates/validate"
    )
    validated = client.post(validate_url, json=candidate_image_payload())
    assert validated.status_code == 200
    candidate = validated.json()
    assert candidate["status"] == "pending"
    assert candidate["validation_report"]["result"] == "passed"
    expected_assets = {
        role: base64.b64decode(encoded)
        for role, encoded in candidate_image_payload()["assets"].items()
    }
    assert service.list_candidate_asset_files(project["id"]) == {
        "candidate.torso": expected_assets
    }
    assert all(
        check["status"] != "failed"
        for check in candidate["validation_report"]["checks"]
    )

    state = client.get(endpoint).json()
    state["review_state"]["candidates"][0]["status"] = "approved"
    state["review_state"]["candidates"][0]["reviewed_at"] = 1.0
    bypass = client.put(endpoint, json=state)
    assert bypass.status_code == 422
    assert "candidate review actions" in bypass.json()["detail"]
    assert (
        client.get(endpoint).json()["review_state"]["candidates"][0]["status"]
        == "pending"
    )

    decision_url = (
        f"/api/projects/{project['id']}/asset-pipeline/candidates/"
        "candidate.torso/decision"
    )
    approved = client.post(
        decision_url,
        json={"action": "approve", "reason": "Visual review passed"},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert approved.json()["reviewed_at"] > 0

    restored_service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", restored_service)
    restored = client.get(endpoint).json()["review_state"]["candidates"][0]
    assert restored["status"] == "approved"
    assert restored["validation_report"]["result"] == "passed"
    assert restored_service.list_candidate_asset_files(project["id"]) == {
        "candidate.torso": expected_assets
    }

    exported = client.get(f"/api/projects/{project['id']}/bundle")
    assert exported.status_code == 200
    imported = client.post(
        "/api/projects/bundle",
        files={
            "file": (
                "review-project.zip",
                exported.content,
                "application/zip",
            )
        },
    )
    assert imported.status_code == 201
    imported_state = client.get(
        f"/api/projects/{imported.json()['id']}/asset-pipeline-state"
    ).json()
    assert imported_state["review_state"]["candidates"][0]["status"] == "approved"
    assert restored_service.list_candidate_asset_files(imported.json()["id"]) == {
        "candidate.torso": expected_assets
    }


def test_candidate_review_integrates_depth_and_normal_validation(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/asset-pipeline-state"
    assert (
        client.put(
            endpoint,
            json=candidate_review_state(include_surface_maps=True),
        ).status_code
        == 200
    )

    validated = client.post(
        f"/api/projects/{project['id']}/asset-pipeline/candidates/validate",
        json=candidate_image_payload(include_surface_maps=True),
    )
    assert validated.status_code == 200
    checks = {
        check["check_id"]: check["status"]
        for check in validated.json()["validation_report"]["checks"]
    }
    assert validated.json()["validation_report"]["result"] == "passed"
    assert checks["depth_map"] == "passed"
    assert checks["normal_map"] == "passed"


def test_invalid_optional_surface_maps_are_not_skipped(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/asset-pipeline-state"
    assert (
        client.put(
            endpoint,
            json=candidate_review_state(
                include_surface_maps=True,
                require_surface_maps=False,
            ),
        ).status_code
        == 200
    )

    validated = client.post(
        f"/api/projects/{project['id']}/asset-pipeline/candidates/validate",
        json=candidate_image_payload(
            include_surface_maps=True,
            invalid_depth=True,
        ),
    )
    assert validated.status_code == 200
    checks = {
        check["check_id"]: check["status"]
        for check in validated.json()["validation_report"]["checks"]
    }
    assert checks["depth_map"] == "failed"
    assert validated.json()["validation_report"]["result"] == "failed"


def test_candidate_validation_stream_enforces_request_size_limit(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()

    response = client.post(
        f"/api/projects/{project['id']}/asset-pipeline/candidates/validate",
        content=b"x" * (project_routes.MAX_CANDIDATE_REQUEST_BYTES + 1),
    )

    assert response.status_code == 413


def test_failed_candidate_cannot_be_approved_and_rejection_requires_a_reason(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    endpoint = f"/api/projects/{project['id']}/asset-pipeline-state"
    assert client.put(endpoint, json=candidate_review_state()).status_code == 200

    validate_url = (
        f"/api/projects/{project['id']}/asset-pipeline/candidates/validate"
    )
    validated = client.post(
        validate_url,
        json=candidate_image_payload(overlap_masks=True),
    )
    assert validated.status_code == 200
    assert validated.json()["validation_report"]["result"] == "failed"

    decision_url = (
        f"/api/projects/{project['id']}/asset-pipeline/candidates/"
        "candidate.torso/decision"
    )
    denied = client.post(decision_url, json={"action": "approve"})
    assert denied.status_code == 409
    assert denied.json()["detail"]["code"] == "candidate_validation_failed"

    missing_reason = client.post(decision_url, json={"action": "reject"})
    assert missing_reason.status_code == 422
    rejected = client.post(
        decision_url,
        json={"action": "reject", "reason": "Color masks overlap"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["reason"] == "Color masks overlap"

    repeated = client.post(
        decision_url,
        json={"action": "approve"},
    )
    assert repeated.status_code == 409
    assert repeated.json()["detail"]["code"] == "candidate_decision_finalized"


def test_legacy_project_directory_is_migrated(tmp_path):
    legacy_id = str(uuid4())
    legacy_directory = tmp_path / legacy_id
    legacy_directory.mkdir()
    (legacy_directory / "config.json").write_text(
        json.dumps({"legacy": True}), encoding="utf-8"
    )

    projects = ProjectAssetService(tmp_path).list_projects()

    assert len(projects) == 1
    assert projects[0]["id"] == legacy_id
    assert projects[0]["config"] == {"legacy": True}
    assert (legacy_directory / "manifest.json").is_file()


def test_image_reference_is_validated_persisted_and_downloadable(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    data = image_bytes()

    upload = client.post(
        f"/api/projects/{project['id']}/references",
        data={"role": "palette", "source": "local sample"},
        files={"file": ("../../palette.png", data, "text/plain")},
    )

    assert upload.status_code == 201
    reference = upload.json()
    assert reference["original_filename"] == "palette.png"
    assert reference["media_type"] == "image"
    assert reference["media_info"]["width"] == 3
    assert reference["sha256"] == hashlib.sha256(data).hexdigest()

    restored_service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", restored_service)
    listed = client.get(f"/api/projects/{project['id']}/references")
    assert listed.status_code == 200
    assert listed.json()["references"][0]["id"] == reference["id"]

    download = client.get(
        f"/api/projects/{project['id']}/references/{reference['id']}/content"
    )
    assert download.status_code == 200
    assert download.content == data
    assert download.headers["content-type"] == "image/png"
    assert download.headers["content-disposition"].startswith("inline;")

    deleted = client.delete(
        f"/api/projects/{project['id']}/references/{reference['id']}"
    )
    assert deleted.status_code == 200
    assert client.get(
        f"/api/projects/{project['id']}/references/{reference['id']}"
    ).status_code == 404


def test_audio_reference_records_decoded_metadata(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    data = audio_bytes()

    upload = client.post(
        f"/api/projects/{project['id']}/references",
        files={"file": ("sample.wav", data, "application/octet-stream")},
    )

    assert upload.status_code == 201
    reference = upload.json()
    assert reference["media_type"] == "audio"
    assert reference["media_format"] == "wav"
    assert reference["media_info"]["duration_seconds"] == 1
    assert reference["media_info"]["sample_rate"] == 8000


def test_reference_role_can_be_updated_after_upload_and_rejects_audio(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    image_reference = service.create_reference(
        project["id"],
        "reference.png",
        image_bytes(),
    )
    audio_reference = service.create_reference(
        project["id"],
        "reference.wav",
        audio_bytes(),
    )

    assigned = client.patch(
        f"/api/projects/{project['id']}/references/{image_reference['id']}",
        json={"role": "palette"},
    )
    assert assigned.status_code == 200
    assert assigned.json()["role"] == "palette"
    reopened_service = ProjectAssetService(tmp_path)
    assert reopened_service.get_reference(
        project["id"],
        image_reference["id"],
    )["role"] == "palette"

    cleared = client.patch(
        f"/api/projects/{project['id']}/references/{image_reference['id']}",
        json={"role": None},
    )
    invalid_role = client.patch(
        f"/api/projects/{project['id']}/references/{image_reference['id']}",
        json={"role": "music"},
    )
    audio_role = client.patch(
        f"/api/projects/{project['id']}/references/{audio_reference['id']}",
        json={"role": "style"},
    )

    assert cleared.status_code == 200
    assert cleared.json()["role"] is None
    assert service.get_reference(project["id"], image_reference["id"])["role"] is None
    assert invalid_role.status_code == 422
    assert audio_role.status_code == 415


def test_reference_palette_endpoint_returns_limited_colors_and_provenance(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    source = Image.new("RGB", (4, 1))
    source.putdata([(255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)])
    data = io.BytesIO()
    source.save(data, format="PNG")
    reference = service.create_reference(
        project["id"],
        "palette-source.png",
        data.getvalue(),
    )

    response = client.get(
        f"/api/projects/{project['id']}/references/{reference['id']}/palette",
        params={"max_colors": 2},
    )

    assert response.status_code == 200
    result = response.json()
    assert len(result["colors"]) <= 2
    assert result["source_reference"] == {
        "project_id": project["id"],
        "reference_id": reference["id"],
        "sha256": reference["sha256"],
        "original_filename": "palette-source.png",
    }


def test_reference_palette_endpoint_rejects_audio_and_out_of_range_limits(
    tmp_path, monkeypatch
):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    audio_reference = service.create_reference(
        project["id"],
        "sample.wav",
        audio_bytes(),
    )

    audio_response = client.get(
        f"/api/projects/{project['id']}/references/{audio_reference['id']}/palette"
    )
    invalid_limit = client.get(
        f"/api/projects/{project['id']}/references/{audio_reference['id']}/palette",
        params={"max_colors": 257},
    )

    assert audio_response.status_code == 415
    assert invalid_limit.status_code == 422


def test_reference_upload_rejects_unsupported_and_oversized_content(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path, max_upload_bytes=32)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()

    oversized = client.post(
        f"/api/projects/{project['id']}/references",
        files={"file": ("large.png", b"x" * 33, "image/png")},
    )
    unsupported = client.post(
        f"/api/projects/{project['id']}/references",
        files={"file": ("fake.png", b"not an image", "image/png")},
    )

    assert oversized.status_code == 413
    assert unsupported.status_code == 415


def test_project_bundle_round_trip_preserves_metadata_and_original_reference(tmp_path):
    service = ProjectAssetService(tmp_path)
    project = service.create_project(
        "Portable project",
        "Bundle test",
        ["sprites"],
        {"canvas": {"width": 64}},
    )
    original = image_bytes()
    reference = service.create_reference(
        project["id"],
        "reference.png",
        original,
        role="palette",
        source="artist-provided",
    )
    editor_state = b"\x00Yjs project state"
    service.save_editor_state(project["id"], editor_state)
    asset_pipeline_state = {
        "schema_version": 1,
        "provider_recipes": [],
    }
    service.save_asset_pipeline_state(project["id"], asset_pipeline_state)

    bundle = service.export_project_bundle(project["id"])
    restored_service = ProjectAssetService(tmp_path / "restored")
    restored = restored_service.import_project_bundle(bundle)
    restored_reference = restored_service.list_references(restored["id"])[0]

    assert restored["id"] != project["id"]
    assert restored["name"] == project["name"]
    assert restored["description"] == project["description"]
    assert restored["tags"] == project["tags"]
    assert restored["config"] == project["config"]
    assert restored_service.get_editor_state(restored["id"]) == editor_state
    assert (
        restored_service.get_asset_pipeline_state(restored["id"])
        == normalized_asset_pipeline_state(asset_pipeline_state)
    )
    assert restored_reference["id"] != reference["id"]
    assert restored_reference["sha256"] == reference["sha256"]
    assert restored_service.reference_content_path(
        restored["id"], restored_reference["id"]
    ).read_bytes() == original


def test_project_bundle_imports_legacy_v1_without_editor_state(tmp_path):
    manifest = {
        "format_version": 1,
        "project": {"name": "Legacy bundle", "description": "", "tags": [], "config": {}},
        "references": [],
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))

    service = ProjectAssetService(tmp_path)
    imported = service.import_project_bundle(buffer.getvalue())

    assert imported["name"] == "Legacy bundle"
    assert service.get_editor_state(imported["id"]) is None


def test_project_bundle_rejects_changed_editor_state_bytes(tmp_path):
    source = ProjectAssetService(tmp_path / "source")
    project = source.create_project("State integrity", "", [], {})
    source.save_editor_state(project["id"], b"\x00Yjs state")
    exported = source.export_project_bundle(project["id"])
    tampered = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(exported), "r") as original:
        with zipfile.ZipFile(tampered, "w") as modified:
            for entry in original.infolist():
                contents = original.read(entry.filename)
                if entry.filename == "editor-state.yjs":
                    contents = contents[:-1] + bytes([contents[-1] ^ 1])
                modified.writestr(entry.filename, contents)

    destination = ProjectAssetService(tmp_path / "destination")
    with pytest.raises(ValueError, match="Editor-state checksum"):
        destination.import_project_bundle(tampered.getvalue())

    assert destination.list_projects() == []


def test_project_bundle_rejects_changed_asset_pipeline_state_bytes(tmp_path):
    source = ProjectAssetService(tmp_path / "source")
    project = source.create_project("Asset pipeline state", "", [], {})
    source.save_asset_pipeline_state(
        project["id"], {"schema_version": 1, "provider_recipes": []}
    )
    exported = source.export_project_bundle(project["id"])
    tampered = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(exported), "r") as original:
        with zipfile.ZipFile(tampered, "w") as modified:
            for entry in original.infolist():
                contents = original.read(entry.filename)
                if entry.filename == "asset-pipeline-state.json":
                    contents = contents[:-1] + bytes([contents[-1] ^ 1])
                modified.writestr(entry.filename, contents)

    destination = ProjectAssetService(tmp_path / "destination")
    with pytest.raises(ValueError, match="Asset-pipeline-state checksum"):
        destination.import_project_bundle(tampered.getvalue())

    assert destination.list_projects() == []


def test_project_bundle_rejects_unsafe_paths_before_creating_a_project(tmp_path):
    service = ProjectAssetService(tmp_path)
    manifest = {
        "format_version": 1,
        "project": {"name": "Unsafe", "description": "", "tags": [], "config": {}},
        "references": [],
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("../outside.txt", "not allowed")

    with pytest.raises(ValueError, match="unsafe or duplicate path"):
        service.import_project_bundle(buffer.getvalue())

    assert service.list_projects() == []


def test_project_bundle_rejects_changed_reference_bytes(tmp_path):
    source = ProjectAssetService(tmp_path / "source")
    project = source.create_project("Integrity test", "", [], {})
    source.create_reference(project["id"], "ref.png", image_bytes())
    exported = source.export_project_bundle(project["id"])
    tampered = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(exported), "r") as original:
        with zipfile.ZipFile(tampered, "w") as modified:
            for entry in original.infolist():
                contents = original.read(entry.filename)
                if entry.filename.startswith("references/"):
                    contents = contents[:-1] + bytes([contents[-1] ^ 1])
                modified.writestr(entry.filename, contents)

    destination = ProjectAssetService(tmp_path / "destination")
    with pytest.raises(ValueError, match="checksum"):
        destination.import_project_bundle(tampered.getvalue())

    assert destination.list_projects() == []


def test_project_bundle_rolls_back_if_decoded_media_fails_validation(tmp_path):
    content = b"corrupt image bytes"
    reference_id = str(uuid4())
    manifest = {
        "format_version": 1,
        "project": {"name": "Invalid media", "description": "", "tags": [], "config": {}},
        "references": [
            {
                "id": reference_id,
                "original_filename": "corrupt.png",
                "media_type": "image",
                "media_format": "png",
                "size_bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
                "role": None,
                "source": None,
            }
        ],
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr(f"references/{reference_id}/original.png", content)

    service = ProjectAssetService(tmp_path)
    with pytest.raises(ValueError, match="invalid or unsupported reference"):
        service.import_project_bundle(buffer.getvalue())

    assert service.list_projects() == []
    assert not list((tmp_path / ".trash").iterdir())


def test_project_bundle_endpoints_export_and_import(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()
    data = image_bytes()
    assert service.create_reference(project["id"], "ref.png", data)["size_bytes"] == len(data)

    exported = client.get(f"/api/projects/{project['id']}/bundle")
    imported = client.post(
        "/api/projects/bundle",
        files={"file": ("project.zip", exported.content, "application/zip")},
    )

    assert exported.status_code == 200
    assert exported.headers["content-type"] == "application/zip"
    assert imported.status_code == 201
    imported_project = imported.json()
    assert imported_project["id"] != project["id"]
    assert len(service.list_references(imported_project["id"])) == 1

    invalid = client.post(
        "/api/projects/bundle",
        files={"file": ("invalid.zip", b"not a bundle", "application/zip")},
    )
    assert invalid.status_code == 400


def test_project_bundle_endpoints_enforce_configured_size_limit(tmp_path, monkeypatch):
    service = ProjectAssetService(tmp_path, max_bundle_bytes=32)
    monkeypatch.setattr(project_routes, "project_asset_service", service)
    project = create_project()

    oversized_export = client.get(f"/api/projects/{project['id']}/bundle")
    oversized_import = client.post(
        "/api/projects/bundle",
        files={"file": ("large.zip", b"x" * 33, "application/zip")},
    )

    assert oversized_export.status_code == 413
    assert oversized_import.status_code == 413
