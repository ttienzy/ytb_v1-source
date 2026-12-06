"""GPT Planner của Muse Studio: lên Hồ sơ khóa (Bible) + kịch bản từng Đoạn qua kho tài khoản ChatGPT web.

Dùng `GptImageClient.chat_text` (Cài đặt → Tài khoản ChatGPT, 0 tốn phí API). Mỗi lệnh là MỘT lượt hỏi; lỗi thì báo
người dùng, không tự hỏi lại.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional, Sequence

from app.core.config import PROMPTS_DIR
from app.muse_studio.schemas import clamp_seconds

PROMPT_PATH = PROMPTS_DIR / "muse_studio" / "planner_prompt.txt"
GPT_TIMEOUT_SECONDS = 300
GPT_WAIT_SECONDS = 1.5

_FENCE_RE = re.compile(r"^\s*```[a-zA-Z]*\s*\n|\n\s*```\s*$")
_BIBLE_RE = re.compile(r"===\s*BIBLE\s*===\s*(.*?)\s*(?:===\s*END\s+BIBLE\s*===|(?====\s*SEGMENT)|\Z)", re.S | re.I)
_SEG_HEADER_RE = re.compile(
    r"^[ \t]*===\s*SEGMENT\s+(\d+)\s*(?:\|\s*(\d+)\s*(?:s|giây)?\s*)?(?:\|\s*(.*?))?\s*===[ \t]*$", re.M | re.I
)
_SEG_END_RE = re.compile(r"^[ \t]*===\s*END\s+SEGMENT(?:\s+\d+)?\s*===[ \t]*$", re.M | re.I)
# Dự phòng khi GPT bỏ thẻ ===: "Đoạn 1: Tiêu đề", "## Đoạn 2 — Tiêu đề", "**Segment 3**"
_LOOSE_HEADER_RE = re.compile(
    r"^[ \t]*(?:#{1,4}[ \t]*)?\**[ \t]*(?:Đoạn|Doan|Segment|Cảnh)[ \t]+(\d+)[ \t]*\**[ \t]*(?:[:.\-—–|][ \t]*(.*?))?[ \t]*\**[ \t]*$",
    re.M | re.I,
)
_LOOSE_BIBLE_RE = re.compile(r"^[ \t]*(?:#{1,4}[ \t]*)?\**[ \t]*(?:Hồ sơ khóa|Bible)\b.*$", re.M | re.I)
_DURATION_RE = re.compile(r"Thời lượng\s*:\s*(\d+)\s*giây", re.I)


@dataclass
class ParsedSegment:
    title: str
    duration_sec: int
    prompt: str


@dataclass
class ParsedPlan:
    bible: str = ""
    segments: list[ParsedSegment] = field(default_factory=list)
    warning: Optional[str] = None


def _clean(raw: str) -> str:
    text = (raw or "").replace("\r\n", "\n").strip()
    return _FENCE_RE.sub("", text).strip()


def _duration(header_value: Optional[str], body: str, default: int) -> int:
    if header_value:
        return clamp_seconds(header_value)
    m = _DURATION_RE.search(body)
    return clamp_seconds(m.group(1)) if m else clamp_seconds(default)


def _strict_segments(text: str, default_seconds: int) -> list[ParsedSegment]:
    headers = list(_SEG_HEADER_RE.finditer(text))
    out: list[ParsedSegment] = []
    for i, h in enumerate(headers):
        start = h.end()
        stop = headers[i + 1].start() if i + 1 < len(headers) else len(text)
        chunk = text[start:stop]
        end = _SEG_END_RE.search(chunk)
        body = (chunk[: end.start()] if end else chunk).strip()
        title = (h.group(3) or "").strip() or f"Đoạn {h.group(1)}"
        out.append(ParsedSegment(title=title, duration_sec=_duration(h.group(2), body, default_seconds), prompt=body))
    return out


def _loose_segments(text: str, default_seconds: int) -> tuple[str, list[ParsedSegment]]:
    headers = list(_LOOSE_HEADER_RE.finditer(text))
    if not headers:
        return "", []
    head = text[: headers[0].start()].strip()
    bible = _LOOSE_BIBLE_RE.sub("", head).strip() if head else ""
    out: list[ParsedSegment] = []
    for i, h in enumerate(headers):
        stop = headers[i + 1].start() if i + 1 < len(headers) else len(text)
        body = text[h.end():stop].strip()
        title = (h.group(2) or "").strip(" *") or f"Đoạn {h.group(1)}"
        out.append(ParsedSegment(title=title, duration_sec=_duration(None, body, default_seconds), prompt=body))
    return bible, out


def parse_planner_output(raw_text: str, default_seconds: int = 10) -> ParsedPlan:
    """Tách Bible + danh sách Đoạn. Không tách được thì giữ toàn văn trong 1 đoạn kèm `warning` (không mất bài GPT)."""
    text = _clean(raw_text)
    plan = ParsedPlan()
    if not text:
        plan.warning = "ChatGPT không trả nội dung nào."
        return plan
    m = _BIBLE_RE.search(text)
    if m:
        plan.bible = m.group(1).strip()
    plan.segments = _strict_segments(text, default_seconds)
    if not plan.segments:
        bible, plan.segments = _loose_segments(text, default_seconds)
        if plan.segments:
            plan.bible = plan.bible or bible
            plan.warning = "ChatGPT không theo đúng định dạng === SEGMENT ===; đã tách theo tiêu đề “Đoạn …”, hãy kiểm tra lại."
    if not plan.segments:
        plan.segments = [ParsedSegment(title="Kịch bản (chưa tách được)", duration_sec=clamp_seconds(default_seconds), prompt=text)]
        plan.warning = "Không tách được các đoạn từ câu trả lời của ChatGPT — toàn văn được giữ trong một đoạn để bạn tự chia."
    return plan


# --------------------------------------------------------------------------- gọi ChatGPT


def system_prompt() -> str:
    return PROMPT_PATH.read_text(encoding="utf-8")


def _client():
    from app.ai.image_gen.service import get_image_client

    return get_image_client()


def pool_status() -> dict[str, Any]:
    try:
        return _client().text_pool_status()
    except Exception:
        return {"total": 0, "free": 0, "busy": 0, "cooldown": 0}


def _ask(prompt: str, ref_paths: Sequence[str], client=None) -> tuple[str, str]:
    refs = [str(p) for p in ref_paths if p and Path(p).is_file()]
    return (client or _client()).chat_text(
        prompt,
        system=system_prompt(),
        ref_paths=refs or None,
        timeout=GPT_TIMEOUT_SECONDS,
        failover=True,
        wait_timeout=GPT_WAIT_SECONDS,
        respect_cooldown=True,
    )


def _segment_block(index: int, seg: Any) -> str:
    return f"=== SEGMENT {index} | {seg.duration_sec}s | {seg.title} ===\n{seg.prompt.strip()}\n=== END SEGMENT {index} ==="


def build_plan_prompt(idea: str, style_note: str, target_segments: int, segment_seconds: int, has_refs: bool) -> str:
    lines = [
        "[NHIỆM VỤ] Viết Bible và kịch bản phân đoạn theo đúng ĐỊNH DẠNG BẮT BUỘC.",
        f"Ý tưởng: {idea.strip()}",
        f"Ghi chú phong cách: {style_note.strip() or '(không có — tự chọn phù hợp, thoại tiếng Việt)'}",
        f"Số đoạn: đúng {target_segments} đoạn, mỗi đoạn {segment_seconds} giây.",
    ]
    if has_refs:
        lines.append("Ảnh đính kèm là tham chiếu nhân vật/bối cảnh: mô tả trong Bible phải khớp ảnh.")
    return "\n".join(lines)


def build_rewrite_prompt(bible: str, segment: Any, index: int, prev_segment: Any, instruction: str) -> str:
    parts = ["[NHIỆM VỤ] Viết lại DUY NHẤT đoạn dưới đây theo yêu cầu sửa. Chỉ trả về một khối === SEGMENT … === "
             "(giữ nguyên số đoạn), không viết Bible, không viết đoạn khác.",
             f"=== BIBLE ===\n{bible.strip()}\n=== END BIBLE ==="]
    if prev_segment is not None:
        parts.append("Đoạn liền trước (để nối mạch):\n" + _segment_block(index - 1, prev_segment))
    parts.append("Đoạn cần sửa:\n" + _segment_block(index, segment))
    parts.append(f"Yêu cầu sửa: {instruction.strip()}")
    return "\n\n".join(parts)


def build_extend_prompt(bible: str, recent: Sequence[tuple[int, Any]], muse_notes: Sequence[str], count: int,
                        segment_seconds: int, instruction: str) -> str:
    next_index = (recent[-1][0] + 1) if recent else 1
    parts = [f"[NHIỆM VỤ] Viết tiếp {count} đoạn mới, đánh số từ {next_index}, mỗi đoạn {segment_seconds} giây. "
             "Chỉ trả về các khối === SEGMENT … ===, không viết lại Bible hay các đoạn cũ. "
             "Mỗi đoạn mới mở đầu bằng câu khóa liên tục.",
             f"=== BIBLE ===\n{bible.strip()}\n=== END BIBLE ==="]
    if recent:
        parts.append("Các đoạn gần nhất:\n" + "\n\n".join(_segment_block(i, s) for i, s in recent))
    notes = [n.strip() for n in muse_notes if n and n.strip()]
    if notes:
        parts.append("Nhận xét gần đây của Muse (lưu ý khi viết tiếp):\n" + "\n".join(f"- {n[:600]}" for n in notes[-3:]))
    if instruction.strip():
        parts.append(f"Ghi chú của người dùng: {instruction.strip()}")
    return "\n\n".join(parts)


def plan_project(idea: str, style_note: str, target_segments: int, segment_seconds: int, ref_paths: Sequence[str],
                 client=None) -> tuple[ParsedPlan, str]:
    if not (idea or "").strip():
        raise ValueError("Nhập ý tưởng trước khi nhờ GPT lên kịch bản.")
    prompt = build_plan_prompt(idea, style_note, target_segments, segment_seconds, bool(ref_paths))
    text, account = _ask(prompt, ref_paths, client)
    return parse_planner_output(text, segment_seconds), account


def rewrite_segment(bible: str, segment: Any, index: int, prev_segment: Any, instruction: str,
                    ref_paths: Sequence[str] = (), client=None) -> tuple[ParsedSegment, Optional[str], str]:
    text, account = _ask(build_rewrite_prompt(bible, segment, index, prev_segment, instruction), ref_paths, client)
    plan = parse_planner_output(text, segment.duration_sec)
    return plan.segments[0], plan.warning, account


def extend_segments(bible: str, recent: Sequence[tuple[int, Any]], muse_notes: Sequence[str], count: int,
                    segment_seconds: int, instruction: str, ref_paths: Sequence[str] = (),
                    client=None) -> tuple[ParsedPlan, str]:
    prompt = build_extend_prompt(bible, recent, muse_notes, count, segment_seconds, instruction)
    text, account = _ask(prompt, ref_paths, client)
    return parse_planner_output(text, segment_seconds), account
