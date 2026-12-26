from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import Request
from config.config import Settings
settings = Settings()
from routes import art, audio, backup, scaling, config, api_management_router, projects_router, exports_router, templates_router
from routes.scaling.scaling import (
    shutdown_event as shutdown_scaling_components,
    startup_event as startup_scaling_components,
)
from routes.plugins import plugins as plugins_router
from services.plugin_registry import plugin_registry
from routes.ai_tools import router as ai_tools_router
from routes.generation import generation_router
from api.image_processing import router as image_processing_router
from inference_dispatcher import dispatcher
from websocket_handler import websocket_endpoint, manager
from utils.gpu import get_vram_info
from utils.telemetry import telemetry
from utils.monitoring import (
    health_monitor,
    get_monitoring_data,
    LoggingMiddleware,
    REQUESTS_CACHE,
    get_request_id,
)
from utils.error_handling import (
    custom_exception_handler
)
from utils.api_error_handler import (
    APIError,
    create_error_response as create_api_error_response,
    handle_http_exceptions,
)
from utils.monitoring import LoggingMiddleware, health_monitor, REQUESTS_CACHE
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path
import time
import os
import asyncio
import logging
import sys
import importlib.util
import ipaddress
from urllib.parse import urlsplit
from typing import Optional

import httpx
from aiohttp import web
from comfy_api_proxy.app import make_app as make_comfy_proxy_app
from comfy_api_proxy.middleware import make_origin_only_middleware

APP_VERSION = os.getenv("ARTIFEX_VERSION", "0.1.0-alpha")

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler("server.log"),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger("studio.backend.app")


def _local_comfy_proxy_port() -> Optional[int]:
    parsed = urlsplit(settings.COMFY_BASE_URL)
    host = parsed.hostname
    if parsed.scheme != "http" or host is None or parsed.path not in ("", "/"):
        return None
    try:
        loopback = ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = host == "localhost"
    return (parsed.port or 80) if loopback else None


async def _comfy_proxy_is_available() -> bool:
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


async def _start_comfy_proxy() -> Optional[web.AppRunner]:
    if not settings.COMFY_PROXY_AUTOSTART:
        logger.info("Comfy API v2 proxy autostart is disabled")
        return None
    port = _local_comfy_proxy_port()
    if port is None:
        logger.info("Comfy API v2 proxy is configured as a non-local endpoint")
        return None
    if await _comfy_proxy_is_available():
        logger.info("Using the existing local Comfy API v2 proxy on port %s", port)
        return None

    runner = web.AppRunner(
        make_comfy_proxy_app(
            settings.COMFYUI_BASE_URL,
            middlewares=[make_origin_only_middleware()],
        )
    )
    await runner.setup()
    site = web.TCPSite(runner, host="127.0.0.1", port=port)
    try:
        await site.start()
    except OSError as error:
        await runner.cleanup()
        logger.error(
            "Could not start the local Comfy API v2 proxy on port %s: %s",
            port,
            error,
        )
        return None
    logger.info(
        "Started the local Comfy API v2 proxy on port %s",
        port,
    )
    return runner

plugin_registry.register_trusted_entrypoint(
    "generation_provider",
    ["generation_provider"],
    "1.0.0",
)

@asynccontextmanager
async def app_lifespan(_app: FastAPI):
    if not websocket_protocol_available():
        logger.error(
            "WebSocket transport is unavailable. Install backend requirements; "
            "generation requires a WebSocket protocol implementation."
        )
    await startup_scaling_components()
    comfy_proxy_runner = await _start_comfy_proxy()
    status_task = asyncio.create_task(broadcast_status_loop())
    try:
        yield
    finally:
        status_task.cancel()
        try:
            await status_task
        except asyncio.CancelledError:
            pass
        try:
            await shutdown_scaling_components()
        finally:
            if comfy_proxy_runner is not None:
                await comfy_proxy_runner.cleanup()


app = FastAPI(
    title="Unified Editing Studio API",
    description="Interactive backend for real-time sprite and music generation",
    version=APP_VERSION,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=app_lifespan,
)

# Add middleware in order
app.add_middleware(LoggingMiddleware)

# Add global error handler
app.add_exception_handler(Exception, custom_exception_handler)
app.add_exception_handler(StarletteHTTPException, handle_http_exceptions)

async def api_error_exception_handler(request: Request, exc: APIError):
    if exc.status_code >= 500:
        logger.error(
            "API failure [%s] %s %s type=%s",
            get_request_id(request),
            request.method,
            request.url.path,
            exc.error_type,
        )
    return create_api_error_response(exc, request)

app.add_exception_handler(APIError, api_error_exception_handler)

# CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:3002",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:8001",
        "http://127.0.0.1:8000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=3600,
)

# Background task for system status broadcasting
async def broadcast_status_loop():
    while True:
        try:
            status = {
                "type": "system_status",
                "status": "ok",
                "vram": get_vram_info(),
                "timestamp": time.time(),
                "active_connections": len(manager.active_connections)
            }
            await manager.broadcast_json(status)
        except Exception:
            pass
        await asyncio.sleep(5)

app.include_router(art.router, prefix="/api")
app.include_router(audio.router, prefix="/api")
app.include_router(backup.router, prefix="/api")
app.include_router(scaling.router, prefix="/api")
app.include_router(config.router, prefix="/api")
app.include_router(api_management_router, prefix="/api")
app.include_router(generation_router, prefix="/api")
app.include_router(image_processing_router, prefix="/api")
app.include_router(projects_router, prefix="/api")
app.include_router(exports_router, prefix="/api")
app.include_router(templates_router, prefix="/api")
app.include_router(ai_tools_router, prefix="/api")
app.include_router(plugins_router.router, prefix="/api")



# Ensure output directory exists
os.makedirs(settings.OUTPUT_PATH, exist_ok=True)
app.mount("/output", StaticFiles(directory=settings.OUTPUT_PATH), name="output")

STUDIO_ROOT = (
    Path(getattr(sys, "_MEIPASS"))
    if getattr(sys, "frozen", False)
    else Path(__file__).resolve().parent.parent
)
FRONTEND_DIST = STUDIO_ROOT / "frontend" / "dist"
FRONTEND_INDEX = FRONTEND_DIST / "index.html"
FRONTEND_ASSETS = FRONTEND_DIST / "assets"

start_time = time.time()

def websocket_protocol_available() -> bool:
    return any(
        importlib.util.find_spec(module) is not None
        for module in ("websockets", "wsproto")
    )

@app.get("/api/health")
async def health_check():
    """Health check endpoint with comprehensive system status."""
    from utils.dependency_manager import DependencyManager

    health_data = {
        "status": "ok",
        "websocket_available": websocket_protocol_available(),
        "gpu_available": dispatcher.local_gpu_type is not None,
        "gpu_type": dispatcher.local_gpu_type,
        "vram": get_vram_info(),
        "performance": telemetry.get_summary(),
        "engines": DependencyManager.get_health_report(),
        "uptime_seconds": round(time.time() - start_time, 2),
        "version": APP_VERSION,
        "monitoring": health_monitor.get_stats()
    }

    # Clean up any potential infinity values
    def clean_infinity(obj):
        if isinstance(obj, dict):
            return {k: clean_infinity(v) for k, v in obj.items()}
        elif isinstance(obj, list):
            return [clean_infinity(v) for v in obj]
        elif isinstance(obj, float) and obj == float('inf'):
            return 0.0
        else:
            return obj

    logger.info("Health check requested")

    return clean_infinity(health_data)



@app.get("/api/monitoring")
async def get_monitoring():
    """Get detailed monitoring and statistics."""
    return await get_monitoring_data()


@app.get("/api/requests")
async def get_recent_requests(limit: int = 20):
    """Get recent request logs (for debugging)."""
    return {
        "requests": REQUESTS_CACHE[-limit:] if REQUESTS_CACHE else []
    }


if FRONTEND_INDEX.is_file() and FRONTEND_ASSETS.is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_ASSETS)), name="frontend_assets")

    @app.get("/", include_in_schema=False)
    async def serve_frontend_root():
        return FileResponse(FRONTEND_INDEX)

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_frontend_spa(request: Request, full_path: str):
        if full_path.startswith("api/") or full_path.startswith("output/") or full_path == "ws" or "." in full_path:
            raise HTTPException(status_code=404, detail="Not found")
        return FileResponse(FRONTEND_INDEX)
else:
    @app.get("/")
    async def frontend_status():
        return {
            "status": "ok",
            "message": "Studio backend is running. Build the frontend with npm run build to serve the UI."
        }

@app.websocket("/ws")
async def websocket_route(websocket: WebSocket):
    await websocket_endpoint(websocket)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host=settings.SERVER_HOST, port=settings.SERVER_PORT, reload=settings.DEBUG)
