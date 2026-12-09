"""Tests for /api/health endpoint."""

from __future__ import annotations

from fastapi.testclient import TestClient

from baymax.api.main import create_app
from baymax.config import get_settings


def test_health_reports_booleans(monkeypatch, tmp_path) -> None:
    db_path = str(tmp_path / "test.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk_key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "lk_secret")
    monkeypatch.setenv("GOOGLE_API_KEY", "gem_key")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {
        "ok": True,
        "livekit": True,
        "gemini_key": True,
        "db": True,
    }
    get_settings.cache_clear()


def test_health_missing_keys(monkeypatch, tmp_path) -> None:
    db_path = str(tmp_path / "test_missing.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://YOUR-PROJECT.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "")
    monkeypatch.setenv("GOOGLE_API_KEY", "")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {
        "ok": False,
        "livekit": False,
        "gemini_key": False,
        "db": True,
    }
    get_settings.cache_clear()
