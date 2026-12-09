"""Pure SQLite tasks / to-do service with overdue, today, and priority ordering."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from baymax.core.db import session_scope

_PRIORITY_RANK = {"high": 0, "normal": 1, "low": 2}


def _parse_due(raw: str | None, tz_name: str) -> str | None:
    if not raw or not raw.strip():
        return None
    tz = ZoneInfo(tz_name)
    text = raw.strip()
    if len(text) == 10 and text[4] == "-" and text[7] == "-":
        # Date-only string defaults to 23:59 local time
        dt = datetime.fromisoformat(f"{text}T23:59:00").replace(tzinfo=tz)
        return dt.astimezone(UTC).isoformat()
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=tz)
    return dt.astimezone(UTC).isoformat()


def _format_task(row: Any, *, tz_name: str, now_utc: datetime) -> dict[str, Any]:
    tz = ZoneInfo(tz_name)
    local_now = now_utc.astimezone(tz)
    due_iso = row["due_at"]
    due_local = None
    is_overdue = False
    is_due_today = False
    due_label = "No due date"

    if due_iso:
        due_utc = datetime.fromisoformat(due_iso).astimezone(UTC)
        due_dt_local = due_utc.astimezone(tz)
        due_local = due_dt_local.strftime("%Y-%m-%d %H:%M %Z")
        if row["status"] == "open":
            if due_utc < now_utc:
                is_overdue = True
                due_label = "Overdue"
            elif due_dt_local.date() == local_now.date():
                is_due_today = True
                due_label = f"Today {due_dt_local.strftime('%H:%M')}"
            elif due_dt_local.date() == (local_now.date() + timedelta(days=1)):
                due_label = f"Tomorrow {due_dt_local.strftime('%H:%M')}"
            else:
                due_label = due_dt_local.strftime("%b %d")
        else:
            due_label = due_dt_local.strftime("%b %d")

    return {
        "id": int(row["id"]),
        "title": row["title"],
        "notes": row["notes"],
        "due_at": due_iso,
        "due_at_local": due_local,
        "due_label": due_label,
        "is_overdue": is_overdue,
        "is_due_today": is_due_today,
        "priority": row["priority"],
        "status": row["status"],
        "completed_at": row["completed_at"],
    }


def add_task(
    db_path: str,
    *,
    title: str,
    due_at: str | None = None,
    notes: str | None = None,
    priority: str = "normal",
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Create an open task."""
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Task title cannot be empty.")
    prio = (priority or "normal").strip().lower()
    if prio not in _PRIORITY_RANK:
        raise ValueError("priority must be 'low', 'normal', or 'high'.")

    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    due_iso = _parse_due(due_at, tz_name)
    created_iso = current.isoformat()

    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO tasks (user_id, title, notes, due_at, priority, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'open', ?)
            """,
            (user_id, clean_title, notes.strip() if notes else None, due_iso, prio, created_iso),
        )
        tid = int(cur.lastrowid or 0)
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
    return _format_task(row, tz_name=tz_name, now_utc=current)


def list_tasks(
    db_path: str,
    *,
    filter_kind: str = "open",
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """List tasks ordered: overdue first, due today next, high priority first."""
    fk = (filter_kind or "open").strip().lower()
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    target_status = "done" if fk == "done" else "open"

    with session_scope(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM tasks WHERE user_id = ? AND status = ?",
            (user_id, target_status),
        ).fetchall()

    items = [_format_task(r, tz_name=tz_name, now_utc=current) for r in rows]
    if fk == "today":
        items = [t for t in items if t["is_overdue"] or t["is_due_today"]]
    elif fk == "overdue":
        items = [t for t in items if t["is_overdue"]]

    def _sort_key(t: dict[str, Any]) -> tuple[int, int, int, str, int]:
        bucket = 0 if t["is_overdue"] else (1 if t["is_due_today"] else 2)
        prio = _PRIORITY_RANK.get(str(t["priority"]), 1)
        has_due = 0 if t["due_at"] else 1
        return (bucket, prio, has_due, str(t["due_at"] or ""), int(t["id"]))

    items.sort(key=_sort_key)
    return items


def complete_task(
    db_path: str,
    *,
    id_or_title: int | str,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Mark an open task done by integer id or title substring match."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    done_iso = current.isoformat()

    with session_scope(db_path) as conn:
        row = None
        if isinstance(id_or_title, int) or str(id_or_title).strip().isdigit():
            tid = int(str(id_or_title).strip())
            row = conn.execute(
                "SELECT * FROM tasks WHERE id = ? AND user_id = ? AND status = 'open'",
                (tid, user_id),
            ).fetchone()
        else:
            needle = str(id_or_title).strip().lower()
            candidates = conn.execute(
                "SELECT * FROM tasks WHERE user_id = ? AND status = 'open' ORDER BY id ASC",
                (user_id,),
            ).fetchall()
            for c in candidates:
                if str(c["title"]).lower() == needle:
                    row = c
                    break
            if row is None:
                for c in candidates:
                    if needle and needle in str(c["title"]).lower():
                        row = c
                        break
        if row is None:
            raise ValueError(f"Open task matching '{id_or_title}' not found.")

        tid = int(row["id"])
        conn.execute(
            "UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?",
            (done_iso, tid),
        )
        updated = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
    return _format_task(updated, tz_name=tz_name, now_utc=current)


def delete_task(
    db_path: str,
    *,
    task_id: int,
    tz_name: str = "Asia/Kolkata",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Soft-delete a task by id."""
    current = (now_utc or datetime.now(UTC)).astimezone(UTC)
    with session_scope(db_path) as conn:
        cur = conn.execute(
            "UPDATE tasks SET status = 'deleted' WHERE id = ? AND user_id = ?",
            (task_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError(f"Task {task_id} not found.")
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _format_task(row, tz_name=tz_name, now_utc=current)
