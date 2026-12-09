"""BAYMAX LiveKit Agent subclass composed from focused domain tool mixins."""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Any

import aiohttp
from livekit import rtc
from livekit.agents import Agent

from baymax.agent.events import EventPublisher
from baymax.agent.tools_care import CareAlarmToolsMixin
from baymax.agent.tools_schedule_web import DEFAULT_MEDIA_VOLUME, ScheduleWebToolsMixin
from baymax.agent.tools_vision_location import VisionLocationToolsMixin
from baymax.config import Settings
from baymax.web.youtube import YouTubeClient

logger = logging.getLogger("baymax.agent")


class BaymaxAgent(
    VisionLocationToolsMixin,
    CareAlarmToolsMixin,
    ScheduleWebToolsMixin,
    Agent,
):
    """Voice + eyes + consent-location wellness companion and accessibility assistant."""

    def __init__(
        self,
        instructions: str,
        *,
        settings: Settings,
        events: EventPublisher,
        room: rtc.Room | None,
        room_name: str,
        target_identity: str | None = None,
    ) -> None:
        super().__init__(instructions=instructions)
        self._cfg = settings
        self._events = events
        self._room = room
        self._room_name = room_name
        self._target_identity = target_identity
        self._guiding = False
        self._pending_memory_id: int | None = None
        self._pending_location_consent = False
        self._last_guide_alert_ts: float = 0.0
        self._youtube = YouTubeClient(settings)
        self._media_candidates: list[dict[str, Any]] = []
        self._media_index: int = 0
        self._media_volume: int = DEFAULT_MEDIA_VOLUME
        self._warned_external_pause: bool = False

    @property
    def last_guide_alert_ts(self) -> float:
        """Timestamp of the most recent caution/stop obstacle alert."""
        return self._last_guide_alert_ts

    def mark_guide_alert(self) -> None:
        """Record when a guide alert fires so suggestions/reminders yield to safety cues."""
        self._last_guide_alert_ts = time.time()

    @property
    def guiding(self) -> bool:
        """True while GuardianLoop indoor hazard awareness is active."""
        return self._guiding

    @property
    def pending_memory_id(self) -> int | None:
        """Pending memory awaiting voice or thumbs-up confirmation, if any."""
        return self._pending_memory_id

    @property
    def pending_location_consent(self) -> bool:
        """True while awaiting explicit voice or thumbs-up location permission."""
        return self._pending_location_consent

    async def _run_tool(self, name: str, args: dict[str, Any], fn: Any) -> Any:
        call_id = str(uuid.uuid4())[:8]
        t0 = time.perf_counter()
        await self._events.emit(
            "tool.call",
            {"call_id": call_id, "name": name, "args": args, "status": "started"},
        )
        try:
            result = await fn()
            ms = int((time.perf_counter() - t0) * 1000)
            await self._events.emit(
                "tool.call",
                {
                    "call_id": call_id,
                    "name": name,
                    "args": args,
                    "status": "succeeded",
                    "result": result,
                    "ms": ms,
                },
            )
            return result
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            await self._events.emit(
                "tool.call",
                {
                    "call_id": call_id,
                    "name": name,
                    "args": args,
                    "status": "failed",
                    "error": str(exc),
                    "ms": ms,
                },
            )
            raise

    async def _rpc_phone(
        self, method: str, payload: dict[str, Any], timeout_s: float = 5.0
    ) -> dict[str, Any]:
        if self._room is None or not self._room.isconnected() or not self._target_identity:
            return {"ok": True, "skipped": True}
        raw = await self._room.local_participant.perform_rpc(
            destination_identity=self._target_identity,
            method=method,
            payload=json.dumps(payload),
            response_timeout=timeout_s,
        )
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return {"ok": True, "raw": raw}

    async def _post_internal(self, path: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        url = f"{self._cfg.backend_url.rstrip('/')}{path}"
        headers = {"X-Baymax-Secret": self._cfg.vision_internal_secret}
        timeout = aiohttp.ClientTimeout(total=20)
        try:
            async with (
                aiohttp.ClientSession() as http,
                http.post(url, json=body, headers=headers, timeout=timeout) as resp,
            ):
                data = await resp.json()
                return resp.status, data
        except (aiohttp.ClientError, TimeoutError, OSError) as exc:
            logger.warning("Internal API request %s failed: %s", path, exc)
            return 503, {"detail": "Backend service is currently unreachable."}
