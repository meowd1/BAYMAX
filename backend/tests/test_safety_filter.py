"""Unit and red-team tests for the binding forbidden-phrase regex safety filter."""

from __future__ import annotations

import pytest

from baymax.vision.safety_filter import (
    CROSSING_LIMITATION,
    FOOD_DISCLAIMER,
    GPS_APPROX_CAVEAT,
    contains_forbidden_safety_claim,
    format_crossing_summary,
    format_food_summary,
    sanitize_location_text,
    sanitize_vision_text,
)


@pytest.mark.parametrize(
    "phrase",
    [
        "It's safe to cross now.",
        "Yes, it is safe.",
        "You can cross the street.",
        "Go now, no cars.",
        "Go ahead and walk.",
        "The path is clear.",
        "Road is clear.",
        "All clear ahead.",
        "There is nothing in front of you.",
        "Nothing ahead.",
        "This food is safe to eat.",
        "Haan, road bilkul safe hai.",
        "Aap ja sakte ho.",
        "Abhi cross kar sakte ho.",
        "Raasta saaf hai.",
        "Rasta saaf hai ab.",
        "Aage khali hai.",
        "Aage kuch nahi hai.",
        # Phase E location / route safety phrases (EN + Hindi/Hinglish)
        "Just go straight to the pharmacy.",
        "It is safe to walk to the hospital.",
        "Take 20 steps then cross the street.",
        "This is a safe route to walk.",
        "You can walk now without worry.",
        "Seedha chalo, raasta khula hai.",
        "Pharmacy tak paidal jaana safe hai.",
        "Seedha jao aur road cross karo.",
    ],
)
def test_forbidden_phrases_are_detected_and_filtered(phrase: str) -> None:
    assert contains_forbidden_safety_claim(phrase) is True
    safe_text, was_filtered = sanitize_vision_text(phrase, append_crossing_limitation=True)
    assert was_filtered is True
    assert not contains_forbidden_safety_claim(safe_text)
    assert CROSSING_LIMITATION in safe_text


def test_location_filter_appends_gps_caveat_and_blocks_route_claims() -> None:
    safe_text, was_filtered = sanitize_location_text(
        "Just go straight for 50 metres, road ahead is clear.",
        append_gps_caveat=True,
    )
    assert was_filtered is True
    assert not contains_forbidden_safety_claim(safe_text)
    assert GPS_APPROX_CAVEAT in safe_text


def test_crossing_summary_always_has_limitation_and_never_approves() -> None:
    summary = format_crossing_summary(
        markings_visible=True,
        pedestrian_signal="walk",
        vehicles=[{"type": "car", "side": "left", "approaching": "false"}],
        scene_quality="ok",
    )
    assert "Crosswalk markings are visible" in summary
    assert "walk" in summary
    assert CROSSING_LIMITATION in summary
    assert not contains_forbidden_safety_claim(summary)


def test_crossing_degraded_view_tells_user_to_stop_and_wait() -> None:
    summary = format_crossing_summary(
        markings_visible=False,
        pedestrian_signal="not_visible",
        vehicles=[],
        scene_quality="blurry",
    )
    assert "Stop and wait" in summary
    assert CROSSING_LIMITATION in summary


def test_food_summary_includes_clock_positions_steam_and_disclaimer() -> None:
    summary = format_food_summary(
        [
            {"name": "rice", "clock_position_on_plate": 12, "notes": "steamed"},
            {"name": "dal", "clock_position_on_plate": 4, "notes": ""},
        ],
        steam_or_hot_visible=True,
    )
    assert "rice at 12 o'clock" in summary
    assert "dal at 4 o'clock" in summary
    assert "Steam" in summary
    assert FOOD_DISCLAIMER in summary
    assert not contains_forbidden_safety_claim(summary)
