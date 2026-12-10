"""Client HTTP + WebSocket/Noise cho Meta Muse — không cần trình duyệt.

Luồng (đã kiểm chứng với tài khoản thật):
  1. HTTPS muse.ai bằng cookie (bắt buộc có `hatch_sess`), TLS giả Chrome (curl_cffi):
       POST /api/auth/check          -> access_token
       GET  /api/session             -> vm_id (VM riêng của tài khoản)
       POST /api/hatch/vm/wake       (khi VM đang ngủ)
       POST /api/hatch/token         -> hatch token
  2. wss://hatch.metaaivm.com/v1/noise?vm_id=..&auth_token=..  + bắt tay Noise XX (noise_xx.py)
  3. Mỗi lời gọi là một "request HTTP" bọc trong protobuf:
       NoiseTransportFrame{chunk_id, chunk_index, total_chunks, payload=ServiceRequest{service,
         payload=ServiceFrame{stream_id, request=ApplicationRequest{verb, path, headers, body, end_body}}}}
     Trả lời: ServiceResponse{payload=ServiceFrame{response | body_chunk | reset}}
  4. Agent nằm sau service `daemon` (0): chat.history, chat.stream, session.start…
     File agent tạo ra (`sandbox://workspace/…`) tải bằng GET /media/raw/<path> qua cùng đường hầm.

Giao thức tham khảo từ muse-cli (https://github.com/nikships/muse-cli, MIT License,
Copyright (c) 2026 Nik Ships): đường dẫn route, framing và cách chờ trả lời. Code ở đây
viết lại; protobuf được mã hóa tay theo schema nên không cần file descriptor.
API nội bộ của Muse không có phiên bản, có thể đổi bất cứ lúc nào.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import re
import struct
import threading
import time
import urllib.parse
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable, Optional

from curl_cffi import requests as rq
from curl_cffi.requests import WebSocket

from app.ai.muse.noise_xx import NoiseXX

MUSE_BASE = "https://muse.ai"
GATEWAY_HOST = "hatch.metaaivm.com"
IMPERSONATE = "chrome"
SERVICE_IDS = {"daemon": 0, "sentinel": 1, "vault": 2, "authd": 3, "ssh_access": 4, "yolk": 5}
RETRYABLE_WS_STATUS = (502, 503, 504)
TOKEN_CACHE_TTL = 600  # 10 phút: tránh spam auth/check + api/session + hatch/token mỗi lượt gửi
_WS_STATUS_RE = re.compile(r"Refused WebSocket upgrade:\s*(\d{3})|HTTP(?:/\d(?:\.\d)?)?\s+(\d{3})", re.I)
_TOKEN_QS_RE = re.compile(r"(auth_token=)[^&\s\"']+", re.I)
_CACHE_LOCK = threading.Lock()
_BOOTSTRAP_CACHE: dict[str, dict[str, Any]] = {}
_BOOTSTRAP_LOCKS: dict[str, threading.Lock] = {}
_BOOTSTRAP_HTTP = threading.local()
DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36"
)

# Các route dùng tới (trích từ bảng route của web client).
ROUTES: dict[str, dict[str, str]] = {
    "chat.history": {"http": "GET", "path": "/chat/history"},
    "chat.stream": {"http": "POST", "path": "/chat/stream"},
    "chat.cancel": {"http": "POST", "path": "/chat/cancel"},
    "sessions.list": {"http": "GET", "path": "/api/session/list"},
    "session.start": {"http": "POST", "path": "/session/start"},
    "session.rename": {"http": "POST", "path": "/session/rename"},
    "fs.write": {"http": "POST", "path": "/fs/write"},
    "fs.stat": {"http": "POST", "path": "/fs/stat"},
    "fs.rename": {"http": "POST", "path": "/fs/rename"},
    "fs.delete": {"http": "POST", "path": "/fs/delete"},
}

# Mỗi bản tin Noise tối đa 65535 byte (gồm 16 byte tag) -> chia payload thành khúc nhỏ hơn.
FRAME_CHUNK = 60000
# Theo web client: ghi file theo khúc 512 KB; ảnh luôn gửi thẳng trong tin nhắn; video < 60 MB và
# file khác < 10 MB gửi thẳng (data_base64), lớn hơn thì ghi vào sandbox rồi gửi file_ref.
UPLOAD_CHUNK = 524288
INLINE_VIDEO_MAX = 0x3C00000
INLINE_FILE_MAX = 0xA00000

SANDBOX_RE = re.compile(r"sandbox://[^\s)\]\"'>]+")


class MuseAuthError(RuntimeError):
    """Cookie hết hạn / chưa đăng nhập."""


class MuseGatewayError(RuntimeError):
    def __init__(self, status: int, detail: str):
        super().__init__(f"gateway status={status}: {detail}")
        self.status = status
        self.detail = detail


# --------------------------------------------------------------------------- protobuf (mã hóa tay)


def _varint(n: int) -> bytes:
    if n < 0:
        n += 1 << 64  # int64 âm -> 10 byte bù hai
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _key(field_no: int, wire: int) -> bytes:
    return _varint((field_no << 3) | wire)


def _f_varint(field_no: int, n: int) -> bytes:
    return _key(field_no, 0) + _varint(n)


def _f_bytes(field_no: int, data: bytes) -> bytes:
    return _key(field_no, 2) + _varint(len(data)) + data


def _read_varint(buf: bytes, i: int) -> tuple[int, int]:
    shift = n = 0
    while True:
        if i >= len(buf):
            raise ValueError("protobuf: varint cụt")
        b = buf[i]
        i += 1
        n |= (b & 0x7F) << shift
        if not b & 0x80:
            return n, i
        shift += 7
        if shift > 70:
            raise ValueError("protobuf: varint quá dài")


def _parse(buf: bytes) -> dict[int, list[Any]]:
    """Tách message thành {field_no: [giá trị…]} (varint -> int, length-delimited -> bytes)."""
    out: dict[int, list[Any]] = {}
    i = 0
    while i < len(buf):
        k, i = _read_varint(buf, i)
        fno, wire = k >> 3, k & 7
        if wire == 0:
            v, i = _read_varint(buf, i)
        elif wire == 2:
            ln, i = _read_varint(buf, i)
            v = bytes(buf[i : i + ln])
            i += ln
        elif wire == 1:
            v = bytes(buf[i : i + 8])
            i += 8
        elif wire == 5:
            v = bytes(buf[i : i + 4])
            i += 4
        else:
            raise ValueError(f"protobuf: wire type {wire} không hỗ trợ")
        out.setdefault(fno, []).append(v)
    return out


def _first(d: dict[int, list[Any]], fno: int, default: Any = None) -> Any:
    vals = d.get(fno)
    return vals[0] if vals else default


def _signed64(n: int) -> int:
    return n - (1 << 64) if n >= 1 << 63 else n


def encode_request(service: int, stream_id: int, verb: str, path: str, headers: dict[str, str], body: bytes) -> bytes:
    """ServiceRequest{service, payload=ServiceFrame{stream_id, request=ApplicationRequest{…}}}."""
    app = _f_bytes(1, verb.encode()) + _f_bytes(2, path.encode())
    for k, v in headers.items():
        app += _f_bytes(3, _f_bytes(1, k.encode()) + _f_bytes(2, v.encode()))
    if body:
        app += _f_bytes(4, body)
    app += _f_varint(5, 1)  # end_body = true
    frame = _f_varint(1, stream_id) + _f_bytes(2, app)
    return (_f_varint(1, service) if service else b"") + _f_bytes(2, frame)


def encode_transport(chunk_id: int, chunk_index: int, total: int, payload: bytes) -> bytes:
    """NoiseTransportFrame (các trường đều là proto3 optional nên ghi cả giá trị 0)."""
    return _f_varint(1, chunk_id) + _f_varint(2, chunk_index) + _f_varint(3, total) + _f_bytes(4, payload)


@dataclass
class Frame:
    """Một ServiceFrame đã giải mã."""

    stream_id: int
    kind: str  # response | body_chunk | reset | request | unknown
    status: int = 0
    headers: dict[str, str] = field(default_factory=dict)
    data: bytes = b""
    end_body: bool = False
    reset_code: int = 0
    reset_reason: str = ""


def decode_frame(service_response: bytes) -> Frame:
    sr = _parse(service_response)
    sf = _parse(_first(sr, 1, b""))
    sid = _signed64(_first(sf, 1, 0))
    if 3 in sf:  # ApplicationResponse
        r = _parse(sf[3][0])
        hdrs = {}
        for h in r.get(2, []):
            hp = _parse(h)
            hdrs[_first(hp, 1, b"").decode("utf-8", "replace").lower()] = _first(hp, 2, b"").decode("utf-8", "replace")
        status = _first(r, 1, 0)
        if status >= 1 << 31:
            status -= 1 << 32
        return Frame(sid, "response", status=status, headers=hdrs, data=_first(r, 3, b""), end_body=bool(_first(r, 4, 0)))
    if 4 in sf:  # BodyChunk
        c = _parse(sf[4][0])
        return Frame(sid, "body_chunk", data=_first(c, 1, b""), end_body=bool(_first(c, 2, 0)))
    if 5 in sf:  # Reset
        r = _parse(sf[5][0])
        return Frame(sid, "reset", reset_code=_first(r, 1, 0), reset_reason=_first(r, 2, b"").decode("utf-8", "replace"))
    if 2 in sf:
        return Frame(sid, "request")
    return Frame(sid, "unknown")


# --------------------------------------------------------------------------- HTTP bootstrap


def _web_headers(cookies: str, ua: str, access_token: Optional[str] = None) -> dict[str, str]:
    h = {
        "User-Agent": ua or DEFAULT_UA,
        "Referer": MUSE_BASE + "/",
        "Origin": MUSE_BASE,
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Cookie": cookies,
    }
    if access_token:
        h["Authorization"] = f"Bearer {access_token}"
    return h


def merge_cookies(cookies: str, response: Any) -> str:
    """Gộp Set-Cookie của muse.ai (nếu máy chủ xoay vòng phiên) vào chuỗi cookie hiện có."""
    jar: dict[str, str] = {}
    for part in cookies.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            jar[k.strip()] = v.strip()
    try:
        for c in response.cookies.jar:
            if "muse.ai" in (c.domain or "muse.ai") and c.value is not None:
                jar[c.name] = c.value
    except Exception:
        return cookies
    return "; ".join(f"{k}={v}" for k, v in jar.items())


def _cache_key(cookies: str) -> str:
    """Khóa cache theo băm SHA-256 của hatch_sess (không lưu cookie gốc làm khóa)."""
    m = re.search(r"(?:^|;\s*)hatch_sess=([^;]+)", cookies or "")
    raw = m.group(1).strip() if m else (cookies or "")
    return hashlib.sha256(raw.encode("utf-8", "ignore")).hexdigest()


def _bootstrap_lock(key: str) -> threading.Lock:
    """Khóa singleflight theo tài khoản: nhiều Side Chat cùng lúc chỉ chạy cold bootstrap đúng 1 lần."""
    with _CACHE_LOCK:
        lk = _BOOTSTRAP_LOCKS.get(key)
        if lk is None:
            lk = _BOOTSTRAP_LOCKS[key] = threading.Lock()
        return lk


def clear_bootstrap_cache(cookies: Optional[str] = None) -> None:
    """Xóa cache token/vm_id (một tài khoản hoặc toàn bộ)."""
    with _CACHE_LOCK:
        if cookies is None:
            _BOOTSTRAP_CACHE.clear()
        else:
            _BOOTSTRAP_CACHE.pop(_cache_key(cookies), None)


def _clear_bootstrap_cache_if_matches(cookies: str, stale_token: Optional[str]) -> None:
    """Chỉ xóa cache nếu vẫn giữ đúng token cũ (tránh xóa nhầm token mới luồng khác vừa nạp)."""
    key = _cache_key(cookies)
    with _CACHE_LOCK:
        entry = _BOOTSTRAP_CACHE.get(key)
        if entry and (stale_token is None or entry.get("hatch_token") == stale_token):
            _BOOTSTRAP_CACHE.pop(key, None)


@contextlib.contextmanager
def _http_bootstrap_session():
    """Giữ chung 1 phiên HTTPS keep-alive qua auth/check -> api/session -> hatch/token (bỏ 2 lần bắt tay TLS)."""
    existing = getattr(_BOOTSTRAP_HTTP, "session", None)
    if existing is not None:
        yield existing
        return
    session_cls = getattr(rq, "Session", None)
    if session_cls is None:
        yield None
        return
    sess = session_cls(impersonate=IMPERSONATE)
    _BOOTSTRAP_HTTP.session = sess
    try:
        yield sess
    finally:
        _BOOTSTRAP_HTTP.session = None
        try:
            sess.close()
        except Exception:
            pass


def _http_post(url: str, **kwargs: Any) -> Any:
    sess = getattr(_BOOTSTRAP_HTTP, "session", None)
    if sess is not None:
        try:
            sess.cookies.clear()
        except Exception:
            pass
        return sess.post(url, **kwargs)
    return rq.post(url, impersonate=IMPERSONATE, **kwargs)


def _http_get(url: str, **kwargs: Any) -> Any:
    sess = getattr(_BOOTSTRAP_HTTP, "session", None)
    if sess is not None:
        try:
            sess.cookies.clear()
        except Exception:
            pass
        return sess.get(url, **kwargs)
    return rq.get(url, impersonate=IMPERSONATE, **kwargs)


def _get_cached_bootstrap(cookies: str) -> Optional[dict[str, Any]]:
    key = _cache_key(cookies)
    with _CACHE_LOCK:
        entry = _BOOTSTRAP_CACHE.get(key)
        if not entry:
            return None
        if time.monotonic() >= entry.get("expires_at", 0):
            _BOOTSTRAP_CACHE.pop(key, None)
            return None
        return dict(entry)


def _jwt_ttl(token: str, default_ttl: float = TOKEN_CACHE_TTL) -> float:
    """Đọc hạn `exp` nếu token là JWT để không cache quá thời hạn thật."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return default_ttl
        padded = parts[1] + "=" * (-len(parts[1]) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
        exp = float(payload.get("exp") or 0)
        if exp > 0:
            rem = exp - time.time() - 60.0
            if rem <= 0:
                return 0.0
            return min(default_ttl, rem)
    except Exception:
        pass
    return default_ttl


def _set_cached_bootstrap(
    cookies: str,
    *,
    viewer_id: str,
    access_token: str,
    vm_id: str,
    token: str,
    merged_cookies: str,
) -> None:
    ttl = _jwt_ttl(token, TOKEN_CACHE_TTL)
    if ttl <= 0:
        return
    entry = {
        "viewer_id": viewer_id,
        "access_token": access_token,
        "vm_id": vm_id,
        "hatch_token": token,
        "cookies": merged_cookies,
        "expires_at": time.monotonic() + ttl,
    }
    with _CACHE_LOCK:
        _BOOTSTRAP_CACHE[_cache_key(cookies)] = entry
        if merged_cookies and merged_cookies != cookies:
            _BOOTSTRAP_CACHE[_cache_key(merged_cookies)] = entry


def _sanitize_error(text: str) -> str:
    cleaned = _TOKEN_QS_RE.sub(r"\1***", str(text or ""))
    cleaned = re.sub(r"\s*See https://curl\.se/\S+.*$", "", cleaned, flags=re.I)
    return cleaned.strip()[:260]


def auth_check(cookies: str, ua: str = "") -> dict[str, Any]:
    """POST /api/auth/check -> {ok, access_token, viewer_id, …, "_cookies": cookie đã gộp}.

    Lỗi phiên (401/403/ok=False) -> MuseAuthError. Lỗi 429/5xx -> MuseGatewayError (không đánh dấu hết phiên oan).
    """
    try:
        r = _http_post(MUSE_BASE + "/api/auth/check", headers=_web_headers(cookies, ua), data=b"", timeout=20)
    except Exception as exc:
        raise MuseGatewayError(-1, f"Lỗi mạng khi xác thực Muse: {_sanitize_error(exc)}")
    if r.status_code == 429:
        raise MuseGatewayError(429, "Muse đang giới hạn tần suất (auth/check HTTP 429) — đợi 1–2 phút rồi thử lại.")
    if r.status_code >= 500:
        raise MuseGatewayError(r.status_code, f"Muse tạm lỗi máy chủ (auth/check HTTP {r.status_code}). Thử lại sau ít phút.")
    data: dict[str, Any] = {}
    try:
        data = r.json()
    except ValueError:
        pass
    if r.status_code != 200 or not data.get("ok") or not data.get("access_token"):
        raise MuseAuthError(f"Muse từ chối phiên đăng nhập (auth/check HTTP {r.status_code}). Hãy đăng nhập lại tài khoản.")
    data["_cookies"] = merge_cookies(cookies, r)
    return data


def _clean_error_text(text: str, status_code: int) -> str:
    cleaned = (text or "").strip()
    if "<html" in cleaned.lower() or "<body" in cleaned.lower():
        m = re.search(r"<body[^>]*>(.*?)</body>", cleaned, re.IGNORECASE | re.DOTALL)
        if m:
            body_text = re.sub(r"<[^>]+>", " ", m.group(1)).strip()
            if body_text:
                cleaned = re.sub(r"\s+", " ", body_text)
        else:
            cleaned = f"máy chủ trả về trang lỗi HTML"
    if "AsyncSocketException" in cleaned or "errno = 104" in cleaned or "Connection reset" in cleaned:
        cleaned = "kết nối socket bị ngắt (Connection reset by peer)"
    return cleaned[:200]


def session_info(cookies: str, ua: str = "") -> dict[str, Any]:
    try:
        r = _http_get(MUSE_BASE + "/api/session?vm_state=live", headers=_web_headers(cookies, ua), timeout=20)
    except Exception as exc:
        raise MuseGatewayError(-1, f"Lỗi mạng khi kết nối api/session: {_sanitize_error(exc)}")
    if r.status_code in (401, 403):
        raise MuseAuthError(f"api/session HTTP {r.status_code}: cookie hết hạn.")
    if r.status_code == 429:
        raise MuseGatewayError(429, "Muse đang giới hạn tần suất (api/session HTTP 429) — đợi 1–2 phút rồi thử lại.")
    try:
        return r.json()
    except ValueError:
        err_msg = _clean_error_text(r.text, r.status_code)
        raise MuseGatewayError(r.status_code, f"api/session HTTP {r.status_code}: {err_msg}")


def wake_vm(cookies: str, ua: str, access_token: str, vm_id: str) -> None:
    _http_post(
        MUSE_BASE + "/api/hatch/vm/wake",
        headers=_web_headers(cookies, ua, access_token),
        json={"vm_id": vm_id, "retry_count": 0, "connect_attempt_id": str(uuid.uuid4())},
        timeout=20,
    )


def resolve_vm(cookies: str, ua: str, access_token: str, wait_seconds: float = 90) -> str:
    """vm_id của tài khoản; chỉ chờ đánh thức khi VM thực sự đang ngủ/khởi động (tránh treo 90s với vm_state=UNKNOWN)."""
    deadline = time.time() + wait_seconds
    woke = False
    known_vm_id: Optional[str] = None
    last: dict[str, Any] = {}
    last_err: Optional[Exception] = None
    attempt = 0
    backoff_steps = (3.0, 5.0, 8.0, 12.0)
    while True:
        try:
            last = session_info(cookies, ua)
            last_err = None
        except MuseGatewayError as exc:
            last_err = exc
            # Các mã 5xx (500, 502, 503, 504) hoặc lỗi socket (-1) là tạm thời trong khi VM khởi động/ngủ.
            # HTTP 429 thoát ngay — không lặp tiếp gây nặng thêm rate limit.
            if exc.status not in (-1, 500, 502, 503, 504):
                raise
            if time.time() >= deadline:
                if known_vm_id:
                    return known_vm_id
                raise
            delay = backoff_steps[min(attempt, len(backoff_steps) - 1)]
            attempt += 1
            time.sleep(min(delay, max(0.1, deadline - time.time())))
            continue

        vm_id = last.get("vm_id") or known_vm_id
        if vm_id:
            known_vm_id = vm_id
        state = str(last.get("vm_state") or "").upper()
        # Meta hiện thường trả vm_state="UNKNOWN" ngay cả khi VM đã sẵn sàng.
        # Không lặp chờ 90s cho "UNKNOWN" — kết nối thẳng; nếu VM thực sự đang ngủ, _open_websocket sẽ gọi wake_vm + retry.
        if vm_id and state in ("", "RUNNING", "UNKNOWN"):
            return vm_id
        if vm_id and not woke:
            try:
                wake_vm(cookies, ua, access_token, vm_id)
                woke = True
            except Exception:
                pass
        if time.time() > deadline:
            if vm_id:
                return vm_id  # thử kết nối luôn, gateway sẽ báo lỗi rõ hơn
            if last_err:
                raise last_err
            raise MuseGatewayError(-1, f"VM Muse chưa sẵn sàng: {json.dumps(last)[:200]}")
        delay = backoff_steps[min(attempt, len(backoff_steps) - 1)]
        attempt += 1
        time.sleep(min(delay, max(0.1, deadline - time.time())))


def hatch_token(cookies: str, ua: str, access_token: str, vm_id: str) -> str:
    try:
        r = _http_post(
            MUSE_BASE + "/api/hatch/token",
            headers=_web_headers(cookies, ua, access_token),
            json={"vmAddress": f"wss://{vm_id}.metaaivm.com/", "vmName": vm_id},
            timeout=20,
        )
    except Exception as exc:
        raise MuseGatewayError(-1, f"Lỗi mạng khi lấy hatch token: {_sanitize_error(exc)}")
    if r.status_code == 429:
        raise MuseGatewayError(429, "Muse đang giới hạn tần suất (hatch/token HTTP 429) — đợi 1–2 phút rồi thử lại.")
    if r.status_code >= 500:
        clean_err = _clean_error_text(r.text, r.status_code)
        raise MuseGatewayError(r.status_code, f"Muse tạm lỗi máy chủ (hatch/token HTTP {r.status_code}): {clean_err}")
    try:
        tok = r.json().get("token")
    except ValueError:
        tok = None
    if r.status_code in (401, 403):
        clean_err = _clean_error_text(r.text, r.status_code)
        raise MuseAuthError(f"hatch/token HTTP {r.status_code}: {clean_err}")
    if r.status_code != 200 or not tok:
        clean_err = _clean_error_text(r.text, r.status_code)
        raise MuseGatewayError(r.status_code, f"hatch/token HTTP {r.status_code}: {clean_err}")
    return tok


def _extract_ws_status(exc: Exception, captured_status: Optional[int] = None) -> Optional[int]:
    if captured_status is not None:
        return captured_status
    m = _WS_STATUS_RE.search(str(exc))
    if not m:
        return None
    raw = m.group(1) or m.group(2)
    return int(raw) if raw and raw.isdigit() else None


def _parse_retry_after(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    try:
        val = float(raw.strip())
        return val if val > 0 else None
    except ValueError:
        return None


def _open_websocket(
    url: str,
    ua: str,
    connect_timeout: float,
    *,
    on_wake: Optional[Callable[[], None]] = None,
) -> WebSocket:
    """Mở WebSocket tới hatch.metaaivm.com có backoff cho 502/503/504 và 429, không lộ lỗi curl thô."""
    try:
        from curl_cffi.const import CurlOpt
        header_opt = CurlOpt.HEADERFUNCTION
    except Exception:
        header_opt = None

    woke = False
    retry_429_used = False
    retry_5xx_delays = (2.0, 4.0, 6.0, 8.0, 10.0)
    attempt_5xx = 0

    while True:
        captured: dict[str, Any] = {"status": None, "retry_after": None}

        def _on_header(line: bytes) -> int:
            try:
                text = line.decode("latin-1", "ignore").strip()
                if text.upper().startswith("HTTP/"):
                    parts = text.split()
                    if len(parts) >= 2 and parts[1].isdigit():
                        captured["status"] = int(parts[1])
                elif ":" in text:
                    k, v = text.split(":", 1)
                    if k.strip().lower() == "retry-after":
                        captured["retry_after"] = v.strip()
            except Exception:
                pass
            return len(line)

        ws = WebSocket()
        kwargs: dict[str, Any] = {
            "impersonate": IMPERSONATE,
            "timeout": connect_timeout,
            "verify": True,  # mặc định của curl_cffi WebSocket là KHÔNG kiểm chứng chỉ
            "headers": {"Origin": MUSE_BASE, "User-Agent": ua},
        }
        if header_opt is not None:
            kwargs["curl_options"] = {header_opt: _on_header}

        try:
            try:
                ws.connect(url, **kwargs)
            except TypeError:
                kwargs.pop("curl_options", None)
                ws.connect(url, **kwargs)
            return ws
        except Exception as exc:
            try:
                ws.close()
            except Exception:
                pass
            status = _extract_ws_status(exc, captured["status"])
            if status in (401, 403):
                raise MuseAuthError(f"Gateway Muse từ chối phiên kết nối (HTTP {status}). Hãy đăng nhập lại tài khoản.") from None
            if status == 429:
                if not retry_429_used:
                    retry_429_used = True
                    wait = _parse_retry_after(captured["retry_after"]) or 5.0
                    time.sleep(min(15.0, max(3.0, wait)))
                    continue
                raise MuseGatewayError(
                    429,
                    "Gateway Muse đang giới hạn tần suất (HTTP 429 — quá nhiều kết nối từ IP hoặc tài khoản này). "
                    "Đợi 1–2 phút rồi thử lại, và đóng bớt tab muse.ai nếu đang mở.",
                ) from None
            if status in RETRYABLE_WS_STATUS:
                if attempt_5xx < len(retry_5xx_delays):
                    if not woke and on_wake is not None:
                        woke = True
                        try:
                            on_wake()
                        except Exception:
                            pass
                    time.sleep(retry_5xx_delays[attempt_5xx])
                    attempt_5xx += 1
                    continue
                raise MuseGatewayError(
                    status,
                    f"Gateway Muse tạm không khả dụng (HTTP {status} — VM đang khởi động lại). Thử lại sau ít phút.",
                ) from None
            if status is not None and status >= 300:
                raise MuseGatewayError(status, f"Gateway Muse từ chối kết nối WebSocket (HTTP {status}).") from None
            if "timeout" in type(exc).__name__.lower() or "timed out" in str(exc).lower():
                raise MuseGatewayError(-1, "Hết thời gian mở kết nối WebSocket tới gateway Muse.") from None
            raise MuseGatewayError(-1, f"Không mở được kết nối WebSocket tới Muse: {_sanitize_error(exc)}") from None


# --------------------------------------------------------------------------- gateway


def media_path(ref: Any) -> str:
    """sandbox://… / URL media / dict resource -> /media/raw/<path>."""
    if isinstance(ref, dict):
        ref = (ref.get("variants") or {}).get("original") or ref.get("path") or ref.get("url")
        if not ref:
            raise ValueError("resource không có path")
    ref = str(ref)
    if ref.startswith("sandbox://"):
        rel = ref[len("sandbox://") :]
    elif ref.startswith(("https://", "http://")):
        rel = urllib.parse.urlsplit(ref).path
    else:
        rel = ref
    rel = rel.lstrip("/")
    if rel.startswith("media/raw/"):
        rel = rel[len("media/raw/") :]
    rel = urllib.parse.unquote(rel)
    if not rel or ".." in rel.split("/"):
        raise ValueError(f"đường dẫn sandbox không hợp lệ: {ref!r}")
    return "/media/raw/" + urllib.parse.quote(rel, safe="/")


class MuseGateway:
    """Một kết nối đã xác thực tới VM Muse của một tài khoản.

    Chỉ một luồng được đọc frame tại một thời điểm (đọc song song làm lệch nonce Noise).
    """

    def __init__(
        self,
        cookies: str,
        ua: str = "",
        vm_id: Optional[str] = None,
        connect_timeout: float = 25,
        *,
        use_cache: bool = True,
    ):
        if "hatch_sess=" not in cookies:
            raise MuseAuthError("Cookie Muse thiếu hatch_sess — hãy đăng nhập lại tài khoản.")
        self.cookies = cookies
        self.ua = ua or DEFAULT_UA
        self._lock_send = threading.Lock()
        self._lock_recv = threading.Lock()
        self._chunks: dict[int, dict[int, bytes]] = {}
        self._stream = 1
        self.ws: Any = None

        can_cache = use_cache and vm_id is None
        key = _cache_key(cookies)
        for attempt in range(2):
            cached = _get_cached_bootstrap(cookies) if can_cache else None
            used_cache = cached is not None
            if used_cache:
                self.cookies = cached["cookies"] or cookies
                self.viewer_id = cached["viewer_id"]
                access_token = cached["access_token"]
                self.vm_id = cached["vm_id"]
                token = cached["hatch_token"]
            else:
                # Singleflight theo tài khoản: các luồng mở song song lúc cache nguội chỉ bootstrap 1 lần
                with _bootstrap_lock(key):
                    cached = _get_cached_bootstrap(cookies) if can_cache else None
                    if cached is not None:
                        used_cache = True
                        self.cookies = cached["cookies"] or cookies
                        self.viewer_id = cached["viewer_id"]
                        access_token = cached["access_token"]
                        self.vm_id = cached["vm_id"]
                        token = cached["hatch_token"]
                    else:
                        with _http_bootstrap_session():
                            auth = auth_check(cookies, self.ua)
                            self.cookies = auth.get("_cookies") or cookies  # lưu lại nếu máy chủ xoay vòng cookie
                            self.viewer_id = str(auth.get("viewer_id") or "")
                            access_token = auth["access_token"]
                            self.vm_id = vm_id or resolve_vm(self.cookies, self.ua, access_token)
                            token = hatch_token(self.cookies, self.ua, access_token, self.vm_id)
                        if use_cache:
                            _set_cached_bootstrap(
                                cookies,
                                viewer_id=self.viewer_id,
                                access_token=access_token,
                                vm_id=self.vm_id,
                                token=token,
                                merged_cookies=self.cookies,
                            )

            url = (
                f"wss://{GATEWAY_HOST}/v1/noise?vm_id={self.vm_id}"
                f"&auth_token={urllib.parse.quote(token, safe='')}&app_id=hatch-web"
            )
            try:
                self.ws = _open_websocket(
                    url,
                    self.ua,
                    connect_timeout,
                    on_wake=lambda c=self.cookies, u=self.ua, a=access_token, v=self.vm_id: wake_vm(c, u, a, v),
                )
                self.noise = NoiseXX(initiator=True)
                self.ws.send_bytes(self.noise.write_message(b""), timeout=connect_timeout)
                m2, _ = self.ws.recv(timeout=connect_timeout)
                self.noise.read_message(bytes(m2))
                self.ws.send_bytes(self.noise.write_message(b""), timeout=connect_timeout)
                return
            except MuseAuthError:
                self.close()
                _clear_bootstrap_cache_if_matches(cookies, token)
                if used_cache and attempt == 0:
                    continue
                raise
            except MuseGatewayError as exc:
                self.close()
                if used_cache and attempt == 0 and exc.status in (400, 404, 410):
                    _clear_bootstrap_cache_if_matches(cookies, token)
                    continue
                raise
            except BaseException:
                self.close()
                raise

    # ---- vào / ra
    def __enter__(self) -> "MuseGateway":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def close(self) -> None:
        try:
            self.ws.close()
        except Exception:
            pass

    # ---- frame thấp
    def _send(self, service: int, payload: bytes) -> None:
        """Gửi một ServiceRequest; payload lớn được chia nhiều frame cùng chunk_id."""
        chunk_id = struct.unpack("<q", os.urandom(8))[0]
        parts = [payload[i : i + FRAME_CHUNK] for i in range(0, len(payload), FRAME_CHUNK)] or [b""]
        with self._lock_send:
            for idx, part in enumerate(parts):
                frame = encode_transport(chunk_id, idx, len(parts), part)
                self.ws.send_bytes(self.noise.encrypt(frame))

    def _read(self, deadline: Optional[float]) -> Frame:
        with self._lock_recv:
            while True:
                remaining = None if deadline is None else deadline - time.monotonic()
                if remaining is not None and remaining <= 0:
                    raise TimeoutError("gateway Muse không trả lời kịp")
                try:
                    data, _flags = self.ws.recv(timeout=remaining)
                except Exception as e:
                    if "timeout" in type(e).__name__.lower() or "timed out" in str(e).lower():
                        raise TimeoutError("gateway Muse không trả lời kịp") from None
                    raise
                ntf = _parse(self.noise.decrypt(bytes(data)))
                payload = _first(ntf, 4, b"")
                total = _first(ntf, 3, 1) or 1
                if total == 1:
                    break
                cid = _signed64(_first(ntf, 1, 0))
                parts = self._chunks.setdefault(cid, {})
                parts[_first(ntf, 2, 0)] = payload
                if all(i in parts for i in range(total)):
                    del self._chunks[cid]
                    payload = b"".join(parts[i] for i in range(total))
                    break
        return decode_frame(payload)

    def open(
        self,
        method: str,
        body: Any = None,
        query: Optional[dict[str, Any]] = None,
        route: Optional[dict[str, str]] = None,
    ) -> int:
        """Gửi một request, trả stream_id (không chờ trả lời)."""
        route = route or ROUTES[method]
        path = route["path"]
        if query:
            qs = urllib.parse.urlencode({k: v for k, v in query.items() if v is not None}, doseq=True)
            if qs:
                path += ("&" if "?" in path else "?") + qs
        raw = b"" if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        headers = {"x-request-id": str(uuid.uuid4())}
        if raw:
            headers["content-type"] = "application/json"
        sid = self._stream
        self._stream += 1
        self._send(
            SERVICE_IDS.get(route.get("service", "daemon"), 0),
            encode_request(SERVICE_IDS.get(route.get("service", "daemon"), 0), sid, route["http"], path, headers, raw),
        )
        return sid

    def request(
        self,
        method: str,
        body: Any = None,
        query: Optional[dict[str, Any]] = None,
        timeout: float = 30,
        route: Optional[dict[str, str]] = None,
        sink: Optional[Callable[[bytes], None]] = None,
    ) -> bytes:
        """Request một lần; trả body (hoặc đẩy từng mảnh vào sink)."""
        route = route or ROUTES[method]
        if route["http"] == "GET" and body is not None and query is None:
            query, body = body, None
        sid = self.open(method, body, query, route)
        deadline = time.monotonic() + timeout
        status: Optional[int] = None
        ok_parts: list[bytes] = []
        err_parts: list[bytes] = []
        done = False

        def feed(data: bytes) -> None:
            if not data:
                return
            if status is not None and 200 <= status < 300:
                (sink or ok_parts.append)(data)
            else:
                err_parts.append(data)

        while not done:
            fr = self._read(deadline)
            if fr.stream_id != sid:
                continue
            if fr.kind == "response":
                status = fr.status
                feed(fr.data)
                done = fr.end_body
            elif fr.kind == "body_chunk" and status is not None:
                feed(fr.data)
                done = fr.end_body
            elif fr.kind == "reset":
                raise MuseGatewayError(-1, f"stream reset {fr.reset_code}: {fr.reset_reason}")
        if status is None or not (200 <= status < 300):
            raise MuseGatewayError(status or -1, b"".join(err_parts)[:500].decode("utf-8", "replace"))
        return b"".join(ok_parts)

    def call_json(self, method: str, body: Any = None, query: Optional[dict[str, Any]] = None, timeout: float = 30) -> Any:
        raw = self.request(method, body, query, timeout)
        try:
            d = json.loads(raw) if raw else {}
        except ValueError:
            raise MuseGatewayError(-1, f"trả lời không phải JSON: {raw[:200]!r}")
        if isinstance(d, dict) and d.get("ok") is False:
            raise MuseGatewayError(-1, f"lỗi API: {d.get('error')}")
        return d.get("result", d) if isinstance(d, dict) else d

    def download(self, ref: Any, dest: str, timeout: float = 600) -> int:
        """Tải một file trong sandbox của agent về `dest` (ghi .part rồi đổi tên; tự dọn .part nếu lỗi). Trả số byte."""
        route = {"http": "GET", "path": media_path(ref)}
        tmp = dest + ".part"
        written = 0
        try:
            with open(tmp, "wb") as fh:

                def sink(data: bytes) -> None:
                    nonlocal written
                    fh.write(data)
                    written += len(data)

                self.request("media.raw", timeout=timeout, route=route, sink=sink)
            os.replace(tmp, dest)
            return written
        except BaseException:
            try:
                if os.path.exists(tmp):
                    os.unlink(tmp)
            except OSError:
                pass
            raise

    # ---- chat
    def history(self, session_id: Optional[str] = None, limit: int = 20) -> list[dict]:
        q: dict[str, Any] = {"limit": limit}
        if session_id:
            q["session_id"] = session_id
        evs = self.call_json("chat.history", query=q).get("chat_events", [])
        return sorted(evs, key=lambda e: e.get("seq") or 0)

    def session_status(self, session_id: Optional[str]) -> Optional[str]:
        """Trạng thái chạy hiện tại của một Side Chat từ `sessions.list` ('running' | 'completed' | ...), None nếu không rõ."""
        if not session_id:
            return None
        try:
            rows = self.call_json("sessions.list", timeout=10).get("sessions", [])
        except Exception:
            return None
        for row in rows:
            if row.get("session_id") == session_id:
                st = str(row.get("status") or "").strip().lower()
                return st or None
        return None

    def start_session(self, title: Optional[str] = None) -> str:
        res = self.call_json(
            "session.start",
            body={"method": "/api/session/start", "params": {"origin": "fresh", "lifecycle": "persistent"}},
        )
        sid = res.get("session_id") or res.get("id")
        if not sid:
            raise MuseGatewayError(-1, f"session.start không trả session_id: {res}")
        if title:
            try:
                self.call_json("session.rename", body={"session_id": sid, "title": title[:80]})
            except Exception:
                pass  # tên chat không quan trọng
        return sid

    def send_text(self, text: str, node_id: str, session_id: Optional[str] = None) -> int:
        return self.send_items([{"type": "text", "text": text}], node_id, session_id)

    def send_items(
        self, items: list[dict], node_id: str, session_id: Optional[str] = None, in_reply_to: Optional[str] = None
    ) -> int:
        """Gửi một tin nhắn (chữ + đính kèm) — đúng body `chat.stream` của web client.

        `in_reply_to` = `message_id` của tin được trích dẫn (vd. tin chứa video cần sửa). Muse ghi quan hệ này
        vào sự kiện `message.user` dưới dạng `reply_to_message_id` (muse-cli docs/PROTOCOL.md, kiểm chứng 2026-12-06).
        """
        body: dict[str, Any] = {"items": items, "node_id": node_id, "capabilities": {}}
        if session_id:
            body["session_id"] = session_id
        if in_reply_to:
            body["in_reply_to"] = in_reply_to
        return self.open("chat.stream", body=body)

    def upload_file(self, local_path: str, remote_path: str, timeout: float = 120) -> None:
        """Ghi file vào sandbox: /fs/write theo khúc 512 KB (nhiều khúc thì ghi file tạm rồi đổi tên)."""
        size = os.path.getsize(local_path)
        n_chunks = max(1, -(-size // UPLOAD_CHUNK))
        staged = n_chunks > 1
        folder = remote_path.rsplit("/", 1)[0] + "/" if "/" in remote_path else ""
        target = f"{folder}.upload-{uuid.uuid4()}.part" if staged else remote_path
        try:
            with open(local_path, "rb") as fh:
                for i in range(n_chunks):
                    data = fh.read(UPLOAD_CHUNK)
                    self.call_json(
                        "fs.write",
                        body={
                            "path": target,
                            "data_base64": base64.b64encode(data).decode(),
                            "overwrite": i == 0,
                            "append": i != 0,
                            "create_parent": i == 0,
                        },
                        timeout=timeout,
                    )
            if staged:
                st = self.call_json("fs.stat", body={"path": target})
                if st.get("kind") != "file" or st.get("size") != size:
                    raise MuseGatewayError(-1, f"file tải lên sai kích thước ({st.get('size')} != {size})")
                self.call_json(
                    "fs.rename",
                    body={"source": target, "destination": remote_path, "create_parent": True, "overwrite": True},
                )
        except BaseException:
            if staged:
                try:
                    self.call_json("fs.delete", body={"path": target, "recursive": False})
                except Exception:
                    pass
            raise

    def attachment_items(self, paths: Iterable[str]) -> list[dict]:
        """File trên máy -> items đính kèm theo đúng quy tắc của web client."""
        items: list[dict] = []
        for p in paths:
            name = os.path.basename(p)
            mime = guess_mime(name)
            size = os.path.getsize(p)
            category = mime.split("/", 1)[0]
            if category == "image":
                items.append({"type": "image", "mime_type": mime, "data_base64": _b64file(p), "filename": name})
                continue
            limit = INLINE_VIDEO_MAX if category == "video" else INLINE_FILE_MAX
            if size < limit:
                items.append({"type": "file", "mime_type": mime, "data_base64": _b64file(p), "filename": name})
                continue
            remote = upload_path_for(name)
            self.upload_file(p, remote)
            items.append({"type": "file_ref", "mime_type": mime, "path": remote, "filename": name})
        return items


# --------------------------------------------------------------------------- đọc sự kiện chat


def node_id_for(viewer_id: str) -> str:
    """node_id ổn định cho một tài khoản (web client tự sinh 16 hex và giữ cố định)."""
    return hashlib.sha256(f"creatorflow-muse:{viewer_id}".encode()).hexdigest()[:16]


_MIME = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
    ".heic": "image/heic", ".bmp": "image/bmp", ".avif": "image/avif",
    ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4",
    ".aac": "audio/aac", ".flac": "audio/flac", ".opus": "audio/opus",
    ".pdf": "application/pdf", ".md": "text/markdown", ".txt": "text/plain", ".json": "application/json",
    ".csv": "text/csv", ".srt": "application/x-subrip", ".zip": "application/zip", ".html": "text/html",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

_WIDGET_TAG_RE = re.compile(r"\[{1,2}hatch_widget:[^\]\s]+\]{1,2}")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")


def guess_mime(name: str) -> str:
    return _MIME.get(os.path.splitext(name)[1].lower(), "application/octet-stream")


def _b64file(path: str) -> str:
    with open(path, "rb") as fh:
        return base64.b64encode(fh.read()).decode()


def upload_path_for(filename: str) -> str:
    """Giống web client: workspace/user/files/<tên an toàn>_<n>_<4 ký tự><đuôi>."""
    stem, ext = os.path.splitext(filename)
    stem = re.sub(r"[^a-zA-Z0-9._-]", "_", stem) or "file"
    ext = re.sub(r"[^a-zA-Z0-9.]", "_", ext)
    return f"workspace/user/files/{stem}_{int(time.time() * 1000) % 100000}_{uuid.uuid4().hex[:4]}{ext}"


def _payload(ev: dict) -> dict:
    p = ev.get("payload")
    return p if isinstance(p, dict) else {}


def _plain_text(s: Any) -> str:
    """Bỏ ký tự cô lập Unicode (U+2068/U+2069) và thẻ widget nội bộ của Muse."""
    if not isinstance(s, str):
        return ""
    cleaned = s.replace("\u2068", "").replace("\u2069", "")
    cleaned = _WIDGET_TAG_RE.sub("", cleaned)
    return cleaned.strip()


def event_text(ev: dict) -> str:
    p = _payload(ev)
    return _plain_text(p.get("display_text") or p.get("content") or "")


def event_options(ev: dict) -> list[str]:
    """Các nút gợi ý chọn nhanh (`payload.widgets[]`, kind='option') mà Muse đính kèm vào câu trả lời."""
    p = _payload(ev)
    out: list[str] = []
    for w in p.get("widgets") or []:
        if not isinstance(w, dict) or w.get("kind") != "option":
            continue
        for opt in (w.get("data") or {}).get("options") or []:
            if isinstance(opt, str):
                t = _plain_text(opt)
                if t and t not in out:
                    out.append(t)
    return out


def _safe_http_url(url: Any) -> Optional[str]:
    if not isinstance(url, str):
        return None
    u = url.strip()
    if u.startswith(("https://", "http://")):
        return u
    return None


def event_card(ev: dict) -> Optional[dict]:
    """Trích thẻ hiển thị (liên kết ngoài, Space build, browser_task…) từ `delta.presentation` không có file sandbox."""
    if ev.get("event_name") != "delta.presentation":
        return None
    p = _payload(ev)
    kind = str(p.get("kind") or "").strip()
    d = p.get("data") if isinstance(p.get("data"), dict) else {}
    shown = _plain_text(p.get("display_text"))
    fallback = _plain_text(p.get("fallback_text"))
    link = _MD_LINK_RE.search(shown) or _MD_LINK_RE.search(fallback)
    title = link.group(1).strip() if link else shown
    subtitle: Optional[str] = None
    url: Optional[str] = _safe_http_url(link.group(2)) if link else None
    status: Optional[str] = None

    if kind == "external_link":
        url = _safe_http_url(d.get("url")) or url
        subtitle = _plain_text(d.get("subtitle") or d.get("description")) or None
    elif kind == "internal_link_action_card":
        title = _plain_text(d.get("title")) or title
        subtitle = _plain_text(d.get("subtitle")) or None
        inner = d.get("data") if isinstance(d.get("data"), dict) else {}
        url = _safe_http_url(inner.get("url")) or url
    elif kind == "space_build_completed":
        title = _plain_text(d.get("display_name")) or title
        subtitle = _plain_text(d.get("summary")) or None
        if title and subtitle and subtitle.startswith(title):
            subtitle = subtitle[len(title):].lstrip(" \u2014-–:,.") or None
    elif kind == "browser_task":
        site = d.get("current_site") if isinstance(d.get("current_site"), dict) else {}
        if d.get("activity_title_source") == "state":
            shown = _plain_text(site.get("page_title")) or shown
        title = shown or _plain_text(site.get("page_title")) or "Tác vụ trình duyệt"
        subtitle = _plain_text(site.get("domain")) or None
        status = _plain_text(d.get("display_state") or d.get("status")) or None
        url = _safe_http_url(site.get("url")) or url
    elif kind in ("html", "voice_options"):
        title = title or ("Nội dung HTML" if kind == "html" else "Tùy chọn giọng nói")
        subtitle = _plain_text(d.get("summary") or d.get("subtitle")) or None
    else:
        head, _, rest = title.partition("\n")
        if head.strip():
            title = head.strip()
            subtitle = rest.strip() or None

    if not title and not url:
        return None
    return {
        "id": str(p.get("id") or ""),
        "kind": kind or "card",
        "title": (title or url or "")[:200],
        "subtitle": subtitle[:400] if subtitle else None,
        "url": url,
        "status": status[:80] if status else None,
        "seq": int(ev.get("seq") or 0),
        "message_id": event_message_id(ev),
    }


def event_message_id(ev: dict) -> str:
    """`message_id` của một sự kiện chat (dùng làm `in_reply_to` khi trích dẫn tin đó)."""
    p = _payload(ev)
    return str(p.get("message_id") or ev.get("message_id") or "")


def is_reply(ev: dict, baseline: int) -> bool:
    """Trả lời thật của agent (không phải tin chủ động / tin nền) mới hơn baseline và đã viết xong.

    Tin chủ động (push nền) có `reply_to_message_id` trỏ về CHÍNH nó; trả lời thật để trống hoặc trích một tin
    khác (vd. khi người dùng gửi kèm `in_reply_to`).
    """
    if ev.get("event_name") != "message.assistant" or (ev.get("seq") or 0) <= baseline:
        return False
    p = _payload(ev)
    target = ev.get("reply_to_message_id") or p.get("reply_to_message_id")
    if target and target == event_message_id(ev):
        return False
    return bool(event_text(ev)) and bool(p.get("status"))


def event_resources(ev: dict) -> list[dict]:
    """Các file tải được (sandbox://… hoặc /media/raw/…) mà một sự kiện nhắc tới."""
    p = _payload(ev)
    found: dict[str, dict] = {}

    def add(item: Any, kind: str) -> None:
        if isinstance(item, str):
            item = {"path": item}
        if not isinstance(item, dict) or item.get("missing"):
            return
        path = item.get("path") or (item.get("variants") or {}).get("original")
        if not path:
            return
        spath = str(path)
        if spath.startswith("workspace/"):
            spath = "sandbox://" + spath
        if not (spath.startswith("sandbox://") or "/media/raw/" in spath):
            return
        r = found.setdefault(spath, {"path": spath})
        r.setdefault("kind", kind)
        for k in ("mime", "byte_len", "label", "variants", "width", "height", "duration_ms", "filename"):
            if item.get(k) is not None:
                r[k] = item[k]
        if "mime" not in r and item.get("mime_type") is not None:
            r["mime"] = item["mime_type"]

    data = p.get("data") if isinstance(p.get("data"), dict) else {}
    for key, val in data.items():
        if isinstance(val, list):
            for item in val:
                add(item, key.rstrip("s"))
        elif isinstance(val, dict) and (val.get("path") or (val.get("variants") or {}).get("original")):
            add(val, key)
    meta = p.get("metadata") if isinstance(p.get("metadata"), dict) else {}
    for src in (ev.get("resources"), p.get("resources"), meta.get("attachments")):
        for item in src or []:
            add(item, "resource")
    for text in (p.get("fallback_text"), data.get("fallback_text"), p.get("display_text"), p.get("content")):
        if isinstance(text, str):
            for m in SANDBOX_RE.findall(text):
                add(m, "link")
    return list(found.values())


def guess_media_kind(res: dict) -> str:
    mime = str(res.get("mime") or "").lower()
    path = str(res.get("path") or "").lower().split("?")[0]
    if mime.startswith("video/") or path.endswith((".mp4", ".webm", ".mov", ".mkv")):
        return "video"
    if mime.startswith("image/") or path.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif")):
        return "image"
    if mime.startswith("audio/") or path.endswith((".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus")):
        return "audio"
    return "file"


@dataclass
class ChatResult:
    session_id: Optional[str]
    baseline_seq: int
    reply_text: str = ""
    # mọi câu trả lời chữ của agent sau baseline, theo thứ tự (bài dài có thể tách nhiều tin)
    reply_texts: list[str] = field(default_factory=list)
    events: list[dict] = field(default_factory=list)
    # mỗi file kèm `seq` + `message_id` của sự kiện đầu tiên nhắc tới nó (để trích dẫn sửa đúng clip / ảnh)
    resources: list[dict] = field(default_factory=list)
    # các thẻ presentation không có file (liên kết ngoài, browser_task, space_build_completed…)
    cards: list[dict] = field(default_factory=list)
    timed_out: bool = False
    # seq lớn nhất đã thấy sau baseline (= baseline nếu chưa có gì)
    last_seq: int = 0
    # câu trả lời chữ kèm vị trí: [{seq, message_id, text, options?}]
    reply_items: list[dict] = field(default_factory=list)


def collect_events(events: Iterable[dict], baseline: int, result: ChatResult) -> ChatResult:
    """Gom sự kiện có seq > baseline vào `result` (file, thẻ, câu trả lời chữ, seq cuối). Hàm thuần."""
    new = sorted((e for e in events if (e.get("seq") or 0) > baseline), key=lambda e: e.get("seq") or 0)
    result.events = new
    result.last_seq = max([e.get("seq") or 0 for e in new] or [baseline])
    res: dict[str, dict] = {}
    cards_by_key: dict[str, dict] = {}
    texts: list[str] = []
    items: list[dict] = []
    for ev in new:
        seq, mid = ev.get("seq") or 0, event_message_id(ev)
        ev_res = event_resources(ev)
        for r in ev_res:
            if r["path"] not in res:
                res[r["path"]] = {**r, "seq": seq, "message_id": mid}
        if not ev_res and ev.get("event_name") == "delta.presentation":
            c = event_card(ev)
            if c:
                # browser_task cập nhật nhiều lần với cùng payload.id -> giữ bản mới nhất
                ckey = f"id:{c['id']}" if c.get("id") else f"seq:{seq}"
                cards_by_key[ckey] = c
        if is_reply(ev, baseline):
            text = event_text(ev)
            opts = event_options(ev)
            texts.append(text)
            entry: dict[str, Any] = {"seq": seq, "message_id": mid, "text": text}
            if opts:
                entry["options"] = opts
            items.append(entry)
    result.reply_texts = texts
    result.reply_items = items
    result.reply_text = texts[-1] if texts else ""
    result.resources = list(res.values())
    result.cards = sorted(cards_by_key.values(), key=lambda x: int(x.get("seq") or 0))
    return result


REJECT_KEYWORDS = (
    "chưa tạo được",
    "không khả dụng",
    "lỗi tạm thời",
    "không thể tạo",
    "thử lại sau",
    "từ chối",
    "chưa thể tạo",
    "hạn chế",
    "lỗi hệ thống",
    "bị lỗi",
    "không thực hiện được",
    "không hỗ trợ",
    "chưa hỗ trợ",
    "khu vực",
    "storyboard",
    "hết lượt",
    "hạn mức",
    "cannot create",
    "cannot generate",
    "can't create",
    "can't generate",
    "unable to generate",
    "unable to create",
    "not available",
    "not supported",
    "unavailable",
    "temporarily",
    "your region",
    "rate limit",
    "quota",
)

PROGRESS_KEYWORDS = (
    "đang tạo",
    "đang render",
    "đang xử lý",
    "đang ghép",
    "đang ráp",
    "đang dựng",
    "đang xuất",
    "mình tạo video",
    "mình sẽ tạo",
    "mình làm video",
    "mình ghép",
    "mình ráp",
    "mình nối tiếp",
    "tiếp nối cảnh",
    "generating",
    "creating",
    "rendering",
    "processing",
    "working on",
    "stitching",
)

MERGE_HINT_KEYWORDS = ("ráp", "gộp", "ghép", "hoàn chỉnh", "một mạch", "full", "merged", "stitch", "combine")
WAIT_HISTORY_LIMIT = 50
EARLY_TEXT_GRACE = 25.0


def _poll_interval(elapsed: float, explicit_poll: Optional[float]) -> float:
    """Nhịp poll tăng dần: 1.5s trong 15s đầu -> 4s tới 90s -> 6s sau đó (nhanh lúc đầu, giảm ~50% RPC về sau)."""
    if explicit_poll is not None:
        return explicit_poll
    if elapsed < 15.0:
        return 1.5
    if elapsed < 90.0:
        return 4.0
    return 6.0


def _read_session_status(gw: Any, session_id: Optional[str]) -> Optional[str]:
    fn = getattr(gw, "session_status", None)
    if not session_id or not callable(fn):
        return None
    try:
        st = fn(session_id)
        return str(st).strip().lower() if st else None
    except Exception:
        return None


def wait_for_result(
    gw: MuseGateway,
    session_id: Optional[str],
    baseline: int,
    *,
    want: Iterable[str] = ("video", "image"),
    timeout: float = 600,
    settle: float = 15,
    poll: Optional[float] = None,
    reply_grace: Optional[float] = None,
    on_progress: Optional[Callable[[str], None]] = None,
    on_update: Optional[Callable[[ChatResult], None]] = None,
    text_ready: Optional[Callable[[ChatResult], bool]] = None,
    adaptive_settle: Optional[Callable[[ChatResult], float]] = None,
) -> ChatResult:
    """Đọc lại lịch sử chat tới khi có kết quả và agent đã xong (ưu tiên tín hiệu `status=completed` từ server).

    - Nếu server (`sessions.list`) báo `running`: không chốt sớm dù đã có tin nhắn đầu.
    - Nếu server báo `completed`: chốt nhanh sau vài giây xác nhận (chấm dứt cảnh chờ oan 55s–180s).
    - Khi không có trạng thái session (chat chính / mock): rơi về logic `settle` + `reply_grace` như cũ.
    """
    want = set(want)
    result = ChatResult(session_id=session_id, baseline_seq=baseline, last_seq=baseline)
    started = time.time()
    deadline = started + timeout
    last_seq = baseline
    quiet_since = started
    seen_running = False
    last_update_sig: tuple[int, int, int, int] = (baseline, 0, 0, 0)

    while time.time() < deadline:
        step = _poll_interval(time.time() - started, poll)
        time.sleep(min(step, max(0.1, deadline - time.time())))
        try:
            evs = gw.history(session_id, limit=WAIT_HISTORY_LIMIT)
        except (MuseGatewayError, TimeoutError):
            continue
        collect_events(evs, baseline, result)
        new = result.events
        now = time.time()
        if result.last_seq > last_seq:
            last_seq, quiet_since = result.last_seq, now
        if adaptive_settle:
            settle = adaptive_settle(result)
        wanted_media = [r for r in result.resources if guess_media_kind(r) in want]
        have_media = bool(wanted_media)
        quiet_for = now - quiet_since

        # Đẩy tin nhắn / file / thẻ mới ra UI theo thời gian thực ngay khi xuất hiện
        update_sig = (result.last_seq, len(result.reply_items), len(result.resources), len(result.cards))
        if on_update and update_sig != last_update_sig:
            last_update_sig = update_sig
            on_update(result)

        # Kiểm tra trạng thái chạy thật của Side Chat (chỉ gọi khi đã có sự kiện mới để không tốn RPC thừa)
        sess_status: Optional[str] = None
        if result.last_seq > baseline and (not seen_running or bool(result.reply_text) or have_media or bool(result.cards)):
            sess_status = _read_session_status(gw, session_id)
            if sess_status == "running":
                seen_running = True

        # Thông báo tiến trình ra bên ngoài (nếu bên gọi không dùng on_update thì giữ tương thích in reply_text)
        if on_progress:
            if on_update:
                if have_media:
                    noun = "video" if want == {"video"} else "ảnh" if want == {"image"} else "kết quả"
                    on_progress(f"Đã nhận {len(wanted_media)} {noun} — đang hoàn tất…")
                elif result.reply_text:
                    noun = "video" if want == {"video"} else "ảnh" if want == {"image"} else "tệp / media"
                    on_progress(
                        f"Muse đã phản hồi — đang chờ {noun}…"
                        if want and sess_status != "completed"
                        else "Muse đã phản hồi — đang hoàn tất…"
                    )
                else:
                    noun = "tạo video" if want == {"video"} else "tạo ảnh" if want == {"image"} else "xử lý"
                    on_progress(f"Đã gửi — đang chờ Muse {noun}…" if want else "Đã gửi — đang chờ Muse trả lời…")
            elif result.reply_text:
                on_progress(result.reply_text)
            else:
                on_progress(
                    f"{len(new)} sự kiện mới, {len(result.resources)} file, "
                    f"{'đã có media' if have_media else 'chờ xử lý...'}, im lặng {int(quiet_for)}s"
                )

        # Server xác nhận agent vẫn đang chạy (đang viết / gọi tool / render / ráp) -> chưa chốt
        if sess_status == "running":
            continue

        all_reply_lower = " ".join(result.reply_texts or ([result.reply_text] if result.reply_text else [])).lower()
        lower_reply = (result.reply_text or "").lower()
        is_reject = bool(lower_reply) and any(kw in lower_reply for kw in REJECT_KEYWORDS)
        is_progress = bool(lower_reply) and not is_reject and any(kw in lower_reply for kw in PROGRESS_KEYWORDS)
        server_done = sess_status == "completed" and (seen_running or quiet_for >= 4.0)

        # want rỗng = chỉ cần câu trả lời chữ (chat tự do / output_kind=text)
        done = have_media if want else (text_ready(result) if text_ready else bool(result.reply_text))
        if done:
            if server_done and not is_progress:
                wants_merge_wait = (
                    bool(want)
                    and len(wanted_media) < 2
                    and any(kw in all_reply_lower for kw in MERGE_HINT_KEYWORDS)
                )
                confirm_sec = min(settle, 12.0) if wants_merge_wait else (
                    min(settle, 2.0) if not want else min(settle, 4.0)
                )
                if quiet_for >= confirm_sec:
                    return result
            if quiet_for >= settle:
                return result

        # Chờ media nhưng agent chỉ trả chữ (từ chối / hỏi lại / trả lời ngắn / storyboard):
        if want and result.reply_text and not have_media:
            if is_reject:
                if (server_done and quiet_for >= 2.0) or quiet_for >= min(settle, 10):
                    return result
            if server_done and not is_progress and quiet_for >= (2.0 if seen_running else 4.0):
                return result
            if reply_grace:
                stripped = result.reply_text.rstrip()
                looks_like_question = stripped.endswith(("?", "？"))
                has_fallback_media = bool(result.resources)
                if not is_progress and (looks_like_question or has_fallback_media):
                    if quiet_for >= min(reply_grace, EARLY_TEXT_GRACE):
                        return result
                if quiet_for >= reply_grace:
                    return result
    result.timed_out = True
    return result
