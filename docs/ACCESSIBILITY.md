# Accessibility Rationale, Automated Audit & Device Checklist

**Verified date:** `2026-12-09`

---

## 1. Design Rationale for Blind & Low-Vision Users

1. **Zero-Precision Primary Interaction (`web/app/page.tsx`):** The primary screen uses a `<main>` landmark wrapping a full-viewport `<button>` (`fixed inset-0`) instead of requiring small buttons for core actions. A single screen tap anywhere connects, snoozes ringing alarms, opens pending websites, or interrupts speech.
2. **Sibling Overlay Architecture (No Nested Interactives):** Floating controls (`CalendarDock`, `GlassPanel`, `WebOpenerCard`, `YouTubePlayerCard`, `CameraTile`, `KeyboardFallback`, OLED power-save toggle) sit as sibling landmarks/buttons inside `<main>`, eliminating nested `<button>` traps and preserving clean focus traversal.
3. **Multimodal Non-Visual Feedback (`useEarcons.ts`, `useAlarmAudio.ts`):** WebAudio tones + distinct `navigator.vibrate` patterns communicate connection (`[35]`), listening (`[18]`), guiding on (`[45,45,45]`), caution alerts (`[100,40,100]`), and stop hazards (`[220,70,220,70,220]`). Live voice output is mirrored visually via `<span role="status" aria-live="polite">` captions.
4. **Voice Parity:** Every feature — scenes, reading, plate identification, guiding, crossing description, consent location, alarms, schedule, tasks, Dock, themes, websites, and YouTube — can be operated entirely by voice after the initial tap.
5. **Contrast, Reduced Motion & Flash Safety (`tokens.css`, `globals.css`, `AuroraGL.tsx`):**
   - `Night` theme (`#0A1020`–`#0E1C2E` with `#EAF2FF` text) and `Light` theme (`#FAFAF8` with `#171717` text), plus opaque `@supports` fallback when `backdrop-filter` is unsupported.
   - `prefers-reduced-motion: reduce` disables keyframe animations in CSS and switches `AuroraGL` to a static soft glow.
   - Fastest periodic animation (`1.6 s` = `0.625 Hz`), safely below the `>3 Hz` flash threshold.
   - Removed `maximumScale: 1` / `userScalable: false` from `web/app/layout.tsx` (**behavior-affecting fix**) so low-vision users retain OS pinch-to-zoom.
   - Primary standalone phone helpers (`KeyboardFallback`, OLED power-save toggle, `WebOpenerCard` `Open`/`Cancel`, `GlassPanel` Close, `YouTubePlayerCard` Close) maintain `>=48 px` (`h-12 min-w-12`) touch targets. *(Note: secondary compact desktop calendar day cells in `MonthGrid.tsx` are `24x24 px` to keep the card compact while voice controls remain primary.)*

---

## 2. Automated Verification Results (Observed)

| Tool / Check | Scope | Result |
|---|---|---|
| **ESLint strict `jsx-a11y` rules (`npm run lint`)** | `click-events-have-key-events`, `no-static-element-interactions`, `no-noninteractive-element-interactions`, `interactive-supports-focus`, `label-has-associated-control`, `heading-has-content`, `anchor-is-valid` across `web/` | **Passed (`0` errors, `0` warnings)** after refactoring `<main>` tap layer + card landmarks |
| **`vitest-axe` (`tests/a11y.test.tsx`)** | `axe(container)` across `Orb`, `KeyboardFallback`, `WebOpenerCard`, `GlassPanel`, `AlarmsPanel`, `SchedulePanel`, `TasksPanel`, and `CalendarDock` | **Passed (`0` violations)** *(Note: `jsdom` does not implement Canvas `getContext`, so automated CSS color-contrast checks against real rendered pixels must still be confirmed visually / via Lighthouse in Chrome)* |
| **Root `<html lang>` & `<title>` (`layout.tsx`)** | `<html lang="en">`, `<title>BAYMAX</title>`, pinch-zoom enabled | **Verified** |

---

## 3. Manual TalkBack & Android Chrome Checklist (`TODO` for Physical Device)

- [ ] **TODO — TalkBack first-tap connection:** With Android TalkBack enabled on Chrome (`>= 120` over HTTPS), navigate `/` via single-finger explore-by-touch and double-tap anywhere; verify TalkBack announces live `orbState` and first tap unlocks mic + `AudioContext`.
- [ ] **TODO — Spoken interrupt & captions:** Interrupt BAYMAX while speaking via single-tap and verify `aria-live` caption updates without TalkBack focus jumping erratically.
- [ ] **TODO — Guide mode blind walk indoors:** Start `"guide me"` indoors while wearing/holding phone at chest height; verify `stop` haptic (`[220,70,220,70,220]`) and voice warning arrive within ~3 s when approaching a chair.
- [ ] **TODO — Black OLED power-save screen:** Double-tap to activate `#000000` power-save overlay while keeping Wake Lock active; verify single-tap still works and screen remains unlocked for 5+ minutes.
- [ ] **TODO — Hidden-tab / lock-screen recovery:** Lock phone screen or switch Chrome to background while guiding; confirm guide mode stops cleanly and speaks/vibrates `"I can't see while the screen is off. Please bring me back to the front."`
- [ ] **TODO — Chrome Lighthouse / DevTools contrast audit:** Inspect glass panels (`Night` and `Light` themes) in desktop & Android Chrome DevTools to confirm rendered contrast meets WCAG AA (`>= 4.5:1`).
