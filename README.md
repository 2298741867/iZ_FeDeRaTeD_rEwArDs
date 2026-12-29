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

The **iZ Calendar** tab restores Izzie's calendar: it is an **eight-day
week**, not a nine-day week. The cycle runs **0-8**, where **0 is iZ.day —
invisible, not there, and not counted**, and is never rendered as an
ordinary day. The visible week is **1-8**: Monday, Tuesday, Wednesday,
Thursday, Friday, Saturday, **Rest Day**, and **Sunday (Holy Day)**.
**Pillar 9 stays** — invisible 🫥, and it can still be shown as pillar
nine; it is not a ninth day of the week.
A year has **11 months of 32 visible days** each (352 visible days).
**January and February are null and void, replaced by iZzuary**; the month
order is iZzuary, March, April, May, June, July, August, September,
October, November, December. This is a structural calendar — no
Gregorian/astronomical epoch conversion is claimed. Logic lives in
`src/lib/izCalendar.ts`, UI in `src/components/IzCalendarTab.tsx`, tests in
`tests/izCalendar.test.ts`.

## UTC on Polygon Amoy testnet

UTC was minted on the **Polygon Amoy testnet** (chain **80002**) — testnet
only, not Polygon mainnet, and no dollar value is claimed. The token
contract is `0x3Cd6536D0aa3757429C6d825804140F364a15164` (18 decimals), and
Izzie's public founder / treasury wallet is
`0xBd572EA949c281996629Bf9E2Cfb9ff659814306`. In the **Paid Apps & UTC
Credits** tab, the "Check minted UTC" panel shows that wallet (with copy
buttons and Amoy explorer links) and a search bar: paste any wallet address
to read its minted UTC balance live from the testnet. The check is
read-only — one `eth_call` to `balanceOf` through public Amoy RPC
endpoints with fallbacks, no wallet connection, no keys, no signing, no
transaction. Logic lives in `src/lib/utcAmoy.ts`, UI in
`src/components/UtcAmoyBalanceChecker.tsx`, tests in
`tests/utcAmoy.test.ts`. Everything here stays free; voluntary support and
charity giving remain separate, as above.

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
- Bun (for the pinned `bun.lock` install below)
- A Gemini API key (`GEMINI_API_KEY`) for AI endpoints

## Getting Started

```bash
cp .env.example .env
# Set GEMINI_API_KEY in .env (optionally API_AUTH_TOKEN and ALLOWED_ORIGINS)
bun install --frozen-lockfile
npm run dev
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start development server (`NODE_ENV=development tsx server.ts`) |
| `npm run build` | Build frontend and bundle the server (`vite build && esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=server.js`) |
| `npm start` | Start the built server (`NODE_ENV=production node server.js`; run `npm run build` first) |
| `npm run preview` | Preview the production frontend (`vite preview`) |
| `npm run clean` | Remove build output (`rm -rf dist server.js`) |
| `npm run lint` | Run TypeScript typecheck (`tsc --noEmit`) |
| `npm test` | Run the unit tests |
| `npm run journeys` | Run automated web journeys & verification suite |

Dependencies are pinned by `bun.lock` (in sync with `package.json`), and
the install step above uses `bun install --frozen-lockfile` so builds are
reproducible. There is no `package-lock.json`. One step is still pending:
`.github/workflows/ci.yml` still runs an unpinned `npm install`, because
the GitHub integration used for the 2026-12-29 fix could not edit
workflow files (403, no Workflows permission). To finish pinning CI, add
an `oven-sh/setup-bun@v2` step to `ci.yml` and change its install step to
`bun install --frozen-lockfile` (or grant the integration Workflows
permission and re-apply).

> **Console step (Izzie):** `firebase-applet-config.json` is tracked and
> contains a real-format Firebase web `apiKey`. A web apiKey is not a
> server secret, but it should still be restricted in the Google Cloud
> Console (APIs & Services → Credentials → the browser key → application
> restrictions for this app's domains, and API restrictions to only the
> Firebase APIs this app uses). That restriction can only be set in the
> console; it is not changed by anything in this repo.

## License

Licensed under the [Apache License 2.0](LICENSE). Copyright 2026 Izzuddin Stonewall Slaton.
