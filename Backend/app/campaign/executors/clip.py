"""Executor `clip` (Chiến dịch AI v4): tạo video từng đoạn bằng Google Flow Omni 1.2 (Ingredients, 3–15s, mặc định 15s).

Hai quy tắc vàng:
  1. Không bắt buộc mặt nhân vật: mặc định dùng 1–3 ảnh sản phẩm thật (né bộ lọc PROMINENT_PEOPLE của Flow).
     Nếu bật chế độ có nhân vật, gửi 1 ảnh nhân vật + 1–2 ảnh sản phẩm.
  2. Nối khung tuần tự khi > 1 đoạn:
     - Đoạn 1 chạy trước -> tự động trích frame cuối thực tế (FFmpeg) lưu thành ảnh artifact.
     - Đoạn 2+ bắt buộc lấy Frame cuối của đoạn liền trước làm Ảnh tham chiếu số 1 (Image 1) + 1–2 ảnh sản phẩm
       (hoặc nhân vật) để giữ liền mạch ánh sáng, bối cảnh, sản phẩm và góc máy.
  3. Bảo toàn tuyệt đối quy tắc chống đốt credit lặp: idempotency_key, phân loại lỗi trước/sau submit, SubmittedUnknown.
"""
from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from .. import formats, graph
from ..prompts import PromptLibrary
from ..runner import ArtifactSpec, ExecContext, ExecResult, SubmittedUnknown
from . import common
from .common import s
from .providers import FlowProvider

logger = logging.getLogger("campaign.clip")

DEFAULT_TEMPLATE = "system:clip_v4"
DEFAULT_ASPECT = "9:16"
DEFAULT_DURATION = 15
POLL_SECONDS = 3.0
TIMEOUT_SECONDS = 1200.0
MIN_DURATION, MAX_DURATION = formats.MIN_DURATION, formats.MAX_DURATION

SAFE_ERROR_CODES = {
    "BRIDGE_OFFLINE", "EXTENSION_DISCONNECTED", "FLOW_AUTH_REQUIRED",
    "CAPTCHA_QUEUE_BUSY", "CAPTCHA_FAILED", "REFERENCE_INVALID", "NOT_SUBMITTED",
}
RENDER_FAILED_CODES = {"FLOW_RENDER_FAILED"}

ROLE_LABEL_EN = {
    "main": "main front view of the real product",
    "angle": "alternate angle / side / back view of the real product",
    "detail": "close-up detail / texture / packaging / label of the real product",
    "context": "product in real usage environment",
}


class ClipInputError(ValueError):
    pass


def _veo():
    from app.veo import service
    return service


def _provider() -> FlowProvider:
    return FlowProvider(_veo())


def _audio_rule(audio_mode: str, voiceover: str, language: str) -> str:
    if audio_mode == "flow_native":
        lang_name = "English" if language == "en" else "Vietnamese"
        if voiceover:
            return (
                f"Natural realistic commercial audio with crisp product SFX and clear, energetic {lang_name} voiceover/narration "
                f"speaking: \"{voiceover}\"."
            )
        return "Rich realistic product Foley SFX and natural ambient room tone (no harsh noise)."
    return "Clean realistic ambient product Foley SFX only; no spoken dialogue, no background music (voiceover and music will be mixed in post)."


def build_request(
    prompts: PromptLibrary,
    params: dict[str, Any],
    inputs: dict[str, list[dict[str, Any]]],
    note: str = "",
) -> dict[str, Any]:
    items = inputs.get("script") or []
    if not items or "item" not in items[0]:
        raise ClipInputError("Chưa có đoạn kịch bản tương ứng. Hãy tạo kịch bản ở Bước 2 trước.")
    seg = items[0]["item"]
    script_doc = common.load_input(inputs, "script")
    strategy = common.load_input(inputs, "strategy")

    all_products = common.product_photos(inputs)
    if not all_products:
        raise ClipInputError("Chưa có ảnh sản phẩm thật (Bước 1).")

    subject_mode = s(strategy.get("subject_mode")) or "product_only"
    if subject_mode not in formats.SUBJECT_MODES:
        subject_mode = "product_only"
    cast_ref = common.identity_photo(inputs) if subject_mode == "with_cast" else None
    if subject_mode == "with_cast" and cast_ref is None:
        raise ClipInputError("Đang bật chế độ 'Có nhân vật' nhưng chưa chọn ảnh nhân vật ở Bước 1.")

    prev_refs = inputs.get("prev_clip") or []
    is_continuation = bool(prev_refs)

    tier = str(params.get("_tier") or "draft")
    if tier not in graph.TIERS:
        raise ClipInputError(f"tier không hợp lệ: {tier}")

    try:
        duration = int(params.get("duration") or seg.get("duration") or DEFAULT_DURATION)
    except (TypeError, ValueError):
        duration = DEFAULT_DURATION
    if not MIN_DURATION <= duration <= MAX_DURATION:
        raise ClipInputError(f"Thời lượng {duration}s không hợp lệ: Google Flow Omni 1.2 nhận {MIN_DURATION}–{MAX_DURATION} giây.")

    aspect = s(params.get("aspect")) or s(strategy.get("aspect")) or DEFAULT_ASPECT
    if aspect not in ("9:16", "16:9"):
        raise ClipInputError(f"Tỉ lệ không hỗ trợ: {aspect}")
    resolution = graph.TIER_RESOLUTION[tier]

    audio_mode = s(params.get("audio_mode")) or s(strategy.get("audio_mode")) or "flow_native"
    if audio_mode not in formats.AUDIO_MODES:
        audio_mode = "flow_native"
    language = "en" if s(strategy.get("language")).lower() == "en" else "vi"

    # Xây danh sách tối đa 3 ảnh tham chiếu Ingredients (r2v)
    preferred_roles = params.get("ref_roles") or seg.get("ref_roles") or []
    refs: list[tuple[str, str, str, dict[str, Any]]] = []  # (role, vi_label, en_desc, ref_dict)

    if is_continuation:
        prev = prev_refs[0]
        frame_path = s(prev.get("last_frame_path"))
        frame_id = s(prev.get("last_frame_artifact_id"))
        if not frame_path or not Path(frame_path).is_file():
            raise ClipInputError(
                f"Chưa có ảnh frame cuối của đoạn trước ({prev.get('element_key') or 'đoạn trước'}). "
                "Hãy tạo xong đoạn trước rồi chạy đoạn này."
            )
        refs.append((
            "continuation_frame",
            f"Frame cuối của {prev.get('element_key') or 'đoạn trước'}",
            "EXACT LAST FRAME of the previous segment — start directly from this exact composition, lighting, setting and product position",
            {"path": frame_path, "artifact_id": frame_id or prev.get("artifact_id")},
        ))
        if cast_ref is not None:
            # 1 frame nối + 1 ảnh SP chính + 1 ảnh nhân vật = 3 ảnh
            for p in common.select_product_photos(inputs, preferred_roles, limit=1):
                role_en = ROLE_LABEL_EN.get(s(p.get("role")).lower(), "real product reference photo")
                refs.append(("product", "Ảnh sản phẩm thật", role_en, p))
            refs.append(("cast", "Ảnh nhân vật", "character/KOC reference (keep face and style consistent)", cast_ref))
        else:
            # 1 frame nối + tối đa 2 ảnh SP đa góc = 3 ảnh
            for idx_p, p in enumerate(common.select_product_photos(inputs, preferred_roles, limit=2), start=1):
                role_en = ROLE_LABEL_EN.get(s(p.get("role")).lower(), "real product reference photo")
                refs.append(("product", f"Ảnh sản phẩm {idx_p}", role_en, p))
    else:
        if cast_ref is not None:
            refs.append(("cast", "Ảnh nhân vật", "character/KOC reference presenting the product", cast_ref))
            for idx_p, p in enumerate(common.select_product_photos(inputs, preferred_roles, limit=2), start=1):
                role_en = ROLE_LABEL_EN.get(s(p.get("role")).lower(), "real product reference photo")
                refs.append(("product", f"Ảnh sản phẩm {idx_p}", role_en, p))
        else:
            # Chế độ mặc định Không mặt người -> gửi trọn tối đa 3 ảnh sản phẩm đa góc!
            for idx_p, p in enumerate(common.select_product_photos(inputs, preferred_roles, limit=3), start=1):
                role_en = ROLE_LABEL_EN.get(s(p.get("role")).lower(), "real product reference photo")
                refs.append(("product", f"Ảnh sản phẩm {idx_p}", role_en, p))

    ref_legend = "\n".join(f"- Image {i}: {en_desc}" for i, (_, _, en_desc, _) in enumerate(refs, start=1))

    continuation_rule = (
        "This clip is a DIRECT CONTINUATION of the previous video segment. Begin smoothly from the EXACT visual state of Image 1 "
        "(same product placement, lighting, color tone, background, and camera framing) with zero jarring jump cut, then progress seamlessly into the timeline below."
        if is_continuation else ""
    )

    if subject_mode == "with_cast":
        subject_rule = (
            "Feature the character from the character reference image naturally presenting and interacting with the real product. "
            "Keep the character's identity and the product's exact details consistent throughout."
        )
    else:
        subject_rule = (
            "PRODUCT-ONLY COMMERCIAL (NO HUMAN FACE): Do NOT show any human face or portrait anywhere in frame. "
            "Focus completely on showcasing every facet of the real product: clean studio/lifestyle setting, macro details, "
            "smooth camera motion, and optional natural hands (wrists/hands only, off-face) demonstrating how to hold or use the product."
        )

    visual_prompt = s(seg.get("visual_prompt")) or (
        f"[0-{duration}s] Smooth commercial showcase of the real product from multiple clean angles, "
        "highlighting its packaging, texture, details, and real-world appeal."
    )
    voiceover = s(seg.get("voiceover"))
    product_summary = (
        s(seg.get("product_summary"))
        or s(script_doc.get("product_summary"))
        or s(strategy.get("visual_summary"))
        or " — ".join(x for x in (s(strategy.get("product_name")), s(strategy.get("usp"))) if x)
    )

    template_id, version = common.template_pref(params, DEFAULT_TEMPLATE)
    variables = {
        "duration": duration,
        "aspect_label": common.ASPECT_LABEL.get(aspect, aspect),
        "ref_legend": ref_legend,
        "continuation_rule": continuation_rule,
        "product_summary": product_summary,
        "subject_rule": subject_rule,
        "visual_prompt": visual_prompt,
        "audio_rule": _audio_rule(audio_mode, voiceover, language),
    }

    rendered = prompts.render(
        template_id,
        version=version,
        variables=variables,
        changes=common.changes_with_note(params, note),
        ref_paths=[r[3]["path"] for r in refs],
    )
    rendered["ref_order"] = [
        {"role": role, "label": vi_label, "path": r["path"], "artifact_id": r.get("artifact_id")}
        for role, vi_label, _, r in refs
    ]
    rendered["warnings"] = [
        w for w in rendered["warnings"] if w["code"] not in ("ref_count_mismatch", "missing_variables")
    ]
    credit = graph.clip_cost({"duration": duration}, tier)
    rendered.update({
        "tier": tier,
        "resolution": resolution,
        "aspect": aspect,
        "duration": duration,
        "audio_mode": audio_mode,
        "subject_mode": subject_mode,
        "is_continuation": is_continuation,
        "mode": "r2v",
        "model": FlowProvider.model_id(duration, resolution),
        "credit": credit,
        "credit_known": credit is not None,
        "credit_estimate": graph.clip_cost_estimate({"duration": duration}, tier),
        "shot": seg.get("key", ""),
    })
    return rendered


def _classify_failure(state: Any, job_id: str) -> Exception:
    code = str(getattr(state, "error_code", "") or "")
    message = str(getattr(state, "error_message", "") or "Veo báo lỗi")[:1000]
    if code in SAFE_ERROR_CODES or "open a flow project" in message.lower():
        return RuntimeError(f"{message} (chưa mất credit; hãy mở tab Google Flow đúng tài khoản rồi thử lại)")
    if code == "FLOW_PROMINENT_PEOPLE":
        return RuntimeError(
            "Google Flow chặn clip do bộ lọc người nổi tiếng (PROMINENT_PERSON). "
            "Mẹo: Chuyển sang chế độ 'Chỉ sản phẩm (Không mặt người)' ở Bước 1 hoặc đổi sang ảnh nhân vật AI hư cấu khác. "
            f"Job Veo {job_id}."
        )
    if code in RENDER_FAILED_CODES:
        return RuntimeError(
            f"Flow đã nhận lệnh nhưng render thất bại: {message}. Job Veo {job_id}. "
            "Kiểm tra số dư credit và ô lỗi trong Flow trước khi chạy lại."
        )
    return SubmittedUnknown(
        f"{message} [{code or 'UNKNOWN'}]. Job Veo {job_id} có thể đã được gửi lên Flow: "
        "kiểm tra Flow trước khi chạy lại."
    )


def run_clip(ctx: ExecContext) -> ExecResult:
    req = build_request(ctx.prompts, {**ctx.params, "_tier": ctx.tier}, ctx.inputs, ctx.note)
    provider = _provider()
    project_id = provider.active_project_id()
    if project_id is None:
        raise ClipInputError("Chưa chọn project Veo. Vào Veo Studio tạo/chọn project và mở tab Google Flow trước.")
    if ctx.cancelled():
        raise RuntimeError("Đã hủy trước khi gửi lên Flow.")

    try:
        job_id, dedup = provider.submit(
            prompt=req["prompt"],
            aspect=req["aspect"],
            duration=req["duration"],
            resolution=req["resolution"],
            project_id=project_id,
            image_paths=[r["path"] for r in req["ref_order"]],
            idempotency_key=f"cmp-{ctx.fingerprint[:40]}-a{ctx.attempt}",
        )
    except ValueError as exc:
        raise ClipInputError(str(exc)) from exc

    ctx.set_external_ref(job_id)
    ctx.report(f"Đã gửi job {job_id} lên Google Flow ({req['duration']}s · {req['resolution']})" + (" [dùng lại job cũ]" if dedup else "") + "…")

    deadline = time.monotonic() + TIMEOUT_SECONDS
    last_step = ""
    done, error = provider.done_status(), provider.error_status()
    while True:
        state = provider.poll(job_id)
        if state is None:
            raise SubmittedUnknown(f"Job Veo {job_id} biến mất khỏi backend. Kiểm tra Flow trước khi chạy lại.")
        step = f"{state.status}: {state.step}".strip(": ")
        if step != last_step:
            ctx.report(f"Flow — {step}")
            last_step = step
        if state.status == done:
            break
        if state.status == error:
            raise _classify_failure(state, job_id)
        if time.monotonic() > deadline:
            raise SubmittedUnknown(f"Quá {int(TIMEOUT_SECONDS // 60)} phút chờ Flow. Kiểm tra Flow trước khi chạy lại.")
        time.sleep(POLL_SECONDS)

    files = list(state.files or [])
    path = provider.video_path(files[0]) if files else None
    if path is None or not path.is_file():
        raise SubmittedUnknown(f"Job Veo {job_id} báo xong nhưng không thấy file video.")

    data = path.read_bytes()
    artifacts: list[ArtifactSpec] = [
        ArtifactSpec(
            "video",
            ext="mp4",
            data=data,
            meta={
                "veo_job_id": job_id,
                "model": req["model"],
                "tier": ctx.tier,
                "resolution": req["resolution"],
                "duration": req["duration"],
                "aspect": req["aspect"],
                "prompt": req["prompt"],
                "template": req["template"],
                "audio_mode": req["audio_mode"],
                "subject_mode": req["subject_mode"],
                "is_continuation": req["is_continuation"],
                "credit_estimated": req["credit_estimate"],
                "shot": req["shot"],
                "mode": req["mode"],
                "provider": provider.name,
                "refs": [r["artifact_id"] for r in req["ref_order"] if r.get("artifact_id")],
            },
        )
    ]

    # Tự động trích frame cuối thực tế để sẵn sàng nối sang đoạn tiếp theo (0 credit)
    try:
        ctx.report("Đang trích frame cuối để nối đoạn tiếp theo…")
        tmp_dir = ctx.store.campaign_dir(ctx.campaign_id) / "tmp"
        frame_bytes = common.extract_last_frame_bytes(path, tmp_dir)
        artifacts.append(
            ArtifactSpec(
                "image",
                ext="jpg",
                data=frame_bytes,
                meta={"role": "last_frame", "source_shot": req["shot"], "veo_job_id": job_id},
            )
        )
    except Exception as exc:  # noqa: BLE001 - không làm mất video đã tốn credit nếu FFmpeg trích frame lỗi
        logger.warning("Không trích được frame cuối cho %s (%s): %s", req["shot"], job_id, exc)

    return ExecResult(
        artifacts,
        credit_actual=req["credit"] if req["credit"] is not None else req["credit_estimate"],
        primary=0,
    )
