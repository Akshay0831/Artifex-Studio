import asyncio
import base64
import io
import socket
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image
from fastapi.testclient import TestClient

import app as backend_app
from app import app
from routes import art as art_routes
from routes.art import art_service
from config.api_key_manager import api_key_manager
from ai_models.model_types import ModelType
from services.generation_provider import (
    GenerationProviderResult,
    generation_provider_registry,
)


client = TestClient(app)


def test_lifespan_starts_and_stops_its_loopback_comfy_proxy(monkeypatch):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    proxy_url = f"http://127.0.0.1:{port}"
    monkeypatch.setattr(backend_app.settings, "COMFY_BASE_URL", proxy_url)
    monkeypatch.setattr(backend_app.settings, "COMFY_PROXY_AUTOSTART", True)

    with TestClient(app):
        response = httpx.get(f"{proxy_url}/api/v2/health", timeout=2)
        assert response.status_code == 200
        assert response.json()["status"] == "healthy"

    with pytest.raises(httpx.RequestError):
        httpx.get(f"{proxy_url}/api/v2/health", timeout=1)


def test_comfy_checkpoint_discovery_parses_comfy_node_schema(monkeypatch):
    class FakeResponse:
        def raise_for_status(self):
            return None

        def json(self):
            return {
                "CheckpointLoaderSimple": {
                    "input": {
                        "required": {
                            "ckpt_name": [
                                ["sd_xl_base_1.0.safetensors", "models/alternate.safetensors"]
                            ]
                        }
                    }
                }
            }

    class FakeAsyncClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url):
            assert url.endswith("/api/object_info/CheckpointLoaderSimple")
            return FakeResponse()

    monkeypatch.setattr(
        art_routes.httpx,
        "AsyncClient",
        lambda timeout: FakeAsyncClient(),
    )

    assert asyncio.run(art_routes._fetch_comfy_checkpoints()) == [
        "sd_xl_base_1.0.safetensors",
        "models/alternate.safetensors",
    ]


def test_art_route_lists_registered_generation_provider_capabilities():
    response = client.get("/api/art/providers")

    assert response.status_code == 200
    providers = response.json()
    assert [provider["provider_id"] for provider in providers] == ["comfy", "diffusers"]
    assert all(
        provider["capabilities"] == ["batch_image_generation", "image_generation"]
        for provider in providers
    )


def test_art_route_lists_comfy_checkpoints_and_proxy_status(monkeypatch):
    async def fake_checkpoints():
        return ["sd_xl_base_1.0.safetensors", "models/alternate.safetensors"]

    async def fake_proxy_ready():
        return True

    monkeypatch.setattr(art_routes, "_fetch_comfy_checkpoints", fake_checkpoints)
    monkeypatch.setattr(art_routes, "_comfy_proxy_ready", fake_proxy_ready)

    response = client.get("/api/art/comfy/checkpoints")

    assert response.status_code == 200
    assert response.json() == {
        "checkpoints": [
            "sd_xl_base_1.0.safetensors",
            "models/alternate.safetensors",
        ],
        "default_checkpoint": "sd_xl_base_1.0.safetensors",
        "proxy_ready": True,
    }


def test_art_route_resolves_only_an_installed_comfy_checkpoint(monkeypatch):
    received = {}

    async def fake_checkpoints():
        return ["sd_xl_base_1.0.safetensors"]

    async def fake_generate(prompt, seed, gen_config):
        received.update(gen_config)
        return {
            "image_base64": "aGVsbG8=",
            "seed": seed,
            "backend": "comfy",
        }

    monkeypatch.setattr(art_routes, "_fetch_comfy_checkpoints", fake_checkpoints)
    monkeypatch.setattr(
        art_routes.settings,
        "COMFY_DEFAULT_CHECKPOINT",
        "sd_xl_base_1.0.safetensors",
    )
    monkeypatch.setattr(art_service, "generate", fake_generate)

    response = client.post(
        "/api/art/generate",
        json={
            "prompt": "exact slot",
            "seed": 7,
            "config": {"provider_id": "comfy", "model": "sdxl"},
        },
    )

    assert response.status_code == 200
    assert received["comfy_checkpoint"] == "sd_xl_base_1.0.safetensors"


def test_art_route_rejects_comfy_checkpoint_not_reported_by_comfyui(monkeypatch):
    called = False

    async def fake_checkpoints():
        return ["sd_xl_base_1.0.safetensors"]

    async def fake_generate(**_kwargs):
        nonlocal called
        called = True
        return {"image_base64": "aGVsbG8=", "seed": 7, "backend": "comfy"}

    monkeypatch.setattr(art_routes, "_fetch_comfy_checkpoints", fake_checkpoints)
    monkeypatch.setattr(art_service, "generate", fake_generate)

    response = client.post(
        "/api/art/generate",
        json={
            "prompt": "exact slot",
            "seed": 7,
            "config": {
                "provider_id": "comfy",
                "model": "sdxl",
                "comfy_checkpoint": "not-installed.safetensors",
            },
        },
    )

    assert response.status_code == 422
    assert called is False


def test_inpaint_route_returns_not_implemented():
    response = client.post(
        "/api/art/inpaint",
        json={
            "base_image": "base",
            "mask_image": "mask",
            "prompt": "replace the masked area",
        },
    )

    assert response.status_code == 501
    error = response.json()["error"]
    assert error["type"] == "internal_error"
    assert error["message"] == "The server could not complete this request."
    assert error["request_id"] == response.headers["X-Request-ID"]
    assert "Image inpainting is not implemented" not in response.text


def test_generate_route_rejects_credentials_in_resolved_profile():
    response = client.post(
        "/api/art/generate",
        json={
            "prompt": "test",
            "seed": 42,
            "config": {
                "resolved_profile": {
                    "schemaVersion": 1,
                    "styleProfileId": "style.test",
                    "rigRecipeId": None,
                    "variantSetId": None,
                    "channelProfileId": None,
                    "paletteId": None,
                    "providerRecipeId": "recipe.test",
                    "seed": 42,
                    "providerId": "diffusers",
                    "capabilityId": "image_generation",
                    "dimensions": {"width": 512, "height": 512},
                    "postprocessVersion": "exact-slot-palette.v1",
                    "credentialsIncluded": True,
                },
            },
        },
    )

    assert response.status_code == 422


def test_art_route_validates_and_forwards_palette_options(monkeypatch):
    received = {}

    async def fake_generate(prompt, seed, gen_config):
        received.update(gen_config)
        return {
            "image_base64": "aGVsbG8=",
            "seed": seed,
            "backend": "test",
        }

    monkeypatch.setattr(art_service, "generate", fake_generate)

    response = client.post(
        "/api/art/generate",
        json={
            "prompt": "limited palette sprite",
            "seed": 0,
            "palette": {
                "mode": "fixed",
                "colors": ["#112233", "#AABBCC"],
                "preserve_alpha": True,
            },
        },
    )

    assert response.status_code == 200
    assert received["palette"]["mode"] == "fixed"
    assert received["palette"]["colors"] == ["#112233", "#AABBCC"]
    assert response.json()["image_base64"] == "aGVsbG8="


def test_art_route_rejects_invalid_palette_before_generation(monkeypatch):
    called = False

    async def fake_generate(**_kwargs):
        nonlocal called
        called = True
        return {"image_base64": "aGVsbG8=", "seed": 1, "backend": "test"}

    monkeypatch.setattr(art_service, "generate", fake_generate)

    response = client.post(
        "/api/art/generate",
        json={
            "prompt": "limited palette sprite",
            "palette": {"mode": "fixed", "colors": []},
        },
    )

    assert response.status_code == 422
    assert called is False


def test_art_service_applies_palette_to_generated_result(monkeypatch):
    buffer = io.BytesIO()
    source_image = Image.new("RGB", (4, 1))
    source_image.putdata([(x * 50, 255 - x * 50, 100) for x in range(4)])
    source_image.save(buffer, format="PNG")
    generated_image = base64.b64encode(buffer.getvalue()).decode("ascii")

    async def route_and_execute(*_args, **_kwargs):
        return {"backend": "local_gpu"}

    async def generate_local(*_args, **_kwargs):
        return {
            "image_base64": generated_image,
            "seed": 3,
            "backend": "local_gpu",
        }

    monkeypatch.setattr(
        api_key_manager,
        "get_current_profile",
        lambda: SimpleNamespace(api_key="test-key", api_type="replicate", default_model="sdxl"),
    )
    monkeypatch.setattr(art_service, "route_and_execute", route_and_execute)
    monkeypatch.setattr(art_service, "_generate_local", generate_local)

    result = asyncio.run(
        art_service.generate(
            prompt="palette integration test",
            seed=3,
            gen_config={
                "model": "sdxl",
                "palette": {
                    "mode": "maximum",
                    "max_colors": 2,
                    "preserve_alpha": True,
                },
            },
        )
    )

    assert result["palette"]["opaque_color_count"] <= 2


def test_single_diffusers_generation_applies_model_specific_steps(monkeypatch):
    received_steps = []
    received_dimensions = []

    class FakePipeline:
        def __call__(self, **kwargs):
            received_steps.append(kwargs["num_inference_steps"])
            received_dimensions.append((kwargs.get("width"), kwargs.get("height")))
            return SimpleNamespace(images=[Image.new("RGB", (1, 1))])

    monkeypatch.setattr(
        art_service.model_manager,
        "GetPipeline",
        lambda *_args, **_kwargs: FakePipeline(),
    )
    monkeypatch.setattr(art_service, "device", "cpu")

    for model_type, options in (
        (ModelType.SDXL, {"fast_mode": True}),
        (ModelType.FLUX, {"ultra_detail": True}),
        (ModelType.SDXL, {"ultra_detail": True}),
        (ModelType.SDXL, {"width": 512, "height": 256}),
    ):
        result = asyncio.run(
            art_service._generate_local(
                "model option test",
                7,
                {"steps": 30, **options},
                model_type,
            )
        )
        assert result["image_base64"]

    assert received_steps == [15, 45, 30, 30]
    assert received_dimensions == [(None, None), (None, None), (None, None), (512, 256)]


def test_single_diffusers_generation_delivers_progress_from_worker_thread(monkeypatch):
    class FakePipeline:
        def __call__(self, **kwargs):
            kwargs["callback_on_step_end"](self, 0, None, {})
            return SimpleNamespace(images=[Image.new("RGB", (1, 1))])

    monkeypatch.setattr(
        art_service.model_manager,
        "GetPipeline",
        lambda *_args, **_kwargs: FakePipeline(),
    )
    monkeypatch.setattr(art_service, "device", "cpu")

    async def run_generation():
        progress = []
        progress_received = asyncio.Event()

        async def stream_callback(data):
            progress.append(data)
            progress_received.set()

        result = await art_service._generate_local(
            "progress callback test",
            7,
            {"steps": 1},
            ModelType.SDXL,
            stream_callback,
        )
        await asyncio.wait_for(progress_received.wait(), timeout=1)

        assert result["image_base64"]
        assert progress == [{"step": 0, "total_steps": 1, "progress": 100}]

    asyncio.run(run_generation())


def test_batch_diffusers_generation_delivers_progress_from_worker_thread(monkeypatch):
    class FakePipeline:
        def __call__(self, **kwargs):
            kwargs["callback_on_step_end"](self, 0, None, {})
            return SimpleNamespace(images=[Image.new("RGB", (1, 1))])

    monkeypatch.setattr(
        art_service.model_manager,
        "GetPipeline",
        lambda *_args, **_kwargs: FakePipeline(),
    )
    monkeypatch.setattr(art_service, "device", "cpu")

    async def run_generation():
        progress = []
        progress_received = asyncio.Event()

        async def stream_callback(data):
            progress.append(data)
            progress_received.set()

        results = await art_service._generate_batch_local(
            "progress callback test",
            [7],
            {"steps": 1},
            ModelType.SDXL,
            stream_callback,
        )
        await asyncio.wait_for(progress_received.wait(), timeout=1)

        assert len(results) == 1
        assert results[0]["image_base64"]
        assert progress == [{"step": 0, "total_steps": 1, "progress": 100}]

    asyncio.run(run_generation())


def test_diffusers_generation_dimensions_require_supported_sizes():
    assert art_service._resolve_generation_dimensions({"width": 512, "height": 256}) == (
        512,
        256,
    )
    assert art_service._resolve_generation_dimensions({}) is None

    for dimensions in (
        {"width": 512},
        {"width": 513, "height": 256},
        {"width": 32, "height": 256},
        {"width": 4096, "height": 256},
    ):
        try:
            art_service._resolve_generation_dimensions(dimensions)
        except ValueError as error:
            assert "divisible by 8" in str(error)
        else:
            raise AssertionError(f"Expected invalid dimensions to fail: {dimensions}")


def test_art_service_routes_explicit_comfy_provider(monkeypatch):
    received = {}

    async def fake_generate(provider_id, request):
        received["provider_id"] = provider_id
        received["request"] = request
        return GenerationProviderResult(
            status="completed",
            provider_id="comfy",
            backend="comfy",
            image_base64="encoded",
            seed=request.seed,
            job_id="job-1",
        )

    monkeypatch.setattr(
        generation_provider_registry,
        "generate",
        fake_generate,
    )

    result = asyncio.run(
        art_service.generate(
            prompt="provider routing",
            seed=11,
            gen_config={
                "provider_id": "comfy",
                "workflow_graph": {
                    "1": {"inputs": {}, "class_type": "CLIPTextEncode"},
                    "9": {"inputs": {}, "class_type": "SaveImage"},
                },
                "input_mapping": {"prompt": "1.text"},
                "output_node_id": "9",
            },
        )
    )

    assert received["provider_id"] == "comfy"
    assert received["request"].prompt == "provider routing"
    assert result["provider"] == "comfy"
    assert result["job_id"] == "job-1"
