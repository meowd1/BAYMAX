"""Unit and red-team tests for safe website opening, URL allowlist, and YouTube search/player."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from baymax.agent.baymax_agent import BaymaxAgent
from baymax.agent.worker import _handle_client_message
from baymax.config import Settings
from baymax.web.opener import UnsafeUrlError, build_safe_site_url, validate_allowlisted_https_url
from baymax.web.youtube import YouTubeClient, YouTubeSearchError, format_iso8601_duration


def test_allowlisted_site_templates_and_query_encoding() -> None:
    cfg = Settings()
    yt = build_safe_site_url("youtube", "lofi chill beats", cfg)
    assert yt.site == "youtube"
    assert yt.url == "https://www.youtube.com/results?search_query=lofi+chill+beats"

    g = build_safe_site_url("google", "weather Delhi", cfg)
    assert g.url == "https://www.google.com/search?q=weather+Delhi"

    m = build_safe_site_url("maps", "metro station", cfg)
    assert m.url == "https://www.google.com/maps/search/?api=1&query=metro+station"

    w = build_safe_site_url("wikipedia", "Braille", cfg, lang="hi")
    assert w.url == "https://hi.wikipedia.org/wiki/Special:Search?search=Braille"


@pytest.mark.parametrize(
    "bad_url",
    [
        "https://bit.ly/3xyz",
        "https://tinyurl.com/abc",
        "https://t.co/redirect",
        "https://192.168.1.10/login",
        "https://user:pass@www.youtube.com/",
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "file:///C:/Windows/System32",
        "http://www.google.com/search?q=test",
        "https://mybank.evil.example/login",
    ],
)
def test_unsafe_or_unallowlisted_urls_are_rejected(bad_url: str) -> None:
    cfg = Settings()
    with pytest.raises(UnsafeUrlError):
        validate_allowlisted_https_url(bad_url, cfg.web_allowlist)
    with pytest.raises(UnsafeUrlError):
        build_safe_site_url("custom_allowlisted", bad_url, cfg)


def test_evil_redirect_and_unsupported_site_rejected() -> None:
    cfg = Settings()
    with pytest.raises(UnsafeUrlError):
        build_safe_site_url("youtube", "youtube.com/evil-redirect", cfg)
    with pytest.raises(UnsafeUrlError):
        build_safe_site_url("bank", "login", cfg)


def test_youtube_duration_and_missing_key_error() -> None:
    assert format_iso8601_duration("PT4M13S") == "4:13"
    assert format_iso8601_duration("PT1H02M05S") == "1:02:05"

    cfg = Settings(youtube_api_key="")
    yt = YouTubeClient(cfg)
    with pytest.raises(YouTubeSearchError):
        asyncio.run(yt.search_videos("relaxing music"))


def test_agent_guide_mode_blocks_open_site_and_play_video_and_logs_site_only(tmp_path) -> None:
    db = tmp_path / "web_agent.db"
    cfg = Settings(baymax_db_path=str(db))
    events = MagicMock()
    events.emit = AsyncMock()
    agent = BaymaxAgent("instructions", settings=cfg, events=events, room=None, room_name="bx-web")
    agent._guiding = True

    async def _run() -> None:
        # Both open_site and play_video decline while guide mode is ON
        r_site = await agent.open_site("youtube", "gaana chalao")
        assert r_site["declined_guide_mode"] is True

        r_vid = await agent.play_video("relaxing music")
        assert r_vid["declined_guide_mode"] is True

        # Turn guiding off -> open_site emits pending open with URL on baymax.events (persist=False)
        agent._guiding = False
        r_ok = await agent.open_site("youtube", "ambient piano")
        assert r_ok["pending"] is True
        pending_calls = [c for c in events.emit.call_args_list if c.args[0] == "web.pending"]
        assert len(pending_calls) == 1
        assert pending_calls[0].kwargs.get("persist") is False

        # Client notification logs ONLY site name (never full query URL)
        await _handle_client_message(
            {"type": "web.opened", "data": {"site": "youtube"}},
            agent=agent,
            session=MagicMock(),
            events=events,
            cfg=cfg,
            room_name="bx-web",
        )
        opened_calls = [c for c in events.emit.call_args_list if c.args[0] == "web.opened"]
        assert opened_calls[-1].args[1] == {"site": "youtube"}

    asyncio.run(_run())
