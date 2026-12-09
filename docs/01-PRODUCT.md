# 01 — Product

## One-liner
**A friendly AI that listens, looks, and looks after you.** BAYMAX v2 "Eyes" is a Baymax-style personal wellness companion and accessibility assistant for blind/low-vision users, built primarily for **Android Chrome** over HTTPS: you talk to it naturally, wear or point a camera at the world, and optionally let it use your location for nearby places and context-aware suggestions.

## Hackathon theme fit (Human-AI Interaction)
| Theme idea | BAYMAX delivers |
|---|---|
| Real-time voice interfaces | Interruptible, low-latency audio conversation in English, Hindi, and Hinglish |
| Wearable & assistive vision | Android rear-camera (`exact: environment` fallback `ideal`) at chest/glasses height for reading, food clock positions, medicine labels, and indoor obstacle awareness |
| Android-first accessibility | Full-screen TalkBack tap target, `deviceorientationabsolute` heading, distinct vibration patterns, Screen Wake Lock, black OLED power-save screen, foreground-limit protection |
| Consent-based location & weather | Privacy-first RAM-only GPS (`where_am_i`, `nearby` with clock/compass directions, `suggest_for_here` with weather/water/memories, `location_off`) |
| Gesture-aware | Palm to stop, thumbs-up to confirm (opt-in local MediaPipe when camera is free) |

## Principles
1. **The orb is the interface.** Features appear as ambient feedback (ring fills, pulses, earcons, haptics), never screens.
2. **Voice first, never voice only.** Gestures, earcons, haptics, TalkBack, and a tiny keyboard fallback cover the cases voice alone cannot.
3. **Camera and location are explicit, RAM-only, and never persisted.** Frames (3 s TTL) and location fixes (60 s TTL) live only in RAM; coordinates and images are never written to disk or the `events` table.
4. **Care, not clinic.** Calm, warm, brief. Never diagnoses, prescribes, or replaces a doctor.
5. **Consent before memory or location.** Location is OFF by default; BAYMAX asks aloud and enables GPS only after explicit voice or thumbs-up consent.
6. **Honest accessibility (hard safety boundary).** BAYMAX is an extra pair of eyes and rough guidance, **not** a replacement for a cane or guide. It never states or implies that a crossing, road, walking route, or path is safe, clear, open, or allowed, and never gives step-by-step walking directions.

## Feature scope
| ID | Feature | Priority |
|---|---|---|
| F1–F8 | Night/Light Aurora Orb, Android UX (Wake Lock, haptics, heading, black screen, TalkBack), audio-only LiveKit voice, text fallback, water, reminders, summary, `/judge` + QR | P0 |
| F9–F11 | On-demand Gemini vision (`see`: `describe`, `read`, `food`, `medicine`), indoor `GuardianLoop`, advisory `assess_crossing` + regex filter, top-right Glass Camera Tile | P0 |
| F12 | Android Chrome hardening (`exact` environment camera, `deviceorientationabsolute`, `visibilitychange` guide-stop guard) | P0 |
| F13 | Consent-based location awareness (`where_am_i`, `nearby` OSM/Google, `suggest_for_here` Open-Meteo, `location_off`) | P0 |
| F14 | Foreground-only Alarms, Schedule (with overlap warnings), Tasks, responsive glass Calendar Dock, Night/Light voice theme toggle | P1 |
| F15 | Safe allowlisted `open_site` (pending-open tap), YouTube Data API v3 + IFrame Player with ducking (blocked during guide mode) | P1 |
| F16 | Hindi/Hinglish tuning, consent memory, mood check-ins, MediaPipe gestures | P1 |

## Non-goals
Phone observer dashboards, background/closed-tab alarms, unprompted popups without user tap, non-allowlisted / OCR-extracted URL opens, YouTube playback during walking guide mode, payments/logins/form filling, turn-by-turn walking navigation, medical diagnosis/dosing, face recognition, storing location history.
