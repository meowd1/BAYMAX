"""SQLite connection and idempotent schema migration (WAL mode)."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS profile (
  user_id TEXT PRIMARY KEY DEFAULT 'demo',
  name TEXT,
  language_pref TEXT DEFAULT 'auto',
  water_goal_ml INTEGER DEFAULT 2000,
  glass_ml INTEGER DEFAULT 250,
  timezone TEXT DEFAULT 'Asia/Kolkata',
  location_enabled INTEGER DEFAULT 0,
  proactive_suggestions INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT DEFAULT 'demo',
  room TEXT,
  started_at TEXT,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS water_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  amount_ml INTEGER NOT NULL CHECK(amount_ml BETWEEN 1 AND 2000),
  label TEXT,
  logged_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_water_time ON water_logs(user_id, logged_at);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  title TEXT NOT NULL,
  due_at TEXT NOT NULL,
  repeat TEXT DEFAULT 'none' CHECK(repeat IN ('none', 'daily')),
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'fired', 'done', 'cancelled')),
  created_at TEXT NOT NULL,
  fired_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_rem_due ON reminders(status, due_at);

CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  text TEXT NOT NULL,
  category TEXT DEFAULT 'other',
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'saved', 'deleted')),
  confirmed_via TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mood_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  score INTEGER CHECK(score BETWEEN 1 AND 5),
  label TEXT,
  note TEXT,
  logged_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  seq INTEGER,
  ts INTEGER,
  type TEXT,
  data TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, seq);

CREATE TABLE IF NOT EXISTS alarms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  label TEXT NOT NULL DEFAULT 'Alarm',
  time_of_day TEXT NOT NULL,
  repeat TEXT NOT NULL DEFAULT 'none',
  next_ring_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'ringing', 'snoozed', 'dismissed', 'cancelled')),
  snooze_until TEXT,
  auto_snoozed_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alarms_ring ON alarms(status, next_ring_at);

CREATE TABLE IF NOT EXISTS schedule_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  location TEXT,
  notes TEXT,
  remind_before_min INTEGER DEFAULT 15,
  notified_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cancelled')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_schedule_start ON schedule_items(user_id, status, starts_at);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT DEFAULT 'demo',
  title TEXT NOT NULL,
  notes TEXT,
  due_at TEXT,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'done', 'deleted')),
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(user_id, status, due_at);
"""


def connect(db_path: str) -> sqlite3.Connection:
    """Open a SQLite connection configured with WAL mode, busy timeout, and Row factory."""
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=5.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def session_scope(db_path: str) -> Iterator[sqlite3.Connection]:
    """Context manager that opens, commits/rolls back, and closes a DB connection."""
    conn = connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def migrate(
    db_path: str,
    *,
    water_goal_ml: int = 2000,
    glass_ml: int = 250,
    timezone: str = "Asia/Kolkata",
) -> None:
    """Idempotently initialize schema and ensure the default demo profile exists."""
    with session_scope(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(profile)").fetchall()}
        if "location_enabled" not in cols:
            conn.execute("ALTER TABLE profile ADD COLUMN location_enabled INTEGER DEFAULT 0")
        if "proactive_suggestions" not in cols:
            conn.execute("ALTER TABLE profile ADD COLUMN proactive_suggestions INTEGER DEFAULT 0")
        conn.execute(
            """
            INSERT OR IGNORE INTO profile (user_id, water_goal_ml, glass_ml, timezone)
            VALUES ('demo', ?, ?, ?)
            """,
            (water_goal_ml, glass_ml, timezone),
        )


def check_db(db_path: str) -> bool:
    """Verify the database is reachable and responds to a simple query."""
    try:
        with session_scope(db_path) as conn:
            row = conn.execute("SELECT 1").fetchone()
            return row is not None and row[0] == 1
    except sqlite3.Error:
        return False
