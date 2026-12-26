import logging
import base64
import re
from typing import Dict, Any, List, Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ConfigDict, ValidationError, model_validator

from art_service import art_service
from models.asset_pipeline_schemas import AssetSlotV1, CandidateValidationRequestV1
from services.project_asset_service import project_asset_service
from routes.art import list_comfy_checkpoints, validate_comfy_generation_config

router = APIRouter(prefix="/tools", tags=["ai-tools"])
logger = logging.getLogger("studio.backend.routes.ai_tools")


class ToolParameter(BaseModel):
    type: str
    description: str
    default: Optional[Any] = None
    enum: Optional[List[str]] = None


class ToolDefinition(BaseModel):
    name: str
    extension_id: str
    description: str
    parameters: Dict[str, Any]
    requires_review: bool = True


class ToolManifestResponse(BaseModel):
    protocol_version: str = "1.0"
    tools: List[ToolDefinition]


class ToolCallRequest(BaseModel):
    tool_name: str
    arguments: Dict[str, Any] = Field(default_factory=dict)


class ToolCallResponse(BaseModel):
    tool_name: str
    status: str
    result: Optional[Any] = None
    error: Optional[str] = None


class JsonRpcRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    jsonrpc: str
    id: Optional[Any] = None
    method: str
    params: Dict[str, Any] = Field(default_factory=dict)


class ImageGenerateArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=1, max_length=1000)
    seed: int = Field(default=0, ge=0)
    steps: int = Field(default=20, ge=1, le=100)
    width: Optional[int] = Field(default=None, ge=64, le=2048)
    height: Optional[int] = Field(default=None, ge=64, le=2048)
    provider_id: Optional[str] = Field(default=None, pattern=r"^(diffusers|comfy)$")
    model: Optional[str] = Field(default=None, pattern=r"^(sdxl|flux)$")
    comfy_checkpoint: Optional[str] = Field(default=None, min_length=1, max_length=255)
    num_variations: int = Field(default=1, ge=1, le=1)
    worktree: str = Field(default="main", pattern=r"^(main|experimental)$")
    exact_slot: Optional[Dict[str, Any]] = None
    render_scale: int = Field(default=1, ge=1, le=64)

    @model_validator(mode="after")
    def validate_dimensions(self):
        if self.width is not None and self.width % 8 != 0:
            raise ValueError("width must be divisible by 8")
        if self.height is not None and self.height % 8 != 0:
            raise ValueError("height must be divisible by 8")
        if (self.width is None) != (self.height is None):
            raise ValueError("width and height must be provided together")
        return self


MANIFEST_TOOLS: List[ToolDefinition] = [
    ToolDefinition(
        name="image.generate",
        extension_id="art",
        description="Generates a new image or sprite from text prompt.",
        parameters={
            "type": "object",
            "properties": {
                "prompt": {"type": "string", "minLength": 1, "maxLength": 1000, "description": "Text prompt describing the visual scene"},
                "seed": {"type": "integer", "minimum": 0, "default": 0},
                "steps": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
                "width": {"type": "integer", "minimum": 64, "maximum": 2048, "multipleOf": 8},
                "height": {"type": "integer", "minimum": 64, "maximum": 2048, "multipleOf": 8},
                "provider_id": {"type": "string", "enum": ["diffusers", "comfy"]},
                "model": {"type": "string", "enum": ["sdxl", "flux"]},
                "comfy_checkpoint": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 255,
                    "description": "Installed relative checkpoint ID returned by GET /api/art/comfy/checkpoints",
                },
                "num_variations": {"type": "integer", "enum": [1], "default": 1},
                "worktree": {"type": "string", "enum": ["main", "experimental"], "default": "main"},
                "exact_slot": {
                    "type": "object",
                    "description": "Strict AssetSlotV1 geometry and required channels",
                    "required": ["slot_id", "part_id", "bone_id", "width", "height", "anchor", "allowed_opaque_bounds", "required_channels", "prompt", "candidate_count", "retry_count"],
                    "properties": {
                        "slot_id": {"type": "string"},
                        "part_id": {"type": "string"},
                        "bone_id": {"type": "string"},
                        "width": {"type": "integer", "minimum": 16, "maximum": 1024},
                        "height": {"type": "integer", "minimum": 16, "maximum": 1024},
                        "anchor": {"type": "object", "required": ["x", "y"], "properties": {"x": {"type": "integer", "minimum": 0}, "y": {"type": "integer", "minimum": 0}}},
                        "allowed_opaque_bounds": {
                            "type": "object",
                            "required": ["min_x", "min_y", "max_x", "max_y"],
                            "properties": {
                                "min_x": {"type": "integer", "minimum": 0},
                                "min_y": {"type": "integer", "minimum": 0},
                                "max_x": {"type": "integer", "minimum": 0},
                                "max_y": {"type": "integer", "minimum": 0},
                            },
                            "additionalProperties": False,
                        },
                        "required_channels": {"type": "array", "items": {"enum": ["base_rgb", "primary", "secondary", "tertiary", "depth", "normal", "alpha"]}},
                        "prompt": {"type": "string", "minLength": 1, "maxLength": 1000},
                        "candidate_count": {"type": "integer", "minimum": 1, "maximum": 16},
                        "retry_count": {"type": "integer", "minimum": 0, "maximum": 10}
                    },
                    "additionalProperties": False
                },
                "render_scale": {"type": "integer", "minimum": 1, "maximum": 64, "default": 1}
            },
            "required": ["prompt"],
            "additionalProperties": False
        },
        requires_review=True
    ),
    ToolDefinition(
        name="image.checkpoints.list",
        extension_id="art",
        description="Lists installed Comfy checkpoints and API v2 proxy readiness.",
        parameters={
            "type": "object",
            "properties": {},
            "required": [],
            "additionalProperties": False,
        },
        requires_review=False,
    ),
    ToolDefinition(
        name="asset.project.get-state",
        extension_id="art",
        description="Reads a project's validated asset-pipeline state.",
        parameters={
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1}
            },
            "required": ["project_id"],
            "additionalProperties": False
        },
        requires_review=False
    ),
    ToolDefinition(
        name="asset.candidate.validate",
        extension_id="art",
        description="Validates role-keyed candidate assets against a project rig/profile.",
        parameters={
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1},
                "candidate": {
                    "type": "object",
                    "description": "CandidateValidationRequestV1 JSON",
                    "required": ["schema_version", "candidate_id", "part_id", "provider_recipe_id", "assets"],
                    "properties": {
                        "schema_version": {"type": "integer", "enum": [1]},
                        "candidate_id": {"type": "string"},
                        "part_id": {"type": "string"},
                        "variant_id": {"type": ["string", "null"]},
                        "provider_recipe_id": {"type": "string"},
                        "assets": {
                            "type": "object",
                            "required": ["base_rgb"],
                            "properties": {
                                "base_rgb": {"type": "string", "description": "Base64 PNG"},
                                "primary": {"type": "string", "description": "Base64 PNG"},
                                "secondary": {"type": "string", "description": "Base64 PNG"},
                                "tertiary": {"type": "string", "description": "Base64 PNG"},
                                "depth": {"type": "string", "description": "Base64 PNG"},
                                "normal": {"type": "string", "description": "Base64 PNG"},
                                "alpha": {"type": "string", "description": "Base64 PNG"},
                            },
                            "additionalProperties": False,
                        },
                    },
                    "additionalProperties": False,
                }
            },
            "required": ["project_id", "candidate"],
            "additionalProperties": False
        },
        requires_review=True
    ),
    ToolDefinition(
        name="asset.pack.export",
        extension_id="art",
        description="Exports a deterministic approved neutral asset pack.",
        parameters={
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1}
            },
            "required": ["project_id"],
            "additionalProperties": False
        },
        requires_review=True
    ),
    ToolDefinition(
        name="asset.pack.import",
        extension_id="art",
        description="Imports a neutral asset pack and creates pending local candidates.",
        parameters={
            "type": "object",
            "properties": {
                "bundle_base64": {"type": "string", "description": "Base64 neutral ZIP bytes"}
            },
            "required": ["bundle_base64"],
            "additionalProperties": False
        },
        requires_review=True
    )
]


@router.get("/manifest", response_model=ToolManifestResponse)
async def get_tool_manifest() -> ToolManifestResponse:
    """Returns the JSON Schema tool manifest for external AI agents."""
    return ToolManifestResponse(tools=MANIFEST_TOOLS)


@router.post("/mcp")
async def mcp_jsonrpc(request: JsonRpcRequest) -> Dict[str, Any]:
    """MCP-compatible JSON-RPC 2.0 transport for LLM and harness clients."""
    if request.jsonrpc != "2.0":
        return {
            "jsonrpc": "2.0",
            "id": request.id,
            "error": {"code": -32600, "message": "Invalid JSON-RPC request"},
        }

    if request.method in {"notifications/initialized", "notifications/cancelled"}:
        return {"jsonrpc": "2.0", "id": request.id, "result": None}

    if request.method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": request.id,
            "result": {
                "protocolVersion": "2024-11-05",
                "serverInfo": {
                    "name": "artifex-studio",
                    "version": "1.0",
                },
                "capabilities": {
                    "tools": {"listChanged": False},
                },
            },
        }

    if request.method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": request.id,
            "result": {
                "tools": [
                    {
                        "name": tool.name,
                        "description": tool.description,
                        "inputSchema": tool.parameters,
                    }
                    for tool in MANIFEST_TOOLS
                ],
            },
        }

    if request.method == "tools/call":
        name = request.params.get("name")
        arguments = request.params.get("arguments")
        if not isinstance(name, str) or not isinstance(arguments, dict):
            return {
                "jsonrpc": "2.0",
                "id": request.id,
                "error": {"code": -32602, "message": "tools/call requires name and arguments"},
            }

        call_result = await execute_tool_call(ToolCallRequest(tool_name=name, arguments=arguments))
        if call_result.status != "success":
            return {
                "jsonrpc": "2.0",
                "id": request.id,
                "result": {
                    "isError": True,
                    "content": [
                        {
                            "type": "text",
                            "text": call_result.error or "Tool call failed",
                        }
                    ],
                },
            }

        return {
            "jsonrpc": "2.0",
            "id": request.id,
            "result": {
                "isError": False,
                "content": [
                    {
                        "type": "text",
                        "text": "Image generation completed and requires human review.",
                    }
                ],
                "structuredContent": call_result.result,
            },
        }

    return {
        "jsonrpc": "2.0",
        "id": request.id,
        "error": {"code": -32601, "message": "Method not found"},
    }


@router.post("/call", response_model=ToolCallResponse)
async def execute_tool_call(request: ToolCallRequest) -> ToolCallResponse:
    """Executes a tool call requested by an external AI agent."""
    try:
        if request.tool_name == "image.checkpoints.list":
            if request.arguments:
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments",
                )
            try:
                checkpoints = await list_comfy_checkpoints()
            except HTTPException as error:
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error=f"provider_configuration:{error.detail}",
                )
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="success",
                result=checkpoints.model_dump(mode="json"),
            )

        if request.tool_name == "asset.project.get-state":
            project_id = request.arguments.get("project_id")
            if not isinstance(project_id, str) or not project_id.strip():
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments.project_id",
                )
            state = project_asset_service.get_asset_pipeline_state(project_id.strip())
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="success",
                result=state,
            )

        if request.tool_name == "asset.candidate.validate":
            project_id = request.arguments.get("project_id")
            candidate = request.arguments.get("candidate")
            if not isinstance(project_id, str) or not project_id.strip() or not isinstance(candidate, dict):
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments.project_id_candidate",
                )
            try:
                parsed_candidate = CandidateValidationRequestV1.model_validate(candidate)
            except ValidationError as error:
                first_error = error.errors()[0]
                field = ".".join(str(part) for part in first_error["loc"])
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error=f"invalid_arguments.candidate.{field}: {first_error['msg']}",
                )
            record = project_asset_service.validate_asset_candidate(project_id.strip(), parsed_candidate)
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="success",
                result=record.model_dump(mode="json"),
                )

        if request.tool_name == "asset.pack.export":
            project_id = request.arguments.get("project_id")
            if not isinstance(project_id, str) or not project_id.strip():
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments.project_id",
                )
            bundle = project_asset_service.export_asset_pack(project_id.strip())
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="success",
                result={
                    "bundle_base64": base64.b64encode(bundle).decode("ascii"),
                    "media_type": "application/zip",
                    "requires_review": True,
                },
            )

        if request.tool_name == "asset.pack.import":
            bundle_base64 = request.arguments.get("bundle_base64")
            if not isinstance(bundle_base64, str) or not re.fullmatch(r"[A-Za-z0-9+/]*={0,2}", bundle_base64):
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments.bundle_base64",
                )
            try:
                bundle = base64.b64decode(bundle_base64, validate=True)
            except Exception:
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error="invalid_arguments.bundle_base64",
                )
            imported = project_asset_service.import_asset_pack(bundle)
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="success",
                result={
                    **imported,
                    "approval_state": "pending",
                    "requires_review": True,
                },
            )

        if request.tool_name != "image.generate":
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="error",
                error=f"tool_not_found:{request.tool_name}",
            )

        try:
            args = ImageGenerateArguments.model_validate(request.arguments)
        except ValidationError as error:
            first_error = error.errors()[0]
            field = ".".join(str(part) for part in first_error["loc"])
            if not field:
                message = str(first_error["msg"])
                if "width" in message:
                    field = "width"
                elif "height" in message:
                    field = "height"
                elif "provided together" in message:
                    field = "width.height"
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="error",
                error=f"invalid_arguments.{field}: {first_error['msg']}",
            )

        gen_config: Dict[str, Any] = {"steps": args.steps}
        if args.width is not None and args.height is not None:
            gen_config["width"] = args.width
            gen_config["height"] = args.height
            gen_config["size"] = f"{args.width}x{args.height}"
        if args.provider_id is not None:
            gen_config["provider_id"] = args.provider_id
        if args.model is not None:
            gen_config["model"] = args.model
        if args.comfy_checkpoint is not None:
            gen_config["comfy_checkpoint"] = args.comfy_checkpoint
        try:
            await validate_comfy_generation_config(gen_config)
        except HTTPException as error:
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="error",
                error=f"provider_configuration:{error.detail}",
            )
        if args.exact_slot is not None:
            try:
                exact_slot = AssetSlotV1.model_validate(args.exact_slot)
            except ValidationError as error:
                first_error = error.errors()[0]
                field = ".".join(str(part) for part in first_error["loc"])
                return ToolCallResponse(
                    tool_name=request.tool_name,
                    status="error",
                    error=f"invalid_arguments.exact_slot.{field}: {first_error['msg']}",
                )
            gen_config["exact_slot"] = exact_slot.model_dump(mode="json")
            gen_config["render_scale"] = args.render_scale

        res = await art_service.generate(
            prompt=args.prompt,
            seed=args.seed,
            gen_config=gen_config,
        )
        if isinstance(res, dict) and "error" in res:
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="error",
                error=res.get("error_code") or res["error"],
            )
        if not isinstance(res, dict) or not res.get("image_base64"):
            return ToolCallResponse(
                tool_name=request.tool_name,
                status="error",
                error="generation_returned_no_image",
            )

        return ToolCallResponse(
            tool_name=request.tool_name,
            status="success",
            result={
                **res,
                "requires_review": True,
                "approval_state": "pending",
                "worktree": args.worktree,
                "num_variations": 1,
            },
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error executing tool {request.tool_name}: {e}")
        return ToolCallResponse(tool_name=request.tool_name, status="error", error=str(e))
