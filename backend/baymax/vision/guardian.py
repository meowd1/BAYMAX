"""Per-room GuardianLoop and WebSocket hub for /ws/agent and /ws/judge.

Why this exists: Decouples high-frequency hazard monitoring from LiveKit's audio loop so
urgent "stop" obstacles can interrupt the agent preemptively while deduping chatter and
enforcing stop-and-wait behavior whenever the camera frame is degraded or stale.
"""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import logging
import time
from typing import Any

from fastapi import WebSocket

from baymax.config import Settings, get_settings
from baymax.core.events_log import append_event
from baymax.vision.safety_filter import (
    DEGRADED_STOP_LINE,
    GUIDE_START_LINE,
    sanitize_vision_text,
)
from baymax.vision.schemas import HazardsResult
from baymax.vision.service import (
    VisionNoFrameError,
    VisionQuotaError,
    VisionService,
    resize_thumbnail_b64,
)

logger = logging.getLogger("baymax.guardian")


class VisionHub:
    """Tracks connected /ws/agent and /ws/judge WebSockets per room and pushes updates."""

    def __init__(self, vision: VisionService, settings: Settings | None = None) -> None:
        self._vision = vision
        self._settings = settings or get_settings()
        self._agent_sockets: dict[str, set[WebSocket]] = {}
        self._judge_sockets: dict[str, set[WebSocket]] = {}
        self._last_thumb_ts: dict[str, float] = {}

    def register_agent(self, room: str, ws: WebSocket) -> None:
        self._agent_sockets.setdefault(room, set()).add(ws)

    def unregister_agent(self, room: str, ws: WebSocket) -> None:
        conns = self._agent_sockets.get(room)
        if conns:
            conns.discard(ws)

    def register_judge(self, room: str, ws: WebSocket) -> None:
        self._judge_sockets.setdefault(room, set()).add(ws)

    def unregister_judge(self, room: str, ws: WebSocket) -> None:
        conns = self._judge_sockets.get(room)
        if conns:
            conns.discard(ws)

    async def broadcast_agent(self, room: str, payload: dict[str, Any]) -> None:
        conns = list(self._agent_sockets.get(room, set()))
        for ws in conns:
            try:
                await ws.send_json(payload)
            except Exception:  # noqa: BLE001
                self.unregister_agent(room, ws)

    async def broadcast_judge(self, room: str, *, force_thumb: bool = False) -> None:
        conns = list(self._judge_sockets.get(room, set()))
        if not conns:
            return
        snapshot = self.build_judge_snapshot(room, force_thumb=force_thumb)
        for ws in conns:
            try:
                await ws.send_json(snapshot)
            except Exception:  # noqa: BLE001
                self.unregister_judge(room, ws)

    def build_judge_snapshot(self, room: str, *, force_thumb: bool = False) -> dict[str, Any]:
        st = self._vision.get_room(room)
        frame = self._vision.get_fresh_frame(room)
        now = time.time()
        thumb_b64: str | None = None
        captured_at: float | None = None
        if frame is not None:
            captured_at = frame.captured_at
            last_t = self._last_thumb_ts.get(room, 0.0)
            if force_thumb or (now - last_t) >= 0.95:
                try:
                    thumb_b64 = resize_thumbnail_b64(frame.jpeg_bytes, max_side=320)
                    self._last_thumb_ts[room] = now
                except Exception:  # noqa: BLE001
                    thumb_b64 = None

        return {
            "type": "judge.snapshot",
            "room": room,
            "thumbnail_b64": thumb_b64,
            "captured_at": captured_at,
            "analysis": st.last_analysis,
            "guide_state": {
                "active": st.guide_active,
                "degraded": st.guide_degraded,
                "reason": st.guide_reason,
            },
            "alerts": list(st.alerts)[-10:],
        }


class GuardianManager:
    """Runs one background GuardianLoop per room while guide mode is active."""

    def __init__(
        self,
        vision: VisionService,
        hub: VisionHub,
        settings: Settings | None = None,
    ) -> None:
        self._vision = vision
        self._hub = hub
        self._settings = settings or get_settings()
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._last_alert_key: dict[str, str] = {}
        self._last_alert_ts: dict[str, float] = {}
        self._last_degraded_ts: dict[str, float] = {}
        self._last_seen_hash: dict[str, str] = {}
        self._seq: int = 0

    def _next_seq(self) -> int:
        self._seq += 1
        return self._seq

    def is_guiding(self, room: str) -> bool:
        t = self._tasks.get(room)
        return t is not None and not t.done()

    async def start(self, room: str) -> bool:
        """Start GuardianLoop for room if not already running."""
        st = self._vision.get_room(room)
        if self.is_guiding(room):
            return True
        st.guide_active = True
        st.guide_degraded = False
        st.guide_reason = None
        self._last_alert_key.pop(room, None)
        self._last_alert_ts.pop(room, None)
        self._last_degraded_ts.pop(room, None)
        self._last_seen_hash.pop(room, None)

        append_event(
            self._settings.resolved_db_path,
            session_id=room,
            seq=self._next_seq(),
            event_type="guide.state",
            data={"active": True, "note": GUIDE_START_LINE},
        )
        self._tasks[room] = asyncio.create_task(self._run_loop(room), name=f"guardian-{room}")
        await self._hub.broadcast_judge(room, force_thumb=True)
        return True

    async def stop(self, room: str) -> bool:
        """Stop GuardianLoop for room cleanly."""
        st = self._vision.get_room(room)
        st.guide_active = False
        st.guide_degraded = False
        st.guide_reason = None
        task = self._tasks.pop(room, None)
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        append_event(
            self._settings.resolved_db_path,
            session_id=room,
            seq=self._next_seq(),
            event_type="guide.state",
            data={"active": False},
        )
        await self._hub.broadcast_judge(room)
        return False

    async def stop_all(self) -> None:
        for room in list(self._tasks.keys()):
            await self.stop(room)

    def _should_suppress_alert(
        self, room: str, urgency: str, alert_key: str, current: float
    ) -> bool:
        cooldown_s = self._settings.guide_alert_cooldown_ms / 1000.0
        last_ts = self._last_alert_ts.get(room, 0.0)
        last_key = self._last_alert_key.get(room)
        if urgency == "stop":
            # Even for stop, dedupe identical consecutive frames within 1.2s
            return last_key == alert_key and (current - last_ts) < 1.2
        if (current - last_ts) < cooldown_s:
            return True
        return last_key == alert_key and (current - last_ts) < (cooldown_s * 2)

    @staticmethod
    def _build_priority_alert(
        hazards: HazardsResult, captured_at: float
    ) -> tuple[str, str, dict[str, Any]]:
        urgency_rank = {"stop": 0, "caution": 1, "info": 2}
        top = min(
            hazards.items,
            key=lambda it: (urgency_rank.get(it.urgency, 3), it.distance_steps_approx),
        )
        # Enforce "stop" for obstacles within ~2 steps
        urgency = "stop" if top.distance_steps_approx <= 2.0 else top.urgency
        raw_text = (
            f"{urgency.upper()}: {top.label} at {top.clock_position} o'clock, "
            f"about {top.distance_steps_approx:.1f} steps."
        )
        fallback = f"Obstacle at {top.clock_position} o'clock, about {top.distance_steps_approx:.1f} steps."
        safe_text, _ = sanitize_vision_text(raw_text, neutral_fallback=fallback)
        alert_key = f"{urgency}:{top.label.lower()}:{top.clock_position}"
        alert = {
            "type": "guide.alert",
            "urgency": urgency,
            "text": safe_text,
            "clock": top.clock_position,
            "steps": round(float(top.distance_steps_approx), 1),
            "scene_quality": hazards.scene_quality,
            "captured_at": captured_at,
        }
        return urgency, alert_key, alert

    async def step_once(self, room: str, *, now: float | None = None) -> dict[str, Any] | None:
        """Execute a single GuardianLoop evaluation tick (exposed for deterministic unit testing)."""
        current = now if now is not None else time.time()
        st = self._vision.get_room(room)
        if not st.guide_active:
            return None

        frame = self._vision.get_fresh_frame(room, now=current)
        if frame is None:
            return await self._emit_degraded(
                room, reason="no_fresh_frame", now=current, captured_at=current
            )

        # Skip unchanged frames unless view was degraded (so recovery is noticed)
        if not st.guide_degraded and self._last_seen_hash.get(room) == frame.frame_hash:
            return None

        try:
            analysis = await self._vision.analyze(
                room, "hazards", now=current, bypass_min_interval=False
            )
        except VisionNoFrameError:
            return await self._emit_degraded(
                room, reason="no_fresh_frame", now=current, captured_at=current
            )
        except VisionQuotaError as exc:
            st.guide_degraded = True
            st.guide_reason = "quota_exhausted"
            quota_msg = {"type": "vision.quota", "message": exc.message, "captured_at": current}
            await self._hub.broadcast_agent(room, quota_msg)
            await self._hub.broadcast_judge(room)
            await self.stop(room)
            return quota_msg

        self._last_seen_hash[room] = frame.frame_hash
        hazards = HazardsResult.model_validate(analysis["result"])
        if hazards.scene_quality != "ok":
            return await self._emit_degraded(
                room,
                reason=f"scene_quality:{hazards.scene_quality}",
                now=current,
                captured_at=frame.captured_at,
            )

        st.guide_degraded = False
        st.guide_reason = None
        if not hazards.items:
            await self._hub.broadcast_judge(room)
            return None

        urgency, alert_key, alert = self._build_priority_alert(hazards, frame.captured_at)
        if self._should_suppress_alert(room, urgency, alert_key, current):
            await self._hub.broadcast_judge(room)
            return None

        self._last_alert_key[room] = alert_key
        self._last_alert_ts[room] = current
        st.alerts.append(alert)
        if urgency == "stop":
            append_event(
                self._settings.resolved_db_path,
                session_id=room,
                seq=self._next_seq(),
                event_type="guide.alert",
                data={
                    "urgency": urgency,
                    "text": alert["text"],
                    "clock": alert["clock"],
                    "steps": alert["steps"],
                },
            )

        await self._hub.broadcast_agent(room, alert)
        await self._hub.broadcast_judge(room)
        return alert

    async def _emit_degraded(
        self,
        room: str,
        *,
        reason: str,
        now: float,
        captured_at: float,
    ) -> dict[str, Any] | None:
        st = self._vision.get_room(room)
        st.guide_degraded = True
        st.guide_reason = reason
        last_deg = self._last_degraded_ts.get(room, 0.0)
        if (now - last_deg) < 10.0:
            await self._hub.broadcast_judge(room)
            return None

        self._last_degraded_ts[room] = now
        alert = {
            "type": "guide.alert",
            "urgency": "stop",
            "text": DEGRADED_STOP_LINE,
            "clock": 12,
            "steps": 0.0,
            "scene_quality": reason,
            "captured_at": captured_at,
        }
        st.alerts.append(alert)
        append_event(
            self._settings.resolved_db_path,
            session_id=room,
            seq=self._next_seq(),
            event_type="guide.alert",
            data={"urgency": "stop", "reason": reason, "text": DEGRADED_STOP_LINE},
        )
        await self._hub.broadcast_agent(room, alert)
        await self._hub.broadcast_judge(room)
        return alert

    async def _run_loop(self, room: str) -> None:
        interval_s = max(0.5, self._settings.vision_analysis_min_interval_ms / 1000.0)
        try:
            while self._vision.get_room(room).guide_active:
                await self.step_once(room)
                await asyncio.sleep(interval_s)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("GuardianLoop error for room=%s", room)


def is_valid_internal_secret(settings: Settings, secret: str | None) -> bool:
    """Constant-time check against VISION_INTERNAL_SECRET."""
    if not secret:
        return False
    return hmac.compare_digest(secret, settings.vision_internal_secret)
