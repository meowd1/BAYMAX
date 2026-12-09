"""Hydration, reminders, consent memories, mood, emergency, and alarm agent tools."""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any, Literal

from livekit.agents import function_tool

from baymax.core import alarms as core_alarms
from baymax.core import memory as core_memory
from baymax.core import mood as core_mood
from baymax.core import reminders as core_reminders
from baymax.core import summary as core_summary
from baymax.core import water as core_water

if TYPE_CHECKING:
    from baymax.agent.events import EventPublisher
    from baymax.config import Settings

logger = logging.getLogger("baymax.agent.care")


class CareAlarmToolsMixin:
    """Mixin supplying care (water, reminders, memories, mood, emergency) and alarm tools."""

    _cfg: Settings
    _events: EventPublisher
    _pending_memory_id: int | None

    if TYPE_CHECKING:

        async def _run_tool(self, name: str, args: dict[str, Any], fn: Any) -> Any: ...
        async def _rpc_phone(
            self, method: str, payload: dict[str, Any], timeout_s: float = 5.0
        ) -> dict[str, Any]: ...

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
        """Propose a pending memory and ask before saving to persistent SQLite."""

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
        """Create a foreground audible alarm (none, daily, weekdays, weekends, or days:MON,TUE)."""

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
