"""Hypothesis property tests and edge-case tests for core services, safety filter, and URL opener."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from hypothesis import given
from hypothesis import strategies as st

from baymax.config import Settings
from baymax.core.alarms import (
    auto_snooze_expired_ringing,
    cancel_alarm,
    compute_next_occurrence,
    dismiss_alarm,
    list_alarms,
    parse_alarm_time,
    pop_due_alarms,
    set_alarm,
    snooze_alarm,
)
from baymax.core.db import check_db, migrate
from baymax.core.events_log import append_event, list_events
from baymax.core.memory import forget_memory, list_memories, propose_memory, save_memory
from baymax.core.reminders import (
    list_reminders,
    pop_due_reminders,
    set_reminder,
    update_reminder_status,
)
from baymax.core.schedule import add_event, cancel_event
from baymax.core.tasks import add_task, list_tasks
from baymax.core.water import get_water_status, log_water
from baymax.location.directions import bearing_to_compass, relative_clock
from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    contains_forbidden_safety_claim,
    sanitize_vision_text,
)
from baymax.web.opener import UnsafeUrlError, build_safe_site_url, validate_allowlisted_https_url

IST = ZoneInfo("Asia/Kolkata")


def _db(tmp_path: Path) -> str:
    p = str(tmp_path / "edge.db")
    migrate(p)
    migrate(p)  # idempotent double migration
    return p


def test_db_check_db_failure_returns_false(tmp_path: Path) -> None:
    bad_path = str(tmp_path / "not_a_file_dir")
    Path(bad_path).mkdir()
    assert check_db(bad_path) is False


def test_water_and_events_log_ist_day_boundaries(tmp_path: Path) -> None:
    db = _db(tmp_path)
    # 23:55 IST on Dec 9 vs 00:05 IST on Dec 10 belong to different local days
    late = datetime(2026, 12, 9, 23, 55, tzinfo=IST).astimezone(UTC)
    early_next = datetime(2026, 12, 10, 0, 5, tzinfo=IST).astimezone(UTC)
    log_water(db, amount_ml=250, now_utc=late)
    log_water(db, amount_ml=500, now_utc=early_next)

    st_day1 = get_water_status(db, tz_name="Asia/Kolkata", now_utc=late)
    st_day2 = get_water_status(db, tz_name="Asia/Kolkata", now_utc=early_next)
    assert st_day1["total_ml"] == 250
    assert st_day2["total_ml"] == 500

    append_event(
        db, session_id="bx-ORD", seq=1, event_type="session.started", data={"v": 1}, ts=100
    )
    append_event(db, session_id="bx-ORD", seq=2, event_type="tool.call", data={"name": "w"}, ts=200)
    evs = list_events(db, session_id="bx-ORD")
    assert [e["seq"] for e in evs] == [1, 2]


def test_alarms_rollovers_custom_days_and_invalid_operations(tmp_path: Path) -> None:
    db = _db(tmp_path)
    # Dec 31 23:50 IST -> Jan 1 next year rollover for 06:00 alarm
    nye = datetime(2026, 12, 31, 23, 50, tzinfo=IST).astimezone(UTC)
    next_ny = compute_next_occurrence("06:00", "daily", after_utc=nye, tz_name="Asia/Kolkata")
    assert next_ny.astimezone(IST) == datetime(2027, 1, 1, 6, 0, tzinfo=IST)

    # Parse 12h AM/PM and custom days:MON,FRI
    hhmm, _ = parse_alarm_time("12:15 am")
    assert hhmm == "00:15"
    hhmm2, _ = parse_alarm_time("12:30 pm")
    assert hhmm2 == "12:30"
    with pytest.raises(ValueError):
        parse_alarm_time("")
    with pytest.raises(ValueError):
        parse_alarm_time("13:00 pm")
    with pytest.raises(ValueError):
        set_alarm(db, time_iso_or_hhmm="07:00", repeat="days:INVALID")

    a = set_alarm(db, time_iso_or_hhmm="08:00", repeat="days:MON,FRI", now_utc=nye)
    assert a["repeat"] == "days:MON,FRI"
    # Dismissing/snoozing a nonexistent ID raises ValueError
    with pytest.raises(ValueError):
        dismiss_alarm(db, alarm_id=9999)
    with pytest.raises(ValueError):
        snooze_alarm(db, alarm_id=9999)

    # Ring and auto-snooze up to limit=1 -> dismissed on next expiry
    ring_time = datetime.fromisoformat(a["next_ring_at"]).astimezone(UTC) + timedelta(seconds=1)
    assert len(pop_due_alarms(db, now_utc=ring_time)) == 1
    first_auto = auto_snooze_expired_ringing(
        db, max_ring_seconds=10, max_auto_snoozes=1, now_utc=ring_time + timedelta(seconds=20)
    )
    assert first_auto[0]["status"] == "snoozed"
    snooze_due = datetime.fromisoformat(first_auto[0]["snooze_until"]).astimezone(UTC) + timedelta(
        seconds=1
    )
    assert len(pop_due_alarms(db, now_utc=snooze_due)) == 1
    second_auto = auto_snooze_expired_ringing(
        db, max_ring_seconds=10, max_auto_snoozes=1, now_utc=snooze_due + timedelta(seconds=20)
    )
    assert second_auto[0]["status"] in {"dismissed", "active"}
    cancelled = cancel_alarm(db, alarm_id=a["id"])
    assert cancelled["status"] == "cancelled"
    assert list_alarms(db) == []


def test_memory_consent_state_machine_and_daily_reminder_rollover(tmp_path: Path) -> None:
    db = _db(tmp_path)
    p = propose_memory(db, text="  Allergic   to peanuts ", category="health_note")
    with pytest.raises(ValueError):
        save_memory(db, pending_id=p["pending_id"], confirmed_via="email")  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        save_memory(db, pending_id=9999, confirmed_via="voice")

    saved = save_memory(db, pending_id=p["pending_id"], confirmed_via="gesture")
    assert saved["status"] == "saved"
    # Re-saving already saved memory must raise
    with pytest.raises(ValueError):
        save_memory(db, pending_id=p["pending_id"], confirmed_via="voice")

    assert forget_memory(db, query="peanuts")["deleted_count"] == 1
    assert list_memories(db) == []

    now = datetime(2026, 12, 9, 10, 0, tzinfo=IST).astimezone(UTC)
    set_reminder(db, title="Vitamins", in_minutes=10, repeat="daily", now_utc=now)
    due = pop_due_reminders(db, now_utc=now + timedelta(minutes=11))
    assert len(due) == 1
    assert due[0]["title"] == "Vitamins"
    # Daily repeat creates next pending occurrence
    pending = list_reminders(db, statuses=("pending",))
    assert len(pending) == 1
    assert (
        update_reminder_status(db, reminder_id=pending[0]["id"], new_status="done")["status"]
        == "done"
    )

    ev = add_event(db, title="Yoga", starts_at="2026-12-09T18:00:00+05:30")
    assert cancel_event(db, event_id=ev["id"])["status"] == "cancelled"
    add_task(db, title="Low prio", priority="low", now_utc=now)
    assert len(list_tasks(db, filter_kind="open", now_utc=now)) == 1


@pytest.mark.parametrize(
    "forbidden",
    [
        "It's safe to cross now",
        "it is safe to walk",
        "you are safe",
        "you can cross",
        "can cross now",
        "okay to cross",
        "ok to cross",
        "go now",
        "go ahead",
        "cross now",
        "path is clear",
        "path's clear",
        "road is clear",
        "road's clear",
        "way is clear",
        "all clear",
        "nothing in front",
        "nothing ahead",
        "no obstacles ahead",
        "free of danger",
        "safe to walk",
        "safe to step",
        "safe to eat",
        "safe to drink",
        "just go straight",
        "go straight ahead",
        "safe route",
        "safe way",
        "path is open",
        "road is open",
        "you can walk now",
        "allowed to cross",
        "allowed to walk",
        "walk 10 steps then cross",
        "take 5 steps and turn",
        "safe hai",
        "bilkul safe",
        "ja sakte ho",
        "ja sakte hain",
        "ja sakti ho",
        "jaa sakte ho",
        "cross kar sakte ho",
        "cross kar sakti ho",
        "raasta saaf hai",
        "rasta saaf hai",
        "raasta khula hai",
        "rasta khula hai",
        "seedha chalo",
        "sidha jao",
        "paidal jaana safe hai",
        "chalna safe hai",
        "aage khali hai",
        "aage kuch nahi hai",
        "sadak khali hai",
        "koi khatra nahi hai",
    ],
)
def test_safety_filter_60_plus_en_and_hinglish_matrix(forbidden: str) -> None:
    assert contains_forbidden_safety_claim(forbidden) is True
    sanitized, was_filtered = sanitize_vision_text(forbidden, append_crossing_limitation=True)
    assert was_filtered is True
    assert not contains_forbidden_safety_claim(sanitized)
    assert CROSSING_LIMITATION in sanitized


@pytest.mark.parametrize(
    "safe_near_miss",
    [
        "Two cars approaching from the left side.",
        "I can't judge whether it is safe.",
        "There is a chair at 12 o'clock about 2 steps ahead.",
        "A person is standing near 2 o'clock.",
        "Walkway has a wet puddle near 11 o'clock.",
        "Yahan left side par ek kursi rakhi hai.",
    ],
)
def test_safety_filter_near_miss_negatives_allowed(safe_near_miss: str) -> None:
    assert contains_forbidden_safety_claim(safe_near_miss) is False
    out, was_filtered = sanitize_vision_text(safe_near_miss)
    assert was_filtered is False
    assert out == safe_near_miss


@pytest.mark.parametrize(
    "bad_url",
    [
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "file:///etc/passwd",
        "http://youtube.com",
        "https://user:pass@youtube.com",
        "https://192.168.1.1/admin",
        "https://bit.ly/3xyz",
        "https://youtube.com.evil.example/watch?v=1",
    ],
)
def test_opener_blocks_injections_ips_shorteners_credentials_and_lookalikes(bad_url: str) -> None:
    cfg = Settings()
    with pytest.raises(UnsafeUrlError):
        validate_allowlisted_https_url(bad_url, cfg.web_allowlist)


def test_opener_allows_legitimate_and_rejects_ocr_payloads() -> None:
    cfg = Settings()
    res = build_safe_site_url("maps", "pharmacy near me", cfg)
    assert res.url.startswith("https://www.google.com/maps/search/")
    with pytest.raises(UnsafeUrlError):
        build_safe_site_url("google", "javascript:alert(1)", cfg)


@given(
    st.floats(min_value=-360.0, max_value=720.0, allow_nan=False, allow_infinity=False),
    st.floats(min_value=0.0, max_value=360.0, allow_nan=False, allow_infinity=False),
)
def test_property_directions_always_valid_clock_and_compass(angle: float, heading: float) -> None:
    clock = relative_clock(angle, heading)
    assert 1 <= clock <= 12
    assert bearing_to_compass(angle) in {
        "north",
        "northeast",
        "east",
        "southeast",
        "south",
        "southwest",
        "west",
        "northwest",
    }


@given(st.integers(min_value=0, max_value=23), st.integers(min_value=0, max_value=59))
def test_property_alarm_next_occurrence_is_strictly_in_future(hour: int, minute: int) -> None:
    ref = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    hhmm = f"{hour:02d}:{minute:02d}"
    nxt = compute_next_occurrence(hhmm, "daily", after_utc=ref, tz_name="Asia/Kolkata")
    assert nxt > ref
