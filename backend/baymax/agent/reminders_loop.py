"""Background reminder polling loop inside an active AgentSession."""

from __future__ import annotations

import asyncio
import logging

from livekit.agents import AgentSession

from baymax.agent.events import EventPublisher
from baymax.core.reminders import pop_due_reminders

logger = logging.getLogger("baymax.reminders_loop")


async def run_reminders_loop(
    *,
    db_path: str,
    session: AgentSession,
    events: EventPublisher,
    poll_interval_s: float = 5.0,
) -> None:
    """Poll SQLite for due pending reminders while the session is live and speak them."""
    while True:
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
        await asyncio.sleep(poll_interval_s)
