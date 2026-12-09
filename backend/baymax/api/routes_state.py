"""REST routes for sessions, tokens, state hydration, and P2 data endpoints."""

from __future__ import annotations

import logging
import re
from typing import Annotated

from fastapi import APIRouter, Body, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from baymax.api.rate_limit import SlidingWindowRateLimiter, client_key_from_headers
from baymax.api.tokens import (
    PairingStore,
    ensure_agent_dispatched,
    generate_room_name,
    mint_livekit_token,
    mint_vision_token,
)
from baymax.config import get_settings
from baymax.core.alarms import list_alarms
from baymax.core.events_log import list_events
from baymax.core.memory import forget_memory, list_memories
from baymax.core.mood import list_moods_today
from baymax.core.profile import get_profile_flags
from baymax.core.reminders import list_reminders
from baymax.core.schedule import list_schedule
from baymax.core.summary import get_daily_summary
from baymax.core.tasks import list_tasks
from baymax.core.water import get_water_status

logger = logging.getLogger("baymax.routes_state")
router = APIRouter(prefix="/api")


_ROOM_CODE_RE = re.compile(r"^bx-[A-Za-z0-9_-]{3,32}$")


class SessionRequest(BaseModel):
    room: str | None = Field(default=None, max_length=64)


class TokenRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    room: str | None = Field(default=None, max_length=64)
    pair_code: str | None = Field(default=None, alias="pairCode", max_length=16)
    role: str = Field(default="phone", max_length=16)


def _is_loopback_request(request: Request) -> bool:
    if request.headers.get("x-forwarded-for"):
        return False
    host = request.client.host if request.client else ""
    return host in {"127.0.0.1", "::1", "localhost", "testclient"}


def _resolve_session_room(body: SessionRequest | None, request: Request) -> str:
    requested = (body.room or "").strip() if body else ""
    if not requested:
        return generate_room_name()
    if not _is_loopback_request(request):
        raise HTTPException(
            status_code=403,
            detail="Attaching to an existing room is only allowed on localhost.",
        )
    if not _ROOM_CODE_RE.fullmatch(requested):
        raise HTTPException(status_code=400, detail="Invalid room format.")
    return requested


def _enforce_rate_limit(request: Request, bucket: str, limit: int) -> None:
    limiter: SlidingWindowRateLimiter | None = getattr(request.app.state, "rate_limiter", None)
    if limiter is None:
        return
    ip = client_key_from_headers(
        request.client.host if request.client else None,
        request.headers.get("x-forwarded-for"),
    )
    if not limiter.allow(bucket, ip, limit=limit, window_s=60.0):
        raise HTTPException(status_code=429, detail="Too many requests. Please wait a moment.")


@router.post("/session")
async def create_session(
    request: Request,
    body: Annotated[SessionRequest | None, Body()] = None,
) -> dict[str, str]:
    """Called by /judge to create (or on localhost, attach to) a room and subscribe-only tokens."""
    _enforce_rate_limit(request, "session", limit=20)
    cfg = get_settings()
    if not cfg.has_livekit:
        raise HTTPException(status_code=503, detail="LiveKit credentials not configured.")

    pairings: PairingStore = request.app.state.pairings
    room = _resolve_session_room(body, request)
    pair_code = pairings.create(room)
    judge_token, _ = mint_livekit_token(cfg, room=room, role="judge", include_dispatch=False)
    vision_token = mint_vision_token(cfg, room=room, role="judge")
    origin = str(request.headers.get("origin") or "").rstrip("/")
    if not origin:
        forwarded_host = request.headers.get("x-forwarded-host") or request.headers.get("host")
        forwarded_proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "https"
        origin = (
            f"{forwarded_proto}://{forwarded_host}".rstrip("/")
            if forwarded_host
            else cfg.frontend_origin.rstrip("/")
        )
    phone_url = f"{origin}/?room={room}&pair={pair_code}"
    return {
        "room": room,
        "pairCode": pair_code,
        "phoneUrl": phone_url,
        "judgeToken": judge_token,
        "livekitUrl": cfg.livekit_url,
        "visionToken": vision_token,
    }


@router.post("/token")
async def create_token(body: TokenRequest, request: Request) -> dict[str, str]:
    """Mint an audio+data-only LiveKit token and WS visionToken for phone."""
    _enforce_rate_limit(request, "token", limit=30)
    cfg = get_settings()
    if not cfg.has_livekit:
        raise HTTPException(status_code=503, detail="LiveKit credentials not configured.")
    if body.role != "phone":
        raise HTTPException(status_code=403, detail="Only phone role tokens are issued here.")

    pairings: PairingStore = request.app.state.pairings
    room = (body.room or "").strip()
    paired_room = False

    if room and pairings.exists(room):
        if not body.pair_code or not pairings.consume(room, body.pair_code):
            raise HTTPException(status_code=401, detail="Invalid or expired pairing code.")
        paired_room = True
    elif not room:
        room = generate_room_name()

    jwt, _ = mint_livekit_token(cfg, room=room, role="phone", include_dispatch=True)
    vision_token = mint_vision_token(cfg, room=room, role="phone")

    # If /judge created & joined the room earlier, RoomConfiguration on phone JWT is ignored by LiveKit,
    # so explicitly dispatch the agent when joining a paired room.
    if paired_room:
        try:
            await ensure_agent_dispatched(cfg, room)
        except Exception as exc:  # noqa: BLE001
            # Non-fatal if room didn't exist yet (RoomConfiguration in JWT still covers it).
            logger.debug("ensure_agent_dispatched skipped for %s: %s", room, exc)

    return {
        "room": room,
        "token": jwt,
        "livekitUrl": cfg.livekit_url,
        "visionToken": vision_token,
    }


@router.get("/state/today")
async def get_today_state(
    request: Request,
    room: str | None = Query(default=None),
) -> dict[str, object]:
    """Hydrate /judge with today's persisted state plus current in-memory guide/alerts state."""
    cfg = get_settings()
    db_path = cfg.resolved_db_path
    water = get_water_status(db_path, tz_name=cfg.baymax_tz)
    reminders = list_reminders(
        db_path,
        statuses=("pending", "fired", "done"),
        tz_name=cfg.baymax_tz,
    )
    memories = list_memories(db_path)
    moods = list_moods_today(db_path, tz_name=cfg.baymax_tz)
    alarms = list_alarms(db_path, tz_name=cfg.baymax_tz)
    schedule = list_schedule(db_path, range_kind="today", tz_name=cfg.baymax_tz)
    schedule_month = list_schedule(db_path, range_kind="month", tz_name=cfg.baymax_tz)
    tasks_open = list_tasks(db_path, filter_kind="open", tz_name=cfg.baymax_tz)
    tasks_done = list_tasks(db_path, filter_kind="done", tz_name=cfg.baymax_tz)
    summary = get_daily_summary(db_path, tz_name=cfg.baymax_tz)

    guide_state = {"active": False, "degraded": False, "reason": None}
    alerts: list[dict[str, object]] = []
    analysis: dict[str, object] | None = None
    if room:
        vision = request.app.state.vision
        st = vision.get_room(room)
        guide_state = {
            "active": st.guide_active,
            "degraded": st.guide_degraded,
            "reason": st.guide_reason,
        }
        alerts = list(st.alerts)[-10:]
        analysis = st.last_analysis

    return {
        "water": water,
        "reminders": reminders,
        "alarms": alarms,
        "schedule": schedule,
        "schedule_month": schedule_month,
        "tasks": [*tasks_open, *tasks_done[:10]],
        "memories": memories,
        "moods": moods,
        "summary_hint": summary,
        "guide_state": guide_state,
        "alerts": alerts,
        "analysis": analysis,
        "location_enabled": get_profile_flags(db_path)["location_enabled"],
    }


@router.delete("/memories/{memory_id}")
async def delete_memory(memory_id: int) -> dict[str, bool]:
    cfg = get_settings()
    res = forget_memory(cfg.resolved_db_path, memory_id=memory_id)
    return {"deleted": res["deleted_count"] > 0}


@router.get("/export")
async def export_data() -> dict[str, object]:
    cfg = get_settings()
    db_path = cfg.resolved_db_path
    return {
        "water": get_water_status(db_path, tz_name=cfg.baymax_tz),
        "reminders": list_reminders(
            db_path, statuses=("pending", "fired", "done", "cancelled"), tz_name=cfg.baymax_tz
        ),
        "alarms": list_alarms(db_path, include_inactive=True, tz_name=cfg.baymax_tz),
        "schedule": list_schedule(db_path, range_kind="week", tz_name=cfg.baymax_tz),
        "tasks": list_tasks(db_path, filter_kind="open", tz_name=cfg.baymax_tz),
        "memories": list_memories(db_path),
        "moods": list_moods_today(db_path, tz_name=cfg.baymax_tz),
        "events": list_events(db_path, limit=100),
    }
