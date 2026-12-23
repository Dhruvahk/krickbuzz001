# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, full-stack live cricket match centre built for sub-second ball fan-out, gap-free reconnect replay, over-by-over predictions, moderated fan chat, and strictly grounded AI commentary & Q&A.

---

## Features Covered

### Mandatory (M1–M7)
- **M1 · Auth & Roles**: Signup / login with `scrypt` password hashing (`timingSafeEqual`) and JWT Bearer tokens. Server always assigns `fan` on signup (ignores client-supplied roles). Admin role (`admin@krikbuzz.live` / `Admin@12345` by default) is enforced server-side on `POST /api/matches/:id/simulate`.
- **M2 · Live Feed & Authoritative Scorecard**: Every delivery stored with a monotonically increasing `seq` (`UNIQUE(match_id, seq)`). Scorecard calculates runs, wickets, **legal balls only** for overs (wides and no-balls excluded; byes/leg-byes included), CRR, target/RRR, batter & bowler tables, extras, partnerships, and fall of wickets.
- **M3 · Realtime & Gap-Free Replay**: Native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>`. Broadcasts pre-serialized frames to 50+ clients well under 1 second. Reconnecting clients send their last `seq` and receive every missed ball in exact ascending order before live frames (buffered & deduplicated during replay).
- **M4 · Predictions & Leaderboard**: Fans predict runs bucket (`0-5`, `6-10`, `11+`) before each over. Locks as soon as the first ball of that over is bowled (`409`). One prediction per fan per `(match, innings, over)` enforced via DB `UNIQUE` constraint (`409`). Auto-scored on over completion (**10** exact, **3** adjacent, **0** otherwise) with live leaderboard updates pushed over WebSocket.
- **M5 · Fan Chat**: Realtime chat per match, **5 messages / 10s** sliding-window rate limit (`429` + `Retry-After`, Redis-backed when Redis is running), and AI/guardrail moderation blocking abuse/hate/threats/spam **before** storage or broadcast (`422`).
- **M6 · Grounded AI**:
  - **(a)** One line of commentary per ball generated strictly from the ball JSON — **never blocking** the live feed (instant factual line delivered immediately, enriched asynchronously via `type: "commentary"`).
  - **(b)** "Ask the match" answers questions strictly from stored match data (scores, batters, bowlers, overs, wickets, extras, boundaries, run rates), validates LLM output numbers against the DB facts bundle (**numeric anti-hallucination verifier**), and explicitly **refuses** out-of-scope questions (weather, career stats, predictions, trivia).
  - Auto-detects `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`. Gracefully falls back to deterministic grounded engines when offline/keyless.
- **M7 · Product Quality**: Responsive mobile-first dark stadium UI, bottom nav on mobile + 3-column dock on desktop, tabular numerals, loading skeletons, empty/error states, `aria-live` updates, keyboard-accessible tabs & modals, visible focus rings.

### Good to Have (G1–G2)
- **G1 · Multi-Instance Scaling with Redis Pub/Sub**: Run 2+ backend instances synced over Redis Pub/Sub (`krikbuzz:match:*`) with distributed rate limiting via Redis sorted sets. See `scripts/start-cluster.sh`.
- **G2 · AI Innings Summary**: Automatically generates a summary + **3 grounded highlights** when an innings completes and pushes it over WebSocket.

### Bonus
- **PWA Offline Scorecard**: `manifest.webmanifest`, `icon.svg`, and `sw.js` service worker + `localStorage` snapshot caching so the scorecard works offline.
- **Wicket Push Notifications**: Header toggle requests Browser Notification permission and sends native alerts + in-app toast banners on every wicket.
- **Voice "Ask the Match"**: Microphone button in the Ask AI panel using Web Speech API (`SpeechRecognition`).

---

## Quick Start

```bash
# 1. Backend (serves API + WebSocket + built frontend on :4000)
cd backend
cp .env.example .env   # optional: add GEMINI_API_KEY / GROQ_API_KEY / etc.
npm install
npm start

# 2. Frontend dev server (optional, for hot reload on :5173)
cd ../frontend
npm install
npm run dev
```

Open **http://localhost:5173** (dev) or **http://localhost:4000** (production build via `npm run build` inside `frontend/`).

### Deploy on Vercel

The React frontend can be deployed on Vercel. Import this repository and set the Vercel project Root Directory to `krikbuzz-live/frontend`.

Configure these environment variables:

```env
VITE_API_BASE=https://your-backend.example.com
VITE_WS_URL=wss://your-backend.example.com
```

Deploy the backend separately on a persistent Node.js host such as Render, Railway, Fly.io, or a VM. Vercel serverless functions do not support this application's long-lived WebSocket hub or continuous match simulator. The backend also needs persistent SQLite storage and, for chat or multi-instance scaling, an accessible Redis instance.

### Multi-instance Redis cluster (G1)
```bash
chmod +x scripts/start-cluster.sh
./scripts/start-cluster.sh
```
Connect one browser/WS client to `ws://localhost:4001/ws?matchId=demo` and another to `ws://localhost:4002/ws?matchId=demo` — both receive every ball, chat, prediction update, and innings summary via Redis Pub/Sub.

---

## Required API & WebSocket Contract

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | `{ matches: [...] }` (includes always-live `demo` match) |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` every ball with `seq > since` ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` (`409` locked/dup) |
| `GET /api/matches/:id/leaderboard` | Public | Ranked live leaderboard |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (`429` >5/10s, `422` moderation) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer, grounded, refused, sources }` |
| `POST /api/matches/:id/simulate` | **Admin** | `401` unauth, `403` fan, `201` admin (`ball`, `start`, `stop`, `reset`) |

---

## Tests

```bash
cd backend
npm test          # unit + full API/WS contract tests
npm run test:load # 50 concurrent WS clients latency (<1s) + reconnect replay test
```

---

## Walkthrough Talking Points

### 1. How a reconnecting fan gets missed balls without gaps or duplicates
- Every delivery is assigned a strictly increasing integer `seq` inside a SQLite `BEGIN IMMEDIATE` transaction with `UNIQUE(match_id, seq)`.
- The client persists `lastSeqRef.current` in memory (and caches snapshots offline).
- On reconnect, it opens `/ws?matchId=<id>&since=<lastSeq>`.
- On the server, the socket joins the match room with `replaying = true` and a live buffer, reads all stored balls with `seq > since` synchronously in the same tick, sends them in ascending order, then flushes any buffered live balls whose `seq > client.lastSentSeq` before flipping `replaying = false`. Every subsequent ball checks `seq > client.lastSentSeq`. Result: **exact order, zero gaps, zero duplicates**.

### 2. How we stop the AI from inventing stats
1. **Single source of truth**: Every number is computed deterministically by `cricketEngine.js` directly from stored ball rows — never remembered by the LLM.
2. **Pre-LLM scope guardrail**: Unanswerable topics (weather, future winner odds, career trivia, jersey numbers, etc.) are refused immediately before calling the LLM.
3. **Strict grounding prompt**: The LLM receives ONLY the computed `MATCH_DATA` JSON at `temperature: 0`.
4. **Post-LLM numeric fact-checker (`hasInventedNumbers`)**: Every numeric token in the LLM's reply is verified against all numbers present in `MATCH_DATA`. If an unverified number appears, the reply is automatically replaced by the deterministic grounded answer.
5. **Non-blocking commentary**: Ball broadcast never waits for the LLM; an instant factual line is pushed immediately and enriched asynchronously via `type: "commentary"`.

### 3. What breaks first at 100,000 concurrent fans (and how to scale it)
1. **Single Node process file descriptors & CPU/GC for JSON fan-out**: One node struggles past ~10–25k active sockets under bursts. Fix: horizontal fleet of stateless WS gateways behind a L4/L7 load balancer (ALB / Envoy / HAProxy) with `SO_REUSEPORT` and increased `ulimit -n`.
2. **Redis Pub/Sub single-thread fan-out to many gateways**: Use Redis Cluster sharded pub/sub (`SPUBLISH`/`SSUBSCRIBE`) by `matchId` or Kafka/NATS JetStream.
3. **Reconnect storm ("thundering herd") after a network blip**: 50k clients reconnecting simultaneously hitting `getBallsSince()` on SQLite will saturate disk I/O and block the event loop. Fix:
   - Replace SQLite with **PostgreSQL (read replicas)** or **MongoDB replica set** + **Redis ring buffer** storing the last N balls per match (`ZRANGEBYSCORE` in O(log N + M)).
   - Client **jittered exponential backoff** on reconnect.
   - Edge CDN caching for `GET /api/matches/:id/balls?since=<bucket>`.
4. **Write contention on predictions/chat bursts**: Batch prediction scoring per over asynchronously using a worker queue, shard chat rate limits in Redis cluster, and move AI moderation/commentary to bounded async worker pools with circuit breakers.
5. **Memory & serialization overhead**: Serialize each `type: "ball"` frame **once per gateway** (already implemented!), group clients into backpressure-aware send queues, and drop slow/stalled sockets aggressively so they catch up via `since=<seq>` on reconnect.
