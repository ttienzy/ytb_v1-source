"""API Muse Studio (/api/muse-studio). Lỗi trả `detail` là chuỗi tiếng Việt, trừ lỗi kho ChatGPT
(`detail = {code, message, pool}` giống /api/workflow/muse/gpt-chat)."""
from __future__ import annotations

from typing import Any, Callable

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from app.muse_studio import service, store
from app.muse_studio.schemas import (
    ActiveVersionRequest,
    ExtendRequest,
    OutputPatch,
    PlanRequest,
    ProjectCreate,
    ProjectPatch,
    ResetSessionRequest,
    RewriteRequest,
    SendTurnRequest,
    SyncRequest,
)

router = APIRouter(prefix="/api/muse-studio", tags=["Muse Studio"])

_MEDIA_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
    ".aac": "audio/aac", ".flac": "audio/flac", ".opus": "audio/opus",
    ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json",
    ".csv": "text/csv", ".srt": "application/x-subrip", ".zip": "application/zip",
}


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except service.StudioError as e:
        raise HTTPException(status_code=e.status, detail=e.message) from e
    except store.ProjectNotFound as e:
        raise HTTPException(status_code=404, detail="Không tìm thấy dự án (có thể đã bị xóa).") from e


async def _gpt(fn: Callable[..., Any], *args: Any) -> Any:
    from app.ai.image_gen.gptimage.adapter import GptImageError, GptTextPoolError

    try:
        return await run_in_threadpool(_call, fn, *args)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except GptTextPoolError as e:
        status = 429 if e.code in ("all_busy", "all_cooldown") else 503 if e.code == "no_accounts" else 502
        raise HTTPException(status_code=status, detail={"code": e.code, "message": str(e), "pool": e.pool}) from e
    except GptImageError as e:
        raise HTTPException(status_code=502, detail={"code": "all_failed", "message": str(e)}) from e


@router.get("/active")
def active_jobs():
    """Các dự án đang gửi lượt / đọc lại (Desktop/dev.js hỏi để hoãn restart backend khi sửa .py)."""
    return service.active_jobs()


@router.get("/projects")
def list_projects():
    return service.list_projects()


@router.post("/projects")
def create_project(req: ProjectCreate):
    return _call(service.create_project, req)


@router.get("/projects/{pid}")
def get_project(pid: str):
    return _call(service.get_project, pid)


@router.post("/projects/{pid}/open")
def open_project(pid: str):
    return _call(service.open_project, pid)


@router.patch("/projects/{pid}")
def patch_project(pid: str, req: ProjectPatch):
    return _call(service.patch_project, pid, req)


@router.delete("/projects/{pid}")
def delete_project(pid: str):
    return _call(service.delete_project, pid)


@router.post("/projects/{pid}/refs/upload")
def upload_reference(pid: str, file: UploadFile = File(...)):
    _call(service._get, pid)
    return _call(service.save_reference, file.filename or "", file.content_type or "", file.file).model_dump()


@router.get("/refs/{name}")
def reference_file(name: str):
    try:
        path = store.ref_file(name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File tham chiếu không tồn tại.") from None
    return FileResponse(str(path), media_type=_MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))


@router.post("/projects/{pid}/plan")
async def plan(pid: str, req: PlanRequest):
    return await _gpt(service.plan, pid, req)


@router.post("/projects/{pid}/segments/{seg_id}/rewrite")
async def rewrite_segment(pid: str, seg_id: str, req: RewriteRequest):
    return await _gpt(service.rewrite, pid, seg_id, req)


@router.post("/projects/{pid}/segments/extend")
async def extend_segments(pid: str, req: ExtendRequest):
    return await _gpt(service.extend, pid, req)


@router.post("/projects/{pid}/segments/{seg_id}/active-version")
def set_active_version(pid: str, seg_id: str, req: ActiveVersionRequest):
    return _call(service.set_active_version, pid, seg_id, req.version_id)


@router.post("/projects/{pid}/send-turn", status_code=202)
def send_turn(pid: str, req: SendTurnRequest):
    return _call(service.send_turn, pid, req)


@router.post("/projects/{pid}/sync-chat", status_code=202)
def sync_chat(pid: str, req: SyncRequest | None = None):
    return _call(service.sync_chat, pid, (req.turn_id if req else None))


@router.patch("/projects/{pid}/outputs/{out_id}")
def reassign_output(pid: str, out_id: str, req: OutputPatch):
    return _call(service.reassign_output, pid, out_id, req)


@router.post("/projects/{pid}/outputs/{out_id}/use-as-ref")
def use_output_as_ref(pid: str, out_id: str):
    return _call(service.use_output_as_ref, pid, out_id)


@router.post("/projects/{pid}/reset-session")
def reset_session(pid: str, req: ResetSessionRequest):
    return _call(service.reset_session, pid, req)
