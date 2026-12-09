"""Tests for /api/health endpoint and cloud launcher DB resolution."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from baymax.api.main import create_app
from baymax.config import get_settings
from start_cloud import resolve_cloud_db_path


def test_health_reports_booleans_and_worker_status_without_secrets(
    monkeypatch, tmp_path: Path
) -> None:
    db_path = str(tmp_path / "test.db")
    hb_path = tmp_path / "worker.hb"
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "lk_key_secret_val")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "lk_secret_value_123")
    monkeypatch.setenv("GOOGLE_API_KEY", "gem_key_secret_val")
    monkeypatch.setenv("VISION_INTERNAL_SECRET", "custom-internal-secret")
    monkeypatch.setenv("BAYMAX_WORKER_HEARTBEAT", str(hb_path))
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        resp = client.get("/api/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body == {
            "ok": True,
            "livekit": True,
            "gemini_key": True,
            "google_maps_key": False,
            "internal_secret_set": True,
            "db": True,
            "worker": "stopped",
        }
        # Confirm no secret values leak into /api/health
        raw = resp.text
        assert "lk_key_secret_val" not in raw
        assert "lk_secret_value_123" not in raw
        assert "gem_key_secret_val" not in raw
        assert "custom-internal-secret" not in raw

        # Fresh heartbeat flips worker status to running
        hb_path.write_text(f"{time.time():.3f}", encoding="utf-8")
        resp_alive = client.get("/api/health")
        assert resp_alive.status_code == 200
        assert resp_alive.json()["worker"] == "running"

    get_settings.cache_clear()


def test_health_missing_keys(monkeypatch, tmp_path: Path) -> None:
    db_path = str(tmp_path / "test_missing.db")
    monkeypatch.setenv("BAYMAX_DB_PATH", db_path)
    monkeypatch.setenv("LIVEKIT_URL", "wss://YOUR-PROJECT.livekit.cloud")
    monkeypatch.setenv("LIVEKIT_API_KEY", "")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "")
    monkeypatch.setenv("GOOGLE_API_KEY", "")
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
    monkeypatch.setenv("VISION_INTERNAL_SECRET", "baymax-local-internal")
    monkeypatch.setenv("BAYMAX_WORKER_HEARTBEAT", str(tmp_path / "missing.hb"))
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {
        "ok": False,
        "livekit": False,
        "gemini_key": False,
        "google_maps_key": False,
        "internal_secret_set": False,
        "db": True,
        "worker": "stopped",
    }
    get_settings.cache_clear()


def test_resolve_cloud_db_path_creates_parent_and_uses_data_volume(tmp_path: Path) -> None:
    fake_data = tmp_path / "data"
    fake_data.mkdir()
    resolved = resolve_cloud_db_path({}, data_dir=fake_data)
    assert resolved == fake_data / "baymax.db"

    nested = tmp_path / "nested" / "sub" / "custom.db"
    resolved_explicit = resolve_cloud_db_path({"BAYMAX_DB_PATH": str(nested)}, data_dir=fake_data)
    assert resolved_explicit == nested
    assert nested.parent.is_dir()
