"""Internal REST routes for RAM-only location fixes, heading, places, and weather offers."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from baymax.api.routes_vision import _require_internal_auth
from baymax.config import get_settings
from baymax.core import memory as core_memory
from baymax.core import reminders as core_reminders
from baymax.core import water as core_water
from baymax.location.service import LocationFix, LocationService

router = APIRouter(prefix="/api/location")


class LocationFixRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)
    lat: float = Field(ge=-90.0, le=90.0)
    lon: float = Field(ge=-180.0, le=180.0)
    accuracy_m: float = Field(ge=0.0, le=50_000.0)
    speed: float | None = Field(default=None, ge=0.0, le=200.0)
    heading: float | None = Field(default=None, ge=-360.0, le=360.0)
    ts: float = Field(gt=0.0)


class HeadingRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)
    heading_deg: float | None = Field(default=None, ge=-360.0, le=360.0)
    source: str = Field(default="none", max_length=24)


class RoomOnlyRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)


class NearbyRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)
    category: str = Field(min_length=1, max_length=32)
    radius_m: int = Field(default=500, ge=50, le=1500)


class SuggestRequest(BaseModel):
    room: str = Field(min_length=1, max_length=64)
    proactive: bool = False


@router.post("/fix")
async def ingest_location_fix(body: LocationFixRequest, request: Request) -> dict[str, bool]:
    _require_internal_auth(request)
    loc: LocationService = request.app.state.location
    ok = loc.ingest_fix(
        body.room,
        LocationFix(
            lat=body.lat,
            lon=body.lon,
            accuracy_m=body.accuracy_m,
            speed=body.speed,
            heading=body.heading,
            ts=body.ts,
        ),
    )
    return {"ok": ok}


@router.post("/heading")
async def update_heading(body: HeadingRequest, request: Request) -> dict[str, bool]:
    _require_internal_auth(request)
    loc: LocationService = request.app.state.location
    loc.update_heading(body.room, body.heading_deg, body.source)
    return {"ok": True}


@router.post("/where")
async def where_am_i(body: RoomOnlyRequest, request: Request) -> dict[str, object]:
    _require_internal_auth(request)
    loc: LocationService = request.app.state.location
    return await loc.where_am_i(body.room)


@router.post("/nearby")
async def nearby(body: NearbyRequest, request: Request) -> dict[str, object]:
    _require_internal_auth(request)
    loc: LocationService = request.app.state.location
    return await loc.nearby(body.room, body.category, body.radius_m)


@router.post("/suggest")
async def suggest_for_here(body: SuggestRequest, request: Request) -> dict[str, object]:
    _require_internal_auth(request)
    cfg = get_settings()
    loc: LocationService = request.app.state.location
    vision = request.app.state.vision
    vst = vision.get_room(body.room)

    # Suppress suggestions when guiding or when a caution/stop alert was recently active (<15s)
    recent_alert = False
    if vst.alerts:
        last_alert = vst.alerts[-1]
        if last_alert.get("urgency") in {"caution", "stop"}:
            import time

            recent_alert = (time.time() - float(last_alert.get("captured_at") or 0.0)) < 15.0

    db_path = cfg.resolved_db_path
    water_st = core_water.get_water_status(db_path, tz_name=cfg.baymax_tz)
    pending_rems = core_reminders.list_reminders(
        db_path, statuses=("pending",), tz_name=cfg.baymax_tz
    )
    memories = [m["text"] for m in core_memory.list_memories(db_path)]

    try:
        return await loc.suggest_for_here(
            body.room,
            guiding_active=vst.guide_active,
            alert_active=recent_alert,
            water_total_ml=int(water_st["total_ml"]),
            water_goal_ml=int(water_st["goal_ml"]),
            pending_reminders_count=len(pending_rems),
            memories=memories,
            proactive=body.proactive,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/clear")
async def clear_location(body: RoomOnlyRequest, request: Request) -> dict[str, bool]:
    _require_internal_auth(request)
    loc: LocationService = request.app.state.location
    loc.clear_room(body.room)
    return {"cleared": True}
