"""Executor `script` (Chiến dịch AI v4) + helper `analyze_product` đa ngành.

1 lượt LLM nhìn trực tiếp ảnh sản phẩm thật -> viết kịch bản theo đoạn (mặc định 1 đoạn 15s, hoặc nhiều đoạn nối khung
tuần tự khi user chọn > 15s) kèm caption, hashtag và CTA. Không áp luật thời trang hay cảnh báo cản sáng tạo.
"""
from __future__ import annotations

from typing import Any

from .. import formats
from ..prompts import PromptLibrary
from ..runner import ArtifactSpec, ExecContext, ExecResult
from . import common, llm
from .common import s

DEFAULT_TEMPLATE = "system:script_v4"
ANALYZE_TEMPLATE = "system:product_analyze"
MIN_DURATION, MAX_DURATION = formats.MIN_DURATION, formats.MAX_DURATION
MAX_SEGMENTS = 6

CATEGORY_LABELS = {c["id"]: c["label"] for c in formats.CATEGORIES}

SUBJECT_INSTRUCTIONS = {
    "product_only": (
        "PRODUCT-ONLY / NO HUMAN FACE: Do NOT show any human face or portrait anywhere in the video. "
        "Showcase every facet of the product using macro close-ups, smooth orbit/pan reveals, lighting reflections, "
        "and natural hands demonstrating the product (neck-down or hands-only) in a real setting."
    ),
    "with_cast": (
        "WITH CHARACTER: Feature the provided KOC/character naturally holding, demonstrating, and presenting the real product "
        "with warm authentic expressions."
    ),
}

AUDIO_INSTRUCTIONS = {
    "flow_native": (
        "FLOW NATIVE AUDIO & DIALOGUE: Google Flow will generate realistic ambient sound, product SFX, and natural spoken narration/dialogue "
        "in the target language matching the voiceover script."
    ),
    "voice_bgm": (
        "EXTERNAL VIETNAMESE TTS VOICEOVER: Keep video visuals clean without mouth-sync requirement; voiceover will be overlaid by local TTS + BGM."
    ),
    "music_only": (
        "MUSIC-ONLY / LOOKBOOK: Visually expressive pacing designed to work with background music and punchy on-screen text (voiceover optional)."
    ),
    "silent": (
        "SILENT / TRENDING SOUND: Visual-first storytelling that communicates clearly without audio so a trending TikTok sound can be added on publish."
    ),
}


class ScriptError(ValueError):
    pass


def _int(v: Any, default: int, lo: int, hi: int) -> int:
    try:
        n = int(round(float(v)))
    except (TypeError, ValueError):
        n = default
    return max(lo, min(hi, n))


def _list_text(v: Any) -> list[str]:
    if isinstance(v, str):
        return [x.strip() for x in v.splitlines() if x.strip()]
    if isinstance(v, list):
        return [s(x) for x in v if s(x)]
    return []


def analyze_product(
    prompts: PromptLibrary,
    image_paths: list[str],
    existing: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """1 lượt Gemini đọc ảnh sản phẩm bất kỳ -> trả về tên SP, ngành hàng, USP, nỗi đau khách, đối tượng."""
    if not image_paths:
        raise ScriptError("Chưa có ảnh sản phẩm để AI phân tích.")
    rendered = prompts.render(ANALYZE_TEMPLATE, variables={}, ref_paths=image_paths)
    data, _raw, provider = llm.call_llm_json(rendered["prompt"], image_paths, retries=1)
    if not isinstance(data, dict):
        raise ScriptError("AI không trả về dữ liệu phân tích sản phẩm hợp lệ.")
    cat = s(data.get("category")).lower()
    if cat not in CATEGORY_LABELS:
        cat = "general"
    usp_list = _list_text(data.get("usp"))[:5]
    pain_list = _list_text(data.get("pain_points"))[:4]
    suggestion = {
        "product_name": s(data.get("product_name")),
        "category": cat,
        "visual_summary": s(data.get("visual_summary")),
        "visual_summary_vi": s(data.get("visual_summary_vi")),
        "usp": "\n".join(usp_list),
        "pain_points": "\n".join(pain_list),
        "audience": s(data.get("audience")),
        "price": s(data.get("price")),
        "promo": s(data.get("promo")),
    }
    return {
        **suggestion,
        "usp_list": usp_list,
        "pain_points_list": pain_list,
        "suggestion": suggestion,
        "provider": provider,
    }


def _segment_lines(durations: list[int]) -> str:
    lines: list[str] = []
    cursor = 0
    total = sum(durations)
    for idx, dur in enumerate(durations, start=1):
        start_s, end_s = cursor, cursor + dur
        cursor = end_s
        if len(durations) == 1:
            role_note = (
                f"Single complete ad ({dur}s): cover hook [0-3s], full multi-angle product showcase & close-up details, "
                f"real usage demo, and clean closing frame for CTA."
            )
        elif idx == 1:
            role_note = (
                f"Opening segment ({start_s}-{end_s}s of {total}s): scroll-stopping hook + introduce the product clearly; "
                f"end on a stable composed beat so Segment 2 can seamlessly continue from its exact last frame."
            )
        elif idx == len(durations):
            role_note = (
                f"Closing segment ({start_s}-{end_s}s of {total}s): CONTINUE SEAMLESSLY from Segment {idx - 1}'s exact last frame -> "
                f"highlight remaining product details/benefits -> clean hero ending ready for CTA."
            )
        else:
            role_note = (
                f"Middle segment ({start_s}-{end_s}s of {total}s): CONTINUE SEAMLESSLY from Segment {idx - 1}'s exact last frame -> "
                f"deep-dive into another facet/detail/usage of the product; end cleanly for Segment {idx + 1}."
            )
        lines.append(
            f"- seg:{idx} | {dur}s ({start_s}-{end_s}s) | max ~{common.max_syllables(dur)} syllables | {role_note}"
        )
    return "\n".join(lines)


def build_request(
    prompts: PromptLibrary,
    params: dict[str, Any],
    inputs: dict[str, list[dict[str, Any]]],
    note: str = "",
) -> dict[str, Any]:
    photos = common.product_photos(inputs)
    if not photos:
        raise ScriptError("Chưa có ảnh sản phẩm. Hãy tải ít nhất 1 ảnh sản phẩm ở Bước 1.")

    strategy = common.load_input(inputs, "strategy")
    angle = formats.get_angle(strategy.get("angle_id"))
    durations = formats.resolve_segment_durations(strategy)
    subject_mode = s(strategy.get("subject_mode")) or "product_only"
    if subject_mode not in formats.SUBJECT_MODES:
        subject_mode = "product_only"
    audio_mode = s(strategy.get("audio_mode")) or "flow_native"
    if audio_mode not in formats.AUDIO_MODES:
        audio_mode = "flow_native"
    language = "English" if s(strategy.get("language")).lower() == "en" else "Vietnamese"

    usp_list = _list_text(strategy.get("usp"))
    pain_list = _list_text(strategy.get("pain_points"))
    price = s(strategy.get("price"))
    promo = s(strategy.get("promo"))
    price_promo = " | ".join(x for x in (f"Price: {price}" if price else "", f"Promo: {promo}" if promo else "") if x) or "(none — do NOT invent price or discount)"
    avail_roles = sorted({s(p.get("role")) or "main" for p in photos})

    template_id, version = common.template_pref(params, DEFAULT_TEMPLATE)
    variables = {
        "product_name": s(strategy.get("product_name")) or "the real product shown in the attached photos",
        "category_label": CATEGORY_LABELS.get(s(strategy.get("category")), "Tổng hợp"),
        "visual_summary": s(strategy.get("visual_summary")) or "See attached real product photos for exact appearance",
        "usp": "; ".join(usp_list) if usp_list else "Infer strongest visible benefits directly from the product photos",
        "pain_points": "; ".join(pain_list) if pain_list else "Everyday customer frustrations solved by this product",
        "audience": s(strategy.get("audience")) or "General Vietnamese online shoppers",
        "price_promo": price_promo,
        "angle_name": angle["name_vi"],
        "angle_guidance": angle["guidance"],
        "subject_instruction": SUBJECT_INSTRUCTIONS[subject_mode],
        "audio_instruction": AUDIO_INSTRUCTIONS[audio_mode],
        "language": language,
        "custom_notes": s(strategy.get("custom_notes")),
        "segment_lines": _segment_lines(durations),
        "available_roles": ", ".join(avail_roles),
    }

    # Gửi tối đa 3 ảnh sản phẩm (+ ảnh nhân vật nếu bật) cho LLM nhìn trực tiếp
    image_paths = [p["path"] for p in photos[:3]]
    if subject_mode == "with_cast":
        cast_ref = common.identity_photo(inputs)
        if cast_ref and cast_ref.get("path"):
            image_paths.append(cast_ref["path"])

    rendered = prompts.render(
        template_id, version=version, variables=variables, changes=common.changes_with_note(params, note)
    )
    rendered["ref_order"] = []
    rendered["warnings"] = [
        w for w in rendered["warnings"] if w["code"] not in ("ref_count_mismatch", "too_many_refs", "missing_variables")
    ]
    rendered["_image_paths"] = image_paths
    rendered["angle_id"] = angle["id"]
    rendered["segment_durations"] = durations
    rendered["durations"] = durations
    rendered["total_seconds"] = sum(durations)
    return rendered


def normalize_script(content: dict[str, Any], inputs: dict[str, Any], params: dict[str, Any]) -> dict[str, Any]:
    """Chuẩn hóa kịch bản v4 sau LLM hoặc sau khi người dùng tự thêm/xóa/sửa đoạn."""
    strategy = common.load_input(inputs, "strategy")
    angle = formats.get_angle(strategy.get("angle_id"))
    planned_durations = formats.resolve_segment_durations(strategy)
    language = "en" if s(strategy.get("language")).lower() == "en" else "vi"

    raw_items = [it for it in (content.get("items") or []) if isinstance(it, dict)]
    if not raw_items:
        # Khung tối thiểu từ kế hoạch thời lượng
        raw_items = [{"key": f"seg:{i + 1}", "duration": d} for i, d in enumerate(planned_durations)]

    items: list[dict[str, Any]] = []
    warnings: list[dict[str, str]] = []
    seen_keys: set[str] = set()

    for idx, raw in enumerate(raw_items[:MAX_SEGMENTS]):
        key = s(raw.get("key")) or f"seg:{idx + 1}"
        if key in seen_keys:
            key = f"seg:{idx + 1}"
        seen_keys.add(key)

        default_dur = planned_durations[idx] if idx < len(planned_durations) else 15
        duration = _int(raw.get("duration"), default_dur, MIN_DURATION, MAX_DURATION)

        roles_raw = raw.get("ref_roles")
        if isinstance(roles_raw, str):
            roles_raw = [x.strip() for x in roles_raw.split(",") if x.strip()]
        ref_roles = [
            s(r).lower() for r in (roles_raw if isinstance(roles_raw, list) else [])
            if s(r).lower() in formats.PRODUCT_REF_ROLES
        ][:3]
        if not ref_roles:
            ref_roles = ["main", "detail"] if idx == 0 else ["detail", "angle"]

        visual_prompt = s(raw.get("visual_prompt"))
        if not visual_prompt and isinstance(raw.get("beats"), list):
            visual_prompt = " ".join(s(b) for b in raw["beats"] if s(b))
        voiceover = s(raw.get("voiceover"))
        on_screen_text = s(raw.get("on_screen_text"))
        max_syl = common.max_syllables(duration)

        seg = {
            "key": key,
            "title": s(raw.get("title")) or f"Đoạn {idx + 1}",
            "duration": duration,
            "ref_roles": ref_roles,
            "summary_vi": s(raw.get("summary_vi")),
            "visual_prompt": visual_prompt,
            "voiceover": voiceover,
            "on_screen_text": on_screen_text,
            "max_syllables": max_syl,
            "chained_from": items[-1]["key"] if items else None,
            "continuation": bool(items),
        }
        if not visual_prompt:
            warnings.append({"where": key, "code": "prompt_missing", "message": f"{key}: chưa có mô tả hình ảnh cho Flow."})
        n_syl = common.syllables(voiceover)
        if voiceover and n_syl > max_syl:
            warnings.append({
                "where": key,
                "code": "voiceover_too_long",
                "message": f"{key}: lời thoại {n_syl} {'âm tiết' if language == 'vi' else 'từ'} (gợi ý tối đa ~{max_syl} cho {duration}s).",
            })
        items.append(seg)

    hook_in = content.get("hook") if isinstance(content.get("hook"), dict) else {}
    hook_type = s(hook_in.get("type")).lower()
    if hook_type not in formats.HOOK_TYPES:
        hook_type = (angle.get("hook_types") or ["direct"])[0]
    hook = {
        "type": hook_type,
        "on_screen_text": s(hook_in.get("on_screen_text")) or (items[0]["on_screen_text"] if items else ""),
    }

    tags: list[str] = []
    for t in content.get("hashtags") or []:
        tag = s(t).replace(" ", "")
        tag = tag if tag.startswith("#") else f"#{tag}" if tag else ""
        if tag and tag not in tags:
            tags.append(tag)

    return {
        "version": 4,
        "angle_id": angle["id"],
        "product_summary": s(content.get("product_summary")) or s(strategy.get("visual_summary")),
        "angle_vi": s(content.get("angle_vi")),
        "hook": hook,
        "items": items,
        "caption": s(content.get("caption")),
        "hashtags": tags,
        "cta": s(content.get("cta")),
        "total_seconds": sum(x["duration"] for x in items),
        "chained": len(items) > 1,
        "warnings": warnings,
    }


def run_script(ctx: ExecContext) -> ExecResult:
    req = build_request(ctx.prompts, ctx.params, ctx.inputs, ctx.note)
    data, raw, provider = llm.call_llm_json(req["prompt"], req.get("_image_paths") or None, retries=1)
    content = normalize_script(data, ctx.inputs, ctx.params)
    return ExecResult([
        ArtifactSpec(
            "json",
            json=content,
            meta={
                "provider": provider,
                "template": req["template"],
                "prompt": req["prompt"],
                "raw": raw[:4000],
                "angle_id": req["angle_id"],
            },
        )
    ])
