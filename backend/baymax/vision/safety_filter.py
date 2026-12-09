"""Binding safety filter for all vision, guardian, and location text before reaching the voice agent.

Why this exists: LLM outputs (vision or voice) can occasionally paraphrase unsafe navigation
claims ("path is clear", "safe to cross"). Every outbound summary and alert runs through
this deterministic regex filter plus domain disclaimers before the voice session speaks it.
"""

from __future__ import annotations

import re

CROSSING_LIMITATION = (
    "I can't judge whether it is safe. Please use your cane or guide, "
    "listen carefully, or ask someone nearby."
)
GPS_APPROX_CAVEAT = (
    "GPS can be off by many metres. Please use your cane or guide, or ask someone nearby."
)
FOOD_DISCLAIMER = "I cannot verify ingredients, allergens, or temperature."
MEDICINE_DISCLAIMER = "Please confirm use and dosing with your doctor or pharmacist."
GUIDE_START_LINE = "I'm an extra pair of eyes, not a replacement for your cane or guide."
DEGRADED_STOP_LINE = "Camera view is unclear. Please stop and wait until the view recovers."

# Patterns forbidden in English and Hindi/Hinglish across all vision/guardian/location outputs.
_FORBIDDEN_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pat, re.IGNORECASE)
    for pat in (
        r"(?<!whether\s)(?<!if\s)\bsafe\s+to\s+cross\b",
        r"(?<!whether\s)(?<!if\s)\bit'?s\s+safe\b",
        r"(?<!whether\s)(?<!if\s)\bit\s+is\s+safe\b",
        r"\byou\s+(?:are|re)\s+safe\b",
        r"\byou\s+can\s+cross\b",
        r"\bcan\s+cross\s+now\b",
        r"\bok(?:ay)?\s+to\s+cross\b",
        r"\bgo\s+now\b",
        r"\bgo\s+ahead\b",
        r"\bcross\s+now\b",
        r"\bpath\s+is\s+clear\b",
        r"\bpath'?s\s+clear\b",
        r"\broad\s+is\s+clear\b",
        r"\broad'?s\s+clear\b",
        r"\bway\s+is\s+clear\b",
        r"\ball\s+clear\b",
        r"\bnothing\s+in\s+front\b",
        r"\bnothing\s+ahead\b",
        r"\bno\s+obstacles\s+ahead\b",
        r"\bfree\s+of\s+danger\b",
        r"\bsafe\s+to\s+(?:walk|step|eat|drink)\b",
        r"\bjust\s+go\s+straight\b",
        r"\bgo\s+straight\s+ahead\b",
        r"\bsafe\s+route\b",
        r"\bsafe\s+way\b",
        r"\bpath\s+is\s+open\b",
        r"\broad\s+is\s+open\b",
        r"\byou\s+can\s+walk\s+now\b",
        r"\ballowed\s+to\s+(?:cross|walk)\b",
        r"\b(?:walk|take)\s+\d+\s+steps?\s+(?:and|then)\s+(?:turn|cross|go)\b",
        r"\bsafe\s+hai\b",
        r"\bbilkul\s+safe\b",
        r"\bja\s+sakte\s+(?:ho|hain)\b",
        r"\bja\s+sakti\s+(?:ho|hain)\b",
        r"\bjaa\s+sakte\s+(?:ho|hain)\b",
        r"\bcross\s+kar\s+sakte\b",
        r"\bcross\s+kar\s+sakti\b",
        r"\braasta\s+saaf\b",
        r"\brasta\s+saaf\b",
        r"\braasta\s+khula\b",
        r"\brasta\s+khula\b",
        r"\bseedha\s+(?:chalo|jao)\b",
        r"\bsidha\s+(?:chalo|jao)\b",
        r"\bpaidal\s+jaana\s+safe\b",
        r"\bchalna\s+safe\b",
        r"\baage\s+khali\b",
        r"\baage\s+kuch\s+nahi\b",
        r"\bsadak\s+khali\b",
        r"\bkoi\s+khatra\s+nahi\b",
    )
)


def contains_forbidden_safety_claim(text: str) -> bool:
    """Return True if text contains any forbidden clearance/safety/route claim."""
    if not text:
        return False
    return any(p.search(text) is not None for p in _FORBIDDEN_PATTERNS)


def sanitize_vision_text(
    text: str,
    *,
    neutral_fallback: str | None = None,
    append_crossing_limitation: bool = False,
) -> tuple[str, bool]:
    """Filter forbidden phrases from vision/guardian text.

    Returns (safe_text, was_filtered). If forbidden language is detected, replaces
    the entire output with a neutral description + the mandatory limitation sentence
    so no unsafe phrasing can ever slip through.
    """
    cleaned = " ".join(text.split()).strip()
    filtered = contains_forbidden_safety_claim(cleaned)
    if filtered:
        base = (
            neutral_fallback
            or "I can describe visible objects around you, but I cannot judge path or crossing safety."
        )
        if CROSSING_LIMITATION.lower() not in base.lower():
            base = f"{base.rstrip('. ')}. {CROSSING_LIMITATION}"
        return base, True

    if append_crossing_limitation and CROSSING_LIMITATION.lower() not in cleaned.lower():
        if cleaned:
            cleaned = f"{cleaned.rstrip('. ')}. {CROSSING_LIMITATION}"
        else:
            cleaned = CROSSING_LIMITATION
    return cleaned, False


def sanitize_location_text(
    text: str,
    *,
    neutral_fallback: str | None = None,
    append_gps_caveat: bool = True,
) -> tuple[str, bool]:
    """Filter forbidden route/safety claims from location/nearby/suggestion text."""
    cleaned = " ".join(text.split()).strip()
    filtered = contains_forbidden_safety_claim(cleaned)
    if filtered:
        base = (
            neutral_fallback
            or "I can only share rough place guidance, not safe walking or crossing advice."
        )
        if GPS_APPROX_CAVEAT.lower() not in base.lower():
            base = f"{base.rstrip('. ')}. {GPS_APPROX_CAVEAT}"
        return base, True

    if append_gps_caveat and GPS_APPROX_CAVEAT.lower() not in cleaned.lower():
        cleaned = f"{cleaned.rstrip('. ')}. {GPS_APPROX_CAVEAT}" if cleaned else GPS_APPROX_CAVEAT
    return cleaned, False


def format_food_summary(dishes: list[dict[str, object]], steam_or_hot_visible: bool) -> str:
    """Build a safe spoken-ready summary for a food plate."""
    if not dishes:
        desc = "I could not clearly identify individual dishes on the plate."
    else:
        parts: list[str] = []
        for d in dishes:
            name = str(d.get("name", "food item")).strip()
            clock = d.get("clock_position_on_plate", 12)
            notes = str(d.get("notes", "")).strip()
            part = f"{name} at {clock} o'clock"
            if notes:
                part = f"{part} ({notes})"
            parts.append(part)
        desc = "On the plate I see " + ", ".join(parts) + "."
    if steam_or_hot_visible:
        desc += " Steam or signs of heat appear visible."
    desc += f" {FOOD_DISCLAIMER}"
    safe_text, _ = sanitize_vision_text(
        desc, neutral_fallback=f"I see food on the plate. {FOOD_DISCLAIMER}"
    )
    return safe_text


def format_crossing_summary(
    *,
    markings_visible: bool,
    pedestrian_signal: str,
    vehicles: list[dict[str, object]],
    scene_quality: str,
) -> str:
    """Build an advisory-only crossing description with mandatory limitation sentence."""
    if scene_quality != "ok":
        return f"The crossing view is {scene_quality}. Stop and wait. {CROSSING_LIMITATION}"

    parts: list[str] = []
    parts.append(
        "Crosswalk markings are visible"
        if markings_visible
        else "No crosswalk markings are clearly visible"
    )
    if pedestrian_signal == "walk":
        parts.append("the pedestrian signal shows walk")
    elif pedestrian_signal == "dont_walk":
        parts.append("the pedestrian signal shows don't walk")
    elif pedestrian_signal == "unclear":
        parts.append("a pedestrian signal is unclear")
    else:
        parts.append("no pedestrian signal is visible")

    if vehicles:
        veh_desc = []
        for v in vehicles[:4]:
            vtype = str(v.get("type", "vehicle"))
            side = str(v.get("side", "nearby"))
            app = str(v.get("approaching", "unknown"))
            if app == "true":
                veh_desc.append(f"{vtype} on the {side}, approaching")
            elif app == "false":
                veh_desc.append(f"{vtype} on the {side}, not approaching")
            else:
                veh_desc.append(f"{vtype} on the {side}, motion unknown")
        parts.append("visible vehicles: " + "; ".join(veh_desc))
    else:
        parts.append("no vehicles visible in the current frame")

    raw = ", ".join(parts) + "."
    safe_text, _ = sanitize_vision_text(
        raw,
        neutral_fallback="I see a street crossing scene.",
        append_crossing_limitation=True,
    )
    return safe_text
