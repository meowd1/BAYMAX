"""Open-Meteo weather client (free, no key required, 15-minute RAM cache)."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import aiohttp

from baymax.config import Settings


class WeatherProviderError(Exception):
    """Raised when Open-Meteo fails or returns unexpected data."""


@dataclass(slots=True)
class WeatherSnapshot:
    temperature_c: float
    apparent_temperature_c: float
    uv_index: float | None
    precipitation_probability_pct: int | None
    fetched_at: float


class WeatherClient:
    """Async Open-Meteo client with 15-minute rounded-coordinate RAM cache."""

    CACHE_TTL_S = 900.0

    def __init__(self, settings: Settings) -> None:
        self._base_url = settings.open_meteo_base_url
        self._cache: dict[tuple[float, float], tuple[float, WeatherSnapshot]] = {}

    async def get_weather(self, lat: float, lon: float) -> WeatherSnapshot:
        key = (round(lat, 2), round(lon, 2))
        now = time.monotonic()
        cached = self._cache.get(key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        params = {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "current": "temperature_2m,apparent_temperature,uv_index",
            "hourly": "precipitation_probability",
            "forecast_hours": "3",
            "timezone": "auto",
        }
        timeout = aiohttp.ClientTimeout(total=10)
        try:
            async with (
                aiohttp.ClientSession() as http,
                http.get(self._base_url, params=params, timeout=timeout) as resp,
            ):
                if resp.status >= 400:
                    raise WeatherProviderError(f"Open-Meteo HTTP {resp.status}")
                data: dict[str, Any] = await resp.json()
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise WeatherProviderError(f"Open-Meteo request failed: {exc}") from exc

        curr = data.get("current") or {}
        hourly = data.get("hourly") or {}
        probs = [p for p in (hourly.get("precipitation_probability") or []) if p is not None]
        max_rain = int(max(probs)) if probs else None

        snap = WeatherSnapshot(
            temperature_c=float(curr.get("temperature_2m", 0.0)),
            apparent_temperature_c=float(
                curr.get("apparent_temperature", curr.get("temperature_2m", 0.0))
            ),
            uv_index=float(curr["uv_index"]) if curr.get("uv_index") is not None else None,
            precipitation_probability_pct=max_rain,
            fetched_at=time.time(),
        )
        self._cache[key] = (time.monotonic(), snap)
        return snap
