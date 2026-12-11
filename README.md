# Pulse Chat

A WhatsApp-like chat app: accounts, shareable `@usernames`, direct and group chats,
message history, file and voice-note sharing, WebRTC voice/video calls, and eight
themes plus a custom theme editor. No ads, no subscriptions.

> **Honest scope note:** nothing here is end-to-end encrypted. Message bodies are
> stored server-side in plaintext Postgres. The private *device id* is AES-GCM
> encrypted in browser storage, but that is a device label, not a message cipher.

## Architecture

| Concern | Implementation |
| --- | --- |
| Client | React 19 + Vite, static build served from Vercel's CDN |
| API | Express 5 on a Vercel Function (`api/index.js` → `/api/*`) |
| Realtime | Socket.IO 4 on a Vercel Function (`api/io.js` → `/api/io/socket.io`), **websocket transport only** |
| Database | Managed PostgreSQL via `postgres.js` (`DATABASE_URL`) |
| Cross-instance fan-out | Redis pub/sub when `REDIS_URL` is set; otherwise single-instance memory bus |
| File storage | Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set; otherwise inlined in Postgres |
| Auth | JWT (`JWT_SECRET`), passwords hashed with PBKDF2-SHA256 (120k iterations) |

`GET /api/health` reports exactly which of these are configured and whether the
database is reachable.

## Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `JWT_SECRET` | yes | Signs session tokens |
| `DATABASE_URL` | yes for real use | Postgres connection string |
| `REDIS_URL` | recommended | Cross-instance Socket.IO fan-out |
| `BLOB_READ_WRITE_TOKEN` | optional | Durable file storage (else inline) |

Provision Postgres/Redis from the Vercel dashboard: **Storage → Marketplace → Neon**
and **Upstash Redis** (both have free tiers). Vercel injects the variables for you.

## Local development

```bash
npm install
cp .env.example .env            # then fill in DATABASE_URL and JWT_SECRET
npm run dev                     # Express + Socket.IO + Vite on :8787
```

Run the test suite against a live server (needs Postgres):

```bash
PULSE_BASE_URL=http://127.0.0.1:8787 PULSE_TEST_DB=1 npm test
```

## Platform limits (real, not hypothetical)

- **WebSockets** are pinned to one function instance and are closed when the
  function hits its duration limit. The client reconnects; the server default is
  300s. There is deliberately no `maxDuration` cap in `vercel.json`, because a
  short cap would sever every connection.
- **Cross-instance delivery requires Redis.** Without it, two users on different
  function instances will not see each other's messages in realtime (they will
  still persist and appear on reload). `/api/health` says which mode is active.
- **Calls need two real browsers** with camera/mic permission. Signaling is
  covered by automated tests; actual media is not. Only public STUN is configured,
  so calls fail on restrictive NATs without a TURN server — the UI says so.
- **Browser memory cannot be hard-capped** by the app. A 300 MB target is not
  enforceable from application code.

## Tests

`test/api.test.js` covers: health, 404 handling, auth rejection, username
validation, signup, two-user direct chat, realtime `message:new` delivery,
persistence after reload, non-member authorization, reactions, message search,
group creation/membership, file upload + rejection of oversized files, Socket.IO
call signaling (invite/answer/ICE), typing indicators, and rejection of
unauthenticated sockets.
