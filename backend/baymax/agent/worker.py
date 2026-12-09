"""LiveKit AgentServer entrypoint for BAYMAX (audio-only LiveKit + /ws/agent alerts)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Any

import aiohttp
from livekit import rtc
from livekit.agents import (
    AgentServer,
    AgentSession,
    AgentStateChangedEvent,
    ConversationItemAddedEvent,
    JobContext,
    UserInputTranscribedEvent,
    cli,
    room_io,
)
from livekit.agents.cli import AgentsConsole
from livekit.agents.types import NOT_GIVEN
from livekit.plugins import google

from baymax.agent.baymax_agent import BaymaxAgent
from baymax.agent.events import EventPublisher
from baymax.agent.prompts import build_instructions
from baymax.agent.reminders_loop import run_reminders_loop
from baymax.config import Settings, get_settings
from baymax.core import memory as core_memory
from baymax.core import profile as core_profile
from baymax.core import reminders as core_reminders
from baymax.core import water as core_water
from baymax.core.db import migrate
from baymax.vision.safety_filter import sanitize_vision_text

logger = logging.getLogger("baymax.worker")
settings = get_settings()

server = AgentServer(
    ws_url=settings.livekit_url or None,
    api_key=settings.livekit_api_key or None,
    api_secret=settings.livekit_api_secret or None,
)


async def _wait_for_phone_participant(room: rtc.Room, timeout_s: float = 20.0) -> str | None:
    """Wait for a participant whose identity starts with 'phone-' (ignoring observers like judge)."""
    for p in room.remote_participants.values():
        if p.identity.startswith("phone-"):
            return p.identity

    joined: asyncio.Future[str] = asyncio.get_running_loop().create_future()

    def _on_connected(participant: rtc.RemoteParticipant) -> None:
        if participant.identity.startswith("phone-") and not joined.done():
            joined.set_result(participant.identity)

    room.on("participant_connected", _on_connected)
    try:
        for p in room.remote_participants.values():
            if p.identity.startswith("phone-"):
                return p.identity
        return await asyncio.wait_for(joined, timeout=timeout_s)
    except TimeoutError:
        return None
    finally:
        room.off("participant_connected", _on_connected)


async def handle_guardian_alert(
    payload: dict[str, Any],
    *,
    session: AgentSession,
    events: EventPublisher,
    now: float | None = None,
    agent: BaymaxAgent | None = None,
) -> bool:
    """Process one alert/quota message from /ws/agent. Returns True if acted on."""
    msg_type = payload.get("type", "guide.alert")
    if msg_type == "vision.quota":
        msg = str(payload.get("message") or "I need a short rest.")
        await events.emit(
            "error",
            {"code": "vision_quota", "message": msg, "recoverable": True},
        )
        await session.generate_reply(
            instructions=f"Tell the user calmly in one short sentence: {msg}"
        )
        return True

    captured_at = float(payload.get("captured_at") or 0.0)
    current = now if now is not None else time.time()
    if captured_at <= 0 or (current - captured_at) > 3.0:
        logger.debug("Discarded stale guardian alert age=%.2fs", current - captured_at)
        return False

    urgency = str(payload.get("urgency", "info"))
    raw_text = str(payload.get("text", "")).strip()
    safe_text, _ = sanitize_vision_text(raw_text)

    if agent is not None and urgency in {"caution", "stop"}:
        agent.mark_guide_alert()

    await events.emit(
        "guide.alert",
        {
            "urgency": urgency,
            "text": safe_text,
            "clock": payload.get("clock"),
            "steps": payload.get("steps"),
            "captured_at": captured_at,
        },
        persist=False,
    )

    if urgency == "stop":
        session.interrupt()

    await session.generate_reply(
        instructions=(
            f"Speak this obstacle alert clearly and briefly in the user's current language "
            f"(no extra chatter, no safety promises): {safe_text}"
        )
    )
    return True


async def _run_agent_ws_listener(
    *,
    cfg: Settings,
    room_name: str,
    session: AgentSession,
    events: EventPublisher,
    agent: BaymaxAgent | None = None,
) -> None:
    """Connect to FastAPI /ws/agent?room=&secret= with automatic reconnect."""
    base = cfg.backend_url.rstrip("/").replace("http://", "ws://").replace("https://", "wss://")
    ws_url = f"{base}/ws/agent?room={room_name}&secret={cfg.vision_internal_secret}"
    while True:
        try:
            async with (
                aiohttp.ClientSession() as http,
                http.ws_connect(ws_url, heartbeat=20.0) as ws,
            ):
                async for msg in ws:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        payload = json.loads(msg.data)
                        await handle_guardian_alert(
                            payload, session=session, events=events, agent=agent
                        )
                    elif msg.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                        break
        except (aiohttp.ClientError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            logger.warning("WS /ws/agent reconnecting (%s)", exc)
            await asyncio.sleep(1.5)


async def _handle_gesture_msg(
    data: dict[str, Any],
    *,
    agent: BaymaxAgent,
    session: AgentSession,
    events: EventPublisher,
    **_extra: Any,
) -> None:
    gesture = data.get("gesture")
    if gesture == "palm_stop":
        session.interrupt()
        await events.emit("gesture.ack", {"gesture": "palm_stop", "effect": "interrupt"})
        return
    if gesture != "thumbs_up":
        return
    if agent.pending_location_consent:
        await agent.enable_location(confirmed_via="gesture")
        await events.emit("gesture.ack", {"gesture": "thumbs_up", "effect": "enable_location"})
    elif agent.pending_memory_id is not None:
        await agent.save_memory(pending_id=agent.pending_memory_id, confirmed_via="gesture")
        await events.emit("gesture.ack", {"gesture": "thumbs_up", "effect": "save_memory"})


async def _handle_visibility_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, session: AgentSession, **_extra: Any
) -> None:
    if data.get("hidden") and agent.guiding:
        await agent.stop_guiding()
        await session.generate_reply(
            instructions=(
                "Say clearly in one short sentence: "
                "I can't see while the screen is off. Please bring me back to the front."
            )
        )


async def _handle_heading_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, room_name: str, **_extra: Any
) -> None:
    await agent._post_internal(
        "/api/location/heading",
        {
            "room": room_name,
            "heading_deg": data.get("heading_deg"),
            "source": str(data.get("source", "none")),
        },
    )


async def _handle_location_fix_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, cfg: Settings, room_name: str, **_extra: Any
) -> None:
    # Strictly RAM-only forwarding when consent is enabled; never log coordinates
    if core_profile.get_profile_flags(cfg.resolved_db_path)["location_enabled"]:
        await agent._post_internal(
            "/api/location/fix",
            {
                "room": room_name,
                "lat": float(data["lat"]),
                "lon": float(data["lon"]),
                "accuracy_m": float(data.get("accuracy_m", 100.0)),
                "speed": data.get("speed"),
                "heading": data.get("heading"),
                "ts": float(data.get("ts", time.time())),
            },
        )


async def _handle_location_consent_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, **_extra: Any
) -> None:
    if not bool(data.get("enabled")):
        await agent.location_off()


async def _handle_alarm_action_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, **_extra: Any
) -> None:
    action = str(data.get("action", "")).lower()
    aid = data.get("id")
    alarm_id = int(aid) if aid is not None else None
    if action == "snooze":
        await agent.snooze_alarm(id=alarm_id, minutes=int(data.get("minutes", 5)))
    elif action == "dismiss":
        await agent.dismiss_alarm(id=alarm_id)


async def _handle_task_action_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, **_extra: Any
) -> None:
    action = str(data.get("action", "")).lower()
    tid = data.get("id")
    if tid is None:
        return
    if action == "complete":
        await agent.complete_task(id_or_title=str(tid))
    elif action == "delete":
        await agent.delete_task(id=int(tid))


async def _handle_media_action_msg(
    data: dict[str, Any], *, agent: BaymaxAgent, **_extra: Any
) -> None:
    action = str(data.get("action", "")).lower()
    if action in {"pause", "resume", "next", "volume_up", "volume_down", "close"}:
        await agent.media_control(action=action)  # type: ignore[arg-type]


async def _handle_web_opened_msg(
    data: dict[str, Any], *, events: EventPublisher, **_extra: Any
) -> None:
    site_name = str(data.get("site") or "external").strip()
    # Audit ONLY site name (never full URL with query text)
    await events.emit("web.opened", {"site": site_name})


async def _handle_client_rest_msg(
    _data: dict[str, Any], *, events: EventPublisher, session: AgentSession, **_extra: Any
) -> None:
    await events.emit("session.ended", {"reason": "client_rest"})
    session.shutdown()


_CLIENT_MESSAGE_HANDLERS: dict[str, Callable[..., Awaitable[None]]] = {
    "gesture.detected": _handle_gesture_msg,
    "device.visibility": _handle_visibility_msg,
    "device.heading": _handle_heading_msg,
    "location.fix": _handle_location_fix_msg,
    "location.consent": _handle_location_consent_msg,
    "alarm.action": _handle_alarm_action_msg,
    "task.action": _handle_task_action_msg,
    "media.action": _handle_media_action_msg,
    "web.opened": _handle_web_opened_msg,
    "client.rest": _handle_client_rest_msg,
}


async def _handle_client_message(
    msg: dict[str, Any],
    *,
    agent: BaymaxAgent,
    session: AgentSession,
    events: EventPublisher,
    cfg: Settings,
    room_name: str,
) -> None:
    """Dispatch a phone -> agent DataChannel message via handler lookup."""
    handler = _CLIENT_MESSAGE_HANDLERS.get(str(msg.get("type") or ""))
    if handler is None:
        return
    await handler(
        msg.get("data") or {},
        agent=agent,
        session=session,
        events=events,
        cfg=cfg,
        room_name=room_name,
    )


def _register_session_hooks(session: AgentSession[Any], events: EventPublisher) -> None:
    @session.on("agent_state_changed")
    def _on_state_changed(ev: AgentStateChangedEvent) -> None:
        asyncio.create_task(
            events.emit("state.changed", {"state": str(ev.new_state)}, persist=False)
        )

    @session.on("user_input_transcribed")
    def _on_user_transcribed(ev: UserInputTranscribedEvent) -> None:
        if ev.transcript.strip():
            asyncio.create_task(
                events.emit(
                    "transcript.user",
                    {"text": ev.transcript, "final": ev.is_final, "lang": ev.language},
                    persist=False,
                )
            )

    @session.on("conversation_item_added")
    def _on_item_added(ev: ConversationItemAddedEvent) -> None:
        item = ev.item
        if getattr(item, "role", None) == "assistant":
            text = getattr(item, "text_content", None) or ""
            if text.strip():
                asyncio.create_task(
                    events.emit("transcript.agent", {"text": text, "final": True}, persist=False)
                )


def _reassemble_vision_chunk(
    raw_bytes: bytes,
    vision_chunks: dict[str, tuple[float, int, str, str, dict[int, str]]],
    *,
    agent: BaymaxAgent,
    room_name: str,
) -> None:
    try:
        chunk_msg = json.loads(raw_bytes.decode("utf-8"))
        frame_id = str(chunk_msg["id"])
        idx = int(chunk_msg["idx"])
        total = int(chunk_msg["total"])
        part = str(chunk_msg["data"])
        mode = str(chunk_msg.get("mode", "wearable"))
        facing = str(chunk_msg.get("facing", "rear"))
    except (UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError, ValueError):
        return
    if total <= 0 or total > 100 or idx < 0 or idx >= total:
        return
    now_ts = time.time()
    for stale_id in [k for k, v in vision_chunks.items() if now_ts - v[0] > 5.0]:
        vision_chunks.pop(stale_id, None)
    entry = vision_chunks.setdefault(frame_id, (now_ts, total, mode, facing, {}))
    entry[4][idx] = part
    if len(entry[4]) == total:
        vision_chunks.pop(frame_id, None)
        full_b64 = "".join(entry[4][i] for i in range(total))
        asyncio.create_task(
            agent._post_internal(
                "/api/vision/frame",
                {"room": room_name, "image_b64": full_b64, "mode": mode, "facing": facing},
            )
        )


def _build_room_options(target_identity: str | None) -> room_io.RoomOptions:
    if target_identity:
        return room_io.RoomOptions(
            video_input=False,
            audio_input=True,
            text_input=True,
            participant_identity=target_identity,
        )
    return room_io.RoomOptions(video_input=False, audio_input=True, text_input=True)


async def _sync_initial_location(
    agent: BaymaxAgent, loc_enabled: bool, target_identity: str | None
) -> None:
    if not (loc_enabled and target_identity):
        return
    try:
        await agent._rpc_phone("location.set", {"enabled": True})
    except (aiohttp.ClientError, TimeoutError, ValueError, RuntimeError) as exc:
        logger.debug("Initial location.set sync skipped: %s", exc)


@server.rtc_session(agent_name=settings.baymax_agent_name)
async def entrypoint(ctx: JobContext) -> None:
    """Connect to room (audio+data only), wire Gemini Live, tools, and /ws/agent listener."""
    cfg = get_settings()
    db_path = cfg.resolved_db_path
    migrate(
        db_path,
        water_goal_ml=cfg.water_goal_ml,
        glass_ml=cfg.glass_ml,
        timezone=cfg.baymax_tz,
    )

    await ctx.connect()
    room_name = ctx.room.name or "console"
    is_console = AgentsConsole.get_instance().enabled
    target_identity = None if is_console else await _wait_for_phone_participant(ctx.room)
    if target_identity:
        logger.info("Bound audio session to participant=%s room=%s", target_identity, room_name)

    water_status = core_water.get_water_status(db_path, tz_name=cfg.baymax_tz)
    pending_rems = core_reminders.list_reminders(
        db_path, statuses=("pending",), tz_name=cfg.baymax_tz
    )
    instructions = build_instructions(
        cfg,
        water_total_ml=int(water_status["total_ml"]),
        pending_reminders_count=len(pending_rems),
        memories=[m["text"] for m in core_memory.list_memories(db_path)],
        location_enabled=core_profile.get_profile_flags(db_path)["location_enabled"],
    )

    events = EventPublisher(
        room=None if is_console else ctx.room, session_id=room_name, db_path=db_path
    )
    model = google.realtime.RealtimeModel(
        model=cfg.gemini_model,
        voice=cfg.gemini_voice,
        api_key=cfg.google_api_key or NOT_GIVEN,
        instructions=instructions,
    )
    session: AgentSession[Any] = AgentSession(llm=model)
    agent = BaymaxAgent(
        instructions=instructions,
        settings=cfg,
        events=events,
        room=None if is_console else ctx.room,
        room_name=room_name,
        target_identity=target_identity,
    )
    _register_session_hooks(session, events)

    vision_chunks: dict[str, tuple[float, int, str, str, dict[int, str]]] = {}

    def _on_data_received(packet: rtc.DataPacket) -> None:
        if (
            target_identity
            and packet.participant
            and packet.participant.identity != target_identity
        ):
            return
        if packet.topic == "baymax.vision":
            _reassemble_vision_chunk(packet.data, vision_chunks, agent=agent, room_name=room_name)
            return
        if packet.topic != "baymax.client":
            return
        try:
            msg = json.loads(packet.data.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return
        asyncio.create_task(
            _handle_client_message(
                msg, agent=agent, session=session, events=events, cfg=cfg, room_name=room_name
            )
        )

    if not is_console:
        ctx.room.on("data_received", _on_data_received)

    await session.start(
        room=ctx.room, agent=agent, room_options=_build_room_options(target_identity)
    )
    await events.emit(
        "session.started",
        {"agent_model": cfg.gemini_model, "voice": cfg.gemini_voice, "language_hint": "auto"},
    )
    loc_enabled = core_profile.get_profile_flags(db_path)["location_enabled"]
    await _sync_initial_location(agent, loc_enabled, target_identity)

    reminders_task = asyncio.create_task(
        run_reminders_loop(
            db_path=db_path,
            session=session,
            events=events,
            tz_name=cfg.baymax_tz,
            alarm_max_ring_seconds=cfg.alarm_max_ring_seconds,
            alarm_max_auto_snoozes=cfg.alarm_max_auto_snoozes,
            is_guiding=lambda: agent.guiding,
            is_guide_alert_active=lambda: (time.time() - agent.last_guide_alert_ts) < 8.0,
        )
    )
    ws_task = asyncio.create_task(
        _run_agent_ws_listener(
            cfg=cfg, room_name=room_name, session=session, events=events, agent=agent
        )
    )

    try:
        await session.generate_reply(
            instructions=(
                "Greet the user warmly in one short sentence as BAYMAX, "
                "and add in one calm sentence that you are a wellness companion, not a doctor."
            )
        )
        closed = asyncio.Event()
        session.on("close", lambda _ev: closed.set())
        await closed.wait()
    finally:
        reminders_task.cancel()
        ws_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await reminders_task
        with contextlib.suppress(asyncio.CancelledError):
            await ws_task
        if not is_console:
            ctx.room.off("data_received", _on_data_received)
        await events.emit("session.ended", {"reason": "closed"})


if __name__ == "__main__":
    cli.run_app(server)
