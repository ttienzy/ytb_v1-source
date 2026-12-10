"""Kiểm thử OAuth URL builder, live limit, Instagram 311 parsing, prepare_oauth_session và unbind trên Pippit.

Không gọi mạng: PippitClient.post và client.login được mock hoàn toàn.
"""
from __future__ import annotations

import hashlib
import json
import urllib.parse

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.externals.pippit import client as pclient
from app.externals.pippit import router as pippit_router
from app.externals.pippit import service
from app.externals.pippit.client import (
    META_OAUTH_CLIENT_ID,
    META_OAUTH_CONFIG_ID,
    PIPPIT_OAUTH_REDIRECT_URI,
    PLATFORM_FACEBOOK,
    PLATFORM_INSTAGRAM,
    PLATFORM_TIKTOK,
    TIKTOK_OAUTH_CLIENT_KEY,
    PippitAuthError,
    PippitClient,
    PippitError,
    PippitSetupError,
    build_oauth_state,
    build_oauth_url,
    normalize_oauth_platform,
)


def test_build_oauth_url_facebook_tiktok_instagram():
    uid = "7678960184294786066"
    expected_sid = hashlib.sha256(uid.encode("utf-8")).hexdigest()[15:47]
    assert len(expected_sid) == 32

    # TikTok
    tt_url = build_oauth_url(uid, "tiktok")
    parsed_tt = urllib.parse.urlparse(tt_url)
    qs_tt = urllib.parse.parse_qs(parsed_tt.query)
    assert parsed_tt.scheme == "https"
    assert parsed_tt.netloc == "www.tiktok.com"
    assert parsed_tt.path == "/v2/auth/authorize"
    assert qs_tt["client_key"] == [TIKTOK_OAUTH_CLIENT_KEY]
    assert qs_tt["response_type"] == ["code"]
    assert qs_tt["redirect_uri"] == [PIPPIT_OAUTH_REDIRECT_URI]
    assert "video.publish" in qs_tt["scope"][0]
    assert json.loads(qs_tt["state"][0]) == {"platform": "TikTok", "state_id": expected_sid}

    # Facebook Page
    fb_url = build_oauth_url(uid, "facebook")
    parsed_fb = urllib.parse.urlparse(fb_url)
    qs_fb = urllib.parse.parse_qs(parsed_fb.query)
    assert parsed_fb.netloc == "www.facebook.com"
    assert parsed_fb.path == "/v19.0/dialog/oauth"
    assert qs_fb["client_id"] == [META_OAUTH_CLIENT_ID]
    assert qs_fb["config_id"] == [META_OAUTH_CONFIG_ID]
    assert qs_fb["display"] == ["popup"]
    assert qs_fb["auth_type"] == ["rerequest"]
    assert qs_fb["redirect_uri"] == [PIPPIT_OAUTH_REDIRECT_URI]
    assert json.loads(qs_fb["state"][0]) == {"platform": "Facebook", "state_id": expected_sid}

    # Instagram (cùng Meta OAuth nhưng state.platform = Instagram)
    ig_url = build_oauth_url(uid, "instagram")
    qs_ig = urllib.parse.parse_qs(urllib.parse.urlparse(ig_url).query)
    assert qs_ig["client_id"] == [META_OAUTH_CLIENT_ID]
    assert json.loads(qs_ig["state"][0]) == {"platform": "Instagram", "state_id": expected_sid}


def test_oauth_validation_errors():
    assert normalize_oauth_platform("FacebookPage") == "facebook"
    assert normalize_oauth_platform("IG") == "instagram"
    with pytest.raises(PippitSetupError):
        normalize_oauth_platform("youtube")
    with pytest.raises(PippitSetupError):
        build_oauth_state("", "facebook")


def test_client_bound_accounts_limit_and_deauthorize(monkeypatch):
    calls: list[tuple[str, dict]] = []

    def fake_post(self, path: str, body: dict, profile: str = "publish"):
        calls.append((path, body))
        if path == "/api/account/v1/get_bind_account_list":
            return {
                "ret": "0",
                "data": {
                    "platform_user_info": {
                        "1": [{"platform_user_id": "tt_1", "nickname": "Sora"}],
                        "101": [{"platform_user_id": "shopify_1", "nickname": "MyShop"}],
                        "301": [{"platform_user_id": "fb_1", "nickname": "Fanpage A"}],
                        "311": [{"platform_user_id": "ig_1", "nickname": "Insta B", "username": "instab"}],
                    }
                },
            }
        if path == "/api/account/v1/limit":
            return {
                "ret": "0",
                "data": [
                    {
                        "channel": "media",
                        "limit": 3,
                        "platform_limit_list": [
                            {"platform": 1, "limit": -1},
                            {"platform": 301, "limit": -1},
                            {"platform": 311, "limit": -1},
                        ],
                    }
                ],
            }
        if path == "/api/account/v1/deAuthorize":
            return {"ret": "0", "errmsg": "SUCCESS"}
        raise AssertionError(f"Unexpected path: {path}")

    monkeypatch.setattr(PippitClient, "post", fake_post)
    c = PippitClient(cookies="sid=1", workspace_id="ws1", user_id="u1")

    bound = c.bound_accounts()
    assert calls[0][1]["platform_type"] == [PLATFORM_TIKTOK, PLATFORM_FACEBOOK, PLATFORM_INSTAGRAM]
    assert [x["platform_user_id"] for x in bound["facebook"]] == ["fb_1"]
    assert [x["platform_user_id"] for x in bound["tiktok"]] == ["tt_1"]  # không lẫn Shopify 101
    assert [x["platform_user_id"] for x in bound["instagram"]] == ["ig_1"]

    lim = c.get_channel_limit()
    assert lim["media_limit"] == 3
    assert lim["platform_limits"] == {1: -1, 301: -1, 311: -1}

    res = c.deauthorize_channel("instagram", "ig_1")
    assert res["ret"] == "0"
    assert calls[-1] == (
        "/api/account/v1/deAuthorize",
        {"platform_type": PLATFORM_INSTAGRAM, "platform_user_id": "ig_1"},
    )


def test_client_limit_and_deauthorize_auth_and_error(monkeypatch):
    monkeypatch.setattr(PippitClient, "post", lambda self, p, b, profile="publish": {"ret": "1017", "errmsg": "expired"})
    c = PippitClient(cookies="sid=old", workspace_id="ws1")
    with pytest.raises(PippitAuthError):
        c.get_channel_limit()
    with pytest.raises(PippitAuthError):
        c.deauthorize_channel("facebook", "fb_1")

    monkeypatch.setattr(PippitClient, "post", lambda self, p, b, profile="publish": {"ret": "500", "errmsg": "boom"})
    with pytest.raises(PippitError):
        c.deauthorize_channel("tiktok", "tt_1")


def _install_fake_store(monkeypatch, initial_accounts: list[dict]):
    store = {"accounts": [json.loads(json.dumps(a)) for a in initial_accounts]}
    monkeypatch.setattr(service, "get_saved_pippit_accounts", lambda: [json.loads(json.dumps(a)) for a in store["accounts"]])

    def save(accs: list[dict]):
        store["accounts"] = [json.loads(json.dumps(a)) for a in accs]

    monkeypatch.setattr(service, "_save_pippit_accounts", save)
    return store


def test_prepare_oauth_session_auto_relogin_and_limit_guard(monkeypatch):
    store = _install_fake_store(
        monkeypatch,
        [
            {
                "id": "pip_a",
                "email": "a@example.com",
                "password": "secret",
                "user_id": "",  # thiếu user_id -> phải tự relogin
                "workspace_id": "ws1",
                "cookies": "stale=1",
                "proxy": "1.2.3.4:8080",
                "status": "active",
                "created_at": "2026-12-10T00:00:00Z",
                "facebook_pages": [],
                "tiktok_channels": [],
            }
        ],
    )

    relogin_calls = []

    def fake_login(email, password, proxy=""):
        relogin_calls.append((email, proxy))
        return {"cookies": "fresh=999", "user_id": "777000111", "workspace_id": "ws_new"}

    monkeypatch.setattr(pclient, "login", fake_login)
    monkeypatch.setattr(
        PippitClient,
        "bound_accounts",
        lambda self: {
            "facebook": [{"platform_user_id": "fb1", "nickname": "Page 1"}],
            "tiktok": [],
            "instagram": [],
        },
    )
    monkeypatch.setattr(PippitClient, "get_channel_limit", lambda self: {"media_limit": 3, "platform_limits": {}})

    out = service.prepare_oauth_session("pip_a", "facebook")
    assert len(relogin_calls) == 1
    assert out.account_id == "pip_a"
    assert out.platform == "facebook"
    assert out.cookie_header == "fresh=999"
    assert out.proxy == "1.2.3.4:8080"
    assert out.media_limit == 3
    assert out.connected_count == 1
    assert out.oauth_url.startswith("https://www.facebook.com/v19.0/dialog/oauth?")
    assert store["accounts"][0]["user_id"] == "777000111"
    assert store["accounts"][0]["cookies"] == "fresh=999"

    # Khi đã đủ 3/3 kênh (1 FB + 1 TT + 1 IG) -> chặn sớm với HTTP 400
    monkeypatch.setattr(
        PippitClient,
        "bound_accounts",
        lambda self: {
            "facebook": [{"platform_user_id": "fb1", "nickname": "Page 1"}],
            "tiktok": [{"platform_user_id": "tt1", "nickname": "TT 1"}],
            "instagram": [{"platform_user_id": "ig1", "nickname": "IG 1"}],
        },
    )
    with pytest.raises(HTTPException) as exc_info:
        service.prepare_oauth_session("pip_a", "tiktok")
    assert exc_info.value.status_code == 400
    assert "3/3" in exc_info.value.detail


def test_unbind_account_channel_relogin_and_router(monkeypatch):
    store = _install_fake_store(
        monkeypatch,
        [
            {
                "id": "pip_u",
                "email": "u@example.com",
                "password": "pw",
                "user_id": "123456",
                "workspace_id": "ws1",
                "cookies": "old=1",
                "proxy": "",
                "status": "active",
                "created_at": "2026-12-10T00:00:00Z",
                "facebook_pages": [],
                "tiktok_channels": [{"channel_id": "tt_9", "nickname": "Sora", "status": "connected"}],
            }
        ],
    )

    deauth_calls = []

    def fake_deauth(self, platform: str, uid: str):
        deauth_calls.append((self.cookies, platform, uid))
        if self.cookies == "old=1":
            raise PippitAuthError("expired")
        return {"ret": "0"}

    monkeypatch.setattr(PippitClient, "deauthorize_channel", fake_deauth)
    monkeypatch.setattr(
        pclient,
        "login",
        lambda email, pw, proxy="": {"cookies": "new=2", "user_id": "123456", "workspace_id": "ws1"},
    )
    monkeypatch.setattr(
        PippitClient,
        "bound_accounts",
        lambda self: {"facebook": [], "tiktok": [], "instagram": []},
    )
    monkeypatch.setattr(PippitClient, "get_channel_limit", lambda self: {"media_limit": 3, "platform_limits": {}})

    from fastapi import FastAPI

    app = FastAPI()
    app.include_router(pippit_router.router)
    tc = TestClient(app)

    r = tc.post("/api/pippit/accounts/pip_u/unbind", json={"platform": "tiktok", "platform_user_id": "tt_9"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["tiktok_channels"] == []
    assert body["media_limit"] == 3
    assert len(deauth_calls) == 2  # thử 1 lần bị 1017 -> relogin -> thành công
    assert store["accounts"][0]["cookies"] == "new=2"

    # Gọi /oauth-session qua router
    r2 = tc.post("/api/pippit/accounts/pip_u/oauth-session", json={"platform": "tiktok"})
    assert r2.status_code == 200, r2.text
    assert r2.json()["oauth_url"].startswith("https://www.tiktok.com/v2/auth/authorize?")


def test_prepare_oauth_session_returns_other_bound_channels_for_duplicate_guard(monkeypatch):
    assert (
        service.extract_avatar_key(
            "https://scontent-sin6-2.xx.fbcdn.net/v/t39.30808-1/785946295_1765623001122795_2276086770353276951_n.jpg?stp=cp0&oh=abc"
        )
        == "785946295_1765623001122795_2276086770353276951_n.jpg"
    )
    assert service.extract_avatar_key("https://static.xx.fbcdn.net/rsrc.php/v3/default.png") == ""

    _install_fake_store(
        monkeypatch,
        [
            {
                "id": "pip_target",
                "email": "cgj2@emalupe.com",
                "password": "pw",
                "user_id": "111",
                "workspace_id": "ws1",
                "cookies": "c=1",
                "proxy": "",
                "status": "active",
                "created_at": "2026-12-10T00:00:00Z",
                "facebook_pages": [
                    {"page_id": "6133862484228", "page_name": "Spend Smarter", "avatar_url": ""},
                    {"page_id": "", "page_name": "Slot 2 (Chưa gán Fanpage)", "avatar_url": ""},
                ],
                "tiktok_channels": [],
            },
            {
                "id": "pip_other",
                "email": "jztl@emalupe.com",
                "password": "pw",
                "user_id": "222",
                "workspace_id": "ws2",
                "cookies": "c=2",
                "proxy": "",
                "status": "active",
                "created_at": "2026-12-10T00:00:00Z",
                "facebook_pages": [
                    {
                        "page_id": "4047175776004",
                        "page_name": "Căn Bếp Nhỏ",
                        "avatar_url": "https://scontent-sin6-2.xx.fbcdn.net/v/t39.30808-1/785946295_1765623001122795_2276086770353276951_n.jpg?oh=1",
                    },
                    {"page_id": "", "page_name": "Slot 2 (Chưa gán Fanpage)", "avatar_url": ""},
                ],
                "tiktok_channels": [
                    {"channel_id": "4056099954436", "nickname": "sora", "avatar_url": ""},
                ],
            },
        ],
    )

    monkeypatch.setattr(
        PippitClient,
        "bound_accounts",
        lambda self: {
            "facebook": [{"platform_user_id": "6133862484228", "nickname": "Spend Smarter"}],
            "tiktok": [],
            "instagram": [],
        },
    )
    monkeypatch.setattr(PippitClient, "get_channel_limit", lambda self: {"media_limit": 3, "platform_limits": {}})

    out = service.prepare_oauth_session("pip_target", "facebook")
    assert len(out.other_bound_channels) == 1
    ch = out.other_bound_channels[0]
    assert ch.account_id == "pip_other"
    assert ch.account_email == "jztl@emalupe.com"
    assert ch.name == "Căn Bếp Nhỏ"
    assert ch.avatar_key == "785946295_1765623001122795_2276086770353276951_n.jpg"

