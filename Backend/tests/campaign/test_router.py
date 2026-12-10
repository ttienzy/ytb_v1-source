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
