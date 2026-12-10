"""Hàm dùng chung của các executor Chiến dịch AI v4: đọc đầu vào, chọn ảnh sản phẩm, trích frame cuối FFmpeg."""
from __future__ import annotations

import json
import re
import subprocess
import uuid
from pathlib import Path
from typing import Any

ASPECT_LABEL = {"9:16": "vertical 9:16", "16:9": "horizontal 16:9"}

# Luật lời thoại tiếng Việt (đo thực tế trên VieNeu): ~3.7 âm tiết/giây.
SYLLABLES_PER_SECOND = 3.7
SYLLABLE_TOLERANCE = 0.15


def max_syllables(seconds: float) -> int:
    return max(1, round(float(seconds) * SYLLABLES_PER_SECOND * (1 + SYLLABLE_TOLERANCE)))


def syllables(text: str) -> int:
    return len(re.findall(r"[\w'’-]+", text or "", re.UNICODE))


def s(v: Any) -> str:
    return "" if v is None else str(v).strip()


def load_input(inputs: dict[str, list[dict[str, Any]]], dep: str) -> dict[str, Any]:
    """Đọc nội dung đầu vào `dep`: tham số, phần tử map hoặc artifact JSON."""
    refs = inputs.get(dep) or []
    if not refs:
        return {}
    ref = refs[0]
    if "params" in ref:
        return dict(ref["params"])
    if "item" in ref:
        return dict(ref["item"])
    try:
        data = json.loads(Path(ref["path"]).read_text(encoding="utf-8"))
    except (OSError, ValueError, KeyError):
        return {}
    return data if isinstance(data, dict) else {}


def product_photos(inputs: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Danh sách ảnh sản phẩm thật (từ `product_assets`)."""
    return [p for p in (inputs.get("product_assets") or []) if p.get("path")]


def select_product_photos(
    inputs: dict[str, list[dict[str, Any]]],
    preferred_roles: list[str] | None = None,
    limit: int = 3,
) -> list[dict[str, Any]]:
    """Chọn tối đa `limit` ảnh sản phẩm theo vai ưu tiên (không trùng lặp), luôn đảm bảo đủ góc sản phẩm."""
    photos = product_photos(inputs)
    if not photos or limit <= 0:
        return []
    picked: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def _add(photo: dict[str, Any]) -> None:
        key = str(photo.get("artifact_id") or photo.get("path"))
        if key not in seen_ids and len(picked) < limit:
            seen_ids.add(key)
            picked.append(photo)

    for role in (preferred_roles or []):
        want = s(role).lower()
        for p in photos:
            if s(p.get("role")).lower() == want:
                _add(p)
                break
    # Bổ sung thêm các góc khác nếu còn chỗ
    for role in ("main", "detail", "angle", "context"):
        for p in photos:
            if s(p.get("role")).lower() == role:
                _add(p)
    for p in photos:
        _add(p)
    return picked


def identity_photo(inputs: dict[str, list[dict[str, Any]]]) -> dict[str, Any] | None:
    """Ảnh nhân vật tùy chọn từ bước `cast` (chỉ dùng khi bật chế độ có nhân vật)."""
    cast = [c for c in (inputs.get("cast") or []) if c.get("path")]
    if not cast:
        return None
    return next((c for c in cast if c.get("role") == "identity"), cast[0])


def changes_with_note(params: dict[str, Any], note: str) -> str:
    pref = params.get("prompt") or {}
    changes = s(pref.get("changes"))
    if s(note):
        changes = (changes + "; " if changes else "") + "reviewer feedback: " + s(note)
    return changes


def template_pref(params: dict[str, Any], default: str) -> tuple[str, int | None]:
    pref = params.get("prompt") or {}
    return str(pref.get("template_id") or default), pref.get("version")


def extract_last_frame_file(video_path: Path, dest_path: Path) -> Path:
    """Trích frame cuối thực tế của video bằng FFmpeg (`-sseof -1 -vsync 0 -update 1`)."""
    if not video_path.is_file():
        raise FileNotFoundError(f"Không tìm thấy video để trích frame cuối: {video_path}")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest_path.with_name(f".{dest_path.stem}.{uuid.uuid4().hex[:8]}.tmp.jpg")
    try:
        last_err = ""
        for seek_args in (["-sseof", "-1"], []):
            cmd = [
                "ffmpeg", "-y", *seek_args, "-i", str(video_path),
                "-map", "0:v:0", "-an", "-vsync", "0", "-q:v", "2",
                "-update", "1", str(tmp),
            ]
            proc = subprocess.run(
                cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=45
            )
            if proc.returncode == 0 and tmp.is_file() and tmp.stat().st_size > 0:
                tmp.replace(dest_path)
                return dest_path
            last_err = (proc.stderr or proc.stdout or "").strip()[:300]
        raise RuntimeError(f"Không trích được frame cuối từ {video_path.name}: {last_err}")
    finally:
        tmp.unlink(missing_ok=True)


def extract_last_frame_bytes(video_path: Path, work_dir: Path) -> bytes:
    """Trích frame cuối thành bytes JPEG (dọn file tạm sau khi đọc)."""
    tmp = work_dir / f"last_frame_{uuid.uuid4().hex[:10]}.jpg"
    try:
        extract_last_frame_file(video_path, tmp)
        return tmp.read_bytes()
    finally:
        tmp.unlink(missing_ok=True)
