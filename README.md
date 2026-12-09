# BAYMAX

> **A friendly AI that listens, looks, and looks after you.**
> The best interface is none: you talk to it, show it things, and gesture at it. The only thing on screen is an orb.

Built for the **Human-AI Interaction** challenge: *rethink the interface between humans and software — go beyond buttons, forms and text boxes.*

## Two surfaces, one BAYMAX
| Surface | Route | Purpose |
|---|---|---|
| **Phone (the product)** | `/` | Full-screen orb. Voice, camera, gestures. Nothing else. |
| **Laptop (behind the glass)** | `/judge` | Observer-only. Mirrors the orb and shows live transcript, tool calls, today's state, what BAYMAX sees, latency. Has the pairing QR. |

## What it does
- **Voice** — real-time, interruptible conversation in English, Hindi and Hinglish.
- **Vision** — "what is this?", "read this label", "what's in front of me?" (general explanation only; never diagnosis).
- **Gesture** — raised palm = stop talking, thumbs-up = yes, wave = wake.
- **Care tools by voice** — water tracking, reminders, emotional check-ins, daily summary, consent-based memory.

## Quickstart
Prerequisites: Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 20+, a LiveKit Cloud project, a Gemini API key, `cloudflared` (phone HTTPS).

```bash
cp .env.example .env            # fill in keys (see docs/02-ARCHITECTURE.md → Environment)
cd backend && uv sync
uv run uvicorn baymax.api.main:app --port 8000 --reload      # terminal 1
uv run python -m baymax.agent.worker dev                      # terminal 2
cd ../web && npm install && npm run dev                       # terminal 3
cloudflared tunnel --url http://localhost:3000                # terminal 4 (phone needs HTTPS)
```
Open `http://localhost:3000/judge` on the laptop, scan the QR with the phone, tap the orb.

## Docs
| File | Contents |
|---|---|
| `AGENTS.md` | Rules for the coding agent (Antigravity loads this automatically) |
| `docs/01-PRODUCT.md` | Vision, users, scope, priorities |
| `docs/02-ARCHITECTURE.md` | System design, tech choices, flows, env, deployment |
| `docs/03-PROTOCOL.md` | Events, RPC, REST, DB schema, agent tools |
| `docs/04-PERSONA-AND-SAFETY.md` | Persona, system prompt, safety policy, red-team tests |
| `docs/05-UX-AND-ORB.md` | Orb spec, states, gestures, judge view |
| `docs/06-BUILD-PLAN.md` | Phased plan with gates and checklists |
| `docs/07-DEMO-AND-RISKS.md` | Demo script, backup plan, risks, judge Q&A |

## Disclaimer
BAYMAX is a wellness companion, not a medical device. It does not diagnose, prescribe, or replace a doctor.

## Name & IP note
"Baymax" is a Disney character name. It is used here as a working codename. The visual identity is original (white orb, two black ovals). Consider a distinct public name before any release.
