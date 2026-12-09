"""Unit tests for alarms, schedule_items, tasks services, and unified scheduler tick."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock
from zoneinfo import ZoneInfo

import pytest

from baymax.agent.reminders_loop import run_scheduler_tick
from baymax.core.alarms import (
    auto_snooze_expired_ringing,
    cancel_alarm,
    compute_next_occurrence,
    dismiss_alarm,
    list_alarms,
    pop_due_alarms,
    set_alarm,
    snooze_alarm,
)
from baymax.core.db import migrate
from baymax.core.schedule import (
    add_event,
    cancel_event,
    list_schedule,
    pop_due_pre_reminders,
)
from baymax.core.tasks import add_task, complete_task, delete_task, list_tasks

IST = ZoneInfo("Asia/Kolkata")


def _db(tmp_path: Path) -> str:
    p = tmp_path / "ast_test.db"
    migrate(p, water_goal_ml=2000, glass_ml=250, timezone="Asia/Kolkata")
    return str(p)


def test_alarm_next_occurrence_repeats_and_snooze_cap(tmp_path: Path) -> None:
    db = _db(tmp_path)
    # 2026-12-09 is a Wednesday in IST
    now_local = datetime(2026, 12, 9, 8, 0, tzinfo=IST)
    now_utc = now_local.astimezone(UTC)

    # Same-day future HH:MM
    next_today = compute_next_occurrence(
        "09:30", "daily", after_utc=now_utc, tz_name="Asia/Kolkata"
    )
    assert next_today.astimezone(IST) == datetime(2026, 12, 9, 9, 30, tzinfo=IST)

    # Weekends from Wednesday skips Thu/Fri to Saturday Dec 12
    next_wknd = compute_next_occurrence(
        "07:00", "weekends", after_utc=now_utc, tz_name="Asia/Kolkata"
    )
    assert next_wknd.astimezone(IST) == datetime(2026, 12, 12, 7, 0, tzinfo=IST)

    # Specific days:MON,FRI from Wed Dec 9 -> Friday Dec 11
    next_mf = compute_next_occurrence(
        "06:15", "days:MON,FRI", after_utc=now_utc, tz_name="Asia/Kolkata"
    )
    assert next_mf.astimezone(IST) == datetime(2026, 12, 11, 6, 15, tzinfo=IST)

    # Create repeating daily alarm at 08:05
    alarm = set_alarm(
        db, time_iso_or_hhmm="08:05", label="Wake up", repeat="daily", now_utc=now_utc
    )
    assert alarm["status"] == "active"

    # Past 08:05 pops due alarm -> ringing
    ring_time = datetime(2026, 12, 9, 8, 5, 1, tzinfo=IST).astimezone(UTC)
    due = pop_due_alarms(db, tz_name="Asia/Kolkata", now_utc=ring_time)
    assert len(due) == 1
    assert due[0]["status"] == "ringing"

    # Manual snooze schedules +5 min
    snoozed = snooze_alarm(db, alarm_id=alarm["id"], minutes=5, now_utc=ring_time)
    assert snoozed["status"] == "snoozed"

    # Ring again -> simulate 3 auto-snoozes then auto-dismiss/reschedule to next day
    for _step in range(4):
        t_pop = datetime.fromisoformat(snoozed["snooze_until"]).astimezone(UTC) + timedelta(
            seconds=1
        )
        pop_due_alarms(db, tz_name="Asia/Kolkata", now_utc=t_pop)
        expired = auto_snooze_expired_ringing(
            db,
            max_ring_seconds=120,
            max_auto_snoozes=3,
            tz_name="Asia/Kolkata",
            now_utc=t_pop + timedelta(seconds=125),
        )
        assert len(expired) == 1
        snoozed = expired[0]

    # After 3 auto-snoozes, 4th timeout dismisses and advances repeating alarm to tomorrow 08:05
    assert snoozed["status"] == "active"
    next_ring_local = datetime.fromisoformat(snoozed["next_ring_at"]).astimezone(IST)
    assert next_ring_local.date() == datetime(2026, 12, 10, tzinfo=IST).date()

    # Dismiss & cancel checks
    dismissed = dismiss_alarm(db, alarm_id=alarm["id"], now_utc=ring_time)
    assert dismissed["status"] == "active"
    cancelled = cancel_alarm(db, alarm_id=alarm["id"])
    assert cancelled["status"] == "cancelled"
    assert list_alarms(db) == []


def test_schedule_overlaps_ranges_and_pre_reminders(tmp_path: Path) -> None:
    db = _db(tmp_path)
    now_utc = datetime(2026, 12, 9, 9, 0, tzinfo=IST).astimezone(UTC)

    ev1 = add_event(
        db,
        title="Eye checkup",
        starts_at="2026-12-09T10:00:00+05:30",
        ends_at="2026-12-09T11:00:00+05:30",
        location="Clinic",
        remind_before_min=15,
        now_utc=now_utc,
    )
    assert ev1["overlaps"] == []

    # Overlapping event flags ev1
    ev2 = add_event(
        db,
        title="Call with team",
        starts_at="2026-12-09T10:30:00+05:30",
        ends_at="2026-12-09T11:15:00+05:30",
        remind_before_min=10,
        now_utc=now_utc,
    )
    assert len(ev2["overlaps"]) == 1
    assert ev2["overlaps"][0]["id"] == ev1["id"]

    # Tomorrow event excluded from today, included in week
    add_event(
        db,
        title="Dentist",
        starts_at="2026-12-10T14:00:00+05:30",
        now_utc=now_utc,
    )
    today_items = list_schedule(db, range_kind="today", now_utc=now_utc)
    tomorrow_items = list_schedule(db, range_kind="tomorrow", now_utc=now_utc)
    week_items = list_schedule(db, range_kind="week", now_utc=now_utc)
    assert len(today_items) == 2
    assert [i["title"] for i in tomorrow_items] == ["Dentist"]
    assert len(week_items) == 3

    # Pre-reminder pops at 09:46 (14 min before 10:00) once
    pre_at = datetime(2026, 12, 9, 9, 46, tzinfo=IST).astimezone(UTC)
    pre = pop_due_pre_reminders(db, tz_name="Asia/Kolkata", now_utc=pre_at)
    assert [p["title"] for p in pre] == ["Eye checkup"]
    assert pop_due_pre_reminders(db, tz_name="Asia/Kolkata", now_utc=pre_at) == []

    cancel_event(db, event_id=ev1["id"])
    assert len(list_schedule(db, range_kind="today", now_utc=now_utc)) == 1


def test_tasks_ordering_complete_and_delete(tmp_path: Path) -> None:
    db = _db(tmp_path)
    now_utc = datetime(2026, 12, 9, 12, 0, tzinfo=IST).astimezone(UTC)

    t_low = add_task(db, title="Clean desk", priority="low", now_utc=now_utc)
    add_task(
        db,
        title="Call pharmacy",
        due_at="2026-12-09T18:00:00+05:30",
        priority="normal",
        now_utc=now_utc,
    )
    add_task(
        db,
        title="Urgent report",
        due_at="2026-12-09T15:00:00+05:30",
        priority="high",
        now_utc=now_utc,
    )
    add_task(
        db, title="Pay bill", due_at="2026-12-08T18:00:00+05:30", priority="low", now_utc=now_utc
    )

    ordered = list_tasks(db, filter_kind="open", now_utc=now_utc)
    # Overdue first ("Pay bill"), then due today sorted high -> normal ("Urgent report", "Call pharmacy"), then undated ("Clean desk")
    assert [t["title"] for t in ordered] == [
        "Pay bill",
        "Urgent report",
        "Call pharmacy",
        "Clean desk",
    ]
    assert len(list_tasks(db, filter_kind="overdue", now_utc=now_utc)) == 1
    assert len(list_tasks(db, filter_kind="today", now_utc=now_utc)) == 3

    done = complete_task(db, id_or_title="urgent", now_utc=now_utc)
    assert done["status"] == "done"
    assert len(list_tasks(db, filter_kind="done", now_utc=now_utc)) == 1

    delete_task(db, task_id=t_low["id"])
    remaining = list_tasks(db, filter_kind="open", now_utc=now_utc)
    assert [t["title"] for t in remaining] == ["Pay bill", "Call pharmacy"]


def test_unified_scheduler_respects_guide_alert_priority(tmp_path: Path) -> None:
    db = _db(tmp_path)
    now_past = datetime.now(UTC) - timedelta(seconds=10)
    set_alarm(
        db,
        time_iso_or_hhmm=now_past.astimezone(IST).strftime("%H:%M"),
        label="Tea",
        now_utc=now_past - timedelta(minutes=1),
    )

    session = MagicMock()
    session.generate_reply = AsyncMock()
    events = MagicMock()
    events.emit = AsyncMock()

    asyncio.run(
        run_scheduler_tick(
            db_path=db,
            session=session,
            events=events,
            is_guiding=lambda: True,
            is_guide_alert_active=lambda: True,
        )
    )
    # Alarm emits alarm.ringing with minimal cue during active hazard alert
    emitted_types = [c.args[0] for c in events.emit.call_args_list]
    assert "alarm.ringing" in emitted_types
    instr = session.generate_reply.call_args.kwargs["instructions"]
    assert "Alarm: Tea" in instr


def test_invalid_alarm_inputs_raise(tmp_path: Path) -> None:
    db = _db(tmp_path)
    with pytest.raises(ValueError):
        set_alarm(db, time_iso_or_hhmm="25:99")
    with pytest.raises(ValueError):
        set_alarm(db, time_iso_or_hhmm="07:00", repeat="hourly")


def test_worker_alarm_action_and_state_today_hydration(monkeypatch, tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from baymax.agent.worker import _handle_client_message
    from baymax.api.main import create_app
    from baymax.config import Settings, get_settings

    db = _db(tmp_path)
    monkeypatch.setenv("BAYMAX_DB_PATH", db)
    get_settings.cache_clear()
    try:
        cfg = Settings(baymax_db_path=db)
        set_alarm(db, time_iso_or_hhmm="07:30", label="Stretch")
        add_event(db, title="Walk", starts_at="2026-12-09T18:00:00+05:30")
        add_task(db, title="Refill bottle", priority="high")

        agent = MagicMock()
        agent.snooze_alarm = AsyncMock()
        agent.dismiss_alarm = AsyncMock()
        session = MagicMock()
        events = MagicMock()

        async def _run() -> None:
            await _handle_client_message(
                {"type": "alarm.action", "data": {"id": 1, "action": "snooze", "minutes": 5}},
                agent=agent,
                session=session,
                events=events,
                cfg=cfg,
                room_name="bx-test",
            )
            await _handle_client_message(
                {"type": "alarm.action", "data": {"id": 1, "action": "dismiss"}},
                agent=agent,
                session=session,
                events=events,
                cfg=cfg,
                room_name="bx-test",
            )

        asyncio.run(_run())
        agent.snooze_alarm.assert_awaited_once_with(id=1, minutes=5)
        agent.dismiss_alarm.assert_awaited_once_with(id=1)

        with TestClient(create_app()) as client:
            resp = client.get("/api/state/today")
        assert resp.status_code == 200
        body = resp.json()
        assert len(body["alarms"]) == 1
        assert body["alarms"][0]["label"] == "Stretch"
        assert len(body["tasks"]) == 1
        assert body["tasks"][0]["title"] == "Refill bottle"
    finally:
        get_settings.cache_clear()
