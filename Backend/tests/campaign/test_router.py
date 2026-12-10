"""REST API Chiến dịch AI v4: /meta, /presets, /analyze-product, /clips/{key}/upload, DELETE input, plan & run."""
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.campaign import router as campaign_router
from app.campaign import service as campaign_service
from app.campaign.executors import llm


@pytest.fixture
def client(svc):
    app = FastAPI()
    app.include_router(campaign_router.router)
    prev = campaign_service._service
    campaign_service.set_service(svc)
    try:
        yield TestClient(app)
    finally:
        campaign_service.set_service(prev)


def test_meta_and_presets_endpoints(client):
    r = client.get("/api/campaigns/meta")
    assert r.status_code == 200
    body = r.json()
    assert "v4" in body["features"] and "sequential_chain" in body["features"]
    assert body["steps"] == ["product_assets", "cast", "strategy", "script", "clip", "voice", "assemble"]

    p = client.get("/api/campaigns/presets")
    assert p.status_code == 200
    presets = p.json()
    assert len(presets["angles"]) == 7
    assert any(d["id"] == "15s" and d.get("default") for d in presets["duration_presets"])
    assert len(presets["categories"]) >= 5


def test_campaign_lifecycle_analyze_and_hybrid_clip_upload(client, monkeypatch):
    # 1. Tạo chiến dịch (mặc định đa ngành niche=general)
    c = client.post("/api/campaigns", json={"name": "Sữa tắm Weilaiya"}).json()
    assert c["niche"] == "general"
    cid = c["id"]

    # 2. Tải ảnh SP + gán product_assets
    up = client.post(f"/api/campaigns/{cid}/artifacts/upload", files={"file": ("bottle.png", b"png-bytes", "image/png")})
    assert up.status_code == 200
    img_id = up.json()["id"]
    assert client.post(f"/api/campaigns/{cid}/steps/product_assets/input", json={"files": [{"artifact_id": img_id, "role": "main"}]}).status_code == 200

    # 3. Clear optional cast input endpoint
    assert client.delete(f"/api/campaigns/{cid}/steps/cast/input").status_code == 200

    # 4. AI analyze-product
    monkeypatch.setattr(
        llm,
        "call_llm_json",
        lambda prompt, image_paths=None, retries=1: ({"product_name": "Weilaiya 450ml", "category": "beauty", "usp": "Cánh hoa tươi"}, "{}", "gemini"),
    )
    an = client.post(f"/api/campaigns/{cid}/analyze-product")
    assert an.status_code == 200 and an.json()["suggestion"]["category"] == "beauty"

    # 5. Lưu strategy 30s (2 đoạn) -> chạy script (0 credit)
    assert client.put(f"/api/campaigns/{cid}/steps/strategy/params", json={"params": {"duration_preset": "30s", "subject_mode": "product_only"}}).status_code == 200
    run_sc = client.post(f"/api/campaigns/{cid}/run", json={"target": "script"})
    assert run_sc.status_code == 200 and run_sc.json()["exec_id"]
    assert campaign_service.get_service().runner.wait(run_sc.json()["exec_id"], timeout=20)

    # 6. Chạy clip mà không confirm -> 409 confirm_required kèm tổng credit 2 đoạn
    need_confirm = client.post(f"/api/campaigns/{cid}/run", json={"target": "clip", "tier": "draft", "confirm_credit": False})
    assert need_confirm.status_code == 409 and need_confirm.json()["error"] == "confirm_required"
    assert need_confirm.json()["plan"]["total_credit"] == 40

    # 7. Upload clip thật vào seg:1 (Hybrid Ads) -> tự chọn + pin
    up_vid = client.post(f"/api/campaigns/{cid}/clips/seg:1/upload", files={"file": ("real_d1.mp4", b"fake-mp4-bytes", "video/mp4")})
    assert up_vid.status_code == 200
    assert up_vid.json()["meta"]["source"] == "manual_upload"


def test_factory_board_quick_intake_and_batch_run(client, monkeypatch):
    import time as _time

    monkeypatch.setattr(
        llm,
        "call_llm_json",
        lambda prompt, image_paths=None, retries=1: (
            {"product_name": "Kem chống nắng Anessa", "category": "beauty", "usp": "Kiềm dầu 8 tiếng"},
            "{}",
            "gemini",
        ),
    )

    # 1. Quick intake Hướng B (mặc định auto_analyze=True, auto_script=False)
    r1 = client.post(
        "/api/campaigns/quick-intake",
        files=[("files", ("anessa.png", b"png-1", "image/png"))],
        data={"name": "", "duration_preset": "15s", "subject_mode": "product_only", "auto_analyze": "true", "auto_script": "false"},
    )
    assert r1.status_code == 200
    cid1 = r1.json()["id"]

    # Chờ thread phân tích ảnh hoàn tất (chạy mock trong vài ms)
    svc = campaign_service.get_service()
    for _ in range(40):
        if svc._get_intake(cid1) is None:
            break
        _time.sleep(0.05)

    # Kiểm tra AI đã tự đặt tên SP & điền USP nhưng CHƯA tự viết kịch bản (đúng Hướng B)
    b1 = client.get("/api/campaigns/board?tier=final").json()
    item1 = next(it for it in b1["items"] if it["id"] == cid1)
    assert item1["name"] == "Kem chống nắng Anessa"
    assert item1["has_script"] is False and item1["stage"] == "draft"
    assert item1["thumb_artifact_id"] is not None

    # 2. Quick intake Hướng A (bật auto_script=True)
    r2 = client.post(
        "/api/campaigns/quick-intake",
        files=[("files", ("serum.png", b"png-2", "image/png"))],
        data={"name": "Serum B5", "duration_preset": "15s", "auto_analyze": "true", "auto_script": "true"},
    )
    assert r2.status_code == 200
    cid2 = r2.json()["id"]
    for _ in range(60):
        ex = svc.runner.active_exec(cid2)
        if svc._get_intake(cid2) is None and not ex:
            board_now = client.get("/api/campaigns/board?tier=final").json()
            it2 = next(it for it in board_now["items"] if it["id"] == cid2)
            if it2["has_script"]:
                break
        _time.sleep(0.05)

    board_mid = client.get("/api/campaigns/board?tier=final").json()
    it2 = next(it for it in board_mid["items"] if it["id"] == cid2)
    assert it2["has_script"] is True and it2["stage"] == "scripted"

    # 3. Batch-run viết kịch bản cho cid1 (0 credit) -> chạy thẳng không hỏi confirm
    br_sc = client.post("/api/campaigns/batch-run", json={"campaign_ids": [cid1, cid2], "target": "script", "tier": "final"})
    assert br_sc.status_code == 200
    started_sc = br_sc.json()["started"]
    assert [s["id"] for s in started_sc] == [cid1]
    assert svc.runner.wait(started_sc[0]["exec_id"], timeout=20)

    # 4. Batch-run đẩy cả 2 SP lên Flow -> 409 batch_confirm_required với tổng credit = 120 (2 x 60)
    br_need = client.post("/api/campaigns/batch-run", json={"campaign_ids": [cid1, cid2], "target": "clip", "tier": "final", "confirm_credit": False})
    assert br_need.status_code == 409
    assert br_need.json()["error"] == "batch_confirm_required"
    assert br_need.json()["total_credit"] == 120
    assert len(br_need.json()["campaigns"]) == 2

    # 5. Xác nhận đẩy hàng loạt -> cả 2 chạy xong clip và DỪNG ở stage 'review_clips' (KHÔNG tự chạy FFmpeg!)
    br_go = client.post("/api/campaigns/batch-run", json={"campaign_ids": [cid1, cid2], "target": "clip", "tier": "final", "confirm_credit": True})
    assert br_go.status_code == 200 and len(br_go.json()["started"]) == 2
    for row in br_go.json()["started"]:
        assert svc.runner.wait(row["exec_id"], timeout=20)

    board_after = client.get("/api/campaigns/board?tier=final").json()
    by_id = {it["id"]: it for it in board_after["items"]}
    assert by_id[cid1]["stage"] == "review_clips" and by_id[cid1]["has_final"] is False
    assert by_id[cid2]["stage"] == "review_clips" and by_id[cid2]["has_final"] is False
    assert board_after["counts"]["review_clips"] == 2

