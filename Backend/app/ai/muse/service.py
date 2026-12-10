"""Meta Muse: nhiều tài khoản + tạo video/ảnh qua HTTP/WebSocket (không điều khiển trình duyệt).

- Tạo video, kiểm tra phiên: `gateway.py` (HTTPS muse.ai + WebSocket Noise tới VM của tài khoản),
  dùng cookie đã lưu trong muse_accounts.json.
- Chrome chỉ còn dùng cho bước ĐĂNG NHẬP (người dùng tự đăng nhập Meta trong cửa sổ app mở) và
  nút "Mở Chrome Muse"; cookie được đọc bằng lệnh CDP thô (`cdp.py`), không dùng Playwright.
"""
import os
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import uuid
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Any, Optional

from app.core.config import DATA_DIR, settings
from app.core.storage import read_config, write_config, mark_saved
from app.ai.muse import cdp
from app.ai.muse.accounts import MuseAccountStore
from app.ai.muse.gateway import (
    ChatResult,
    MuseAuthError,
    MuseGateway,
    MuseGatewayError,
    auth_check,
    collect_events,
    guess_media_kind,
    node_id_for,
    wait_for_result,
)
from app.ai.muse.schemas import (
    MuseSettingsPayload,
    MuseSettingsResponse,
    MuseStatusResponse,
    MuseGenerateRequest,
    MuseGenerateResponse,
    MuseHistoryItem,
    MuseHistoryResponse,
)

MUSE_PROFILES_DIR = DATA_DIR / "muse-profiles"
# Ảnh Muse tạo (vd. node "Tách áo quần" của Muse Canvas & ảnh từ chat Muse Studio); xem qua /api/ai/muse/output?file=
MUSE_OUTPUT_DIR = DATA_DIR / "media" / "muse_outputs"
# Audio / tài liệu (pdf, md, txt, srt, zip…) Muse tạo trong chat; tải/xem qua /api/ai/muse/file?file=
MUSE_FILES_DIR = DATA_DIR / "media" / "muse_files"
# Bài chữ Muse trả (output_kind=text, vd. node "Kịch bản video") — lưu .md để không mất khi đóng app
MUSE_TEXT_DIR = DATA_DIR / "media" / "muse_texts"
# Chế độ chữ: agent có thể viết nhiều tin liên tiếp -> chờ luồng chat im lặng lâu hơn mới chốt
TEXT_SETTLE_SECONDS = 30


def _has_structured_reply(result):
    # Muse often posts progress while its VM is still reading a source.
    if any(str(r.get("path", "")).split("?")[0].lower().endswith(".json") for r in result.resources):
        return True
    return any(re.search(r"(?:^|\n)\s*(?:```json\s*)?\{", part, re.I)
               and "}" in part for part in result.reply_texts)
MUSE_URL = "https://muse.ai/"
NO_ACCOUNT_MSG = "Chưa có tài khoản Muse. Vào Cài đặt → Muse AI (Meta) → “(+) Thêm tài khoản Muse”."

DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200

NOT_LOGGED_MSG = "Hết phiên đăng nhập Muse — bấm “Đăng nhập lại” trên tài khoản này."
# Đầu chuỗi lỗi của job khi Muse xác nhận chưa đăng nhập -> đánh dấu tài khoản "error".
NOT_LOGGED_MARK = "[Chưa đăng nhập Muse]"
# Video Muse mất vài phút; cấu hình cũ mặc định 120 s là quá ngắn cho đường HTTP.
MIN_VIDEO_TIMEOUT = 600
# Agent trả lời chữ (hỏi lại / từ chối) mà im lặng chừng này giây không có video -> trả kết quả.
REPLY_GRACE = 180
# Lượt trong Side Chat của Muse Studio: chờ chat im lặng chừng này giây sau khi đã có video (mặc định).
SESSION_TURN_SETTLE = 20
# Lượt chat chữ (không yêu cầu video): chỉ cần im lặng ngắn sau khi Muse trả lời xong.
SESSION_CHAT_SETTLE = 6
# Đọc lại từ chat: số sự kiện gần nhất lấy về (chat nhiều đoạn có thể > 50 sự kiện).
SYNC_HISTORY_LIMIT = 100


@dataclass
class SessionTurnResult:
    """Kết quả một lượt trong Side Chat cố định (gửi mới hoặc chỉ đọc lại)."""

    ok: bool
    account_id: str
    account_label: str = ""
    session_id: Optional[str] = None
    baseline_seq: int = 0
    last_seq: int = 0
    # đã gửi prompt tới Muse chưa (False = lỗi trước khi gửi, hoặc lượt chỉ đọc lại)
    sent: bool = False
    timed_out: bool = False
    error: Optional[str] = None
    reply_items: list = field(default_factory=list)  # [{seq, message_id, text, options?}]
    # media/file đã tải (video, image, audio, file): [{local_path, filename, sandbox_path, seq, message_id, label, file_size, media_kind, mime, preview_url}]
    files: list = field(default_factory=list)
    # thẻ presentation không phải file (liên kết, browser_task, space_build_completed…)
    cards: list = field(default_factory=list)
    # file Muse đã nhắc tới nhưng tải lỗi (đọc lại từ chat sau sẽ tải tiếp): [{sandbox_path, error}]
    failed_downloads: list = field(default_factory=list)


@dataclass
class MuseTarget:
    """Một tài khoản Muse cùng profile Chrome (chỉ dùng để đăng nhập) của nó."""

    key: str
    profile_dir: Path
    port: int
    account: Optional[dict] = None

    @property
    def account_id(self) -> Optional[str]:
        return self.account.get("id") if self.account else None

    @property
    def label(self) -> str:
        if self.account:
            return self.account.get("label") or self.account.get("id") or "Muse"
        return "Muse"


def _port_in_use(port: int) -> bool:
    from app.core.chrome import port_listening

    return port_listening(port)


class MuseService:
    def __init__(self):
        # Thư mục gốc dữ liệu (cùng chỗ với mặc định download_dir trong config.json)
        self.data_root = Path(settings.chrome_profile_dir).parent.resolve()
        self.executable = Path(settings.chrome_executable).resolve()
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()
        # Số lượt Side Chat (Muse Studio) đang chạy trên mỗi tài khoản. Một tài khoản chạy được nhiều Side Chat
        # cùng lúc nên lượt Side Chat KHÔNG giữ khóa độc quyền; chỉ đăng nhập lại / kiểm tra / xóa phải chờ hết lượt.
        self._session_counts: dict[str, int] = {}

    # ------------------------------------------------------------------ cấu hình

    def get_config(self) -> Dict[str, Any]:
        config = read_config()
        return config.get("muse", {})

    def _default_download_dir(self) -> str:
        return str(self.data_root / "Downloads")

    def get_settings(self) -> MuseSettingsResponse:
        cfg = self.get_config()
        return MuseSettingsResponse(
            ok=True,
            download_dir=cfg.get("download_dir") or self._default_download_dir(),
            timeout_seconds=max(int(cfg.get("timeout_seconds") or 0), MIN_VIDEO_TIMEOUT),
            default_prompt_prefix=cfg.get("default_prompt_prefix", ""),
        )

    def update_config(self, payload: MuseSettingsPayload) -> MuseSettingsResponse:
        config = read_config()
        # bỏ các khóa của cách điều khiển Chrome cũ
        current = {
            k: v
            for k, v in config.get("muse", {}).items()
            if k not in ("app_url", "cdp_port", "auto_download", "is_connected", "last_checked_at")
        }
        updated = {
            **current,
            "download_dir": payload.download_dir.strip() or self._default_download_dir(),
            "timeout_seconds": max(int(payload.timeout_seconds or 0), MIN_VIDEO_TIMEOUT),
            "default_prompt_prefix": payload.default_prompt_prefix.strip(),
        }
        config["muse"] = mark_saved(updated)
        write_config(config)
        return self.get_settings()

    # ------------------------------------------------------------------ chọn tài khoản

    @staticmethod
    def get_store() -> MuseAccountStore:
        return MuseAccountStore(DATA_DIR)

    def _lock_for(self, key: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = self._locks[key] = threading.Lock()
            return lock

    def _busy_keys(self) -> list[str]:
        with self._locks_guard:
            keys = {k for k, lk in self._locks.items() if lk.locked()}
            keys |= {k for k, n in self._session_counts.items() if n > 0}
            return list(keys)

    def _acquire_exclusive(self, key: str) -> bool:
        """Khóa độc quyền (không chờ) cho việc đụng phiên đăng nhập; từ chối khi còn lượt Side Chat đang chạy."""
        lock = self._lock_for(key)
        if not lock.acquire(blocking=False):
            return False
        with self._locks_guard:
            busy = self._session_counts.get(key, 0) > 0
        if busy:
            lock.release()
            return False
        return True

    def _session_enter(self, key: str, timeout: float = 120) -> bool:
        """Bắt đầu một lượt Side Chat: chờ việc độc quyền (đăng nhập lại…) xong, rồi chạy song song với lượt khác."""
        lock = self._lock_for(key)
        if not lock.acquire(timeout=timeout):
            return False
        try:
            with self._locks_guard:
                self._session_counts[key] = self._session_counts.get(key, 0) + 1
        finally:
            lock.release()
        return True

    def _session_exit(self, key: str) -> None:
        with self._locks_guard:
            n = self._session_counts.get(key, 0) - 1
            if n > 0:
                self._session_counts[key] = n
            else:
                self._session_counts.pop(key, None)

    @staticmethod
    def _account_target(acc: dict) -> MuseTarget:
        return MuseTarget(acc["id"], Path(acc.get("partition") or "").resolve(), int(acc.get("cdp_port") or 0), acc)

    def _get_account_or_raise(self, account_id: str) -> dict:
        acc = self.get_store().get_account(account_id)
        if not acc:
            raise ValueError("Không tìm thấy tài khoản Muse này (có thể đã bị xóa).")
        return acc

    def _status_target(self, account_id: Optional[str] = None) -> MuseTarget:
        """Tài khoản để xem trạng thái / mở Chrome. Không lỗi khi mọi tài khoản đều hết phiên."""
        store = self.get_store()
        if account_id:
            return self._account_target(self._get_account_or_raise(account_id))
        raw = store.list_raw()
        if not raw:
            raise ValueError(NO_ACCOUNT_MSG)
        acc = store.pick() or raw[0]
        return self._account_target(acc)

    def _job_target(self, account_id: Optional[str] = None) -> MuseTarget:
        """Tài khoản chạy job: tài khoản được chọn, hoặc xoay vòng tài khoản dùng được."""
        store = self.get_store()
        if account_id:
            return self._account_target(self._get_account_or_raise(account_id))
        if not store.list_raw():
            raise RuntimeError(NO_ACCOUNT_MSG)
        acc = store.pick(busy=self._busy_keys())
        if not acc:
            raise RuntimeError(
                "Không có tài khoản Muse nào sẵn sàng. Vào Cài đặt → Muse AI (Meta) để đăng nhập lại tài khoản."
            )
        return self._account_target(acc)

    # ------------------------------------------------------------------ Chrome (chỉ để đăng nhập)

    def is_cdp_alive(self, port: int) -> bool:
        return bool(port) and cdp.browser_info(port, timeout=1.5) is not None

    def _launch_chrome(self, profile_dir: Path, port: int, *, visible: bool = True) -> subprocess.Popen:
        """Mở Chrome với profile + cổng CDP chỉ định, chờ cổng debug sẵn sàng."""
        if not self.executable.exists():
            raise FileNotFoundError(f"Không tìm thấy Google Chrome tại: {self.executable}")
        profile_dir.mkdir(parents=True, exist_ok=True)

        cmd = [
            str(self.executable),
            f"--user-data-dir={profile_dir}",
            f"--remote-debugging-port={port}",
            "--remote-allow-origins=*",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1200,900",
        ]
        if not visible:
            cmd.append("--window-position=-2400,-2400")
        cmd.append(MUSE_URL)

        proc = subprocess.Popen(
            cmd,
            creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
            close_fds=True,
        )
        for _ in range(30):
            time.sleep(0.5)
            if self.is_cdp_alive(port):
                return proc
        if proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass
        raise TimeoutError(
            f"Không thể khởi động Chrome trên cổng CDP {port} sau 15 giây. "
            "Nếu profile này đang mở ở một cửa sổ Chrome khác, hãy đóng cửa sổ đó rồi thử lại."
        )

    def ensure_chrome_running(self, target: Optional[MuseTarget] = None) -> int:
        """Đảm bảo Chrome của profile đang chạy (hiện trên màn hình)."""
        target = target or self._status_target()
        if not self.is_cdp_alive(target.port):
            self._launch_chrome(target.profile_dir, target.port, visible=True)
        return target.port

    def _probe_session(
        self,
        port: int,
        *,
        timeout_seconds: float,
        wait_for_login: bool,
        proc: Optional[subprocess.Popen] = None,
        close_after: bool = False,
    ) -> Dict[str, Any]:
        """Đọc cookie muse.ai của Chrome ở `port` (CDP) và xác nhận bằng POST /api/auth/check (HTTP).

        wait_for_login=True : chờ người dùng đăng nhập tới khi hết giờ / đóng cửa sổ.
        wait_for_login=False: kiểm tra nhanh.
        close_after=True    : đóng Chrome êm (Browser.close) để profile ghi xong cookie.
        """
        out: Dict[str, Any] = {"logged_in": False, "closed": False, "detail": ""}
        deadline = time.time() + timeout_seconds
        misses = 0
        try:
            while time.time() < deadline:
                if proc is not None and proc.poll() is not None:
                    out["closed"] = True
                    out["detail"] = "Cửa sổ Chrome đã bị đóng trước khi hoàn tất đăng nhập."
                    break
                try:
                    cookies, ua = cdp.muse_cookies(port)
                except Exception as e:
                    cookies, ua = "", ""
                    out["detail"] = f"Không đọc được cookie từ Chrome: {e}"
                if "hatch_sess=" in cookies:
                    try:
                        auth = auth_check(cookies, ua)
                        out.update(
                            logged_in=True,
                            viewer_id=str(auth.get("viewer_id") or ""),
                            cookies=auth.get("_cookies") or cookies,
                            ua=ua,
                        )
                        break
                    except MuseAuthError as e:
                        misses += 1
                        out["detail"] = str(e)
                    except Exception as e:  # mạng chập chờn: thử lại
                        out["detail"] = f"Không gọi được muse.ai: {e}"
                else:
                    misses += 1
                    out["detail"] = "Chưa có phiên đăng nhập Muse trong Chrome."
                # kiểm tra nhanh: cho trang vài nhịp để nạp cookie rồi kết luận
                if not wait_for_login and misses >= 4:
                    break
                time.sleep(4.0 if wait_for_login else 2.5)
            else:
                if not out["detail"]:
                    out["detail"] = "Hết thời gian chờ đăng nhập Muse."
        finally:
            if close_after:
                cdp.close_browser(port)
                if proc is not None:
                    try:
                        proc.wait(timeout=8)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass
        return out

    def _close_chrome_on(self, port: int) -> None:
        """Đóng êm Chrome đang chạy trên `port` (nếu có) và chờ cổng tắt."""
        if not self.is_cdp_alive(port):
            return
        cdp.close_browser(port)
        for _ in range(20):
            if not _port_in_use(port):
                return
            time.sleep(0.4)

    # ------------------------------------------------------------------ tài khoản

    def list_accounts(self) -> Dict[str, Any]:
        store = self.get_store()
        busy = set(self._busy_keys())
        accounts = []
        for a in store.list_accounts():
            a["running"] = self.is_cdp_alive(a.get("cdpPort") or 0)
            a["busy"] = a.get("id") in busy
            accounts.append(a)
        return {
            "accounts": accounts,
            "active_accounts_count": sum(1 for a in accounts if a.get("status") == "active"),
            "total_accounts_count": len(accounts),
        }

    def _new_profile(self) -> tuple[Path, int]:
        MUSE_PROFILES_DIR.mkdir(parents=True, exist_ok=True)
        profile = MUSE_PROFILES_DIR / f"muse-{int(time.time() * 1000)}"
        store = self.get_store()
        taken: set[int] = set()
        while True:
            port = store.allocate_port(taken)
            if not _port_in_use(port):
                return profile, port
            taken.add(port)

    def login_account(self, account_id: Optional[str] = None, timeout_seconds: int = 420) -> dict:
        """Mở Chrome để đăng nhập Muse.

        - Không có account_id: tạo profile mới -> thêm tài khoản.
        - Có account_id: mở lại profile của tài khoản đó để đăng nhập lại.
        """
        store = self.get_store()
        if account_id:
            acc = self._get_account_or_raise(account_id)
            target = self._account_target(acc)
            new_profile = False
        else:
            profile, port = self._new_profile()
            target = MuseTarget(f"new:{profile.name}", profile, port)
            new_profile = True

        lock = self._lock_for(target.key)
        if not self._acquire_exclusive(target.key):
            raise RuntimeError("Tài khoản này đang chạy một việc khác (tạo video / kiểm tra). Chờ xong rồi thử lại.")
        try:
            proc = None
            if not self.is_cdp_alive(target.port):
                proc = self._launch_chrome(target.profile_dir, target.port, visible=True)
            res = self._probe_session(
                target.port,
                timeout_seconds=timeout_seconds,
                wait_for_login=True,
                proc=proc,
                close_after=proc is not None,
            )
        finally:
            lock.release()

        def _discard_new_profile():
            if new_profile:
                shutil.rmtree(target.profile_dir, ignore_errors=True)

        if not res.get("logged_in"):
            _discard_new_profile()
            raise RuntimeError(res.get("detail") or "Chưa đăng nhập được Muse.")

        viewer_id = res["viewer_id"]
        dup = store.find_by_viewer(viewer_id)
        if dup and dup.get("id") != account_id:
            _discard_new_profile()
            raise RuntimeError(
                f"Tài khoản Muse này đã có trong danh sách (“{dup.get('label') or dup.get('id')}”). "
                "Dùng nút “Đăng nhập lại” trên dòng đó."
            )

        if account_id:
            return store.update_account(
                account_id,
                viewer_id=viewer_id,
                cookies=res.get("cookies") or None,
                ua=res.get("ua") or None,
                status="active",
                message="",
                last_checked_at=time.time(),
            )
        return store.add_account(
            viewer_id=viewer_id,
            cookies=res.get("cookies", ""),
            ua=res.get("ua", ""),
            partition=str(target.profile_dir),
            cdp_port=target.port,
        )

    def _refresh_from_profile(self, target: MuseTarget) -> Dict[str, Any]:
        """Lấy lại cookie từ profile Chrome (mở ẩn nếu cần) khi cookie đã lưu bị từ chối."""
        if not target.profile_dir.exists():
            return {"logged_in": False, "detail": "Mất thư mục profile Chrome — xóa tài khoản rồi thêm lại."}
        proc = None
        if not self.is_cdp_alive(target.port):
            proc = self._launch_chrome(target.profile_dir, target.port, visible=False)
        return self._probe_session(
            target.port, timeout_seconds=40, wait_for_login=False, proc=proc, close_after=proc is not None
        )

    def check_account(self, account_id: str) -> dict:
        """Kiểm tra phiên: gọi auth/check bằng cookie đã lưu (không mở Chrome).

        Cookie bị từ chối thì thử lấy cookie mới từ profile Chrome của tài khoản.
        """
        store = self.get_store()
        acc = self._get_account_or_raise(account_id)
        target = self._account_target(acc)
        lock = self._lock_for(target.key)
        if not self._acquire_exclusive(target.key):
            raise RuntimeError("Tài khoản đang chạy job, chưa kiểm tra được. Chờ job xong rồi thử lại.")
        try:
            res: Dict[str, Any]
            try:
                auth = auth_check(acc.get("cookies") or "", acc.get("ua") or "")
                res = {
                    "logged_in": True,
                    "viewer_id": str(auth.get("viewer_id") or ""),
                    "cookies": auth.get("_cookies") or acc.get("cookies"),
                    "ua": acc.get("ua"),
                }
            except MuseAuthError:
                res = self._refresh_from_profile(target)
            except MuseGatewayError as e:
                raise RuntimeError(e.detail)
            except Exception as e:
                raise RuntimeError(f"Không gọi được muse.ai để kiểm tra: {e}")
        finally:
            lock.release()

        if not res.get("logged_in"):
            msg = res.get("detail") if "profile" in str(res.get("detail", "")) else NOT_LOGGED_MSG
            store.update_account(account_id, status="error", message=msg, last_checked_at=time.time())
            return store._public(store.get_account(account_id))

        viewer_id = res["viewer_id"]
        dup = store.find_by_viewer(viewer_id)
        if dup and dup.get("id") != account_id:
            store.update_account(
                account_id,
                status="error",
                message=f"Profile này đang đăng nhập trùng tài khoản “{dup.get('label')}”. Đăng nhập lại đúng tài khoản.",
                last_checked_at=time.time(),
            )
            return store._public(store.get_account(account_id))
        return store.update_account(
            account_id,
            viewer_id=viewer_id,
            cookies=res.get("cookies") or None,
            ua=res.get("ua") or None,
            status="active",
            message="",
            last_checked_at=time.time(),
        )

    def rename_account(self, account_id: str, label: str) -> dict:
        label = (label or "").strip()[:60]
        if not label:
            raise ValueError("Tên tài khoản không được để trống.")
        self._get_account_or_raise(account_id)
        return self.get_store().update_account(account_id, label=label)

    def delete_account(self, account_id: str) -> bool:
        store = self.get_store()
        acc = self._get_account_or_raise(account_id)
        lock = self._lock_for(account_id)
        if not self._acquire_exclusive(account_id):
            raise RuntimeError("Tài khoản đang chạy job, không xóa được lúc này.")
        try:
            port = int(acc.get("cdp_port") or 0)
            partition = Path(acc.get("partition") or "")
            # chỉ xóa profile nằm trong muse-profiles/ do app tạo
            owned = bool(partition.parts) and MUSE_PROFILES_DIR.resolve() in partition.resolve().parents
            if owned:
                self._close_chrome_on(port)
            deleted = store.delete_account(account_id)
            if deleted and owned:
                shutil.rmtree(partition, ignore_errors=True)
            return deleted
        finally:
            lock.release()

    # ------------------------------------------------------------------ trạng thái

    def check_status(self, account_id: Optional[str] = None) -> MuseStatusResponse:
        """Trạng thái phiên Muse của một tài khoản: gọi auth/check bằng cookie đã lưu (không cần Chrome)."""
        now_iso = datetime.now(timezone.utc).isoformat()
        try:
            target = self._status_target(account_id)
        except ValueError as e:
            return MuseStatusResponse(is_connected=False, last_checked_at=now_iso, message=str(e))

        base = dict(last_checked_at=now_iso, account_id=target.account_id, account_label=target.label)
        store = self.get_store()
        acc = target.account
        try:
            auth = auth_check(acc.get("cookies") or "", acc.get("ua") or "")
        except MuseAuthError:
            store.update_account(target.account_id, status="error", message=NOT_LOGGED_MSG, last_checked_at=time.time())
            return MuseStatusResponse(is_connected=False, message=f"“{target.label}”: {NOT_LOGGED_MSG}", **base)
        except MuseGatewayError as e:
            return MuseStatusResponse(is_connected=False, message=e.detail, **base)
        except Exception as e:
            return MuseStatusResponse(is_connected=False, message=f"Không gọi được muse.ai: {e}", **base)

        new_cookies = auth.get("_cookies")
        store.update_account(
            target.account_id,
            status="active",
            message="",
            last_checked_at=time.time(),
            cookies=new_cookies if new_cookies and new_cookies != acc.get("cookies") else None,
        )
        return MuseStatusResponse(
            is_connected=True,
            message=f"Đã kết nối Muse AI ({target.label}) — phiên Meta hợp lệ.",
            **base,
        )

    def open_browser(self, account_id: Optional[str] = None) -> Dict[str, Any]:
        """Mở cửa sổ Chrome Muse của một tài khoản để người dùng xem / thao tác tay."""
        target = self._status_target(account_id)
        port = self.ensure_chrome_running(target)
        return {
            "ok": True,
            "cdp_port": port,
            "account_id": target.account_id,
            "account_label": target.label,
            "message": f"Chrome Muse ({target.label}) đã được mở trên màn hình.",
        }

    # ------------------------------------------------------------------ tạo video

    def generate_video(self, req: MuseGenerateRequest, *, receipt: Optional[dict] = None,
                       on_dispatch: Optional[Callable[[dict], None]] = None,
                       on_progress: Optional[Callable[[str], None]] = None) -> MuseGenerateResponse:
        """Chọn tài khoản (chỉ định hoặc xoay vòng), rồi gửi prompt và đợi Muse tạo video."""
        try:
            target = self._job_target(receipt["account"] if receipt else req.account_id)
        except (ValueError, RuntimeError) as e:
            return MuseGenerateResponse(ok=False, prompt=req.prompt, error=str(e))
        lock = self._lock_for(target.key)
        if not lock.acquire(timeout=900):
            return MuseGenerateResponse(
                ok=False, prompt=req.prompt, error=f"Tài khoản “{target.label}” đang bận quá lâu, thử lại sau."
            )
        try:
            # đọc lại bản ghi mới nhất (cookie có thể vừa được làm mới)
            target.account = self.get_store().get_account(target.account_id) or target.account
            res = self._generate_http(target, req, receipt=receipt, on_dispatch=on_dispatch, on_progress=on_progress)
        finally:
            lock.release()

        res.account_id = target.account_id
        res.account_label = target.label
        store = self.get_store()
        if res.ok:
            store.touch(target.account_id)
        elif res.error and res.error.startswith(NOT_LOGGED_MARK):
            store.set_status(target.account_id, "error", NOT_LOGGED_MSG)
        return res

    @staticmethod
    def _reference_files(req: MuseGenerateRequest) -> list[str]:
        raw_media: list[str] = []
        for group in (req.reference_media, req.reference_images, req.reference_videos):
            if group:
                raw_media.extend(group)
        for single in (req.reference_image, req.reference_video):
            if single and single not in raw_media:
                raw_media.append(single)
        valid: list[str] = []
        for item in raw_media:
            if item and os.path.exists(item):
                resolved = str(Path(item).resolve())
                if resolved not in valid:
                    valid.append(resolved)
        return valid

    def _connect(self, acc: dict) -> MuseGateway:
        gw = MuseGateway(acc.get("cookies") or "", acc.get("ua") or "")
        if gw.cookies and gw.cookies != acc.get("cookies"):
            self.get_store().update_account(acc["id"], cookies=gw.cookies)
            acc["cookies"] = gw.cookies
        return gw

    def _reconnect_with_backoff(
        self,
        acc: dict,
        reconnects: int,
        deadline: float,
        *,
        on_progress: Optional[Callable[[str], None]] = None,
    ) -> tuple[Optional[MuseGateway], int]:
        """Thử nối lại gateway khi rớt mạng trong lúc chờ (backoff 5s -> 10s -> 20s, tối đa 3 lần, không gửi lại)."""
        delays = (5.0, 10.0, 20.0)
        while reconnects < len(delays):
            remaining = deadline - time.time()
            if remaining <= 0:
                return None, reconnects
            delay = delays[reconnects]
            reconnects += 1
            if on_progress:
                on_progress(f"Mất kết nối tạm thời — đang nối lại lần {reconnects}/{len(delays)}…")
            time.sleep(min(delay, max(0.1, remaining)))
            try:
                return self._connect(acc), reconnects
            except MuseAuthError:
                raise
            except Exception:
                continue
        return None, reconnects

    @staticmethod
    def _register_library_image(dest: Path, req: MuseGenerateRequest, prompt: str, session_id: Optional[str],
                                account_label: str, media: list[str]) -> None:
        """Ảnh Muse vừa tạo -> Thư Viện Ảnh của Canvas AI (để dùng lại). Lỗi ở đây không làm hỏng job."""
        try:
            from app.workflow import image_library

            label = (req.chat_title or "").split("·", 1)[-1].strip() or dest.stem
            image_library.add_file(dest, source="muse", label=label, meta={
                "prompt": prompt[:4000],
                "chat_title": req.chat_title or "",
                "session_id": session_id or "",
                "account_label": account_label,
                "input_paths": media,
            })
        except Exception:
            pass

    @staticmethod
    def _write_video_sidecar(dest: Path, req: MuseGenerateRequest, prompt: str, session_id: Optional[str],
                             account_label: str, idx: int, total: int) -> None:
        """<video>.muse.json cạnh video Muse: Thư Viện Video đọc để hiện tiêu đề / prompt. Lỗi ở đây không làm hỏng job."""
        try:
            from app.workflow.muse_finish import write_sidecar

            title = (req.chat_title or "").strip()
            if total > 1:
                title = f"{title} · {'bản chính' if idx == total else f'clip {idx}'}".strip(" ·")
            write_sidecar(dest, {
                "prompt": prompt[:4000],
                "chat_title": title,
                "session_id": session_id or "",
                "account_label": account_label,
                "created_at": datetime.now(timezone.utc).isoformat(),
            })
        except Exception:
            pass

    @staticmethod
    def _safe_prefix(raw: Optional[str], fallback: str) -> str:
        safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (raw or "").strip())[:40]
        return safe or fallback

    def _finish_text(self, req, gw, result, final_prompt, session_id, timeout_sec, start, fail) -> MuseGenerateResponse:
        """output_kind=text: ghép mọi tin trả lời của agent (+ file .md/.txt nếu Muse đính kèm), lưu thành .md."""
        parts = [t.strip() for t in (result.reply_texts or [result.reply_text]) if t and t.strip()]
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        prefix = self._safe_prefix(req.file_prefix, "muse_text")
        MUSE_TEXT_DIR.mkdir(parents=True, exist_ok=True)
        # Muse đôi khi viết bài dài thành file trong sandbox thay vì tin nhắn: tải về và ghép vào.
        extensions = (".md", ".txt", ".json") if req.expect_json else (".md", ".txt")
        for i, res in enumerate(r for r in result.resources if str(r.get("path", "")).split("?")[0].lower().endswith(extensions)):
            try:
                tmp = MUSE_TEXT_DIR / f"{prefix}_{stamp}_att{i}.txt"
                gw.download(res, str(tmp))
                body = tmp.read_text(encoding="utf-8", errors="replace").strip()
                tmp.unlink(missing_ok=True)
                if body and body not in parts:
                    parts.append(body)
            except Exception:
                continue
        text = "\n\n".join(parts).strip()
        if not text:
            if result.timed_out:
                return fail(f"Muse chưa trả lời sau {timeout_sec} giây. Prompt ĐÃ được gửi — mở chat Muse để xem, "
                            "đừng gửi lại để khỏi tốn lượt.")
            return fail("Muse không trả lời chữ nào.")
        dest = MUSE_TEXT_DIR / f"{prefix}_{stamp}_{uuid.uuid4().hex[:6]}.md"
        dest.write_text(text + "\n", encoding="utf-8")
        return MuseGenerateResponse(
            ok=True,
            prompt=final_prompt,
            output_kind="text",
            local_path=str(dest),
            file_size=dest.stat().st_size,
            duration_seconds=round(time.time() - start, 2),
            session_id=session_id,
            reply_text=text,
            # vẫn trả bài nhưng báo có thể chưa đủ (hết thời gian chờ khi agent còn viết)
            error=(f"Hết {timeout_sec} giây chờ — bài có thể chưa đủ, xem thêm trong chat Muse."
                   if result.timed_out else None),
        )

    def _generate_http(self, target: MuseTarget, req: MuseGenerateRequest, *, receipt: Optional[dict] = None,
                       on_dispatch: Optional[Callable[[dict], None]] = None,
                       on_progress: Optional[Callable[[str], None]] = None) -> MuseGenerateResponse:
        """Gửi prompt (kèm media tham chiếu) qua gateway Noise rồi chờ sự kiện video/ảnh và tải về.

        Đã gửi prompt thì KHÔNG bao giờ gửi lại (mỗi lần gửi tốn hạn mức): lỗi mạng khi đang chờ
        chỉ kết nối lại để đọc tiếp lịch sử chat.
        """
        cfg = self.get_config()
        acc = target.account
        timeout_sec = req.timeout_seconds or max(int(cfg.get("timeout_seconds") or 0), MIN_VIDEO_TIMEOUT)
        kind = req.output_kind
        noun = {"video": "video", "image": "ảnh", "text": "câu trả lời"}.get(kind, kind)
        prefix = cfg.get("default_prompt_prefix", "").strip() if req.apply_prefix else ""
        final_prompt = f"{prefix} {req.prompt}".strip() if prefix else req.prompt.strip()
        if not final_prompt:
            return MuseGenerateResponse(ok=False, prompt="", error="Prompt không được để trống.")
        media = self._reference_files(req)
        download_dir = self.get_download_dir()
        start = time.time()

        def fail(msg: str) -> MuseGenerateResponse:
            return MuseGenerateResponse(
                ok=False, prompt=final_prompt, error=msg, duration_seconds=round(time.time() - start, 2)
            )

        try:
            gw = self._connect(acc)
        except MuseAuthError as e:
            return fail(f"{NOT_LOGGED_MARK} {e}")
        except MuseGatewayError as e:
            return fail(e.detail)
        except Exception as e:
            return fail(f"Không kết nối được Muse: {e}")

        try:
            # Chọn chat: nối tiếp chat trước / chat mới riêng / chat chính.
            session_id: Optional[str] = None
            if receipt:
                session_id = receipt["session"]
            elif req.continuation and acc.get("last_session_id"):
                session_id = acc["last_session_id"]
            elif req.use_side_chat:
                session_id = gw.start_session(title=(req.chat_title or f"CreatorFlow · {final_prompt[:40]}")[:80])

            if receipt:
                baseline = receipt["baseline"]
            else:
                history = gw.history(session_id, limit=1)
                baseline = max([e.get("seq") or 0 for e in history] or [0])
                items = [{"type": "text", "text": final_prompt}] + gw.attachment_items(media)
                if on_dispatch:
                    if not session_id:
                        raise ValueError("Chưa tạo được hội thoại riêng cho tập.")
                    on_dispatch({"account": target.account_id, "session": session_id, "baseline": baseline})
                gw.send_items(items, node_id_for(gw.viewer_id), session_id)
                self.get_store().update_account(acc["id"], last_session_id=session_id or "")
        except MuseAuthError as e:
            gw.close()
            return fail(f"{NOT_LOGGED_MARK} {e}")
        except Exception as e:
            gw.close()
            return fail(f"Lỗi khi gửi prompt tới Muse: {e}")

        # --- đã gửi: từ đây chỉ chờ + đọc lại, không gửi lại ---
        result = None
        reconnects = 0
        try:
            while True:
                remaining = timeout_sec - (time.time() - start)
                if remaining <= 0:
                    break
                try:
                    if kind == "text":
                        # chỉ cần câu trả lời chữ (want rỗng), chốt khi chat im lặng TEXT_SETTLE_SECONDS
                        result = wait_for_result(
                            gw, session_id, baseline, want=set(), timeout=remaining, settle=TEXT_SETTLE_SECONDS,
                            text_ready=_has_structured_reply if req.expect_json else None,
                            on_progress=on_progress,
                        )
                    else:
                        # settle_seconds: chờ chat im lặng lâu hơn (vd. Muse làm nhiều clip liên tiếp)
                        result = wait_for_result(
                            gw, session_id, baseline, want={kind}, timeout=remaining, reply_grace=REPLY_GRACE,
                            settle=req.settle_seconds or 15,
                            on_progress=on_progress,
                        )
                    break
                except MuseAuthError:
                    raise
                except Exception:
                    gw.close()
                    gw = None
                    gw, reconnects = self._reconnect_with_backoff(
                        acc, reconnects, start + timeout_sec, on_progress=on_progress
                    )
                    if gw is None:
                        if time.time() >= start + timeout_sec:
                            break
                        return fail(f"Mất kết nối tới Muse nhiều lần khi đang chờ {noun}. Prompt ĐÃ được gửi — "
                                    "mở Chrome Muse để xem kết quả, đừng gửi lại.")

            if result is None:
                return fail(f"Muse chưa trả {noun} sau {timeout_sec} giây. Prompt ĐÃ được gửi — mở Chrome Muse để xem, "
                            "đừng gửi lại để khỏi tốn lượt.")

            if kind == "text":
                return self._finish_text(req, gw, result, final_prompt, session_id, timeout_sec, start, fail)

            found = [r for r in result.resources if guess_media_kind(r) == kind]
            if not found:
                reply = (result.reply_text or "").strip()
                if reply:
                    return fail(f"Muse phản hồi: “{reply[:500]}”")
                if result.timed_out:
                    return fail(f"Muse chưa trả {noun} sau {timeout_sec} giây. Prompt ĐÃ được gửi — mở Chrome Muse để "
                                "xem, đừng gửi lại để khỏi tốn lượt.")
                return fail(f"Muse không trả {noun} nào.")

            # collect_all: tải mọi file đúng loại theo thứ tự (vd. clip từng đoạn + bản ghép); file cuối là kết quả chính
            chosen = found[-1]
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            targets = found if req.collect_all else [chosen]
            paths: list[str] = []
            preview_url = None
            size = 0
            for idx, item in enumerate(targets, start=1):
                part = f"_{idx:02d}" if len(targets) > 1 else ""
                if kind == "video":
                    name = f"{self._safe_prefix(req.file_prefix, 'muse_video')}_{stamp}{part}.mp4"
                    dest = download_dir / name
                else:
                    ext = os.path.splitext(str(item.get("path")).split("?")[0])[1].lower() or ".webp"
                    if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                        ext = ".webp"
                    name = f"{self._safe_prefix(req.file_prefix, 'muse_image')}_{stamp}{part}_{uuid.uuid4().hex[:6]}{ext}"
                    MUSE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
                    dest = MUSE_OUTPUT_DIR / name
                    preview_url = f"/api/ai/muse/output?file={urllib.parse.quote(name)}"
                size = gw.download(item, str(dest))
                if kind == "image":
                    self._register_library_image(dest, req, final_prompt, session_id, target.label, media)
                else:
                    self._write_video_sidecar(dest, req, final_prompt, session_id, target.label, idx, len(targets))
                paths.append(str(dest))
            dest = Path(paths[-1])
            return MuseGenerateResponse(
                local_paths=paths,
                ok=True,
                prompt=final_prompt,
                output_kind=kind,
                preview_url=preview_url,
                video_url=str(chosen.get("path")),
                local_path=str(dest),
                file_size=size,
                duration_seconds=round(time.time() - start, 2),
                session_id=session_id,
                reply_text=result.reply_text or None,
            )
        except MuseAuthError as e:
            return fail(f"{NOT_LOGGED_MARK} {e}")
        except MuseGatewayError as e:
            return fail(f"Lỗi khi chờ / tải {noun} Muse: {e.detail}. Prompt ĐÃ được gửi — đừng gửi lại.")
        except Exception as e:
            return fail(f"Lỗi khi chờ / tải {noun} Muse: {e}. Prompt ĐÃ được gửi — đừng gửi lại.")
        finally:
            if gw is not None:
                gw.close()

    # ------------------------------------------------------------------ Side Chat cố định (Muse Studio)

    def _session_account(self, account_id: str) -> MuseTarget:
        """Tài khoản GHIM của dự án — không bao giờ xoay vòng sang tài khoản khác."""
        if not account_id:
            raise ValueError("Dự án chưa gắn tài khoản Muse — chọn một tài khoản ở đầu trang.")
        return self._account_target(self._get_account_or_raise(account_id))

    def _run_on_account(self, account_id: str, work: Callable[[MuseTarget], SessionTurnResult]) -> SessionTurnResult:
        try:
            target = self._session_account(account_id)
        except ValueError as e:
            return SessionTurnResult(ok=False, account_id=account_id or "", error=str(e))
        if not self._session_enter(target.key):
            return SessionTurnResult(ok=False, account_id=target.account_id, account_label=target.label,
                                     error=f"Tài khoản “{target.label}” đang được đăng nhập lại / kiểm tra — thử lại sau ít phút.")
        try:
            target.account = self.get_store().get_account(target.account_id) or target.account
            res = work(target)
        finally:
            self._session_exit(target.key)
        res.account_id, res.account_label = target.account_id, target.label
        if res.ok:
            self.get_store().touch(target.account_id)
        elif res.error and res.error.startswith(NOT_LOGGED_MARK):
            self.get_store().set_status(target.account_id, "error", NOT_LOGGED_MSG)
        return res

    @staticmethod
    def _safe_ext(item: dict, kind: str) -> str:
        raw_path = str(item.get("filename") or item.get("path") or "").split("?")[0]
        ext = os.path.splitext(raw_path)[1].lower()
        ext = re.sub(r"[^a-z0-9.]", "", ext)[:12]
        if kind == "video":
            return ext if ext in (".mp4", ".webm", ".mov", ".mkv") else ".mp4"
        if kind == "image":
            return ext if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif") else ".webp"
        if kind == "audio":
            return ext if ext in (".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus") else ".mp3"
        return ext if ext.startswith(".") and len(ext) > 1 else ".bin"

    def _download_session_media(self, gw: MuseGateway, chat: ChatResult, res: SessionTurnResult, *,
                                file_prefix: Optional[str], known: set[str], chat_title: str, prompt: str,
                                account_label: str) -> None:
        """Tải MỌI media & tệp sau baseline (video, ảnh, âm thanh, tài liệu) máy chưa có theo thứ tự Muse trả."""
        items = [r for r in chat.resources if r.get("path") and r["path"] not in known]
        if not items:
            return
        download_dir = self.get_download_dir()
        prefix = self._safe_prefix(file_prefix, "muse_studio")
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        for idx, item in enumerate(items, start=1):
            kind = guess_media_kind(item)
            ext = self._safe_ext(item, kind)
            uid = uuid.uuid4().hex[:4]
            if kind == "video":
                dest = download_dir / f"{prefix}_{stamp}_{idx:02d}_{uid}{ext}"
                preview_url = f"/api/ai/muse/stream?file={urllib.parse.quote(dest.name)}"
            elif kind == "image":
                MUSE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
                dest = MUSE_OUTPUT_DIR / f"{prefix}_{stamp}_{idx:02d}_{uid}{ext}"
                preview_url = f"/api/ai/muse/output?file={urllib.parse.quote(dest.name)}"
            else:
                MUSE_FILES_DIR.mkdir(parents=True, exist_ok=True)
                orig_stem = self._safe_prefix(os.path.splitext(os.path.basename(str(item.get("filename") or item["path"]).split("?")[0]))[0], prefix)
                dest = MUSE_FILES_DIR / f"{orig_stem}_{stamp}_{idx:02d}_{uid}{ext}"
                preview_url = f"/api/ai/muse/file?file={urllib.parse.quote(dest.name)}"
            try:
                size = gw.download(item, str(dest))
            except MuseAuthError:
                raise
            except Exception as e:
                res.failed_downloads.append({"sandbox_path": item["path"], "error": str(e)[:300]})
                continue
            if kind == "video":
                self._sidecar(dest, chat_title, prompt, res.session_id, account_label)
            res.files.append({
                "local_path": str(dest),
                "filename": dest.name,
                "sandbox_path": item["path"],
                "seq": item.get("seq") or 0,
                "message_id": item.get("message_id") or "",
                "label": item.get("label") or "",
                "file_size": size,
                "media_kind": kind,
                "mime": str(item.get("mime") or ""),
                "preview_url": preview_url,
            })

    # Giữ bí danh cũ cho tương thích ngược nếu có nơi gọi trực tiếp
    _download_session_videos = _download_session_media

    @staticmethod
    def _sidecar(dest: Path, chat_title: str, prompt: str, session_id: Optional[str], account_label: str) -> None:
        try:
            from app.workflow.muse_finish import write_sidecar

            write_sidecar(dest, {
                "prompt": prompt[:4000],
                "chat_title": chat_title,
                "session_id": session_id or "",
                "account_label": account_label,
                "created_at": datetime.now(timezone.utc).isoformat(),
            })
        except Exception:
            pass

    def send_session_turn(
        self,
        account_id: str,
        session_id: Optional[str],
        prompt: str,
        *,
        media_paths: Optional[list[str]] = None,
        in_reply_to: Optional[str] = None,
        chat_title: Optional[str] = None,
        file_prefix: Optional[str] = None,
        timeout_seconds: Optional[int] = None,
        expect_video: bool = True,
        want_kinds: Optional[set[str]] = None,
        adaptive_settle: Optional[Callable[[ChatResult], float]] = None,
        known_sandbox_paths: Optional[set[str]] = None,
        on_dispatch: Optional[Callable[[dict], None]] = None,
        on_progress: Optional[Callable[[str], None]] = None,
        on_replies: Optional[Callable[[list[dict]], None]] = None,
    ) -> SessionTurnResult:
        """Gửi ĐÚNG MỘT tin vào Side Chat cố định của dự án rồi chờ và tải mọi video Muse trả.

        - `session_id=None`: tạo Side Chat mới (tên `chat_title`); KHÔNG BAO GIỜ gửi vào chat chính.
        - `on_dispatch({account, session, baseline})` chạy TRƯỚC khi gửi (để bên gọi ghi biên nhận); nó lỗi thì
          không gửi.
        - Đã gửi thì không bao giờ gửi lại: rớt mạng chỉ kết nối lại để đọc tiếp; hết giờ thì trả `timed_out`
          để người dùng bấm "Đọc lại kết quả từ chat".
        """
        text = (prompt or "").strip()
        if not text:
            return SessionTurnResult(ok=False, account_id=account_id or "", error="Prompt không được để trống.")
        media = [str(Path(p).resolve()) for p in (media_paths or []) if p and os.path.exists(p)]
        title = (chat_title or f"CreatorFlow · {text[:40]}")[:80]
        known = set(known_sandbox_paths or ())

        def work(target: MuseTarget) -> SessionTurnResult:
            acc = target.account
            res = SessionTurnResult(ok=False, account_id=target.account_id, session_id=session_id)
            timeout_sec = timeout_seconds or max(int(self.get_config().get("timeout_seconds") or 0), MIN_VIDEO_TIMEOUT)
            start = time.time()
            try:
                gw = self._connect(acc)
            except MuseAuthError as e:
                res.error = f"{NOT_LOGGED_MARK} {e}"
                return res
            except MuseGatewayError as e:
                res.error = e.detail
                return res
            except Exception as e:
                res.error = f"Không kết nối được Muse: {e}"
                return res
            try:
                try:
                    if on_progress:
                        on_progress("Đã kết nối VM Muse, đang chuẩn bị gửi…")
                    sid = session_id or gw.start_session(title=title)
                    res.session_id = sid
                    history = gw.history(sid, limit=1)
                    res.baseline_seq = res.last_seq = max([e.get("seq") or 0 for e in history] or [0])
                    items = [{"type": "text", "text": text}] + gw.attachment_items(media)
                    if on_dispatch:
                        on_dispatch({"account": target.account_id, "session": sid, "baseline": res.baseline_seq})
                    gw.send_items(items, node_id_for(gw.viewer_id), sid, in_reply_to=in_reply_to or None)
                    res.sent = True
                except MuseAuthError as e:
                    res.error = f"{NOT_LOGGED_MARK} {e}"
                    return res
                except Exception as e:
                    res.error = f"Lỗi khi gửi tới Muse: {e}"
                    return res

                # --- đã gửi: từ đây chỉ chờ + đọc lại, không gửi lại ---
                wait_want = set(want_kinds) if want_kinds is not None else ({"video"} if expect_video else set())
                wants_media = bool(wait_want)
                if on_progress:
                    noun = "tạo video" if wait_want == {"video"} else "tạo ảnh" if wait_want == {"image"} else "xử lý"
                    on_progress(f"Đã gửi — đang chờ Muse {noun}…" if wants_media else "Đã gửi — đang chờ Muse trả lời…")
                chat: Optional[ChatResult] = None
                reconnects = 0
                wait_settle = SESSION_TURN_SETTLE if "video" in wait_want else SESSION_CHAT_SETTLE
                on_update = (lambda r: on_replies(list(r.reply_items))) if on_replies else None
                while chat is None:
                    remaining = timeout_sec - (time.time() - start)
                    if remaining <= 0:
                        break
                    try:
                        chat = wait_for_result(
                            gw, res.session_id, res.baseline_seq, want=wait_want, timeout=remaining,
                            settle=wait_settle, reply_grace=REPLY_GRACE if wants_media else None,
                            adaptive_settle=adaptive_settle if "video" in wait_want else None,
                            on_progress=on_progress, on_update=on_update,
                        )
                    except MuseAuthError:
                        raise
                    except Exception:
                        gw.close()
                        gw = None
                        gw, reconnects = self._reconnect_with_backoff(
                            acc, reconnects, start + timeout_sec, on_progress=on_progress
                        )
                        if gw is None:
                            if time.time() >= start + timeout_sec:
                                break
                            res.error = ("Mất kết nối tới Muse nhiều lần khi đang chờ. Prompt ĐÃ được gửi — "
                                         "bấm “Đọc lại kết quả từ chat”, đừng gửi lại.")
                            return res
                if chat is None:
                    res.timed_out = True
                    res.error = (f"Muse chưa xong sau {timeout_sec} giây. Prompt ĐÃ được gửi — bấm “Đọc lại kết "
                                 "quả từ chat” sau, đừng gửi lại.")
                    return res
                res.timed_out = chat.timed_out
                res.last_seq = chat.last_seq
                res.reply_items = list(chat.reply_items)
                res.cards = list(chat.cards)
                self._download_session_media(gw, chat, res, file_prefix=file_prefix, known=known,
                                             chat_title=title, prompt=text, account_label=target.label)
                res.ok = True
                if res.timed_out and not res.files and not res.reply_items and not res.cards:
                    res.error = (f"Muse chưa trả gì sau {timeout_sec} giây. Prompt ĐÃ được gửi — bấm “Đọc lại "
                                 "kết quả từ chat” sau, đừng gửi lại.")
                return res
            except MuseAuthError as e:
                res.error = f"{NOT_LOGGED_MARK} {e}"
                return res
            except MuseGatewayError as e:
                res.error = f"Lỗi khi chờ / tải video Muse: {e.detail}. Prompt ĐÃ được gửi — bấm “Đọc lại kết quả từ chat”."
                return res
            except Exception as e:
                res.error = f"Lỗi khi chờ / tải video Muse: {e}. Prompt ĐÃ được gửi — bấm “Đọc lại kết quả từ chat”."
                return res
            finally:
                if gw is not None:
                    gw.close()

        return self._run_on_account(account_id, work)

    def sync_session_turn(
        self,
        account_id: str,
        session_id: str,
        after_seq: int,
        *,
        file_prefix: Optional[str] = None,
        known_sandbox_paths: Optional[set[str]] = None,
        chat_title: str = "",
    ) -> SessionTurnResult:
        """Đọc lại Side Chat sau `after_seq` và tải các video máy chưa có. TUYỆT ĐỐI không gửi gì tới Muse."""
        if not session_id:
            return SessionTurnResult(ok=False, account_id=account_id or "",
                                     error="Dự án chưa có Side Chat Muse — chưa gửi lượt nào.")
        known = set(known_sandbox_paths or ())

        def work(target: MuseTarget) -> SessionTurnResult:
            res = SessionTurnResult(ok=False, account_id=target.account_id, session_id=session_id,
                                    baseline_seq=after_seq, last_seq=after_seq)
            try:
                gw = self._connect(target.account)
            except MuseAuthError as e:
                res.error = f"{NOT_LOGGED_MARK} {e}"
                return res
            except MuseGatewayError as e:
                res.error = e.detail
                return res
            except Exception as e:
                res.error = f"Không kết nối được Muse: {e}"
                return res
            try:
                chat = collect_events(gw.history(session_id, limit=SYNC_HISTORY_LIMIT), after_seq,
                                      ChatResult(session_id=session_id, baseline_seq=after_seq, last_seq=after_seq))
                res.last_seq = chat.last_seq
                res.reply_items = list(chat.reply_items)
                res.cards = list(chat.cards)
                self._download_session_media(gw, chat, res, file_prefix=file_prefix, known=known,
                                             chat_title=chat_title, prompt="", account_label=target.label)
                res.ok = True
                return res
            except MuseAuthError as e:
                res.error = f"{NOT_LOGGED_MARK} {e}"
                return res
            except Exception as e:
                res.error = f"Lỗi khi đọc lại chat Muse: {e}"
                return res
            finally:
                if gw is not None:
                    gw.close()

        return self._run_on_account(account_id, work)

    # ------------------------------------------------------------------ thư mục & lịch sử

    def get_download_dir(self) -> Path:
        """Lấy đường dẫn thư mục tải video."""
        cfg = self.get_config()
        download_dir_str = (cfg.get("download_dir") or "").strip()
        if download_dir_str:
            d = Path(download_dir_str)
        else:
            d = Path(self._default_download_dir())
        d.mkdir(parents=True, exist_ok=True)
        return d

    def get_history(self, limit: int = 50) -> MuseHistoryResponse:
        """Lấy danh sách các video đã tạo/tải về trong thư mục Downloads."""
        d = self.get_download_dir()
        items = []
        if d.exists():
            files = list(d.glob("*.mp4"))
            files.sort(key=lambda f: f.stat().st_mtime, reverse=True)
            for f in files[:limit]:
                stat = f.stat()
                created_dt = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc)
                items.append(
                    MuseHistoryItem(
                        id=f.name,
                        filename=f.name,
                        local_path=str(f.resolve()),
                        file_size=stat.st_size,
                        created_at=created_dt.isoformat(),
                        preview_url=f"/api/ai/muse/stream?file={urllib.parse.quote(f.name)}",
                    )
                )
        return MuseHistoryResponse(ok=True, items=items)

    def open_download_folder(self) -> Dict[str, Any]:
        """Mở thư mục Downloads trên Windows Explorer."""
        d = self.get_download_dir()
        if os.name == "nt":
            os.startfile(str(d))
        else:
            subprocess.Popen(["xdg-open", str(d)])
        return {"ok": True, "path": str(d)}


muse_service = MuseService()
