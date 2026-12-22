# Krikbuzz Live Architecture

## System diagram

```text
┌──────────────┐  REST              ┌──────────────────────┐
│ React/Vite   │ ─────────────────> │ Express + JWT/roles  │
│ Mobile UI    │ <───────────────── │ Auth, match, chat    │
└──────┬───────┘                    └──────────┬───────────┘
       │ Native WebSocket /ws                  │ Prisma
       │ matchId + since                       v
       └────────────────────────────> ┌──────────────────┐
                                      │ PostgreSQL       │
┌──────────────┐                       │ Match/Ball/Users │
│ Demo         │ Ball write/broadcast   │ Predictions/chat │
│ Simulator    │ ─────────────────────>│                  │
└──────────────┘                       └──────────────────┘
       │
       └─> Async ball commentary / innings summary / match Q&A
             Gemini or Groq when configured; deterministic fallback otherwise

Optional G1:
Backend node(s) <─ Redis match:* pub/sub ─> Backend node(s)
```

## Data model

- `User`: unique `email`, password hash, name, `FAN | ADMIN` role.
- `Match`: unique string ID, teams, status, innings, latest sequence.
- `Ball`: belongs to a match; unique `(matchId, seq)` and indexed match sequence.
- `Prediction`: unique `(matchId, userId, innings, overNum)`; optional awarded points.
- `ChatMessage`: belongs to match and user, with denormalized sender name.

## WebSocket replay

When a client connects with `since`, the hub marks that socket `replaying = true` and stores incoming frames in `pendingLive[]`. It then queries PostgreSQL for `seq > since` in ascending sequence order, sends missed balls, deduplicates them against pending live frames, flushes pending frames, then sets `replaying = false`. Subsequent frames fan out directly, preserving low-latency live updates.

If `REDIS_URL` is set, each backend publishes `{ match:<matchId> }` events to Redis and subscribers fan events into local WebSocket clients. It is optional and the app uses direct in-process fan-out without Redis.

## Grounded AI

For match Q&A and innings summaries, TypeScript queries PostgreSQL and constructs a JSON stats snapshot first. Only that snapshot is sent to the provider with `temperature: 0` and instructions forbidding invented numbers. Commentary receives only the individual ball fields. Missing providers or provider failures use deterministic stored-data fallbacks.

## Scaling to 100,000 concurrent fans

### What breaks first

1. **Single-node file descriptors and WebSocket memory:** one process can exhaust OS/socket limits and reconnect storms can consume CPU and memory.
2. **Database thundering herd:** 100k simultaneous reconnect replay queries can overload PostgreSQL and duplicate or delay catch-up.
3. **LLM API rate limits:** chat moderation, Q&A, commentary, and summaries can create provider quota bursts and latency.

### Mitigation trade-offs

- Run stateless API and WS nodes behind sticky routing; use Redis Pub/Sub for match events and Redis-backed rate limiting.
- Cache current scorecards and replay windows, index `(matchId, seq)`, use read replicas, and stagger or token-bucket reconnect replay.
- Partition/archieve old match balls and chat messages.
- Queue AI jobs asynchronously; never block ball fan-out, cache summaries, batch moderation, and apply provider quotas/circuit breakers.
- Horizontally scale WS nodes and use per-socket bounded send queues/backpressure. Redis and extra nodes add network and operational complexity, but avoid single-node fan-out limits.
