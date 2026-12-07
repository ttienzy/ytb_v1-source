from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.veo import service
from app.veo.router import router


def _job(job_id, status, minutes_ago, naive=False):
    at = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    text = at.replace(tzinfo=None).isoformat() if naive else at.isoformat()
    return {"job_id": job_id, "status": status, "prompt": "p", "created_at": text, "updated_at": text}


def test_only_live_jobs_are_returned_and_route_is_not_shadowed_by_job_id():
    jobs = [
        _job("chay", "generating", 1),
        _job("cho", "pending", 2, naive=True),
        _job("xong", "done", 1),
        _job("loi", "error", 1),
        _job("chet", "generating", 40),
    ]
    app = FastAPI()
    paths = [r.path for r in router.routes]
    app.include_router(router)
    prefix = next(p for p in paths if p.endswith("/jobs/active"))
    with patch.object(service, "_jobs", {j["job_id"]: j for j in jobs}):
        res = TestClient(app).get(prefix)
    assert res.status_code == 200
    assert [j["job_id"] for j in res.json()] == ["chay", "cho"]
