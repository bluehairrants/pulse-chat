# pulse-chat

## Status: deployment infrastructure deployed — the chat application is NOT

The workspace for this repository was empty except for a one-line README. The app
described in the prior conversation (`client/src/App.jsx`, `client/src/index.css`,
`server/index.js`, SQLite + `server/uploads/`, eight themes, the 15 smoke tests) is
not present here and was never pushed to GitHub:

- Repository `bluehairrants/pulse-chat` is size 0 with a single commit.
- No stashes, no dangling commits, no other branches, no archives elsewhere on disk.

So there was nothing to deploy, and rebuilding the app was explicitly out of scope.
What *is* done, and really verified against the live Vercel API and the live URL:

- Vercel project `pulse-chat` (`prj_ir7tQmTWdyRxdAKqFsht321hPRu8`, team
  `bluehairrants-9706`, Hobby plan, Region `iad1`, **Fluid compute on**).
- Current production deployment `dpl_2MHQDQGyMv3jS92yApuLhrjuXrkn` — `READY`,
  `PROMOTED`, function timeout 300s, one Node.js function at `/api/health`.
- Public URL: <https://pulse-chat-pink.vercel.app> (verified serving HTML and
  JSON). The automatic alias `pulse-chat-bluehairrants-9706.vercel.app` is behind
  Vercel SSO for this account and must **not** be shared publicly.
- `JWT_SECRET` stored as a Vercel **sensitive** env var on production, preview,
  and development; the deployment env list confirms it is injected (value never
  retrievable in plaintext through the API).
- `/api/health` reports which durable services are configured (presence only).
  Last checked: `ok:true`, `jwt:true`, `postgres/redis/blob:false`.

Note: the function config deliberately has **no `maxDuration` cap**. A 10s cap
would terminate WebSocket connections, which Vercel pins to long-lived Fluid
function instances (300s default).

## What the production target still requires

| Concern           | Local dev (original)      | Production requirement |
| ----------------- | ------------------------- | -------------------------------------------- |
| Data              | SQLite file               | Managed PostgreSQL (`DATABASE_URL`) |
| Uploads           | `server/uploads/`         | Object storage (`BLOB_READ_WRITE_TOKEN`) |
| Socket.IO fan-out | single process, in-memory | Shared Redis (`REDIS_URL`) + `@socket.io/redis-adapter` |
| Auth signing      | local secret              | `JWT_SECRET` (done) |
| WebSockets        | `app.listen()`            | Vercel Functions WebSockets (one instance per connection, Fluid compute) |

Provisioning Neon / Upstash / Blob is a **dashboard-only** step in this account:
the agent toolset has no Marketplace tool, this sandbox has no Vercel CLI or
token, and outbound TLS to `api.vercel.com` is blocked from the sandbox, so the
credentials cannot be created or injected from here.

## Honest limits

- Nothing here is end-to-end encrypted. The private device ID is AES-GCM encrypted
  in browser storage; the public `@username` is the contact handle.
- Serverless filesystems are temporary, and separate function instances do not
  share memory — hence Postgres, Redis, and object storage above.
- Browser memory cannot be hard-capped by the app. Media calls need STUN and, on
  restrictive networks, TURN. A signaling test is not a camera/mic test.
