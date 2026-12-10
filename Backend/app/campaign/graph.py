"""Đồ thị bước Chiến dịch AI v4 — 3 chặng gọn, đa ngành, Flow Omni 1.2 mặc định 15s + nối frame cuối tuần tự khi > 15s.

STEPS được sắp theo thứ tự tô-pô:
  1. Sản phẩm & Chiến lược: product_assets (1-5 ảnh SP), cast (tùy chọn), strategy (USP, không mặt/có mẫu, thời lượng, góc ads)
  2. Kịch bản & Video Flow: script (LLM đa ngành theo mốc giây), clip (Flow Omni 1.2 tuần tự + tự trích frame cuối để nối đoạn)
  3. Ghép & Xuất: voice (tùy chọn khi dùng TTS), assemble (FFmpeg ghép + giữ âm thanh gốc/TTS/BGM/phụ đề/Hook Multiplier)
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

TIERS = ("draft", "final")

# Flow chạy tuần tự 1 luồng để hàng đợi đa sản phẩm (Factory) không tranh tab/reCAPTCHA; LLM & FFmpeg chạy song song.
LANE_LIMITS = {"llm": 3, "flow": 1, "local": 2}

BLOCKS = {
    1: "Sản phẩm & Chiến lược",
    2: "Kịch bản & Video Flow",
    3: "Hậu kỳ & Xuất",
}

# Đơn giá credit Flow Omni 1.2 Ingredients (r2v, 3-15s):
# Đã đo thực tế trên máy: 720p (6s=18, 8s=24, 10s=30, 13s=48), 360p (15s=20).
# Công thức chuẩn Google Flow: 1 cr/s (360p) hoặc 3 cr/s (720p) tới 10s; gấp đôi từ giây 11.
FLOW_CREDIT_R2V = {
    ("720p", 6): 18,
    ("720p", 8): 24,
    ("720p", 10): 30,
    ("720p", 13): 48,
    ("720p", 15): 60,
    ("360p", 6): 6,
    ("360p", 10): 10,
    ("360p", 15): 20,
}
R2V_DURATIONS = tuple(range(3, 16))
TIER_RESOLUTION = {"draft": "360p", "final": "720p"}
R2V_BASE_RATE = {"360p": 1, "720p": 3}


def clip_duration(params: dict) -> int | None:
    try:
        n = int(params.get("duration") or 0)
    except (TypeError, ValueError):
        return None
    return n if n in R2V_DURATIONS else None


def clip_cost(params: dict, tier: str) -> int | None:
    """Giá đã đo thực tế của 1 đoạn Ingredients; chưa đo thì trả None để hiển thị dự kiến."""
    n = clip_duration(params)
    return None if n is None else FLOW_CREDIT_R2V.get((TIER_RESOLUTION.get(tier, "360p"), n))


def clip_cost_estimate(params: dict, tier: str) -> int | None:
    """Giá dự kiến theo công thức Flow Omni 1.2 (3–15s)."""
    n = clip_duration(params)
    if n is None:
        return None
    rate = R2V_BASE_RATE[TIER_RESOLUTION.get(tier, "360p")]
    return rate * min(n, 10) + 2 * rate * max(n - 10, 0)


@dataclass(frozen=True)
class StepDef:
    key: str
    block: int
    title: str
    kind: str                       # input_files | input_params | compute
    deps: tuple[str, ...] = ()
    lane: str = "local"             # llm | flow | local
    paid: bool = False              # tốn credit thật -> không bao giờ tự gửi lại
    map_from: str | None = None
    gate: bool = False
    advisory: bool = False
    uses_tier: bool = False
    param_keys: tuple[str, ...] = ()
    logic: int = 1
    output: str = "json"
    default_template: str | None = None
    cost: Callable[[dict, str], int | None] | None = None
    cost_estimate: Callable[[dict, str], int | None] | None = None
    images_fixed: int = 0
    item_fields: tuple[str, ...] | None = None
    isolated: bool = False
    dep_element: tuple[tuple[str, str], ...] = ()
    optional_deps: tuple[str, ...] = ()
    # Bước map có phần tử sau phụ thuộc phần tử trước (seg:2 cần frame cuối của seg:1) -> chạy tuần tự từng đoạn.
    sequential: bool = False

    @property
    def dep_elements(self) -> dict[str, str]:
        return dict(self.dep_element)


SEGMENT_CLIP_FIELDS = ("duration", "visual_prompt", "ref_roles", "voiceover", "camera_style")

STEPS: tuple[StepDef, ...] = (
    # 1. Sản phẩm & Chiến lược
    StepDef("product_assets", 1, "Ảnh sản phẩm", "input_files", output="bundle"),
    StepDef("cast", 1, "Ảnh nhân vật (tùy chọn)", "input_files", output="bundle"),
    StepDef("strategy", 1, "Thông tin & Chiến lược", "input_params"),
    # 2. Kịch bản & Video Flow
    StepDef(
        "script", 2, "Kịch bản theo đoạn", "compute",
        deps=("product_assets", "strategy", "cast"),
        optional_deps=("cast",),
        lane="llm",
        param_keys=("prompt",),
        default_template="system:script_v4",
        logic=2,
    ),
    StepDef(
        "clip", 2, "Video từng đoạn (Flow Omni 1.2)", "compute",
        deps=("script", "product_assets", "strategy", "cast"),
        optional_deps=("cast",),
        lane="flow",
        paid=True,
        map_from="script",
        gate=False,
        uses_tier=True,
        sequential=True,
        param_keys=("prompt", "duration", "aspect", "audio_mode", "ref_roles"),
        output="video",
        default_template="system:clip_v4",
        cost=clip_cost,
        cost_estimate=clip_cost_estimate,
        item_fields=SEGMENT_CLIP_FIELDS,
        logic=2,
    ),
    # 3. Hậu kỳ & Xuất
    StepDef(
        "voice", 3, "Giọng đọc TTS", "compute",
        deps=("script",),
        lane="local",
        param_keys=("voice_id",),
        output="bundle",
        isolated=True,
    ),
    StepDef(
        "assemble", 3, "Ghép & Hậu kỳ video", "compute",
        deps=("clip", "voice", "script"),
        optional_deps=("voice",),
        lane="local",
        param_keys=(
            "bgm", "bgm_volume", "caption_style", "caption_color", "transition",
            "edit_style", "cut_seconds", "opening_text", "end_card", "ai_label",
            "audio_mode", "ending_mode", "cta_text", "hook_variants", "chain_trim_head",
        ),
        output="video",
        isolated=True,
        logic=2,
    ),
)

STEP_BY_KEY: dict[str, StepDef] = {s.key: s for s in STEPS}


def _validate() -> None:
    seen: set[str] = set()
    for s in STEPS:
        assert s.key not in seen, f"trùng khóa bước {s.key}"
        for d in s.deps:
            assert d in seen, f"{s.key} phụ thuộc {d} nhưng {d} chưa đứng trước (sai thứ tự tô-pô)"
        if s.map_from:
            assert s.map_from in s.deps, f"{s.key}: map_from {s.map_from} phải nằm trong deps"
        for dep, _field in s.dep_element:
            assert dep in s.deps, f"{s.key}: dep_element {dep} phải nằm trong deps"
            assert s.map_from, f"{s.key}: dep_element chỉ dành cho bước map"
        assert s.lane in LANE_LIMITS, f"{s.key}: làn {s.lane} không hợp lệ"
        seen.add(s.key)
    for s in STEPS:
        if s.map_from:
            assert not STEP_BY_KEY[s.map_from].map_from, f"{s.key}: map_from phải là bước không map"


_validate()


def get_step(key: str) -> StepDef:
    try:
        return STEP_BY_KEY[key]
    except KeyError:
        raise KeyError(f"Bước không tồn tại: {key}") from None


def ancestors(key: str) -> set[str]:
    out: set[str] = set()
    stack = list(get_step(key).deps)
    while stack:
        k = stack.pop()
        if k not in out:
            out.add(k)
            stack.extend(get_step(k).deps)
    return out


def needed_for(target: str | None) -> set[str]:
    if not target:
        return {s.key for s in STEPS}
    return {target} if get_step(target).isolated else ancestors(target) | {target}


def descendants(key: str) -> set[str]:
    return {s.key for s in STEPS if key in ancestors(s.key)}
