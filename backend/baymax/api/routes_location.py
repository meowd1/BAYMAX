"""Internal REST routes for RAM-only location fixes, heading, places, and weather offers."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from baymax.api.routes_vision import _require_internal_auth
from baymax.config import get_settings
from baymax.core import memory as core_memory
from baymax.core import reminders as core_reminders
from baymax.core import water as core_water
from baymax.location.service import LocationFix, LocationService

router = APIRouter(prefix="/api/location")


class LocationFixRequest(BaseModel):
    room: str
    lat: float
    lon: float
    accuracy_m: float
    speed: float | None = None
    heading: float | None = None
    ts: float


class HeadingRequest(BaseModel):
    room: str
    heading_deg: float | None = None
    source: str = "none"


class RoomOnlyRequest(BaseModel):
    room: str


class NearbyRequest(BaseModel):
    room: str
    category: str
    radius_m: int = 500


class SuggestRequest(BaseModel):
    room: str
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
