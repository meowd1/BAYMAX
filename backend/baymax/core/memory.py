"""Pure SQLite consent-based memory service."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from baymax.core.db import session_scope

VALID_CATEGORIES = {"preference", "routine", "health_note", "other"}


def propose_memory(
    db_path: str,
    *,
    text: str,
    category: str = "other",
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Create a pending memory row; never active until explicit user consent."""
    clean = " ".join(text.split()).strip()[:200]
    if not clean:
        raise ValueError("Memory text cannot be empty.")
    cat = category if category in VALID_CATEGORIES else "other"
    created = (now_utc or datetime.now(UTC)).astimezone(UTC).isoformat()
    with session_scope(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO memories (user_id, text, category, status, created_at)
            VALUES (?, ?, ?, 'pending', ?)
            """,
            (user_id, clean, cat, created),
        )
        mem_id = int(cur.lastrowid or 0)
    return {"pending_id": mem_id, "text": clean, "category": cat, "status": "pending"}


def save_memory(
    db_path: str,
    *,
    pending_id: int,
    confirmed_via: str,
    user_id: str = "demo",
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Persist a pending memory only after explicit voice or gesture confirmation."""
    if confirmed_via not in {"voice", "gesture"}:
        raise ValueError("confirmed_via must be 'voice' or 'gesture'")
    confirmed_at = (now_utc or datetime.now(UTC)).astimezone(UTC).isoformat()
    with session_scope(db_path) as conn:
        row = conn.execute(
            "SELECT id, text, category, status FROM memories WHERE id = ? AND user_id = ?",
            (pending_id, user_id),
        ).fetchone()
        if row is None:
            raise ValueError(f"Memory {pending_id} not found.")
        if row["status"] != "pending":
            raise ValueError(f"Memory {pending_id} is not pending (status={row['status']}).")
        conn.execute(
            """
            UPDATE memories
            SET status = 'saved', confirmed_via = ?, confirmed_at = ?
            WHERE id = ?
            """,
            (confirmed_via, confirmed_at, pending_id),
        )
        return {
            "id": int(row["id"]),
            "text": row["text"],
            "category": row["category"],
            "status": "saved",
            "confirmed_via": confirmed_via,
            "confirmed_at": confirmed_at,
        }


def list_memories(db_path: str, *, user_id: str = "demo") -> list[dict[str, Any]]:
    """Return saved memories only."""
    with session_scope(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, text, category, confirmed_via, confirmed_at, created_at
            FROM memories
            WHERE user_id = ? AND status = 'saved'
            ORDER BY id ASC
            """,
            (user_id,),
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "text": r["text"],
            "category": r["category"],
            "confirmed_via": r["confirmed_via"],
            "confirmed_at": r["confirmed_at"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def forget_memory(
    db_path: str,
    *,
    query: str | None = None,
    memory_id: int | None = None,
    user_id: str = "demo",
) -> dict[str, Any]:
    """Mark matching saved/pending memories as deleted."""
    with session_scope(db_path) as conn:
        if memory_id is not None:
            cur = conn.execute(
                """
                UPDATE memories SET status = 'deleted'
                WHERE id = ? AND user_id = ? AND status != 'deleted'
                """,
                (memory_id, user_id),
            )
            return {"deleted_count": int(cur.rowcount)}
        if query and query.strip():
            like = f"%{query.strip()}%"
            cur = conn.execute(
                """
                UPDATE memories SET status = 'deleted'
                WHERE user_id = ? AND status != 'deleted' AND text LIKE ?
                """,
                (user_id, like),
            )
            return {"deleted_count": int(cur.rowcount)}
    return {"deleted_count": 0}
