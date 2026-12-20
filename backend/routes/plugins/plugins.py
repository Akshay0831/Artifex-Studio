from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import List

from models.plugin_manifest_schemas import PluginManifestV1
from services.plugin_registry import PluginRegistryError, plugin_registry


router = APIRouter(prefix="/plugins", tags=["plugins"])


class PluginListResponse(BaseModel):
    plugins: List[PluginManifestV1]
    active: List[PluginManifestV1]


@router.get("", response_model=PluginListResponse)
async def list_plugins():
    return {
        "plugins": plugin_registry.list_manifests(),
        "active": plugin_registry.list_active(),
    }


@router.post("", response_model=PluginManifestV1, status_code=201)
async def register_plugin(manifest: PluginManifestV1):
    try:
        return plugin_registry.register_manifest(manifest)
    except PluginRegistryError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post("/{plugin_id}/activate", response_model=PluginManifestV1)
async def activate_plugin(plugin_id: str):
    try:
        return plugin_registry.activate(plugin_id)
    except PluginRegistryError as error:
        status = 404 if error.code == "plugin_not_found" else 409
        raise HTTPException(status_code=status, detail=str(error)) from error


@router.post("/{plugin_id}/deactivate", response_model=PluginManifestV1)
async def deactivate_plugin(plugin_id: str):
    try:
        return plugin_registry.deactivate(plugin_id)
    except PluginRegistryError as error:
        status = 404 if error.code == "plugin_not_found" else 409
        raise HTTPException(status_code=status, detail=str(error)) from error


@router.delete("/{plugin_id}", response_model=PluginManifestV1)
async def unload_plugin(plugin_id: str):
    try:
        return plugin_registry.unload(plugin_id)
    except PluginRegistryError as error:
        status = 404 if error.code == "plugin_not_found" else 409
        raise HTTPException(status_code=status, detail=str(error)) from error
