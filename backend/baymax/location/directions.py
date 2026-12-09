"""Geodesic distance, bearing, compass cardinal, and relative clock-position math."""

from __future__ import annotations

import math

EARTH_RADIUS_M = 6_371_000.0
_COMPASS_8 = (
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
)


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres between two WGS84 coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial true-north bearing in degrees [0, 360) from point 1 to point 2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlambda = math.radians(lon2 - lon1)
    y = math.sin(dlambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def bearing_to_compass(bearing: float) -> str:
    """Convert true-north bearing [0, 360) to one of 8 compass directions."""
    idx = round((bearing % 360.0) / 45.0) % 8
    return _COMPASS_8[idx]


def relative_clock(target_bearing: float, user_heading: float) -> int:
    """Convert target bearing and user heading (degrees) to clock position 1..12."""
    rel = (target_bearing - user_heading) % 360.0
    hour = round(rel / 30.0) % 12
    return 12 if hour == 0 else hour


def format_distance_m(dist_m: float) -> str:
    """Return rounded speakable approximate distance in metres."""
    if dist_m < 30:
        rounded = max(10, int(round(dist_m / 5.0) * 5))
        return f"about {rounded} metres"
    if dist_m < 200:
        rounded = int(round(dist_m / 10.0) * 10)
        return f"about {rounded} metres"
    if dist_m < 1000:
        rounded = int(round(dist_m / 50.0) * 50)
        return f"about {rounded} metres"
    km = round(dist_m / 1000.0, 1)
    return f"about {km} kilometres"
