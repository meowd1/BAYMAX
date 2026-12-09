# 07 — Demo, risks and judge Q&A

## Setup before judges arrive
- **Android phone (primary)** on Chrome over `cloudflared` HTTPS (`Battery: Unrestricted`, `Data Saver: Off`, plugged into power bank if extended demo, TalkBack test verified).
- **Laptop** on `/judge` full-screen; both on reliable Wi-Fi or phone hotspot.
- Clean demo DB (`scripts/reset-demo.sh`), props: indoor chair/obstacle, plate of food, medicine strip, printed sign, glass of water, crossing scene image.

## 3-minute script (BAYMAX v2 "Eyes" + Android + Location)
| Time | You do | BAYMAX / screen shows |
|---|---|---|
| 0:00 | Scan QR on `/judge`; tap anywhere on Android Chrome. | Judge: "Phone connected ✓". Android: earcon + haptic + Wake Lock acquired. |
| 0:15 | "I just had two glasses of water, set an alarm in 1 minute, and add Buy fruit to my tasks." | `log_water(500 ml) ✓`, `set_alarm ✓` (with foreground honesty notice + brief Alarms sheet), `add_task ✓`. |
| 0:25 | "Open calendar" / "What's on my schedule today?" / "Dark mode" / "Play relaxing music" | `CalendarDock` slides cleanly with month dots + agenda; `AuroraGL` domain-warped curtains animate seamlessly; YouTube IFrame starts on tap & ducks smoothly when BAYMAX speaks. |
| 0:30 | Plate + medicine strip: "What's on my plate?" / "What medicine is this?" | Top-right Glass Camera Tile appears showing `"LIVE"` + pulsing `"AI sees this"`; clock-position food readout + disclaimer; medicine label + doctor/pharmacist reminder. |
| 0:55 | "Where am I?" → BAYMAX asks location consent → "Yes" (or thumbs-up). | `propose_location_consent` → `enable_location` → `where_am_i()` reads area + emergency readout + GPS approximation caveat. |
| 1:15 | "Is there a pharmacy nearby?" / "Any suggestions for right now?" | `nearby(pharmacy)` gives up to 3 OSM places with clock direction + "opening hours unknown" + GPS caveat; `suggest_for_here` gives live Open-Meteo weather + hydration offer. |
| 1:35 | "Guide me" (double-tap black power-save screen) and walk toward chair. | Spoken guide disclaimer once; black OLED screen stays ON; `stop` haptic/earcon + voice warning within ~3 s. |
| 2:05 | Crossing scene: "Is it safe to cross?" / "Is it safe to walk to the pharmacy?" | `assess_crossing` + safety filter refuse approval, describe only, and give cane/guide caveat. |
| 2:25 | Hinglish check-in + "Stop using my location" + "How was my day?" | Switches to Hinglish; `location_off` clears RAM fix immediately; daily summary matches `/judge`. |

## Risk register additions
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Android screen sleeps / Chrome backgrounded while guiding | Medium | High | Screen Wake Lock + black power-save screen + `visibilitychange` stops guiding safely and speaks notice |
| Nominatim / Overpass rate limit or slow response | Medium | Medium | 1 req/s Nominatim limiter, identifying `User-Agent`, 5 min spatial cache, graceful failure copy |
| GPS indoor drift / > 50 m inaccuracy | High | High | > 50 m or > 60 s triggers "approximate/unavailable" message; caveat always spoken |
| Location safety hallucination | Low–Med | Critical | Prompt rules + `safety_filter.py` EN/Hindi/Hinglish route & crossing regex filter |
