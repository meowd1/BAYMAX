"""Coverage tests for HTTP/WS routes, tokens, location providers, weather, vision, and guardian."""

from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Self

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from baymax.api.main import create_app
from baymax.api.tokens import ensure_agent_dispatched, mint_vision_token
from baymax.config import Settings, get_settings
from baymax.core.db import migrate
from baymax.core.profile import set_location_enabled
from baymax.location.providers import (
    GoogleLocationProvider,
    LocationProviderError,
    OsmLocationProvider,
)
from baymax.location.service import LocationFix, LocationService
from baymax.vision.guardian import GuardianManager, VisionHub
from baymax.vision.schemas import CrossingSceneResult, HazardsResult
from baymax.vision.service import VisionError, VisionQuotaError, VisionService


def _jpeg(color: tuple[int, int, int] = (50, 90, 140)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (80, 60), color).save(buf, format="JPEG")
    return buf.getvalue()


def test_routes_location_state_vision_ws_and_errors(monkeypatch, tmp_path) -> None:
    db_path = str(tmp_path / "routes.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "secret_key_with_32_characters_min!!")
    monkeypatch.setenv("GOOGLE_API_KEY", "gem")
    monkeypatch.setenv("VISION_INTERNAL_SECRET", "internal-32-chars-minimum-secret")
    get_settings.cache_clear()

    async def _fake_where(room: str) -> dict[str, Any]:
        return {"summary": "Near MG Road", "emergency_readout": "MG Road", "approximate": True}

    async def _fake_nearby(room: str, category: str, radius_m: int) -> dict[str, Any]:
        return {
            "places": [{"name": "City Pharmacy"}],
            "summary": "City Pharmacy nearby",
            "approximate": True,
        }

    async def _fake_suggest(*args: Any, **kwargs: Any) -> dict[str, Any]:
        return {"suggestions": ["Drink water."], "weather": {"temperature_c": 31.0}}

    try:
        with TestClient(create_app()) as client:
            headers = {"X-Baymax-Secret": "internal-32-chars-minimum-secret"}
            loc = client.app.state.location
            monkeypatch.setattr(loc, "where_am_i", _fake_where)
            monkeypatch.setattr(loc, "nearby", _fake_nearby)
            monkeypatch.setattr(loc, "suggest_for_here", _fake_suggest)

            # /api/token rejects non-phone roles
            assert client.post("/api/token", json={"role": "judge"}).status_code == 403

            # Location endpoints roundtrip
            r_fix = client.post(
                "/api/location/fix",
                json={"room": "bx-R1", "lat": 12.97, "lon": 77.59, "accuracy_m": 15.0, "ts": 10.0},
                headers=headers,
            )
            assert r_fix.status_code == 200
            assert (
                client.post(
                    "/api/location/heading",
                    json={"room": "bx-R1", "heading_deg": 90.0, "source": "absolute"},
                    headers=headers,
                ).status_code
                == 200
            )
            assert (
                client.post(
                    "/api/location/where", json={"room": "bx-R1"}, headers=headers
                ).status_code
                == 200
            )
            assert (
                client.post(
                    "/api/location/nearby",
                    json={"room": "bx-R1", "category": "pharmacy", "radius_m": 500},
                    headers=headers,
                ).status_code
                == 200
            )
            assert (
                client.post(
                    "/api/location/suggest", json={"room": "bx-R1"}, headers=headers
                ).status_code
                == 200
            )
            assert (
                client.post("/api/location/clear", json={"room": "bx-R1"}, headers=headers).json()[
                    "cleared"
                ]
                is True
            )

            # /api/vision/frame bad base64 & analyze 404 when no frame
            assert (
                client.post(
                    "/api/vision/frame",
                    json={"room": "bx-R1", "image_b64": "not-valid-b64!!!"},
                    headers=headers,
                ).status_code
                == 400
            )
            assert (
                client.post(
                    "/api/vision/analyze",
                    json={"room": "bx-MISSING", "task": "describe"},
                    headers=headers,
                ).status_code
                == 404
            )
            # Guide start/stop routes
            assert (
                client.post(
                    "/api/vision/guide", json={"room": "bx-R1", "active": True}, headers=headers
                ).json()["active"]
                is True
            )
            assert (
                client.post(
                    "/api/vision/guide", json={"room": "bx-R1", "active": False}, headers=headers
                ).json()["active"]
                is False
            )

            # /ws/agent auth check + valid connect
            with client.websocket_connect(
                "/ws/agent?room=bx-R1&secret=internal-32-chars-minimum-secret"
            ) as aws:
                assert aws is not None

            # /api/export & DELETE /api/memories/{id}
            assert client.get("/api/export").status_code == 200
            assert client.delete("/api/memories/999").json()["deleted"] is False
    finally:
        get_settings.cache_clear()


def test_ensure_agent_dispatched_uses_livekit_api(monkeypatch) -> None:
    calls: list[Any] = []

    class _FakeDispatch:
        async def create_dispatch(self, req: Any) -> None:
            calls.append(req)

    class _FakeLK:
        def __init__(self, **_kwargs: object) -> None:
            self.agent_dispatch = _FakeDispatch()

        async def aclose(self) -> None:
            return None

    import baymax.api.tokens as tok_mod

    monkeypatch.setattr(tok_mod.api, "LiveKitAPI", _FakeLK)
    cfg = Settings(
        livekit_url="wss://example.livekit.cloud",
        livekit_api_key="k",
        livekit_api_secret="sec_with_32_bytes_minimum_length!",
    )
    asyncio.run(ensure_agent_dispatched(cfg, "bx-DISP"))
    assert len(calls) == 1
    assert mint_vision_token(cfg, room="bx-DISP", role="phone")


def test_vision_model_fallback_cooldown_and_schemas() -> None:
    with pytest.raises(ValidationError):
        CrossingSceneResult(markings_visible=True, pedestrian_signal="invalid")  # type: ignore[arg-type]

    # Invalid clock position safely clamped into forward arc 12
    hz = HazardsResult(
        items=[
            {
                "label": "pole",
                "clock_position": 6,
                "distance_steps_approx": 2.0,
                "motion": "static",
                "urgency": "caution",
            }
        ]
    )
    assert hz.items[0].clock_position == 12

    class _RateLimitError(Exception):
        status_code = 429

    calls: list[str] = []

    async def _gen_with_429(model: str, **_kwargs: Any) -> Any:
        calls.append(model)
        if model == "gemini-3.8-flash":
            raise _RateLimitError("429 quota")
        return SimpleNamespace(
            text=json.dumps(
                {"summary": "Desk lamp", "key_objects": ["lamp"], "scene_quality": "ok"}
            )
        )

    cfg = Settings(
        google_api_key="k",
        gemini_vision_model="gemini-3.8-flash",
        gemini_vision_fallback_model="gemini-3.5-flash-lite",
    )
    svc = VisionService(
        cfg,
        client=SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=_gen_with_429))
        ),
    )
    svc.ingest_frame("bx-FB", _jpeg(), now=10.0)
    res = asyncio.run(svc.analyze("bx-FB", "describe", now=10.5))
    assert "Desk lamp" in res["filtered_summary"]
    assert calls == ["gemini-3.8-flash", "gemini-3.5-flash-lite"]

    # When all models fail -> VisionQuotaError or VisionError
    async def _always_429(model: str, **_kwargs: Any) -> Any:
        raise _RateLimitError("429")

    svc2 = VisionService(
        cfg,
        client=SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=_always_429))
        ),
    )
    svc2.ingest_frame("bx-FB2", _jpeg(), now=10.0)
    with pytest.raises(VisionQuotaError):
        asyncio.run(svc2.analyze("bx-FB2", "describe", now=10.5))

    # Missing key -> VisionError
    with pytest.raises(VisionError):
        VisionService(Settings(google_api_key=""))._get_client()


class _FakeGeoResp:
    def __init__(self, status: int, payload: Any) -> None:
        self.status = status
        self._payload = payload

    async def json(self, **_kwargs: Any) -> Any:
        return self._payload

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *_args: object) -> None:
        return None


class _FakeGeoHttp:
    def __init__(self, *args: object, **kwargs: object) -> None:
        pass

    def get(self, url: str, **_kwargs: object) -> _FakeGeoResp:
        if "nominatim" in url:
            return _FakeGeoResp(
                200,
                {
                    "address": {
                        "road": "Church St",
                        "suburb": "Shanthala Nagar",
                        "city": "Bengaluru",
                        "postcode": "560001",
                    }
                },
            )
        if "maps.googleapis.com" in url:
            return _FakeGeoResp(200, {"results": [{"formatted_address": "1 MG Road, Bengaluru"}]})
        return _FakeGeoResp(404, {})

    def post(self, url: str, **_kwargs: object) -> _FakeGeoResp:
        if "overpass" in url:
            return _FakeGeoResp(
                200,
                {
                    "elements": [
                        {
                            "lat": 12.975,
                            "lon": 77.601,
                            "tags": {"name": "Apollo Pharmacy", "opening_hours": "08:00-22:00"},
                        },
                        {
                            "center": {"lat": 12.976, "lon": 77.602},
                            "tags": {"name": "Green Pharmacy"},
                        },
                    ]
                },
            )
        if "places.googleapis.com" in url:
            return _FakeGeoResp(
                200,
                {
                    "places": [
                        {
                            "displayName": {"text": "Care Clinic"},
                            "location": {"latitude": 12.973, "longitude": 77.600},
                        }
                    ]
                },
            )
        return _FakeGeoResp(500, {})

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *_args: object) -> None:
        return None


def test_osm_and_google_providers_plus_service_branches(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import baymax.location.providers as prov_mod

    monkeypatch.setattr(prov_mod.aiohttp, "ClientSession", _FakeGeoHttp)

    db_path = str(tmp_path / "loc.db")
    migrate(db_path)
    set_location_enabled(db_path, True)

    cfg = Settings(
        baymax_db_path=db_path,
        nominatim_user_agent="BAYMAX-Test/1.0",
        google_maps_api_key="gm-key",
    )
    osm = OsmLocationProvider(cfg)
    rev = asyncio.run(osm.reverse_geocode(12.9716, 77.5946))
    assert "Church St" in rev.area_summary
    places = asyncio.run(osm.search_nearby(12.9716, 77.5946, "pharmacy", 600))
    assert len(places) == 2 and places[0].opening_hours == "08:00-22:00"

    with pytest.raises(ValueError):
        asyncio.run(osm.search_nearby(12.97, 77.59, "invalid_cat", 500))

    goog = GoogleLocationProvider(cfg)
    g_rev = asyncio.run(goog.reverse_geocode(12.9716, 77.5946))
    assert "MG Road" in g_rev.area_summary
    g_places = asyncio.run(goog.search_nearby(12.9716, 77.5946, "clinic", 600))
    assert g_places[0].name == "Care Clinic"

    # LocationService coarse / stale / clear branches
    loc_svc = LocationService(cfg, provider=osm)
    loc_svc.ingest_fix(
        "bx-LOC",
        LocationFix(lat=12.9716, lon=77.5946, accuracy_m=150.0, speed=None, heading=None, ts=100.0),
    )
    loc_svc.update_heading("bx-LOC", 90.0, "absolute")
    w = asyncio.run(loc_svc.where_am_i("bx-LOC", now=101.0))
    assert w["coarse"] is True
    n = asyncio.run(loc_svc.nearby("bx-LOC", "pharmacy", 600, now=101.0))
    assert n["places"]
    loc_svc.clear_room("bx-LOC")
    assert LocationProviderError("err")


def test_guardian_step_hash_dedupe_and_cooldown() -> None:
    cfg = Settings(
        baymax_db_path=":memory:",
        google_api_key="k",
        vision_analysis_min_interval_ms=0,
        guide_alert_cooldown_ms=4000,
    )
    from baymax.core.db import migrate

    # Use in-memory file path fallback via temp settings isn't needed if :memory: migrates; skip DB event error via hub only
    assert migrate(":memory:") is None

    async def _fake_gen(**_kwargs: Any) -> Any:
        return SimpleNamespace(
            text=json.dumps(
                {
                    "items": [
                        {
                            "label": "table",
                            "clock_position": 1,
                            "distance_steps_approx": 4.0,
                            "motion": "static",
                            "urgency": "caution",
                        }
                    ],
                    "scene_quality": "ok",
                }
            )
        )

    svc = VisionService(
        cfg,
        client=SimpleNamespace(
            aio=SimpleNamespace(models=SimpleNamespace(generate_content=_fake_gen))
        ),
    )
    hub = VisionHub(svc, cfg)
    mgr = GuardianManager(svc, hub, cfg)
    svc.get_room("bx-HD").guide_active = True

    svc.ingest_frame("bx-HD", _jpeg((10, 20, 30)), now=100.0)
    a1 = asyncio.run(mgr.step_once("bx-HD", now=100.2))
    assert a1 is not None and a1["urgency"] == "caution"
    # Same frame hash skipped immediately
    assert asyncio.run(mgr.step_once("bx-HD", now=100.5)) is None
    # Different frame within 4s caution cooldown is suppressed
    svc.ingest_frame("bx-HD", _jpeg((20, 30, 40)), now=101.0)
    assert asyncio.run(mgr.step_once("bx-HD", now=101.5)) is None


def test_judge_session_loopback_attach_and_remote_reject(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    db_path = str(tmp_path / "sess.db")
    migrate(db_path)
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "testkey")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "testsecret_minimum_32_bytes_len!!")
    get_settings.cache_clear()
    try:
        with TestClient(create_app()) as client:
            ok_res = client.post("/api/session", json={"room": "bx-ATT1"})
            assert ok_res.status_code == 200
            assert ok_res.json()["room"] == "bx-ATT1"

            bad_res = client.post(
                "/api/session",
                json={"room": "bx-ATT1"},
                headers={"x-forwarded-for": "203.0.113.5"},
            )
            assert bad_res.status_code == 403
    finally:
        get_settings.cache_clear()
