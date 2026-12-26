import pytest
from fastapi.testclient import TestClient
from app import app

from ai_models.multimodal import (
    AgenticAI,
    MultimodalGenerationUnavailableError,
    MultimodalManager,
)

client = TestClient(app)


def test_cross_modal_generation_is_reported_as_unavailable():
    manager = MultimodalManager()

    with pytest.raises(MultimodalGenerationUnavailableError, match="not implemented"):
        manager.GetAudioFromImage("encoded-image", "ambient sound")

    with pytest.raises(MultimodalGenerationUnavailableError, match="not implemented"):
        manager.GetImageFromAudio("encoded-audio", "abstract image")


def test_agent_manifest_advertises_only_implemented_or_safe_asset_tools():
    response = client.get("/api/tools/manifest")

    assert response.status_code == 200
    names = {tool["name"] for tool in response.json()["tools"]}
    assert names == {
        "image.generate",
        "image.checkpoints.list",
        "asset.project.get-state",
        "asset.candidate.validate",
        "asset.pack.export",
        "asset.pack.import",
    }


def test_external_tool_manifest_has_strict_image_generation_schema():
    response = client.get("/api/tools/manifest")
    tool = next(tool for tool in response.json()["tools"] if tool["name"] == "image.generate")

    assert tool["requires_review"] is True
    assert tool["parameters"]["required"] == ["prompt"]
    assert tool["parameters"]["additionalProperties"] is False
    assert tool["parameters"]["properties"]["num_variations"]["enum"] == [1]
    assert tool["parameters"]["properties"]["comfy_checkpoint"]["type"] == "string"
    exact_slot = tool["parameters"]["properties"]["exact_slot"]
    assert "slot_id" in exact_slot["properties"]
    assert exact_slot["properties"]["allowed_opaque_bounds"]["additionalProperties"] is False

    candidate_tool = next(
        tool for tool in response.json()["tools"]
        if tool["name"] == "asset.candidate.validate"
    )
    candidate_schema = candidate_tool["parameters"]["properties"]["candidate"]
    assert candidate_schema["required"] == [
        "schema_version",
        "candidate_id",
        "part_id",
        "provider_recipe_id",
        "assets",
    ]


def test_external_tool_can_list_comfy_checkpoints(monkeypatch):
    async def fake_checkpoints():
        return ["sd_xl_base_1.0.safetensors"]

    async def fake_proxy_ready():
        return True

    monkeypatch.setattr("routes.art._fetch_comfy_checkpoints", fake_checkpoints)
    monkeypatch.setattr("routes.art._comfy_proxy_ready", fake_proxy_ready)

    response = client.post(
        "/api/tools/call",
        json={"tool_name": "image.checkpoints.list", "arguments": {}},
    )

    assert response.status_code == 200
    assert response.json() == {
        "tool_name": "image.checkpoints.list",
        "status": "success",
        "result": {
            "checkpoints": ["sd_xl_base_1.0.safetensors"],
            "default_checkpoint": "sd_xl_base_1.0.safetensors",
            "proxy_ready": True,
        },
        "error": None,
    }
    invalid = client.post(
        "/api/tools/call",
        json={
            "tool_name": "image.checkpoints.list",
            "arguments": {"unknown": True},
        },
    )
    assert invalid.json()["status"] == "error"
    assert invalid.json()["error"] == "invalid_arguments"


def test_tool_call_rejects_unknown_arguments_and_dimensions(monkeypatch):
    response = client.post(
        "/api/tools/call",
        json={
            "tool_name": "image.generate",
            "arguments": {"prompt": "exact slot", "width": 510, "height": 512},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "error"
    assert "invalid_arguments.width" in body["error"]


def test_mcp_generation_uses_the_same_installed_comfy_checkpoint_config(monkeypatch):
    received = {}

    async def fake_checkpoints():
        return ["sd_xl_base_1.0.safetensors"]

    async def fake_generate(prompt, seed, gen_config):
        received.update(gen_config)
        return {
            "image_base64": "encoded",
            "seed": seed,
            "backend": "comfy",
        }

    monkeypatch.setattr("routes.art._fetch_comfy_checkpoints", fake_checkpoints)
    monkeypatch.setattr("routes.ai_tools.art_service.generate", fake_generate)

    response = client.post(
        "/api/tools/call",
        json={
            "tool_name": "image.generate",
            "arguments": {
                "prompt": "exact slot",
                "provider_id": "comfy",
                "model": "sdxl",
                "comfy_checkpoint": "sd_xl_base_1.0.safetensors",
            },
        },
    )

    assert response.status_code == 200
    assert response.json()["status"] == "success"
    assert received["comfy_checkpoint"] == "sd_xl_base_1.0.safetensors"


def test_mcp_initialize_list_and_call(monkeypatch):
    async def fake_generate(prompt, seed, gen_config):
        assert prompt == "A 128x128 hero head"
        assert seed == 7
        assert gen_config["steps"] == 20
        assert gen_config["exact_slot"]["slot_id"] == "slot.hero.head"
        assert gen_config["render_scale"] == 2
        return {
            "image_base64": "encoded",
            "seed": seed,
            "backend": "test",
            "provider": "diffusers",
        }

    monkeypatch.setattr("routes.ai_tools.art_service.generate", fake_generate)

    initialize = client.post(
        "/api/tools/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
    )
    assert initialize.status_code == 200
    assert initialize.json()["result"]["serverInfo"]["name"] == "artifex-studio"

    listed = client.post(
        "/api/tools/mcp",
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    )
    assert listed.status_code == 200
    assert listed.json()["result"]["tools"][0]["name"] == "image.generate"

    called = client.post(
        "/api/tools/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "image.generate",
                "arguments": {
                    "prompt": "A 128x128 hero head",
                    "seed": 7,
                    "exact_slot": {
                        "slot_id": "slot.hero.head",
                        "part_id": "part.hero.head",
                        "bone_id": "bone.head",
                        "width": 128,
                        "height": 128,
                        "anchor": {"x": 64, "y": 32},
                        "allowed_opaque_bounds": {
                            "min_x": 0,
                            "min_y": 0,
                            "max_x": 127,
                            "max_y": 127,
                        },
                        "required_channels": ["base_rgb", "alpha"],
                        "prompt": "exact hero head",
                        "candidate_count": 1,
                        "retry_count": 0,
                    },
                    "render_scale": 2,
                },
            },
        },
    )
    assert called.status_code == 200
    result = called.json()["result"]
    assert result["isError"] is False
    assert result["structuredContent"]["requires_review"] is True


@pytest.mark.asyncio
async def test_workflow_without_context_reports_unsupported_step():
    result = await AgenticAI().ExecuteWorkflow(
        {"steps": [{"type": "image_generation", "name": "Create image"}]}
    )

    assert result["status"] == "failed"
    assert result["steps"][0]["status"] == "failed"
    assert result["errors"] == [
        "Workflow step type 'image_generation' is not implemented."
    ]


@pytest.mark.asyncio
async def test_workflow_rejects_malformed_steps():
    with pytest.raises(ValueError, match="'steps' must be a list"):
        await AgenticAI().ExecuteWorkflow({"steps": None})
