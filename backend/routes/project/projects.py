from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from fastapi.responses import Response
from pydantic import BaseModel, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from typing import Any, Dict, List, Literal, Optional
from uuid import uuid4
from models.request_schemas import PaletteSourceReference
from models.response_schemas import ReferencePaletteResponse
from models.asset_pipeline_schemas import (
    AssetPipelineProjectStateV1,
    CandidateDecisionRequestV1,
    CandidateRecordV1,
    CandidateValidationRequestV1,
)
from services.palette_service import PaletteProcessingError, palette_service
from services.asset_review_service import AssetReviewError
from services.asset_pack_service import AssetPackError
from services.project_asset_service import (
    ProjectNotFoundError,
    ProjectBundleInvalidError,
    ProjectEditorStateInvalidError,
    ProjectEditorStateTooLargeError,
    ProjectAssetPipelineStateInvalidError,
    ProjectAssetPipelineStateTooLargeError,
    ProjectAssetPipelineStateConflictError,
    ProjectCandidateAssetsInvalidError,
    ProjectCandidateAssetsTooLargeError,
    ReferenceTooLargeError,
    ReferenceNotFoundError,
    ReferenceProcessingUnavailableError,
    UnsupportedReferenceError,
    project_asset_service,
)

router = APIRouter(prefix="/projects", tags=["projects"])
MAX_CANDIDATE_REQUEST_BYTES = 32 * 1024 * 1024 + 64 * 1024

# Request/Response Models
class ProjectRequest(BaseModel):
    name: str
    description: Optional[str] = ""
    tags: List[str] = Field(default_factory=list)
    config: Dict[str, Any] = Field(default_factory=dict)

class ReferenceRoleUpdateRequest(BaseModel):
    role: Optional[Literal["style", "composition", "subject", "palette"]] = Field(...)

class ProjectResponse(BaseModel):
    id: str
    name: str
    description: str
    tags: List[str]
    config: Dict[str, Any]
    created_at: float
    updated_at: float

class BatchRequest(BaseModel):
    operations: List[Dict[str, Any]]


@router.post("", response_model=ProjectResponse)
async def create_project(request: ProjectRequest):
    """Create a new project"""
    project = project_asset_service.create_project(
        request.name,
        request.description or "",
        request.tags,
        request.config,
    )
    return ProjectResponse(**project)

@router.get("/{project_id}", response_model=ProjectResponse)
async def get_project(project_id: str):
    """Get project details"""
    try:
        return ProjectResponse(**project_asset_service.get_project(project_id))
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error

@router.put("/{project_id}", response_model=ProjectResponse)
async def update_project(project_id: str, request: ProjectRequest):
    """Update project details"""
    try:
        project = project_asset_service.update_project(
            project_id,
            request.name,
            request.description or "",
            request.tags,
            request.config,
        )
        return ProjectResponse(**project)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error

@router.delete("/{project_id}")
async def delete_project(project_id: str):
    """Delete a project"""
    try:
        project_asset_service.delete_project(project_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    return {"message": "Project deleted successfully"}

@router.get("")
async def list_projects():
    """List all projects"""
    projects = project_asset_service.list_projects()
    return {"projects": projects, "total": len(projects)}


@router.get("/{project_id}/editor-state")
async def get_project_editor_state(project_id: str):
    try:
        editor_state = project_asset_service.get_editor_state(project_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ProjectEditorStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectEditorStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    if editor_state is None:
        return Response(status_code=204)
    return Response(content=editor_state, media_type="application/octet-stream")


@router.get(
    "/{project_id}/asset-pipeline-state",
    response_model=AssetPipelineProjectStateV1,
)
async def get_project_asset_pipeline_state(project_id: str):
    try:
        state = project_asset_service.get_asset_pipeline_state(project_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    if state is None:
        return Response(status_code=204)
    return state


@router.put(
    "/{project_id}/asset-pipeline-state",
    response_model=AssetPipelineProjectStateV1,
)
async def save_project_asset_pipeline_state(
    project_id: str,
    state: AssetPipelineProjectStateV1,
):
    try:
        saved = project_asset_service.save_asset_pipeline_state(
            project_id, state.model_dump(mode="json")
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectAssetPipelineStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    return saved


@router.post(
    "/{project_id}/asset-pipeline/candidates/validate",
    response_model=CandidateRecordV1,
)
async def validate_project_asset_candidate(
    project_id: str,
    request: Request,
):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_CANDIDATE_REQUEST_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Candidate validation request exceeds the configured byte limit",
            )
        body.extend(chunk)
    try:
        candidate_request = CandidateValidationRequestV1.model_validate_json(body)
    except ValidationError as error:
        raise HTTPException(
            status_code=422,
            detail="Candidate validation request is invalid",
        ) from error
    try:
        return project_asset_service.validate_asset_candidate(
            project_id,
            candidate_request,
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except AssetReviewError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from error
    except ProjectAssetPipelineStateConflictError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectAssetPipelineStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ProjectCandidateAssetsInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectCandidateAssetsTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error


@router.post(
    "/{project_id}/asset-pipeline/candidates/{candidate_id}/decision",
    response_model=CandidateRecordV1,
)
async def decide_project_asset_candidate(
    project_id: str,
    candidate_id: str,
    decision: CandidateDecisionRequestV1,
):
    try:
        return project_asset_service.decide_asset_candidate(
            project_id,
            candidate_id,
            decision,
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except AssetReviewError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from error
    except ProjectAssetPipelineStateConflictError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectAssetPipelineStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error


@router.get("/{project_id}/asset-pipeline/pack")
async def export_project_asset_pack(project_id: str):
    try:
        bundle = project_asset_service.export_asset_pack(project_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except AssetPackError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail=error.message,
        ) from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectCandidateAssetsInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectCandidateAssetsTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    return Response(
        content=bundle,
        media_type="application/zip",
        headers={
            "Content-Disposition": (
                f'attachment; filename="artifex-asset-pack-{project_id}.zip"'
            )
        },
    )


@router.post("/asset-packs/import", status_code=201, response_model=ProjectResponse)
async def import_project_asset_pack(file: UploadFile = File(...)):
    bundle = await file.read(project_asset_service.max_bundle_bytes + 1)
    if len(bundle) > project_asset_service.max_bundle_bytes:
        raise HTTPException(status_code=413, detail="Asset pack exceeds the size limit")
    try:
        project = project_asset_service.import_asset_pack(bundle)
    except AssetPackError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail=error.message,
        ) from error
    except ProjectAssetPipelineStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ProjectCandidateAssetsInvalidError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except ProjectCandidateAssetsTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    return ProjectResponse(**project)


@router.put("/{project_id}/editor-state")
async def save_project_editor_state(project_id: str, request: Request):
    editor_state = bytearray()
    async for chunk in request.stream():
        if len(editor_state) + len(chunk) > project_asset_service.max_editor_state_bytes:
            raise HTTPException(
                status_code=413,
                detail="Editor state exceeds the configured byte limit",
            )
        editor_state.extend(chunk)
    try:
        project_asset_service.save_editor_state(project_id, bytes(editor_state))
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ProjectEditorStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectEditorStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    return {"status": "saved", "size_bytes": len(editor_state)}


@router.get("/{project_id}/bundle")
async def export_project_bundle(project_id: str):
    try:
        bundle = project_asset_service.export_project_bundle(project_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ProjectBundleInvalidError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectCandidateAssetsInvalidError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except ProjectCandidateAssetsTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    return Response(
        content=bundle,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="artifex-project-{project_id}.zip"'},
    )


@router.post("/bundle", status_code=201, response_model=ProjectResponse)
async def import_project_bundle(file: UploadFile = File(...)):
    bundle = await file.read(project_asset_service.max_bundle_bytes + 1)
    if len(bundle) > project_asset_service.max_bundle_bytes:
        raise HTTPException(status_code=413, detail="Project bundle exceeds the configured size limit")
    try:
        project = project_asset_service.import_project_bundle(bundle)
    except ProjectBundleInvalidError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except ProjectAssetPipelineStateInvalidError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except ProjectAssetPipelineStateTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ProjectCandidateAssetsInvalidError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except ProjectCandidateAssetsTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ReferenceProcessingUnavailableError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return ProjectResponse(**project)


@router.post("/{project_id}/references", status_code=201)
async def upload_reference(
    project_id: str,
    file: UploadFile = File(...),
    role: Optional[Literal["style", "composition", "subject", "palette"]] = Form(None),
    source: Optional[str] = Form(None, max_length=500),
):
    """Store a validated image or audio reference for a project."""
    data = await file.read(project_asset_service.max_upload_bytes + 1)
    if len(data) > project_asset_service.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Reference file exceeds the configured byte limit")
    try:
        return project_asset_service.create_reference(
            project_id,
            file.filename,
            data,
            role=role,
            source=source,
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    except ReferenceProcessingUnavailableError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except UnsupportedReferenceError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error


@router.get("/{project_id}/references")
async def list_references(project_id: str):
    try:
        references = project_asset_service.list_references(project_id)
        return {"references": references, "total": len(references)}
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error


@router.get("/{project_id}/references/{reference_id}")
async def get_reference(project_id: str, reference_id: str):
    try:
        return project_asset_service.get_reference(project_id, reference_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference not found") from error


@router.patch("/{project_id}/references/{reference_id}")
async def update_reference_role(
    project_id: str,
    reference_id: str,
    request: ReferenceRoleUpdateRequest,
):
    try:
        return project_asset_service.update_reference_role(
            project_id,
            reference_id,
            request.role,
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference not found") from error
    except UnsupportedReferenceError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error


@router.get("/{project_id}/references/{reference_id}/content")
async def get_reference_content(project_id: str, reference_id: str):
    try:
        reference = project_asset_service.get_reference(project_id, reference_id)
        path = project_asset_service.reference_content_path(project_id, reference_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference not found") from error
    return FileResponse(
        path,
        media_type=reference["media_info"]["content_type"],
        filename=reference["original_filename"],
        content_disposition_type="inline",
    )


@router.get(
    "/{project_id}/references/{reference_id}/palette",
    response_model=ReferencePaletteResponse,
)
async def extract_reference_palette(
    project_id: str,
    reference_id: str,
    max_colors: int = Query(16, ge=1, le=256),
):
    try:
        reference = project_asset_service.get_reference(project_id, reference_id)
        if reference["media_type"] != "image":
            raise HTTPException(
                status_code=415,
                detail="Only image references support palette extraction",
            )
        content_path = project_asset_service.reference_content_path(
            project_id, reference_id
        )
        colors = await run_in_threadpool(
            lambda: palette_service.extract_palette(
                content_path.read_bytes(), max_colors
            )
        )
        return ReferencePaletteResponse(
            source_reference=PaletteSourceReference.model_validate(
                {
                    "project_id": reference["project_id"],
                    "reference_id": reference["id"],
                    "sha256": reference["sha256"],
                    "original_filename": reference["original_filename"],
                }
            ),
            max_colors=max_colors,
            colors=colors,
        )
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference not found") from error
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference content not found") from error
    except PaletteProcessingError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.delete("/{project_id}/references/{reference_id}")
async def delete_reference(project_id: str, reference_id: str):
    try:
        project_asset_service.delete_reference(project_id, reference_id)
    except ProjectNotFoundError as error:
        raise HTTPException(status_code=404, detail="Project not found") from error
    except ReferenceNotFoundError as error:
        raise HTTPException(status_code=404, detail="Reference not found") from error
    return {"message": "Reference deleted successfully"}

@router.post("/batch")
async def submit_batch_operations(request: BatchRequest):
    """Submit batch operations for processing"""
    try:
        batch_id = str(uuid4())
        
        # Process batch operations
        results = []
        for operation in request.operations:
            operation_type = operation.get("type")
            params = operation.get("params", {})
            
            try:
                if operation_type == "create":
                    project = await create_project(ProjectRequest(**params))
                    results.append({"status": "success", "result": project.model_dump()})
                elif operation_type == "update":
                    project_id = params.get("project_id")
                    if project_id:
                        project = await update_project(project_id, ProjectRequest(**params))
                        results.append({"status": "success", "result": project.model_dump()})
                    else:
                        results.append({"status": "error", "error": "Project not found"})
                else:
                    results.append({"status": "error", "error": f"Unknown operation type: {operation_type}"})
            except Exception as e:
                results.append({"status": "error", "error": str(e)})
        
        return {
            "batch_id": batch_id,
            "status": "completed",
            "total_operations": len(request.operations),
            "results": results
        }
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))