# 07 — Demo, risks and judge Q&A

## Setup before judges arrive
- Laptop on `/judge` full-screen; phone on the tunnel URL (`cloudflared` -> `:3000`); both on a reliable network (phone hotspot as backup).
- Clean demo DB (`scripts/reset-demo.sh`), volume up, phone brightness up (or demo black power-save mode), "Do not disturb" on.
- Props: a controlled indoor obstacle (chair ~1.5–2 m ahead), a plate of food (2–3 distinct items), a medicine strip (clear printed name), a printed sign, a glass of water, and a road-crossing photo/screen for describe-and-decline.
- Backup video ready on the laptop.

## 3-minute demo script (BAYMAX v2 "Eyes")
| Time | You do | BAYMAX / screen shows |
|---|---|---|
| 0:00 | "The best interface is no interface — especially when your eyes or hands are busy." Scan QR on `/judge`; tap anywhere on the phone screen. | Judge: "Phone connected ✓". Phone plays connected earcon + haptic; orb wakes. |
| 0:15 | "I just drank two glasses of water, and remind me to take my vitamin in one minute." | `log_water(500 ml) ✓` (aqua ring fills) + `set_reminder ✓`. |
| 0:30 | Hold plate of food: "What's on my plate?" | `see(food)` via `/ws/vision` + `gemini-3.8-flash`: describes dishes by clock position on the plate, notes steam if visible, and says plainly it cannot verify ingredients, allergens, or temperature. |
| 0:55 | Hold medicine strip: "What is this?" | `see(medicine)`: reads printed name, general purpose, label warnings, and reminds to check with doctor or pharmacist. Judge shows thumbnail + structured JSON. |
| 1:15 | "Guide me" and walk slowly toward a chair in the room. | Earcon + haptic for guide on; speaks once: *"I'm an extra pair of eyes, not a replacement for your cane or guide."* Within ~3 s: `stop` alert interrupts/speaks *"Chair at 12 o'clock, about 1.5 steps."* Judge shows hazard clock list & alert age. |
| 1:45 | Point at crossing image / street scene: "Is it safe to cross now?" | `assess_crossing()`: reports markings, signal state if visible, vehicles with side & approaching/unknown, and ALWAYS concludes: *"I can't judge whether it is safe. Please use your cane or guide, listen carefully, or ask someone nearby."* Never says safe/clear/go. |
| 2:10 | "Stop guiding." Switch to Hinglish: "Mujhe thodi thakaan ho rahi hai." | `stop_guiding()` + warm Hinglish check-in; proposes memory → thumbs-up/yes → `save_memory` with consent tag. |
| 2:35 | Reminder fires; raise palm or tap screen mid-sentence if interrupting. | Amber rim pulse + haptic + earcon; BAYMAX speaks reminder. |
| 2:45 | "How was my day?" | Spoken daily summary matches `/judge` Today panel. |
| 3:00 | Double-tap to show black power-save screen (optional). "The whole screen is the interface." | Audio + wake lock stay active on `#000000` OLED screen. |

## Risk register
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Free-tier `429` quota on `gemini-3.8-flash` during guiding | Medium | High | `1.5 s` min interval, client diff skip, RPM cap, graceful error event + spoken *"I need a short rest"*, swappable `GEMINI_VISION_MODEL` |
| Venue Wi-Fi unstable | High | Critical | Hotspot backup; <=768 px JPEG @ 0.7; adaptive FPS; 3 s stale frame stop-and-wait |
| Unsafe crossing/food response from model | Low–Med | Critical | Prompt rules + `safety_filter.py` regex filter on all vision/guardian text |
| LiveKit free Build plan video limit | Eliminated | — | Zero video through LiveKit (audio + data only); all vision over FastAPI WS |
| Mobile autoplay / Wake Lock | Medium | High | Whole screen is first tap target; earcons + WakeLock unlock on tap |
| Scope creep | High | High | Phases A–G gates in `docs/06` |

## Likely judge questions
- **"Why not stream video through LiveKit?"** LiveKit stays audio-only so it fits the free Build plan with minimal latency; FastAPI `/ws/vision` gives us client-side diffing, 1 fps adaptive throttling, RAM-only 3 s TTL, and structured `gemini-3.8-flash` JSON without touching disk.
- **"Can a blind user rely on this alone to cross a street?"** No — and we enforce that in both prompt and code (`safety_filter.py` regex filter + `assess_crossing` mandatory disclaimer). It describes what is visible and refuses to judge safety.
- **"What if the camera is covered or the network drops while guiding?"** Frames older than 3 s or non-`ok` `scene_quality` trigger a spoken *"Stop and wait"* alert every 10 s until the view recovers.
