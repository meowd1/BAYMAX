"""Protocol event publisher on LiveKit data channel (baymax.events) + SQLite event log."""

from __future__ import annotations

import json
import logging
import time
import uuid
from typing import Any

from livekit import rtc

from baymax.core.events_log import append_event

logger = logging.getLogger("baymax.events")


class EventPublisher:
    """Emits v1 protocol envelopes on `baymax.events` and persists metadata to SQLite."""

    def __init__(self, *, room: rtc.Room | None, session_id: str, db_path: str) -> None:
        self._room = room
        self._session_id = session_id
        self._db_path = db_path
        self._seq = 0

    async def emit(
        self, event_type: str, data: dict[str, Any], *, persist: bool = True
    ) -> dict[str, Any]:
        """Build envelope, publish reliably to room data channel, and optionally append to SQLite."""
        self._seq += 1
        ts = int(time.time() * 1000)
        envelope = {
            "v": 1,
            "id": str(uuid.uuid4()),
            "seq": self._seq,
            "ts": ts,
            "session": self._session_id,
            "type": event_type,
            "data": data,
        }

        if persist:
            try:
                append_event(
                    self._db_path,
                    session_id=self._session_id,
                    seq=self._seq,
                    event_type=event_type,
                    data=data,
                    ts=ts,
                )
            except Exception:
                logger.exception("Failed to append event %s to SQLite", event_type)

        if self._room is not None and self._room.isconnected():
            try:
                await self._room.local_participant.publish_data(
                    json.dumps(envelope, ensure_ascii=False),
                    reliable=True,
                    topic="baymax.events",
                )
            except Exception:
                logger.exception("Failed to publish data event %s", event_type)

        return envelope
