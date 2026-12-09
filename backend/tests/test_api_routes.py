"""Integration tests for pairing, tokens, /ws/vision, /ws/judge, and /api/vision/analyze."""

from __future__ import annotations

import base64
import io
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image

from baymax.api.main import create_app
from baymax.config import get_settings


def _sample_jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), (40, 180, 90)).save(buf, format="JPEG")
    return buf.getvalue()


def test_session_pairing_and_vision_ws_flow(monkeypatch, tmp_path) -> None:
    db_path = str(tmp_path / "api.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk_key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "lk_secret_123456")
    monkeypatch.setenv("GOOGLE_API_KEY", "gem_key")
    monkeypatch.setenv("VISION_INTERNAL_SECRET", "test-secret")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        sess = client.post("/api/session").json()
        room = sess["room"]
        pair_code = sess["pairCode"]
        assert room.startswith("bx-")
        assert sess["visionToken"]

        # Wrong pairing code fails
        bad = client.post("/api/token", json={"room": room, "pairCode": "WRONG1", "role": "phone"})
        assert bad.status_code == 401

        # Valid pairing code succeeds once, then single-use blocks reuse
        ok = client.post("/api/token", json={"room": room, "pairCode": pair_code, "role": "phone"})
        assert ok.status_code == 200
        tok_body = ok.json()
        assert tok_body["visionToken"]
        reuse = client.post(
            "/api/token", json={"room": room, "pairCode": pair_code, "role": "phone"}
        )
        assert reuse.status_code == 401

        # Wire fake GenAI client on app.state.vision for deterministic HTTP/WS test
        async def _fake_gen(**_kwargs):
            return SimpleNamespace(
                text=json.dumps(
                    {
                        "summary": "A green square close to the camera.",
                        "key_objects": ["green card"],
                        "scene_quality": "ok",
                        "captured_at": 0.0,
                    }
                )
            )

        client.app.state.vision._client = SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=_fake_gen))
        )

        # Judge connects to /ws/judge and phone streams a frame over /ws/vision
        with client.websocket_connect(f"/ws/judge?room={room}&token={sess['visionToken']}") as jws:
            initial = jws.receive_json()
            assert initial["type"] == "judge.snapshot"

            with client.websocket_connect(
                f"/ws/vision?room={room}&token={tok_body['visionToken']}"
            ) as vws:
                vws.send_text(json.dumps({"type": "hello", "mode": "wearable", "facing": "rear"}))
                vws.send_bytes(_sample_jpeg())

                # Receive judge update with thumbnail
                snap = jws.receive_json()
                assert snap["thumbnail_b64"]

            # Unauthorized analyze blocked when non-localhost secret header is wrong
            unauth = client.post(
                "/api/vision/analyze",
                json={"room": room, "task": "describe"},
                headers={"X-Baymax-Secret": "wrong"},
            )
            assert unauth.status_code == 403

            # Authorized analyze returns structured result
            analyzed = client.post(
                "/api/vision/analyze",
                json={"room": room, "task": "describe"},
                headers={"X-Baymax-Secret": "test-secret"},
            )
            assert analyzed.status_code == 200
            assert "green square" in analyzed.json()["filtered_summary"]

            # HTTP fallback frame ingest (/api/vision/frame) updates RAM buffer cleanly
            b64 = base64.b64encode(_sample_jpeg()).decode("ascii")
            uploaded = client.post(
                "/api/vision/frame",
                json={"room": room, "image_b64": b64, "mode": "wearable", "facing": "rear"},
                headers={"X-Baymax-Secret": "test-secret"},
            )
            assert uploaded.status_code == 200 and uploaded.json()["ok"] is True

        state = client.get(f"/api/state/today?room={room}")
        assert state.status_code == 200
        assert "water" in state.json()

    get_settings.cache_clear()
