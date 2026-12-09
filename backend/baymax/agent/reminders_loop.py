"""Unified ~5s background scheduler loop for reminders, alarms, and schedule pre-reminders."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable

from livekit.agents import AgentSession

from baymax.agent.events import EventPublisher
from baymax.core.alarms import auto_snooze_expired_ringing, pop_due_alarms
from baymax.core.reminders import pop_due_reminders
from baymax.core.schedule import pop_due_pre_reminders

logger = logging.getLogger("baymax.reminders_loop")


async def run_scheduler_tick(
    *,
    db_path: str,
    session: AgentSession,
    events: EventPublisher,
    tz_name: str = "Asia/Kolkata",
    alarm_max_ring_seconds: int = 120,
    alarm_max_auto_snoozes: int = 3,
    is_guiding: Callable[[], bool] | None = None,
    is_guide_alert_active: Callable[[], bool] | None = None,
) -> None:
    """Execute one unified check for alarms, reminders, and schedule pre-reminders."""
    alert_active = is_guide_alert_active() if is_guide_alert_active else False
    guiding = is_guiding() if is_guiding else False

    # 1. Auto-snooze alarms that have been ringing past max_ring_seconds
    expired = auto_snooze_expired_ringing(
        db_path,
        max_ring_seconds=alarm_max_ring_seconds,
        max_auto_snoozes=alarm_max_auto_snoozes,
        tz_name=tz_name,
    )
    for item in expired:
        ev_type = (
            "alarm.dismissed" if item["status"] in {"dismissed", "active"} else "alarm.snoozed"
        )
        await events.emit(ev_type, item)

    # 2. Due alarms (alarms still emit cue during guiding, but never preempt caution/stop hazards)
    due_alarms = pop_due_alarms(db_path, tz_name=tz_name)
    for alarm in due_alarms:
        await events.emit("alarm.ringing", alarm)
        try:
            if guiding or alert_active:
                await session.generate_reply(
                    instructions=f"Say calmly in one very brief phrase: Alarm: {alarm['label']}."
                )
            else:
                await session.generate_reply(
                    instructions=(
                        f"Your {alarm['time_of_day']} alarm is ringing: {alarm['label']}. "
                        "Say this warmly once and add that they can say stop or snooze, or tap the screen."
                    )
                )
        except Exception:
            logger.exception("Failed to announce due alarm id=%s", alarm["id"])

    # Guide-mode caution/stop alerts suppress non-urgent reminder & schedule popups until clear
    if alert_active:
        return

    # 3. Spoken reminders
    due = pop_due_reminders(db_path)
    for item in due:
        await events.emit(
            "reminder.due",
            {"id": item["id"], "title": item["title"]},
        )
        try:
            await session.generate_reply(
                instructions=(
                    f"Gently remind the user in one short warm sentence: {item['title']}. "
                    "Ask nothing extra."
                )
            )
        except Exception:
            logger.exception("Failed to speak due reminder id=%s", item["id"])

    # 4. Upcoming schedule pre-reminders
    pre = pop_due_pre_reminders(db_path, tz_name=tz_name)
    for ev in pre:
        await events.emit("schedule.updated", {"action": "pre_reminder", "item": ev})
        try:
            await session.generate_reply(
                instructions=(
                    f"Give a short warm heads-up that '{ev['title']}' starts in "
                    f"about {ev['minutes_until']} minutes."
                )
            )
        except Exception:
            logger.exception("Failed to speak schedule pre-reminder id=%s", ev["id"])


async def run_reminders_loop(
    *,
    db_path: str,
    session: AgentSession,
    events: EventPublisher,
    poll_interval_s: float = 5.0,
    tz_name: str = "Asia/Kolkata",
    alarm_max_ring_seconds: int = 120,
    alarm_max_auto_snoozes: int = 3,
    is_guiding: Callable[[], bool] | None = None,
    is_guide_alert_active: Callable[[], bool] | None = None,
) -> None:
    """Unified background scheduler tick running every ~5 seconds."""
    while True:
        await run_scheduler_tick(
            db_path=db_path,
            session=session,
            events=events,
            tz_name=tz_name,
            alarm_max_ring_seconds=alarm_max_ring_seconds,
            alarm_max_auto_snoozes=alarm_max_auto_snoozes,
            is_guiding=is_guiding,
            is_guide_alert_active=is_guide_alert_active,
        )
        await asyncio.sleep(poll_interval_s)
