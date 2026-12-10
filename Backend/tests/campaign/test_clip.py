"""Executor `clip` v4: product_only (tối đa 3 ảnh SP, không mặt), with_cast, nối khung Image 1 = last_frame, phân loại lỗi."""
from types import SimpleNamespace

import pytest

from app.campaign.executors import clip
from app.campaign.runner import SubmittedUnknown


def _base_inputs(tmp_path, *, subject_mode="product_only", with_prev=False):
    p1 = tmp_path / "p1.png"
    p2 = tmp_path / "p2.png"
    p3 = tmp_path / "p3.png"
    cast = tmp_path / "cast.jpg"
    lf = tmp_path / "last_frame.jpg"
    for f in (p1, p2, p3, cast, lf):
        f.write_bytes(b"img-bytes")
    inputs = {
        "product_assets": [
            {"artifact_id": "a1", "role": "main", "path": str(p1)},
            {"artifact_id": "a2", "role": "detail", "path": str(p2)},
            {"artifact_id": "a3", "role": "angle", "path": str(p3)},
        ],
        "cast": [{"artifact_id": "c1", "role": "identity", "path": str(cast)}] if subject_mode == "with_cast" else [],
        "strategy": [{"params": {"product_name": "Sữa tắm Weilaiya", "subject_mode": subject_mode, "aspect": "9:16", "audio_mode": "flow_native"}}],
        "script": [{"element_key": "seg:2" if with_prev else "seg:1", "item": {
            "key": "seg:2" if with_prev else "seg:1",
            "duration": 15,
            "ref_roles": ["main", "detail", "angle"],
            "visual_prompt": "[0-15s] Smooth product hero showcase",
            "voiceover": "Hương thơm lưu suốt cả ngày",
        }}],
    }
    if with_prev:
        inputs["prev_clip"] = [{"artifact_id": "v1", "element_key": "seg:1", "last_frame_path": str(lf), "last_frame_artifact_id": "lf1"}]
    return inputs


def test_product_only_sends_up_to_3_product_photos_with_no_face_rule(svc, tmp_path):
    req = clip.build_request(svc.prompts, {"_tier": "final"}, _base_inputs(tmp_path, subject_mode="product_only"))
    assert len(req["ref_order"]) == 3
    assert all(r["role"] == "product" for r in req["ref_order"])
    assert "NO HUMAN FACE" in req["prompt"]
    assert req["duration"] == 15 and req["resolution"] == "720p" and req["is_continuation"] is False


def test_continuation_locks_prev_last_frame_as_image_1(svc, tmp_path):
    req = clip.build_request(svc.prompts, {"_tier": "draft"}, _base_inputs(tmp_path, subject_mode="product_only", with_prev=True))
    assert req["is_continuation"] is True
    assert len(req["ref_order"]) == 3
    assert req["ref_order"][0]["role"] == "continuation_frame"
    assert req["ref_order"][0]["artifact_id"] == "lf1"
    assert "DIRECT CONTINUATION" in req["prompt"]
    assert "Image 1: EXACT LAST FRAME" in req["prompt"]


def test_with_cast_includes_cast_photo_and_products(svc, tmp_path):
    req = clip.build_request(svc.prompts, {"_tier": "draft"}, _base_inputs(tmp_path, subject_mode="with_cast", with_prev=False))
    assert [r["role"] for r in req["ref_order"]] == ["cast", "product", "product"]


def test_classify_failure_guards_credits_and_prominent_people():
    safe = clip._classify_failure(SimpleNamespace(error_code="EXTENSION_DISCONNECTED", error_message="Mất extension"), "j1")
    assert isinstance(safe, RuntimeError) and not isinstance(safe, SubmittedUnknown) and "chưa mất credit" in str(safe)

    prom = clip._classify_failure(SimpleNamespace(error_code="FLOW_PROMINENT_PEOPLE", error_message="blocked"), "j2")
    assert isinstance(prom, RuntimeError) and "Chỉ sản phẩm" in str(prom)

    unk = clip._classify_failure(SimpleNamespace(error_code="WEIRD_TIMEOUT", error_message="timeout"), "j3")
    assert isinstance(unk, SubmittedUnknown)
