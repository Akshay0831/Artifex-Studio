import asyncio
import base64
import copy
import hashlib
import json
import logging
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Any, Awaitable, Callable, Dict, List, Mapping, Optional, Tuple

from comfy_sdk import Comfy
from pydantic import ValidationError

from config.config import settings
from models.asset_pipeline_schemas import ProviderRecipeV1


logger = logging.getLogger("studio.backend.services.generation_provider")


class GenerationProviderError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class GenerationProviderRequest:
    operation: str
    prompt: str
    seed: int
    config: Dict[str, Any] = field(default_factory=dict)
    stream_callback: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None


@dataclass(frozen=True)
class GenerationProviderResult:
    status: str
    provider_id: str
    backend: str
    image_base64: Optional[str] = None
    seed: Optional[int] = None
    job_id: Optional[str] = None
    metadata: Dict[str, Any] = field(default_factory=dict)
    error_code: Optional[str] = None
    error_message: Optional[str] = None


class GenerationProvider(ABC):
    provider_id: str
    capabilities: frozenset[str]

    @abstractmethod
    async def generate(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        pass

    @abstractmethod
    async def generate_batch(
        self, requests: List[GenerationProviderRequest]
    ) -> List[GenerationProviderResult]:
        pass

    @abstractmethod
    async def submit(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        pass

    @abstractmethod
    async def recover_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        pass

    @abstractmethod
    async def cancel_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        pass


class DiffusersImageProvider(GenerationProvider):
    provider_id = "diffusers"
    capabilities = frozenset({"image_generation", "batch_image_generation"})

    def __init__(
        self,
        generate_callback: Callable[
            [GenerationProviderRequest], Awaitable[GenerationProviderResult]
        ],
        batch_callback: Optional[
            Callable[
                [List[GenerationProviderRequest]],
                Awaitable[List[GenerationProviderResult]],
            ]
        ] = None,
    ):
        self._generate_callback = generate_callback
        self._batch_callback = batch_callback

    async def generate(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        return await self._generate_callback(request)

    async def generate_batch(
        self, requests: List[GenerationProviderRequest]
    ) -> List[GenerationProviderResult]:
        if self._batch_callback is not None:
            return await self._batch_callback(requests)
        return [await self.generate(request) for request in requests]

    async def submit(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        result = await self.generate(request)
        return GenerationProviderResult(
            status="completed",
            provider_id=self.provider_id,
            backend=result.backend,
            image_base64=result.image_base64,
            seed=result.seed,
            metadata=result.metadata,
        )

    async def recover_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        raise GenerationProviderError(
            "job_recovery_unavailable",
            "Diffusers generation does not expose durable job recovery",
        )

    async def cancel_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        raise GenerationProviderError(
            "job_cancellation_unavailable",
            "Diffusers generation does not expose durable job cancellation",
        )


class ComfyImageProvider(GenerationProvider):
    provider_id = "comfy"
    capabilities = frozenset({"image_generation", "batch_image_generation"})
    supported_api_contract_version = "2.0.0"
    default_job_timeout_seconds = 300
    default_output_node_id = "7"
    default_input_mapping = {
        "prompt": "2.text",
        "negative_prompt": "3.text",
        "seed": "5.seed",
        "steps": "5.steps",
        "cfg": "5.cfg",
        "width": "4.width",
        "height": "4.height",
    }

    def __init__(self, client_factory: Callable[..., Comfy] = Comfy):
        self._client_factory = client_factory

    @staticmethod
    def _workflow_hash(workflow_graph: Mapping[str, Any]) -> str:
        serialized = json.dumps(
            workflow_graph,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(serialized).hexdigest()

    @staticmethod
    def _provider_recipe(
        config: Mapping[str, Any],
    ) -> Optional[ProviderRecipeV1]:
        recipe = config.get("provider_recipe")
        if recipe is None:
            return None
        try:
            return ProviderRecipeV1.model_validate(recipe)
        except ValidationError as error:
            raise GenerationProviderError(
                "invalid_provider_recipe",
                "Comfy provider recipe is invalid",
            ) from error

    @staticmethod
    def _validate_recipe(
        recipe: ProviderRecipeV1,
        workflow_graph: Mapping[str, Any],
        config: Mapping[str, Any],
    ) -> None:
        if recipe.api_contract_version != ComfyImageProvider.supported_api_contract_version:
            raise GenerationProviderError(
                "unsupported_api_contract",
                f"Comfy provider supports API contract "
                f"{ComfyImageProvider.supported_api_contract_version}, "
                f"not {recipe.api_contract_version}",
            )
        workflow_hash = ComfyImageProvider._workflow_hash(workflow_graph)
        if workflow_hash != recipe.workflow_hash:
            raise GenerationProviderError(
                "workflow_hash_mismatch",
                "Comfy workflow hash does not match the provider recipe",
            )
        model_hash = config.get("model_hash")
        if model_hash is not None and model_hash != recipe.model_hash:
            raise GenerationProviderError(
                "model_hash_mismatch",
                "Comfy model hash does not match the provider recipe",
            )
        lora_hash = config.get("lora_hash")
        if recipe.lora is not None and lora_hash != recipe.lora.adapter_hash:
            raise GenerationProviderError(
                "lora_hash_mismatch",
                "Comfy LoRA hash does not match the provider recipe",
            )
        custom_node_versions = config.get("custom_node_versions", {})
        if not isinstance(custom_node_versions, dict):
            raise GenerationProviderError(
                "invalid_custom_node_versions",
                "Custom-node versions must be an object",
            )
        for requirement in recipe.required_custom_nodes:
            if custom_node_versions.get(requirement.node_id) != requirement.version:
                raise GenerationProviderError(
                    "custom_node_version_mismatch",
                    f"Custom node '{requirement.node_id}' does not match "
                    f"the provider recipe",
                )

    @staticmethod
    def _input_mapping(
        request: GenerationProviderRequest,
        recipe: Optional[ProviderRecipeV1],
    ) -> Mapping[str, str]:
        mapping = (
            recipe.input_mapping
            if recipe is not None
            else request.config.get("input_mapping")
        )
        if not isinstance(mapping, dict) or not mapping:
            raise GenerationProviderError(
                "missing_input_mapping",
                "Comfy provider requires a non-empty input mapping",
            )
        return mapping

    @staticmethod
    def _output_node_id(
        request: GenerationProviderRequest,
        recipe: Optional[ProviderRecipeV1],
    ) -> str:
        output_node_id = request.config.get("output_node_id")
        if output_node_id is None and recipe is not None:
            output_node_id = recipe.output_mapping.get("image")
        if output_node_id is None and recipe is None:
            output_node_id = ComfyImageProvider.default_output_node_id
        if not isinstance(output_node_id, str) or not output_node_id:
            raise GenerationProviderError(
                "missing_output_node",
                "Comfy provider requires an output node ID",
            )
        return output_node_id

    @staticmethod
    def _requested_dimensions(
        config: Dict[str, Any],
    ) -> Optional[Tuple[int, int]]:
        width = config.get("width")
        height = config.get("height")
        if width is None and height is None:
            return None
        if (
            type(width) is not int
            or type(height) is not int
            or not 64 <= width <= 2048
            or not 64 <= height <= 2048
            or width % 8 != 0
            or height % 8 != 0
        ):
            raise GenerationProviderError(
                "invalid_generation_dimensions",
                "Generation dimensions must be 64-2048 pixels per side and divisible by 8.",
            )
        return width, height

    @staticmethod
    def _validate_dimension_mapping(
        workflow_graph: Dict[str, Any],
        input_mapping: Mapping[str, Any],
    ) -> None:
        for field_name in ("width", "height"):
            target = input_mapping.get(field_name)
            if not isinstance(target, str) or "." not in target:
                raise GenerationProviderError(
                    "unsupported_generation_dimensions",
                    f"Comfy workflow must map requested {field_name} to an input.",
                )
            node_id, input_name = target.split(".", 1)
            node = workflow_graph.get(node_id)
            inputs = node.get("inputs") if isinstance(node, dict) else None
            if not isinstance(inputs, dict) or input_name not in inputs:
                raise GenerationProviderError(
                    "invalid_dimension_mapping",
                    f"Comfy workflow has no input for mapped {field_name}.",
                )

    @staticmethod
    def _build_workflow(
        request: GenerationProviderRequest,
        recipe: Optional[ProviderRecipeV1],
    ) -> Any:
        workflow_graph = request.config.get("workflow_graph")
        built_in_workflow = workflow_graph is None
        if built_in_workflow:
            model = request.config.get("model", "sdxl")
            if model != "sdxl":
                raise GenerationProviderError(
                    "unsupported_workflow_profile",
                    "The built-in Comfy workflow currently supports SDXL only",
                )
            checkpoint = request.config.get(
                "comfy_checkpoint",
                settings.COMFY_DEFAULT_CHECKPOINT,
            )
            if (
                not isinstance(checkpoint, str)
                or not checkpoint
                or "\\" in checkpoint
                or ":" in checkpoint
                or checkpoint.startswith("/")
                or any(part in {"", ".", ".."} for part in checkpoint.split("/"))
                or PurePosixPath(checkpoint).is_absolute()
            ):
                raise GenerationProviderError(
                    "invalid_comfy_checkpoint",
                    "Comfy checkpoint must be an installed relative checkpoint ID",
                )
            workflow_graph = {
                "1": {
                    "class_type": "CheckpointLoaderSimple",
                    "inputs": {"ckpt_name": checkpoint},
                },
                "2": {
                    "class_type": "CLIPTextEncode",
                    "inputs": {"text": "", "clip": ["1", 1]},
                },
                "3": {
                    "class_type": "CLIPTextEncode",
                    "inputs": {"text": "", "clip": ["1", 1]},
                },
                "4": {
                    "class_type": "EmptyLatentImage",
                    "inputs": {"width": 1024, "height": 1024, "batch_size": 1},
                },
                "5": {
                    "class_type": "KSampler",
                    "inputs": {
                        "seed": 0,
                        "steps": 20,
                        "cfg": 7.0,
                        "sampler_name": "euler",
                        "scheduler": "normal",
                        "denoise": 1.0,
                        "model": ["1", 0],
                        "positive": ["2", 0],
                        "negative": ["3", 0],
                        "latent_image": ["4", 0],
                    },
                },
                "6": {
                    "class_type": "VAEDecode",
                    "inputs": {"samples": ["5", 0], "vae": ["1", 2]},
                },
                "7": {
                    "class_type": "SaveImage",
                    "inputs": {"filename_prefix": "Artifex", "images": ["6", 0]},
                },
            }
        elif not isinstance(workflow_graph, dict) or not workflow_graph:
            raise GenerationProviderError(
                "invalid_workflow_graph",
                "Comfy workflow graph must be a non-empty API-format object",
            )
        if recipe is not None:
            ComfyImageProvider._validate_recipe(
                recipe, workflow_graph, request.config
            )

        dimensions = ComfyImageProvider._requested_dimensions(request.config)
        if recipe is None and built_in_workflow:
            input_mapping = request.config.get(
                "input_mapping",
                ComfyImageProvider.default_input_mapping,
            )
        else:
            input_mapping = ComfyImageProvider._input_mapping(request, recipe)
        if not isinstance(input_mapping, dict) or not input_mapping:
            raise GenerationProviderError(
                "missing_input_mapping",
                "Comfy provider requires a non-empty input mapping",
            )
        if dimensions is not None:
            ComfyImageProvider._validate_dimension_mapping(
                workflow_graph, input_mapping
            )
        workflow = copy.deepcopy(workflow_graph)
        values = {
            "prompt": request.prompt,
            "negative_prompt": request.config.get("negative_prompt", ""),
            "seed": request.seed,
            "steps": request.config.get("steps", 20),
            "cfg": request.config.get("cfg", 7.0),
            "width": request.config.get("width"),
            "height": request.config.get("height"),
            "lora": request.config.get("lora"),
        }
        for field_name, target in input_mapping.items():
            value = values.get(field_name)
            if value is None:
                continue
            if not isinstance(target, str) or "." not in target:
                raise GenerationProviderError(
                    "invalid_input_mapping",
                    f"Input mapping '{field_name}' must use node_id.field",
                )
            node_id, field = target.split(".", 1)
            node = workflow.setdefault(node_id, {})
            inputs = node.setdefault("inputs", {})
            inputs[field] = value
        return workflow

    def _client(self, request: GenerationProviderRequest) -> Comfy:
        api_key = request.config.get("api_key")
        if api_key is not None and not isinstance(api_key, str):
            raise GenerationProviderError(
                "invalid_api_key",
                "Comfy API key must be a string",
            )
        return self._client_factory(api_key=api_key)

    async def submit(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        recipe = self._provider_recipe(request.config)
        workflow_graph = self._build_workflow(request, recipe)
        client = self._client(request)
        workflow = client.workflows.from_json(workflow_graph)
        idempotency_key = request.config.get("idempotency_key")
        if idempotency_key is not None and not isinstance(idempotency_key, str):
            raise GenerationProviderError(
                "invalid_idempotency_key",
                "Comfy idempotency key must be a string",
            )
        try:
            job = await asyncio.to_thread(
                client.submit,
                workflow,
                idempotency_key=idempotency_key,
            )
        except Exception as error:
            raise GenerationProviderError(
                "submit_failed",
                f"Comfy workflow submission failed: {error}",
            ) from error
        return GenerationProviderResult(
            status="submitted",
            provider_id=self.provider_id,
            backend="comfy",
            seed=request.seed,
            job_id=job.id,
            metadata={"workflow_hash": self._workflow_hash(workflow_graph)},
        )

    async def _result_from_job(
        self,
        request: GenerationProviderRequest,
        job: Any,
        recipe: Optional[ProviderRecipeV1],
    ) -> GenerationProviderResult:
        timeout = request.config.get("timeout")
        if timeout is None:
            timeout = (
                recipe.timeout_seconds
                if recipe is not None
                else self.default_job_timeout_seconds
            )
        if type(timeout) is not int or not 1 <= timeout <= 3600:
            raise GenerationProviderError(
                "invalid_job_timeout",
                "Comfy job timeout must be an integer between 1 and 3600 seconds",
            )
        try:
            await asyncio.to_thread(job.wait, timeout=timeout)
            await asyncio.to_thread(job.result)
        except TimeoutError as error:
            raise GenerationProviderError(
                "job_timeout",
                f"Comfy job {job.id} timed out after {timeout} seconds",
            ) from error
        except Exception as error:
            raise GenerationProviderError(
                "job_failed",
                f"Comfy job {job.id} failed: {error}",
            ) from error
        output_node_id = self._output_node_id(request, recipe)
        outputs = job.get_outputs(output_node_id)
        if not outputs:
            raise GenerationProviderError(
                "missing_output",
                f"Comfy job {job.id} returned no output from node "
                f"{output_node_id}",
            )
        try:
            image_bytes = await asyncio.to_thread(outputs[0].to_bytes)
        except Exception as error:
            raise GenerationProviderError(
                "output_download_failed",
                f"Comfy job {job.id} output download failed: {error}",
            ) from error
        return GenerationProviderResult(
            status="completed",
            provider_id=self.provider_id,
            backend="comfy",
            image_base64=base64.b64encode(image_bytes).decode("ascii"),
            seed=request.seed,
            job_id=job.id,
            metadata={"output_node_id": output_node_id},
        )

    async def generate(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        submitted = await self.submit(request)
        if submitted.job_id is None:
            raise GenerationProviderError(
                "missing_job_id",
                "Comfy submission returned no job ID",
            )
        return await self.recover_job(request, submitted.job_id)

    async def generate_batch(
        self, requests: List[GenerationProviderRequest]
    ) -> List[GenerationProviderResult]:
        return [await self.generate(request) for request in requests]

    async def recover_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        recipe = self._provider_recipe(request.config)
        client = self._client(request)
        try:
            job = await asyncio.to_thread(client.jobs.get, job_id)
        except Exception as error:
            raise GenerationProviderError(
                "job_lookup_failed",
                f"Comfy job lookup failed for {job_id}: {error}",
            ) from error
        return await self._result_from_job(request, job, recipe)

    async def cancel_job(
        self,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        client = self._client(request)
        try:
            job = await asyncio.to_thread(client.jobs.get, job_id)
            await asyncio.to_thread(job.cancel)
        except Exception as error:
            raise GenerationProviderError(
                "job_cancel_failed",
                f"Comfy job cancellation failed for {job_id}: {error}",
            ) from error
        return GenerationProviderResult(
            status="cancel_requested",
            provider_id=self.provider_id,
            backend="comfy",
            seed=request.seed,
            job_id=job_id,
        )


class GenerationProviderRegistry:
    def __init__(self):
        self._providers: Dict[str, GenerationProvider] = {}

    def register(self, provider: GenerationProvider) -> None:
        if provider.provider_id in self._providers:
            raise GenerationProviderError(
                "duplicate_provider",
                f"Generation provider '{provider.provider_id}' is already registered",
            )
        self._providers[provider.provider_id] = provider

    def get(self, provider_id: str) -> GenerationProvider:
        provider = self._providers.get(provider_id)
        if provider is None:
            raise GenerationProviderError(
                "provider_unavailable",
                f"Generation provider '{provider_id}' is unavailable",
            )
        return provider

    def require_capability(
        self,
        provider_id: str,
        capability_id: str,
    ) -> None:
        provider = self.get(provider_id)
        if capability_id not in provider.capabilities:
            raise GenerationProviderError(
                "unsupported_provider_capability",
                f"Generation provider '{provider_id}' does not support '{capability_id}'",
            )

    def list_capabilities(self, provider_id: str) -> frozenset[str]:
        return self.get(provider_id).capabilities

    def list_providers(self) -> List[Tuple[str, frozenset[str]]]:
        return [
            (provider_id, self._providers[provider_id].capabilities)
            for provider_id in sorted(self._providers)
        ]

    async def generate(
        self,
        provider_id: str,
        request: GenerationProviderRequest,
    ) -> GenerationProviderResult:
        return await self.get(provider_id).generate(request)

    async def generate_batch(
        self,
        provider_id: str,
        requests: List[GenerationProviderRequest],
    ) -> List[GenerationProviderResult]:
        return await self.get(provider_id).generate_batch(requests)

    async def submit(
        self,
        provider_id: str,
        request: GenerationProviderRequest,
    ) -> GenerationProviderResult:
        return await self.get(provider_id).submit(request)

    async def recover_job(
        self,
        provider_id: str,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        return await self.get(provider_id).recover_job(request, job_id)

    async def cancel_job(
        self,
        provider_id: str,
        request: GenerationProviderRequest,
        job_id: str,
    ) -> GenerationProviderResult:
        return await self.get(provider_id).cancel_job(request, job_id)


generation_provider_registry = GenerationProviderRegistry()
