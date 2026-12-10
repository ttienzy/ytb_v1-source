"""Muse Studio — điều phối lượt gửi Muse, đọc lại từ chat và GPT Planner cho từng dự án.

Quy tắc an toàn (mỗi lần gửi tốn một lượt Muse):
- Dự án dùng MỘT tài khoản tại một thời điểm (`muse_binding`) và nhớ Side Chat riêng trên từng tài khoản đã dùng
  (`muse_sessions`). Người dùng tự đổi tài khoản (không tự xoay khi lỗi): tài khoản mới -> chat mới, tài khoản cũ ->
  chat cũ. Mỗi lượt ghi tài khoản + Side Chat của nó; đọc lại / trích clip luôn theo đúng chat đó.
- Nhiều dự án chạy song song được, kể cả trên cùng một tài khoản (mỗi dự án một Side Chat).
- Mỗi dự án chỉ chạy một việc tại một thời điểm (gửi lượt hoặc đọc lại) — 409 nếu đang bận.
- Biên nhận (`turn.status=waiting`, session, baseline) được ghi xuống đĩa TRƯỚC khi gửi. Đã gửi thì không bao giờ
  gửi lại; lỗi / tắt app chỉ dẫn tới "Đọc lại kết quả từ chat" (sync, không gửi gì).
"""
from __future__ import annotations

import logging
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import quote

from app.muse_studio import planner, store
from app.muse_studio.media_meta import classify_muse_outputs, read_mp4_duration
from app.muse_studio.schemas import (
    ExtendRequest,
    MergedVideo,
    MuseBinding,
    MuseSession,
    MuseStudioProject,
    OutputPatch,
    PlanRequest,
    ProjectCreate,
    ProjectPatch,
    ReferenceMedia,
    ResetSessionRequest,
    RewriteRequest,
    SegmentVersion,
    SendTurnRequest,
    StudioSegment,
    StudioTurn,
    TurnCard,
    TurnOutput,
    TurnReply,
    clamp_seconds,
)

log = logging.getLogger(__name__)

# Muse báo đang làm tiếp / ráp bản gộp -> chờ chat im lặng lâu hơn trước khi chốt lượt.
MERGE_KEYWORDS = ("ráp", "gộp", "ghép", "hoàn chỉnh", "một mạch", "full", "merged", "stitch", "combine")
# Nhận diện loại đầu ra người dùng yêu cầu trong ô chat tự do (tránh chờ video 180s khi chỉ hỏi chữ hoặc tạo ảnh/file).
VIDEO_INTENT_KEYWORDS = (
    "video", "clip", "đoạn", "cảnh", "ráp", "gộp", "ghép", "dựng", "render", "giây",
    "merge", "stitch", "combine",
)
IMAGE_INTENT_KEYWORDS = (
    "ảnh", "hình", "tranh", "vẽ", "storyboard", "poster", "thumbnail", "logo", "banner",
    "image", "photo", "picture", "draw", "illustrat",
)
AUDIO_INTENT_KEYWORDS = (
    "nhạc", "âm thanh", "giọng", "lồng tiếng", "audio", "voice", "mp3", "wav", "sfx", "sound", "song", "music",
)
FILE_INTENT_KEYWORDS = (
    "file", "tệp", "tài liệu", "pdf", "srt", "phụ đề", "csv", "excel", "json", "markdown", "docx", "xlsx", "zip",
    "xuất file", "tải về", "download",
)
GENERIC_MEDIA_INTENT_KEYWORDS = (
    "tạo", "chỉnh", "sửa", "làm lại", "xuất", "export", "ánh sáng",
    "generate", "create", "edit", "remake", "redo", "fix",
)
SETTLE_FIRST = 20
SETTLE_LONG = 55
SETTLE_AFTER_TWO_VIDEOS = 25


class StudioError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- việc đang chạy (RAM)

_GUARD = threading.Lock()
_ACTIVE: dict[str, str] = {}  # project_id -> turn_id (hoặc "sync")
_PROGRESS: dict[str, dict[str, Any]] = {}

# Cho test thay bằng hàm chạy đồng bộ.
def _spawn(target: Callable[[], None], name: str) -> None:
    threading.Thread(target=target, name=name, daemon=True).start()


def _claim(pid: str, job: str) -> None:
    with _GUARD:
        if pid in _ACTIVE:
            raise StudioError(409, "Dự án đang chạy một lượt khác — chờ Muse trả xong rồi gửi tiếp.")
        _ACTIVE[pid] = job
        _PROGRESS[pid] = {"job": job, "message": "Đang chuẩn bị…", "started_at": time.time(), "replies": []}


def _release(pid: str) -> None:
    with _GUARD:
        _ACTIVE.pop(pid, None)
        _PROGRESS.pop(pid, None)


def _set_progress(pid: str, message: str) -> None:
    with _GUARD:
        if pid in _PROGRESS:
            _PROGRESS[pid]["message"] = (message or "")[:500]


def _set_live_replies(pid: str, items: list[dict]) -> None:
    cleaned = [
        {
            "seq": int(it.get("seq") or 0),
            "message_id": str(it.get("message_id") or ""),
            "text": str(it.get("text") or ""),
            "options": list(it.get("options") or []),
        }
        for it in (items or [])
        if str(it.get("text") or "").strip()
    ]
    with _GUARD:
        if pid in _PROGRESS:
            _PROGRESS[pid]["replies"] = cleaned


def active_jobs() -> dict[str, Any]:
    """{"jobs": [{project_id, job, elapsed_seconds}]} — lượt Muse đang chạy trong RAM (restart backend sẽ ngắt chúng)."""
    now = time.time()
    with _GUARD:
        jobs = [{"project_id": pid, "job": job,
                 "elapsed_seconds": int(now - (_PROGRESS.get(pid) or {}).get("started_at", now))}
                for pid, job in _ACTIVE.items()]
    return {"jobs": jobs}


def active_turn_ids() -> set[str]:
    with _GUARD:
        return set(_ACTIVE.values())


def _is_active_project(pid: str) -> bool:
    with _GUARD:
        return pid in _ACTIVE


def startup() -> None:
    """Backend vừa khởi động: không còn lượt nào chạy trong RAM -> chuyển turn dở dang sang interrupted."""
    try:
        n = store.recover_interrupted()
        if n:
            log.info("Muse Studio: %d dự án có lượt bị ngắt khi tắt app", n)
    except Exception:
        log.exception("Muse Studio: không phục hồi được lượt dở dang")


# --------------------------------------------------------------------------- tài khoản Muse


def _muse():
    from app.ai.muse.service import muse_service

    return muse_service


def _account(account_id: str) -> Optional[dict]:
    if not account_id:
        return None
    return _muse().get_store().get_account(account_id)


def _account_label(account_id: str) -> str:
    acc = _account(account_id)
    return (acc.get("label") or acc.get("id") or "") if acc else ""


def _require_account_id(account_id: str, label: str = "") -> dict:
    if not account_id:
        raise StudioError(400, "Dự án chưa gắn tài khoản Muse — chọn một tài khoản ở đầu trang.")
    acc = _account(account_id)
    label = label or account_id
    if not acc:
        raise StudioError(400, f"Tài khoản Muse “{label}” đã bị xóa. Chọn tài khoản khác ở ô “Tài khoản Muse” đầu trang.")
    if acc.get("status") == "error":
        raise StudioError(401, f"Tài khoản “{label}” đã hết phiên — vào Cài đặt đăng nhập lại, hoặc chuyển dự án sang "
                               "tài khoản khác ở đầu trang.")
    return acc


def _require_account(project: MuseStudioProject) -> dict:
    b = project.muse_binding
    return _require_account_id(b.account_id, b.account_label)


def _has_pending(project: MuseStudioProject) -> bool:
    with _GUARD:
        running = project.id in _ACTIVE
    return running or any(t.status in ("sending", "waiting") for t in project.turns)


def _switch_account(p: MuseStudioProject, account_id: str, label: str) -> None:
    """Chuyển dự án sang tài khoản khác: cất Side Chat của tài khoản cũ, lấy lại chat cũ của tài khoản mới nếu có."""
    b = p.muse_binding
    if account_id == b.account_id:
        return
    if b.account_id and b.session_id:
        p.muse_sessions = [x for x in p.muse_sessions if x.account_id != b.account_id]
        p.muse_sessions.append(MuseSession(**b.model_dump(), updated_at=store.now_iso()))
    saved = next((x for x in p.muse_sessions if x.account_id == account_id), None)
    p.muse_sessions = [x for x in p.muse_sessions if x.account_id != account_id]
    if saved:
        p.muse_binding = MuseBinding(**saved.model_dump(exclude={"updated_at"}))
        p.muse_binding.account_label = label or saved.account_label
    else:
        p.muse_binding = MuseBinding(account_id=account_id, account_label=label)


# --------------------------------------------------------------------------- dự án


def _view(project: MuseStudioProject) -> dict[str, Any]:
    data = project.model_dump(mode="json")
    with _GUARD:
        raw = _PROGRESS.get(project.id)
        prog = dict(raw) if raw else {}
    live_replies = list(prog.pop("replies", None) or [])
    if prog:
        prog["elapsed_seconds"] = int(time.time() - prog.pop("started_at", time.time()))
        if live_replies and prog.get("job") != "sync":
            target_turn = next((t for t in data["turns"] if t.get("id") == prog.get("job")), None)
            if target_turn is not None:
                seen = {(int(r.get("seq") or 0), r.get("message_id") or "") for r in target_turn.get("replies") or []}
                merged = list(target_turn.get("replies") or [])
                for it in live_replies:
                    key = (int(it.get("seq") or 0), it.get("message_id") or "")
                    if key not in seen:
                        merged.append(it)
                        seen.add(key)
                merged.sort(key=lambda r: int(r.get("seq") or 0))
                target_turn["replies"] = merged
    data["active_progress"] = prog or None
    return data


def _get(pid: str) -> MuseStudioProject:
    try:
        return store.get(pid)
    except store.ProjectNotFound:
        raise StudioError(404, "Không tìm thấy dự án (có thể đã bị xóa).") from None


def list_projects() -> dict[str, Any]:
    idx = store.list_index()
    with _GUARD:
        busy = set(_ACTIVE)
    return {
        "active_id": idx.active_id,
        "projects": [{**s.model_dump(), "busy": s.id in busy} for s in idx.projects],
        "gpt_pool": planner.pool_status(),
    }


def get_project(pid: str) -> dict[str, Any]:
    _get(pid)
    project = store.recover_project(pid, active_turn_ids())
    return _view(project)


def create_project(req: ProjectCreate) -> dict[str, Any]:
    label = ""
    if req.account_id:
        label = _account_label(req.account_id)
        if not label:
            raise StudioError(400, "Không tìm thấy tài khoản Muse đã chọn.")
    return _view(store.create(req.title, req.account_id, label, clamp_seconds(req.segment_seconds)))


def open_project(pid: str) -> dict[str, Any]:
    _get(pid)
    store.set_active(pid)
    return get_project(pid)


def delete_project(pid: str) -> dict[str, Any]:
    _get(pid)
    with _GUARD:
        if pid in _ACTIVE:
            raise StudioError(409, "Dự án đang chạy một lượt — chờ xong rồi xóa.")
    store.delete(pid)
    return list_projects()


def _reindex(segments: list[StudioSegment]) -> list[StudioSegment]:
    for i, s in enumerate(segments, start=1):
        s.index = i
    return segments


def patch_project(pid: str, req: ProjectPatch) -> dict[str, Any]:
    _get(pid)

    def mutate(p: MuseStudioProject) -> None:
        for name in ("title", "idea", "style_note", "bible", "reference_media"):
            val = getattr(req, name)
            if val is not None:
                setattr(p, name, val)
        if req.segment_seconds is not None:
            p.segment_seconds = clamp_seconds(req.segment_seconds)
        if req.target_segments is not None:
            p.target_segments = req.target_segments
        if req.segments is not None:
            # versions do backend quản lý: giữ bản trên đĩa cho các đoạn đã có, người dùng chỉ sửa chữ / thứ tự
            old = {s.id: s for s in p.segments}
            merged = []
            for s in req.segments:
                prev = old.get(s.id)
                if prev:
                    s.versions = prev.versions
                    if s.active_version_id not in {v.id for v in prev.versions}:
                        s.active_version_id = prev.active_version_id
                else:
                    s.versions, s.active_version_id = [], None
                merged.append(s)
            p.segments = _reindex(merged)
        if req.account_id is not None and req.account_id != p.muse_binding.account_id:
            if _has_pending(p):
                raise StudioError(409, "Dự án đang chạy một lượt — chờ Muse trả xong rồi đổi tài khoản.")
            label = _account_label(req.account_id) if req.account_id else ""
            if req.account_id and not label:
                raise StudioError(400, "Không tìm thấy tài khoản Muse đã chọn.")
            _switch_account(p, req.account_id, label)

    return _view(store.update(pid, mutate))


def reset_session(pid: str, req: ResetSessionRequest) -> dict[str, Any]:
    if not req.confirm:
        raise StudioError(400, "Cần xác nhận: đặt lại phiên sẽ bắt đầu Side Chat mới, Muse không còn nhớ các đoạn trước.")
    _get(pid)
    with _GUARD:
        if pid in _ACTIVE:
            raise StudioError(409, "Dự án đang chạy một lượt — chờ xong rồi đặt lại phiên.")

    def mutate(p: MuseStudioProject) -> None:
        if req.account_id is not None and req.account_id != p.muse_binding.account_id:
            label = _account_label(req.account_id) if req.account_id else ""
            if req.account_id and not label:
                raise StudioError(400, "Không tìm thấy tài khoản Muse đã chọn.")
            _switch_account(p, req.account_id, label)
        # bỏ Side Chat của dự án trên tài khoản đang dùng (các lượt cũ vẫn nhớ chat của chúng để đọc lại)
        b = p.muse_binding
        b.session_id, b.session_title, b.last_synced_seq = None, "", 0

    return _view(store.update(pid, mutate))


# --------------------------------------------------------------------------- GPT Planner


def _ref_paths(project: MuseStudioProject) -> list[str]:
    return [m.path for m in project.reference_media if m.type == "image" and Path(m.path).is_file()]


def plan(pid: str, req: PlanRequest) -> dict[str, Any]:
    project = _get(pid)
    idea = req.idea if req.idea is not None else project.idea
    style = req.style_note if req.style_note is not None else project.style_note
    target = req.target_segments or project.target_segments
    seconds = clamp_seconds(req.segment_seconds or project.segment_seconds)
    if any(s.versions for s in project.segments) and not req.replace:
        raise StudioError(409, "Các đoạn hiện tại đã có video. Xác nhận thay toàn bộ kịch bản (video đã tạo vẫn còn trong "
                               "dòng thời gian và thư mục video).")
    parsed, account = planner.plan_project(idea, style, target, seconds, _ref_paths(project))

    def mutate(p: MuseStudioProject) -> None:
        p.idea, p.style_note, p.target_segments, p.segment_seconds = idea, style, target, seconds
        p.bible = parsed.bible
        p.plan_warning = parsed.warning
        p.segments = _reindex([
            StudioSegment(id=store.new_id("seg"), title=s.title, duration_sec=s.duration_sec, prompt=s.prompt)
            for s in parsed.segments
        ])

    return {"project": _view(store.update(pid, mutate)), "account_label": account, "warning": parsed.warning}


def rewrite(pid: str, seg_id: str, req: RewriteRequest) -> dict[str, Any]:
    project = _get(pid)
    idx = next((i for i, s in enumerate(project.segments) if s.id == seg_id), None)
    if idx is None:
        raise StudioError(404, "Không tìm thấy đoạn cần sửa.")
    seg = project.segments[idx]
    prev = project.segments[idx - 1] if idx > 0 else None
    new, warning, account = planner.rewrite_segment(project.bible, seg, idx + 1, prev, req.instruction, _ref_paths(project))

    def mutate(p: MuseStudioProject) -> None:
        target = next((s for s in p.segments if s.id == seg_id), None)
        if target is None:
            raise StudioError(404, "Đoạn đã bị xóa trong lúc GPT đang viết.")
        target.prompt, target.duration_sec = new.prompt, new.duration_sec
        if new.title and not new.title.startswith("Kịch bản (chưa tách"):
            target.title = new.title

    return {"project": _view(store.update(pid, mutate)), "account_label": account, "warning": warning}


def extend(pid: str, req: ExtendRequest) -> dict[str, Any]:
    project = _get(pid)
    if not project.bible.strip() and not project.segments:
        raise StudioError(400, "Chưa có kịch bản — bấm “Nhờ GPT lên kịch bản” trước.")
    recent = [(s.index, s) for s in project.segments[-2:]]
    notes = [r.text for t in project.turns for r in t.replies][-3:]
    parsed, account = planner.extend_segments(project.bible, recent, notes, req.count, project.segment_seconds,
                                              req.instruction, _ref_paths(project))

    def mutate(p: MuseStudioProject) -> None:
        p.segments = _reindex(p.segments + [
            StudioSegment(id=store.new_id("seg"), title=s.title, duration_sec=s.duration_sec, prompt=s.prompt)
            for s in parsed.segments
        ])

    return {"project": _view(store.update(pid, mutate)), "account_label": account, "warning": parsed.warning}


# --------------------------------------------------------------------------- hứng + phân loại video


def _known_paths(project: MuseStudioProject) -> set[str]:
    paths = {o.sandbox_path for t in project.turns for o in t.outputs}
    paths |= {v.sandbox_path for s in project.segments for v in s.versions}
    paths |= {m.sandbox_path for m in project.merged_videos}
    return {p for p in paths if p}


def _segment(project: MuseStudioProject, seg_id: Optional[str]) -> Optional[StudioSegment]:
    return next((s for s in project.segments if s.id == seg_id), None) if seg_id else None


def _turn_target(turn: StudioTurn) -> Optional[str]:
    return turn.segment_id if turn.kind == "segment" else turn.target_segment_id


def _turn_label(project: MuseStudioProject, turn: StudioTurn) -> str:
    seg = _segment(project, _turn_target(turn))
    return f"Đoạn {seg.index}" if seg else "chat"


def _media_fields(f: dict, turn_id: str) -> dict[str, Any]:
    kind = str(f.get("media_kind") or "video")
    if kind not in ("video", "image", "audio", "file"):
        kind = "video"
    preview_url = f.get("preview_url")
    if not preview_url:
        if kind == "image":
            preview_url = f"/api/ai/muse/output?file={quote(f['filename'])}"
        elif kind in ("audio", "file"):
            preview_url = f"/api/ai/muse/file?file={quote(f['filename'])}"
        else:
            preview_url = f"/api/ai/muse/stream?file={quote(f['filename'])}"
    return {
        "turn_id": turn_id,
        "local_path": f["local_path"],
        "filename": f["filename"],
        "preview_url": preview_url,
        "sandbox_path": f["sandbox_path"],
        "duration_sec": f.get("duration_sec"),
        "file_size": int(f.get("file_size") or 0),
        "message_id": f.get("message_id") or "",
        "seq": int(f.get("seq") or 0),
        "created_at": store.now_iso(),
        "media_kind": kind,
        "mime": str(f.get("mime") or ""),
        "label": str(f.get("label") or ""),
    }


def _place(project: MuseStudioProject, out: TurnOutput, *, set_active: bool = True) -> None:
    """Đặt một output vào đúng chỗ theo vai trò (chỉ video mới gắn vào Đoạn k / bản gộp)."""
    if out.media_kind != "video":
        return
    fields = out.model_dump(exclude={"role", "assigned_segment_id", "media_kind", "mime", "label"})
    if out.role == "segment":
        seg = _segment(project, out.assigned_segment_id)
        if seg is None:
            out.role, out.assigned_segment_id = "unassigned", None
            return
        if not any(v.id == out.id for v in seg.versions):
            seg.versions.append(SegmentVersion(**fields, version=len(seg.versions) + 1))
        if set_active:
            seg.active_version_id = out.id
    elif out.role == "merged":
        if not any(m.id == out.id for m in project.merged_videos):
            turn = next((t for t in project.turns if t.id == out.turn_id), None)
            label = f"Bản gộp sau {_turn_label(project, turn)}" if turn else "Bản gộp"
            project.merged_videos.append(MergedVideo(**fields, label=label))


def _unplace(project: MuseStudioProject, out_id: str) -> None:
    for seg in project.segments:
        if any(v.id == out_id for v in seg.versions):
            seg.versions = [v for v in seg.versions if v.id != out_id]
            for i, v in enumerate(seg.versions, start=1):
                v.version = i
            if seg.active_version_id == out_id:
                seg.active_version_id = seg.versions[-1].id if seg.versions else None
    project.merged_videos = [m for m in project.merged_videos if m.id != out_id]


def _apply_files(project: MuseStudioProject, turn: StudioTurn, files: list[dict]) -> None:
    """Đo thời lượng & phân loại video; đồng thời lưu ảnh, âm thanh và tệp tài liệu vào lượt."""
    if not files:
        return
    videos = [f for f in files if (f.get("media_kind") or "video") == "video"]
    assets = [f for f in files if (f.get("media_kind") or "video") != "video"]

    if videos:
        for f in videos:
            if f.get("duration_sec") is None:
                f["duration_sec"] = read_mp4_duration(f["local_path"])
        target_id = _turn_target(turn)
        target = _segment(project, target_id)
        expected = float(target.duration_sec) if target else None
        has_prev = any(s.versions for s in project.segments if s.id != target_id)
        roles = classify_muse_outputs(
            [{"duration_sec": f.get("duration_sec"), "path": f["sandbox_path"], "label": f.get("label")} for f in videos],
            expected_sec=expected, reference_sec=float(project.segment_seconds), has_previous_segments=has_prev,
        )
        for f, role in zip(videos, roles):
            out = TurnOutput(id=store.new_id("out"), role=role, assigned_segment_id=target_id if role == "segment" else None,
                             **_media_fields(f, turn.id))
            turn.outputs.append(out)
            _place(project, out)

    for f in assets:
        out = TurnOutput(id=store.new_id("out"), role="asset", assigned_segment_id=None, **_media_fields(f, turn.id))
        turn.outputs.append(out)

    turn.outputs.sort(key=lambda o: o.seq)


def _apply_replies(turn: StudioTurn, items: list[dict]) -> None:
    seen = {(r.seq, r.message_id) for r in turn.replies}
    for it in items:
        key = (int(it.get("seq") or 0), it.get("message_id") or "")
        if key not in seen and (it.get("text") or "").strip():
            turn.replies.append(TurnReply(seq=key[0], message_id=key[1], text=it["text"], options=list(it.get("options") or [])))
            seen.add(key)
    turn.replies.sort(key=lambda r: r.seq)


def _apply_cards(turn: StudioTurn, cards: list[dict]) -> None:
    if not cards:
        return
    by_key: dict[str, TurnCard] = {}
    for c in turn.cards:
        by_key[f"id:{c.id}" if c.id else f"seq:{c.seq}:{c.title}"] = c
    for raw in cards:
        if not isinstance(raw, dict):
            continue
        title = str(raw.get("title") or "").strip()
        url = raw.get("url")
        if not title and not url:
            continue
        card = TurnCard(
            id=str(raw.get("id") or ""),
            kind=str(raw.get("kind") or "card"),
            title=title or str(url),
            subtitle=raw.get("subtitle"),
            url=url,
            status=raw.get("status"),
            seq=int(raw.get("seq") or 0),
            message_id=str(raw.get("message_id") or ""),
        )
        by_key[f"id:{card.id}" if card.id else f"seq:{card.seq}:{card.title}"] = card
    turn.cards = sorted(by_key.values(), key=lambda c: c.seq)


def _turn_want_kinds(turn: StudioTurn) -> set[str]:
    """Xác định loại đầu ra mong đợi: Đoạn/Sửa chờ video; chat tự do nhận diện ảnh/video/audio/file hay chỉ chữ."""
    if turn.kind != "chat":
        return {"video"}
    low = (turn.prompt or "").lower()
    kinds: set[str] = set()
    if any(k in low for k in IMAGE_INTENT_KEYWORDS):
        kinds.add("image")
    if any(k in low for k in VIDEO_INTENT_KEYWORDS):
        kinds.add("video")
    if any(k in low for k in AUDIO_INTENT_KEYWORDS):
        kinds.add("audio")
    if any(k in low for k in FILE_INTENT_KEYWORDS):
        kinds.add("file")
    if kinds:
        return kinds
    if turn.attachments or any(k in low for k in GENERIC_MEDIA_INTENT_KEYWORDS):
        return {"video", "image", "audio", "file"}
    return set()


def _turn_expects_video(turn: StudioTurn) -> bool:
    return "video" in _turn_want_kinds(turn)


def adaptive_settle_for(is_first_turn: bool, *, prompt: str = "") -> Callable[[Any], float]:
    """Số giây chat phải im lặng trước khi chốt lượt (chỉ kéo dài 55s khi thực sự có dấu hiệu ráp/gộp video)."""
    prompt_wants_merge = any(k in (prompt or "").lower() for k in MERGE_KEYWORDS)

    def settle(result: Any) -> float:
        videos = [r for r in result.resources if str(r.get("mime") or "").startswith("video/")
                  or str(r.get("path") or "").lower().split("?")[0].endswith((".mp4", ".mov", ".webm"))]
        if len(videos) >= 2:
            return SETTLE_AFTER_TWO_VIDEOS
        text = " ".join(result.reply_texts or []).lower()
        if prompt_wants_merge or any(k in text for k in MERGE_KEYWORDS):
            return SETTLE_LONG
        return SETTLE_FIRST

    return settle


# --------------------------------------------------------------------------- gửi lượt


def _resolve_prompt(project: MuseStudioProject, req: SendTurnRequest) -> tuple[str, Optional[str], Optional[str]]:
    """(prompt, segment_id, target_segment_id) đã kiểm tra."""
    if req.kind == "segment":
        seg = _segment(project, req.segment_id)
        if seg is None:
            raise StudioError(404, "Không tìm thấy đoạn cần gửi.")
        text = (req.prompt or seg.prompt).strip()
        if not text:
            raise StudioError(400, f"Đoạn {seg.index} chưa có nội dung.")
        return text, seg.id, None
    text = (req.prompt or "").strip()
    if not text:
        raise StudioError(400, "Nhập nội dung tin nhắn gửi Muse.")
    if req.kind == "edit":
        if not req.in_reply_to_message_id:
            raise StudioError(400, "Lượt sửa cần trích một clip cụ thể.")
        if req.target_segment_id and _segment(project, req.target_segment_id) is None:
            raise StudioError(404, "Đoạn của clip được trích không còn trong dự án.")
        return text, None, req.target_segment_id
    return text, None, None


def _quoted_session(project: MuseStudioProject, message_id: str) -> Optional[StudioTurn]:
    """Lượt chứa clip / tin trả lời có message_id này (để biết nó nằm trong Side Chat nào)."""
    for t in project.turns:
        if any(o.message_id == message_id for o in t.outputs) or any(r.message_id == message_id for r in t.replies):
            return t
    return None


def new_session_prompt(project: MuseStudioProject, prompt: str) -> str:
    """Lượt đầu trong một Side Chat MỚI khi dự án đã làm ở chat khác (vừa đổi tài khoản / đặt lại phiên): Muse ở
    chat mới không nhớ gì, nên gửi kèm Hồ sơ khóa để giữ nhân vật và bối cảnh."""
    if project.muse_binding.session_id or not project.bible.strip() or not any(t.sent for t in project.turns):
        return prompt
    return f"HỒ SƠ KHÓA (nhân vật & bối cảnh của dự án — giữ đúng):\n{project.bible.strip()}\n\n---\n\n{prompt}"


def send_turn(pid: str, req: SendTurnRequest) -> dict[str, Any]:
    project = _get(pid)
    acc = _require_account(project)
    if any(t.status in ("sending", "waiting") for t in project.turns) and not _is_active_project(pid):
        project = store.recover_project(pid, active_turn_ids())
    prompt, seg_id, target_id = _resolve_prompt(project, req)
    b = project.muse_binding
    if req.kind == "edit" and req.in_reply_to_message_id:
        owner = _quoted_session(project, req.in_reply_to_message_id)
        if owner and owner.session_id and owner.session_id != b.session_id:
            where = owner.account_label or owner.account_id or "tài khoản khác"
            raise StudioError(409, f"Clip này nằm trong chat của tài khoản “{where}”, không phải chat đang dùng — chuyển "
                                   "dự án về tài khoản đó để trích sửa, hoặc đính kèm file clip rồi nhắn như chat thường.")
    prompt = new_session_prompt(project, prompt)
    attachments = [m for m in req.attachments if Path(m.path).is_file()]
    if not b.session_id or req.include_project_refs:
        known = {m.path for m in attachments}
        attachments = [m for m in project.reference_media if Path(m.path).is_file() and m.path not in known] + attachments

    turn = StudioTurn(
        id=store.new_id("turn"), kind=req.kind, segment_id=seg_id, target_segment_id=target_id,
        in_reply_to_message_id=req.in_reply_to_message_id if req.kind == "edit" else None,
        in_reply_to_label=req.in_reply_to_label if req.kind == "edit" else None,
        prompt=prompt, attachments=attachments, status="sending", created_at=store.now_iso(),
        account_id=b.account_id, account_label=b.account_label or acc.get("label") or acc.get("id") or "",
    )
    _claim(pid, turn.id)
    try:
        def add(p: MuseStudioProject) -> None:
            if any(t.status in ("sending", "waiting") for t in p.turns):
                raise StudioError(409, "Dự án còn một lượt đang chờ Muse — dùng “Đọc lại kết quả từ chat” trước.")
            if p.muse_binding.account_id != turn.account_id or p.muse_binding.session_id != b.session_id:
                raise StudioError(409, "Tài khoản của dự án vừa đổi — bấm gửi lại.")
            if not p.muse_binding.account_label:
                p.muse_binding.account_label = acc.get("label") or acc.get("id") or ""
            p.turns.append(turn)

        store.update(pid, add)
    except BaseException:
        _release(pid)
        raise
    _spawn(lambda: _run_turn(pid, turn.id), f"muse-studio-{pid}")
    return {"turn_id": turn.id, "project": _view(store.get(pid))}


def _run_turn(pid: str, turn_id: str) -> None:
    try:
        project = store.get(pid)
        turn = next(t for t in project.turns if t.id == turn_id)
        b = project.muse_binding
        is_first = not b.session_id  # lượt đầu của Side Chat này
        seg = _segment(project, _turn_target(turn))
        prefix = f"{pid}_{('seg' + str(seg.index)) if seg else 'chat'}"
        title = b.session_title or f"CreatorFlow · {project.title}"[:80]

        def on_dispatch(rec: dict) -> None:
            def mark(p: MuseStudioProject) -> None:
                t = next(x for x in p.turns if x.id == turn_id)
                t.status, t.sent, t.baseline_seq, t.last_seq = "waiting", True, rec["baseline"], rec["baseline"]
                t.session_id = rec["session"]
                pb = p.muse_binding
                if not pb.session_id and pb.account_id == t.account_id:
                    pb.session_id, pb.session_title = rec["session"], title
                    pb.last_synced_seq = max(pb.last_synced_seq, rec["baseline"])

            store.update(pid, mark)

        want_kinds = _turn_want_kinds(turn)
        expect_video = "video" in want_kinds
        res = _muse().send_session_turn(
            turn.account_id or b.account_id, b.session_id, turn.prompt,
            media_paths=[m.path for m in turn.attachments],
            in_reply_to=turn.in_reply_to_message_id,
            chat_title=title, file_prefix=prefix,
            expect_video=expect_video,
            want_kinds=want_kinds,
            adaptive_settle=adaptive_settle_for(is_first, prompt=turn.prompt),
            known_sandbox_paths=_known_paths(project),
            on_dispatch=on_dispatch,
            on_progress=lambda m: _set_progress(pid, m),
            on_replies=lambda items: _set_live_replies(pid, items),
        )

        def finish(p: MuseStudioProject) -> None:
            t = next(x for x in p.turns if x.id == turn_id)
            t.finished_at = store.now_iso()
            if res.last_seq:
                t.last_seq = max(t.last_seq, res.last_seq)
                if p.muse_binding.session_id == t.session_id:
                    p.muse_binding.last_synced_seq = max(p.muse_binding.last_synced_seq, res.last_seq)
            _apply_replies(t, res.reply_items)
            _apply_files(p, t, res.files)
            _apply_cards(t, getattr(res, "cards", None) or [])
            if not res.sent:
                t.status, t.error = "error", res.error or "Không gửi được tới Muse."
            elif not res.ok or res.error:
                t.status, t.error = "interrupted", res.error
            elif res.failed_downloads:
                t.status = "interrupted"
                t.error = (f"{len(res.failed_downloads)} tệp Muse đã tạo nhưng tải về lỗi — bấm “Đọc lại kết quả từ chat” "
                           "để tải tiếp (0 tốn lượt).")
            else:
                t.status, t.error = "done", None
                if not res.files and not t.replies and not t.cards:
                    t.error = "Muse chưa trả gì — thử “Đọc lại kết quả từ chat” sau ít phút."

        store.update(pid, finish)
    except Exception as e:
        log.exception("Muse Studio: lượt %s của dự án %s lỗi", turn_id, pid)

        def fail(p: MuseStudioProject) -> None:
            t = next((x for x in p.turns if x.id == turn_id), None)
            if t and t.status in ("sending", "waiting"):
                t.finished_at = store.now_iso()
                if t.sent:
                    t.status, t.error = "interrupted", f"Lỗi: {e}. Prompt ĐÃ được gửi — bấm “Đọc lại kết quả từ chat”."
                else:
                    t.status, t.error = "error", f"Lỗi trước khi gửi (chưa tốn lượt): {e}"

        try:
            store.update(pid, fail)
        except Exception:
            log.exception("Muse Studio: không ghi được lỗi lượt %s", turn_id)
    finally:
        _release(pid)


# --------------------------------------------------------------------------- đọc lại từ chat (0 tốn lượt)


def sync_chat(pid: str, turn_id: Optional[str] = None) -> dict[str, Any]:
    """Đọc lại một Side Chat: của lượt `turn_id` (có thể ở tài khoản cũ), không thì chat của tài khoản đang dùng."""
    project = _get(pid)
    b = project.muse_binding
    sent_turns = [t for t in project.turns if t.sent]
    if turn_id:
        turn = next((t for t in sent_turns if t.id == turn_id), None)
        if turn is None:
            raise StudioError(404, "Không tìm thấy lượt đã gửi này.")
        account_id = turn.account_id or b.account_id
        session_id = turn.session_id or b.session_id
        label = turn.account_label or b.account_label
        after = turn.baseline_seq
    else:
        if not b.session_id:
            raise StudioError(400, "Tài khoản đang dùng chưa có Side Chat của dự án — chưa gửi lượt nào từ tài khoản này.")
        account_id, session_id, label = b.account_id, b.session_id, b.account_label
        pending = [t.baseline_seq for t in sent_turns
                   if t.status in ("interrupted", "waiting") and t.session_id == session_id]
        if pending:
            after = min(pending)
        else:
            # Khi không có lượt dở dang: quét lại từ 3 lượt gần nhất của chat này để hứng thêm ảnh/file/thẻ bị sót
            # (tệp đã tải nằm trong known_sandbox_paths nên không bị tải trùng).
            recent = [t.baseline_seq for t in sent_turns if t.session_id == session_id][-3:]
            after = min(recent) if recent else max(0, b.last_synced_seq - 30)
    if not session_id:
        raise StudioError(400, "Lượt này chưa có Side Chat — chưa gửi tới Muse.")
    _require_account_id(account_id, label)
    title = b.session_title if session_id == b.session_id else ""
    _claim(pid, "sync")
    _spawn(lambda: _run_sync(pid, after, account_id, session_id, title), f"muse-studio-sync-{pid}")
    return {"project": _view(store.get(pid))}


def _owner_turn(turns: list[StudioTurn], seq: int, session_id: Optional[str]) -> Optional[StudioTurn]:
    """Lượt gần nhất của CÙNG Side Chat gửi TRƯỚC sự kiện (baseline < seq) — chỗ gắn video / tin trả lời đến muộn.
    seq chỉ so được trong một chat: lượt của chat khác (tài khoản khác) không bao giờ là chủ."""
    owner = None
    for t in sorted((t for t in turns if t.sent and t.session_id == session_id), key=lambda x: x.baseline_seq):
        if t.baseline_seq < seq:
            owner = t
    return owner


def _run_sync(pid: str, after: int, account_id: str, session_id: str, title: str = "") -> None:
    try:
        project = store.get(pid)
        _set_progress(pid, "Đang đọc lại chat Muse (không gửi gì)…")
        res = _muse().sync_session_turn(
            account_id, session_id, after,
            file_prefix=f"{pid}_sync", known_sandbox_paths=_known_paths(project), chat_title=title,
        )
        if not res.ok:
            raise RuntimeError(res.error or "Không đọc lại được chat Muse.")

        def apply(p: MuseStudioProject) -> None:
            touched: set[str] = set()
            for item in res.reply_items:
                owner = _owner_turn(p.turns, int(item.get("seq") or 0), session_id)
                if owner:
                    _apply_replies(owner, [item])
                    touched.add(owner.id)
            by_turn: dict[str, list[dict]] = {}
            for f in res.files:
                owner = _owner_turn(p.turns, int(f.get("seq") or 0), session_id)
                if owner:
                    by_turn.setdefault(owner.id, []).append(f)
            for t in p.turns:
                if t.id in by_turn:
                    _apply_files(p, t, by_turn[t.id])
                    touched.add(t.id)
            for card in (getattr(res, "cards", None) or []):
                owner = _owner_turn(p.turns, int(card.get("seq") or 0), session_id)
                if owner:
                    _apply_cards(owner, [card])
                    touched.add(owner.id)
            for t in p.turns:
                if t.session_id != session_id:
                    continue
                if t.sent and t.status in ("interrupted", "waiting") and t.baseline_seq >= after:
                    has_any = t.outputs or t.replies or t.cards
                    if has_any and not res.failed_downloads:
                        t.status, t.error = "done", None
                        t.finished_at = t.finished_at or store.now_iso()
                    elif not has_any:
                        t.error = "Đã đọc lại chat: Muse chưa trả gì cho lượt này. Thử lại sau ít phút."
                if t.id in touched:
                    t.last_seq = max(t.last_seq, res.last_seq)
            if res.failed_downloads:
                last = _owner_turn(p.turns, res.last_seq + 1, session_id)
                if last:
                    last.status = "interrupted"
                    last.error = f"{len(res.failed_downloads)} tệp vẫn chưa tải được — thử “Đọc lại” lần nữa."
            if p.muse_binding.session_id == session_id:
                p.muse_binding.last_synced_seq = max(p.muse_binding.last_synced_seq, res.last_seq)
            for x in p.muse_sessions:
                if x.session_id == session_id:
                    x.last_synced_seq = max(x.last_synced_seq, res.last_seq)

        store.update(pid, apply)
    except Exception as e:
        log.warning("Muse Studio: đọc lại chat dự án %s lỗi: %s", pid, e)

        def note(p: MuseStudioProject) -> None:
            last = next((t for t in reversed(p.turns) if t.sent and t.session_id == session_id), None)
            if last and last.status != "done":
                last.error = f"Đọc lại từ chat lỗi: {e}"

        try:
            store.update(pid, note)
        except Exception:
            pass
    finally:
        _release(pid)


# --------------------------------------------------------------------------- đổi phân loại thủ công


def reassign_output(pid: str, out_id: str, req: OutputPatch) -> dict[str, Any]:
    _get(pid)

    def mutate(p: MuseStudioProject) -> None:
        out = next((o for t in p.turns for o in t.outputs if o.id == out_id), None)
        if out is None:
            raise StudioError(404, "Không tìm thấy video này trong dự án.")
        if out.media_kind != "video":
            raise StudioError(400, "Chỉ video mới gắn được vào Đoạn hoặc Bản gộp.")
        if req.role == "segment" and _segment(p, req.segment_id) is None:
            raise StudioError(400, "Chọn đoạn để gắn video.")
        _unplace(p, out_id)
        out.role = req.role
        out.assigned_segment_id = req.segment_id if req.role == "segment" else None
        _place(p, out, set_active=req.set_active)

    return _view(store.update(pid, mutate))


def use_output_as_ref(pid: str, out_id: str) -> dict[str, Any]:
    """Đưa ảnh / video Muse vừa tạo trong chat vào kho ảnh tham chiếu của dự án (dùng cho GPT Planner & lượt sau)."""
    import shutil

    project = _get(pid)
    out = next((o for t in project.turns for o in t.outputs if o.id == out_id), None)
    if out is None:
        raise StudioError(404, "Không tìm thấy tệp đầu ra này trong dự án.")
    if out.media_kind not in ("image", "video"):
        raise StudioError(400, "Chỉ ảnh hoặc video mới thêm làm tệp tham chiếu dự án được.")
    src = Path(out.local_path or "")
    if not src.is_file():
        raise StudioError(404, "File trên máy không còn tồn tại.")
    size = src.stat().st_size
    display_name = (out.label.strip() + src.suffix) if out.label.strip() and not out.label.lower().endswith(src.suffix.lower()) else (out.filename or src.name)
    rid = store.new_id("ref")
    clean = _SAFE_NAME.sub("_", src.name)[:80] or f"ref{src.suffix}"
    dest = store.refs_dir() / f"{rid}_{clean}"
    shutil.copy2(src, dest)
    ref = ReferenceMedia(
        id=rid,
        name=display_name[:120],
        path=str(dest.resolve()),
        type=out.media_kind,
        preview_url=f"/api/muse-studio/refs/{quote(dest.name)}",
        size=size,
    )

    def mutate(p: MuseStudioProject) -> None:
        if any(m.name == ref.name and m.size == ref.size for m in p.reference_media):
            try:
                dest.unlink(missing_ok=True)
            except OSError:
                pass
            return
        p.reference_media.append(ref)

    return _view(store.update(pid, mutate))


def set_active_version(pid: str, seg_id: str, version_id: str) -> dict[str, Any]:
    def mutate(p: MuseStudioProject) -> None:
        seg = _segment(p, seg_id)
        if seg is None or not any(v.id == version_id for v in seg.versions):
            raise StudioError(404, "Không tìm thấy phiên bản này.")
        seg.active_version_id = version_id

    _get(pid)
    return _view(store.update(pid, mutate))


# --------------------------------------------------------------------------- ảnh / video / âm thanh / tệp đính kèm


_SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")
_ALLOWED_DOC_EXTS = (".pdf", ".txt", ".md", ".json", ".csv", ".srt", ".docx", ".xlsx", ".zip")
_ALLOWED_AUDIO_EXTS = (".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus")


def save_reference(filename: str, content_type: str, data_stream) -> ReferenceMedia:
    import shutil

    ext = Path(filename or "").suffix.lower()
    ct = (content_type or "").lower()
    is_img = ct.startswith("image/") or ext in (".jpg", ".jpeg", ".png", ".webp", ".gif")
    is_vid = ct.startswith("video/") or ext in (".mp4", ".webm", ".mov")
    is_aud = ct.startswith("audio/") or ext in _ALLOWED_AUDIO_EXTS
    is_doc = ext in _ALLOWED_DOC_EXTS or ct in ("application/pdf", "text/plain", "text/markdown", "application/json", "text/csv")
    if not (is_img or is_vid or is_aud or is_doc):
        raise StudioError(400, "Chỉ nhận ảnh, video, âm thanh (mp3, wav, m4a, ogg) hoặc tài liệu (pdf, txt, md, srt, json, csv, docx, xlsx, zip).")
    media_type = "video" if is_vid else "image" if is_img else "audio" if is_aud else "file"
    rid = store.new_id("ref")
    clean = _SAFE_NAME.sub("_", Path(filename or f"ref{ext}").name)[:80] or f"ref{ext}"
    dest = store.refs_dir() / f"{rid}_{clean}"
    with open(dest, "wb") as fh:
        shutil.copyfileobj(data_stream, fh)
    return ReferenceMedia(
        id=rid, name=Path(filename or clean).name, path=str(dest.resolve()), type=media_type,
        preview_url=f"/api/muse-studio/refs/{quote(dest.name)}", size=dest.stat().st_size,
    )
