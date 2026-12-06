"""Đo thời lượng MP4 và phân loại video Muse trả về (clip đoạn hay bản Muse tự gộp).

`read_mp4_duration` đọc thẳng atom moov/mvhd nên không cần ffprobe (bản .exe chỉ đóng gói ffmpeg);
chỉ khi file lạ không đọc được mvhd mới chạy `ffmpeg -i` và đọc dòng "Duration:".
"""
from __future__ import annotations

import re
import struct
import subprocess
from pathlib import Path
from typing import Literal, Optional, Sequence

# Container chứa atom con (đi xuống để tìm mvhd).
_CONTAINERS = {b"moov"}
_DURATION_RE = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
# Gợi ý "bản gộp" trong tên file sandbox / nhãn sự kiện. Có ranh giới chữ để "rap"/"gop" không khớp "graph"/"trap".
_MERGED_HINT_RE = re.compile(r"(?<![a-z])(final|merged?|full|combined|complete|stitch(?:ed)?|master|rap|gop)(?![a-z])", re.I)

Role = Literal["segment", "merged", "unassigned"]


def _iter_boxes(fh, start: int, end: int):
    """(type, payload_start, payload_end) của từng box trong [start, end)."""
    pos = start
    while pos + 8 <= end:
        fh.seek(pos)
        head = fh.read(8)
        if len(head) < 8:
            return
        size, kind = struct.unpack(">I4s", head)
        header = 8
        if size == 1:  # largesize 64-bit
            ext = fh.read(8)
            if len(ext) < 8:
                return
            size = struct.unpack(">Q", ext)[0]
            header = 16
        elif size == 0:  # tới hết file / container
            size = end - pos
        if size < header:
            return
        yield kind, pos + header, min(pos + size, end)
        pos += size


def _mvhd_duration(fh, start: int, end: int) -> Optional[float]:
    fh.seek(start)
    version = fh.read(1)
    if not version:
        return None
    fh.read(3)  # flags
    if version[0] == 1:
        data = fh.read(28)  # creation(8) modification(8) timescale(4) duration(8)
        if len(data) < 28:
            return None
        timescale, duration = struct.unpack(">IQ", data[16:28])
    else:
        data = fh.read(16)  # creation(4) modification(4) timescale(4) duration(4)
        if len(data) < 16:
            return None
        timescale, duration = struct.unpack(">II", data[8:16])
    if not timescale or duration in (0, 0xFFFFFFFF, 0xFFFFFFFFFFFFFFFF):
        return None
    return round(duration / timescale, 3)


def _read_mvhd(path: Path) -> Optional[float]:
    size = path.stat().st_size
    with open(path, "rb") as fh:
        stack = [(0, size)]
        while stack:
            start, end = stack.pop()
            for kind, p_start, p_end in _iter_boxes(fh, start, end):
                if kind == b"mvhd":
                    return _mvhd_duration(fh, p_start, p_end)
                if kind in _CONTAINERS:
                    stack.append((p_start, p_end))
    return None


def _ffmpeg_duration(path: Path) -> Optional[float]:
    try:
        proc = subprocess.run(
            ["ffmpeg", "-hide_banner", "-i", str(path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    m = _DURATION_RE.search(proc.stderr or "")
    if not m:
        return None
    h, mnt, s = m.groups()
    return round(int(h) * 3600 + int(mnt) * 60 + float(s), 3)


def read_mp4_duration(path: Path | str) -> Optional[float]:
    """Thời lượng (giây) của file MP4/MOV; None nếu không đọc được."""
    p = Path(path)
    if not p.is_file():
        return None
    try:
        value = _read_mvhd(p)
    except (OSError, struct.error):
        value = None
    return value if value is not None else _ffmpeg_duration(p)


def has_merged_hint(*texts: Optional[str]) -> bool:
    """Tên file / nhãn có gợi ý đây là bản gộp (final, merged, full, …)."""
    for t in texts:
        if not t:
            continue
        name = str(t).split("?")[0].rsplit("/", 1)[-1]  # chỉ xét tên file, không xét thư mục sandbox
        if _MERGED_HINT_RE.search(re.sub(r"[_\-.]", " ", name)):
            return True
    return False


def classify_muse_outputs(
    outputs: Sequence[dict],
    *,
    expected_sec: Optional[float],
    reference_sec: float = 10,
    has_previous_segments: bool = True,
) -> list[Role]:
    """Vai trò của từng video trong một lượt, theo thứ tự Muse trả.

    `outputs[i]` có `duration_sec` (có thể None), `path` (sandbox) và `label` (tùy chọn).
    - `expected_sec` có giá trị (lượt gửi một Đoạn, hoặc lượt sửa đang trích một Đoạn): `merged` khi
      dài ≥ 1,55× expected, hoặc là video cuối của lượt có ≥ 2 video và dài ≥ 1,4× video đầu, hoặc tên gợi ý
      bản gộp và dài > 1,25× expected; còn lại là `segment`.
    - `expected_sec=None` (chat tự do): `merged` khi dài ≥ 1,55× `reference_sec` hoặc tên gợi ý bản gộp;
      còn lại `unassigned` để người dùng tự gắn vào Đoạn nào.
    Chưa có đoạn nào trước đó thì Muse không có gì để gộp: bỏ qua quy tắc so sánh tương đối.
    """
    roles: list[Role] = []
    first = outputs[0].get("duration_sec") if outputs else None
    for i, out in enumerate(outputs):
        dur = out.get("duration_sec")
        hint = has_merged_hint(out.get("path"), out.get("label"))
        if expected_sec is None:
            long_enough = dur is not None and dur >= reference_sec * 1.55
            roles.append("merged" if long_enough or hint else "unassigned")
            continue
        merged = False
        if dur is not None:
            if dur >= expected_sec * 1.55:
                merged = True
            elif (has_previous_segments and len(outputs) >= 2 and i == len(outputs) - 1
                  and first and dur >= first * 1.4):
                merged = True
            elif hint and dur > expected_sec * 1.25:
                merged = True
        roles.append("merged" if merged else "segment")
    return roles
