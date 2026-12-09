"""Pure daily summary aggregator over SQLite."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope
from baymax.core.memory import list_memories
from baymax.core.mood import list_moods_today
from baymax.core.schedule import list_schedule
from baymax.core.tasks import list_tasks
from baymax.core.water import get_water_status, local_day_utc_bounds


def get_daily_summary(
    db_path: str,
    *,
    date_str: str | None = None,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Aggregate today's (or specified YYYY-MM-DD local date's) water, reminders, and moods."""
    tz = ZoneInfo(tz_name)
    if date_str:
        target_local = datetime.fromisoformat(f"{date_str}T12:00:00").replace(tzinfo=tz)
        ref_utc = target_local.astimezone(UTC)
    else:
        ref_utc = (now_utc or datetime.now(UTC)).astimezone(UTC)

    start_iso, end_iso = local_day_utc_bounds(tz_name, now_utc=ref_utc)
    water = get_water_status(db_path, tz_name=tz_name, user_id=user_id, now_utc=ref_utc)
    moods = list_moods_today(db_path, tz_name=tz_name, user_id=user_id, now_utc=ref_utc)
    memories = list_memories(db_path, user_id=user_id)

    now_iso = (now_utc or datetime.now(UTC)).astimezone(UTC).isoformat()
    with session_scope(db_path) as conn:
        rem_rows = conn.execute(
            """
            SELECT id, title, due_at, status
            FROM reminders
            WHERE user_id = ? AND due_at >= ? AND due_at < ?
            ORDER BY due_at ASC
            """,
            (user_id, start_iso, end_iso),
        ).fetchall()

    done: list[str] = []
    pending: list[str] = []
    missed: list[str] = []
    for r in rem_rows:
        st = r["status"]
        if st == "done":
            done.append(r["title"])
        elif st == "fired" or (st == "pending" and r["due_at"] < now_iso):
            missed.append(r["title"])
        elif st == "pending":
            pending.append(r["title"])

    schedule_today = list_schedule(
        db_path, range_kind="today", tz_name=tz_name, user_id=user_id, now_utc=ref_utc
    )
    tasks_open = list_tasks(
        db_path, filter_kind="open", tz_name=tz_name, user_id=user_id, now_utc=ref_utc
    )

    return {
        "date": ref_utc.astimezone(tz).strftime("%Y-%m-%d"),
        "water": {
            "total_ml": water["total_ml"],
            "goal_ml": water["goal_ml"],
            "remaining_ml": water["remaining_ml"],
        },
        "reminders": {
            "done": done,
            "pending": pending,
            "missed": missed,
        },
        "schedule_today": schedule_today,
        "tasks_open": tasks_open,
        "moods": moods,
        "memories_count": len(memories),
    }
