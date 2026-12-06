"""Dò cổng Chrome (CDP) phải trả lời NGAY khi cổng đóng.

Trên Windows, connect() tới cổng localhost không ai nghe mất ~2 giây mới bị từ chối. Dò bằng connect / urlopen làm
GET /api/settings/muse/accounts mất 1,5 s cho MỖI tài khoản (Chrome tắt) và trang Muse Studio đứng chờ lúc mở.
"""
from __future__ import annotations

import socket
import time
from pathlib import Path

from app.ai.muse import cdp
from app.core.chrome import find_free_cdp_port, port_listening


def _closed_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_port_listening_is_instant_and_correct():
    with socket.socket() as srv:
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]
        assert port_listening(port) is True
    closed = _closed_port()
    t = time.perf_counter()
    assert port_listening(closed) is False
    assert port_listening(0) is False
    assert time.perf_counter() - t < 0.2


def test_browser_info_on_closed_port_returns_none_without_waiting_for_timeout():
    port = _closed_port()
    t = time.perf_counter()
    assert cdp.browser_info(port, timeout=1.5) is None
    assert time.perf_counter() - t < 0.3, "dò Chrome đã tắt phải trả lời ngay, không chờ hết timeout"


def test_find_free_cdp_port_skips_busy_port_quickly():
    with socket.socket() as srv:
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        busy = srv.getsockname()[1]
        t = time.perf_counter()
        free = find_free_cdp_port(busy, span=5)
        assert free != busy and not port_listening(free)
        assert time.perf_counter() - t < 0.3


def test_muse_list_accounts_with_closed_chrome_is_fast(tmp_path, monkeypatch):
    from app.ai.muse import service as svc_mod
    from app.ai.muse.accounts import MuseAccountStore

    store = MuseAccountStore(tmp_path)
    for i in range(5):
        store.add_account(viewer_id=str(100 + i), cookies="hatch_sess=x", ua="UA",
                          partition=str(tmp_path / f"p{i}"), cdp_port=_closed_port())
    svc = svc_mod.MuseService()
    monkeypatch.setattr(svc_mod.MuseService, "get_store", staticmethod(lambda: store))
    t = time.perf_counter()
    res = svc.list_accounts()
    assert len(res["accounts"]) == 5 and not any(a["running"] for a in res["accounts"])
    assert time.perf_counter() - t < 0.5, "5 tài khoản Chrome tắt: danh sách phải về ngay"
