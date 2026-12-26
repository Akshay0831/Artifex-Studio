import logging
from typing import List

import httpx
from fastapi import APIRouter, HTTPException
from config.config import settings
from models.request_schemas import (
    GenerateImageRequest,
    InpaintImageRequest,
    validate_resolved_profile_config,
)
from models.response_schemas import (
    ComfyCheckpointList,
    GenerationProviderInfo,
    ImageResponse,
)
from art_service import ImageInpaintingUnavailableError, art_service
from services.generation_provider import generation_provider_registry

router = APIRouter(prefix="/art", tags=["art"])
logger = logging.getLogger("studio.backend.routes.art")


async def _fetch_comfy_checkpoints() -> List[str]:
    url = (
        f"{settings.COMFYUI_BASE_URL.rstrip('/')}"
        "/api/object_info/CheckpointLoaderSimple"
    )
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(url)
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError) as error:
        logger.warning(
            "Comfy checkpoint discovery failed (%s)",
            type(error).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Could not reach ComfyUI checkpoint discovery. Check the configured ComfyUI endpoint.",
        ) from error

    node_info = payload.get("CheckpointLoaderSimple") if isinstance(payload, dict) else None
    input_info = node_info.get("input") if isinstance(node_info, dict) else None
    required = input_info.get("required") if isinstance(input_info, dict) else None
    checkpoint_option = required.get("ckpt_name") if isinstance(required, dict) else None
    names = checkpoint_option[0] if isinstance(checkpoint_option, list) and checkpoint_option else None
    if not isinstance(names, list) or not all(isinstance(name, str) for name in names):
        logger.error("Comfy returned an invalid CheckpointLoaderSimple schema")
        raise HTTPException(
            status_code=502,
            detail="ComfyUI returned an invalid checkpoint discovery response.",
        )
    return names


async def _comfy_proxy_ready() -> bool:
    try:
        async with httpx.AsyncClient(timeout=1.0) as client:
            response = await client.get(
                f"{settings.COMFY_BASE_URL.rstrip('/')}/api/v2/health"
            )
            body = response.json()
            return (
                response.status_code == 200
                and isinstance(body, dict)
                and body.get("status") == "healthy"
            )
    except (httpx.HTTPError, ValueError):
        return False


async def validate_comfy_generation_config(generation_config: dict) -> None:
    if generation_config.get("provider_id") != "comfy":
        return
    if generation_config.get("workflow_graph") is not None:
        return
    if generation_config.get("model", "sdxl") != "sdxl":
        raise HTTPException(
            status_code=422,
            detail="The built-in Comfy workflow currently supports SDXL only.",
        )
    checkpoints = await _fetch_comfy_checkpoints()
    selected = generation_config.get(
        "comfy_checkpoint",
        settings.COMFY_DEFAULT_CHECKPOINT,
    )
    if not isinstance(selected, str) or selected not in checkpoints:
        raise HTTPException(
            status_code=422,
            detail="Select an installed Comfy checkpoint before generating.",
        )
    generation_config["comfy_checkpoint"] = selected


def _validate_resolved_profile(generation_config: dict) -> None:
    try:
        validate_resolved_profile_config(generation_config)
    except ValueError as error:
        raise HTTPException(
            status_code=422,
            detail=str(error),
        ) from error


@router.get("/providers", response_model=List[GenerationProviderInfo])
def list_generation_providers():
    return [
        {"provider_id": provider_id, "capabilities": sorted(capabilities)}
        for provider_id, capabilities in generation_provider_registry.list_providers()
    ]


@router.get("/comfy/checkpoints", response_model=ComfyCheckpointList)
async def list_comfy_checkpoints():
    checkpoints = await _fetch_comfy_checkpoints()
    default_checkpoint = (
        settings.COMFY_DEFAULT_CHECKPOINT
        if settings.COMFY_DEFAULT_CHECKPOINT in checkpoints
        else None
    )
    return ComfyCheckpointList(
        checkpoints=checkpoints,
        default_checkpoint=default_checkpoint,
        proxy_ready=await _comfy_proxy_ready(),
    )


@router.post("/generate", response_model=ImageResponse)
async def generate_image(request: GenerateImageRequest):
    try:
        generation_config = dict(request.config)
        _validate_resolved_profile(generation_config)
        await validate_comfy_generation_config(generation_config)
        if "palette" in generation_config:
            raise HTTPException(
                status_code=422,
                detail="Provide palette settings in the palette field, not config",
            )
        if request.palette.mode != "off":
            generation_config["palette"] = request.palette.model_dump()
        result = await art_service.generate(
            prompt=request.prompt,
            seed=request.seed,
            gen_config=generation_config,
        )
        if not isinstance(result, dict) or not result.get("image_base64"):
            logger.error("Image generation returned no image")
            raise HTTPException(
                status_code=502,
                detail="Image generation did not return an image",
            )
        return result
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/inpaint", response_model=ImageResponse)
async def inpaint_image(request: InpaintImageRequest):
    try:
        result = await art_service.inpaint(
            base_image_b64=request.base_image,
            mask_image_b64=request.mask_image,
            prompt=request.prompt,
            seed=request.seed,
            gen_config=request.config
        )
        return result
    except ImageInpaintingUnavailableError as error:
        raise HTTPException(status_code=501, detail=str(error)) from error
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/feedback")
async def submit_art_feedback(seed: int, feedback_type: str, score: int):
    try:
        result = await art_service.submit_feedback(seed, feedback_type, score)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
