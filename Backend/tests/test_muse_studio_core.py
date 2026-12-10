"""Muse Studio — lõi giao thức: trích dẫn (in_reply_to), seq/message_id, adaptive settle, Side Chat cố định,
đo thời lượng MP4 và phân loại clip đoạn / bản gộp. Không gọi mạng."""
from __future__ import annotations

import struct

import pytest

from app.ai.muse import gateway as g
from app.muse_studio.media_meta import classify_muse_outputs, has_merged_hint, read_mp4_duration


def _msg(seq, mid, text="", name="message.assistant", status="completed", data=None):
    return {"seq": seq, "event_name": name,
            "payload": {"display_text": text, "status": status, "data": data or {}, "message_id": mid}}


def _video(seq, mid, path):
    return _msg(seq, mid, name="delta.presentation", status=None, data={"videos": [{"path": path, "mime": "video/mp4"}]})


# --------------------------------------------------------------------------- gateway


def test_send_items_adds_in_reply_to_only_when_given():
    gw = g.MuseGateway.__new__(g.MuseGateway)
    calls = []
    gw.open = lambda method, body=None, query=None, route=None: calls.append((method, body)) or 7
    gw.send_items([{"type": "text", "text": "sửa ánh sáng"}], "node", "sess-1", in_reply_to="assistant-msg-9")
    gw.send_items([{"type": "text", "text": "x"}], "node", "sess-1")
    assert calls[0][0] == "chat.stream"
    assert calls[0][1]["in_reply_to"] == "assistant-msg-9" and calls[0][1]["session_id"] == "sess-1"
    assert "in_reply_to" not in calls[1][1]


def test_collect_events_keeps_seq_and_message_id_per_video_and_reply():
    v1, v2 = "sandbox://workspace/imagine_media/seg3.mp4", "sandbox://workspace/imagine_media/full.mp4"
    evs = [
        _msg(36, "u-1", "Đoạn 3…", name="message.user", status=None),
        _msg(37, "a-1", "Đoạn 3 xong rồi — mình ráp luôn bản hoàn chỉnh."),
        _video(38, "a-2", v1),
        _msg(39, "a-3", "Ánh sáng đoạn này hơi sáng hơn."),
        _video(40, "a-4", v2),
        _msg(30, "old", "cũ"),
    ]
    r = g.collect_events(evs, 35, g.ChatResult(session_id="s", baseline_seq=35))
    assert r.last_seq == 40
    assert [(x["path"], x["seq"], x["message_id"]) for x in r.resources] == [(v1, 38, "a-2"), (v2, 40, "a-4")]
    assert [(x["seq"], x["message_id"]) for x in r.reply_items] == [(37, "a-1"), (39, "a-3")]
    assert r.reply_text == "Ánh sáng đoạn này hơi sáng hơn."


def _merge_timeline(clock):
    first = [_msg(11, "a1", "Đoạn 3 xong, mình đang ráp bản hoàn chỉnh"), _video(12, "a2", "sandbox://workspace/a.mp4")]

    class GW:
        def history(self, session_id=None, limit=20):
            # bản gộp tới ở giây thứ 40 — settle cố định 20 s sẽ chốt trước khi nó tới
            late = [_video(13, "a3", "sandbox://workspace/full.mp4")] if clock[0] >= 40 else []
            return first + late

    return GW()


def test_wait_for_result_adaptive_settle_catches_late_merged_video(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(g.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s))
    monkeypatch.setattr(g.time, "time", lambda: clock[0])

    fixed = g.wait_for_result(_merge_timeline(clock), "s", 10, want={"video"}, timeout=600, settle=20, poll=5)
    assert [r["path"] for r in fixed.resources] == ["sandbox://workspace/a.mp4"]  # hành vi cũ: bỏ sót

    clock[0] = 0.0
    res = g.wait_for_result(_merge_timeline(clock), "s", 10, want={"video"}, timeout=600, settle=20, poll=5,
                            adaptive_settle=lambda r: 55 if "ráp" in r.reply_text else 20)
    assert [r["path"] for r in res.resources] == ["sandbox://workspace/a.mp4", "sandbox://workspace/full.mp4"]


# --------------------------------------------------------------------------- service: Side Chat cố định


class _GW:
    instances: list = []

    def __init__(self):
        self.cookies, self.viewer_id = "hatch_sess=x", "111"
        self.sent = []
        _GW.instances.append(self)

    def start_session(self, title=None):
        return "sess-1"

    def history(self, session_id=None, limit=20):
        return [{"seq": 5}]

    def attachment_items(self, paths):
        return [{"type": "image", "path": p} for p in paths]

    def send_items(self, items, node_id, session_id=None, in_reply_to=None):
        self.sent.append((items, session_id, in_reply_to))
        return 1

    def download(self, ref, dest, timeout=600):
        with open(dest, "wb") as fh:
            fh.write(b"mp4")
        return 3

    def close(self):
        pass


def _all_sent():
    return [s for gw in _GW.instances for s in gw.sent]


def _studio_svc(tmp_path, monkeypatch, gw_cls=_GW):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    acc = store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    store.add_account(viewer_id="222", cookies="hatch_sess=y", ua="UA", partition=str(tmp_path / "q"), cdp_port=9301)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 600})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)
    monkeypatch.setattr(svc_mod.time, "sleep", lambda s: None)
    _GW.instances = []
    connected: list = []
    monkeypatch.setattr(svc, "_connect", lambda a: connected.append(a["id"]) or gw_cls())
    return svc_mod, svc, acc, connected


def test_send_session_turn_creates_side_chat_records_receipt_before_send_and_never_resends(tmp_path, monkeypatch):
    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch)
    order = []
    waits = {"n": 0}

    def adaptive(result):
        return 20

    def fake_wait(gw, session_id, baseline, **kw):
        waits["n"] += 1
        if waits["n"] == 1:
            raise ConnectionError("ws closed")  # rớt mạng lúc đang chờ
        assert kw["adaptive_settle"] is adaptive
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, last_seq=9)
        r.reply_items = [{"seq": 6, "message_id": "a-1", "text": "Xong đoạn 1"}]
        r.resources = [{"path": "sandbox://workspace/s1.mp4", "mime": "video/mp4", "seq": 7, "message_id": "a-2"},
                       {"path": "sandbox://workspace/old.mp4", "mime": "video/mp4", "seq": 8, "message_id": "a-x"},
                       {"path": "sandbox://workspace/full.mp4", "mime": "video/mp4", "seq": 9, "message_id": "a-3"}]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    ref = tmp_path / "meo.png"
    ref.write_bytes(b"x")
    res = svc.send_session_turn(
        acc["id"], None, "Đoạn 1", media_paths=[str(ref)], chat_title="CreatorFlow · Mèo", file_prefix="ms_a1_seg1",
        adaptive_settle=adaptive, on_dispatch=lambda rec: order.append((rec, len(_all_sent()))),
        known_sandbox_paths={"sandbox://workspace/old.mp4"},
    )
    assert res.ok and res.sent and not res.error, res.error
    assert res.session_id == "sess-1" and res.baseline_seq == 5 and res.last_seq == 9
    assert order == [({"account": acc["id"], "session": "sess-1", "baseline": 5}, 0)]  # biên nhận TRƯỚC khi gửi
    sent = _all_sent()
    assert len(sent) == 1 and sent[0][1] == "sess-1" and sent[0][2] is None  # chỉ gửi 1 lần dù đã kết nối lại
    assert sent[0][0][0] == {"type": "text", "text": "Đoạn 1"} and sent[0][0][1]["type"] == "image"
    assert set(connected) == {acc["id"]} and len(connected) == 2  # kết nối lại vẫn đúng tài khoản ghim
    assert [f["sandbox_path"] for f in res.files] == ["sandbox://workspace/s1.mp4", "sandbox://workspace/full.mp4"]
    assert [f["message_id"] for f in res.files] == ["a-2", "a-3"]
    assert all(f["filename"].startswith("ms_a1_seg1_") and (tmp_path / f["filename"]).is_file() for f in res.files)
    assert res.reply_items[0]["text"] == "Xong đoạn 1"


def test_send_session_turn_reuses_session_and_passes_in_reply_to(tmp_path, monkeypatch):
    class GW(_GW):
        def start_session(self, title=None):
            raise AssertionError("đã có Side Chat thì không tạo chat mới")

    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch, GW)
    monkeypatch.setattr(svc_mod, "wait_for_result",
                        lambda gw, sid, base, **kw: g.ChatResult(session_id=sid, baseline_seq=base, last_seq=base))
    res = svc.send_session_turn(acc["id"], "sess-fixed", "sửa ánh sáng", in_reply_to="a-2")
    assert res.ok and res.session_id == "sess-fixed"
    assert _all_sent() == [([{"type": "text", "text": "sửa ánh sáng"}], "sess-fixed", "a-2")]


def test_send_session_turn_requires_explicit_existing_account(tmp_path, monkeypatch):
    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch)
    res = svc.send_session_turn("", None, "x")
    assert not res.ok and "chưa gắn tài khoản" in res.error
    res = svc.send_session_turn("khong-ton-tai", "sess", "x")
    assert not res.ok and "Không tìm thấy tài khoản" in res.error
    assert connected == []  # không tự xoay sang tài khoản khác


def test_send_session_turn_dispatch_failure_does_not_send(tmp_path, monkeypatch):
    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch)

    def boom(rec):
        raise RuntimeError("không ghi được biên nhận")

    res = svc.send_session_turn(acc["id"], "sess", "x", on_dispatch=boom)
    assert not res.ok and not res.sent and "biên nhận" in res.error
    assert _all_sent() == []


def test_send_session_turn_timeout_keeps_sent_flag_and_asks_to_sync(tmp_path, monkeypatch):
    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch)

    def fake_wait(gw, sid, base, **kw):
        r = g.ChatResult(session_id=sid, baseline_seq=base, last_seq=base)
        r.timed_out = True
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    res = svc.send_session_turn(acc["id"], "sess", "x")
    assert res.sent and res.timed_out and "Đọc lại kết quả từ chat" in res.error
    assert len(_all_sent()) == 1


def test_sync_session_turn_reads_history_downloads_missing_and_never_sends(tmp_path, monkeypatch):
    v_old, v_new = "sandbox://workspace/s1.mp4", "sandbox://workspace/full.mp4"

    class GW(_GW):
        def history(self, session_id=None, limit=20):
            assert session_id == "sess-1" and limit == svc_mod.SYNC_HISTORY_LIMIT
            return [_video(7, "a-2", v_old), _msg(8, "a-3", "Bản gộp đây"), _video(9, "a-4", v_new)]

        def start_session(self, title=None):
            raise AssertionError("đọc lại không được tạo chat")

    svc_mod, svc, acc, connected = _studio_svc(tmp_path, monkeypatch, GW)
    res = svc.sync_session_turn(acc["id"], "sess-1", 6, known_sandbox_paths={v_old}, file_prefix="ms_a1")
    assert res.ok and not res.sent and res.last_seq == 9
    assert [f["sandbox_path"] for f in res.files] == [v_new] and res.files[0]["message_id"] == "a-4"
    assert [r["text"] for r in res.reply_items] == ["Bản gộp đây"]
    assert _all_sent() == []


# --------------------------------------------------------------------------- đo thời lượng MP4


def _box(kind: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), kind) + payload


def _mvhd(version: int, timescale: int, duration: int) -> bytes:
    if version == 1:
        body = bytes([1, 0, 0, 0]) + struct.pack(">QQIQ", 0, 0, timescale, duration)
    else:
        body = bytes([0, 0, 0, 0]) + struct.pack(">IIII", 0, 0, timescale, duration)
    return _box(b"mvhd", body + b"\x00" * 80)


def test_read_mp4_duration_mvhd_v0_and_v1_with_moov_at_end(tmp_path, monkeypatch):
    from app.muse_studio import media_meta

    monkeypatch.setattr(media_meta, "_ffmpeg_duration", lambda p: (_ for _ in ()).throw(AssertionError("không cần ffmpeg")))
    v0 = tmp_path / "v0.mp4"
    v0.write_bytes(_box(b"ftyp", b"isom" + b"\x00" * 8) + _box(b"moov", _mvhd(0, 1000, 10100)))
    assert read_mp4_duration(v0) == 10.1

    v1 = tmp_path / "v1.mp4"  # mdat trước moov (faststart tắt) + largesize
    mdat = struct.pack(">I4sQ", 1, b"mdat", 16 + 64) + b"\x00" * 64
    v1.write_bytes(_box(b"ftyp", b"isom") + mdat + _box(b"moov", _box(b"trak", b"") + _mvhd(1, 90000, 2718000)))
    assert read_mp4_duration(v1) == 30.2


def test_read_mp4_duration_falls_back_to_ffmpeg_then_none(tmp_path, monkeypatch):
    from app.muse_studio import media_meta

    bad = tmp_path / "bad.mp4"
    bad.write_bytes(b"not an mp4 at all")
    monkeypatch.setattr(media_meta, "_ffmpeg_duration", lambda p: 12.5)
    assert read_mp4_duration(bad) == 12.5
    monkeypatch.setattr(media_meta, "_ffmpeg_duration", lambda p: None)
    assert read_mp4_duration(bad) is None
    assert read_mp4_duration(tmp_path / "missing.mp4") is None


# --------------------------------------------------------------------------- phân loại clip đoạn / bản gộp


def _o(dur, path="sandbox://workspace/imagine_media/clip.mp4", label=""):
    return {"duration_sec": dur, "path": path, "label": label}


def test_classify_single_segment_clip():
    assert classify_muse_outputs([_o(10.1)], expected_sec=10) == ["segment"]


def test_classify_clip_then_muse_merged_full_version():
    assert classify_muse_outputs([_o(10.0), _o(30.2)], expected_sec=10) == ["segment", "merged"]


def test_classify_single_merged_video():
    assert classify_muse_outputs([_o(30.2)], expected_sec=10) == ["merged"]


def test_classify_two_alternative_10s_clips_are_both_segments():
    assert classify_muse_outputs([_o(10.0), _o(10.4)], expected_sec=10) == ["segment", "segment"]


def test_classify_merged_name_hint():
    out = [_o(10.0), _o(13.0, path="sandbox://workspace/out/final_merged.mp4")]
    assert classify_muse_outputs(out, expected_sec=10, has_previous_segments=False) == ["segment", "merged"]
    assert has_merged_hint("sandbox://workspace/final/clip.mp4") is False  # chỉ xét tên file
    assert has_merged_hint("sandbox://workspace/graph_trap.mp4") is False


def test_classify_missing_duration_defaults_to_segment():
    assert classify_muse_outputs([_o(None), _o(None)], expected_sec=10) == ["segment", "segment"]


def test_classify_first_segment_does_not_use_relative_rule():
    # Đoạn 1: chưa có gì để gộp — 10 s rồi 14,5 s là hai phương án, không phải bản gộp
    assert classify_muse_outputs([_o(10.0), _o(14.5)], expected_sec=10, has_previous_segments=False) == ["segment", "segment"]
    assert classify_muse_outputs([_o(10.0), _o(14.5)], expected_sec=10) == ["segment", "merged"]


def test_classify_free_chat():
    assert classify_muse_outputs([_o(10.0), _o(29.0)], expected_sec=None, reference_sec=10) == ["unassigned", "merged"]


def test_one_account_runs_several_side_chats_in_parallel_but_blocks_exclusive_jobs(tmp_path, monkeypatch):
    """Một tài khoản Muse chạy được nhiều Side Chat cùng lúc (nhiều dự án dùng chung tài khoản): lượt Side Chat
    không được giữ khóa độc quyền suốt lượt. Việc đụng phiên đăng nhập (kiểm tra / xóa) vẫn phải chờ hết lượt."""
    import threading

    svc_mod, svc, acc, _ = _studio_svc(tmp_path, monkeypatch)
    both_inside = threading.Barrier(2, timeout=5)
    seen_busy: list = []

    def fake_wait(gw, sid, base, **kw):
        try:
            return _inner(sid, base)
        except BaseException as e:
            errs.append(repr(e))
            raise

    errs: list = []

    def _inner(sid, base):
        both_inside.wait()  # chỉ qua được khi CẢ HAI lượt đang chờ Muse cùng lúc
        seen_busy.append(acc["id"] in svc._busy_keys())
        if len(seen_busy) == 1:
            with pytest.raises(RuntimeError, match="đang chạy job"):
                svc.check_account(acc["id"])
        return g.ChatResult(session_id=sid, baseline_seq=base, last_seq=base)

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    results: list = []
    threads = [threading.Thread(target=lambda s=s: results.append(svc.send_session_turn(acc["id"], s, "x")))
               for s in ("sess-A", "sess-B")]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert not errs, errs
    assert len(results) == 2 and all(r.ok for r in results), [r.error for r in results]
    assert seen_busy == [True, True]
    assert acc["id"] not in svc._busy_keys()  # hết lượt thì hết bận
