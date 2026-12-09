"""Coverage tests for reminders_loop, worker client messages/alerts, and remaining BaymaxAgent tools."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from baymax.agent.baymax_agent import BaymaxAgent
from baymax.agent.events import EventPublisher
from baymax.agent.prompts import build_instructions
from baymax.agent.reminders_loop import run_scheduler_tick
from baymax.agent.worker import _handle_client_message, handle_guardian_alert
from baymax.config import Settings
from baymax.core.alarms import pop_due_alarms, set_alarm
from baymax.core.db import migrate
from baymax.core.reminders import set_reminder
from baymax.core.schedule import add_event


class _FakeParticipant:
    """Labeled test double recording RPC & publish calls."""

    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []
        self.rpcs: list[tuple[str, str, str]] = []

    async def publish_data(self, payload: str, *, reliable: bool = True, topic: str = "") -> None:
        self.published.append((topic, payload))

    async def perform_rpc(
        self, *, destination_identity: str, method: str, payload: str, response_timeout: float = 5.0
    ) -> str:
        self.rpcs.append((destination_identity, method, payload))
        return json.dumps({"ok": True})


class _FakeRoom:
    """Labeled test double for rtc.Room."""

    def __init__(self) -> None:
        self.local_participant = _FakeParticipant()

    def isconnected(self) -> bool:
        return True


def test_unified_scheduler_tick_reminders_alarms_and_pre_reminders(tmp_path) -> None:
    from zoneinfo import ZoneInfo

    db = str(tmp_path / "sched.db")
    migrate(db)
    now = datetime.now(UTC)
    past_local = (now - timedelta(minutes=2)).astimezone(ZoneInfo("Asia/Kolkata"))
    # Create alarm scheduled 2 minutes ago so it rings immediately and auto-snoozes
    a = set_alarm(
        db,
        time_iso_or_hhmm=past_local.strftime("%H:%M"),
        label="Morning",
        now_utc=now - timedelta(minutes=3),
    )
    pop_due_alarms(
        db, now_utc=datetime.fromisoformat(a["next_ring_at"]).astimezone(UTC) + timedelta(seconds=1)
    )
    # Due reminder
    set_reminder(db, title="Stretch legs", in_minutes=1, now_utc=now - timedelta(minutes=5))
    # Upcoming schedule event within remind_before_min
    soon_local = (now + timedelta(minutes=5)).isoformat()
    add_event(db, title="Doctor", starts_at=soon_local, remind_before_min=15)

    session = MagicMock()
    session.generate_reply = AsyncMock()
    events = MagicMock()
    events.emit = AsyncMock()

    asyncio.run(
        run_scheduler_tick(
            db_path=db,
            session=session,
            events=events,
            alarm_max_ring_seconds=0,
            alarm_max_auto_snoozes=2,
            is_guiding=lambda: False,
            is_guide_alert_active=lambda: False,
        )
    )
    types = [c.args[0] for c in events.emit.call_args_list]
    assert "alarm.snoozed" in types
    assert "reminder.due" in types
    assert "schedule.updated" in types


def test_worker_handle_all_client_messages_and_alerts(tmp_path) -> None:
    db = str(tmp_path / "wk.db")
    migrate(db)
    cfg = Settings(baymax_db_path=db)

    agent = MagicMock()
    agent.pending_location_consent = True
    agent.pending_memory_id = None
    agent.guiding = True
    agent.enable_location = AsyncMock()
    agent.save_memory = AsyncMock()
    agent.stop_guiding = AsyncMock()
    agent.location_off = AsyncMock()
    agent.snooze_alarm = AsyncMock()
    agent.dismiss_alarm = AsyncMock()
    agent.complete_task = AsyncMock()
    agent.delete_task = AsyncMock()
    agent.media_control = AsyncMock()
    agent._post_internal = AsyncMock(return_value=(200, {"ok": True}))

    session = MagicMock()
    session.interrupt = MagicMock()
    session.shutdown = MagicMock()
    session.generate_reply = AsyncMock()
    events = MagicMock()
    events.emit = AsyncMock()

    async def _run() -> None:
        for msg in [
            {"type": "gesture.detected", "data": {"gesture": "palm_stop"}},
            {"type": "gesture.detected", "data": {"gesture": "thumbs_up"}},
            {"type": "device.visibility", "data": {"hidden": True}},
            {"type": "device.heading", "data": {"heading_deg": 180.0, "source": "absolute"}},
            {"type": "location.consent", "data": {"enabled": False}},
            {"type": "task.action", "data": {"id": 1, "action": "complete"}},
            {"type": "task.action", "data": {"id": 2, "action": "delete"}},
            {"type": "media.action", "data": {"action": "pause"}},
            {"type": "web.opened", "data": {"site": "youtube"}},
            {"type": "client.rest", "data": {}},
        ]:
            await _handle_client_message(
                msg, agent=agent, session=session, events=events, cfg=cfg, room_name="bx-WK"
            )

        # Thumbs up for pending memory
        agent.pending_location_consent = False
        agent.pending_memory_id = 7
        await _handle_client_message(
            {"type": "gesture.detected", "data": {"gesture": "thumbs_up"}},
            agent=agent,
            session=session,
            events=events,
            cfg=cfg,
            room_name="bx-WK",
        )

        # Alerts: quota, stale discarded, stop interrupts
        assert (
            await handle_guardian_alert(
                {"type": "vision.quota", "message": "I need a short rest."},
                session=session,
                events=events,
                agent=agent,
            )
            is True
        )
        assert (
            await handle_guardian_alert(
                {"type": "guide.alert", "urgency": "info", "text": "old", "captured_at": 1.0},
                session=session,
                events=events,
                now=100.0,
            )
            is False
        )
        assert (
            await handle_guardian_alert(
                {
                    "type": "guide.alert",
                    "urgency": "stop",
                    "text": "Chair close",
                    "captured_at": 99.5,
                },
                session=session,
                events=events,
                now=100.0,
                agent=agent,
            )
            is True
        )

    asyncio.run(_run())
    session.interrupt.assert_called()
    session.shutdown.assert_called_once()
    agent.stop_guiding.assert_awaited_once()
    agent.media_control.assert_awaited_once_with(action="pause")


def test_agent_vision_location_consent_no_coords_and_media_tools(monkeypatch, tmp_path) -> None:
    db = str(tmp_path / "agt2.db")
    migrate(db)
    cfg = Settings(baymax_db_path=db, youtube_api_key="yt-k")
    room = _FakeRoom()
    pub = EventPublisher(room=room, session_id="bx-A2", db_path=db)  # type: ignore[arg-type]
    agent = BaymaxAgent(
        instructions=build_instructions(cfg),
        settings=cfg,
        events=pub,
        room=room,  # type: ignore[arg-type]
        room_name="bx-A2",
        target_identity="phone-a2",
    )

    async def _fake_post(path: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        if path == "/api/vision/analyze":
            return 200, {
                "task": body["task"],
                "result": {"scene_quality": "ok"},
                "filtered_summary": "A ceramic mug on the desk.",
                "was_filtered": False,
                "captured_at": 100.0,
            }
        if path == "/api/vision/guide":
            return 200, {"active": bool(body["active"])}
        if path == "/api/location/where":
            return 200, {
                "summary": "Near Indiranagar",
                "emergency_readout": "Indiranagar",
                "approximate": True,
            }
        if path == "/api/location/nearby":
            return 200, {
                "places": [{"name": "MedPlus"}],
                "summary": "MedPlus at 12 o'clock",
                "approximate": True,
            }
        if path == "/api/location/suggest":
            return 200, {
                "suggestions": ["Warm 32C day, drink water."],
                "weather": {"temperature_c": 32},
            }
        if path == "/api/location/clear":
            return 200, {"cleared": True}
        return 200, {}

    monkeypatch.setattr(agent, "_post_internal", _fake_post)

    async def _fake_search(q: str, max_results: int = 3):
        return [
            SimpleNamespace(
                id="abc123",
                title="Rain Sounds",
                channel="Ambient",
                duration="3:20",
                to_dict=lambda: {
                    "id": "abc123",
                    "title": "Rain Sounds",
                    "channel": "Ambient",
                    "duration": "3:20",
                },
            )
        ]

    monkeypatch.setattr(agent._youtube, "search_videos", _fake_search)

    async def _run() -> None:
        # Location gated before consent
        denied = await agent.where_am_i()
        assert denied["needs_consent"] is True
        prop = await agent.propose_location_consent()
        assert prop["pending"] is True
        en = await agent.enable_location(confirmed_via="voice")
        assert en["enabled"] is True

        wh = await agent.where_am_i()
        assert "Indiranagar" in wh["summary"]
        nb = await agent.nearby(category="pharmacy", radius_m=500)
        assert nb["places"][0]["name"] == "MedPlus"
        sg = await agent.suggest_for_here(opt_in_proactive=True)
        assert sg["suggestions"]
        off = await agent.location_off()
        assert off["enabled"] is False

        # Vision + Guide + Crossing
        see_res = await agent.see(task="describe", question="What is here?")
        assert "ceramic mug" in see_res["summary"]
        cross_res = await agent.assess_crossing()
        assert "summary" in cross_res
        gs = await agent.start_guiding()
        assert gs["active"] is True
        ge = await agent.stop_guiding()
        assert ge["active"] is False

        # Media search + control
        pv = await agent.play_video(query="rain sounds")
        assert pv["selected"]["id"] == "abc123"
        mc = await agent.media_control(action="pause")
        assert mc["status"] == "paused"
        assert (await agent.media_control(action="next"))["status"] == "playing"
        assert (await agent.media_control(action="volume_up"))["volume"] > 45
        assert (await agent.media_control(action="volume_down"))["volume"] >= 10
        assert (await agent.media_control(action="close"))["status"] == "closed"
        assert "error" in await agent.media_control(action="resume")

        # Alarms + Site opening + Guide priority
        al = await agent.set_alarm(time_iso_or_hhmm="07:00", label="Wake up", repeat="daily")
        sn = await agent.snooze_alarm(id=al["id"], minutes=5)
        assert sn["status"] == "snoozed"
        dm = await agent.dismiss_alarm(id=al["id"])
        assert dm["status"] in {"active", "dismissed"}

        os_ok = await agent.open_site(site="wikipedia", query="water")
        assert os_ok["pending"] is True
        await agent.start_guiding()
        os_blocked = await agent.open_site(site="wikipedia", query="tea")
        assert os_blocked["declined_guide_mode"] is True
        pv_blocked = await agent.play_video(query="jazz")
        assert pv_blocked["declined_guide_mode"] is True
        mc_blocked = await agent.media_control(action="resume")
        assert mc_blocked["declined_guide_mode"] is True
        await agent.stop_guiding()

        # Enable location without propose must emit failed tool event
        with pytest.raises(ValueError):
            await agent.enable_location(confirmed_via="voice")
        assert any(
            json.loads(payload).get("type") == "tool.call"
            and json.loads(payload)["data"].get("status") == "failed"
            for _topic, payload in room.local_participant.published
        )

    asyncio.run(_run())

    # Assert zero raw GPS coords in any published DataChannel event
    published_dump = json.dumps(room.local_participant.published)
    assert "12.97" not in published_dump and "77.59" not in published_dump


def test_agent_vision_error_429_and_summary_date_and_judge_ws(monkeypatch, tmp_path) -> None:
    from fastapi.testclient import TestClient

    from baymax.api.main import create_app
    from baymax.api.tokens import mint_vision_token
    from baymax.core.summary import get_daily_summary

    db = str(tmp_path / "agt_err.db")
    migrate(db)
    cfg = Settings(
        baymax_db_path=db,
        vision_internal_secret="internal-test-secret-0123456789abcdef",
        livekit_api_secret="dev-livekit-secret-0123456789abcdef01",
    )
    room = _FakeRoom()
    pub = EventPublisher(room=room, session_id="bx-A3", db_path=db)  # type: ignore[arg-type]
    agent = BaymaxAgent(
        instructions=build_instructions(cfg),
        settings=cfg,
        events=pub,
        room=room,  # type: ignore[arg-type]
        room_name="bx-A3",
        target_identity="phone-a3",
    )

    async def _post_429(path: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        if path == "/api/vision/analyze":
            return 429, {"detail": "quota"}
        return 500, {"detail": "server error"}

    monkeypatch.setattr(agent, "_post_internal", _post_429)
    res_429 = asyncio.run(agent.see(task="describe"))
    assert res_429.get("quota_exceeded") is True

    async def _post_500(path: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        return 500, {"detail": "Unavailable"}

    monkeypatch.setattr(agent, "_post_internal", _post_500)
    res_500 = asyncio.run(agent.assess_crossing())
    assert "Unavailable" in res_500["summary"] and "limitation" in res_500

    # Date-specific summary in Asia/Kolkata
    summary = get_daily_summary(db, date_str="2026-06-01", tz_name="Asia/Kolkata")
    assert summary["date"] == "2026-06-01"

    # Judge WS & malformed vision JSON text handling
    monkeypatch.setenv("BAYMAX_DB_PATH", db)
    monkeypatch.setenv("VISION_INTERNAL_SECRET", cfg.vision_internal_secret)
    monkeypatch.setenv("LIVEKIT_API_SECRET", cfg.livekit_api_secret)
    from baymax.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    phone_tok = mint_vision_token(get_settings(), room="bx-A3", role="phone")
    judge_tok = mint_vision_token(get_settings(), room="bx-A3", role="judge")

    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/vision?room=bx-A3&token={phone_tok}") as ws_v:
            ws_v.send_text("{bad-json")
            ws_v.send_text(json.dumps({"type": "hello", "mode": "wearable", "facing": "rear"}))

        with client.websocket_connect(f"/ws/judge?room=bx-A3&token={judge_tok}") as ws_j:
            snap = ws_j.receive_json()
            assert snap["room"] == "bx-A3"
