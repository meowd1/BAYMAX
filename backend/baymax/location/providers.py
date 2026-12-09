"""Swappable reverse-geocode and nearby-places providers (OSM Nominatim/Overpass + optional Google)."""

from __future__ import annotations

import asyncio
import socket
import time
from dataclasses import dataclass
from typing import Any, Protocol

import aiohttp

from baymax.config import Settings
from baymax.location.directions import bearing_deg, haversine_m


class LocationProviderError(Exception):
    """Raised when an external location provider fails or times out."""


@dataclass(slots=True)
class ReverseGeocodeResult:
    area_summary: str
    road: str | None = None
    neighbourhood: str | None = None
    city: str | None = None
    postcode: str | None = None


@dataclass(slots=True)
class NearbyPlace:
    name: str
    category: str
    distance_m: float
    bearing_deg: float
    opening_hours: str | None = None


class LocationProvider(Protocol):
    async def reverse_geocode(self, lat: float, lon: float) -> ReverseGeocodeResult: ...

    async def search_nearby(
        self, lat: float, lon: float, category: str, radius_m: int
    ) -> list[NearbyPlace]: ...


_OSM_CATEGORY_FILTERS: dict[str, list[tuple[str, str]]] = {
    "pharmacy": [("amenity", "pharmacy"), ("healthcare", "pharmacy")],
    "hospital": [("amenity", "hospital")],
    "clinic": [("amenity", "clinic"), ("amenity", "doctors")],
    "food": [("amenity", "restaurant"), ("amenity", "cafe"), ("amenity", "fast_food")],
    "water": [("amenity", "drinking_water"), ("amenity", "fountain")],
    "atm": [("amenity", "atm"), ("amenity", "bank")],
    "restroom": [("amenity", "toilets")],
    "transit": [("highway", "bus_stop"), ("railway", "station"), ("public_transport", "station")],
    "store": [("shop", "supermarket"), ("shop", "convenience"), ("shop", "grocery")],
}

_GOOGLE_CATEGORY_TYPES: dict[str, list[str]] = {
    "pharmacy": ["pharmacy"],
    "hospital": ["hospital"],
    "clinic": ["doctor", "medical_lab"],
    "food": ["restaurant", "cafe"],
    "water": ["park"],
    "atm": ["atm", "bank"],
    "restroom": ["public_bathroom"],
    "transit": ["bus_station", "train_station", "subway_station"],
    "store": ["supermarket", "convenience_store", "grocery_store"],
}


class OsmLocationProvider:
    """OpenStreetMap Nominatim (reverse geocode) + Overpass (nearby) honouring usage policies."""

    NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
    OVERPASS_URLS: tuple[str, ...] = (
        "https://overpass.openstreetmap.fr/api/interpreter",
        "https://overpass-api.de/api/interpreter",
        "https://lz4.overpass-api.de/api/interpreter",
    )
    CACHE_TTL_S = 300.0

    def __init__(self, settings: Settings) -> None:
        self._user_agent = settings.nominatim_user_agent
        self._nominatim_lock = asyncio.Lock()
        self._last_nominatim_ts = 0.0
        self._overpass_sem = asyncio.Semaphore(2)  # Public Overpass limit: max 2 concurrent
        self._rev_cache: dict[tuple[float, float], tuple[float, ReverseGeocodeResult]] = {}
        self._nearby_cache: dict[
            tuple[str, float, float, int], tuple[float, list[NearbyPlace]]
        ] = {}

    async def reverse_geocode(self, lat: float, lon: float) -> ReverseGeocodeResult:
        key = (round(lat, 3), round(lon, 3))
        now = time.monotonic()
        cached = self._rev_cache.get(key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        async with self._nominatim_lock:
            # Re-check cache after waiting on lock
            now = time.monotonic()
            cached = self._rev_cache.get(key)
            if cached and (now - cached[0]) < self.CACHE_TTL_S:
                return cached[1]

            # Enforce max 1 req/sec on Nominatim
            elapsed = now - self._last_nominatim_ts
            if elapsed < 1.05:
                await asyncio.sleep(1.05 - elapsed)

            params = {
                "format": "jsonv2",
                "lat": f"{lat:.5f}",
                "lon": f"{lon:.5f}",
                "addressdetails": "1",
                "zoom": "17",
            }
            headers = {"User-Agent": self._user_agent, "Accept": "application/json"}
            timeout = aiohttp.ClientTimeout(total=10)
            try:
                conn = aiohttp.TCPConnector(family=socket.AF_INET)
                async with (
                    aiohttp.ClientSession(connector=conn) as http,
                    http.get(
                        self.NOMINATIM_URL, params=params, headers=headers, timeout=timeout
                    ) as resp,
                ):
                    self._last_nominatim_ts = time.monotonic()
                    if resp.status >= 400:
                        raise LocationProviderError(f"Nominatim HTTP {resp.status}")
                    data: dict[str, Any] = await resp.json()
            except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
                raise LocationProviderError(f"Nominatim lookup failed: {exc}") from exc

        addr = data.get("address") or {}
        road = addr.get("road") or addr.get("pedestrian") or addr.get("footway")
        neighbourhood = (
            addr.get("neighbourhood")
            or addr.get("suburb")
            or addr.get("residential")
            or addr.get("quarter")
        )
        city = (
            addr.get("city")
            or addr.get("town")
            or addr.get("village")
            or addr.get("state_district")
        )
        postcode = addr.get("postcode")

        parts = [p for p in (road, neighbourhood, city) if p]
        area_summary = ", ".join(parts) if parts else str(data.get("display_name") or "this area")
        result = ReverseGeocodeResult(
            area_summary=area_summary,
            road=road,
            neighbourhood=neighbourhood,
            city=city,
            postcode=postcode,
        )
        self._rev_cache[key] = (time.monotonic(), result)
        return result

    async def _query_overpass(self, ql: str) -> dict[str, Any]:
        headers = {"User-Agent": self._user_agent, "Accept": "application/json"}
        timeout = aiohttp.ClientTimeout(total=10)
        last_exc: Exception | None = None
        async with self._overpass_sem:
            for endpoint in self.OVERPASS_URLS:
                try:
                    conn = aiohttp.TCPConnector(family=socket.AF_INET)
                    async with (
                        aiohttp.ClientSession(connector=conn) as http,
                        http.post(
                            endpoint, data={"data": ql}, headers=headers, timeout=timeout
                        ) as resp,
                    ):
                        if resp.status >= 400:
                            last_exc = LocationProviderError(f"Overpass HTTP {resp.status}")
                            continue
                        payload: Any = await resp.json(content_type=None)
                        if isinstance(payload, dict) and "elements" in payload:
                            return payload
                        last_exc = LocationProviderError("Overpass returned unexpected payload")
                except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
                    last_exc = exc
        raise LocationProviderError(f"Overpass lookup failed: {last_exc}") from last_exc

    @staticmethod
    def _parse_overpass_elements(
        data: dict[str, Any], *, lat: float, lon: float, norm_cat: str
    ) -> list[NearbyPlace]:
        places: list[NearbyPlace] = []
        seen_names: set[str] = set()
        for el in data.get("elements") or []:
            el_tags = el.get("tags") or {}
            name = str(el_tags.get("name") or "").strip() or norm_cat.capitalize()
            center = el.get("center") or {}
            plat = el.get("lat") if el.get("lat") is not None else center.get("lat")
            plon = el.get("lon") if el.get("lon") is not None else center.get("lon")
            if plat is None or plon is None:
                continue
            dedupe_key = f"{name.lower()}:{round(float(plat), 4)}:{round(float(plon), 4)}"
            if dedupe_key in seen_names:
                continue
            seen_names.add(dedupe_key)
            hours = el_tags.get("opening_hours")
            places.append(
                NearbyPlace(
                    name=name,
                    category=norm_cat,
                    distance_m=haversine_m(lat, lon, float(plat), float(plon)),
                    bearing_deg=bearing_deg(lat, lon, float(plat), float(plon)),
                    opening_hours=str(hours) if hours else None,
                )
            )
        return places

    async def search_nearby(
        self, lat: float, lon: float, category: str, radius_m: int
    ) -> list[NearbyPlace]:
        """Query OpenStreetMap Overpass for nearby POIs with 5-minute caching."""
        norm_cat = category.lower().strip()
        tags = _OSM_CATEGORY_FILTERS.get(norm_cat)
        if not tags:
            raise ValueError(f"Unsupported category: {category}")

        key = (norm_cat, round(lat, 3), round(lon, 3), radius_m)
        now = time.monotonic()
        cached = self._nearby_cache.get(key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        clauses = [f'nwr["{k}"="{v}"](around:{radius_m},{lat:.5f},{lon:.5f});' for k, v in tags]
        ql = f"[out:json][timeout:10];(\n{''.join(clauses)}\n);\nout center tags;"
        data = await self._query_overpass(ql)
        places = self._parse_overpass_elements(data, lat=lat, lon=lon, norm_cat=norm_cat)

        places.sort(key=lambda p: p.distance_m)
        self._nearby_cache[key] = (time.monotonic(), places)
        return places


class GoogleLocationProvider:
    """Optional Google Maps Geocoding + Places API (New) provider (server-side key only)."""

    GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"
    PLACES_URL = "https://places.googleapis.com/v1/places:searchNearby"
    CACHE_TTL_S = 300.0

    def __init__(self, settings: Settings) -> None:
        self._api_key = settings.google_maps_api_key
        self._rev_cache: dict[tuple[float, float], tuple[float, ReverseGeocodeResult]] = {}
        self._nearby_cache: dict[
            tuple[str, float, float, int], tuple[float, list[NearbyPlace]]
        ] = {}

    async def reverse_geocode(self, lat: float, lon: float) -> ReverseGeocodeResult:
        key = (round(lat, 3), round(lon, 3))
        now = time.monotonic()
        cached = self._rev_cache.get(key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        params = {"latlng": f"{lat:.5f},{lon:.5f}", "key": self._api_key}
        timeout = aiohttp.ClientTimeout(total=10)
        try:
            async with (
                aiohttp.ClientSession() as http,
                http.get(self.GEOCODE_URL, params=params, timeout=timeout) as resp,
            ):
                if resp.status >= 400:
                    raise LocationProviderError(f"Google Geocode HTTP {resp.status}")
                data: dict[str, Any] = await resp.json()
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise LocationProviderError(f"Google Geocode failed: {exc}") from exc

        results = data.get("results") or []
        summary = results[0].get("formatted_address") if results else "this area"
        res = ReverseGeocodeResult(area_summary=str(summary))
        self._rev_cache[key] = (time.monotonic(), res)
        return res

    async def search_nearby(
        self, lat: float, lon: float, category: str, radius_m: int
    ) -> list[NearbyPlace]:
        norm_cat = category.lower().strip()
        types_list = _GOOGLE_CATEGORY_TYPES.get(norm_cat)
        if not types_list:
            raise ValueError(f"Unsupported category: {category}")

        key = (norm_cat, round(lat, 3), round(lon, 3), radius_m)
        now = time.monotonic()
        cached = self._nearby_cache.get(key)
        if cached and (now - cached[0]) < self.CACHE_TTL_S:
            return cached[1]

        body = {
            "includedTypes": types_list,
            "maxResultCount": 5,
            "locationRestriction": {
                "circle": {
                    "center": {"latitude": lat, "longitude": lon},
                    "radius": float(radius_m),
                }
            },
        }
        # Basic field mask avoids Enterprise openingHours SKU unless explicitly requested
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self._api_key,
            "X-Goog-FieldMask": "places.displayName,places.location,places.formattedAddress",
        }
        timeout = aiohttp.ClientTimeout(total=10)
        try:
            async with (
                aiohttp.ClientSession() as http,
                http.post(self.PLACES_URL, json=body, headers=headers, timeout=timeout) as resp,
            ):
                if resp.status >= 400:
                    raise LocationProviderError(f"Google Places HTTP {resp.status}")
                data: dict[str, Any] = await resp.json()
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise LocationProviderError(f"Google Places failed: {exc}") from exc

        places: list[NearbyPlace] = []
        for p in data.get("places") or []:
            loc = p.get("location") or {}
            plat = loc.get("latitude")
            plon = loc.get("longitude")
            if plat is None or plon is None:
                continue
            disp = (p.get("displayName") or {}).get("text") or norm_cat.capitalize()
            places.append(
                NearbyPlace(
                    name=str(disp),
                    category=norm_cat,
                    distance_m=haversine_m(lat, lon, float(plat), float(plon)),
                    bearing_deg=bearing_deg(lat, lon, float(plat), float(plon)),
                    opening_hours=None,
                )
            )
        places.sort(key=lambda x: x.distance_m)
        self._nearby_cache[key] = (time.monotonic(), places)
        return places


def get_location_provider(settings: Settings) -> LocationProvider:
    """Select OSM (default) or Google Places (if configured with server key)."""
    if settings.location_provider == "google" and settings.google_maps_api_key:
        return GoogleLocationProvider(settings)
    return OsmLocationProvider(settings)
