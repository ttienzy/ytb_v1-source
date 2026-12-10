"""Executor `script` v4: AI đọc ảnh sản phẩm đa ngành + viết kịch bản 1 đoạn 15s hoặc nhiều đoạn nối khung."""
from app.campaign.executors import llm, script
from app.campaign.runner import ExecContext


def test_analyze_product_parses_multi_niche_fields(svc, tmp_path, monkeypatch):
    img = tmp_path / "bottle.png"
    img.write_bytes(b"png")
    monkeypatch.setattr(
        llm,
        "call_llm_json",
        lambda prompt, image_paths=None, retries=1: (
            {
                "product_name": "Sữa tắm cánh hoa Weilaiya 450ml",
                "category": "beauty",
                "usp": "Cánh hoa hồng Damask tươi, lưu hương sang trọng",
                "pain_points": "Da khô ráp, nhanh bay mùi",
                "audience": "Nữ 22-38 tuổi",
                "price": "299k",
                "promo": "Freeship",
                "visual_summary": "Three sleek translucent bottles with floating flower petals",
            },
            "{}",
            "gemini",
        ),
    )
    out = script.analyze_product(svc.prompts, [str(img)])
    assert out["provider"] == "gemini"
    assert out["suggestion"]["category"] == "beauty"
    assert "Weilaiya" in out["suggestion"]["product_name"]


def test_script_build_request_and_normalize_multi_segment(svc, tmp_path):
    img = tmp_path / "p.png"
    img.write_bytes(b"png")
    inputs = {
        "product_assets": [{"artifact_id": "a1", "role": "main", "path": str(img)}],
        "strategy": [{
            "params": {
                "product_name": "Sữa tắm Weilaiya",
                "category": "beauty",
                "usp": "Cánh hoa tươi, hương nước hoa",
                "subject_mode": "product_only",
                "duration_preset": "30s",
                "angle_id": "product_showcase",
                "audio_mode": "flow_native",
                "language": "vi",
            }
        }],
        "cast": [],
    }
    req = script.build_request(svc.prompts, {}, inputs)
    assert req["durations"] == [15, 15] and req["total_seconds"] == 30
    assert "NO HUMAN FACE" in req["prompt"]
    assert "CONTINUE SEAMLESSLY" in req["prompt"]

    normalized = script.normalize_script(
        {
            "angle_vi": "Cận cảnh cánh hoa thật",
            "hook": {"type": "visual_wow", "on_screen_text": "Cánh hoa tươi trong từng giọt!"},
            "items": [
                {"key": "seg:1", "title": "Mở màn", "duration": 15, "visual_prompt": "[0-15s] Macro petals", "summary_vi": "Cận cảnh chai", "voiceover": "Thử ngay", "on_screen_text": "Cánh hoa thật"},
                {"key": "seg:2", "title": "Chốt đơn", "duration": 15, "visual_prompt": "[0-15s] Continue smoothly", "summary_vi": "Nối tiếp đổ gel", "voiceover": "Chốt ngay", "on_screen_text": "Ưu đãi hôm nay"},
            ],
            "caption": "Sữa tắm cánh hoa Weilaiya",
            "hashtags": ["weilaiya", "#skincare"],
            "cta": "Bấm giỏ hàng",
        },
        inputs,
        {},
    )
    assert normalized["chained"] is True and normalized["total_seconds"] == 30
    assert normalized["items"][0]["continuation"] is False
    assert normalized["items"][1]["continuation"] is True
    assert normalized["hashtags"] == ["#weilaiya", "#skincare"]


def test_run_script_saves_normalized_json(svc, tmp_path, monkeypatch):
    img = tmp_path / "p.png"
    img.write_bytes(b"png")
    monkeypatch.setattr(
        llm,
        "call_llm_json",
        lambda prompt, image_paths=None, retries=1: (
            {
                "angle_vi": "Góc bán hàng",
                "hook": {"type": "direct", "on_screen_text": "Hook"},
                "items": [{"key": "seg:1", "title": "Đoạn 1", "duration": 15, "visual_prompt": "[0-15s] Hero", "summary_vi": "Cảnh chính", "voiceover": "Lời thoại", "on_screen_text": "Chữ nổi"}],
                "caption": "Cap",
                "hashtags": ["#ads"],
                "cta": "Mua ngay",
            },
            "{}",
            "gemini",
        ),
    )
    cid = svc.create_campaign("sc")["id"]
    ctx = ExecContext(
        campaign_id=cid, step_key="script", element_key="", tier="draft", params={},
        inputs={
            "product_assets": [{"artifact_id": "a1", "role": "main", "path": str(img)}],
            "strategy": [{"params": {"product_name": "Weilaiya", "duration_preset": "15s", "subject_mode": "product_only"}}],
            "cast": [],
        },
        fingerprint="f", note="", store=svc.store, set_external_ref=lambda r: None, cancelled=lambda: False,
        prompts=svc.prompts,
    )
    res = script.run_script(ctx)
    assert len(res.artifacts) == 1
    assert res.artifacts[0].json["total_seconds"] == 15
    assert res.artifacts[0].json["items"][0]["key"] == "seg:1"
