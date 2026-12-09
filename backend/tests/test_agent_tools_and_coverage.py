"""Expanded unit and integration tests using labeled fixtures for agent tools, safety, weather, and vision."""

from __future__ import annotations

import asyncio
import io
import json
from types import SimpleNamespace
from typing import Any, Self

import pytest
from PIL import Image

from baymax.agent.baymax_agent import BaymaxAgent
from baymax.agent.events import EventPublisher
from baymax.agent.prompts import build_instructions
from baymax.config import Settings
from baymax.core.db import migrate
from baymax.location.weather import WeatherClient, WeatherProviderError
from baymax.vision.guardian import GuardianManager, VisionHub
from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    FOOD_DISCLAIMER,
    MEDICINE_DISCLAIMER,
    contains_forbidden_safety_claim,
    format_crossing_summary,
    format_food_summary,
    sanitize_vision_text,
)
from baymax.vision.service import VisionError, VisionService
from baymax.web.youtube import YouTubeClient, YouTubeSearchError


class _FakeLocalParticipant:
    """Labeled test double recording LiveKit DataChannel publishes and RPC calls."""

    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []
        self.rpcs: list[tuple[str, str, str]] = []

    async def publish_data(self, payload: str, *, reliable: bool = True, topic: str = "") -> None:
        assert reliable is True
        self.published.append((topic, payload))

    async def perform_rpc(
        self, *, destination_identity: str, method: str, payload: str, response_timeout: float = 5.0
    ) -> str:
        self.rpcs.append((destination_identity, method, payload))
        return json.dumps({"ok": True})


class _FakeRoom:
    """Labeled test double mimicking rtc.Room for EventPublisher & BaymaxAgent."""

    def __init__(self) -> None:
        self.local_participant = _FakeLocalParticipant()
        self._connected = True

    def isconnected(self) -> bool:
        return self._connected


def _jpeg_bytes(color: tuple[int, int, int] = (90, 140, 200)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="JPEG")
    return buf.getvalue()


def test_event_publisher_envelope_seq_and_room_broadcast(tmp_path) -> None:
    db = str(tmp_path / "events.db")
    migrate(db)
    room = _FakeRoom()
    pub = EventPublisher(room=room, session_id="bx-ENV1", db_path=db)  # type: ignore[arg-type]

    env1 = asyncio.run(pub.emit("water.updated", {"added_ml": 250}, persist=True))
    env2 = asyncio.run(pub.emit("state.changed", {"state": "listening"}, persist=False))

    assert env1["v"] == 1
    assert env1["seq"] == 1
    assert env2["seq"] == 2
    assert env2["session"] == "bx-ENV1"
    assert len(room.local_participant.published) == 2
    assert room.local_participant.published[0][0] == "baymax.events"


def test_agent_care_schedule_memory_web_tools_with_fake_room(tmp_path) -> None:
    db = str(tmp_path / "agent.db")
    migrate(db)
    cfg = Settings(
        baymax_db_path=db,
        livekit_url="wss://example.livekit.cloud",
        livekit_api_key="lk",
        livekit_api_secret="sec_with_32_bytes_minimum_length!",
    )
    room = _FakeRoom()
    pub = EventPublisher(room=room, session_id="bx-AGT1", db_path=db)  # type: ignore[arg-type]
    instr = build_instructions(cfg)
    agent = BaymaxAgent(
        instructions=instr,
        settings=cfg,
        events=pub,
        room=room,  # type: ignore[arg-type]
        room_name="bx-AGT1",
        target_identity="phone-test01",
    )

    async def _exercise() -> None:
        w = await agent.log_water(amount_ml=300, label="glass")
        assert w["total_ml"] == 300
        status = await agent.get_water_status()
        assert status["total_ml"] == 300

        rem = await agent.set_reminder(title="Stretch", in_minutes=15)
        assert rem["status"] == "pending"
        assert len(await agent.list_reminders()) == 1
        assert (await agent.complete_reminder(rem["id"]))["status"] == "done"

        alarm = await agent.set_alarm(time_iso_or_hhmm="07:30", label="Wake up", repeat="daily")
        assert alarm["label"] == "Wake up"
        assert len(await agent.list_alarms()) == 1
        assert (await agent.cancel_alarm(alarm["id"]))["status"] == "cancelled"

        ev = await agent.add_event(title="Clinic", starts_at="2026-12-09T16:00:00+05:30")
        assert ev["title"] == "Clinic"
        assert len(await agent.list_schedule(range="today")) == 1
        assert (await agent.cancel_event(ev["id"]))["status"] == "cancelled"

        task = await agent.add_task(title="Buy tea", priority="high")
        assert task["priority"] == "high"
        assert len(await agent.list_tasks(filter="open")) == 1
        done_t = await agent.complete_task(id_or_title="Buy tea")
        assert done_t["status"] == "done"

        prop = await agent.propose_memory(text="Prefers warm water", category="preference")
        saved = await agent.save_memory(pending_id=prop["pending_id"], confirmed_via="voice")
        assert saved["status"] == "saved"
        assert len(await agent.list_memories()) == 1
        forgotten = await agent.forget_memory(memory_id=prop["pending_id"])
        assert forgotten["deleted_count"] == 1

        mood = await agent.log_mood(score=4, label="calm")
        assert mood["score"] == 4
        emerg = await agent.flag_emergency(kind="medical", summary="Chest pain reported")
        assert emerg["flagged"] is True and emerg["kind"] == "medical"

        panel = await agent.show_panel(panel="tasks", ttl_s=6)
        assert panel["panel"] == "tasks"
        theme = await agent.set_theme(theme="light")
        assert theme["theme"] == "light"
        dock = await agent.control_dock(state="open")
        assert dock["dock"] == "open"

        summary = await agent.get_daily_summary()
        assert summary["water"]["total_ml"] == 300

        # open_site allowed while not guiding, blocked while guiding
        opened = await agent.open_site(site="wikipedia", query="hydration")
        assert opened["site"] == "wikipedia"
        agent._guiding = True
        blocked = await agent.open_site(site="youtube", query="relaxing music")
        assert blocked.get("declined_guide_mode") is True
        blocked_vid = await agent.play_video(query="relaxing music")
        assert blocked_vid.get("declined_guide_mode") is True

    asyncio.run(_exercise())


def test_safety_filter_near_misses_food_and_degraded_crossing() -> None:
    # Balanced limitation phrasing must NOT trigger clearance false-positive
    assert contains_forbidden_safety_claim("I can't judge whether it is safe.") is False
    assert contains_forbidden_safety_claim(CROSSING_LIMITATION) is False
    safe_food = format_food_summary([], steam_or_hot_visible=True)
    assert "Steam or signs of heat appear visible" in safe_food
    assert FOOD_DISCLAIMER in safe_food

    non_empty_food = format_food_summary(
        [{"name": "dal", "clock_position_on_plate": 12}], steam_or_hot_visible=False
    )
    assert "dal at 12 o'clock" in non_empty_food
    assert FOOD_DISCLAIMER in non_empty_food

    degraded = format_crossing_summary(
        markings_visible=False,
        pedestrian_signal="not_visible",
        vehicles=[],
        scene_quality="blurry",
    )
    assert "blurry" in degraded.lower()
    assert CROSSING_LIMITATION in degraded

    clean, was_filtered = sanitize_vision_text("")
    assert was_filtered is False
    assert clean == ""


@pytest.mark.parametrize(
    ("task", "fixture_payload", "expected_snippet"),
    [
        (
            "read",
            {
                "text_verbatim": "EXIT ONLY",
                "summary": "Sign reads EXIT ONLY.",
                "scene_quality": "ok",
            },
            "EXIT ONLY",
        ),
        (
            "medicine",
            {
                "printed_name": "unlabelled",
                "active_ingredients": [],
                "warnings_on_label": [],
                "general_purpose": "",
                "scene_quality": "ok",
            },
            "without a printed label",
        ),
        (
            "medicine",
            {
                "printed_name": "Paracetamol 500mg",
                "active_ingredients": ["paracetamol"],
                "warnings_on_label": ["Do not exceed daily limit"],
                "general_purpose": "Commonly used for fever or mild pain.",
                "scene_quality": "ok",
            },
            MEDICINE_DISCLAIMER,
        ),
        (
            "crossing",
            {
                "markings_visible": True,
                "pedestrian_signal": "dont_walk",
                "vehicles": [{"type": "bus", "side": "right", "approaching": "true"}],
                "scene_quality": "ok",
            },
            CROSSING_LIMITATION,
        ),
        (
            "hazards",
            {"items": [], "free_space_hint": None, "scene_quality": "dark", "captured_at": 0.0},
            "stop and wait",
        ),
    ],
)
def test_vision_service_all_schemas_with_labeled_fixtures(
    task: str, fixture_payload: dict[str, Any], expected_snippet: str
) -> None:
    cfg = Settings(google_api_key="test-key", vision_rpm_cap=20)

    async def _fake_gen(**_kwargs):
        return SimpleNamespace(text=json.dumps(fixture_payload))

    fake_client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=_fake_gen))
    )
    svc = VisionService(cfg, client=fake_client)
    svc.ingest_frame("bx-VIS", _jpeg_bytes(), now=100.0)
    res = asyncio.run(svc.analyze("bx-VIS", task, now=100.5, bypass_min_interval=True))
    assert expected_snippet in res["filtered_summary"]

    with pytest.raises(VisionError):
        asyncio.run(svc.analyze("bx-VIS", "unknown_task", now=100.5))


def test_guardian_missing_frame_and_quota_alert(monkeypatch, tmp_path) -> None:
    db = str(tmp_path / "guard.db")
    migrate(db)
    cfg = Settings(
        baymax_db_path=db,
        google_api_key="k",
        vision_analysis_min_interval_ms=0,
        guide_alert_cooldown_ms=0,
        vision_rpm_cap=1,
    )

    async def _fake_gen(**_kwargs):
        return SimpleNamespace(
            text=json.dumps(
                {
                    "items": [
                        {
                            "label": "chair",
                            "clock_position": 12,
                            "distance_steps_approx": 1.0,
                            "motion": "static",
                            "urgency": "stop",
                        }
                    ],
                    "scene_quality": "ok",
                }
            )
        )

    fake_client = SimpleNamespace(
        aio=SimpleNamespace(models=SimpleNamespace(generate_content=_fake_gen))
    )
    svc = VisionService(cfg, client=fake_client)
    hub = VisionHub(svc, cfg)
    mgr = GuardianManager(svc, hub, cfg)
    svc.get_room("bx-GRD").guide_active = True

    # Missing frame emits degraded line cleanly
    miss = asyncio.run(mgr.step_once("bx-GRD", now=10.0))
    assert miss is not None and "stop and wait" in miss["text"].lower()

    # Ingest two distinct frames: first succeeds, second hits rpm_cap=1 and emits quota error
    svc.ingest_frame("bx-GRD", _jpeg_bytes((10, 20, 30)), now=25.0)
    ok = asyncio.run(mgr.step_once("bx-GRD", now=25.5))
    assert ok is not None and ok["urgency"] == "stop"

    svc.ingest_frame("bx-GRD", _jpeg_bytes((200, 10, 30)), now=26.0)
    quota = asyncio.run(mgr.step_once("bx-GRD", now=26.5))
    assert quota is not None and quota["type"] == "vision.quota"
    assert svc.get_room("bx-GRD").last_analysis is not None


def test_weather_and_youtube_clients_with_fake_http(monkeypatch) -> None:
    calls = {"weather": 0, "yt": 0}

    class _FakeResp:
        def __init__(self, status: int, payload: dict[str, Any]) -> None:
            self.status = status
            self._payload = payload

        async def json(self) -> dict[str, Any]:
            return self._payload

        async def __aenter__(self) -> Self:
            return self

        async def __aexit__(self, *_args: object) -> None:
            return None

    class _FakeSession:
        def __init__(self, *args: object, **kwargs: object) -> None:
            pass

        def get(
            self, url: str, params: dict[str, Any] | None = None, **_kwargs: object
        ) -> _FakeResp:
            if "open-meteo" in url:
                calls["weather"] += 1
                return _FakeResp(
                    200,
                    {
                        "current": {
                            "temperature_2m": 34.2,
                            "apparent_temperature": 37.0,
                            "uv_index": 8.0,
                        },
                        "hourly": {"precipitation_probability": [10, 40, 20]},
                    },
                )
            if "youtube/v3/search" in url:
                calls["yt"] += 1
                assert params is not None
                assert params["videoEmbeddable"] == "true"
                assert params["safeSearch"] == "moderate"
                return _FakeResp(
                    200,
                    {
                        "items": [
                            {
                                "id": {"videoId": "vid123"},
                                "snippet": {"title": "Calm Rain", "channelTitle": "Nature"},
                            }
                        ]
                    },
                )
            if "youtube/v3/videos" in url:
                return _FakeResp(
                    200,
                    {"items": [{"id": "vid123", "contentDetails": {"duration": "PT5M09S"}}]},
                )
            return _FakeResp(404, {})

        async def __aenter__(self) -> Self:
            return self

        async def __aexit__(self, *_args: object) -> None:
            return None

    import baymax.location.weather as weather_mod
    import baymax.web.youtube as yt_mod

    monkeypatch.setattr(weather_mod.aiohttp, "ClientSession", _FakeSession)
    monkeypatch.setattr(yt_mod.aiohttp, "ClientSession", _FakeSession)

    cfg = Settings(youtube_api_key="yt-test-key")
    w_client = WeatherClient(cfg)
    snap1 = asyncio.run(w_client.get_weather(12.971, 77.594))
    snap2 = asyncio.run(w_client.get_weather(12.972, 77.593))
    assert snap1.temperature_c == 34.2
    assert snap2.precipitation_probability_pct == 40
    assert calls["weather"] == 1  # cached!

    yt_client = YouTubeClient(cfg)
    vids1 = asyncio.run(yt_client.search_videos("calm rain"))
    vids2 = asyncio.run(yt_client.search_videos("Calm Rain"))
    assert len(vids1) == 1 and vids1[0].duration == "5:09"
    assert vids2[0].id == "vid123"
    assert calls["yt"] == 1  # cached!

    # Empty query raises ValueError, missing key raises YouTubeSearchError
    with pytest.raises(ValueError):
        asyncio.run(yt_client.search_videos("  "))
    with pytest.raises(YouTubeSearchError):
        asyncio.run(YouTubeClient(Settings(youtube_api_key="")).search_videos("test"))
    assert WeatherProviderError("x")
