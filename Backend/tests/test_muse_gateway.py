"""Gateway Muse (HTTP + Noise): phần thuần, không gọi mạng."""
from __future__ import annotations

import base64
import json

import pytest

from app.ai.muse import gateway as g
from app.ai.muse.noise_xx import NoiseError, NoiseXX
from app.ai.muse.schemas import MuseGenerateRequest


# --------------------------------------------------------------------------- Noise


def _handshake():
    i, r = NoiseXX(True), NoiseXX(False)
    r.read_message(i.write_message())
    i.read_message(r.write_message())
    m3 = i.write_message()
    r.read_message(m3)
    return i, r, m3


def test_noise_xx_roundtrip_and_sizes():
    i, r, m3 = _handshake()
    assert len(m3) == 64  # khớp kích thước bản tin 3 trong HAR của trình duyệt
    assert i.remote_static == r.s.pub and r.remote_static == i.s.pub
    for k in range(5):
        assert r.decrypt(i.encrypt(b"x%d" % k)) == b"x%d" % k
        assert i.decrypt(r.encrypt(b"y%d" % k)) == b"y%d" % k


def test_noise_rejects_tampering_and_wrong_turn():
    i, r, _ = _handshake()
    c = bytearray(i.encrypt(b"hello"))
    c[0] ^= 1
    with pytest.raises(NoiseError):
        r.decrypt(bytes(c))
    with pytest.raises(NoiseError):
        NoiseXX(True).read_message(b"\x00" * 32)


# --------------------------------------------------------------------------- protobuf


def test_request_encoding_parses_back():
    raw = g.encode_request(0, 7, "POST", "/chat/stream", {"x-request-id": "abc"}, b'{"a":1}')
    sr = g._parse(raw)
    assert 1 not in sr  # service 0 (daemon) là giá trị mặc định, không ghi
    sf = g._parse(sr[2][0])
    assert sf[1] == [7]
    app = g._parse(sf[2][0])
    assert app[1] == [b"POST"] and app[2] == [b"/chat/stream"] and app[4] == [b'{"a":1}'] and app[5] == [1]
    hdr = g._parse(app[3][0])
    assert hdr[1] == [b"x-request-id"] and hdr[2] == [b"abc"]


def test_transport_negative_chunk_id_roundtrip():
    t = g._parse(g.encode_transport(-5, 2, 3, b"xyz"))
    assert g._signed64(t[1][0]) == -5 and t[2] == [2] and t[3] == [3] and t[4] == [b"xyz"]


def _response_bytes(stream_id, status, body, end):
    app = g._f_varint(1, status) + g._f_bytes(3, body) + g._f_varint(4, 1 if end else 0)
    app += g._f_bytes(2, g._f_bytes(1, b"Content-Type") + g._f_bytes(2, b"application/json"))
    frame = g._f_varint(1, stream_id) + g._f_bytes(3, app)
    return g._f_bytes(1, frame)


def test_decode_response_and_reset():
    fr = g.decode_frame(_response_bytes(3, 404, b"nope", True))
    assert (fr.stream_id, fr.kind, fr.status, fr.data, fr.end_body) == (3, "response", 404, b"nope", True)
    assert fr.headers == {"content-type": "application/json"}
    reset = g._f_bytes(1, g._f_varint(1, 9) + g._f_bytes(5, g._f_varint(1, 2) + g._f_bytes(2, b"timeout")))
    fr = g.decode_frame(reset)
    assert (fr.kind, fr.reset_code, fr.reset_reason) == ("reset", 2, "timeout")


# --------------------------------------------------------------------------- gửi chia khúc


class _FakeWS:
    def __init__(self):
        self.sent = []

    def send_bytes(self, data, timeout=None):
        self.sent.append(data)


def _bare_gateway():
    gw = g.MuseGateway.__new__(g.MuseGateway)
    i, r, _ = _handshake()
    gw.noise, gw.ws = i, _FakeWS()
    import threading

    gw._lock_send, gw._lock_recv, gw._chunks, gw._stream = threading.Lock(), threading.Lock(), {}, 1
    return gw, r


def test_large_request_is_split_into_frames_sharing_chunk_id():
    gw, peer = _bare_gateway()
    payload = bytes(range(256)) * 700  # ~179 KB, như một ảnh đính kèm
    gw._send(0, payload)
    frames = [g._parse(peer.decrypt(c)) for c in gw.ws.sent]
    assert len(frames) == -(-len(payload) // g.FRAME_CHUNK)
    assert len({f[1][0] for f in frames}) == 1
    assert [f[2][0] for f in frames] == list(range(len(frames)))
    assert all(f[3][0] == len(frames) for f in frames)
    assert b"".join(f[4][0] for f in frames) == payload
    assert all(len(c) <= 65535 for c in gw.ws.sent)


# --------------------------------------------------------------------------- đính kèm & upload


def test_attachment_items_follow_web_client_rules(tmp_path, monkeypatch):
    img = tmp_path / "a.png"
    img.write_bytes(b"\x89PNG" + b"0" * 100)
    small_vid = tmp_path / "s.mp4"
    small_vid.write_bytes(b"v" * 10)
    big_pdf = tmp_path / "doc.pdf"
    big_pdf.write_bytes(b"p" * 10)
    monkeypatch.setattr(g, "INLINE_FILE_MAX", 5)  # coi pdf 10 byte là "lớn"
    uploaded = []
    gw = g.MuseGateway.__new__(g.MuseGateway)
    gw.upload_file = lambda local, remote: uploaded.append((local, remote))
    items = gw.attachment_items([str(img), str(small_vid), str(big_pdf)])
    assert items[0]["type"] == "image" and items[0]["mime_type"] == "image/png"
    assert base64.b64decode(items[0]["data_base64"]) == img.read_bytes()
    assert items[1] == {"type": "file", "mime_type": "video/mp4", "data_base64": base64.b64encode(b"v" * 10).decode(), "filename": "s.mp4"}
    assert items[2]["type"] == "file_ref" and items[2]["path"].startswith("workspace/user/files/doc_")
    assert uploaded == [(str(big_pdf), items[2]["path"])]


def test_upload_file_stages_multi_chunk_then_renames(tmp_path, monkeypatch):
    monkeypatch.setattr(g, "UPLOAD_CHUNK", 4)
    f = tmp_path / "v.mp4"
    f.write_bytes(b"0123456789")  # 3 khúc
    calls = []

    def call_json(method, body=None, query=None, timeout=30):
        calls.append((method, body))
        if method == "fs.stat":
            return {"kind": "file", "size": 10}
        return {}

    gw = g.MuseGateway.__new__(g.MuseGateway)
    gw.call_json = call_json
    gw.upload_file(str(f), "workspace/user/files/v_1_abcd.mp4")
    writes = [b for m, b in calls if m == "fs.write"]
    assert len(writes) == 3
    assert writes[0]["path"].startswith("workspace/user/files/.upload-") and writes[0]["path"].endswith(".part")
    assert [w["overwrite"] for w in writes] == [True, False, False]
    assert [w["append"] for w in writes] == [False, True, True]
    assert b"".join(base64.b64decode(w["data_base64"]) for w in writes) == b"0123456789"
    assert calls[-1] == ("fs.rename", {"source": writes[0]["path"], "destination": "workspace/user/files/v_1_abcd.mp4",
                                       "create_parent": True, "overwrite": True})


def test_upload_path_is_sanitized():
    p = g.upload_path_for("ảnh mẫu (1).PNG")
    assert p.startswith("workspace/user/files/") and p.endswith(".PNG") and " " not in p and "(" not in p


# --------------------------------------------------------------------------- đọc sự kiện


def _ev(seq, name="message.assistant", text="", status="completed", data=None, reply_to=None):
    return {"seq": seq, "event_name": name,
            "payload": {"display_text": text, "status": status, "data": data or {}, "reply_to_message_id": reply_to}}


def test_event_resources_and_reply_detection():
    vid = {"path": "sandbox://workspace/imagine_media/x.mp4", "mime": "video/mp4"}
    ev = _ev(24, "delta.presentation", "Video", status=None, data={"videos": [vid]})
    res = g.event_resources(ev)
    assert res == [{"path": vid["path"], "kind": "video", "mime": "video/mp4"}]
    assert g.guess_media_kind(res[0]) == "video"
    assert g.is_reply(_ev(23, text="xong"), 22)
    push = _ev(23, text="xong", reply_to="m1")
    push["payload"]["message_id"] = "m1"
    assert not g.is_reply(push, 22)  # tin chủ động: reply_to trỏ về chính nó
    assert g.is_reply(_ev(23, text="đã sửa ánh sáng", reply_to="m0"), 22)  # trả lời trích tin khác vẫn là trả lời
    assert not g.is_reply(_ev(23, text="đang viết", status=None), 22)
    assert not g.is_reply(_ev(20, text="cũ"), 22)
    assert g.media_path(vid) == "/media/raw/workspace/imagine_media/x.mp4"
    with pytest.raises(ValueError):
        g.media_path("sandbox://workspace/../etc/passwd")


class _FakeHistoryGW:
    def __init__(self, timeline):
        self.timeline = timeline  # list các danh sách sự kiện, mỗi lần gọi history trả phần tử kế tiếp
        self.calls = 0

    def history(self, session_id=None, limit=20):
        evs = self.timeline[min(self.calls, len(self.timeline) - 1)]
        self.calls += 1
        return evs


def test_wait_for_result_waits_for_media_then_settles(monkeypatch):
    monkeypatch.setattr(g.time, "sleep", lambda s: None)
    vid = {"path": "sandbox://workspace/a.mp4", "mime": "video/mp4"}
    timeline = [
        [_ev(11, "message.user", "prompt", status=None)],
        [_ev(11, "message.user", "prompt", status=None), _ev(12, text="Video của bạn đã sẵn sàng.")],
        [_ev(11, "message.user", "prompt", status=None), _ev(12, text="Video của bạn đã sẵn sàng."),
         _ev(13, "delta.presentation", status=None, data={"videos": [vid]})],
    ]
    gw = _FakeHistoryGW(timeline)
    res = g.wait_for_result(gw, None, 10, want={"video"}, timeout=60, settle=0)
    assert not res.timed_out and [r["path"] for r in res.resources] == [vid["path"]]
    assert res.reply_text == "Video của bạn đã sẵn sàng."


def test_wait_for_result_reply_grace_without_media(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(g.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s))
    monkeypatch.setattr(g.time, "time", lambda: clock[0])
    gw = _FakeHistoryGW([[_ev(12, text="Bạn muốn video dài bao nhiêu giây?")]])
    res = g.wait_for_result(gw, None, 10, want={"video"}, timeout=600, poll=10, reply_grace=60)
    assert not res.timed_out and res.resources == [] and "bao nhiêu" in res.reply_text
    assert clock[0] - 1000 < 120


# --------------------------------------------------------------------------- service: không gửi lại


class _FakeGW:
    instances = []

    def __init__(self, fail_waits=0):
        self.cookies, self.viewer_id = "hatch_sess=x", "111"
        self.sent = []
        self.fail_waits = fail_waits
        _FakeGW.instances.append(self)

    def start_session(self, title=None):
        return "sess-1"

    def history(self, session_id=None, limit=20):
        return [{"seq": 5}]

    def attachment_items(self, paths):
        return [{"type": "image", "path": p} for p in paths]

    def send_items(self, items, node_id, session_id=None, in_reply_to=None):
        self.sent.append((items, session_id))
        return 1

    def download(self, ref, dest, timeout=600):
        with open(dest, "wb") as fh:
            fh.write(b"mp4")
        return 3

    def close(self):
        pass


def test_generate_http_never_resends_after_connection_drop(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    acc = store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 120})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)
    monkeypatch.setattr(svc_mod.time, "sleep", lambda s: None)
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())

    waits = {"n": 0}

    def fake_wait(gw, session_id, baseline, **kw):
        waits["n"] += 1
        if waits["n"] == 1:
            raise ConnectionError("ws closed")  # rớt mạng lúc đang chờ
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="Xong")
        r.resources = [{"path": "sandbox://workspace/v.mp4", "mime": "video/mp4"}]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    ref = tmp_path / "ref.png"
    ref.write_bytes(b"x")
    res = svc.generate_video(MuseGenerateRequest(prompt="mèo chạy", use_side_chat=True, reference_images=[str(ref)]))

    assert res.ok, res.error
    assert res.local_path and res.local_path.endswith(".mp4") and res.session_id == "sess-1"
    sent = [s for gw in _FakeGW.instances for s in gw.sent]
    assert len(sent) == 1  # chỉ gửi đúng 1 lần dù đã kết nối lại
    assert sent[0][0][0] == {"type": "text", "text": "mèo chạy"} and sent[0][1] == "sess-1"
    assert len(_FakeGW.instances) == 2  # kết nối lại để đọc tiếp
    assert store.get_account(acc["id"])["last_session_id"] == "sess-1"


def test_generate_without_accounts_asks_to_add_one(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {})
    res = svc.generate_video(MuseGenerateRequest(prompt="x"))
    assert not res.ok and "Thêm tài khoản Muse" in res.error


def test_generate_http_image_output(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"default_prompt_prefix": "cinematic 8k"})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)
    monkeypatch.setattr(svc_mod, "MUSE_OUTPUT_DIR", tmp_path / "outputs")
    from app.workflow import image_library
    monkeypatch.setattr(image_library, "INDEX_FILE", tmp_path / "image_library.json")
    monkeypatch.setattr(image_library, "MUSE_OUTPUT_DIR", tmp_path / "outputs")
    _FakeGW.instances = []
    titles = []

    class GW(_FakeGW):
        def start_session(self, title=None):
            titles.append(title)
            return "sess-img"

    monkeypatch.setattr(svc, "_connect", lambda a: GW())
    seen = {}

    def fake_wait(gw, session_id, baseline, **kw):
        seen["want"] = kw.get("want")
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="Here it is")
        r.resources = [{"path": "sandbox://workspace/imagine_media/x.png", "mime": "image/png"}]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    ref = tmp_path / "outfit.jpg"
    ref.write_bytes(b"x")
    res = svc.generate_video(MuseGenerateRequest(
        prompt="Extract ONLY the outfit", output_kind="image", apply_prefix=False, use_side_chat=True,
        chat_title="Muse Canvas · Tách áo quần", file_prefix="outfit extract", reference_images=[str(ref)]))
    assert res.ok, res.error
    assert seen["want"] == {"image"} and res.output_kind == "image"
    assert res.local_path.startswith(str(tmp_path / "outputs")) and res.local_path.endswith(".png")
    assert res.preview_url.startswith("/api/ai/muse/output?file=outfit_extract_")
    sent = [s for gw in _FakeGW.instances for s in gw.sent]
    assert sent[0][0][0] == {"type": "text", "text": "Extract ONLY the outfit"}  # không chèn tiền tố chung
    assert titles == ["Muse Canvas · Tách áo quần"]
    lib_items = image_library.list_images()
    assert [i["path"] for i in lib_items] == [res.local_path]
    assert lib_items[0]["source"] == "muse" and lib_items[0]["label"] == "Tách áo quần"
    assert lib_items[0]["meta"]["prompt"] == "Extract ONLY the outfit" and lib_items[0]["meta"]["session_id"] == "sess-img"


def test_wait_for_result_text_mode_collects_all_replies(monkeypatch):
    monkeypatch.setattr(g.time, "sleep", lambda s: None)
    # lịch sử trả mới nhất trước: vẫn ghép đúng thứ tự seq
    gw = _FakeHistoryGW([[_ev(13, text="Phần 2"), _ev(12, text="Phần 1"), _ev(11, "message.user", "prompt", status=None)]])
    res = g.wait_for_result(gw, None, 10, want=set(), timeout=60, settle=0)
    assert not res.timed_out and res.reply_texts == ["Phần 1", "Phần 2"] and res.reply_text == "Phần 2"


def test_generate_http_text_output_saves_markdown(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)
    monkeypatch.setattr(svc_mod, "MUSE_TEXT_DIR", tmp_path / "texts")
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())
    seen = {}

    def fake_wait(gw, session_id, baseline, **kw):
        seen.update(kw)
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="## Segment 2")
        r.reply_texts = ["## Concept", "## Segment 2"]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    ref = tmp_path / "board.webp"
    ref.write_bytes(b"x")
    res = svc.generate_video(MuseGenerateRequest(
        prompt="Write the script", output_kind="text", apply_prefix=False, file_prefix="mc_script",
        reference_images=[str(ref)]))
    assert res.ok, res.error
    assert seen["want"] == set() and seen["settle"] == svc_mod.TEXT_SETTLE_SECONDS
    assert res.output_kind == "text" and res.reply_text == "## Concept\n\n## Segment 2"
    assert res.local_path.endswith(".md") and res.local_path.startswith(str(tmp_path / "texts"))
    assert open(res.local_path, encoding="utf-8").read().startswith("## Concept")
    assert res.preview_url is None


def test_generate_http_text_output_empty_reply_fails_without_resend(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 600})
    monkeypatch.setattr(svc_mod, "MUSE_TEXT_DIR", tmp_path / "texts")
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())

    def fake_wait(gw, session_id, baseline, **kw):
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline)
        r.timed_out = True
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    res = svc.generate_video(MuseGenerateRequest(prompt="x", output_kind="text", apply_prefix=False))
    assert not res.ok and "đừng gửi lại" in res.error
    assert len([s for gw in _FakeGW.instances for s in gw.sent]) == 1


def test_generate_http_video_collect_all_downloads_every_clip(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())
    seen = {}

    def fake_wait(gw, session_id, baseline, **kw):
        seen.update(kw)
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="Done")
        r.resources = [{"path": f"sandbox://workspace/seg{i}.mp4", "mime": "video/mp4"} for i in (1, 2, 3)]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    res = svc.generate_video(MuseGenerateRequest(
        prompt="Make the video", output_kind="video", apply_prefix=False, file_prefix="mc_video",
        settle_seconds=90, collect_all=True))
    assert res.ok, res.error
    assert seen["settle"] == 90 and seen["want"] == {"video"}
    assert [p.rsplit("_", 1)[-1] for p in res.local_paths] == ["01.mp4", "02.mp4", "03.mp4"]
    assert res.local_path == res.local_paths[-1] and res.video_url == "sandbox://workspace/seg3.mp4"
    # mặc định: chỉ file cuối, chờ im lặng 15 s
    res2 = svc.generate_video(MuseGenerateRequest(prompt="x", output_kind="video", apply_prefix=False))
    assert seen["settle"] == 15 and len(res2.local_paths) == 1 and res2.local_paths[0] == res2.local_path


def test_clean_error_text():
    html = "<html><body>AsyncSocketException: Network error, type = Network error, errno = 104 (Connection reset by peer)</body></html>"
    cleaned = g._clean_error_text(html, 503)
    assert "<" not in cleaned and ">" not in cleaned
    assert "Connection reset by peer" in cleaned

    generic_html = "<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><p>server down</p></body></html>"
    assert "server down" in g._clean_error_text(generic_html, 502)


def test_resolve_vm_retries_transient_503(monkeypatch):
    calls = []

    def fake_session_info(cookies, ua):
        calls.append(len(calls))
        if len(calls) == 1:
            raise g.MuseGatewayError(503, "socket reset")
        return {"vm_id": "vm-123", "vm_state": "RUNNING"}

    monkeypatch.setattr(g, "session_info", fake_session_info)
    monkeypatch.setattr("time.sleep", lambda s: None)
    vm_id = g.resolve_vm("cookies", "ua", "token", wait_seconds=10)
    assert vm_id == "vm-123"
    assert len(calls) == 2


def test_resolve_vm_progressive_backoff_and_fast_fail_on_429(monkeypatch):
    sleeps = []
    wakes = []
    states = ["STARTING", "STARTING", "STARTING", "STARTING", "RUNNING"]

    def fake_session_info(cookies, ua):
        return {"vm_id": "vm-9", "vm_state": states.pop(0)}

    monkeypatch.setattr(g, "session_info", fake_session_info)
    monkeypatch.setattr(g, "wake_vm", lambda c, u, a, v: wakes.append(v))
    monkeypatch.setattr(g.time, "sleep", lambda s: sleeps.append(round(s, 1)))
    assert g.resolve_vm("hatch_sess=1", "UA", "tok", wait_seconds=90) == "vm-9"
    assert wakes == ["vm-9"]
    assert sleeps == [3.0, 5.0, 8.0, 12.0]

    # HTTP 429 phải thoát ngay, không retry thêm gây nặng rate limit
    sleeps.clear()
    attempts = {"n": 0}

    def fail_429(cookies, ua):
        attempts["n"] += 1
        raise g.MuseGatewayError(429, "rate limited")

    monkeypatch.setattr(g, "session_info", fail_429)
    with pytest.raises(g.MuseGatewayError) as exc_info:
        g.resolve_vm("hatch_sess=1", "UA", "tok", wait_seconds=90)
    assert exc_info.value.status == 429
    assert attempts["n"] == 1
    assert sleeps == []

    # vm_state="UNKNOWN" (Meta trả về khi VM đã gán) phải trả vm_id ngay, không ngủ chờ 90s
    sleeps.clear()
    wakes.clear()
    unknown_calls = {"n": 0}

    def return_unknown(cookies, ua):
        unknown_calls["n"] += 1
        return {"vm_id": "vm-unknown-ready", "vm_state": "UNKNOWN"}

    monkeypatch.setattr(g, "session_info", return_unknown)
    assert g.resolve_vm("hatch_sess=1", "UA", "tok", wait_seconds=90) == "vm-unknown-ready"
    assert unknown_calls["n"] == 1
    assert sleeps == [] and wakes == []


def test_auth_check_and_hatch_token_preserve_auth_on_429_and_5xx(monkeypatch):
    class _Resp:
        def __init__(self, status_code, body="", json_data=None):
            self.status_code = status_code
            self.text = body
            self._json = json_data
            self.cookies = type("C", (), {"jar": []})()

        def json(self):
            if self._json is None:
                raise ValueError("not json")
            return self._json

    # auth_check: 429 & 503 -> MuseGatewayError; 401 -> MuseAuthError
    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(429, "Too Many Requests"))
    with pytest.raises(g.MuseGatewayError) as e429:
        g.auth_check("hatch_sess=1", "UA")
    assert e429.value.status == 429

    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(503, "Unavailable"))
    with pytest.raises(g.MuseGatewayError) as e503:
        g.auth_check("hatch_sess=1", "UA")
    assert e503.value.status == 503

    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(401, "Unauthorized", {"ok": False}))
    with pytest.raises(g.MuseAuthError):
        g.auth_check("hatch_sess=1", "UA")

    # hatch_token: 429 & 502 -> MuseGatewayError; 403 -> MuseAuthError
    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(429, "Too Many Requests"))
    with pytest.raises(g.MuseGatewayError) as h429:
        g.hatch_token("hatch_sess=1", "UA", "acc", "vm-1")
    assert h429.value.status == 429

    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(502, "<html><body>Bad Gateway</body></html>"))
    with pytest.raises(g.MuseGatewayError) as h502:
        g.hatch_token("hatch_sess=1", "UA", "acc", "vm-1")
    assert h502.value.status == 502 and "<" not in h502.value.detail

    monkeypatch.setattr(g.rq, "post", lambda *a, **kw: _Resp(403, "Forbidden"))
    with pytest.raises(g.MuseAuthError):
        g.hatch_token("hatch_sess=1", "UA", "acc", "vm-1")


def test_open_websocket_retries_429_once_and_sanitizes_error(monkeypatch):
    sleeps = []
    attempts = {"n": 0}

    class _FailWS:
        def connect(self, url, **kwargs):
            attempts["n"] += 1
            header_fn = next(iter((kwargs.get("curl_options") or {}).values()), None)
            if callable(header_fn):
                header_fn(b"HTTP/1.1 429 Too Many Requests\r\n")
                header_fn(b"Retry-After: 7\r\n")
            raise RuntimeError(
                "Failed to perform, curl: (22) Refused WebSocket upgrade: 429 "
                "auth_token=SECRET_TOKEN. See https://curl.se/libcurl/c/libcurl-errors.html first for more details."
            )

        def close(self):
            pass

    monkeypatch.setattr(g, "WebSocket", _FailWS)
    monkeypatch.setattr(g.time, "sleep", lambda s: sleeps.append(s))

    with pytest.raises(g.MuseGatewayError) as exc_info:
        g._open_websocket("wss://hatch.metaaivm.com/v1/noise?vm_id=v&auth_token=SECRET_TOKEN", "UA", 20)
    assert exc_info.value.status == 429
    assert attempts["n"] == 2
    assert sleeps == [7.0]
    assert "429" in exc_info.value.detail
    assert "curl:" not in exc_info.value.detail
    assert "libcurl-errors" not in exc_info.value.detail
    assert "SECRET_TOKEN" not in exc_info.value.detail


def test_open_websocket_retries_503_with_wake_and_401_fails_fast(monkeypatch):
    sleeps = []
    wakes = []
    attempts = {"n": 0}

    class _FlakyWS:
        def connect(self, url, **kwargs):
            attempts["n"] += 1
            if attempts["n"] <= 2:
                raise RuntimeError("Failed to perform, curl: (22) Refused WebSocket upgrade: 503.")

        def close(self):
            pass

    monkeypatch.setattr(g, "WebSocket", _FlakyWS)
    monkeypatch.setattr(g.time, "sleep", lambda s: sleeps.append(s))
    ws = g._open_websocket("wss://hatch.metaaivm.com/v1/noise", "UA", 20, on_wake=lambda: wakes.append(1))
    assert isinstance(ws, _FlakyWS)
    assert attempts["n"] == 3 and wakes == [1] and sleeps == [2.0, 4.0]

    # 401 -> MuseAuthError ngay, không retry
    sleeps.clear()
    auth_attempts = {"n": 0}

    class _AuthFailWS:
        def connect(self, url, **kwargs):
            auth_attempts["n"] += 1
            raise RuntimeError("Refused WebSocket upgrade: 401")

        def close(self):
            pass

    monkeypatch.setattr(g, "WebSocket", _AuthFailWS)
    with pytest.raises(g.MuseAuthError):
        g._open_websocket("wss://hatch.metaaivm.com/v1/noise", "UA", 20)
    assert auth_attempts["n"] == 1 and sleeps == []


def test_muse_gateway_bootstrap_cache_hit_and_refresh_on_stale_401(monkeypatch):
    g.clear_bootstrap_cache()
    counts = {"auth": 0, "vm": 0, "tok": 0, "ws": 0}

    def fake_auth(cookies, ua):
        counts["auth"] += 1
        return {"ok": True, "access_token": f"acc-{counts['auth']}", "viewer_id": "v1", "_cookies": cookies}

    def fake_vm(cookies, ua, access_token):
        counts["vm"] += 1
        return "vm-cached"

    def fake_tok(cookies, ua, access_token, vm_id):
        counts["tok"] += 1
        return f"tok-{counts['tok']}"

    class _NoisePeerWS:
        def __init__(self):
            self.peer = NoiseXX(initiator=False)
            self.reply = None
            self.closed = False

        def send_bytes(self, data, timeout=None):
            self.peer.read_message(data)
            if self.reply is None:
                self.reply = self.peer.write_message(b"")

        def recv(self, timeout=None):
            return self.reply, 0

        def close(self):
            self.closed = True

    reject_first_cached = {"flag": False}

    def fake_open_ws(url, ua, timeout, on_wake=None):
        counts["ws"] += 1
        if reject_first_cached["flag"] and "tok-1" in url:
            raise g.MuseAuthError("expired cached token")
        return _NoisePeerWS()

    monkeypatch.setattr(g, "auth_check", fake_auth)
    monkeypatch.setattr(g, "resolve_vm", fake_vm)
    monkeypatch.setattr(g, "hatch_token", fake_tok)
    monkeypatch.setattr(g, "_open_websocket", fake_open_ws)

    try:
        # Lần 1 (cold): gọi đủ 3 bước bootstrap
        gw1 = g.MuseGateway("hatch_sess=cache_test_1", "UA")
        gw1.close()
        assert (counts["auth"], counts["vm"], counts["tok"], counts["ws"]) == (1, 1, 1, 1)

        # Lần 2 (warm): trúng cache -> 0 lần gọi auth_check / resolve_vm / hatch_token
        gw2 = g.MuseGateway("hatch_sess=cache_test_1", "UA")
        gw2.close()
        assert (counts["auth"], counts["vm"], counts["tok"], counts["ws"]) == (1, 1, 1, 2)

        # Lần 3: token trong cache bị 401 -> tự xóa cache, lấy token mới và kết nối thành công
        reject_first_cached["flag"] = True
        gw3 = g.MuseGateway("hatch_sess=cache_test_1", "UA")
        gw3.close()
        assert (counts["auth"], counts["vm"], counts["tok"], counts["ws"]) == (2, 2, 2, 4)

        # Kiểm tra _jwt_ttl đọc đúng hạn exp
        exp_ts = int(g.time.time()) + 180
        payload_b64 = base64.urlsafe_b64encode(json.dumps({"exp": exp_ts}).encode()).decode().rstrip("=")
        ttl = g._jwt_ttl(f"eyJhbGciOiJub25lIn0.{payload_b64}.sig", 600)
        assert 100 <= ttl <= 125
        assert g._jwt_ttl("opaque-token", 600) == 600
    finally:
        g.clear_bootstrap_cache()


def test_service_429_shows_clean_message_and_keeps_account_active(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    acc = store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 120})
    msg_429 = "Gateway Muse đang giới hạn tần suất (HTTP 429). Đợi 1–2 phút rồi thử lại."
    monkeypatch.setattr(svc, "_connect", lambda a: (_ for _ in ()).throw(g.MuseGatewayError(429, msg_429)))

    res = svc.send_session_turn(acc["id"], None, "ghép giúp tôi đoạn 1 và 2")
    assert not res.ok and not res.sent
    assert res.error == msg_429
    assert "gateway status=" not in res.error
    assert store.get_account(acc["id"])["status"] == "active"


def _make_noise_peer_ws():
    class _NoisePeerWS:
        def __init__(self):
            self.peer = NoiseXX(initiator=False)
            self.reply = None

        def send_bytes(self, data, timeout=None):
            self.peer.read_message(data)
            if self.reply is None:
                self.reply = self.peer.write_message(b"")

        def recv(self, timeout=None):
            return self.reply, 0

        def close(self):
            pass

    return _NoisePeerWS()


def test_muse_gateway_singleflight_bootstrap_avoids_thundering_herd(monkeypatch):
    import threading
    import time

    g.clear_bootstrap_cache()
    counts = {"auth": 0, "vm": 0, "tok": 0, "ws": 0}
    lock = threading.Lock()
    barrier = threading.Barrier(4)

    def fake_auth(cookies, ua):
        time.sleep(0.05)
        with lock:
            counts["auth"] += 1
        return {"ok": True, "access_token": "acc-sf", "viewer_id": "v1", "_cookies": cookies}

    def fake_vm(cookies, ua, access_token):
        with lock:
            counts["vm"] += 1
        return "vm-sf"

    def fake_tok(cookies, ua, access_token, vm_id):
        with lock:
            counts["tok"] += 1
        return "tok-sf"

    def fake_open_ws(url, ua, timeout, on_wake=None):
        with lock:
            counts["ws"] += 1
        return _make_noise_peer_ws()

    monkeypatch.setattr(g, "auth_check", fake_auth)
    monkeypatch.setattr(g, "resolve_vm", fake_vm)
    monkeypatch.setattr(g, "hatch_token", fake_tok)
    monkeypatch.setattr(g, "_open_websocket", fake_open_ws)

    errors = []

    def worker():
        try:
            barrier.wait()
            gw = g.MuseGateway("hatch_sess=singleflight_test", "UA")
            gw.close()
        except BaseException as exc:
            errors.append(exc)

    try:
        threads = [threading.Thread(target=worker) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=5)
        assert not errors
        assert (counts["auth"], counts["vm"], counts["tok"]) == (1, 1, 1)
        assert counts["ws"] == 4
    finally:
        g.clear_bootstrap_cache()


def test_muse_gateway_cold_bootstrap_reuses_single_http_session(monkeypatch):
    g.clear_bootstrap_cache()
    sessions = []

    class _FakeCookies:
        def __init__(self):
            self.clears = 0
            self.jar = []

        def clear(self):
            self.clears += 1

    class _Resp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data
            self.text = json.dumps(data)
            self.cookies = _FakeCookies()

        def json(self):
            return self._data

    class _FakeSession:
        def __init__(self, impersonate=None):
            self.impersonate = impersonate
            self.cookies = _FakeCookies()
            self.calls = []
            self.closed = False
            sessions.append(self)

        def post(self, url, **kw):
            self.calls.append(("POST", url))
            if url.endswith("/api/auth/check"):
                return _Resp(200, {"ok": True, "access_token": "acc-1", "viewer_id": "v9"})
            if url.endswith("/api/hatch/token"):
                return _Resp(200, {"token": "tok-keepalive"})
            raise AssertionError(url)

        def get(self, url, **kw):
            self.calls.append(("GET", url))
            return _Resp(200, {"vm_id": "vm-keepalive", "vm_state": "UNKNOWN"})

        def close(self):
            self.closed = True

    monkeypatch.setattr(g.rq, "Session", _FakeSession)
    monkeypatch.setattr(g, "_open_websocket", lambda url, ua, timeout, on_wake=None: _make_noise_peer_ws())

    try:
        gw = g.MuseGateway("hatch_sess=keepalive_test", "UA")
        gw.close()
        assert len(sessions) == 1
        s = sessions[0]
        assert s.closed is True
        assert s.impersonate == g.IMPERSONATE
        assert len(s.calls) == 3
        assert s.cookies.clears == 3
    finally:
        g.clear_bootstrap_cache()


def test_wait_for_result_progressive_polling_and_early_finish(monkeypatch):
    # 1. Progressive polling (2s -> 4s -> 6s) + limit=50
    clock = [0.0]
    sleeps = []
    limits = []
    monkeypatch.setattr(g.time, "time", lambda: clock[0])

    def fake_sleep(s):
        sleeps.append(round(s, 1))
        clock[0] += s

    monkeypatch.setattr(g.time, "sleep", fake_sleep)

    class _SlowGW:
        def history(self, session_id=None, limit=20):
            limits.append(limit)
            if clock[0] >= 110:
                return [_ev(12, "delta.presentation", status=None, data={"videos": [{"path": "sandbox://workspace/v.mp4", "mime": "video/mp4"}]})]
            return [_ev(11, "message.user", "p", status=None)]

    res = g.wait_for_result(_SlowGW(), "s", 10, want={"video"}, timeout=300, settle=0)
    assert not res.timed_out and len(res.resources) == 1
    assert set(limits) == {50}
    assert sleeps[0] == 1.5 and 4.0 in sleeps and 6.0 in sleeps

    # 2. Region / storyboard reject -> dừng sớm sau ~10s im lặng thay vì 180s
    clock[0] = 0.0
    gw_reject = _FakeHistoryGW([[_ev(12, text="Video generation is not available in your region. Here is a storyboard.")]])
    res_rej = g.wait_for_result(gw_reject, "s", 10, want={"video"}, timeout=600, settle=20, reply_grace=180)
    assert not res_rej.timed_out and clock[0] <= 20.0

    # 3. Câu hỏi làm rõ (kết thúc '?') -> dừng sớm ~25s thay vì 180s
    clock[0] = 0.0
    gw_q = _FakeHistoryGW([[_ev(12, text="Bạn muốn phong cách hoạt hình hay tả thực?")]])
    res_q = g.wait_for_result(gw_q, "s", 10, want={"video"}, timeout=600, settle=20, reply_grace=180)
    assert not res_q.timed_out and 25.0 <= clock[0] <= 40.0

    # 4. Tin tiến độ ("Đang tạo video...") KHÔNG bị cắt sớm ở 25s — chờ tiếp cho tới khi video ra ở giây 60
    clock[0] = 0.0

    class _ProgressThenVideoGW:
        def history(self, session_id=None, limit=20):
            evs = [_ev(12, text="Mình đang tạo video 10 giây cho bạn, chờ chút nhé!")]
            if clock[0] >= 60:
                evs.append(_ev(13, "delta.presentation", status=None, data={"videos": [{"path": "sandbox://workspace/done.mp4", "mime": "video/mp4"}]}))
            return evs

    res_prog = g.wait_for_result(_ProgressThenVideoGW(), "s", 10, want={"video"}, timeout=600, settle=0, reply_grace=180)
    assert not res_prog.timed_out and len(res_prog.resources) == 1 and clock[0] >= 60.0


def test_download_cleans_up_part_file_on_error(tmp_path):
    gw = g.MuseGateway.__new__(g.MuseGateway)

    def fail_request(method, body=None, query=None, timeout=30, route=None, sink=None):
        sink(b"partial-bytes")
        raise ConnectionError("network drop mid-download")

    gw.request = fail_request
    dest = tmp_path / "clip.mp4"
    with pytest.raises(ConnectionError):
        gw.download("sandbox://workspace/clip.mp4", str(dest))
    assert not dest.exists()
    assert not (tmp_path / "clip.mp4.part").exists()


def test_service_reconnect_backoff_auth_fail_fast_and_check_account_429(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    acc = store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 120})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path)

    # 1. send_session_turn: rớt wait -> lần reconnect 1 gặp 503 -> lần 2 thành công (backoff 5s, 10s; 0 gửi lại)
    sleeps = []
    monkeypatch.setattr(svc_mod.time, "sleep", lambda s: sleeps.append(round(s, 1)))
    _FakeGW.instances = []
    connect_calls = {"n": 0}

    def flaky_connect(a):
        connect_calls["n"] += 1
        if connect_calls["n"] == 2:
            raise g.MuseGatewayError(503, "temporary 503")
        return _FakeGW()

    wait_calls = {"n": 0}

    def wait_drop_once(gw, session_id, baseline, **kw):
        wait_calls["n"] += 1
        if wait_calls["n"] == 1:
            raise ConnectionError("dropped")
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="Xong")
        r.resources = [{"path": "sandbox://workspace/v.mp4", "mime": "video/mp4", "seq": 9, "message_id": "m9"}]
        return r

    monkeypatch.setattr(svc, "_connect", flaky_connect)
    monkeypatch.setattr(svc_mod, "wait_for_result", wait_drop_once)
    res = svc.send_session_turn(acc["id"], None, "tạo đoạn 1")
    assert res.ok and res.sent and len(res.files) == 1
    assert sleeps == [5.0, 10.0]
    assert sum(len(gw.sent) for gw in _FakeGW.instances) == 1

    # 2. _generate_http: MuseAuthError lúc chờ phải thoát ngay, không retry 3 lần
    sleeps.clear()
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())
    monkeypatch.setattr(svc_mod, "wait_for_result", lambda *a, **kw: (_ for _ in ()).throw(g.MuseAuthError("expired")))
    res_auth = svc.generate_video(MuseGenerateRequest(prompt="test"))
    assert not res_auth.ok and svc_mod.NOT_LOGGED_MARK in res_auth.error
    assert sleeps == []
    assert store.get_account(acc["id"])["status"] == "error"

    # 3. check_account: 429 báo gọn e.detail, không in "gateway status=429:"
    msg_429 = "Muse đang giới hạn tần suất (auth/check HTTP 429) — đợi 1–2 phút rồi thử lại."
    monkeypatch.setattr(svc_mod, "auth_check", lambda c, u: (_ for _ in ()).throw(g.MuseGatewayError(429, msg_429)))
    with pytest.raises(RuntimeError) as exc_info:
        svc.check_account(acc["id"])
    assert str(exc_info.value) == msg_429
    assert "gateway status=" not in str(exc_info.value)


def test_noise_cipher_caches_aead():
    from app.ai.muse.noise_xx import CipherState

    key = b"\x01" * 32
    enc, dec = CipherState(key), CipherState(key)
    aead_obj = enc._aead
    assert aead_obj is not None
    for i in range(4):
        ct = enc.encrypt(b"ad", f"msg-{i}".encode())
        assert dec.decrypt(b"ad", ct) == f"msg-{i}".encode()
    assert enc._aead is aead_obj


def test_wait_for_result_uses_server_session_status_and_streams_live_updates(monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(g.time, "time", lambda: clock[0])
    monkeypatch.setattr(g.time, "sleep", lambda s: clock.__setitem__(0, clock[0] + s))

    # 1. Chat "hi": server báo running rồi chuyển completed -> chốt nhanh (~6s), đẩy live update ngay
    updates = []
    progress_msgs = []

    class _FastChatGW:
        def history(self, session_id=None, limit=20):
            if clock[0] < 3.0:
                return [_ev(11, "message.user", "hi", status=None)]
            return [_ev(11, "message.user", "hi", status=None), _ev(12, text="Hi! Mình đây 👋")]

        def session_status(self, session_id):
            return "running" if clock[0] < 4.5 else "completed"

    res = g.wait_for_result(
        _FastChatGW(), "sess-chat", 10, want=set(), timeout=600, settle=20,
        on_progress=progress_msgs.append, on_update=lambda r: updates.append(list(r.reply_items)),
    )
    assert not res.timed_out and res.reply_text == "Hi! Mình đây 👋"
    assert clock[0] <= 10.0  # chốt ngay sau khi server completed, không chờ đủ 20s settle
    assert any(u and u[0]["text"] == "Hi! Mình đây 👋" for u in updates)
    assert all("Hi! Mình đây" not in m for m in progress_msgs)  # tiến trình gọn, không nhân đôi nội dung chat

    # 2. Chờ video (want={"video"}), nhưng Muse chỉ trả chữ ngắn và server báo completed -> thoát nhanh, không treo 180s
    clock[0] = 0.0
    res_plain = g.wait_for_result(_FastChatGW(), "sess-chat", 10, want={"video"}, timeout=600, settle=20, reply_grace=180)
    assert not res_plain.timed_out and res_plain.reply_text == "Hi! Mình đây 👋"
    assert clock[0] <= 10.0

    # 3. Muse báo đang tạo video (running -> có video ở giây 40 -> completed ở giây 42): không cắt sớm, xong chốt nhanh (~4s)
    clock[0] = 0.0

    class _VideoTurnGW:
        def history(self, session_id=None, limit=20):
            evs = [_ev(11, "message.user", "tạo đoạn 2", status=None),
                   _ev(12, text="Rõ rồi — mình tạo video 10 giây cho bạn.")]
            if clock[0] >= 40.0:
                evs.append(_ev(13, "delta.presentation", status=None,
                               data={"videos": [{"path": "sandbox://workspace/seg2.mp4", "mime": "video/mp4"}]}))
                evs.append(_ev(14, text="Xong rồi nè!"))
            return evs

        def session_status(self, session_id):
            return "running" if clock[0] < 42.0 else "completed"

    res_vid = g.wait_for_result(_VideoTurnGW(), "sess-vid", 10, want={"video"}, timeout=600, settle=55, reply_grace=180)
    assert not res_vid.timed_out and len(res_vid.resources) == 1
    assert 42.0 <= clock[0] <= 52.0  # không chờ oan thêm 55s sau khi server đã completed!


def test_collect_events_parses_images_audio_files_cards_and_quick_options():
    evs = [
        {
            "seq": 21, "event_name": "message.assistant",
            "payload": {
                "message_id": "m-opt", "status": "completed",
                "display_text": "Bạn chọn phong cách nào? [[hatch_widget:w1]]",
                "widgets": [{"widget_id": "w1", "kind": "option", "data": {"options": ["Hoạt hình", "Tả thực"]}}],
            },
        },
        {
            "seq": 22, "event_name": "delta.presentation",
            "payload": {
                "message_id": "m-img", "kind": "image", "display_text": "Ảnh dog",
                "data": {"images": [{"path": "sandbox://workspace/imagine_media/dog.webp", "mime": "image/webp", "label": "Ảnh dog", "byte_len": 12345}]},
            },
        },
        {
            "seq": 23, "event_name": "delta.presentation",
            "payload": {
                "message_id": "m-aud", "kind": "file", "display_text": "Voice",
                "data": {"file": {"path": "sandbox://workspace/out/voice.mp3", "mime": "audio/mpeg", "label": "voice.mp3"}},
            },
        },
        {
            "seq": 24, "event_name": "delta.presentation",
            "payload": {
                "message_id": "m-doc", "kind": "file", "display_text": "Subtitles",
                "data": {"file": {"path": "sandbox://workspace/out/subs.srt", "label": "subs.srt"}},
            },
        },
        {
            "seq": 25, "event_name": "delta.presentation",
            "payload": {
                "id": "bt-1", "message_id": "m-bt1", "kind": "browser_task",
                "display_text": "Đang mở trang",
                "data": {"status": "running", "current_site": {"page_title": "Wikipedia", "domain": "wikipedia.org", "url": "https://wikipedia.org"}},
            },
        },
        {
            "seq": 26, "event_name": "delta.presentation",
            "payload": {
                "id": "bt-1", "message_id": "m-bt2", "kind": "browser_task",
                "display_text": "Task completed",
                "data": {"activity_title_source": "state", "display_state": "Hoàn tất", "current_site": {"page_title": "Wikipedia", "domain": "wikipedia.org", "url": "https://wikipedia.org"}},
            },
        },
        {
            "seq": 27, "event_name": "delta.presentation",
            "payload": {
                "message_id": "m-link", "kind": "external_link",
                "display_text": "\u2068Tài liệu tham khảo\u2069",
                "data": {"url": "https://example.com/guide", "subtitle": "Hướng dẫn chi tiết"},
            },
        },
        {
            "seq": 28, "event_name": "delta.presentation",
            "payload": {
                "message_id": "m-xss", "kind": "external_link",
                "display_text": "Link nguy hiểm",
                "data": {"url": "javascript:alert(1)"},
            },
        },
    ]
    r = g.collect_events(evs, 20, g.ChatResult(session_id="s", baseline_seq=20))
    # Text sạch widget tag + giữ options
    assert r.reply_items == [{"seq": 21, "message_id": "m-opt", "text": "Bạn chọn phong cách nào?", "options": ["Hoạt hình", "Tả thực"]}]
    # Nhận diện đúng 3 loại media/file khác video
    assert [g.guess_media_kind(x) for x in r.resources] == ["image", "audio", "file"]
    # browser_task cùng id chỉ giữ bản mới nhất (seq=26), external_link bỏ Unicode isolate, chặn javascript: URL
    assert len(r.cards) == 3
    bt = next(c for c in r.cards if c["id"] == "bt-1")
    assert bt["seq"] == 26 and bt["title"] == "Wikipedia" and bt["status"] == "Hoàn tất"
    ext = next(c for c in r.cards if c["kind"] == "external_link" and c["url"])
    assert ext["title"] == "Tài liệu tham khảo" and ext["url"] == "https://example.com/guide"
    xss = next(c for c in r.cards if c["title"] == "Link nguy hiểm")
    assert xss["url"] is None


def test_send_session_turn_downloads_images_audio_files_and_cards(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    acc = store.add_account(viewer_id="111", cookies="hatch_sess=x", ua="UA", partition=str(tmp_path / "p"), cdp_port=9300)
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    monkeypatch.setattr(svc, "get_config", lambda: {"timeout_seconds": 120})
    monkeypatch.setattr(svc, "get_download_dir", lambda: tmp_path / "videos")
    monkeypatch.setattr(svc_mod, "MUSE_OUTPUT_DIR", tmp_path / "images")
    monkeypatch.setattr(svc_mod, "MUSE_FILES_DIR", tmp_path / "files")
    _FakeGW.instances = []
    monkeypatch.setattr(svc, "_connect", lambda a: _FakeGW())

    def fake_wait(gw, session_id, baseline, **kw):
        assert kw["want"] == {"image"}
        r = g.ChatResult(session_id=session_id, baseline_seq=baseline, reply_text="Đây nè 🐶")
        r.reply_items = [{"seq": 6, "message_id": "m-r", "text": "Đây nè 🐶", "options": ["Tạo biến thể khác"]}]
        r.resources = [
            {"path": "sandbox://workspace/imagine_media/dog.webp", "mime": "image/webp", "seq": 7, "message_id": "m-img", "label": "Ảnh dog"},
            {"path": "sandbox://workspace/out/bark.mp3", "mime": "audio/mpeg", "seq": 8, "message_id": "m-aud", "label": "bark.mp3"},
            {"path": "sandbox://workspace/out/notes.md", "mime": "text/markdown", "seq": 9, "message_id": "m-doc", "label": "notes.md"},
        ]
        r.cards = [{"id": "", "kind": "external_link", "title": "Docs", "subtitle": None, "url": "https://example.com", "status": None, "seq": 10, "message_id": "m-c"}]
        return r

    monkeypatch.setattr(svc_mod, "wait_for_result", fake_wait)
    res = svc.send_session_turn(acc["id"], None, "tạo 1 ảnh dog", want_kinds={"image"})
    assert res.ok and len(res.files) == 3 and len(res.cards) == 1
    assert [f["media_kind"] for f in res.files] == ["image", "audio", "file"]
    assert res.files[0]["preview_url"].startswith("/api/ai/muse/output?file=")
    assert res.files[1]["preview_url"].startswith("/api/ai/muse/file?file=")
    assert res.files[2]["filename"].endswith(".md")
