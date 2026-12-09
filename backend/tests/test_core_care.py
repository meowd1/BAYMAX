"""Unit tests for pure care services (water, reminders, memory consent, mood, summary)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from baymax.core.db import migrate
from baymax.core.memory import forget_memory, list_memories, propose_memory, save_memory
from baymax.core.mood import log_mood
from baymax.core.reminders import (
    list_reminders,
    pop_due_reminders,
    set_reminder,
    update_reminder_status,
)
from baymax.core.summary import get_daily_summary
from baymax.core.water import get_water_status, log_water


def test_water_today_boundary_ist(tmp_path) -> None:
    db_path = str(tmp_path / "care.db")
    migrate(db_path)
    # 2026-12-08 18:29 UTC == 2026-12-08 23:59 IST (yesterday)
    yesterday_utc = datetime(2026, 12, 8, 18, 29, tzinfo=UTC)
    today_utc = datetime(2026, 12, 8, 18, 35, tzinfo=UTC)  # 2026-12-09 00:05 IST

    log_water(db_path, amount_ml=250, tz_name="Asia/Kolkata", now_utc=yesterday_utc)
    res = log_water(db_path, amount_ml=500, tz_name="Asia/Kolkata", now_utc=today_utc)
    assert res["total_ml"] == 500
    assert res["remaining_ml"] == 1500
    status = get_water_status(db_path, tz_name="Asia/Kolkata", now_utc=today_utc)
    assert len(status["logs"]) == 1


def test_reminders_lifecycle_and_past_rejection(tmp_path) -> None:
    db_path = str(tmp_path / "rem.db")
    migrate(db_path)
    now = datetime(2026, 12, 9, 6, 0, tzinfo=UTC)

    with pytest.raises(ValueError, match="past"):
        set_reminder(
            db_path,
            title="Past",
            remind_at_iso=(now - timedelta(minutes=5)).isoformat(),
            now_utc=now,
        )

    rem = set_reminder(db_path, title="Take vitamin", in_minutes=1, now_utc=now)
    assert len(list_reminders(db_path)) == 1

    # Not due yet
    assert pop_due_reminders(db_path, now_utc=now + timedelta(seconds=30)) == []
    # Due at +65s
    due = pop_due_reminders(db_path, now_utc=now + timedelta(seconds=65))
    assert len(due) == 1
    assert due[0]["id"] == rem["id"]

    update_reminder_status(db_path, reminder_id=rem["id"], new_status="done")
    summary = get_daily_summary(db_path, now_utc=now + timedelta(seconds=70))
    assert "Take vitamin" in summary["reminders"]["done"]


def test_memory_requires_pending_and_consent(tmp_path) -> None:
    db_path = str(tmp_path / "mem.db")
    migrate(db_path)
    prop = propose_memory(db_path, text="Allergic to penicillin", category="health_note")
    assert list_memories(db_path) == []

    saved = save_memory(db_path, pending_id=prop["pending_id"], confirmed_via="gesture")
    assert saved["confirmed_via"] == "gesture"
    assert len(list_memories(db_path)) == 1

    # Saving again rejects non-pending row
    with pytest.raises(ValueError, match="not pending"):
        save_memory(db_path, pending_id=prop["pending_id"], confirmed_via="voice")

    forget = forget_memory(db_path, query="penicillin")
    assert forget["deleted_count"] == 1
    assert list_memories(db_path) == []


def test_mood_logged_and_included_in_summary(tmp_path) -> None:
    db_path = str(tmp_path / "mood.db")
    migrate(db_path)
    now = datetime(2026, 12, 9, 6, 0, tzinfo=UTC)
    log_mood(db_path, score=3, label="tired", now_utc=now)
    summary = get_daily_summary(db_path, now_utc=now)
    assert len(summary["moods"]) == 1
    assert summary["moods"][0]["label"] == "tired"
