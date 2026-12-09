"""Security verification tests: rate limiting, WS origin allow-list, bounds, and JWT grants."""

from __future__ import annotations

import json

import jwt as pyjwt
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from baymax.api.main import create_app
from baymax.api.rate_limit import SlidingWindowRateLimiter, is_allowed_origin
from baymax.api.tokens import mint_livekit_token, mint_vision_token
from baymax.config import Settings, get_settings
from baymax.vision.guardian import is_valid_internal_secret


def test_rate_limiter_sliding_window() -> None:
    limiter = SlidingWindowRateLimiter(max_keys=4)
    assert limiter.allow("session", "1.2.3.4", limit=2, window_s=60.0, now=10.0) is True
    assert limiter.allow("session", "1.2.3.4", limit=2, window_s=60.0, now=11.0) is True
    assert limiter.allow("session", "1.2.3.4", limit=2, window_s=60.0, now=12.0) is False
    # Window expiry allows requests again
    assert limiter.allow("session", "1.2.3.4", limit=2, window_s=60.0, now=71.0) is True


def test_origin_allowlist_checks() -> None:
    cfg = Settings(frontend_origin="https://baymax-app.example.com")
    assert is_allowed_origin("https://baymax-app.example.com", cfg) is True
    assert is_allowed_origin("https://preview-123.vercel.app", cfg) is True
    assert is_allowed_origin("https://phone-tunnel.trycloudflare.com", cfg) is True
    assert is_allowed_origin("http://localhost:3000", cfg) is True
    assert is_allowed_origin(None, cfg) is True
    assert is_allowed_origin("https://evil.attacker.example", cfg) is False


def test_session_rate_limit_ws_origin_and_bounds(monkeypatch, tmp_path) -> None:
    db_path = str(tmp_path / "sec.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk_key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "lk_secret_with_at_least_32_bytes_len!")
    monkeypatch.setenv("GOOGLE_API_KEY", "gem_key")
    monkeypatch.setenv("VISION_INTERNAL_SECRET", "super-strong-internal-secret-value")
    get_settings.cache_clear()

    try:
        with TestClient(create_app()) as client:
            # Cross-origin browser WS rejected (CSWSH guard)
            cfg = get_settings()
            vtok = mint_vision_token(cfg, room="bx-SEC1", role="phone")
            with (
                pytest.raises(WebSocketDisconnect),
                client.websocket_connect(
                    f"/ws/vision?room=bx-SEC1&token={vtok}",
                    headers={"origin": "https://evil.example"},
                ),
            ):
                pass

            # Oversized binary frame exceeds MAX_WS_FRAME_BYTES and closes cleanly
            with (
                pytest.raises(WebSocketDisconnect),
                client.websocket_connect(f"/ws/vision?room=bx-SEC1&token={vtok}") as vws,
            ):
                vws.send_bytes(b"x" * 760_000)
                vws.receive_text()

            # Out-of-bounds Pydantic coordinates rejected with 422
            bad_fix = client.post(
                "/api/location/fix",
                json={"room": "bx-SEC1", "lat": 120.0, "lon": 0.0, "accuracy_m": 10.0, "ts": 1.0},
                headers={"X-Baymax-Secret": "super-strong-internal-secret-value"},
            )
            assert bad_fix.status_code == 422

            # Session endpoint enforces sliding window limit (20/min) -> 21st returns 429
            statuses = [client.post("/api/session").status_code for _ in range(21)]
            assert statuses[:20] == [200] * 20
            assert statuses[20] == 429
    finally:
        get_settings.cache_clear()


def test_judge_jwt_cannot_publish_and_secret_constant_time() -> None:
    cfg = Settings(
        livekit_url="wss://example.livekit.cloud",
        livekit_api_key="lk_key",
        livekit_api_secret="lk_secret_with_at_least_32_bytes_len!",
        vision_internal_secret="internal-secret-32-chars-minimum",
    )
    token, identity = mint_livekit_token(cfg, room="bx-JWT1", role="judge", include_dispatch=False)
    assert identity.startswith("judge-")
    claims = pyjwt.decode(token, options={"verify_signature": False})
    video = claims["video"]
    assert video["canSubscribe"] is True
    assert video["canPublish"] is False
    assert video["canPublishData"] is False
    assert int(claims["exp"]) - int(claims["nbf"]) == 3600

    assert is_valid_internal_secret(cfg, "internal-secret-32-chars-minimum") is True
    assert is_valid_internal_secret(cfg, "wrong") is False
    assert is_valid_internal_secret(cfg, None) is False
    assert json.dumps(video)  # valid serializable claims
