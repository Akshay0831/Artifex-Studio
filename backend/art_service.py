import asyncio
import base64
import logging
import time
from concurrent.futures import CancelledError, Future
from typing import Awaitable, Dict, Optional, Any, Callable, List, Tuple, cast

import torch

from config.config import Settings
settings = Settings()
from inference_dispatcher import dispatcher
from utils.telemetry import trace_performance
from utils.cache import generation_cache
from utils.encoding import pil_to_base64
from models.request_schemas import ImagePaletteSettings
from services.palette_service import palette_service
from services.exact_slot_service import exact_slot_service, ExactSlotError
from services.generation_provider import (
    ComfyImageProvider,
    DiffusersImageProvider,
    GenerationProviderError,
    GenerationProviderRequest,
    GenerationProviderResult,
    generation_provider_registry,
)

# Use our real AI implementations instead of mocks
from ai_models.model_manager import ModelManager
from ai_models.device_utils import get_device
from ai_models.model_types import ModelType, QuantizationType

# Mock feedback integration for now (we'll implement this properly later)
class FeedbackIntegration:
    def __init__(self):
        pass
    def RecordScore(self, *args): pass
    def GetAverageScore(self, *args): return 0.0

from utils.batch_processor import batch_processor
from utils.timeout import async_with_timeout
from utils.base_service import BaseStudioService

logger = logging.getLogger("studio.backend.art_service")


def _log_progress_callback_failure(future: Future[None]) -> None:
    try:
        error = future.exception()
    except CancelledError:
        logger.warning("Generation progress callback was cancelled")
        return
    if error is not None:
        logger.error(
            "Generation progress callback failed: %s",
            error,
            exc_info=(type(error), error, error.__traceback__),
        )


def _schedule_progress_callback(
    event_loop: asyncio.AbstractEventLoop,
    stream_callback: Callable[[Dict[str, Any]], Awaitable[None]],
    progress_data: Dict[str, Any],
) -> None:
    async def invoke_callback() -> None:
        await stream_callback(progress_data)

    callback = invoke_callback()
    try:
        future = asyncio.run_coroutine_threadsafe(callback, event_loop)
    except RuntimeError:
        callback.close()
        logger.exception("Could not schedule generation progress callback")
        return
    future.add_done_callback(_log_progress_callback_failure)


class ImageInpaintingUnavailableError(NotImplementedError):
    """Raised because no configured image inpainting backend is implemented."""


class ArtService(BaseStudioService):
    def __init__(self):
        super().__init__("art")
        self.model_manager = ModelManager()  # Use separate instance for better memory control
        self.feedback_system = FeedbackIntegration()
        self.device = get_device()
        
        # Register batch handlers
        batch_processor.register_handler("generate_image", self._handle_batch_generate)

        generation_provider_registry.register(
            DiffusersImageProvider(
                generate_callback=self._generate_diffusers_provider,
                batch_callback=self._generate_diffusers_provider_batch,
            )
        )
        generation_provider_registry.register(ComfyImageProvider())

    async def _generate_diffusers_provider(
        self, request: GenerationProviderRequest
    ) -> GenerationProviderResult:
        model_name = request.config.get("model", "sdxl").upper()
        model_type = getattr(ModelType, model_name, ModelType.SDXL)
        result = await self._generate_local(
            request.prompt,
            request.seed,
            request.config,
            model_type,
            request.stream_callback,
        )
        return GenerationProviderResult(
            status="completed",
            provider_id="diffusers",
            backend=result.get("backend", "local_gpu"),
            image_base64=result.get("image_base64"),
            seed=request.seed,
            metadata=result,
        )

    async def _generate_diffusers_provider_batch(
        self, requests: List[GenerationProviderRequest]
    ) -> List[GenerationProviderResult]:
        if not requests:
            return []
        prompt = requests[0].prompt
        seeds = [request.seed for request in requests]
        gen_config = requests[0].config
        model_name = gen_config.get("model", "sdxl").upper()
        model_type = getattr(ModelType, model_name, ModelType.SDXL)
        results = await self._generate_batch_local(
            prompt,
            seeds,
            gen_config,
            model_type,
            requests[0].stream_callback,
        )
        return [
            GenerationProviderResult(
                status="completed",
                provider_id="diffusers",
                backend=result.get("backend", "local_gpu"),
                image_base64=result.get("image_base64"),
                seed=request.seed,
                metadata=result,
            )
            for request, result in zip(requests, results)
        ]

    async def _handle_batch_generate(self, tasks: List[Any]) -> List[Any]:
        """Internal handler for BatchProcessor."""
        if not tasks:
            return []
            
        # Coalesce tasks
        prompt = tasks[0].params["prompt"] # Simplified: assume same prompt for now
        seeds = [t.params["seed"] for t in tasks]
        gen_config = tasks[0].params.get("gen_config", {})
        
        async def unified_stream_callback(progress_data):
            # Broadcast progress to all tasks in the batch
            import asyncio
            await asyncio.gather(*[
                t.callback(progress_data) for t in tasks if t.callback
            ])
        
        model_name = gen_config.get("model", "sdxl").upper()
        model_type = getattr(ModelType, model_name, ModelType.SDXL)
        
        return await self._generate_batch_local(prompt, seeds, gen_config, model_type, unified_stream_callback)

    @staticmethod
    def _resolve_inference_steps(gen_config: Dict[str, Any], model_type: ModelType):
        inference_steps = gen_config.get("steps", 30)
        if model_type == ModelType.FLUX and gen_config.get("ultra_detail"):
            logger.info("Flux Extension | Ultra Detail enabled")
            return int(inference_steps * 1.5)
        if model_type == ModelType.SDXL and gen_config.get("fast_mode"):
            logger.info("SDXL Extension | Fast Mode enabled")
            return max(10, int(inference_steps * 0.5))
        return inference_steps

    @staticmethod
    def _resolve_generation_dimensions(
        gen_config: Dict[str, Any],
    ) -> Optional[Tuple[int, int]]:
        width = gen_config.get("width")
        height = gen_config.get("height")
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
            raise ValueError(
                "Generation dimensions must be 64–2048 pixels per side and divisible by 8."
            )
        return width, height

    @staticmethod
    def _resolve_api_dimensions(gen_config: Dict[str, Any]) -> Tuple[int, int]:
        dimensions = ArtService._resolve_generation_dimensions(gen_config)
        size = gen_config.get("size")
        if size is None:
            return dimensions or (1024, 1024)
        if not isinstance(size, str):
            raise ValueError("Generation size must use the '<width>x<height>' format.")

        parts = size.split("x")
        if (
            len(parts) != 2
            or not parts[0]
            or not parts[1]
            or any(character not in "0123456789" for part in parts for character in part)
        ):
            raise ValueError("Generation size must use the '<width>x<height>' format.")

        size_dimensions = ArtService._resolve_generation_dimensions({
            "width": int(parts[0]),
            "height": int(parts[1]),
        })
        if dimensions is not None and dimensions != size_dimensions:
            raise ValueError("Generation width/height must match the configured size.")
        return dimensions or size_dimensions or (1024, 1024)

    @trace_performance("generate_image")
    async def generate(
        self,
        prompt: str,
        seed: int,
        gen_config: Dict[str, Any],
        stream_callback: Optional[Callable] = None
    ) -> Dict[str, Any]:
        """Generates an image using the diffusion pipeline."""
        palette_settings = ImagePaletteSettings.model_validate(
            gen_config.get("palette", {})
        )
        if "palette" in gen_config:
            gen_config = {**gen_config, "palette": palette_settings.model_dump()}

        cached_result = generation_cache.get(prompt, seed, gen_config)
        if cached_result:
            if stream_callback:
                await stream_callback({"progress": 100, "status": "completed"})
            return cached_result

        logger.info(f"Generating image | Prompt: {prompt[:50]}... | Seed: {seed}")

        exact_slot = gen_config.get("exact_slot")
        render_scale = gen_config.get("render_scale", 1)

        provider_id = gen_config.get("provider_id")
        if provider_id in {"diffusers", "comfy"}:
            try:
                provider_result = await generation_provider_registry.generate(
                    provider_id,
                    GenerationProviderRequest(
                        operation="generate_image",
                        prompt=prompt,
                        seed=seed,
                        config=gen_config,
                        stream_callback=stream_callback,
                    ),
                )
            except GenerationProviderError as error:
                logger.error(
                    "Generation provider failed (%s): %s",
                    error.code,
                    error.message,
                )
                return {"error": error.message, "error_code": error.code}
            except Exception as error:
                logger.error("Generation provider failed: %s", error)
                return {"error": str(error)}
            if provider_result.error_code:
                return {
                    "error": provider_result.error_message
                    or provider_result.error_code,
                    "error_code": provider_result.error_code,
                }
            result = {
                "image_base64": provider_result.image_base64,
                "seed": seed,
                "backend": provider_result.backend,
                "provider": provider_result.provider_id,
                "job_id": provider_result.job_id,
                "metadata": provider_result.metadata,
            }
            try:
                result = self._apply_exact_slot(
                    result,
                    exact_slot,
                    render_scale,
                )
            except ExactSlotError as error:
                return {"error": error.message, "error_code": error.code}
            result = self._apply_palette(result, palette_settings)
            if result and "error" not in result:
                generation_cache.set(prompt, seed, gen_config, result)
            return result
        if provider_id is not None:
            return {"error": f"Unsupported generation provider: {provider_id}"}
        
        # API key selection and routing
        from config.api_key_manager import api_key_manager
        current_profile = api_key_manager.get_current_profile()
        
        if not current_profile:
            return {"error": "No active API profile selected"}
        
        routing = await self.route_and_execute("generate_image", {"prompt": prompt, "seed": seed})
        
        if routing["backend"] == "local_gpu":
            provider_result = await generation_provider_registry.generate(
                "diffusers",
                GenerationProviderRequest(
                    operation="generate_image",
                    prompt=prompt,
                    seed=seed,
                    config=gen_config,
                    stream_callback=stream_callback,
                ),
            )
            result = {
                "image_base64": provider_result.image_base64,
                "seed": seed,
                "backend": provider_result.backend,
                "provider": provider_result.provider_id,
                "metadata": provider_result.metadata,
            }
            try:
                result = self._apply_exact_slot(
                    result,
                    exact_slot,
                    render_scale,
                )
            except ExactSlotError as error:
                return {"error": error.message, "error_code": error.code}
            
            result = self._apply_palette(result, palette_settings)
            if result and "error" not in result:
                generation_cache.set(prompt, seed, gen_config, result)
            return result
        elif routing["backend"] == "api":
            # Use API key for external AI service
            api_config = {
                "prompt": prompt,
                "seed": seed,
                "gen_config": gen_config,
                "api_key": current_profile.api_key,
                "api_type": current_profile.api_type,
                "model": gen_config.get("model", current_profile.default_model)
            }
            result = await self._generate_api(api_config, stream_callback)
            try:
                result = self._apply_exact_slot(
                    result,
                    exact_slot,
                    render_scale,
                )
            except ExactSlotError as error:
                return {"error": error.message, "error_code": error.code}
            result = self._apply_palette(result, palette_settings)
            if result and "error" not in result:
                generation_cache.set(prompt, seed, gen_config, result)
            return result
        else:
            return {"error": "Non-local GPU generation not yet optimized in service layer", "routing": routing}

    @staticmethod
    def _apply_palette(
        result: Dict[str, Any],
        palette_settings: ImagePaletteSettings,
    ) -> Dict[str, Any]:
        if not result or "error" in result or palette_settings.mode == "off":
            return result
        image_base64 = result.get("image_base64")
        if not image_base64:
            raise ValueError("Image generation returned no image to apply the palette to")
        processed_image, palette_metadata = palette_service.apply(
            image_base64, palette_settings
        )
        return {
            **result,
            "image_base64": processed_image,
            "palette": palette_metadata,
        }

    @staticmethod
    def _apply_exact_slot(
        result: Dict[str, Any],
        exact_slot: Optional[Dict[str, Any]],
        render_scale: int = 1,
    ) -> Dict[str, Any]:
        if exact_slot is None:
            return result
        if not isinstance(exact_slot, dict):
            raise ExactSlotError(
                "invalid_exact_slot",
                "Exact-slot settings must be an object",
            )
        image_base64 = result.get("image_base64")
        if not isinstance(image_base64, str) or not image_base64:
            raise ExactSlotError(
                "invalid_image",
                "Exact-slot candidate image is missing",
            )
        slot_result = exact_slot_service.process(
            image_base64,
            exact_slot,
            render_scale,
        )
        metadata = result.get("metadata")
        if not isinstance(metadata, dict):
            metadata = {}
        metadata = {
            **metadata,
            "exact_slot": {
                "width": slot_result.width,
                "height": slot_result.height,
                "opaque_bounds": slot_result.opaque_bounds,
                "resized": slot_result.resized,
            },
        }
        return {
            **result,
            "image_base64": slot_result.image_base64,
            "seed": result.get("seed"),
            "metadata": metadata,
        }

    @trace_performance("inpaint_image")
    async def inpaint(
        self,
        base_image_b64: str,
        mask_image_b64: str,
        prompt: str,
        seed: int,
        gen_config: Dict[str, Any],
        stream_callback: Optional[Callable] = None
    ) -> Dict[str, Any]:
        """Report that image inpainting is unavailable instead of returning a fake result."""
        logger.info(
            "Rejected unavailable inpainting request "
            "(base_chars=%s, mask_chars=%s, prompt_chars=%s, seed=%s, config_keys=%s, stream=%s)",
            len(base_image_b64),
            len(mask_image_b64),
            len(prompt),
            seed,
            len(gen_config),
            stream_callback is not None,
        )
        raise ImageInpaintingUnavailableError(
            "Image inpainting is not implemented for the configured backends."
        )

    async def generate_batch(
        self,
        prompt: str,
        seeds: List[int],
        gen_config: Dict[str, Any],
        stream_callback: Optional[Callable] = None
    ) -> List[Dict[str, Any]]:
        """Generates a batch of images for the same prompt with different seeds."""
        exact_slot = gen_config.get("exact_slot")
        render_scale = gen_config.get("render_scale", 1)
        palette_settings = ImagePaletteSettings.model_validate(
            gen_config.get("palette", {})
        )
        if "palette" in gen_config:
            gen_config = {**gen_config, "palette": palette_settings.model_dump()}

        results: List[Optional[Dict[str, Any]]] = [None] * len(seeds)
        seeds_to_generate = []
        generation_indices = []
        
        for index, seed in enumerate(seeds):
            cached = generation_cache.get(prompt, seed, gen_config)
            if cached:
                results[index] = cached
            else:
                seeds_to_generate.append(seed)
                generation_indices.append(index)
        
        if not seeds_to_generate:
            if stream_callback:
                steps = gen_config.get("steps", 30)
                await stream_callback({"step": steps, "total_steps": steps, "progress": 100})
            return [result for result in results if result is not None]

        logger.info(f"Generating batch of {len(seeds_to_generate)} images | Prompt: {prompt[:50]}...")
        
        model_name = gen_config.get("model", "sdxl").upper()
        model_type = getattr(ModelType, model_name, ModelType.SDXL)

        routing = await dispatcher.route_inference("generate_image", {"prompt": prompt, "seeds": seeds_to_generate})
        
        if routing["backend"] == "local_gpu":
            provider_results = await generation_provider_registry.generate_batch(
                "diffusers",
                [
                    GenerationProviderRequest(
                        operation="generate_image",
                        prompt=prompt,
                        seed=seed,
                        config=gen_config,
                        stream_callback=stream_callback,
                    )
                    for seed in seeds_to_generate
                ],
            )
            batch_results = [
                {
                    "image_base64": result.image_base64,
                    "seed": result.seed,
                    "backend": result.backend,
                    "provider": result.provider_id,
                    "metadata": result.metadata,
                }
                for result in provider_results
            ]
        else:
            batch_results = []
            for seed in seeds_to_generate:
                batch_results.append(await self._generate_cpu(prompt, seed, gen_config))

        if len(batch_results) != len(seeds_to_generate):
            raise RuntimeError("Image batch returned an unexpected number of results")

        for index, seed, result in zip(generation_indices, seeds_to_generate, batch_results):
            try:
                result = self._apply_exact_slot(
                    result,
                    exact_slot,
                    render_scale,
                )
            except ExactSlotError as error:
                result = {
                    "error": error.message,
                    "error_code": error.code,
                    "seed": seed,
                }
            result = self._apply_palette(result, palette_settings)
            generation_cache.set(prompt, seed, gen_config, result)
            results[index] = result

        return [result for result in results if result is not None]

    @trace_performance("local_gpu_batch_generation")
    async def _generate_batch_local(
        self,
        prompt: str,
        seeds: List[int],
        gen_config: Dict[str, Any],
        model_type: ModelType,
        stream_callback: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None
    ) -> List[Dict[str, Any]]:
        """Local GPU batch generation."""
        diffusion_pipeline = cast(
            Callable[..., Any],
            self.model_manager.GetPipeline(
                model_type,
                pipeline_type="txt2img",
                quantization=QuantizationType.NONE
            ),
        )
        
        inference_steps = self._resolve_inference_steps(gen_config, model_type)
        dimensions = self._resolve_generation_dimensions(gen_config)
        num_images = len(seeds)
        event_loop = asyncio.get_running_loop()

        def callback_on_step_end(pipe, i, t, callback_kwargs):
            if stream_callback:
                progress = int((i + 1) / inference_steps * 100)
                _schedule_progress_callback(
                    event_loop,
                    stream_callback,
                    {"step": i, "total_steps": inference_steps, "progress": progress},
                )
            return callback_kwargs

        def run_inference():
            with torch.inference_mode():
                generators = [torch.Generator(device=self.device).manual_seed(s) for s in seeds]
                pipeline_options = {
                    "prompt": [prompt] * num_images,
                    "num_inference_steps": inference_steps,
                    "generator": generators,
                    "callback_on_step_end": callback_on_step_end if stream_callback else None,
                }
                if dimensions:
                    pipeline_options["width"], pipeline_options["height"] = dimensions
                return diffusion_pipeline(**pipeline_options)

        generation_output = await async_with_timeout(
            asyncio.to_thread(run_inference),
            timeout_seconds=settings.BATCH_INFERENCE_TIMEOUT,
            timeout_error=f"Batch generation timeout after {settings.BATCH_INFERENCE_TIMEOUT} seconds"
        )

        results = []
        for i, image in enumerate(generation_output.images):
            results.append({
                "image_base64": pil_to_base64(image),
                "seed": seeds[i],
                "backend": "local_gpu"
            })
        return results

    @trace_performance("local_gpu_generation")
    async def _generate_local(
        self, 
        prompt: str, 
        seed: int, 
        gen_config: Dict[str, Any],
        model_type: ModelType,
        stream_callback: Optional[Callable[[Dict[str, Any]], Awaitable[None]]] = None
    ) -> Dict[str, Any]:
        """Local GPU generation."""
        diffusion_pipeline = cast(
            Callable[..., Any],
            self.model_manager.GetPipeline(
                model_type,
                pipeline_type="txt2img",
                quantization=QuantizationType.NONE
            ),
        )
        
        generator = torch.Generator(device=self.device).manual_seed(seed)
        inference_steps = self._resolve_inference_steps(gen_config, model_type)
        dimensions = self._resolve_generation_dimensions(gen_config)
        event_loop = asyncio.get_running_loop()

        def callback_on_step_end(pipe, i, t, callback_kwargs):
            if stream_callback:
                progress = int((i + 1) / inference_steps * 100)
                _schedule_progress_callback(
                    event_loop,
                    stream_callback,
                    {"step": i, "total_steps": inference_steps, "progress": progress},
                )
            return callback_kwargs

        def run_inference():
            with torch.inference_mode():
                pipeline_options = {
                    "prompt": prompt,
                    "num_inference_steps": inference_steps,
                    "generator": generator,
                    "callback_on_step_end": callback_on_step_end if stream_callback else None,
                }
                if dimensions:
                    pipeline_options["width"], pipeline_options["height"] = dimensions
                return diffusion_pipeline(**pipeline_options)

        generation_output = await async_with_timeout(
            asyncio.to_thread(run_inference),
            timeout_seconds=settings.INFERENCE_TIMEOUT,
            timeout_error=f"Image generation timeout after {settings.INFERENCE_TIMEOUT} seconds"
        )

        final_image = generation_output.images[0]
        return {
            "image_base64": pil_to_base64(final_image),
            "seed": seed,
            "backend": "local_gpu"
        }

    async def _generate_cpu(self, prompt: str, seed: int, gen_config: Dict[str, Any]) -> Dict[str, Any]:
        """CPU generation logic."""
        return {"error": "CPU fallback not yet optimized", "backend": "cpu"}

    async def _generate_api(self, config: Dict[str, Any], stream_callback: Optional[Callable] = None) -> Dict[str, Any]:
        """API-based image generation using external AI services."""
        api_type = config.get("api_type")
        api_key = config.get("api_key")
        prompt = config.get("prompt")
        seed = config.get("seed")
        gen_config = config.get("gen_config", {})
        model = config.get("model")
        
        if not isinstance(api_key, str) or not api_key.strip():
            return {"error": "The selected API profile does not have an API key configured"}
        if not isinstance(prompt, str) or not prompt.strip():
            return {"error": "A non-empty prompt is required for API image generation"}
        if isinstance(seed, bool) or not isinstance(seed, int):
            return {"error": "An integer seed is required for API image generation"}
        if not isinstance(gen_config, dict):
            return {"error": "Image generation settings must be an object"}
        if not isinstance(model, str) or not model.strip():
            return {"error": "A model must be selected for API image generation"}

        logger.info(f"API generation | Type: {api_type} | Model: {model} | Prompt: {prompt[:50]}...")
        
        try:
            if api_type == "replicate":
                result = await self._generate_replicate(
                    prompt,
                    seed,
                    gen_config,
                    model,
                    stream_callback,
                    api_key=api_key,
                )
            elif api_type == "runpod":
                result = await self._generate_runpod(
                    prompt,
                    seed,
                    gen_config,
                    model,
                    stream_callback,
                    api_key=api_key,
                )
            elif api_type == "openai":
                result = await self._generate_openai(
                    prompt,
                    seed,
                    gen_config,
                    model,
                    stream_callback,
                    api_key=api_key,
                )
            else:
                return {"error": f"Unsupported API type: {api_type}"}
            
            return result
            
        except Exception as e:
            logger.error(f"API generation failed: {str(e)}")
            return {"error": f"API generation failed: {str(e)}"}

    async def _generate_replicate(
        self,
        prompt: str,
        seed: int,
        gen_config: Dict[str, Any],
        model: str,
        stream_callback: Optional[Callable] = None,
        *,
        api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Replicate API-based image generation."""
        import requests
        
        try:
            if not api_key:
                return {"error": "Replicate API key is required"}
            width, height = self._resolve_api_dimensions(gen_config)
            headers = {
                "Authorization": f"Token {api_key}",
                "Content-Type": "application/json"
            }
            
            data = {
                "input": {
                    "prompt": gen_config.get("default_prompt", "") + prompt,
                    "negative_prompt": gen_config.get("negative_prompt", ""),
                    "num_inference_steps": gen_config.get("steps", 30),
                    "guidance_scale": gen_config.get("cfg", 7.5),
                    "width": width,
                    "height": height
                },
                "version": f"{model}-latest"
            }
            
            response = await asyncio.to_thread(
                requests.post,
                "https://api.replicate.com/v1/predictions",
                headers=headers,
                json=data,
                timeout=300,
            )
            
            if response.status_code != 201:
                return {"error": f"Replicate API error: {response.status_code} - {response.text}"}
            
            prediction = response.json()
            prediction_url = prediction.get("urls", {}).get("get", "")
            
            # Poll for completion without blocking the ASGI event loop.
            deadline = time.monotonic() + 300
            while time.monotonic() < deadline:
                status_response = await asyncio.to_thread(
                    requests.get, prediction_url, headers=headers, timeout=30
                )
                status_response.raise_for_status()
                status = status_response.json()
                
                if status.get("status") == "succeeded":
                    # Extract image URL
                    output_url = status.get("output", [])
                    if isinstance(output_url, list) and output_url:
                        output_url = output_url[0]
                    if isinstance(output_url, str) and output_url:
                        image_response = await asyncio.to_thread(
                            requests.get, output_url, timeout=300
                        )
                        image_response.raise_for_status()
                        return {
                            "image_base64": base64.b64encode(image_response.content).decode("ascii"),
                            "seed": seed,
                            "backend": "api"
                        }
                
                elif status.get("status") == "failed":
                    return {"error": f"Replicate generation failed: {status.get('error', 'Unknown error')}"}
                
                # Progress reporting
                progress = status.get("logs", [""])
                if progress and stream_callback:
                    await stream_callback({"progress": 50, "status": "processing", "message": progress[-1]})
                
                await asyncio.sleep(2)

            return {"error": "Replicate generation timed out while waiting for a prediction"}
                
        except Exception as e:
            logger.error(f"Replicate API generation failed: {str(e)}")
            return {"error": f"Replicate API generation failed: {str(e)}"}

    async def _generate_runpod(
        self,
        prompt: str,
        seed: int,
        gen_config: Dict[str, Any],
        model: str,
        stream_callback: Optional[Callable] = None,
        *,
        api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """RunPod API-based image generation."""
        import requests
        
        try:
            if not api_key:
                return {"error": "RunPod API key is required"}
            width, height = self._resolve_api_dimensions(gen_config)
            headers = {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json"
            }
            
            data = {
                "input": {
                    "prompt": prompt,
                    "negative_prompt": gen_config.get("negative_prompt", ""),
                    "steps": gen_config.get("steps", 30),
                    "guidance_scale": gen_config.get("cfg", 7.5),
                    "width": width,
                    "height": height,
                    "seed": seed
                },
                "model": model
            }
            
            response = await asyncio.to_thread(
                requests.post,
                "https://api.runpod.ai/v2/runpod-worker-stream/predict",
                headers=headers,
                json=data,
                timeout=300,
            )
            
            if response.status_code != 200:
                return {"error": f"RunPod API error: {response.status_code} - {response.text}"}
            
            result = response.json()
            output_url = result.get("output", {}).get("url")
            
            if output_url:
                image_response = await asyncio.to_thread(
                    requests.get, output_url, timeout=300
                )
                image_response.raise_for_status()
                return {
                    "image_base64": base64.b64encode(image_response.content).decode("ascii"),
                    "seed": seed,
                    "backend": "api"
                }
            
            return {"error": "RunPod generation failed: No output URL returned"}
            
        except Exception as e:
            logger.error(f"RunPod API generation failed: {str(e)}")
            return {"error": f"RunPod API generation failed: {str(e)}"}

    async def _generate_openai(
        self,
        prompt: str,
        seed: int,
        gen_config: Dict[str, Any],
        model: str,
        stream_callback: Optional[Callable] = None,
        *,
        api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """OpenAI API-based image generation."""
        import requests
        
        try:
            if not api_key:
                return {"error": "OpenAI API key is required"}
            width, height = self._resolve_api_dimensions(gen_config)
            headers = {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json"
            }
            
            data = {
                "prompt": prompt,
                "n": 1,
                "size": f"{width}x{height}",
                "quality": gen_config.get("quality", "standard"),
                "seed": seed
            }
            
            response = await asyncio.to_thread(
                requests.post,
                "https://api.openai.com/v1/images/generations",
                headers=headers,
                json=data,
                timeout=300,
            )
            
            if response.status_code != 200:
                return {"error": f"OpenAI API error: {response.status_code} - {response.text}"}
            
            result = response.json()
            image_results = result.get("data", [])
            if not image_results:
                return {"error": "OpenAI generation failed: No image returned"}
            image_data = image_results[0]
            image_base64 = image_data.get("b64_json")
            if image_base64:
                return {
                    "image_base64": image_base64,
                    "seed": seed,
                    "backend": "api"
                }
            image_url = image_data.get("url")
            
            if image_url:
                image_response = await asyncio.to_thread(
                    requests.get, image_url, timeout=300
                )
                image_response.raise_for_status()
                return {
                    "image_base64": base64.b64encode(image_response.content).decode("ascii"),
                    "seed": seed,
                    "backend": "api"
                }
            
            return {"error": "OpenAI generation failed: No image URL returned"}
            
        except Exception as e:
            logger.error(f"OpenAI API generation failed: {str(e)}")
            return {"error": f"OpenAI API generation failed: {str(e)}"}

    async def submit_feedback(self, seed: int, feedback_type: str, score: int) -> Dict[str, Any]:
        """Record human feedback for quality tracking."""
        self.feedback_system.RecordScore(feedback_type, score)
        avg = self.feedback_system.GetAverageScore(feedback_type)
        return {"status": "recorded", "average": avg}

art_service = ArtService()
