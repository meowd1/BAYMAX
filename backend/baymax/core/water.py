"""Pure SQLite water-tracking service."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope


def local_day_utc_bounds(tz_name: str, now_utc: datetime | None = None) -> tuple[str, str]:
    """Return UTC ISO-8601 [start, end) bounds for today's local calendar day."""
    tz = ZoneInfo(tz_name)
    now = (now_utc or datetime.now(UTC)).astimezone(tz)
    start_local = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end_local = start_local + timedelta(days=1)
    return (
        start_local.astimezone(UTC).isoformat(),
        end_local.astimezone(UTC).isoformat(),
    )


def log_water(
    db_path: str,
    *,
    amount_ml: int,
    label: str | None = None,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Record a water/drink intake row and return today's updated totals."""
    if not (1 <= amount_ml <= 2000):
        raise ValueError("amount_ml must be between 1 and 2000")
    ts = (now_utc or datetime.now(UTC)).astimezone(UTC)
    with session_scope(db_path) as conn:
        conn.execute(
            """
            INSERT INTO water_logs (user_id, amount_ml, label, logged_at)
            VALUES (?, ?, ?, ?)
            """,
            (user_id, amount_ml, label, ts.isoformat()),
        )
    status = get_water_status(db_path, tz_name=tz_name, user_id=user_id, now_utc=ts)
    return {
        "added_ml": amount_ml,
        "total_ml": status["total_ml"],
        "goal_ml": status["goal_ml"],
        "remaining_ml": status["remaining_ml"],
    }


def get_water_status(
    db_path: str,
    *,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Return today's water total, goal, remaining amount, and logs."""
    start_iso, end_iso = local_day_utc_bounds(tz_name, now_utc=now_utc)
    with session_scope(db_path) as conn:
        prof = conn.execute(
            "SELECT water_goal_ml FROM profile WHERE user_id = ?",
            (user_id,),
        ).fetchone()
        goal_ml = int(prof["water_goal_ml"]) if prof else 2000

        rows = conn.execute(
            """
            SELECT id, amount_ml, label, logged_at
            FROM water_logs
            WHERE user_id = ? AND logged_at >= ? AND logged_at < ?
            ORDER BY logged_at ASC
            """,
            (user_id, start_iso, end_iso),
        ).fetchall()

    logs = [
        {
            "id": r["id"],
            "amount_ml": int(r["amount_ml"]),
            "label": r["label"],
            "logged_at": r["logged_at"],
        }
        for r in rows
    ]
    total_ml = sum(item["amount_ml"] for item in logs)
    return {
        "total_ml": total_ml,
        "goal_ml": goal_ml,
        "remaining_ml": max(0, goal_ml - total_ml),
        "last_logged_at": logs[-1]["logged_at"] if logs else None,
        "logs": logs,
    }
