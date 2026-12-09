"""Vision, indoor guide mode, crossing advisory, and consent-location tools."""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Any, Literal

from livekit.agents import function_tool

from baymax.core import profile as core_profile
from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    GPS_APPROX_CAVEAT,
    GUIDE_START_LINE,
    sanitize_location_text,
    sanitize_vision_text,
)

if TYPE_CHECKING:
    from baymax.agent.events import EventPublisher
    from baymax.config import Settings

logger = logging.getLogger("baymax.agent.vision_location")

LOCATION_CONSENT_PROMPT = (
    "May I use your location to help with nearby places and suggestions? You can say stop any time."
)
VISION_POLL_DEADLINE_S = 6.0
VISION_POLL_INTERVAL_S = 0.3
LOCATION_FIX_WAIT_ATTEMPTS = 10
LOCATION_FIX_WAIT_INTERVAL_S = 0.5


class VisionLocationToolsMixin:
    """Mixin supplying vision, GuardianLoop guiding, crossing, and consent-GPS tools."""

    _cfg: Settings
    _events: EventPublisher
    _room_name: str
    _guiding: bool
    _pending_location_consent: bool

    if TYPE_CHECKING:

        async def _run_tool(self, name: str, args: dict[str, Any], fn: Any) -> Any: ...
        async def _rpc_phone(
            self, method: str, payload: dict[str, Any], timeout_s: float = 5.0
        ) -> dict[str, Any]: ...
        async def _post_internal(
            self, path: str, body: dict[str, Any]
        ) -> tuple[int, dict[str, Any]]: ...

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
            loop = asyncio.get_running_loop()
            deadline = loop.time() + VISION_POLL_DEADLINE_S
            while loop.time() < deadline:
                status, data = await self._post_internal(
                    "/api/vision/analyze",
                    {"room": self._room_name, "task": task, "question": question},
                )
                if status != 404:
                    break
                await asyncio.sleep(VISION_POLL_INTERVAL_S)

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

    def _require_location_consent_or_prompt(self) -> dict[str, Any] | None:
        if core_profile.get_profile_flags(self._cfg.resolved_db_path)["location_enabled"]:
            return None
        self._pending_location_consent = True
        return {"needs_consent": True, "ask_aloud": LOCATION_CONSENT_PROMPT}

    async def _poll_location_endpoint(
        self, path: str, body: dict[str, Any], wait_marker: str
    ) -> dict[str, Any]:
        data: dict[str, Any] = {}
        for _ in range(LOCATION_FIX_WAIT_ATTEMPTS):
            status, data = await self._post_internal(path, body)
            if status < 400 and wait_marker not in str(data.get("summary", "")).lower():
                break
            await asyncio.sleep(LOCATION_FIX_WAIT_INTERVAL_S)
        return data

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
        """Mark location consent pending and ask user before turning on GPS."""

        async def _impl() -> dict[str, Any]:
            self._pending_location_consent = True
            await self._events.emit("location.state", {"enabled": False, "pending": True})
            return {"pending": True, "ask_aloud": LOCATION_CONSENT_PROMPT}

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
        """Describe current area/road/landmarks plus emergency readout (requires consent)."""

        async def _impl() -> dict[str, Any]:
            gate = self._require_location_consent_or_prompt()
            if gate is not None:
                return gate
            data = await self._poll_location_endpoint(
                "/api/location/where", {"room": self._room_name}, "waiting for a"
            )
            summary = str(data.get("summary", "Location is currently unavailable."))
            safe_summary, _ = sanitize_location_text(summary, append_gps_caveat=True)
            data["summary"] = safe_summary
            await self._events.emit("location.used", {"tool": "where_am_i", "approximate": True})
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
        """Find up to 3 nearby places with approximate distance and relative direction."""

        async def _impl() -> dict[str, Any]:
            gate = self._require_location_consent_or_prompt()
            if gate is not None:
                return gate
            clamped = max(50, min(1000, int(radius_m)))
            data = await self._poll_location_endpoint(
                "/api/location/nearby",
                {"room": self._room_name, "category": category, "radius_m": clamped},
                "no_fix",
            )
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
        """Give 1-2 short gentle suggestions combining time, live weather, memories, and care."""

        async def _impl() -> dict[str, Any]:
            if opt_in_proactive is not None:
                core_profile.set_proactive_suggestions(self._cfg.resolved_db_path, opt_in_proactive)
            gate = self._require_location_consent_or_prompt()
            if gate is not None:
                return gate
            data = await self._poll_location_endpoint(
                "/api/location/suggest",
                {"room": self._room_name, "proactive": False},
                "no_fix",
            )
            await self._events.emit(
                "location.used",
                {"tool": "suggest_for_here", "approximate": True},
            )
            return data

        return await self._run_tool(
            "suggest_for_here", {"opt_in_proactive": opt_in_proactive}, _impl
        )
