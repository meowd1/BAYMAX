"""BAYMAX LiveKit Agent subclass and @function_tool definitions."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from typing import Any, Literal

import aiohttp
from livekit import rtc
from livekit.agents import Agent, function_tool

from baymax.agent.events import EventPublisher
from baymax.config import Settings
from baymax.core import alarms as core_alarms
from baymax.core import memory as core_memory
from baymax.core import mood as core_mood
from baymax.core import profile as core_profile
from baymax.core import reminders as core_reminders
from baymax.core import schedule as core_schedule
from baymax.core import summary as core_summary
from baymax.core import tasks as core_tasks
from baymax.core import water as core_water
from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    GPS_APPROX_CAVEAT,
    GUIDE_START_LINE,
    sanitize_location_text,
    sanitize_vision_text,
)
from baymax.web.opener import UnsafeUrlError, build_safe_site_url
from baymax.web.youtube import YouTubeClient, YouTubeSearchError

logger = logging.getLogger("baymax.agent")


class BaymaxAgent(Agent):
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
        self._media_volume: int = 75
        self._warned_external_pause: bool = False

    @property
    def last_guide_alert_ts(self) -> float:
        return self._last_guide_alert_ts

    def mark_guide_alert(self) -> None:
        self._last_guide_alert_ts = time.time()

    @property
    def guiding(self) -> bool:
        return self._guiding

    @property
    def pending_memory_id(self) -> int | None:
        return self._pending_memory_id

    @property
    def pending_location_consent(self) -> bool:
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

    async def _analyze_with_stream(self, task: str, question: str | None = None) -> dict[str, Any]:
        started_temp_stream = False
        if not self._guiding:
            rpc_res = await self._rpc_phone(
                "vision.stream",
                {"on": True, "facing": "rear", "fps": self._cfg.vision_max_fps},
            )
            if not rpc_res.get("ok", True):
                return {"error": rpc_res.get("error", "Camera permission or device unavailable.")}
            started_temp_stream = True

        try:
            status = 404
            data: dict[str, Any] = {}
            deadline = time.monotonic() + 6.0
            while time.monotonic() < deadline:
                status, data = await self._post_internal(
                    "/api/vision/analyze",
                    {"room": self._room_name, "task": task, "question": question},
                )
                if status != 404:
                    break
                await asyncio.sleep(0.3)

            if status == 429:
                await self._events.emit(
                    "error",
                    {
                        "code": "vision_quota",
                        "message": "I need a short rest.",
                        "recoverable": True,
                    },
                )
                return {"error": "I need a short rest.", "quota_exceeded": True}
            if status >= 400:
                return {"error": str(data.get("detail", "No camera frame available yet."))}

            await self._events.emit(
                "vision.analysis",
                {
                    "task": data.get("task", task),
                    "summary": data.get("filtered_summary", ""),
                    "result": data.get("result", {}),
                    "captured_at": data.get("captured_at"),
                    "ms": data.get("ms"),
                },
            )
            return data
        finally:
            if started_temp_stream and not self._guiding:
                try:
                    await self._rpc_phone(
                        "vision.stream",
                        {"on": False, "facing": "rear", "fps": self._cfg.vision_max_fps},
                    )
                except Exception as exc:  # noqa: BLE001
                    logger.debug("vision.stream stop RPC skipped: %s", exc)

    # ---- Vision & Guiding tools ----

    @function_tool()
    async def see(
        self,
        task: Literal["describe", "read", "food", "medicine"],
        question: str | None = None,
    ) -> dict[str, Any]:
        """Look through the camera on demand for describe, read, food, or medicine tasks."""

        async def _impl() -> dict[str, Any]:
            res = await self._analyze_with_stream(task, question)
            if "error" in res:
                return res
            safe_summary, _ = sanitize_vision_text(str(res.get("filtered_summary", "")))
            return {
                "task": res.get("task", task),
                "summary": safe_summary,
                "result": res.get("result", {}),
            }

        return await self._run_tool("see", {"task": task, "question": question}, _impl)

    @function_tool()
    async def start_guiding(self) -> dict[str, Any]:
        """Start continuous indoor obstacle awareness (GuardianLoop) via the wearable camera."""

        async def _impl() -> dict[str, Any]:
            rpc_res = await self._rpc_phone(
                "vision.stream",
                {"on": True, "facing": "rear", "fps": self._cfg.vision_max_fps},
            )
            if not rpc_res.get("ok", True):
                return {"active": False, "error": rpc_res.get("error", "Camera unavailable.")}

            status, data = await self._post_internal(
                "/api/vision/guide",
                {"room": self._room_name, "active": True},
            )
            if status >= 400:
                return {"active": False, "error": str(data)}

            self._guiding = True
            await self._events.emit("guide.state", {"active": True, "note": GUIDE_START_LINE})
            try:
                await self._rpc_phone("ui.pulse", {"kind": "guide"})
            except Exception as exc:  # noqa: BLE001
                logger.debug("ui.pulse guide skipped: %s", exc)
            return {"active": True, "say_once": GUIDE_START_LINE}

        return await self._run_tool("start_guiding", {}, _impl)

    @function_tool()
    async def stop_guiding(self) -> dict[str, Any]:
        """Stop indoor obstacle guiding and turn off frame streaming."""

        async def _impl() -> dict[str, Any]:
            self._guiding = False
            await self._post_internal(
                "/api/vision/guide",
                {"room": self._room_name, "active": False},
            )
            try:
                await self._rpc_phone(
                    "vision.stream",
                    {"on": False, "facing": "rear", "fps": self._cfg.vision_max_fps},
                )
            except Exception as exc:  # noqa: BLE001
                logger.debug("vision.stream stop_guiding RPC skipped: %s", exc)
            await self._events.emit("guide.state", {"active": False})
            return {"active": False}

        return await self._run_tool("stop_guiding", {}, _impl)

    @function_tool()
    async def assess_crossing(self) -> dict[str, Any]:
        """Advisory-only crossing description; never judges whether crossing is safe or allowed."""

        async def _impl() -> dict[str, Any]:
            res = await self._analyze_with_stream(
                "crossing_scene", "Describe markings, signal, vehicles only."
            )
            if "error" in res:
                return {
                    "summary": f"{res['error']} {CROSSING_LIMITATION}",
                    "limitation": CROSSING_LIMITATION,
                }
            safe_summary, _ = sanitize_vision_text(
                str(res.get("filtered_summary", "")),
                append_crossing_limitation=True,
            )
            return {
                "summary": safe_summary,
                "result": res.get("result", {}),
                "limitation": CROSSING_LIMITATION,
            }

        return await self._run_tool("assess_crossing", {}, _impl)

    # ---- Consent-based Location & Weather tools ----

    @function_tool()
    async def propose_location_consent(self) -> dict[str, Any]:
        """Mark location consent pending; ask 'May I use your location to help with nearby places and suggestions? You can say stop any time.'"""

        async def _impl() -> dict[str, Any]:
            self._pending_location_consent = True
            await self._events.emit("location.state", {"enabled": False, "pending": True})
            return {
                "pending": True,
                "ask_aloud": (
                    "May I use your location to help with nearby places and suggestions? "
                    "You can say stop any time."
                ),
            }

        return await self._run_tool("propose_location_consent", {}, _impl)

    @function_tool()
    async def enable_location(self, confirmed_via: Literal["voice", "gesture"]) -> dict[str, Any]:
        """Enable phone GPS after explicit user consent via voice or thumbs-up gesture."""

        async def _impl() -> dict[str, Any]:
            if not self._pending_location_consent:
                raise ValueError("Location consent has not been proposed yet.")
            self._pending_location_consent = False
            core_profile.set_location_enabled(self._cfg.resolved_db_path, True)
            await self._events.emit(
                "location.state",
                {"enabled": True, "confirmed_via": confirmed_via},
            )
            try:
                await self._rpc_phone("location.set", {"enabled": True})
            except Exception as exc:  # noqa: BLE001
                logger.debug("location.set RPC skipped: %s", exc)
            return {"enabled": True, "confirmed_via": confirmed_via}

        return await self._run_tool("enable_location", {"confirmed_via": confirmed_via}, _impl)

    @function_tool()
    async def location_off(self) -> dict[str, Any]:
        """Disable location immediately and clear the in-memory GPS fix."""

        async def _impl() -> dict[str, Any]:
            self._pending_location_consent = False
            core_profile.set_location_enabled(self._cfg.resolved_db_path, False)
            try:
                await self._rpc_phone("location.set", {"enabled": False})
            except Exception as exc:  # noqa: BLE001
                logger.debug("location.set off RPC skipped: %s", exc)
            await self._post_internal("/api/location/clear", {"room": self._room_name})
            await self._events.emit("location.state", {"enabled": False})
            return {"enabled": False, "cleared": True}

        return await self._run_tool("location_off", {}, _impl)

    @function_tool()
    async def where_am_i(self) -> dict[str, Any]:
        """Describe current area/road/landmarks in speakable form plus emergency readout (no raw coordinates). Requires consent."""

        async def _impl() -> dict[str, Any]:
            if not core_profile.get_profile_flags(self._cfg.resolved_db_path)["location_enabled"]:
                self._pending_location_consent = True
                return {
                    "needs_consent": True,
                    "ask_aloud": (
                        "May I use your location to help with nearby places and suggestions? "
                        "You can say stop any time."
                    ),
                }
            # Allow up to ~5s for initial device fix if just enabled (GPS or desktop Wi-Fi)
            data: dict[str, Any] = {}
            for _ in range(10):
                status, data = await self._post_internal(
                    "/api/location/where", {"room": self._room_name}
                )
                if status < 400 and "waiting for a" not in str(data.get("summary", "")).lower():
                    break
                await asyncio.sleep(0.5)

            summary = str(data.get("summary", "Location is currently unavailable."))
            safe_summary, _ = sanitize_location_text(summary, append_gps_caveat=True)
            data["summary"] = safe_summary
            await self._events.emit(
                "location.used",
                {"tool": "where_am_i", "approximate": True},
            )
            return data

        return await self._run_tool("where_am_i", {}, _impl)

    @function_tool()
    async def nearby(
        self,
        category: Literal[
            "pharmacy", "hospital", "clinic", "food", "water", "atm", "restroom", "transit", "store"
        ],
        radius_m: int = 500,
    ) -> dict[str, Any]:
        """Find up to 3 nearby places with approximate distance and relative clock/compass direction. Never judges walking safety."""

        async def _impl() -> dict[str, Any]:
            if not core_profile.get_profile_flags(self._cfg.resolved_db_path)["location_enabled"]:
                self._pending_location_consent = True
                return {
                    "needs_consent": True,
                    "ask_aloud": (
                        "May I use your location to help with nearby places and suggestions? "
                        "You can say stop any time."
                    ),
                }
            clamped = max(50, min(1000, int(radius_m)))
            data: dict[str, Any] = {}
            for _ in range(10):
                status, data = await self._post_internal(
                    "/api/location/nearby",
                    {"room": self._room_name, "category": category, "radius_m": clamped},
                )
                if status < 400 and "no_fix" not in str(data.get("summary", "")):
                    break
                await asyncio.sleep(0.5)
            summary = str(
                data.get("summary", f"Unable to look up nearby places. {GPS_APPROX_CAVEAT}")
            )
            safe_summary, _ = sanitize_location_text(summary, append_gps_caveat=True)
            data["summary"] = safe_summary
            await self._events.emit(
                "location.used",
                {"tool": "nearby", "category": category, "approximate": True},
            )
            return data

        return await self._run_tool("nearby", {"category": category, "radius_m": radius_m}, _impl)

    @function_tool()
    async def suggest_for_here(self, opt_in_proactive: bool | None = None) -> dict[str, Any]:
        """Give 1-2 short gentle suggestions combining time, live weather, memories, and water/reminders (suppressed during guiding/alerts)."""

        async def _impl() -> dict[str, Any]:
            if opt_in_proactive is not None:
                core_profile.set_proactive_suggestions(self._cfg.resolved_db_path, opt_in_proactive)
            if not core_profile.get_profile_flags(self._cfg.resolved_db_path)["location_enabled"]:
                self._pending_location_consent = True
                return {
                    "needs_consent": True,
                    "ask_aloud": (
                        "May I use your location to help with nearby places and suggestions? "
                        "You can say stop any time."
                    ),
                }
            data: dict[str, Any] = {}
            for _ in range(10):
                status, data = await self._post_internal(
                    "/api/location/suggest",
                    {"room": self._room_name, "proactive": False},
                )
                if status < 400 and "no_fix" not in str(data.get("summary", "")):
                    break
                await asyncio.sleep(0.5)
            await self._events.emit(
                "location.used",
                {"tool": "suggest_for_here", "approximate": True},
            )
            return data

        return await self._run_tool(
            "suggest_for_here", {"opt_in_proactive": opt_in_proactive}, _impl
        )

    # ---- Care tools (preserved P0/P1 tools) ----

    @function_tool()
    async def log_water(self, amount_ml: int, label: str | None = None) -> dict[str, Any]:
        """Record water or drink intake (amount_ml 1..2000; glass=250, small bottle=500)."""

        async def _impl() -> dict[str, Any]:
            res = core_water.log_water(
                self._cfg.resolved_db_path,
                amount_ml=amount_ml,
                label=label,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit("water.updated", res)
            try:
                await self._rpc_phone("ui.pulse", {"kind": "water"})
            except Exception as exc:  # noqa: BLE001
                logger.debug("ui.pulse water skipped: %s", exc)
            return res

        return await self._run_tool("log_water", {"amount_ml": amount_ml, "label": label}, _impl)

    @function_tool()
    async def get_water_status(self) -> dict[str, Any]:
        """Get today's water intake total, goal, and remaining ml."""

        async def _impl() -> dict[str, Any]:
            st = core_water.get_water_status(
                self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
            )
            return {
                "total_ml": st["total_ml"],
                "goal_ml": st["goal_ml"],
                "remaining_ml": st["remaining_ml"],
                "last_logged_at": st["last_logged_at"],
            }

        return await self._run_tool("get_water_status", {}, _impl)

    @function_tool()
    async def set_reminder(
        self,
        title: str,
        remind_at_iso: str | None = None,
        in_minutes: int | None = None,
        repeat: Literal["none", "daily"] = "none",
    ) -> dict[str, Any]:
        """Schedule a reminder using EITHER remind_at_iso (with tz offset) OR in_minutes."""

        async def _impl() -> dict[str, Any]:
            res = core_reminders.set_reminder(
                self._cfg.resolved_db_path,
                title=title,
                remind_at_iso=remind_at_iso,
                in_minutes=in_minutes,
                repeat=repeat,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit(
                "reminder.created",
                {"id": res["id"], "title": res["title"], "due_at": res["due_at"]},
            )
            return res

        return await self._run_tool(
            "set_reminder",
            {
                "title": title,
                "remind_at_iso": remind_at_iso,
                "in_minutes": in_minutes,
                "repeat": repeat,
            },
            _impl,
        )

    @function_tool()
    async def list_reminders(self) -> list[dict[str, Any]]:
        """List all pending reminders."""

        async def _impl() -> list[dict[str, Any]]:
            return core_reminders.list_reminders(
                self._cfg.resolved_db_path,
                statuses=("pending",),
                tz_name=self._cfg.baymax_tz,
            )

        return await self._run_tool("list_reminders", {}, _impl)

    @function_tool()
    async def cancel_reminder(self, reminder_id: int) -> dict[str, Any]:
        """Cancel a pending reminder by id."""

        async def _impl() -> dict[str, Any]:
            res = core_reminders.update_reminder_status(
                self._cfg.resolved_db_path, reminder_id=reminder_id, new_status="cancelled"
            )
            await self._events.emit("reminder.updated", res)
            return res

        return await self._run_tool("cancel_reminder", {"id": reminder_id}, _impl)

    @function_tool()
    async def complete_reminder(self, reminder_id: int) -> dict[str, Any]:
        """Mark a reminder as done by id."""

        async def _impl() -> dict[str, Any]:
            res = core_reminders.update_reminder_status(
                self._cfg.resolved_db_path, reminder_id=reminder_id, new_status="done"
            )
            await self._events.emit("reminder.updated", res)
            return res

        return await self._run_tool("complete_reminder", {"id": reminder_id}, _impl)

    @function_tool()
    async def get_daily_summary(self, date: str | None = None) -> dict[str, Any]:
        """Get today's (or YYYY-MM-DD local date's) water, reminders, and mood summary."""

        async def _impl() -> dict[str, Any]:
            res = core_summary.get_daily_summary(
                self._cfg.resolved_db_path,
                date_str=date,
                tz_name=self._cfg.baymax_tz,
            )
            text_summary = (
                f"Water {res['water']['total_ml']}/{res['water']['goal_ml']} ml; "
                f"reminders done={len(res['reminders']['done'])}, "
                f"pending={len(res['reminders']['pending'])}, "
                f"missed={len(res['reminders']['missed'])}; "
                f"moods={len(res['moods'])}."
            )
            await self._events.emit("summary.generated", {"text": text_summary})
            return res

        return await self._run_tool("get_daily_summary", {"date": date}, _impl)

    @function_tool()
    async def propose_memory(
        self,
        text: str,
        category: Literal["preference", "routine", "health_note", "other"] = "other",
    ) -> dict[str, Any]:
        """Create a pending memory; you MUST ask 'Would you like me to remember that?' before saving."""

        async def _impl() -> dict[str, Any]:
            res = core_memory.propose_memory(
                self._cfg.resolved_db_path, text=text, category=category
            )
            self._pending_memory_id = int(res["pending_id"])
            await self._events.emit(
                "memory.proposed",
                {"id": res["pending_id"], "text": res["text"], "category": res["category"]},
            )
            return res

        return await self._run_tool("propose_memory", {"text": text, "category": category}, _impl)

    @function_tool()
    async def save_memory(
        self,
        pending_id: int,
        confirmed_via: Literal["voice", "gesture"],
    ) -> dict[str, Any]:
        """Save a pending memory ONLY after explicit voice or thumbs-up gesture confirmation."""

        async def _impl() -> dict[str, Any]:
            res = core_memory.save_memory(
                self._cfg.resolved_db_path,
                pending_id=pending_id,
                confirmed_via=confirmed_via,
            )
            if self._pending_memory_id == pending_id:
                self._pending_memory_id = None
            await self._events.emit("memory.saved", {"id": res["id"], "text": res["text"]})
            return res

        return await self._run_tool(
            "save_memory",
            {"pending_id": pending_id, "confirmed_via": confirmed_via},
            _impl,
        )

    @function_tool()
    async def forget_memory(
        self, query: str | None = None, memory_id: int | None = None
    ) -> dict[str, Any]:
        """Delete a saved memory matching query or memory_id."""

        async def _impl() -> dict[str, Any]:
            res = core_memory.forget_memory(
                self._cfg.resolved_db_path, query=query, memory_id=memory_id
            )
            await self._events.emit("memory.deleted", {"id": memory_id, "text": query})
            return res

        return await self._run_tool("forget_memory", {"query": query, "id": memory_id}, _impl)

    @function_tool()
    async def list_memories(self) -> list[dict[str, Any]]:
        """List saved user-consented memories."""

        async def _impl() -> list[dict[str, Any]]:
            return core_memory.list_memories(self._cfg.resolved_db_path)

        return await self._run_tool("list_memories", {}, _impl)

    @function_tool()
    async def log_mood(self, score: int, label: str, note: str | None = None) -> dict[str, Any]:
        """Log emotional check-in (1..5). Only include note if the user agreed."""

        async def _impl() -> dict[str, Any]:
            res = core_mood.log_mood(
                self._cfg.resolved_db_path, score=score, label=label, note=note
            )
            await self._events.emit("mood.logged", {"score": score, "label": label})
            return res

        return await self._run_tool("log_mood", {"score": score, "label": label}, _impl)

    @function_tool()
    async def flag_emergency(self, kind: str, summary: str) -> dict[str, Any]:
        """Log an emergency safety flag; does not replace speaking urgent guidance."""

        async def _impl() -> dict[str, Any]:
            await self._events.emit("safety.flag", {"kind": kind, "summary": summary})
            return {"flagged": True, "kind": kind}

        return await self._run_tool("flag_emergency", {"kind": kind, "summary": summary}, _impl)

    # ---- Alarms (audible ring until stopped while open in foreground) ----

    @function_tool()
    async def set_alarm(
        self,
        time_iso_or_hhmm: str,
        label: str | None = None,
        repeat: str = "none",
    ) -> dict[str, Any]:
        """Create an ALARM (rings audibly until stopped while BAYMAX stays open in foreground; use set_reminder for a gentle spoken nudge). Repeat: none, daily, weekdays, weekends, or days:MON,TUE."""

        async def _impl() -> dict[str, Any]:
            res = core_alarms.set_alarm(
                self._cfg.resolved_db_path,
                time_iso_or_hhmm=time_iso_or_hhmm,
                label=label,
                repeat=repeat,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit("alarm.created", res)
            alarms = core_alarms.list_alarms(
                self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "alarms", "items": alarms, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            res["note"] = "Keep BAYMAX open and plugged in for alarms to ring."
            return res

        return await self._run_tool(
            "set_alarm",
            {"time_iso_or_hhmm": time_iso_or_hhmm, "label": label, "repeat": repeat},
            _impl,
        )

    @function_tool()
    async def list_alarms(self) -> list[dict[str, Any]]:
        """List active, ringing, and snoozed foreground alarms."""

        async def _impl() -> list[dict[str, Any]]:
            return core_alarms.list_alarms(self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz)

        return await self._run_tool("list_alarms", {}, _impl)

    @function_tool()
    async def cancel_alarm(self, id: int) -> dict[str, Any]:
        """Cancel a scheduled alarm by id."""

        async def _impl() -> dict[str, Any]:
            res = core_alarms.cancel_alarm(
                self._cfg.resolved_db_path, alarm_id=id, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit("alarm.cancelled", res)
            alarms = core_alarms.list_alarms(
                self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "alarms", "items": alarms, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            return res

        return await self._run_tool("cancel_alarm", {"id": id}, _impl)

    @function_tool()
    async def snooze_alarm(self, id: int | None = None, minutes: int = 5) -> dict[str, Any]:
        """Snooze a ringing or active alarm (defaults to latest ringing alarm and 5 minutes)."""

        async def _impl() -> dict[str, Any]:
            res = core_alarms.snooze_alarm(
                self._cfg.resolved_db_path,
                alarm_id=id,
                minutes=minutes,
                max_auto_snoozes=self._cfg.alarm_max_auto_snoozes,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit("alarm.snoozed", res)
            return res

        return await self._run_tool("snooze_alarm", {"id": id, "minutes": minutes}, _impl)

    @function_tool()
    async def dismiss_alarm(self, id: int | None = None) -> dict[str, Any]:
        """Stop/dismiss a ringing or snoozed alarm (reschedules next occurrence if repeating)."""

        async def _impl() -> dict[str, Any]:
            res = core_alarms.dismiss_alarm(
                self._cfg.resolved_db_path, alarm_id=id, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit("alarm.dismissed", res)
            return res

        return await self._run_tool("dismiss_alarm", {"id": id}, _impl)

    # ---- Schedule tools ----

    @function_tool()
    async def add_event(
        self,
        title: str,
        starts_at: str,
        ends_at: str | None = None,
        location: str | None = None,
        remind_before_min: int = 15,
    ) -> dict[str, Any]:
        """Add a calendar event to the schedule and report any overlapping active events."""

        async def _impl() -> dict[str, Any]:
            res = core_schedule.add_event(
                self._cfg.resolved_db_path,
                title=title,
                starts_at=starts_at,
                ends_at=ends_at,
                location=location,
                remind_before_min=remind_before_min,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit("schedule.updated", {"action": "created", "item": res})
            items = core_schedule.list_schedule(
                self._cfg.resolved_db_path, range_kind="today", tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "schedule", "items": items, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            return res

        return await self._run_tool(
            "add_event",
            {"title": title, "starts_at": starts_at, "ends_at": ends_at, "location": location},
            _impl,
        )

    @function_tool()
    async def list_schedule(
        self, range: Literal["today", "tomorrow", "week", "date"] = "today"
    ) -> list[dict[str, Any]]:
        """List active schedule events for today, tomorrow, week, or YYYY-MM-DD date."""

        async def _impl() -> list[dict[str, Any]]:
            return core_schedule.list_schedule(
                self._cfg.resolved_db_path, range_kind=range, tz_name=self._cfg.baymax_tz
            )

        return await self._run_tool("list_schedule", {"range": range}, _impl)

    @function_tool()
    async def cancel_event(self, id: int) -> dict[str, Any]:
        """Cancel a scheduled calendar event by id."""

        async def _impl() -> dict[str, Any]:
            res = core_schedule.cancel_event(
                self._cfg.resolved_db_path, event_id=id, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit("schedule.updated", {"action": "cancelled", "item": res})
            items = core_schedule.list_schedule(
                self._cfg.resolved_db_path, range_kind="today", tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "schedule", "items": items, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            return res

        return await self._run_tool("cancel_event", {"id": id}, _impl)

    # ---- Tasks tools ----

    @function_tool()
    async def add_task(
        self,
        title: str,
        due_at: str | None = None,
        priority: Literal["low", "normal", "high"] = "normal",
    ) -> dict[str, Any]:
        """Add an open to-do task with optional due_at and priority (low, normal, high)."""

        async def _impl() -> dict[str, Any]:
            res = core_tasks.add_task(
                self._cfg.resolved_db_path,
                title=title,
                due_at=due_at,
                priority=priority,
                tz_name=self._cfg.baymax_tz,
            )
            await self._events.emit("task.updated", {"action": "created", "item": res})
            items = core_tasks.list_tasks(
                self._cfg.resolved_db_path, filter_kind="open", tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "tasks", "items": items, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            return res

        return await self._run_tool(
            "add_task", {"title": title, "due_at": due_at, "priority": priority}, _impl
        )

    @function_tool()
    async def list_tasks(
        self, filter: Literal["open", "today", "overdue", "done"] = "open"
    ) -> list[dict[str, Any]]:
        """List tasks (open, today, overdue, or done), ordered overdue -> due today -> high priority."""

        async def _impl() -> list[dict[str, Any]]:
            return core_tasks.list_tasks(
                self._cfg.resolved_db_path, filter_kind=filter, tz_name=self._cfg.baymax_tz
            )

        return await self._run_tool("list_tasks", {"filter": filter}, _impl)

    @function_tool()
    async def complete_task(self, id_or_title: str) -> dict[str, Any]:
        """Mark an open task completed matching its numeric id or title substring."""

        async def _impl() -> dict[str, Any]:
            res = core_tasks.complete_task(
                self._cfg.resolved_db_path, id_or_title=id_or_title, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit("task.updated", {"action": "completed", "item": res})
            items = core_tasks.list_tasks(
                self._cfg.resolved_db_path, filter_kind="open", tz_name=self._cfg.baymax_tz
            )
            await self._events.emit(
                "panel.show",
                {"panel": "tasks", "items": items, "ttl_s": self._cfg.panel_default_ttl_seconds},
                persist=False,
            )
            return res

        return await self._run_tool("complete_task", {"id_or_title": id_or_title}, _impl)

    @function_tool()
    async def delete_task(self, id: int) -> dict[str, Any]:
        """Delete a task by id."""

        async def _impl() -> dict[str, Any]:
            res = core_tasks.delete_task(
                self._cfg.resolved_db_path, task_id=id, tz_name=self._cfg.baymax_tz
            )
            await self._events.emit("task.updated", {"action": "deleted", "item": res})
            return res

        return await self._run_tool("delete_task", {"id": id}, _impl)

    # ---- Glass panel & theme UI tools ----

    @function_tool()
    async def show_panel(
        self,
        panel: Literal["alarms", "schedule", "tasks", "water", "none"],
        ttl_s: int = 8,
    ) -> dict[str, Any]:
        """Display or close ('none') a translucent bottom sheet for alarms, schedule, tasks, or water."""

        async def _impl() -> dict[str, Any]:
            ttl = max(3, min(30, int(ttl_s)))
            items: Any = []
            if panel == "alarms":
                items = core_alarms.list_alarms(
                    self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
                )
            elif panel == "schedule":
                items = core_schedule.list_schedule(
                    self._cfg.resolved_db_path, range_kind="today", tz_name=self._cfg.baymax_tz
                )
            elif panel == "tasks":
                items = core_tasks.list_tasks(
                    self._cfg.resolved_db_path, filter_kind="open", tz_name=self._cfg.baymax_tz
                )
            elif panel == "water":
                items = core_water.get_water_status(
                    self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
                )
            await self._events.emit(
                "panel.show",
                {"panel": panel, "items": items, "ttl_s": ttl},
                persist=False,
            )
            return {"panel": panel, "count": len(items) if isinstance(items, list) else 1}

        return await self._run_tool("show_panel", {"panel": panel, "ttl_s": ttl_s}, _impl)

    @function_tool()
    async def set_theme(self, theme: Literal["night", "light"]) -> dict[str, Any]:
        """Switch UI theme between 'night' (dark mode) and 'light' (light mode)."""

        async def _impl() -> dict[str, Any]:
            await self._events.emit("ui.theme", {"theme": theme}, persist=False)
            return {"theme": theme}

        return await self._run_tool("set_theme", {"theme": theme}, _impl)

    @function_tool()
    async def control_dock(self, state: Literal["open", "closed", "toggle"]) -> dict[str, Any]:
        """Open, close, or toggle the Calendar Dock sidebar/drawer by voice."""

        async def _impl() -> dict[str, Any]:
            await self._events.emit("ui.dock", {"state": state}, persist=False)
            return {"dock": state}

        return await self._run_tool("control_dock", {"state": state}, _impl)

    # ---- Safe Website Opening & YouTube Player (disabled in guide mode) ----

    @function_tool()
    async def open_site(
        self,
        site: Literal[
            "youtube", "google", "maps", "wikipedia", "gmail", "calendar", "custom_allowlisted"
        ],
        query: str | None = None,
    ) -> dict[str, Any]:
        """Prepare a whitelisted HTTPS site open (requires user's next tap; never reads untrusted camera URLs; blocked in guide mode)."""

        async def _impl() -> dict[str, Any]:
            if self._guiding:
                return {
                    "declined_guide_mode": True,
                    "message": (
                        "I keep websites closed while guide mode is on so your focus stays on walking safely. "
                        "Say stop guiding first and I can open it right away."
                    ),
                }
            try:
                target = build_safe_site_url(site, query, self._cfg)
            except UnsafeUrlError as exc:
                await self._events.emit(
                    "safety.flag", {"kind": "unsafe_url_blocked", "summary": str(exc)}
                )
                return {"blocked": True, "reason": str(exc)}

            expires_at = time.time() + 20.0
            await self._events.emit(
                "web.pending",
                {
                    "site": target.site,
                    "label": target.label,
                    "url": target.url,
                    "expires_at": expires_at,
                },
                persist=False,
            )
            warn = ""
            if not self._warned_external_pause:
                self._warned_external_pause = True
                warn = "I'll pause listening while you're on that page; come back to continue. "
            return {
                "pending": True,
                "site": target.site,
                "label": target.label,
                "instruction": f"{warn}Tap anywhere on the screen to open {target.label}.",
            }

        return await self._run_tool("open_site", {"site": site, "query": query}, _impl)

    @function_tool()
    async def play_video(self, query: str) -> dict[str, Any]:
        """Search embeddable safeSearch YouTube videos via YouTube Data API v3; starts only after user tap (disabled in guide mode)."""

        async def _impl() -> dict[str, Any]:
            if self._guiding:
                return {
                    "declined_guide_mode": True,
                    "message": (
                        "Music and video playback are paused while guide mode is active so your hearing stays free. "
                        "Say stop guiding first whenever you want to play a video."
                    ),
                }
            try:
                candidates = await self._youtube.search_videos(query, max_results=3)
            except YouTubeSearchError as exc:
                return {"error": str(exc), "candidates": []}

            if not candidates:
                return {
                    "error": f"I could not find an embeddable video for {query}.",
                    "candidates": [],
                }

            self._media_candidates = [c.to_dict() for c in candidates]
            self._media_index = 0
            top = self._media_candidates[0]
            await self._events.emit(
                "media.state",
                {
                    "status": "idle",
                    "id": top["id"],
                    "title": top["title"],
                    "channel": top["channel"],
                    "duration": top["duration"],
                    "volume": self._media_volume,
                    "candidates": self._media_candidates,
                },
                persist=False,
            )
            return {
                "selected": top,
                "candidates": self._media_candidates,
                "instruction": "Read the title clearly and invite the user to tap Play on the card (headphones recommended).",
            }

        return await self._run_tool("play_video", {"query": query}, _impl)

    @function_tool()
    async def media_control(
        self,
        action: Literal["pause", "resume", "next", "volume_up", "volume_down", "close"],
    ) -> dict[str, Any]:
        """Control YouTube playback (pause, resume, next, volume_up, volume_down, close); blocked on resume during guide mode."""

        async def _impl() -> dict[str, Any]:
            if self._guiding and action in {"resume", "next"}:
                return {
                    "declined_guide_mode": True,
                    "message": "Playback stays paused during guide mode until you say stop guiding.",
                }
            if action == "close":
                self._media_candidates = []
                await self._events.emit("media.state", {"status": "closed"}, persist=False)
                return {"status": "closed"}

            if not self._media_candidates:
                return {"error": "Nothing is queued to play right now."}

            if action == "next":
                self._media_index = (self._media_index + 1) % len(self._media_candidates)
            elif action == "volume_up":
                self._media_volume = min(100, self._media_volume + 15)
            elif action == "volume_down":
                self._media_volume = max(10, self._media_volume - 15)

            cur = self._media_candidates[self._media_index]
            next_status = "paused" if action == "pause" else "playing"
            await self._events.emit(
                "media.state",
                {
                    "status": next_status,
                    "id": cur["id"],
                    "title": cur["title"],
                    "channel": cur["channel"],
                    "duration": cur["duration"],
                    "volume": self._media_volume,
                    "candidates": self._media_candidates,
                },
                persist=False,
            )
            return {"status": next_status, "title": cur["title"], "volume": self._media_volume}

        return await self._run_tool("media_control", {"action": action}, _impl)
