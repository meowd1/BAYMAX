# 05 — UX and orb specification (accessibility-first)

## Design intent
Calm, premium, minimal, **accessibility-first**. A white orb with two black oval eyes on a near-white background — plus an optional **black OLED power-save screen** for wearable/pocket/chest-height use. Original design only: **no line between the eyes, no chest port, no character silhouette.**

## Visual tokens
| Token | Value |
|---|---|
| Background | `#FAFAF8` (warm off-white) or `#000000` in black power-save mode |
| Orb fill | radial gradient `#FFFFFF` → `#F0F0EC`, soft inner highlight and shadow |
| Orb shadow | `0 30px 60px rgba(0,0,0,.08), 0 6px 14px rgba(0,0,0,.05)` |
| Eyes | `#111`, ovals, width ≈ 7% of orb, height ≈ 12% of orb, spacing ≈ 26% of orb width |
| Accent (water ring) | soft aqua `#7CC6D8` at 70% opacity |
| Accent (reminder) | warm amber `#F2B66B` rim pulse |
| Accent (seeing / guiding) | thin ring `#BFC7CC` rotating slowly + live camera dot; `guide` mode adds subtle breathing pulse |
| Accent (safety / stop alert) | steady warm tint `#F6D5C8`, no flashing |
| Font | system UI stack; captions 17–18 px, `#555` |
| Orb diameter | `min(72vw, 52vh, 360px)` |

## Layout
- **Phone `/` (wearable/handheld stand-in):** **The entire screen is the tap target and orb surface** (`role="application"` / button semantics with TalkBack & VoiceOver `aria-label` describing live state). One caption line (`aria-live="polite"`). Two minimal unobtrusive edge controls (`>= 44×44 px` touch targets) for accessibility/fallback: tiny keyboard fallback icon (bottom-right) and tiny power-save black-screen toggle (bottom-left, also toggleable by voice/double-tap). Every feature works by **voice alone** after the first tap.
- **Laptop `/judge`:** two columns on `>= 1024 px`. Left: orb mirror + state label + latency + guide status. Right: live transcript, tool calls, Today state, **Vision thumbnail (`<=320 px` from `/ws/judge`) + latest analysis JSON + hazard list with clock positions + last 10 alerts with urgency and age**, gestures, pairing QR.

## Accessibility-first features (`/` phone surface)
1. **Whole-screen tap target:** tapping anywhere on the screen wakes/connects (on disconnected/resting) or interrupts speaking. Long-press (600 ms) rests/disconnects. Double-tap toggles black power-save screen while connected.
2. **Earcons (`lib/useEarcons.ts`):** crisp, soft Web Audio API synthesized tones (unlocked on first tap; zero external audio files) for:
   - `connected` (gentle rising two-note chime)
   - `listening` (soft single low-to-mid blip)
   - `guiding_on` / `guiding_off` (distinct warm confirmation cadence)
   - `alert_caution` / `alert_stop` (clear distinct non-harsh alert tones)
   - `error` (soft descending two-note cue)
3. **Haptics (`navigator.vibrate` where supported):**
   - connected: `[30]`
   - listening: `[15]`
   - guiding on: `[40, 40, 40]`
   - caution alert: `[80]`
   - stop alert / reminder: `[140, 60, 140]`
4. **Screen Wake Lock (`navigator.wakeLock`):** acquired automatically when connected / guiding so the screen doesn't sleep while wearing the phone; re-acquired on `visibilitychange`.
5. **Black power-save screen:** covers the visual UI in `#000000` (with a faint `aria-label` tap-to-wake-screen or double-tap hint for sighted helpers) while keeping audio, Wake Lock, and `/ws/vision` frame streaming running.
6. **TalkBack / VoiceOver:** clear `aria-label` on the full-screen orb button (`"BAYMAX, listening. Tap to interrupt, double-tap for black screen"`), `aria-live="polite"` captions, `>= 44×44 px` auxiliary controls.

## State specification
| State | Eyes | Orb motion | Other |
|---|---|---|---|
| `disconnected` | closed (thin horizontal lines) | opacity .6, breathing 8 s | caption "Tap anywhere to start" |
| `connecting` | open slowly (400 ms) | rim shimmer rotates | |
| `resting` | half-closed | breathing 8 s | caption "Tap or wave to wake" |
| `idle` | open, blink every 3–6 s | breathing 4 s, scale 1→1.03 | |
| `listening` | slightly larger (scaleY 1.1) | scale follows mic RMS | faint outer ring |
| `thinking` | glance up-left then sway | breathing 2.4 s | no spinners |
| `speaking` | normal, soft squint-blinks | scale follows agent audio RMS | |
| `seeing` / `guiding` (overlay) | eyes scan left↔right (2 s) | thin rotating ring + live dot | whenever `useFrameStream` is sending frames |
| `error` | eyes small, slight droop | breathing stops | amber rim; spoken + caption copy |

## Frame streaming (`lib/useFrameStream.ts`)
- Captures via `getUserMedia` (`facingMode: "environment"` default for wearable/rear, `"user"` fallback) → offscreen canvas (`longest side <= 768 px`, JPEG quality `~0.7`).
- Computes cheap client-side downscaled luminance/pixel diff (e.g. `32×32` grayscale MAD); skips near-identical frames (while sending a heartbeat frame at least every ~2.5 s while guiding so the backend's 3 s staleness check doesn't false-trigger if the user stands completely still!).
- Adaptive FPS (default `1 fps`, throttles smoothly if WS backpressure/bufferedAmount rises).
- Automatic WebSocket reconnect with exponential backoff while streaming is active.
- **No video track is ever published to LiveKit.**

## Judge view (`/judge`) — "behind the glass"
Header: `"BAYMAX — behind the glass"` + connection status + room code. Footer: disclaimer + `"extra pair of eyes — not a replacement for your cane or guide, never certifies crossing safety"`.
Sections:
1. **Orb mirror** + state label + live latency (last, median).
2. **Live vision & guide panel**: `<=320 px` thumbnail from `/ws/judge`, guide state (`ON` / `OFF` / `DEGRADED`), latest structured analysis JSON, hazard list with clock positions & approximate steps, and **last 10 alerts** with urgency badge (`stop`/`caution`/`info`) and live age in seconds.
3. **Live transcript** (user / BAYMAX; EN/HI/Hinglish).
4. **Tool calls** feed (`see(food) ✓`, `log_water(500 ml) ✓`, etc.).
5. **Today**: water ring + number, reminders list, consented memories, mood entries.
6. **Gestures**: last gesture + effect.
7. **Pairing QR** (collapses once phone connects).
