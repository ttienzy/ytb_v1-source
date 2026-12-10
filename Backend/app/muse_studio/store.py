"""Lưu dự án Muse Studio trên máy (Nhóm A — DATA_DIR, xem docs/data-and-paths.md).

DATA_DIR/muse_studio_projects/
- index.json         {active_id, projects: [ProjectSummary]}
- <project_id>.json  toàn bộ dự án (ghi nguyên tử .tmp -> os.replace)
- trash/<project_id>_<thời điểm>.json   dự án đã xóa (xóa mềm; video đã tải nằm ở thư mục video Muse, không bị xóa)
DATA_DIR/media/muse_studio_refs/      ảnh / video tham chiếu người dùng tải lên
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

from app.core.config import DATA_DIR
from app.muse_studio.schemas import MuseBinding, MuseStudioProject, ProjectIndex, ProjectSummary

PROJECTS_DIR = DATA_DIR / "muse_studio_projects"
REFS_DIR = DATA_DIR / "media" / "muse_studio_refs"
INDEX_NAME = "index.json"
TRASH_NAME = "trash"
_ID_RE = re.compile(r"^ms_[a-f0-9]{8,32}$")
_LOCK = threading.RLock()

INTERRUPTED_MSG = ("App đã tắt khi đang chờ Muse. Prompt có thể ĐÃ được gửi — bấm “Đọc lại kết quả từ chat” "
                   "(0 tốn lượt), đừng gửi lại.")
NOT_SENT_MSG = "App đã tắt trước khi gửi tới Muse — lượt này chưa tốn lượt, có thể gửi lại."


class ProjectNotFound(KeyError):
    pass


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def _dir() -> Path:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    return PROJECTS_DIR


def _path(pid: str) -> Path:
    if not _ID_RE.match(pid or ""):
        raise ProjectNotFound(pid)
    return _dir() / f"{pid}.json"


def _write_json(path: Path, data: dict) -> None:
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def summary(p: MuseStudioProject) -> ProjectSummary:
    return ProjectSummary(
        id=p.id, title=p.title, updated_at=p.updated_at,
        account_id=p.muse_binding.account_id, account_label=p.muse_binding.account_label,
        has_session=bool(p.muse_binding.session_id),
        session_count=int(bool(p.muse_binding.session_id)) + sum(1 for x in p.muse_sessions if x.session_id),
        segment_count=len(p.segments),
        merged_count=len(p.merged_videos),
    )


def _read_index() -> ProjectIndex:
    path = _dir() / INDEX_NAME
    if path.is_file():
        try:
            return ProjectIndex.model_validate_json(path.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            pass
    return _rebuild_index()


def _rebuild_index() -> ProjectIndex:
    """index.json hỏng / mất: dựng lại từ các file dự án."""
    projects = []
    for f in _dir().glob("ms_*.json"):
        try:
            projects.append(summary(MuseStudioProject.model_validate_json(f.read_text(encoding="utf-8"))))
        except (ValueError, OSError):
            continue
    projects.sort(key=lambda s: s.updated_at, reverse=True)
    idx = ProjectIndex(active_id=projects[0].id if projects else "", projects=projects)
    _write_json(_dir() / INDEX_NAME, idx.model_dump())
    return idx


def _save_index(idx: ProjectIndex) -> None:
    idx.projects.sort(key=lambda s: s.updated_at, reverse=True)
    _write_json(_dir() / INDEX_NAME, idx.model_dump())


def list_index() -> ProjectIndex:
    with _LOCK:
        return _read_index()


def get(pid: str) -> MuseStudioProject:
    with _LOCK:
        path = _path(pid)
        if not path.is_file():
            raise ProjectNotFound(pid)
        return MuseStudioProject.model_validate_json(path.read_text(encoding="utf-8"))


def save(project: MuseStudioProject, *, touch: bool = True) -> MuseStudioProject:
    with _LOCK:
        if touch:
            project.updated_at = now_iso()
        _write_json(_path(project.id), project.model_dump(mode="json"))
        idx = _read_index()
        idx.projects = [s for s in idx.projects if s.id != project.id] + [summary(project)]
        _save_index(idx)
        return project


def update(pid: str, mutate: Callable[[MuseStudioProject], Optional[MuseStudioProject]]) -> MuseStudioProject:
    """Đọc — sửa — ghi trong cùng một khóa (worker nền và request API không ghi đè lẫn nhau)."""
    with _LOCK:
        project = get(pid)
        project = mutate(project) or project
        return save(project)


def create(title: str, account_id: str = "", account_label: str = "", segment_seconds: int = 10) -> MuseStudioProject:
    with _LOCK:
        ts = now_iso()
        project = MuseStudioProject(
            id=new_id("ms"), title=title, created_at=ts, updated_at=ts, segment_seconds=segment_seconds,
            muse_binding=MuseBinding(account_id=account_id, account_label=account_label),
        )
        save(project, touch=False)
        set_active(project.id)
        return project


def set_active(pid: str) -> ProjectIndex:
    with _LOCK:
        if not _path(pid).is_file():
            raise ProjectNotFound(pid)
        idx = _read_index()
        idx.active_id = pid
        _save_index(idx)
        return idx


def delete(pid: str) -> ProjectIndex:
    with _LOCK:
        path = _path(pid)
        if not path.is_file():
            raise ProjectNotFound(pid)
        trash = _dir() / TRASH_NAME
        trash.mkdir(exist_ok=True)
        os.replace(path, trash / f"{pid}_{int(time.time())}.json")
        idx = _read_index()
        idx.projects = [s for s in idx.projects if s.id != pid]
        if idx.active_id == pid:
            idx.active_id = idx.projects[0].id if idx.projects else ""
        _save_index(idx)
        return idx


def recover_interrupted(active_turns: Optional[set[str]] = None) -> int:
    """Turn còn `sending`/`waiting` mà không còn tác vụ chạy trong RAM -> `error` (chưa gửi) / `interrupted`.

    Gọi khi backend khởi động (active_turns rỗng) và khi mở một dự án. Trả số turn đã chuyển.
    """
    active = active_turns or set()
    changed = 0
    with _LOCK:
        for f in _dir().glob("ms_*.json"):
            try:
                project = MuseStudioProject.model_validate_json(f.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                continue
            if _recover_project(project, active):
                changed += 1
                save(project, touch=False)
    return changed


def _recover_project(project: MuseStudioProject, active: set[str]) -> bool:
    dirty = False
    for turn in project.turns:
        if turn.id in active or turn.status not in ("sending", "waiting"):
            continue
        dirty = True
        turn.finished_at = now_iso()
        if turn.status == "sending" and not turn.sent:
            turn.status, turn.error = "error", NOT_SENT_MSG
        else:
            turn.status, turn.error = "interrupted", INTERRUPTED_MSG
    return dirty


def recover_project(pid: str, active_turns: set[str]) -> MuseStudioProject:
    with _LOCK:
        project = get(pid)
        if _recover_project(project, active_turns):
            save(project, touch=False)
        return project


# --------------------------------------------------------------------------- ảnh / video tham chiếu


def refs_dir() -> Path:
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    return REFS_DIR


def ref_file(name: str) -> Path:
    """File tham chiếu theo tên (chặn path traversal: chỉ lấy tên file, phải nằm trong REFS_DIR)."""
    base = refs_dir().resolve()
    target = (base / Path(name or "").name).resolve()
    if target.parent != base or not target.is_file():
        raise FileNotFoundError(name)
    return target
