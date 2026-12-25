import base64

import pytest

from services.generation_provider import (
    ComfyImageProvider,
    DiffusersImageProvider,
    GenerationProviderError,
    GenerationProviderRequest,
    GenerationProviderRegistry,
    GenerationProviderResult,
)


def test_registry_rejects_duplicate_provider_ids():
    registry = GenerationProviderRegistry()
    provider = DiffusersImageProvider(
        generate_callback=lambda request: _completed_diffusers(request)
    )

    registry.register(provider)

    with pytest.raises(GenerationProviderError, match="already registered"):
        registry.register(provider)


def test_registry_rejects_unsupported_mask_capability():
    registry = GenerationProviderRegistry()
    registry.register(DiffusersImageProvider(
        generate_callback=lambda request: _completed_diffusers(request)
    ))

    assert "image_generation" in registry.list_capabilities("diffusers")
    assert "image_selection" not in registry.list_capabilities("diffusers")
    with pytest.raises(GenerationProviderError) as error:
        registry.require_capability("diffusers", "image_selection")

    assert error.value.code == "unsupported_provider_capability"


async def _completed_diffusers(request):
    return GenerationProviderResult(
        status="completed",
        provider_id="diffusers",
        backend="local_gpu",
        image_base64="encoded",
        seed=request.seed,
    )


@pytest.mark.asyncio
async def test_diffusers_provider_uses_typed_request():
    provider = DiffusersImageProvider(
        generate_callback=_completed_diffusers,
    )
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={"model": "sdxl"},
    )

    result = await provider.generate(request)

    assert result.status == "completed"
    assert result.image_base64 == "encoded"
    assert result.seed == 7


def test_comfy_maps_requested_dimensions_to_existing_workflow_inputs():
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={
            "width": 512,
            "height": 256,
            "workflow_graph": {
                "1": {"inputs": {"width": 1024, "height": 1024}},
            },
            "input_mapping": {
                "prompt": "1.text",
                "width": "1.width",
                "height": "1.height",
            },
        },
    )

    workflow = ComfyImageProvider._build_workflow(request, None)

    assert workflow["1"]["inputs"]["width"] == 512
    assert workflow["1"]["inputs"]["height"] == 256


def test_comfy_rejects_requested_dimensions_without_workflow_mappings():
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={
            "width": 512,
            "height": 256,
            "workflow_graph": {"1": {"inputs": {"text": ""}}},
            "input_mapping": {"prompt": "1.text"},
        },
    )

    with pytest.raises(
        GenerationProviderError,
        match="must map requested width",
    ) as error:
        ComfyImageProvider._build_workflow(request, None)

    assert error.value.code == "unsupported_generation_dimensions"


def test_comfy_rejects_invalid_requested_dimensions():
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={
            "width": 510,
            "height": 256,
            "workflow_graph": {"1": {"inputs": {"width": 1024, "height": 1024}}},
            "input_mapping": {"width": "1.width", "height": "1.height"},
        },
    )

    with pytest.raises(
        GenerationProviderError,
        match="divisible by 8",
    ) as error:
        ComfyImageProvider._build_workflow(request, None)

    assert error.value.code == "invalid_generation_dimensions"


class FakeWorkflow:
    def __init__(self, graph):
        self.graph = graph


class FakeWorkflowFactory:
    def __init__(self):
        self.graph = None

    def from_json(self, graph):
        self.graph = graph
        return FakeWorkflow(graph)


class FakeOutput:
    def to_bytes(self):
        return b"comfy image"


class FakeJob:
    def __init__(self, job_id="job-1"):
        self.id = job_id
        self.result_called = False
        self.cancel_called = False

    def result(self, timeout=None):
        self.result_called = True

    def get_outputs(self, node_id):
        assert node_id == "9"
        return [FakeOutput()]

    def cancel(self):
        self.cancel_called = True


class FakeJobFactory:
    def __init__(self):
        self.submitted = None
        self.lookup = None

    def submit(self, workflow, *, idempotency_key=None):
        self.submitted = (workflow, idempotency_key)
        return FakeJob()

    def get(self, job_id):
        assert job_id == "job-1"
        self.lookup = job_id
        return FakeJob(job_id)


class FakeComfy:
    def __init__(self, api_key=None):
        assert api_key == "test-key"
        self.workflows = FakeWorkflowFactory()
        self.jobs = FakeJobFactory()

    def submit(self, workflow, *, idempotency_key=None):
        return self.jobs.submit(workflow, idempotency_key=idempotency_key)


@pytest.mark.asyncio
async def test_comfy_provider_submits_and_recovers_job(monkeypatch):
    client = FakeComfy(api_key="test-key")
    provider = ComfyImageProvider(client_factory=lambda api_key=None: client)
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={
            "api_key": "test-key",
            "workflow_graph": {
                "1": {"inputs": {}, "class_type": "CLIPTextEncode"},
                "9": {"inputs": {}, "class_type": "SaveImage"},
            },
            "input_mapping": {"prompt": "1.text", "seed": "1.seed"},
            "output_node_id": "9",
            "idempotency_key": "request-1",
            "timeout": 30,
        },
    )

    submitted = await provider.submit(request)
    recovered = await provider.recover_job(request, submitted.job_id)

    assert submitted.status == "submitted"
    assert submitted.job_id == "job-1"
    assert client.workflows.graph["1"]["inputs"]["text"] == "exact slot"
    assert client.workflows.graph["1"]["inputs"]["seed"] == 7
    assert client.jobs.submitted[1] == "request-1"
    assert client.jobs.lookup == "job-1"
    assert recovered.image_base64 == base64.b64encode(b"comfy image").decode("ascii")
    assert recovered.job_id == "job-1"


@pytest.mark.asyncio
async def test_comfy_provider_rejects_workflow_hash_mismatch():
    provider = ComfyImageProvider(client_factory=lambda api_key=None: FakeComfy(api_key))
    request = GenerationProviderRequest(
        operation="generate_image",
        prompt="exact slot",
        seed=7,
        config={
            "api_key": "test-key",
            "workflow_graph": {
                "1": {"inputs": {}, "class_type": "CLIPTextEncode"},
                "9": {"inputs": {}, "class_type": "SaveImage"},
            },
            "provider_recipe": {
                "schema_version": 1,
                "recipe_id": "recipe.alpha",
                "provider_id": "comfy",
                "capability_id": "image_generation",
                "api_contract_version": "2.0.0",
                "workflow_hash": "f" * 64,
                "model_hash": "a" * 64,
                "input_mapping": {"prompt": "1.text"},
                "output_mapping": {"image": "9"},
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
            },
            "output_node_id": "9",
        },
    )

    with pytest.raises(GenerationProviderError, match="workflow hash"):
        await provider.submit(request)
