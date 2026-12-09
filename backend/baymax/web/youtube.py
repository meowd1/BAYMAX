"""YouTube Data API v3 search client (server-side key only, 10-min cache, safeSearch=moderate)."""

from __future__ import annotations

import re
import socket
import time
from dataclasses import dataclass
from typing import Any

import aiohttp

from baymax.config import Settings

_DURATION_RE = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$")


class YouTubeSearchError(Exception):
    """Raised when YouTube search is unconfigured, quota-limited, or fails."""


@dataclass(slots=True)
class YouTubeCandidate:
    id: str
    title: str
    channel: str
    duration: str
    embeddable: bool = True

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "channel": self.channel,
            "duration": self.duration,
            "embeddable": self.embeddable,
        }


def format_iso8601_duration(raw: str) -> str:
    """Convert ISO-8601 PT4M13S to '4:13'."""
    m = _DURATION_RE.match((raw or "").strip())
    if not m:
        return ""
    h = int(m.group(1) or 0)
    mins = int(m.group(2) or 0)
    secs = int(m.group(3) or 0)
    if h > 0:
        return f"{h}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


class YouTubeClient:
    """Async YouTube Data API v3 search + duration lookup with 10-minute RAM cache."""

    SEARCH_URL = "https://www.googleapis.com/youtube/v3/search"
    VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
    CACHE_TTL_S = 600.0

    def __init__(self, settings: Settings) -> None:
        self._api_key = settings.youtube_api_key
        self._cache: dict[str, tuple[float, list[YouTubeCandidate]]] = {}

    async def _fetch_search_payload(self, query: str, max_results: int) -> dict[str, Any]:
        params = {
            "part": "snippet",
            "q": query,
            "type": "video",
            "videoEmbeddable": "true",
            "safeSearch": "moderate",
            "maxResults": str(max(1, min(3, max_results))),
            "key": self._api_key,
        }
        timeout = aiohttp.ClientTimeout(total=10)
        conn = aiohttp.TCPConnector(family=socket.AF_INET)
        try:
            async with (
                aiohttp.ClientSession(connector=conn) as http,
                http.get(self.SEARCH_URL, params=params, timeout=timeout) as resp,
            ):
                if resp.status in (403, 429):
                    raise YouTubeSearchError(
                        "YouTube search quota is temporarily exhausted. I can open YouTube search in your browser instead."
                    )
                if resp.status >= 400:
                    raise YouTubeSearchError(f"YouTube search failed (HTTP {resp.status}).")
                payload: dict[str, Any] = await resp.json()
                return payload
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise YouTubeSearchError(f"Could not reach YouTube search right now: {exc}") from exc

    async def _fetch_durations(self, video_ids: list[str]) -> dict[str, str]:
        durations: dict[str, str] = {}
        if not video_ids:
            return durations
        params = {"part": "contentDetails", "id": ",".join(video_ids), "key": self._api_key}
        timeout = aiohttp.ClientTimeout(total=10)
        try:
            conn = aiohttp.TCPConnector(family=socket.AF_INET)
            async with (
                aiohttp.ClientSession(connector=conn) as http,
                http.get(self.VIDEOS_URL, params=params, timeout=timeout) as vresp,
            ):
                if vresp.status >= 400:
                    return durations
                vdata: dict[str, Any] = await vresp.json()
                for vitem in vdata.get("items") or []:
                    vid = str(vitem.get("id") or "")
                    dur_iso = str((vitem.get("contentDetails") or {}).get("duration") or "")
                    durations[vid] = format_iso8601_duration(dur_iso)
        except (aiohttp.ClientError, TimeoutError, ValueError):
            pass
        return durations

    async def search_videos(self, query: str, *, max_results: int = 3) -> list[YouTubeCandidate]:
        """Search embeddable safeSearch YouTube candidates with 10-minute result caching."""
        clean = (query or "").strip()
        if not clean:
            raise ValueError("Video search query cannot be empty.")
        if not self._api_key:
            raise YouTubeSearchError(
                "YouTube playback is not configured yet on the server (missing YOUTUBE_API_KEY)."
            )

        cache_key = f"{clean.lower()}:{max_results}"
        now = time.monotonic()
        cached = self._cache.get(cache_key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        payload = await self._fetch_search_payload(clean, max_results)
        video_ids: list[str] = []
        meta_by_id: dict[str, tuple[str, str]] = {}
        for item in payload.get("items") or []:
            vid = str((item.get("id") or {}).get("videoId") or "").strip()
            snippet = item.get("snippet") or {}
            title = str(snippet.get("title") or "").strip()
            channel = str(snippet.get("channelTitle") or "").strip()
            if vid and title:
                video_ids.append(vid)
                meta_by_id[vid] = (title, channel)

        durations = await self._fetch_durations(video_ids)
        results = [
            YouTubeCandidate(
                id=vid,
                title=meta_by_id[vid][0],
                channel=meta_by_id[vid][1],
                duration=durations.get(vid, ""),
                embeddable=True,
            )
            for vid in video_ids
        ]
        self._cache[cache_key] = (time.monotonic(), results)
        return results
