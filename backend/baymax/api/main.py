"""FastAPI entrypoint for BAYMAX."""

from __future__ import annotations

import os
import tempfile
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from baymax.api.rate_limit import SlidingWindowRateLimiter
from baymax.api.routes_location import router as location_router
from baymax.api.routes_state import router as state_router
from baymax.api.routes_vision import router as vision_router
from baymax.api.tokens import PairingStore
from baymax.config import get_settings
from baymax.core.db import check_db, migrate
from baymax.location.service import LocationService
from baymax.vision.guardian import GuardianManager, VisionHub
from baymax.vision.service import VisionService


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    migrate(
        settings.resolved_db_path,
        water_goal_ml=settings.water_goal_ml,
        glass_ml=settings.glass_ml,
        timezone=settings.baymax_tz,
    )
    vision = VisionService(settings)
    hub = VisionHub(vision, settings)
    guardian = GuardianManager(vision, hub, settings)

    app.state.pairings = PairingStore()
    app.state.rate_limiter = SlidingWindowRateLimiter()
    app.state.vision = vision
    app.state.vision_hub = hub
    app.state.guardian = guardian
    app.state.location = LocationService(settings)
    try:
        yield
    finally:
        await guardian.stop_all()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="BAYMAX API", version="0.2.0", lifespan=lifespan)

    allowed_origins = [
        origin.strip() for origin in settings.frontend_origin.split(",") if origin.strip()
    ]
    for env_key in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
        host = os.getenv(env_key, "").strip()
        if host:
            allowed_origins.append(f"https://{host}")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_origin_regex=r"https://.*\.(vercel\.app|trycloudflare\.com)",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    api_router = APIRouter(prefix="/api")

    @api_router.get("/health")
    def health(request: Request) -> dict[str, object]:
        cfg = get_settings()
        db_ok = check_db(cfg.resolved_db_path)
        livekit_ok = cfg.has_livekit
        gemini_ok = cfg.has_gemini_key

        hb_raw = os.getenv("BAYMAX_WORKER_HEARTBEAT", "").strip()
        hb_path = Path(hb_raw) if hb_raw else Path(tempfile.gettempdir()) / "baymax-worker.hb"
        worker_running = False
        if hb_path.is_file():
            try:
                age = time.time() - float(hb_path.read_text(encoding="utf-8").strip())
                worker_running = age <= 20.0
            except (OSError, ValueError):
                worker_running = False
        if not worker_running and hasattr(request.app.state, "vision_hub"):
            hub: VisionHub = request.app.state.vision_hub
            worker_running = any(bool(socks) for socks in getattr(hub, "_agents", {}).values())

        return {
            "ok": db_ok and livekit_ok and gemini_ok,
            "livekit": livekit_ok,
            "gemini_key": gemini_ok,
            "google_maps_key": bool(cfg.google_maps_api_key),
            "internal_secret_set": cfg.vision_internal_secret != "baymax-local-internal",
            "db": db_ok,
            "worker": "running" if worker_running else "stopped",
        }

    app.include_router(api_router)
    app.include_router(state_router)
    app.include_router(vision_router)
    app.include_router(location_router)
    return app


app = create_app()
