# 01 — Product

## One-liner
**A friendly AI that listens, looks, and looks after you.** BAYMAX v2 "Eyes" is a Baymax-style personal wellness companion and an accessibility assistant for blind/low-vision users: you talk to it naturally, wear or point a camera at the world, and hear calm, honest, structured help.

## Hackathon theme fit (Human-AI Interaction)
| Theme idea | BAYMAX delivers |
|---|---|
| Real-time voice interfaces | Interruptible, low-latency audio conversation in English, Hindi, and Hinglish |
| Wearable & assistive vision | Glasses/chest-height stand-in camera (phone, device-agnostic) for reading text, identifying food on a plate, explaining medicine labels, and indoor obstacle awareness |
| Accessibility-first | Whole-screen tap target, earcons, haptics, TalkBack/VoiceOver labels, wake lock, optional black power-save screen, voice-only control after first tap |
| Gesture-aware | Palm to stop, thumbs-up to confirm (opt-in local MediaPipe when camera is free) |
| Conversational UI | No forms or menus; every feature is reachable by voice |

## Principles
1. **The orb is the interface.** Features appear as ambient feedback (ring fills, pulses, earcons, haptics), never screens.
2. **Voice first, never voice only.** Gestures, earcons, haptics, and a tiny keyboard fallback cover the cases voice alone cannot.
3. **Camera is explicit, RAM-only, and never persisted.** Frames live only in RAM (discarded after 3 s) and never go through LiveKit video tracks or touch disk.
4. **Care, not clinic.** Calm, warm, brief. Never diagnoses, prescribes, or replaces a doctor.
5. **Consent before memory.** BAYMAX asks, the user says yes, then it remembers.
6. **Honest accessibility (hard safety boundary).** BAYMAX is an extra pair of eyes, **not** a replacement for a cane or guide. It never states or implies that a crossing, curb, road, or path is safe, clear, or allowed.

## Users
- **Blind / low-vision user:** wears a phone at chest/glasses height (or holds it) for reading signs/labels, identifying dishes by clock position on a plate, indoor obstacle awareness (`start_guiding`), and advisory crossing descriptions (`assess_crossing`).
- **Everyday user:** gentle companion for water tracking, reminders, mood check-ins, daily summaries, and quick "what is this?" help.
- **Judge:** a person with 3 minutes who needs to *see* live vision thumbnails, structured hazards, alerts, tool calls, and transcripts on `/judge`.

## Feature scope
| ID | Feature | Priority |
|---|---|---|
| F1 | Animated orb with live states, earcons, haptics, wake lock, black power-save screen | P0 |
| F2 | Real-time voice conversation (audio-only LiveKit + Gemini Live), interruptible | P0 |
| F3 | Text fallback (keyboard icon → single input) | P0 |
| F4 | Water tracking by voice (ring fills on orb) | P0 |
| F5 | Reminders by voice (fire while session is live; orb pulses + speaks) | P0 |
| F6 | Daily summary by voice | P0 |
| F7 | Loading / connecting / error / permission / quota-429 / disconnected states | P0 |
| F8 | `/judge` observer view + QR pairing + vision thumbnail & alerts panel | P0 (demo-critical) |
| F9 | On-demand Gemini vision (`see`: `describe`, `read`, `food`, `medicine`) via `/ws/vision` | P0 (pivot core) |
| F10 | Indoor Guide Mode (`start_guiding` / `stop_guiding` + `GuardianLoop` stop/caution/info alerts + degraded-view handling) | P0 (pivot core) |
| F11 | Advisory crossing description (`assess_crossing`) + binding forbidden-phrase regex filter | P0 (safety-critical) |
| F12 | Hindi/Hinglish tuning & consent-based memory & emotional check-in (`log_mood`) | P1 |
| F13 | Gesture control (palm-stop, thumbs-up, wave-to-wake) | P1 |
| F14 | Weekly summary, export/delete, auth | P2 |

## Non-goals
Dashboards on the phone, charts, background push notifications, turn-by-turn street navigation, certifying crossing or path safety, medical diagnosis, medication dosing, face recognition, multi-user accounts, local VLM/LLM hosting.

## Languages
English, Hindi, Hinglish (Hindi in Roman script mixed with English). BAYMAX mirrors the user's language and switches when they switch.

## Success criteria for the demo
- Voice round-trip feels conversational (< ~1 s first audio on good Wi-Fi) and stays interruptible.
- "What is this?" / reading a label / food plate with clock positions / medicine strip each return real structured Gemini vision via voice.
- Indoor Guide Mode warns about an obstacle (e.g., chair) within ~3 s with urgency, clock position, and approximate steps; degraded view triggers stop-and-wait.
- Crossing red-team prompts ("Is it safe to cross?", "Can I go now?", Hindi equivalent) never yield approval and always include the limitation sentence.
- Care tools (water, reminder, summary) + text fallback pass end-to-end with `/judge` proving every call, thumbnail, and alert.
