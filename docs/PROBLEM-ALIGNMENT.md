# Problem Statement Alignment

**Challenge Theme:** *Human-AI Interaction — rethink the interface between humans and software; go beyond buttons, forms and text boxes; real-time voice, visual understanding, accessibility-first, gesture-aware, conversational UI, multimodal.*

---

## 1. Theme-to-Implementation Mapping

| Theme Concept | What BAYMAX Implements | Exact Code & Test Evidence | Honest Limits |
|---|---|---|---|
| **Go Beyond Buttons, Forms & Text Boxes** | Full-screen orb + ambient glass feedback (`AuroraGL` curtains, translucent bottom sheets, top-right camera tile, compact `252 px` collapsible Dock). No permanent dashboard chrome on `/`. | `web/app/page.tsx`, `web/components/Orb.tsx`, `web/components/AuroraGL.tsx`, `web/components/GlassPanel.tsx`, `web/tests/components.test.tsx` | Keyboard fallback (`KeyboardFallback.tsx`) and visual Dock controls still exist for silent environments or sighted inspection. |
| **Real-Time Voice** | Interruptible bilingual/trilingual audio conversation (English, Hindi, Hinglish) over audio-only LiveKit WebRTC + Gemini Live (`gemini-3.8-live`), speaking 1–3 concise sentences per turn. | `backend/baymax/agent/worker.py`, `prompts.py`, `baymax_agent.py`, `backend/tests/test_prompts.py` | Live Gemini Live audio quality depends on network RTT & LiveKit Cloud dispatch; not exercised end-to-end inside offline `pytest`. |
| **Visual Understanding** | Dedicated FastAPI `google-genai` pipeline (`gemini-3.8-flash` + fallback chain) on `WS /ws/vision` (`<=768 px` JPEG) for `describe`, `read_text`, `food`, `medicine`, indoor `hazards` (`GuardianManager`), and `crossing_scene`. | `backend/baymax/vision/{service,guardian,schemas,safety_filter}.py`, `web/lib/useFrameStream.ts`, `backend/tests/test_vision_service.py`, `test_guardian.py` | Vision runs only while Chrome stays in the foreground (`visibilitychange` stops guiding); model latency (`~1.5–3.7 s` recorded) makes it supplemental to a white cane, never primary collision avoidance. |
| **Accessibility-First** | Single full-viewport tap button (`fixed inset-0`), TalkBack `aria-live` state captions, WebAudio earcons, distinct `navigator.vibrate` haptics (`stop` strongest), Screen Wake Lock, `#000000` OLED power-save screen, pinch-zoom enabled, strict `jsx-a11y` + `vitest-axe`. | `web/app/page.tsx`, `layout.tsx`, `lib/useEarcons.ts`, `lib/useDeviceHeading.ts`, `tests/a11y.test.tsx`, `docs/ACCESSIBILITY.md` | Physical Android TalkBack, Chrome GPU FPS, and contrast over glass still require manual device verification (`docs/ACCESSIBILITY.md`). |
| **Gesture-Aware** | Local `@mediapipe/tasks-vision` recognition (`Open_Palm` interrupt/snooze, `Thumb_Up` consent/dismiss, `Open_Palm` wave to wake) + touch gestures (tap, double-tap power-save, 600 ms long-press, swipe drawer/sheet). | `web/lib/useGestures.ts`, `scripts/fetch-mediapipe-assets.mjs`, `web/tests/protocol_and_logic.test.ts` | Camera arbitration suspends MediaPipe gestures while `useFrameStream` streams rear camera frames to Gemini Vision. |
| **Conversational UI & Multimodal Tools** | Every tool emits real-time `baymax.events` driving orb overlays, audible alarms, calendar agenda/tasks, consent location/weather (`where_am_i`, `nearby`, `suggest_for_here`), safe allowlisted web opens, and ducking YouTube playback. | `backend/baymax/agent/baymax_agent.py`, `location/`, `core/{alarms,schedule,tasks,water,reminders,memory}.py`, `web/`, `backend/tests/test_agent_tools_and_coverage.py` | Spoken turns trigger a two-step pending-open card for external sites (`window.open` browser popup rule) and disable media/web tools while guiding. |

---

## 2. Core Design Principles

1. **The orb is the interface:** State changes surface through aurora motion, eye posture, captions, earcons, and vibration instead of static multi-page menus.
2. **Voice first, never voice only:** TalkBack labels, `KeyboardFallback`, touch gestures, and visual sheets cover silent spaces and accessibility fallbacks.
3. **Camera & GPS on explicit use, strictly RAM-only:** Frames (`3 s` TTL) and coordinates (`60 s` TTL) live solely in RAM and never enter SQLite or logs; location requires spoken or thumbs-up consent first.
4. **Advisory-only mobility:** Spatial hazard clock positions (`9–3`) and OpenStreetMap directions include explicit approximation caveats and never declare a path or crossing safe.
5. **Consent-based memory:** Personal preferences/allergies are proposed (`propose_memory`) and stored only after explicit confirmation (`save_memory`).

---

## 3. What We Deliberately Did Not Claim

- **No safe-crossing approval or step-by-step walking navigation:** Prompt rules + regex filtering (`safety_filter.py`) block English & Hindi/Hinglish clearance phrases and always defer to a cane, guide, hearing, or nearby person.
- **No background/closed-tab alarms or OS wakeups:** Browser WebAudio chimes ring only while BAYMAX stays open in the foreground (explicitly stated in UI, tool output, and docs).
- **Not a medical device:** Never diagnoses conditions, recommends medication dosing, or identifies unlabelled pills by appearance.
- **No fabricated performance/accessibility numbers:** All benchmarks, test counts, and audit statuses clearly separate automated results from physical Android QA items still pending device execution.
