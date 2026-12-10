"""Muse Studio — vòng đời qua API (FastAPI TestClient), Muse + ChatGPT giả lập, worker chạy đồng bộ.

tạo dự án → plan → Đoạn 1 tạo Side Chat → Đoạn 2 dùng lại đúng session + tài khoản → Đoạn 3 hứng clip + bản gộp
→ trích clip sửa Đoạn 3 tạo v2 → lượt bị ngắt + đọc lại từ chat không gửi lại.
"""
from __future__ import annotations

import struct
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.ai.muse.service import SessionTurnResult
from app.muse_studio import planner, router as studio_router, service, store

PLAN = "\n\n".join(
    ["=== BIBLE ===\nNhân vật: Mèo Trắng (trái), Mèo Vàng (phải).\n=== END BIBLE ==="]
    + [f"=== SEGMENT {i} | 10s | Cảnh {i} ===\nThời lượng: 10 giây.\n[00–10s] Mèo nói “xin chào”.\n=== END SEGMENT {i} ==="
       for i in (1, 2, 3)]
)


def _mp4(path, seconds):
    mvhd = bytes(4) + struct.pack(">IIII", 0, 0, 1000, int(seconds * 1000)) + bytes(80)
    moov = struct.pack(">I4s", 16 + len(mvhd), b"moov") + struct.pack(">I4s", 8 + len(mvhd), b"mvhd") + mvhd
    path.write_bytes(struct.pack(">I4s", 12, b"ftyp") + b"isom" + moov)


class FakeMuse:
    """Thay muse_service: ghi lại mọi lượt gửi / đọc lại."""

    def __init__(self, tmp_path):
        self.tmp = tmp_path
        self.accounts = {"acc_1": {"id": "acc_1", "label": "Muse chính", "status": "active"},
                         "acc_2": {"id": "acc_2", "label": "Muse phụ", "status": "active"}}
        self.sends: list[dict] = []
        self.syncs: list[dict] = []
        self.next_send = None  # callable(kwargs, on_dispatch) -> SessionTurnResult
        self.next_sync = None
        self.seq = 10

    def get_store(self):
        return SimpleNamespace(get_account=lambda aid: self.accounts.get(aid))

    def video(self, name, seconds, msg):
        self.seq += 1
        p = self.tmp / name
        _mp4(p, seconds)
        return {"local_path": str(p), "filename": name, "sandbox_path": f"sandbox://workspace/{name}",
                "seq": self.seq, "message_id": msg, "label": "", "file_size": p.stat().st_size}

    def send_session_turn(self, account_id, session_id, prompt, **kw):
        call = {"account_id": account_id, "session_id": session_id, "prompt": prompt, **kw}
        self.sends.append(call)
        baseline = self.seq
        sid = session_id or ("sess-1" if account_id == "acc_1" else f"sess-{account_id}")
        kw["on_dispatch"]({"account": account_id, "session": sid, "baseline": baseline})
        return self.next_send(call, sid, baseline)

    def sync_session_turn(self, account_id, session_id, after_seq, **kw):
        self.syncs.append({"account_id": account_id, "session_id": session_id, "after": after_seq, **kw})
        return self.next_sync(after_seq)


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "PROJECTS_DIR", tmp_path / "projects")
    monkeypatch.setattr(store, "REFS_DIR", tmp_path / "refs")
    fake = FakeMuse(tmp_path)
    monkeypatch.setattr(service, "_muse", lambda: fake)
    monkeypatch.setattr(service, "_spawn", lambda target, name: target())
    monkeypatch.setattr(planner, "_client", lambda: SimpleNamespace(
        chat_text=lambda prompt, **kw: (PLAN, "gpt@x"), text_pool_status=lambda: {"total": 1, "free": 1}))
    service._ACTIVE.clear()
    service._PROGRESS.clear()
    app = FastAPI()
    app.include_router(studio_router.router)
    return SimpleNamespace(client=TestClient(app), fake=fake, tmp=tmp_path)


def _ok(resp, code=200):
    assert resp.status_code == code, resp.text
    return resp.json()


def _result(sid, baseline, files=(), replies=(), **kw):
    files = list(files)
    last = max([f["seq"] for f in files] + [r["seq"] for r in replies] + [baseline])
    return SessionTurnResult(ok=True, account_id="acc_1", session_id=sid, baseline_seq=baseline, last_seq=last,
                             sent=True, files=files, reply_items=list(replies), **kw)


def test_full_lifecycle(env):
    c, fake = env.client, env.fake
    p = _ok(c.post("/api/muse-studio/projects", json={"title": "Chuyện 2 con mèo", "account_id": "acc_1"}))
    pid = p["id"]
    assert p["muse_binding"] == {"account_id": "acc_1", "account_label": "Muse chính", "session_id": None,
                                 "session_title": "", "last_synced_seq": 0}

    # ảnh tham chiếu dự án
    ref = _ok(c.post(f"/api/muse-studio/projects/{pid}/refs/upload", files={"file": ("meo.png", b"png", "image/png")}))
    assert ref["preview_url"].startswith("/api/muse-studio/refs/") and c.get(ref["preview_url"]).status_code == 200
    _ok(c.patch(f"/api/muse-studio/projects/{pid}", json={"reference_media": [ref], "idea": "Hai con mèo than áp lực"}))

    # GPT lên kịch bản
    planned = _ok(c.post(f"/api/muse-studio/projects/{pid}/plan", json={"target_segments": 3}))
    segs = planned["project"]["segments"]
    assert planned["project"]["bible"].startswith("Nhân vật") and [s["index"] for s in segs] == [1, 2, 3]

    # Đoạn 1: tạo Side Chat, tự đính ảnh tham chiếu
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("s1.mp4", 10.1, "m-1")],
                                                     [{"seq": fake.seq + 1, "message_id": "r-1", "text": "Xong đoạn 1"}])
    r = _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[0]["id"]}), 202)
    assert fake.sends[0]["session_id"] is None and fake.sends[0]["media_paths"] == [ref["path"]]
    assert fake.sends[0]["prompt"].startswith("Thời lượng: 10 giây.")
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    assert p["muse_binding"]["session_id"] == "sess-1"
    turn1 = next(t for t in p["turns"] if t["id"] == r["turn_id"])
    assert turn1["status"] == "done" and turn1["sent"] and turn1["replies"][0]["text"] == "Xong đoạn 1"
    s1 = p["segments"][0]
    assert len(s1["versions"]) == 1 and s1["versions"][0]["duration_sec"] == 10.1 and s1["active_version_id"]
    assert s1["versions"][0]["preview_url"] == "/api/ai/muse/stream?file=s1.mp4"

    # Đoạn 2: cùng session + tài khoản, KHÔNG đính lại ảnh tham chiếu
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("s2.mp4", 10.0, "m-2")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[1]["id"]}), 202)
    assert fake.sends[1]["session_id"] == "sess-1" and fake.sends[1]["account_id"] == "acc_1"
    assert fake.sends[1]["media_paths"] == []

    # Đoạn 3: Muse trả clip 10 s rồi bản gộp 30 s kèm 2 nhận xét
    def seg3(call, sid, base):
        v1 = fake.video("s3.mp4", 10.0, "m-3")
        r1 = {"seq": fake.seq, "message_id": "r-3a", "text": "Đoạn 3 xong — mình ráp luôn bản hoàn chỉnh."}
        v2 = fake.video("full.mp4", 30.2, "m-4")
        r2 = {"seq": fake.seq, "message_id": "r-3b", "text": "Ánh sáng đoạn này hơi sáng hơn."}
        return _result(sid, base, [v1, v2], [r1, r2])

    fake.next_send = seg3
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[2]["id"]}), 202)
    settle = fake.sends[2]["adaptive_settle"]
    assert settle(SimpleNamespace(resources=[], reply_texts=[])) == service.SETTLE_FIRST
    assert settle(SimpleNamespace(resources=[], reply_texts=["mình ráp luôn bản hoàn chỉnh"])) == service.SETTLE_LONG
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    s3 = p["segments"][2]
    assert [v["filename"] for v in s3["versions"]] == ["s3.mp4"]
    assert [(m["filename"], m["duration_sec"]) for m in p["merged_videos"]] == [("full.mp4", 30.2)]
    assert p["merged_videos"][0]["label"] == "Bản gộp sau Đoạn 3"
    t3 = p["turns"][-1]
    assert [o["role"] for o in t3["outputs"]] == ["segment", "merged"] and len(t3["replies"]) == 2
    clip_msg = s3["versions"][0]["message_id"]

    # Trích clip Đoạn 3 để sửa -> v2
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("s3_v2.mp4", 10.2, "m-5")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={
        "kind": "edit", "prompt": "Ánh sáng hoàng hôn ấm hơn", "in_reply_to_message_id": clip_msg,
        "target_segment_id": segs[2]["id"], "in_reply_to_label": "Đoạn 3 · v1"}), 202)
    assert fake.sends[3]["in_reply_to"] == "m-3" and fake.sends[3]["session_id"] == "sess-1"
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    s3 = p["segments"][2]
    assert [v["version"] for v in s3["versions"]] == [1, 2] and s3["active_version_id"] == s3["versions"][1]["id"]

    # Lượt bị rớt sau khi đã gửi -> interrupted; đọc lại từ chat KHÔNG gửi thêm
    def dropped(call, sid, base):
        return SessionTurnResult(ok=False, account_id="acc_1", session_id=sid, baseline_seq=base, last_seq=base,
                                 sent=True, error="Mất kết nối… Prompt ĐÃ được gửi")

    fake.next_send = dropped
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "Ráp lại cả 3 đoạn"}), 202)
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    lost = p["turns"][-1]
    assert lost["status"] == "interrupted" and lost["sent"]
    sends_before = len(fake.sends)
    fake.next_sync = lambda after: _result("sess-1", after, [fake.video("full2.mp4", 31.0, "m-6")],
                                           [{"seq": fake.seq, "message_id": "r-6", "text": "Bản ráp mới đây"}])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/sync-chat", json={}), 202)
    assert len(fake.sends) == sends_before and fake.syncs[0]["after"] == lost["baseline_seq"]
    assert fake.syncs[0]["account_id"] == "acc_1" and fake.syncs[0]["session_id"] == "sess-1"
    assert "sandbox://workspace/full.mp4" in fake.syncs[0]["known_sandbox_paths"]
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    lost = p["turns"][-1]
    assert lost["status"] == "done" and lost["replies"][0]["text"] == "Bản ráp mới đây"
    assert [m["filename"] for m in p["merged_videos"]] == ["full.mp4", "full2.mp4"]

    # Đổi phân loại thủ công: bản gộp -> clip của Đoạn 1
    out_id = lost["outputs"][0]["id"]
    p = _ok(c.patch(f"/api/muse-studio/projects/{pid}/outputs/{out_id}", json={"role": "segment", "segment_id": segs[0]["id"]}))
    assert [m["filename"] for m in p["merged_videos"]] == ["full.mp4"]
    assert p["segments"][0]["active_version_id"] == out_id and len(p["segments"][0]["versions"]) == 2

    # Lên lại kịch bản khi đã có video -> phải xác nhận
    assert c.post(f"/api/muse-studio/projects/{pid}/plan", json={}).status_code == 409


def test_guards(env):
    c, fake = env.client, env.fake
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "A"}))["id"]
    # chưa gắn tài khoản
    r = c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"})
    assert r.status_code == 400 and "chưa gắn tài khoản" in r.json()["detail"]
    _ok(c.patch(f"/api/muse-studio/projects/{pid}", json={"account_id": "acc_2"}))
    # tài khoản hết phiên
    fake.accounts["acc_2"]["status"] = "error"
    r = c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"})
    assert r.status_code == 401 and "hết phiên" in r.json()["detail"]
    fake.accounts["acc_2"]["status"] = "active"
    # đang bận
    service._ACTIVE[pid] = "turn_x"
    r = c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"})
    assert r.status_code == 409
    service._ACTIVE.clear()
    # tài khoản bị xóa
    del fake.accounts["acc_2"]
    r = c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"})
    assert r.status_code == 400 and "bị xóa" in r.json()["detail"]
    assert fake.sends == []
    # chưa có Side Chat thì chưa đọc lại được
    assert c.post(f"/api/muse-studio/projects/{pid}/sync-chat", json={}).status_code == 400
    # đặt lại phiên cần xác nhận
    assert c.post(f"/api/muse-studio/projects/{pid}/reset-session", json={}).status_code == 400
    p = _ok(c.post(f"/api/muse-studio/projects/{pid}/reset-session", json={"confirm": True, "account_id": "acc_1"}))
    assert p["muse_binding"]["account_id"] == "acc_1" and p["muse_binding"]["account_label"] == "Muse chính"


def test_error_before_send_is_not_marked_sent(env):
    c, fake = env.client, env.fake
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "A", "account_id": "acc_1"}))["id"]

    def refuse(account_id, session_id, prompt, **kw):
        fake.sends.append({})
        return SessionTurnResult(ok=False, account_id=account_id, sent=False, error="Không kết nối được Muse: x")

    fake.send_session_turn = refuse
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"}), 202)
    t = _ok(c.get(f"/api/muse-studio/projects/{pid}"))["turns"][0]
    assert t["status"] == "error" and not t["sent"] and "kết nối" in t["error"]
    # lượt lỗi trước khi gửi không chặn lượt sau
    assert service._ACTIVE == {}


def test_restart_marks_waiting_turn_interrupted(env):
    c = env.client
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "A", "account_id": "acc_1"}))["id"]
    from app.muse_studio.schemas import StudioTurn

    store.update(pid, lambda p: p.turns.append(StudioTurn(id="turn_old", status="waiting", sent=True, baseline_seq=4)))
    service.startup()
    t = _ok(c.get(f"/api/muse-studio/projects/{pid}"))["turns"][0]
    assert t["status"] == "interrupted" and "Đọc lại kết quả từ chat" in t["error"]


def test_adaptive_settle_rules():
    first = service.adaptive_settle_for(True)
    later = service.adaptive_settle_for(False)
    merge_req = service.adaptive_settle_for(False, prompt="ghép giúp tôi đoạn 1 và 2")
    vid = {"path": "sandbox://workspace/a.mp4"}
    assert first(SimpleNamespace(resources=[vid], reply_texts=["Đây là đoạn 1"])) == service.SETTLE_FIRST
    assert first(SimpleNamespace(resources=[vid], reply_texts=["mình ráp luôn bản full"])) == service.SETTLE_LONG
    # Đoạn sau KHÔNG nhắc ráp/gộp -> không chờ oan 55s
    assert later(SimpleNamespace(resources=[vid], reply_texts=["Xong đoạn 2 rồi nè"])) == service.SETTLE_FIRST
    assert later(SimpleNamespace(resources=[vid], reply_texts=["Đang ráp bản hoàn chỉnh"])) == service.SETTLE_LONG
    assert merge_req(SimpleNamespace(resources=[vid], reply_texts=[])) == service.SETTLE_LONG
    assert later(SimpleNamespace(resources=[vid, {"path": "sandbox://workspace/b.mp4"}], reply_texts=[])) == service.SETTLE_AFTER_TWO_VIDEOS


def test_chat_expect_video_detection_and_live_replies_in_view(env):
    c, fake = env.client, env.fake
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "Chat nhanh", "account_id": "acc_1"}))["id"]
    live_snapshot = {}

    def on_hi(call, sid, base):
        # Trong lúc lượt đang chờ, on_replies đẩy tin vào RAM -> get_project phải trả luôn bong bóng Muse
        call["on_replies"]([{"seq": base + 1, "message_id": "m-live", "text": "Hi! Mình đây 👋"}])
        live_snapshot["view"] = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
        return _result(sid, base, [], [{"seq": base + 1, "message_id": "m-live", "text": "Hi! Mình đây 👋"}])

    fake.next_send = on_hi
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "hi"}), 202)
    assert fake.sends[0]["expect_video"] is False
    live_turn = live_snapshot["view"]["turns"][0]
    assert live_turn["status"] == "waiting"
    assert [r["text"] for r in live_turn["replies"]] == ["Hi! Mình đây 👋"]
    assert "replies" not in (live_snapshot["view"]["active_progress"] or {})

    # Chat yêu cầu ghép video -> expect_video=True
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("m.mp4", 20.0, "m-2")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "ghép giúp tôi đoạn 1 và 2"}), 202)
    assert fake.sends[1]["expect_video"] is True


def test_rotate_accounts_keeps_one_side_chat_per_account(env):
    """Đổi tài khoản trong một dự án: tài khoản mới -> chat mới (kèm ảnh tham chiếu + Hồ sơ khóa), quay lại tài khoản
    cũ -> dùng tiếp chat cũ. Đọc lại / trích clip luôn theo đúng chat của lượt (seq chỉ so được trong một chat)."""
    c, fake = env.client, env.fake
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "Xoay", "account_id": "acc_1"}))["id"]
    ref = _ok(c.post(f"/api/muse-studio/projects/{pid}/refs/upload", files={"file": ("meo.png", b"png", "image/png")}))
    _ok(c.patch(f"/api/muse-studio/projects/{pid}", json={"reference_media": [ref], "idea": "Hai con mèo"}))
    segs = _ok(c.post(f"/api/muse-studio/projects/{pid}/plan", json={"target_segments": 3}))["project"]["segments"]

    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("a1.mp4", 10.0, "m-a1")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[0]["id"]}), 202)
    clip_acc1 = _ok(c.get(f"/api/muse-studio/projects/{pid}"))["segments"][0]["versions"][0]["message_id"]

    # Sang tài khoản 2: chat mới; chat của tài khoản 1 được cất lại
    p = _ok(c.patch(f"/api/muse-studio/projects/{pid}", json={"account_id": "acc_2"}))
    assert p["muse_binding"]["account_id"] == "acc_2" and p["muse_binding"]["session_id"] is None
    assert [(x["account_id"], x["session_id"]) for x in p["muse_sessions"]] == [("acc_1", "sess-1")]
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("b2.mp4", 10.0, "m-b2")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[1]["id"]}), 202)
    sent = fake.sends[-1]
    assert sent["account_id"] == "acc_2" and sent["session_id"] is None
    assert sent["media_paths"] == [ref["path"]]  # chat mới: gửi lại ảnh tham chiếu
    assert sent["prompt"].startswith("HỒ SƠ KHÓA") and "Mèo Trắng" in sent["prompt"]  # và Hồ sơ khóa
    assert sent["prompt"].rstrip().endswith(segs[1]["prompt"].rstrip())
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    t1, t2 = p["turns"]
    assert (t1["account_id"], t1["session_id"]) == ("acc_1", "sess-1")
    assert (t2["account_id"], t2["account_label"], t2["session_id"]) == ("acc_2", "Muse phụ", "sess-acc_2")
    assert c.get("/api/muse-studio/projects").json()["projects"][0]["session_count"] == 2

    # Trích clip của chat tài khoản 1 khi đang ở tài khoản 2 -> chặn (message_id không có trong chat này)
    r = c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={
        "kind": "edit", "prompt": "sửa", "in_reply_to_message_id": clip_acc1, "target_segment_id": segs[0]["id"]})
    assert r.status_code == 409 and "Muse chính" in r.json()["detail"]
    n_sends = len(fake.sends)

    # Quay lại tài khoản 1: dùng tiếp sess-1, không gửi lại ảnh / Hồ sơ khóa
    p = _ok(c.patch(f"/api/muse-studio/projects/{pid}", json={"account_id": "acc_1"}))
    assert p["muse_binding"]["session_id"] == "sess-1" and p["muse_binding"]["account_label"] == "Muse chính"
    assert [(x["account_id"], x["session_id"]) for x in p["muse_sessions"]] == [("acc_2", "sess-acc_2")]
    fake.next_send = lambda call, sid, base: _result(sid, base, [fake.video("a3.mp4", 10.0, "m-a3")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "segment", "segment_id": segs[2]["id"]}), 202)
    sent = fake.sends[-1]
    assert len(fake.sends) == n_sends + 1
    assert (sent["account_id"], sent["session_id"], sent["media_paths"]) == ("acc_1", "sess-1", [])
    assert not sent["prompt"].startswith("HỒ SƠ KHÓA")
    assert sent["adaptive_settle"](SimpleNamespace(resources=[], reply_texts=[])) == service.SETTLE_FIRST
    assert sent["adaptive_settle"](SimpleNamespace(resources=[], reply_texts=["mình ráp bản full"])) == service.SETTLE_LONG

    # Đọc lại lượt của tài khoản 2 (đang ở tài khoản 1): đọc đúng chat acc_2; video về gắn vào lượt acc_2 dù seq
    # lớn hơn baseline của lượt acc_1 mới nhất
    fake.next_sync = lambda after: _result("sess-acc_2", after, [fake.video("b2_late.mp4", 10.0, "m-b2b")])
    _ok(c.post(f"/api/muse-studio/projects/{pid}/sync-chat", json={"turn_id": t2["id"]}), 202)
    assert (fake.syncs[-1]["account_id"], fake.syncs[-1]["session_id"]) == ("acc_2", "sess-acc_2")
    assert len(fake.sends) == n_sends + 1  # đọc lại không gửi gì
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    t2, t3 = p["turns"][1], p["turns"][2]
    assert [o["filename"] for o in t2["outputs"]] == ["b2.mp4", "b2_late.mp4"]
    assert [o["filename"] for o in t3["outputs"]] == ["a3.mp4"]

    # Đang chạy một lượt thì không đổi tài khoản
    service._ACTIVE[pid] = "turn_x"
    assert c.patch(f"/api/muse-studio/projects/{pid}", json={"account_id": "acc_2"}).status_code == 409
    service._ACTIVE.clear()

    # "Đặt lại phiên" chỉ bỏ chat của tài khoản đang dùng; chat acc_2 vẫn nhớ
    p = _ok(c.post(f"/api/muse-studio/projects/{pid}/reset-session", json={"confirm": True}))
    assert p["muse_binding"]["account_id"] == "acc_1" and p["muse_binding"]["session_id"] is None
    assert [(x["account_id"], x["session_id"]) for x in p["muse_sessions"]] == [("acc_2", "sess-acc_2")]


def test_legacy_project_turns_get_the_bound_session():
    from app.muse_studio.schemas import MuseStudioProject

    p = MuseStudioProject.model_validate({
        "id": "ms_00000001", "title": "Cũ",
        "muse_binding": {"account_id": "acc_1", "account_label": "Muse chính", "session_id": "sess-old"},
        "turns": [{"id": "t1", "sent": True, "status": "done"}, {"id": "t2", "sent": False, "status": "error"}],
    })
    assert (p.turns[0].session_id, p.turns[0].account_id) == ("sess-old", "acc_1")
    assert p.turns[1].session_id is None


def test_active_jobs_endpoint_lists_running_projects(env):
    c = env.client
    assert _ok(c.get("/api/muse-studio/active")) == {"jobs": []}
    service._claim("ms_aaaaaaaa", "turn_1")
    try:
        jobs = _ok(c.get("/api/muse-studio/active"))["jobs"]
        assert [(j["project_id"], j["job"]) for j in jobs] == [("ms_aaaaaaaa", "turn_1")]
    finally:
        service._release("ms_aaaaaaaa")


def test_chat_multi_outputs_image_audio_file_card_and_use_as_ref(env):
    c, fake = env.client, env.fake
    pid = _ok(c.post("/api/muse-studio/projects", json={"title": "Đa đầu ra", "account_id": "acc_1"}))["id"]

    # Đính kèm tài liệu .srt và âm thanh .mp3 vào chat đều hợp lệ
    up_srt = _ok(c.post(f"/api/muse-studio/projects/{pid}/refs/upload", files={"file": ("sub.srt", b"1\n00:00:00,000 --> 00:00:02,000\nHi\n", "text/plain")}))
    assert up_srt["type"] == "file"
    up_mp3 = _ok(c.post(f"/api/muse-studio/projects/{pid}/refs/upload", files={"file": ("voice.mp3", b"ID3", "audio/mpeg")}))
    assert up_mp3["type"] == "audio"

    # Tạo ảnh trong chat: want_kinds={"image"}, lưu asset không đè vào merged_videos/segments, hứng luôn audio/file/card/options
    img_path = env.tmp / "dog.webp"
    img_path.write_bytes(b"RIFFwebp")
    aud_path = env.tmp / "bark.mp3"
    aud_path.write_bytes(b"ID3mp3")
    doc_path = env.tmp / "script.md"
    doc_path.write_text("# Script", encoding="utf-8")

    def on_img(call, sid, base):
        return _result(
            sid, base,
            files=[
                {"local_path": str(img_path), "filename": "dog.webp", "sandbox_path": "sandbox://workspace/dog.webp",
                 "seq": base + 2, "message_id": "m-img", "label": "Ảnh dog", "file_size": 8,
                 "media_kind": "image", "mime": "image/webp", "preview_url": "/api/ai/muse/output?file=dog.webp"},
                {"local_path": str(aud_path), "filename": "bark.mp3", "sandbox_path": "sandbox://workspace/bark.mp3",
                 "seq": base + 3, "message_id": "m-aud", "label": "bark.mp3", "file_size": 6,
                 "media_kind": "audio", "mime": "audio/mpeg", "preview_url": "/api/ai/muse/file?file=bark.mp3"},
                {"local_path": str(doc_path), "filename": "script.md", "sandbox_path": "sandbox://workspace/script.md",
                 "seq": base + 4, "message_id": "m-doc", "label": "script.md", "file_size": 8,
                 "media_kind": "file", "mime": "text/markdown", "preview_url": "/api/ai/muse/file?file=script.md"},
            ],
            replies=[{"seq": base + 1, "message_id": "m-r", "text": "Đây nè 🐶", "options": ["Đổi nền thành công viên"]}],
            cards=[{"id": "c1", "kind": "external_link", "title": "Xem thêm", "subtitle": "Tài liệu", "url": "https://example.com", "status": None, "seq": base + 5, "message_id": "m-c"}],
        )

    fake.next_send = on_img
    _ok(c.post(f"/api/muse-studio/projects/{pid}/send-turn", json={"kind": "chat", "prompt": "tạo 1 ảnh dog"}), 202)
    assert fake.sends[0]["want_kinds"] == {"image"}
    p = _ok(c.get(f"/api/muse-studio/projects/{pid}"))
    assert p["merged_videos"] == []  # ảnh/audio/file không bị lẫn vào thanh video
    t = p["turns"][0]
    assert [o["media_kind"] for o in t["outputs"]] == ["image", "audio", "file"]
    assert all(o["role"] == "asset" for o in t["outputs"])
    assert t["replies"][0]["options"] == ["Đổi nền thành công viên"]
    assert len(t["cards"]) == 1 and t["cards"][0]["url"] == "https://example.com"

    # Không cho gắn ảnh vào Đoạn / Bản gộp video
    img_out_id = t["outputs"][0]["id"]
    assert c.patch(f"/api/muse-studio/projects/{pid}/outputs/{img_out_id}", json={"role": "merged"}).status_code == 400

    # Đưa ảnh Muse tạo vào kho ảnh tham chiếu dự án (1 click, không trùng nếu bấm 2 lần)
    p2 = _ok(c.post(f"/api/muse-studio/projects/{pid}/outputs/{img_out_id}/use-as-ref"))
    assert len(p2["reference_media"]) == 1 and p2["reference_media"][0]["type"] == "image"
    p3 = _ok(c.post(f"/api/muse-studio/projects/{pid}/outputs/{img_out_id}/use-as-ref"))
    assert len(p3["reference_media"]) == 1
