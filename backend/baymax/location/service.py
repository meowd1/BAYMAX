"""Privacy-first, RAM-only location service (never writes coordinates to disk or logs).

Why this exists: Raw coordinates remain solely in RAM per room with automatic expiry,
while outbound tool results return only coarse place names, distances, and safety caveats.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from baymax.config import Settings, get_settings
from baymax.core.profile import get_profile_flags
from baymax.location.directions import bearing_to_compass, format_distance_m, relative_clock
from baymax.location.providers import (
    LocationProvider,
    LocationProviderError,
    get_location_provider,
)
from baymax.location.weather import WeatherClient, WeatherProviderError, WeatherSnapshot
from baymax.vision.safety_filter import GPS_APPROX_CAVEAT, sanitize_location_text


@dataclass(slots=True)
class LocationFix:
    """Latest GPS fix held strictly in RAM."""

    lat: float
    lon: float
    accuracy_m: float
    speed: float | None
    heading: float | None
    ts: float


@dataclass
class RoomLocationState:
    latest_fix: LocationFix | None = None
    heading_deg: float | None = None
    heading_source: str = "none"
    last_proactive_suggestion_ts: float = 0.0


class LocationService:
    """Manages RAM-only per-room location fixes, geocoding, nearby search, and weather offers."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        provider: LocationProvider | None = None,
        weather: WeatherClient | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._provider = provider or get_location_provider(self._settings)
        self._weather = weather or WeatherClient(self._settings)
        self._rooms: dict[str, RoomLocationState] = {}

    def _get_room(self, room: str) -> RoomLocationState:
        st = self._rooms.get(room)
        if st is None:
            st = RoomLocationState()
            self._rooms[room] = st
        return st

    def is_enabled(self) -> bool:
        flags = get_profile_flags(self._settings.resolved_db_path)
        return flags["location_enabled"]

    def ingest_fix(self, room: str, fix: LocationFix) -> bool:
        """Store ONLY the latest fix in RAM while location consent is enabled."""
        if not self.is_enabled():
            self.clear_room(room)
            return False
        st = self._get_room(room)
        st.latest_fix = fix
        return True

    def update_heading(self, room: str, heading_deg: float | None, source: str) -> None:
        st = self._get_room(room)
        st.heading_deg = heading_deg
        st.heading_source = source

    def clear_room(self, room: str) -> None:
        st = self._rooms.get(room)
        if st:
            st.latest_fix = None

    def get_valid_fix(
        self, room: str, *, now: float | None = None
    ) -> tuple[LocationFix | None, str | None]:
        """Validate consent and staleness (>60 s); mark coarse fixes (>50 m) explicitly."""
        if not self.is_enabled():
            return None, "location_disabled"
        st = self._rooms.get(room)
        if st is None or st.latest_fix is None:
            return None, "no_fix"
        current = now if now is not None else time.time()
        age = current - st.latest_fix.ts
        if age > self._settings.location_stale_seconds:
            return None, "stale_fix"
        if st.latest_fix.accuracy_m > self._settings.location_min_accuracy_m:
            return st.latest_fix, "coarse_accuracy"
        return st.latest_fix, None

    def _active_heading(self, room: str, fix: LocationFix) -> float | None:
        st = self._rooms.get(room)
        if st and st.heading_deg is not None and st.heading_source != "none":
            return st.heading_deg
        if fix.heading is not None and (fix.speed is None or fix.speed >= 0.6):
            return fix.heading
        return None

    async def where_am_i(self, room: str, *, now: float | None = None) -> dict[str, Any]:
        fix, err = self.get_valid_fix(room, now=now)
        if fix is None:
            if err == "location_disabled":
                return {"error": "location_disabled", "needs_consent": True}
            if err == "stale_fix":
                msg = (
                    "Your location fix is older than a minute, so I only know it may be stale "
                    "and cannot give a reliable area right now."
                )
                return {"summary": msg, "approximate": True, "stale": True}
            return {
                "summary": "I am waiting for a GPS reading from your device right now.",
                "approximate": True,
                "stale": False,
            }

        try:
            rev = await self._provider.reverse_geocode(fix.lat, fix.lon)
        except LocationProviderError:
            return {
                "summary": "I couldn't reach the area lookup service just now.",
                "approximate": True,
                "stale": False,
                "provider_error": True,
            }

        acc = round(fix.accuracy_m)
        coarse = err == "coarse_accuracy"
        if coarse and acc > 3000 and rev.city:
            area_label = rev.city
        elif coarse and acc > 400 and (rev.neighbourhood or rev.city):
            area_label = ", ".join(p for p in (rev.neighbourhood, rev.city) if p)
        else:
            area_label = rev.area_summary

        if coarse:
            acc_str = (
                f"about {round(acc / 1000, 1)} kilometres"
                if acc >= 1500
                else f"roughly {acc} metres"
            )
            raw_summary = (
                f"Your location accuracy is wider than 50 metres ({acc_str}, likely Wi-Fi or "
                f"network location), so this is only an approximate area near {area_label}."
            )
        else:
            raw_summary = f"You appear to be near {area_label}, within roughly {acc} metres."

        safe_summary, _ = sanitize_location_text(raw_summary, append_gps_caveat=True)
        emergency_readout = (
            f"If you need to tell emergency services where you are, say you are roughly in the {area_label} area."
            if coarse
            else f"If you need to tell emergency services where you are, say you are near {area_label}."
        )
        return {
            "summary": safe_summary,
            "emergency_readout": emergency_readout,
            "area": area_label,
            "approximate": True,
            "coarse": coarse,
            "stale": False,
            "accuracy_m": acc,
        }

    async def nearby(
        self,
        room: str,
        category: str,
        radius_m: int = 500,
        *,
        now: float | None = None,
    ) -> dict[str, Any]:
        clamped_radius = max(50, min(1000, int(radius_m)))
        fix, err = self.get_valid_fix(room, now=now)
        if fix is None:
            if err == "location_disabled":
                return {"error": "location_disabled", "needs_consent": True}
            return {
                "places": [],
                "summary": f"Your location fix is currently unavailable ({err}). {GPS_APPROX_CAVEAT}",
                "approximate": True,
            }

        coarse = err == "coarse_accuracy"
        acc = round(fix.accuracy_m)
        if coarse and acc > 1500:
            msg = (
                f"Your location accuracy is wider than 50 metres (about {round(acc / 1000, 1)} kilometres), "
                "which is too broad for reliable nearby place distances, though I can still share your approximate area and weather."
            )
            safe_msg, _ = sanitize_location_text(msg, append_gps_caveat=True)
            return {"places": [], "summary": safe_msg, "approximate": True, "coarse": True}

        effective_radius = max(clamped_radius, min(1000, acc)) if coarse else clamped_radius
        try:
            raw_places = await self._provider.search_nearby(
                fix.lat, fix.lon, category, effective_radius
            )
        except ValueError as exc:
            return {"places": [], "summary": str(exc), "approximate": True}
        except LocationProviderError:
            return {
                "places": [],
                "summary": "I couldn't reach the nearby places service right now.",
                "approximate": True,
                "provider_error": True,
            }

        heading = self._active_heading(room, fix)
        top = raw_places[:3]
        formatted_places: list[dict[str, Any]] = []
        spoken_parts: list[str] = []
        for p in top:
            dist_str = format_distance_m(p.distance_m)
            if heading is not None:
                clock = relative_clock(p.bearing_deg, heading)
                dir_str = f"around your {clock} o'clock"
            else:
                compass = bearing_to_compass(p.bearing_deg)
                dir_str = f"roughly to the {compass}"

            hours_note = (
                f"listed hours: {p.opening_hours}" if p.opening_hours else "opening hours unknown"
            )
            formatted_places.append(
                {
                    "name": p.name,
                    "distance_approx": dist_str,
                    "direction": dir_str,
                    "opening_hours": p.opening_hours or "unknown",
                }
            )
            spoken_parts.append(f"{p.name}, {dist_str} {dir_str}, {hours_note}")

        if not spoken_parts:
            raw_text = f"I found no mapped {category} within {effective_radius} metres."
        else:
            prefix = (
                f"Note that your location accuracy is wider than 50 metres (roughly {acc} metres), "
                "so distances and directions are approximate. "
                if coarse
                else ""
            )
            raw_text = prefix + "Nearby options: " + "; ".join(spoken_parts) + "."

        safe_text, _ = sanitize_location_text(raw_text, append_gps_caveat=True)
        return {
            "places": formatted_places,
            "summary": safe_text,
            "approximate": True,
            "coarse": coarse,
            "used_heading": heading is not None,
        }

    @staticmethod
    def _build_weather_suggestion(weather: WeatherSnapshot | None, local_hour: int) -> str | None:
        if weather is None:
            return None
        temp = round(weather.temperature_c)
        if (
            weather.precipitation_probability_pct is not None
            and weather.precipitation_probability_pct >= 50
        ):
            return (
                f"There is about a {weather.precipitation_probability_pct}% chance of rain soon, "
                "so please take extra care on slick or wet surfaces."
            )
        if weather.temperature_c >= 31.0 or weather.apparent_temperature_c >= 33.0:
            return (
                f"It is warm outside at about {temp}°C; "
                "would you like me to remind you to drink water every hour?"
            )
        if weather.uv_index is not None and weather.uv_index >= 6.0 and 9 <= local_hour <= 16:
            return (
                f"UV index is high right now at {weather.uv_index:.0f}, "
                "so shade or sun protection may help if you go out."
            )
        return None

    @staticmethod
    def _compose_suggestions(
        *,
        weather: WeatherSnapshot | None,
        local_hour: int,
        water_total_ml: int,
        water_goal_ml: int,
        pending_reminders_count: int,
        memories: list[str] | None,
    ) -> list[str]:
        suggestions: list[str] = []
        weather_line = LocationService._build_weather_suggestion(weather, local_hour)
        if weather_line:
            suggestions.append(weather_line)

        if water_total_ml < water_goal_ml // 2 and local_hour >= 13 and len(suggestions) < 2:
            suggestions.append(
                f"You have logged {water_total_ml} ml of water so far today; would you like a glass of water?"
            )
        elif pending_reminders_count > 0 and len(suggestions) < 2:
            suggestions.append(
                f"You still have {pending_reminders_count} pending reminder today if you would like me to read it."
            )
        elif not suggestions and weather is not None:
            suggestions.append(
                f"It is currently about {round(weather.temperature_c)}°C nearby; let me know if you want a hydration reminder."
            )

        if not suggestions:
            suggestions.append(
                "Weather lookup is unavailable right now, though I can still check your reminders or water log."
            )

        if (
            memories
            and len(suggestions) < 2
            and any("water" in m.lower() or "walk" in m.lower() for m in memories)
        ):
            suggestions.append("I can also check nearby water or shaded stops if you would like.")
        return suggestions[:2]

    def _check_proactive_gate(self, room: str, st: Any, current: float) -> dict[str, Any] | None:
        flags = get_profile_flags(self._settings.resolved_db_path)
        if not flags["proactive_suggestions"]:
            return {"suggestions": [], "suppressed_reason": "not_opted_in", "summary": ""}
        cooldown_s = self._settings.suggestion_cooldown_min * 60.0
        if (current - st.last_proactive_suggestion_ts) < cooldown_s:
            return {"suggestions": [], "suppressed_reason": "cooldown", "summary": ""}
        return None

    async def suggest_for_here(
        self,
        room: str,
        *,
        guiding_active: bool = False,
        alert_active: bool = False,
        water_total_ml: int = 0,
        water_goal_ml: int = 2000,
        pending_reminders_count: int = 0,
        memories: list[str] | None = None,
        proactive: bool = False,
        now: float | None = None,
    ) -> dict[str, Any]:
        """Combine live weather, care state, and memories into <=2 contextual suggestions."""
        if guiding_active or alert_active:
            return {
                "suggestions": [],
                "suppressed_reason": "guide_or_alert_active",
                "summary": "",
            }

        current = now if now is not None else time.time()
        st = self._get_room(room)
        if proactive:
            blocked = self._check_proactive_gate(room, st, current)
            if blocked is not None:
                return blocked

        fix, err = self.get_valid_fix(room, now=current)
        if fix is None:
            if err == "location_disabled":
                return {"error": "location_disabled", "needs_consent": True}
            return {
                "suggestions": [],
                "summary": f"Location is currently approximate or unavailable ({err}). {GPS_APPROX_CAVEAT}",
            }

        weather: WeatherSnapshot | None = None
        try:
            weather = await self._weather.get_weather(fix.lat, fix.lon)
        except WeatherProviderError:
            weather = None

        local_hour = datetime.now(ZoneInfo(self._settings.baymax_tz)).hour
        suggestions = self._compose_suggestions(
            weather=weather,
            local_hour=local_hour,
            water_total_ml=water_total_ml,
            water_goal_ml=water_goal_ml,
            pending_reminders_count=pending_reminders_count,
            memories=memories,
        )
        if proactive:
            st.last_proactive_suggestion_ts = current

        safe_text, _ = sanitize_location_text(" ".join(suggestions), append_gps_caveat=False)
        weather_dict = (
            {
                "temperature_c": weather.temperature_c,
                "apparent_temperature_c": weather.apparent_temperature_c,
                "uv_index": weather.uv_index,
                "precipitation_probability_pct": weather.precipitation_probability_pct,
            }
            if weather
            else None
        )
        return {"suggestions": suggestions, "weather": weather_dict, "summary": safe_text}
