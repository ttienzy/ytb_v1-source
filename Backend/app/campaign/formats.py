"""Bộ khung Góc quảng cáo (Ad Angles) & cấu hình Thời lượng đa ngành cho Chiến dịch AI v4.

Không khóa cứng ngành thời trang, không khóa cứng số shot hay góc máy: chỉ làm điểm xuất phát gợi ý cho LLM,
người dùng có thể tự do thêm/bớt đoạn và đổi thời lượng (mặc định 15s liền mạch 1 đoạn trên Flow Omni 1.2).
"""
from __future__ import annotations

from typing import Any

MIN_DURATION, MAX_DURATION = 3, 15
DEFAULT_ANGLE = "product_showcase"
DEFAULT_DURATION_PRESET = "15s"
DEFAULT_SEGMENT_DURATIONS = [15]

CATEGORIES: tuple[dict[str, str], ...] = (
    {"id": "general", "label": "Tổng hợp / Đa ngành"},
    {"id": "beauty", "label": "Mỹ phẩm & Skincare"},
    {"id": "fashion", "label": "Thời trang & Phụ kiện"},
    {"id": "home_tech", "label": "Gia dụng & Công nghệ"},
    {"id": "fnb", "label": "Thực phẩm & Đồ uống"},
    {"id": "service", "label": "Dịch vụ & Phần mềm"},
)

SUBJECT_MODES = ("product_only", "with_cast")
AUDIO_MODES = ("flow_native", "voice_bgm", "music_only", "silent")
PRODUCT_REF_ROLES = ("main", "angle", "detail", "context")
HOOK_TYPES = ("direct", "pain_question", "surprise_visual", "number_signal", "story")

# Preset thời lượng: mặc định 15s (1 lượt Flow liền mạch, không vết ghép).
# Chọn > 15s tự động tách nhiều đoạn chạy tuần tự: xong đoạn trước -> trích frame cuối làm ảnh tham chiếu #1 cho đoạn sau.
DURATION_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "id": "10s",
        "label": "10 giây · 1 đoạn",
        "segments": [10],
        "desc": "Gọn, tiết kiệm credit nhất để test nhanh 1 góc bán.",
        "chained": False,
    },
    {
        "id": "15s",
        "label": "15 giây · 1 đoạn (Mặc định)",
        "segments": [15],
        "desc": "Gửi thẳng 1 lượt cho Flow — liền mạch 0–15s, không cắt ghép.",
        "chained": False,
        "recommended": True,
    },
    {
        "id": "20s",
        "label": "20 giây · 2×10s nối khung",
        "segments": [10, 10],
        "desc": "Tuần tự D1 → lấy frame cuối → D2. Ở 720p tốn 60 cr (bằng giá 15s!).",
        "chained": True,
    },
    {
        "id": "30s",
        "label": "30 giây · 2×15s nối khung",
        "segments": [15, 15],
        "desc": "Tuần tự 2 đoạn 15s: đủ đất trình bày Nỗi đau → Demo đa góc → Chốt đơn.",
        "chained": True,
    },
    {
        "id": "45s",
        "label": "45 giây · 3×15s nối khung",
        "segments": [15, 15, 15],
        "desc": "Review sâu nhiều khía cạnh sản phẩm, nối frame cuối liên tục qua 3 đoạn.",
        "chained": True,
    },
)

AD_ANGLES: tuple[dict[str, Any], ...] = (
    {
        "id": "product_showcase",
        "name_vi": "Trình bày toàn diện sản phẩm",
        "desc_vi": "Mở bằng góc ấn tượng 0–3s, xoay đều đủ các mặt, cận chất liệu/bao bì và công dụng thực tế, kết CTA.",
        "best_for_vi": "Mọi sản phẩm cần khách nhìn rõ thiết kế, chất lượng, nhãn mác và cách dùng",
        "hook_types": ["surprise_visual", "direct", "number_signal"],
        "guidance": (
            "Showcase every key facet of the real product smoothly: opening hero reveal (0-3s), "
            "packaging/texture/detail close-up, real-world usage demonstration (hands/environment), "
            "and a clean hero closing shot ready for CTA."
        ),
    },
    {
        "id": "pas",
        "name_vi": "PAS: Nỗi đau → Giải pháp → Chốt đơn",
        "desc_vi": "Đánh thẳng vào vấn đề khách hay gặp trong 3 giây đầu, đưa sản phẩm ra xử lý ngay rồi chốt ưu đãi.",
        "best_for_vi": "Quảng cáo chuyển đổi TikTok Shop / Facebook Reels cần dừng lướt mạnh",
        "hook_types": ["pain_question", "direct"],
        "guidance": (
            "Start with a relatable problem or frustration visually, immediately introduce the real product "
            "solving it cleanly, highlight the #1 benefit in close-up, and end with a decisive purchase cue."
        ),
    },
    {
        "id": "demo_result",
        "name_vi": "Demo / Test thực tế (Result-First)",
        "desc_vi": "Vào thẳng kết quả hoặc cảnh sử dụng thỏa mãn ở giây 0, rồi zoom cận chứng minh độ thật của sản phẩm.",
        "best_for_vi": "Mỹ phẩm, đồ gia dụng, đồ ăn, phụ kiện có hiệu ứng/kết cấu bắt mắt",
        "hook_types": ["surprise_visual", "number_signal"],
        "guidance": (
            "Lead immediately with the most visually satisfying texture, pouring/applying/using result in the first 3 seconds, "
            "then pull back to reveal the full product clearly, show key details, and finish with a crisp hero display."
        ),
    },
    {
        "id": "before_after",
        "name_vi": "So sánh / Trước & Sau",
        "desc_vi": "Tạo tương phản rõ rệt trước khi dùng và sau khi có sản phẩm để làm bật giá trị ngay lập tức.",
        "best_for_vi": "Sản phẩm giải quyết gọn gàng, làm đẹp, nâng cấp không gian/trải nghiệm",
        "hook_types": ["pain_question", "surprise_visual"],
        "guidance": (
            "Contrast the messy/ordinary 'before' moment briefly, transition smoothly to the clean, upgraded 'after' state "
            "with the real product featured prominently, close-up proof, and confident finish."
        ),
    },
    {
        "id": "ugc_review",
        "name_vi": "Review gần gũi (UGC)",
        "desc_vi": "Cảm giác quay tự nhiên bằng điện thoại cầm tay, mở hộp/cầm sản phẩm chia sẻ chân thật như người dùng thật.",
        "best_for_vi": "Ads chạy tự nhiên, giảm cảm giác quảng cáo cứng, dễ kéo bình luận",
        "hook_types": ["story", "direct", "pain_question"],
        "guidance": (
            "Natural handheld smartphone UGC aesthetic, authentic everyday lighting, hands holding/unboxing/showing the product "
            "naturally to camera (keep face off-frame if product-only mode), honest enthusiastic pacing."
        ),
    },
    {
        "id": "fashion_fit",
        "name_vi": "Thời trang / Khoe form & chất vải",
        "desc_vi": "Cận chất vải, logo, đường may và tổng thể form dáng (chạy tốt cả không lộ mặt hoặc có nhân vật).",
        "best_for_vi": "Quần áo, túi xách, giày dép, phụ kiện thời trang",
        "hook_types": ["direct", "surprise_visual", "number_signal"],
        "guidance": (
            "Highlight real fabric texture, logo/stitching accuracy, silhouette and drape from multiple clean angles; "
            "if product-only mode, show flatlay/hanger/hands touching fabric and neck-down styling without face."
        ),
    },
    {
        "id": "custom",
        "name_vi": "Tự do (Theo ý tưởng riêng)",
        "desc_vi": "Bám sát ghi chú sáng tạo bạn nhập trong mục ý tưởng, không gò vào khuôn cố định.",
        "best_for_vi": "Khi bạn đã có sẵn ý tưởng kịch bản riêng muốn triển khai nhanh",
        "hook_types": list(HOOK_TYPES),
        "guidance": "Follow the user's custom creative brief faithfully while keeping the real product clearly featured and visually accurate.",
    },
)

ANGLES_BY_ID: dict[str, dict[str, Any]] = {a["id"]: a for a in AD_ANGLES}
PRESETS_BY_ID: dict[str, dict[str, Any]] = {p["id"]: p for p in DURATION_PRESETS}


def get_angle(angle_id: str | None) -> dict[str, Any]:
    return ANGLES_BY_ID.get(str(angle_id or "").strip(), ANGLES_BY_ID[DEFAULT_ANGLE])


def resolve_segment_durations(strategy: dict[str, Any] | None) -> list[int]:
    """Trả danh sách thời lượng (giây, mỗi đoạn 3–15s) cho từng đoạn video. Mặc định [15]."""
    st = strategy or {}
    preset_id = str(st.get("duration_preset") or DEFAULT_DURATION_PRESET)
    raw = st.get("custom_segments") if preset_id == "custom" else None
    if not raw:
        raw = st.get("segment_durations") or (st.get("custom_segments") if preset_id not in PRESETS_BY_ID else None)
    if isinstance(raw, list) and raw:
        out: list[int] = []
        for v in raw[:6]:
            try:
                n = int(round(float(v)))
            except (TypeError, ValueError):
                continue
            out.append(max(MIN_DURATION, min(MAX_DURATION, n)))
        if out:
            return out
    preset = PRESETS_BY_ID.get(preset_id)
    if preset:
        return list(preset["segments"])
    return list(DEFAULT_SEGMENT_DURATIONS)


def resolve(params: dict[str, Any] | None) -> dict[str, Any]:
    return get_angle((params or {}).get("angle_id"))


def list_formats() -> list[dict[str, Any]]:
    """Trả danh sách góc quảng cáo (tương thích endpoint /api/campaigns/formats)."""
    return [{**a, "tagline_vi": a.get("best_for_vi") or a["desc_vi"]} for a in AD_ANGLES]


def list_presets() -> dict[str, Any]:
    from . import graph

    dur_list: list[dict[str, Any]] = []
    for p in DURATION_PRESETS:
        segs = list(p["segments"])
        dur_list.append({
            **p,
            "desc_vi": p["desc"],
            "total_seconds": sum(segs),
            "default": bool(p.get("recommended")),
            "credit_360p": sum(int(graph.clip_cost_estimate({"duration": d}, "draft") or 0) for d in segs),
            "credit_720p": sum(int(graph.clip_cost_estimate({"duration": d}, "final") or 0) for d in segs),
        })
    return {
        "angles": list_formats(),
        "duration_presets": dur_list,
        "categories": [dict(c) for c in CATEGORIES],
    }
