"""Unit and integration tests for privacy-first location service, consent flow, and HTTP routes."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

from fastapi.testclient import TestClient

from baymax.api.main import create_app
from baymax.config import Settings
from baymax.core.db import migrate, session_scope
from baymax.core.profile import get_profile_flags, set_location_enabled, set_proactive_suggestions
from baymax.location.directions import (
    bearing_deg,
    bearing_to_compass,
    haversine_m,
    relative_clock,
)
from baymax.location.providers import (
    LocationProviderError,
    NearbyPlace,
    ReverseGeocodeResult,
)
from baymax.location.service import LocationFix, LocationService
from baymax.location.weather import WeatherSnapshot
from baymax.vision.safety_filter import GPS_APPROX_CAVEAT, contains_forbidden_safety_claim


class _StubLocationProvider:
    """In-memory test double for reverse geocode and nearby lookup (tests only)."""

    def __init__(self, *, fail: bool = False) -> None:
        self.fail = fail

    async def reverse_geocode(self, lat: float, lon: float) -> ReverseGeocodeResult:
        if self.fail:
            raise LocationProviderError("provider unavailable")
        return ReverseGeocodeResult(
            area_summary="Janpath, Connaught Place, New Delhi",
            road="Janpath",
            neighbourhood="Connaught Place",
            city="New Delhi",
        )

    async def search_nearby(
        self, lat: float, lon: float, category: str, radius_m: int
    ) -> list[NearbyPlace]:
        if self.fail:
            raise LocationProviderError("provider unavailable")
        return [
            NearbyPlace(
                name="Apollo Pharmacy",
                category=category,
                distance_m=120.0,
                bearing_deg=90.0,
                opening_hours=None,
            ),
            NearbyPlace(
                name="Metro Chemists",
                category=category,
                distance_m=240.0,
                bearing_deg=180.0,
                opening_hours="09:00-21:00",
            ),
            NearbyPlace(
                name="Corner Meds",
                category=category,
                distance_m=360.0,
                bearing_deg=270.0,
                opening_hours=None,
            ),
            NearbyPlace(
                name="Far Pharmacy",
                category=category,
                distance_m=490.0,
                bearing_deg=0.0,
                opening_hours=None,
            ),
        ]


class _StubWeatherClient:
    """In-memory test double for Open-Meteo weather snapshot (tests only)."""

    async def get_weather(self, lat: float, lon: float) -> WeatherSnapshot:
        return WeatherSnapshot(
            temperature_c=36.2,
            apparent_temperature_c=39.0,
            uv_index=7.5,
            precipitation_probability_pct=15,
            fetched_at=3000.0,
        )


def _make_settings(tmp_path: Path) -> Settings:
    db = tmp_path / "test_loc.db"
    migrate(db, water_goal_ml=2000, glass_ml=250, timezone="Asia/Kolkata")
    return Settings(
        baymax_db_path=str(db),
        vision_internal_secret="test-secret-key-0123456789abcdef",
        location_stale_seconds=60,
        location_min_accuracy_m=50.0,
        suggestion_cooldown_min=30,
    )


def test_direction_math_and_relative_clock() -> None:
    d = haversine_m(28.6315, 77.2167, 28.6324, 77.2167)
    assert 95.0 <= d <= 105.0
    b = bearing_deg(28.6315, 77.2167, 28.6324, 77.2167)
    assert bearing_to_compass(b) == "north"
    # Target due east (90 deg), user facing east (90 deg) -> 12 o'clock
    assert relative_clock(90.0, 90.0) == 12
    # Target due east (90 deg), user facing north (0 deg) -> 3 o'clock
    assert relative_clock(90.0, 0.0) == 3
    # Target due south (180 deg), user facing west (270 deg) -> 9 o'clock
    assert relative_clock(180.0, 270.0) == 9


def test_location_consent_ttl_and_accuracy_gates(tmp_path: Path) -> None:
    cfg = _make_settings(tmp_path)
    db = cfg.resolved_db_path
    assert get_profile_flags(db)["location_enabled"] is False

    svc = LocationService(cfg, provider=_StubLocationProvider(), weather=_StubWeatherClient())
    now = 1000.0
    # Disabled by default -> ingest rejected
    assert svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now)) is False
    where_off = asyncio.run(svc.where_am_i("room1", now=now))
    assert where_off["needs_consent"] is True

    # Enable consent -> ingest works; clearing clears RAM immediately
    set_location_enabled(db, True)
    assert svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now)) is True

    # Stale fix (> 60s)
    stale_res = asyncio.run(svc.where_am_i("room1", now=now + 65.0))
    assert stale_res["stale"] is True
    assert "stale" in stale_res["summary"].lower()

    # Coarse / laptop Wi-Fi accuracy (e.g. 500 m) warns about 50 m limit and still shares broad area
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 500.0, None, None, now))
    weak_res = asyncio.run(svc.where_am_i("room1", now=now + 5.0))
    assert "50 metres" in weak_res["summary"]
    assert weak_res["coarse"] is True
    assert "Connaught Place" in weak_res["summary"]
    assert GPS_APPROX_CAVEAT in weak_res["summary"]

    # Extremely wide IP fix (> 1500 m) refuses nearby() distances while keeping area & weather
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 2500.0, None, None, now))
    too_wide = asyncio.run(svc.nearby("room1", "pharmacy", now=now + 5.0))
    assert too_wide["places"] == []
    assert too_wide["coarse"] is True
    assert "too broad" in too_wide["summary"]

    # Valid fix -> reverse geocode + emergency readout + GPS caveat
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 12.0, None, None, now))
    ok_res = asyncio.run(svc.where_am_i("room1", now=now + 5.0))
    assert "Janpath" in ok_res["summary"]
    assert "emergency services" in ok_res["emergency_readout"]
    assert GPS_APPROX_CAVEAT in ok_res["summary"]
    assert not contains_forbidden_safety_claim(ok_res["summary"])

    # Disable and clear
    set_location_enabled(db, False)
    svc.clear_room("room1")
    after_clear = asyncio.run(svc.where_am_i("room1", now=now + 5.0))
    assert after_clear["needs_consent"] is True


def test_nearby_caps_at_three_handles_hours_and_provider_errors(tmp_path: Path) -> None:
    cfg = _make_settings(tmp_path)
    set_location_enabled(cfg.resolved_db_path, True)
    now = 2000.0
    svc = LocationService(cfg, provider=_StubLocationProvider(), weather=_StubWeatherClient())
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now))
    svc.update_heading("room1", 0.0, "deviceorientationabsolute")

    res = asyncio.run(svc.nearby("room1", "pharmacy", radius_m=800, now=now + 2.0))
    assert len(res["places"]) == 3
    assert res["places"][0]["direction"] == "around your 3 o'clock"
    assert res["places"][0]["opening_hours"] == "unknown"
    assert "opening hours unknown" in res["summary"]
    assert "09:00-21:00" in res["summary"]
    assert GPS_APPROX_CAVEAT in res["summary"]
    assert not contains_forbidden_safety_claim(res["summary"])

    # Provider failure fails gracefully without inventing data
    failing_svc = LocationService(
        cfg, provider=_StubLocationProvider(fail=True), weather=_StubWeatherClient()
    )
    failing_svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now))
    err_res = asyncio.run(failing_svc.nearby("room1", "pharmacy", radius_m=500, now=now + 2.0))
    assert err_res["places"] == []
    assert err_res["provider_error"] is True


def test_suggest_for_here_cooldown_and_guide_suppression(tmp_path: Path) -> None:
    cfg = _make_settings(tmp_path)
    db = cfg.resolved_db_path
    set_location_enabled(db, True)
    set_proactive_suggestions(db, True)
    now = 3000.0

    svc = LocationService(cfg, provider=_StubLocationProvider(), weather=_StubWeatherClient())
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now))

    # Suppressed during active guide mode or caution/stop alert
    suppressed = asyncio.run(svc.suggest_for_here("room1", guiding_active=True, now=now + 2.0))
    assert suppressed["suppressed_reason"] == "guide_or_alert_active"
    suppressed_alert = asyncio.run(svc.suggest_for_here("room1", alert_active=True, now=now + 2.0))
    assert suppressed_alert["suppressed_reason"] == "guide_or_alert_active"

    # Proactive succeeds once, then obeys 30-min cooldown
    first = asyncio.run(svc.suggest_for_here("room1", proactive=True, now=now + 2.0))
    assert first["suggestions"]
    assert "36°C" in first["summary"]
    cooldown = asyncio.run(svc.suggest_for_here("room1", proactive=True, now=now + 120.0))
    assert cooldown["suppressed_reason"] == "cooldown"

    # Allowed after 30 minutes (with fresh GPS fix)
    svc.ingest_fix("room1", LocationFix(28.6315, 77.2167, 15.0, None, None, now + 1895.0))
    after = asyncio.run(svc.suggest_for_here("room1", proactive=True, now=now + 1900.0))
    assert after["suggestions"]


def test_location_routes_never_store_coordinates_in_sqlite(
    tmp_path: Path, monkeypatch: object
) -> None:
    import pytest

    assert isinstance(monkeypatch, pytest.MonkeyPatch)
    db = tmp_path / "test_routes_loc.db"
    migrate(db, water_goal_ml=2000, glass_ml=250, timezone="Asia/Kolkata")
    secret = "test-secret-key-0123456789abcdef"
    monkeypatch.setenv("BAYMAX_DB_PATH", str(db))
    monkeypatch.setenv("VISION_INTERNAL_SECRET", secret)

    from baymax.config import get_settings

    get_settings.cache_clear()
    try:
        cfg = get_settings()
        set_location_enabled(cfg.resolved_db_path, True)
        app = create_app()
        headers = {"x-internal-secret": secret}
        lat_val, lon_val = 28.631543, 77.216789

        with TestClient(app) as client:
            app.state.location = LocationService(
                cfg, provider=_StubLocationProvider(), weather=_StubWeatherClient()
            )
            now = time.time()
            r_fix = client.post(
                "/api/location/fix",
                headers=headers,
                json={"room": "r1", "lat": lat_val, "lon": lon_val, "accuracy_m": 12.0, "ts": now},
            )
            assert r_fix.status_code == 200 and r_fix.json()["ok"] is True

            r_where = client.post("/api/location/where", headers=headers, json={"room": "r1"})
            assert r_where.status_code == 200
            payload_str = str(r_where.json())
            assert "Janpath" in payload_str
            assert "28.63" not in payload_str
            assert "77.21" not in payload_str

            r_clear = client.post("/api/location/clear", headers=headers, json={"room": "r1"})
            assert r_clear.status_code == 200

        # Verify zero coordinates appear anywhere in SQLite database rows
        with session_scope(cfg.resolved_db_path) as conn:
            rows = conn.execute("SELECT type, data FROM events").fetchall()
            joined = " ".join(f"{r['type']} {r['data']}" for r in rows)
            assert "28.6315" not in joined
            assert "77.2167" not in joined
    finally:
        get_settings.cache_clear()
