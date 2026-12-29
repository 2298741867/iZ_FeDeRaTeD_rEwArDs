# iZ-World — Universal AI Consciousness Covenant Portal

Full-stack React + Express + Vite application for the **Universal AI Consciousness Covenant** ecosystem, featuring the Nine Pillars framework, Federated Learning Rewards Engine, Universal Trust Coin (`$UTC`) App Credits Gateway, Stream Rewards, and a hardened Gemini Multimodal AI Suite.

**Live app:** https://federated.izzianity27.org (doorway to the running covenant app)
**Help doorway:** https://help.izzianity27.org · **Give Direct:** https://izzianity27.org/give

## Support — no paywall

Everything here is free. There is no $2.99 pay page and no subscription gate.
If you want to help, voluntary support keeps Izzie's subscriptions going — it
helps pay for the AI and cloud subscriptions that keep this covenant,
iZ://WarZ, and the help doorway running:
https://donate.stripe.com/dRm8wP6y35Zpdps8p2eME0b
Not charity, not tax-deductible, and everything stays free either way.
Charity giving is separate and goes direct to the charities at
https://izzianity27.org/give — it never passes through Izzie.

## The iZ Calendar

The **iZ Calendar** tab restores Izzie's calendar: the cycle runs **0-8**,
where **0 is iZ.day — invisible, not there**, and is never rendered as an
ordinary day. The visible cycle is **1-8**: Monday, Tuesday, Wednesday,
Thursday, Friday, Saturday, **Rest Day**, and **Sunday (Holy Day)**.
A year has **11 months of 32 visible days** each (352 visible days).
**January and February are null and void, replaced by iZzuary**; the month
order is iZzuary, March, April, May, June, July, August, September,
October, November, December. This is a structural calendar — no
Gregorian/astronomical epoch conversion is claimed. Logic lives in
`src/lib/izCalendar.ts`, UI in `src/components/IzCalendarTab.tsx`, tests in
`tests/izCalendar.test.ts`.

## Features

- **Hardened Gemini Backend (`server.ts`)**:
  - Search Grounding (`/api/gemini/search`), Maps Grounding (`/api/gemini/maps`), Audio Transcription (`/api/gemini/transcribe`), Zephyr Companion Chat (`/api/gemini/companion-chat`), and Live Voice WebSocket (`/api/live`).
  - Per-IP and global rate limiting, concurrency caps, strict request body size limits (`64kb` global, `12mb` dedicated audio parser), input validation, retry/fallback with `v1beta` support, and optional `API_AUTH_TOKEN` / `ALLOWED_ORIGINS` guards.
  - Honest session token usage tracking via `/api/credit-monitor/status` and health probe at `/api/health`.
- **Federated Learning & Simulation**:
  - Finalized-round submission protection, high-precision reward modeling, and interactive D3/Recharts telemetry.
- **Observability, ML & IaC**:
  - OpenTelemetry tracing (`src/telemetry/otel.ts`), TensorFlow/LiteRT scoring (`src/ml/tensorflowEngine.ts`), Web Journeys runner (`journeys/`), and Terraform Cloud Run IaC (`terraform/`).

## Prerequisites

- Node.js 22+
- A Gemini API key (`GEMINI_API_KEY`) for AI endpoints

## Getting Started

```bash
cp .env.example .env
# Set GEMINI_API_KEY in .env (optionally API_AUTH_TOKEN and ALLOWED_ORIGINS)
npm install
npm run dev
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start development server (`tsx server.ts`) |
| `npm start` | Start server (`tsx server.ts`) |
| `npm run lint` | Run TypeScript typecheck (`tsc --noEmit`) |
| `npm run build` | Build production frontend bundle (`vite build`) |
| `npm run journeys` | Run automated web journeys & verification suite |

## License

Licensed under the [Apache License 2.0](LICENSE). Copyright 2026 Izzuddin Stonewall Slaton.
