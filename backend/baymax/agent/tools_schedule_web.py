"""Schedule, tasks, UI panel/theme/dock, safe website opener, and YouTube player tools."""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any, Literal

from livekit.agents import function_tool

from baymax.core import alarms as core_alarms
from baymax.core import schedule as core_schedule
from baymax.core import tasks as core_tasks
from baymax.core import water as core_water
from baymax.web.opener import UnsafeUrlError, build_safe_site_url
from baymax.web.youtube import YouTubeClient, YouTubeSearchError

if TYPE_CHECKING:
    from baymax.agent.events import EventPublisher
    from baymax.config import Settings

DEFAULT_MEDIA_VOLUME = 75
MEDIA_VOLUME_STEP = 15
MIN_MEDIA_VOLUME = 10
MAX_MEDIA_VOLUME = 100
WEB_PENDING_TTL_S = 20.0


class ScheduleWebToolsMixin:
    """Mixin supplying calendar schedule, task list, panel/UI, web opener, and YouTube tools."""

    _cfg: Settings
    _events: EventPublisher
    _guiding: bool
    _youtube: YouTubeClient
    _media_candidates: list[dict[str, Any]]
    _media_index: int
    _media_volume: int
    _warned_external_pause: bool

    if TYPE_CHECKING:

        async def _run_tool(self, name: str, args: dict[str, Any], fn: Any) -> Any: ...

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
        """List tasks ordered overdue -> due today -> high priority."""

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
        """Display or close ('none') a translucent sheet for alarms, schedule, tasks, or water."""

        async def _impl() -> dict[str, Any]:
            ttl = max(3, min(30, int(ttl_s)))
            loaders = {
                "alarms": lambda: core_alarms.list_alarms(
                    self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
                ),
                "schedule": lambda: core_schedule.list_schedule(
                    self._cfg.resolved_db_path, range_kind="today", tz_name=self._cfg.baymax_tz
                ),
                "tasks": lambda: core_tasks.list_tasks(
                    self._cfg.resolved_db_path, filter_kind="open", tz_name=self._cfg.baymax_tz
                ),
                "water": lambda: core_water.get_water_status(
                    self._cfg.resolved_db_path, tz_name=self._cfg.baymax_tz
                ),
            }
            items: Any = loaders[panel]() if panel in loaders else []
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
        """Prepare an allowlisted HTTPS site open (requires user tap; blocked in guide mode)."""

        async def _impl() -> dict[str, Any]:
            if self._guiding:
                return {
                    "declined_guide_mode": True,
                    "message": (
                        "I keep websites closed while guide mode is on so your focus stays on "
                        "walking safely. Say stop guiding first and I can open it right away."
                    ),
                }
            try:
                target = build_safe_site_url(site, query, self._cfg)
            except UnsafeUrlError as exc:
                await self._events.emit(
                    "safety.flag", {"kind": "unsafe_url_blocked", "summary": str(exc)}
                )
                return {"blocked": True, "reason": str(exc)}

            expires_at = time.time() + WEB_PENDING_TTL_S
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
        """Search embeddable safeSearch YouTube videos via YouTube Data API v3."""

        async def _impl() -> dict[str, Any]:
            if self._guiding:
                return {
                    "declined_guide_mode": True,
                    "message": (
                        "Music and video playback are paused while guide mode is active so your "
                        "hearing stays free. Say stop guiding first whenever you want to play a video."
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
        """Control YouTube playback (pause, resume, next, volume_up, volume_down, close)."""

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
                self._media_volume = min(MAX_MEDIA_VOLUME, self._media_volume + MEDIA_VOLUME_STEP)
            elif action == "volume_down":
                self._media_volume = max(MIN_MEDIA_VOLUME, self._media_volume - MEDIA_VOLUME_STEP)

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
