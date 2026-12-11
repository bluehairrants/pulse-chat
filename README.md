# pulse-chat

## Status: deployment infrastructure only — the application is NOT deployed

The workspace for this repository is empty apart from this file. The previously
described app (`client/src/App.jsx`, `client/src/index.css`, `server/index.js`,
SQLite + `server/uploads/`, the eight themes, the tests) is not present here and
was never pushed to GitHub:

- Repository `bluehairrants/pulse-chat` is size 0 with a single commit.
- There are no stashes, no dangling commits, no other branches, and no archives
  elsewhere on the filesystem.

Because there was nothing to deploy, rebuilding the app from scratch was out of
scope for this change. What is checked in is a minimal, real Vercel project so
the deployment path and the durable-service wiring can be validated honestly:

- `api/health.js` — health endpoint reporting which durable services are
  configured (presence only, never secret values).
- `index.html` — status page linking to the health endpoint.
- `vercel.json` — function settings.

## What the production target requires

| Concern            | Local dev (original)     | Production requirement                          |
| ------------------ | ------------------------ | ----------------------------------------------- |
| Data               | SQLite file              | Managed PostgreSQL (`DATABASE_URL`)             |
| Uploads            | `server/uploads/`        | Durable object storage (Vercel Blob token)      |
| Socket.IO fan-out  | single process, in-memory| Shared Redis pub/sub (`REDIS_URL`) + `socket.io` Redis adapter |
| Auth signing       | local secret             | `JWT_SECRET` stored as an encrypted Vercel env var |
| WebSockets         | `app.listen()`           | Vercel Functions WebSockets, one instance pinned per connection, Fluid compute |

Serverless files are temporary; a single function instance is not shared by
every connection; and browser memory cannot be hard-capped by the app. Media
calls need STUN and, on restrictive networks, TURN.

## Honest limits of this deployment

- Nothing here is end-to-end encrypted. The private device ID is stored
  AES-GCM-encrypted in browser storage; the public `@username` is the contact
  handle.
- A signaling test does not prove a camera/microphone call works. That needs two
  real browser sessions with permissions.
