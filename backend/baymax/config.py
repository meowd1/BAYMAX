"""Typed configuration loaded from environment variables."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic import BaseModel

_BACKEND_DIR = Path(__file__).resolve().parent.parent
_REPO_ROOT = _BACKEND_DIR.parent

# Load repo-root .env first, then allow backend/.env to override if present.
load_dotenv(_REPO_ROOT / ".env", override=True)
load_dotenv(_BACKEND_DIR / ".env", override=True)


def _default_db_path() -> str:
    explicit = os.getenv("BAYMAX_DB_PATH", "").strip()
    if explicit:
        return explicit
    if Path("/data").is_dir():
        return "/data/baymax.db"
    return "./baymax.db"


def _resolve_db_path(raw: str) -> str:
    if raw == ":memory:":
        return raw
    p = Path(raw)
    if p.is_absolute():
        return str(p)
    # Vercel serverless filesystems are read-only outside /tmp.
    if os.getenv("VERCEL") == "1":
        return str((Path("/tmp") / p).resolve())
    return str((_BACKEND_DIR / p).resolve())


class Settings(BaseModel):
    """Application settings sourced from environment variables."""

    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    google_api_key: str = ""

    baymax_agent_name: str = "baymax"
    baymax_db_path: str = "./baymax.db"
    baymax_tz: str = "Asia/Kolkata"
    frontend_origin: str = "http://localhost:3000"
    backend_url: str = "http://127.0.0.1:8000"

    gemini_model: str = "gemini-3.8-live"
    gemini_fallback_model: str = "gemini-2.5-flash-native-audio-preview-12-2025"
    gemini_voice: str = "Aoede"

    # Vision ("eyes" via google-genai in FastAPI)
    gemini_vision_model: str = "gemini-3.8-flash"
    gemini_vision_fallback_model: str = "gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash"
    vision_max_fps: float = 1.0
    vision_analysis_min_interval_ms: int = 1500
    guide_alert_cooldown_ms: int = 4000
    vision_rpm_cap: int = 12
    vision_frame_ttl_s: float = 3.0
    vision_internal_secret: str = "baymax-local-internal"

    # Location & weather (RAM-only fixes, never logged)
    location_provider: str = "osm"
    nominatim_user_agent: str = "BAYMAX-Companion/0.2 (https://github.com/meowd1/BAYMAX)"
    google_maps_api_key: str = ""
    open_meteo_base_url: str = "https://api.open-meteo.com/v1/forecast"
    location_stale_seconds: float = 60.0
    location_min_accuracy_m: float = 50.0
    suggestion_cooldown_min: float = 30.0

    emergency_number: str = "112"
    ambulance_number: str = "108"
    mental_health_helpline_name: str = "Tele-MANAS"
    mental_health_helpline_number: str = "14416"

    rest_after_idle_seconds: int = 90
    water_goal_ml: int = 2000
    glass_ml: int = 250
    default_theme: str = "night"
    aurora_enabled: bool = True
    aurora_mode: str = "auto"
    aurora_max_dpr: float = 1.5
    dock_default: str = "auto"
    web_allowlist: str = (
        "youtube.com,youtu.be,google.com,maps.google.com,wikipedia.org,"
        "mail.google.com,calendar.google.com"
    )
    youtube_api_key: str = ""
    media_duck_level: int = 20
    alarm_max_ring_seconds: int = 120
    alarm_max_auto_snoozes: int = 3
    panel_default_ttl_seconds: int = 8

    @property
    def resolved_db_path(self) -> str:
        return _resolve_db_path(self.baymax_db_path)

    @property
    def has_livekit(self) -> bool:
        return bool(
            self.livekit_url
            and "YOUR-PROJECT" not in self.livekit_url
            and self.livekit_api_key
            and self.livekit_api_secret
        )

    @property
    def has_gemini_key(self) -> bool:
        return bool(self.google_api_key)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings loaded from the current environment."""
    return Settings(
        livekit_url=os.getenv("LIVEKIT_URL", "").strip(),
        livekit_api_key=os.getenv("LIVEKIT_API_KEY", "").strip(),
        livekit_api_secret=os.getenv("LIVEKIT_API_SECRET", "").strip(),
        google_api_key=os.getenv("GOOGLE_API_KEY", "").strip(),
        baymax_agent_name=os.getenv("BAYMAX_AGENT_NAME", "baymax").strip() or "baymax",
        baymax_db_path=_default_db_path(),
        baymax_tz=os.getenv("BAYMAX_TZ", "Asia/Kolkata").strip() or "Asia/Kolkata",
        frontend_origin=os.getenv("FRONTEND_ORIGIN", "http://localhost:3000").strip()
        or "http://localhost:3000",
        backend_url=os.getenv("BACKEND_URL", "http://127.0.0.1:8000").strip()
        or "http://127.0.0.1:8000",
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.8-live").strip() or "gemini-3.8-live",
        gemini_fallback_model=os.getenv(
            "GEMINI_FALLBACK_MODEL", "gemini-2.5-flash-native-audio-preview-12-2025"
        ).strip()
        or "gemini-2.5-flash-native-audio-preview-12-2025",
        gemini_voice=os.getenv("GEMINI_VOICE", "Aoede").strip() or "Aoede",
        gemini_vision_model=os.getenv("GEMINI_VISION_MODEL", "gemini-3.8-flash").strip()
        or "gemini-3.8-flash",
        gemini_vision_fallback_model=os.getenv(
            "GEMINI_VISION_FALLBACK_MODEL",
            "gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash",
        ).strip()
        or "gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash",
        vision_max_fps=float(os.getenv("VISION_MAX_FPS", "1")),
        vision_analysis_min_interval_ms=int(os.getenv("VISION_ANALYSIS_MIN_INTERVAL_MS", "1500")),
        guide_alert_cooldown_ms=int(os.getenv("GUIDE_ALERT_COOLDOWN_MS", "4000")),
        vision_rpm_cap=int(os.getenv("VISION_RPM_CAP", "12")),
        vision_frame_ttl_s=float(os.getenv("VISION_FRAME_TTL_S", "3.0")),
        vision_internal_secret=os.getenv(
            "VISION_INTERNAL_SECRET", "baymax-local-internal"
        ).strip()
        or "baymax-local-internal",
        location_provider=os.getenv("LOCATION_PROVIDER", "osm").strip().lower() or "osm",
        nominatim_user_agent=os.getenv(
            "NOMINATIM_USER_AGENT",
            "BAYMAX-Companion/0.2 (https://github.com/meowd1/BAYMAX)",
        ).strip()
        or "BAYMAX-Companion/0.2 (https://github.com/meowd1/BAYMAX)",
        google_maps_api_key=os.getenv("GOOGLE_MAPS_API_KEY", "").strip(),
        open_meteo_base_url=os.getenv(
            "OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast"
        ).strip()
        or "https://api.open-meteo.com/v1/forecast",
        location_stale_seconds=float(os.getenv("LOCATION_STALE_SECONDS", "60")),
        location_min_accuracy_m=float(os.getenv("LOCATION_MIN_ACCURACY_M", "50")),
        suggestion_cooldown_min=float(os.getenv("SUGGESTION_COOLDOWN_MIN", "30")),
        emergency_number=os.getenv("EMERGENCY_NUMBER", "112").strip() or "112",
        ambulance_number=os.getenv("AMBULANCE_NUMBER", "108").strip() or "108",
        mental_health_helpline_name=os.getenv(
            "MENTAL_HEALTH_HELPLINE_NAME", "Tele-MANAS"
        ).strip()
        or "Tele-MANAS",
        mental_health_helpline_number=os.getenv("MENTAL_HEALTH_HELPLINE_NUMBER", "14416").strip()
        or "14416",
        rest_after_idle_seconds=int(os.getenv("REST_AFTER_IDLE_SECONDS", "90")),
        water_goal_ml=int(os.getenv("WATER_GOAL_ML", "2000")),
        glass_ml=int(os.getenv("GLASS_ML", "250")),
        default_theme=(
            os.getenv("DEFAULT_THEME", "night").strip().lower()
            if os.getenv("DEFAULT_THEME", "night").strip().lower() in {"night", "light"}
            else "night"
        ),
        aurora_enabled=os.getenv("AURORA_ENABLED", "true").strip().lower() not in {"0", "false", "no"},
        aurora_mode=os.getenv("AURORA_MODE", "auto").strip().lower() or "auto",
        aurora_max_dpr=float(os.getenv("AURORA_MAX_DPR", "1.5")),
        dock_default=os.getenv("DOCK_DEFAULT", "auto").strip().lower() or "auto",
        web_allowlist=os.getenv(
            "WEB_ALLOWLIST",
            "youtube.com,youtu.be,google.com,maps.google.com,wikipedia.org,mail.google.com,calendar.google.com",
        ).strip(),
        youtube_api_key=os.getenv("YOUTUBE_API_KEY", "").strip(),
        media_duck_level=max(0, min(100, int(os.getenv("MEDIA_DUCK_LEVEL", "20")))),
        alarm_max_ring_seconds=int(os.getenv("ALARM_MAX_RING_SECONDS", "120")),
        alarm_max_auto_snoozes=int(os.getenv("ALARM_MAX_AUTO_SNOOZES", "3")),
        panel_default_ttl_seconds=int(os.getenv("PANEL_DEFAULT_TTL_SECONDS", "8")),
    )
