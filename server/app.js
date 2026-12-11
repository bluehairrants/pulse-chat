// Pulse Chat — REST API (Express) mounted as a single Vercel Function.
import express from 'express';
import crypto from 'node:crypto';
import { put } from '@vercel/blob';
import { db, hasDb } from './db.js';
import { ensureSchema, seedDemoUser } from './schema.js';
import {
  hashPassword,
  verifyPassword,
  signToken,
  requireUser,
} from './auth.js';
import { emitToRoom } from './io.js';
import { hasRedis, transportMode } from './bus.js';

const app = express();
app.disable('x-powered-by');

// Vercel may hand a catch-all function either the full path (/api/health) or the
// path with the mount prefix stripped (/health), and the behaviour is not
// contractual. Normalise here so every route below is defined once, as /api/*.
app.use((req, res, next) => {
  if (req.url && !req.url.startsWith('/api')) req.url = `/api${req.url}`;
  next();
});

app.use(express.json({ limit: '1mb' }));

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB keeps free-tier Blob usage sane.

// ---------------------------------------------------------------- helpers ---

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    theme: row.theme,
    customTheme: row.custom_theme || null,
    lastSeen: row.last_seen,
  };
}

async function isMember(conversationId, userId) {
  const rows = await db().query(
    'SELECT 1 FROM members WHERE conversation_id = $1 AND user_id = $2',
    [conversationId, userId]
  );
  return rows.length > 0;
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
  if (!match) return null;
  const [, mime = 'application/octet-stream', isBase64, raw] = match;
  const buffer = isBase64
    ? Buffer.from(raw, 'base64')
    : Buffer.from(decodeURIComponent(raw), 'utf8');
  return { mime, buffer };
}

async function messageById(id) {
  const rows = await db().query(
    `SELECT m.*, u.username, u.display_name
       FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE m.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const msg = rows[0];
  const reactions = await db().query(
    'SELECT emoji, user_id FROM reactions WHERE message_id = $1',
    [id]
  );
  return shapeMessage({ ...msg, reactions });
}

function shapeMessage(row) {
  const grouped = new Map();
  for (const r of row.reactions || []) {
    if (!grouped.has(r.emoji)) grouped.set(r.emoji, []);
    grouped.get(r.emoji).push(Number(r.user_id));
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderUsername: row.username || row.sender_username,
    senderDisplayName: row.display_name || row.sender_display_name || row.username,
    body: row.body,
    kind: row.kind,
    attachmentUrl: row.attachment_url,
    attachmentName: row.attachment_name,
    attachmentType: row.attachment_type,
    attachmentSize: row.attachment_size,
    durationMs: row.duration_ms,
    replyTo: row.reply_to,
    createdAt: row.created_at,
    reactions: Object.fromEntries(grouped),
  };
}

app.use(async (req, res, next) => {
  try {
    await ensureSchema();
    next();
  } catch (err) {
    next(err);
  }
});

// ----------------------------------------------------------------- health ---

app.get('/api/health', async (req, res) => {
  const services = {
    postgres: hasDb(),
    redis: hasRedis(),
    blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    jwt: Boolean(process.env.JWT_SECRET),
  };
  let dbOk = false;
  let dbError = null;
  if (services.postgres) {
    try {
      await db().query('SELECT 1');
      dbOk = true;
      await seedDemoUser(hashPassword);
    } catch (err) {
      dbError = err?.message || 'db_error';
    }
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    service: 'pulse-chat',
    appDeployed: true,
    durableDataReady: dbOk && services.jwt,
    database: { configured: services.postgres, reachable: dbOk, error: dbError },
    realtime: { sharedPubSub: services.redis, transport: transportMode() },
    storage: { blob: services.blob },
    runtime: {
      region: process.env.VERCEL_REGION || null,
      environment: process.env.VERCEL_ENV || null,
    },
    checkedAt: new Date().toISOString(),
  });
});

// ------------------------------------------------------------------- auth ---

app.post('/api/auth/signup', async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').toLowerCase().trim();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim() || null;
    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({
        error: 'invalid_username',
        message: 'Username must be 3–20 characters: a–z, 0–9 or underscore.',
      });
    }
    if (password.length < 8) {
      return res.status(400).json({
        error: 'weak_password',
        message: 'Password must be at least 8 characters.',
      });
    }
    const existing = await db().query(
      'SELECT id FROM users WHERE username_lc = $1',
      [username]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'username_taken' });
    }
    const rows = await db().query(
      `INSERT INTO users (username, username_lc, password_hash, display_name)
       VALUES ($1, $1, $2, $3)
       RETURNING id, username, display_name, theme, custom_theme, last_seen`,
      [username, hashPassword(password), displayName]
    );
    const user = rows[0];
    const token = signToken(user);
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const username = String(req.body?.username || '').toLowerCase().trim();
    const password = String(req.body?.password || '');
    const rows = await db().query(
      `SELECT id, username, password_hash, display_name, theme, custom_theme, last_seen
         FROM users WHERE username_lc = $1`,
      [username]
    );
    if (!rows.length || !verifyPassword(password, rows[0].password_hash)) {
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    const user = rows[0];
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/me', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const rows = await db().query(
    `SELECT id, username, display_name, theme, custom_theme, last_seen
       FROM users WHERE id = $1`,
    [auth.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'not_found' });
  res.json({ user: publicUser(rows[0]) });
});

app.patch('/api/me', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const displayName =
    req.body?.displayName === undefined ? null : String(req.body.displayName).slice(0, 40);
  const theme = req.body?.theme === undefined ? null : String(req.body.theme).slice(0, 32);
  const customTheme = req.body?.customTheme ?? null;
  const rows = await db().query(
    `UPDATE users SET
       display_name = COALESCE($2, display_name),
       theme        = COALESCE($3, theme),
       custom_theme = COALESCE($4, custom_theme)
     WHERE id = $1
     RETURNING id, username, display_name, theme, custom_theme, last_seen`,
    [auth.id, displayName, theme, customTheme]
  );
  res.json({ user: publicUser(rows[0]) });
});

// -------------------------------------------------------------- discovery ---

app.get('/api/users/search', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const q = String(req.query.q || '').toLowerCase().trim();
  if (!q) return res.json({ users: [] });
  const rows = await db().query(
    `SELECT id, username, display_name, theme, last_seen
       FROM users
      WHERE username_lc LIKE $1 AND id <> $2
      ORDER BY username_lc LIMIT 20`,
    [`${q}%`, auth.id]
  );
  res.json({ users: rows.map(publicUser) });
});

// ------------------------------------------------------------ conversations ---

async function listConversations(userId) {
  const rows = await db().query(
    `SELECT c.id, c.type, c.name, c.created_at,
            (SELECT COUNT(*)::int FROM members m2 WHERE m2.conversation_id = c.id) AS member_count,
            (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = c.id) AS last_at,
            (SELECT m.body FROM messages m WHERE m.conversation_id = c.id
              ORDER BY m.created_at DESC LIMIT 1) AS last_body,
            (SELECT rs.last_read_id FROM read_state rs
              WHERE rs.conversation_id = c.id AND rs.user_id = $1) AS last_read_id,
            (SELECT COUNT(*)::int FROM messages m
              WHERE m.conversation_id = c.id
                AND m.id > COALESCE((SELECT rs.last_read_id FROM read_state rs
                 WHERE rs.conversation_id = c.id AND rs.user_id = $1), 0)
                AND m.sender_id <> $1) AS unread
       FROM conversations c
       JOIN members me ON me.conversation_id = c.id AND me.user_id = $1
      ORDER BY COALESCE((SELECT MAX(m.created_at) FROM messages m
                          WHERE m.conversation_id = c.id), c.created_at) DESC`,
    [userId]
  );
  const result = [];
  for (const row of rows) {
    const members = await db().query(
      `SELECT u.id, u.username, u.display_name
         FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.conversation_id = $1`,
      [row.id]
    );
    const others = members.filter((m) => Number(m.id) !== Number(userId));
    const title =
      row.type === 'group'
        ? row.name || 'Group'
        : others[0]?.display_name || others[0]?.username || 'Chat';
    result.push({
      id: row.id,
      type: row.type,
      name: row.name,
      title,
      members: members.map((m) => ({
        id: m.id,
        username: m.username,
        displayName: m.display_name || m.username,
      })),
      lastMessage: row.last_body || null,
      lastAt: row.last_at || row.created_at,
      unread: row.unread || 0,
    });
  }
  return result;
}

app.get('/api/conversations', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  res.json({ conversations: await listConversations(auth.id) });
});

async function findDirect(a, b) {
  const rows = await db().query(
    `SELECT c.id FROM conversations c
       JOIN members m1 ON m1.conversation_id = c.id AND m1.user_id = $1
       JOIN members m2 ON m2.conversation_id = c.id AND m2.user_id = $2
      WHERE c.type = 'direct' LIMIT 1`,
    [a, b]
  );
  return rows[0]?.id || null;
}

app.post('/api/conversations/direct', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const username = String(req.body?.username || '').toLowerCase().trim();
  const rows = await db().query('SELECT id, username FROM users WHERE username_lc = $1', [
    username,
  ]);
  if (!rows.length) return res.status(404).json({ error: 'user_not_found' });
  const other = rows[0];
  if (Number(other.id) === Number(auth.id)) {
    return res.status(400).json({ error: 'cannot_chat_self' });
  }
  const existing = await findDirect(auth.id, other.id);
  if (existing) {
    const convos = await listConversations(auth.id);
    return res.json({ conversation: convos.find((c) => c.id === existing) });
  }
  const created = await db().query(
    `INSERT INTO conversations (type, created_by) VALUES ('direct', $1) RETURNING id`,
    [auth.id]
  );
  const id = created[0].id;
  await db().query(
    'INSERT INTO members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)',
    [id, auth.id, other.id]
  );
  const convos = await listConversations(auth.id);
  res.status(201).json({ conversation: convos.find((c) => c.id === id) });
});

app.post('/api/conversations/group', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const usernames = Array.isArray(req.body?.usernames) ? req.body.usernames : [];
  if (!name) return res.status(400).json({ error: 'name_required' });
  const ids = new Set([Number(auth.id)]);
  for (const raw of usernames.slice(0, 50)) {
    const rows = await db().query('SELECT id FROM users WHERE username_lc = $1', [
      String(raw).toLowerCase().trim(),
    ]);
    if (rows.length) ids.add(Number(rows[0].id));
  }
  if (ids.size < 2) return res.status(400).json({ error: 'need_another_member' });
  const created = await db().query(
    `INSERT INTO conversations (type, name, created_by) VALUES ('group', $1, $2) RETURNING id`,
    [name, auth.id]
  );
  const id = created[0].id;
  for (const memberId of ids) {
    await db().query(
      'INSERT INTO members (conversation_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [id, memberId]
    );
  }
  await emitToRoom(`conv:${id}`, 'conversation:new', { conversationId: id });
  const convos = await listConversations(auth.id);
  res.status(201).json({ conversation: convos.find((c) => c.id === id) });
});

// --------------------------------------------------------------- messages ---

app.get('/api/conversations/:id/messages', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await isMember(id, auth.id))) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const before = req.query.before ? Number(req.query.before) : null;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const rows = await db().query(
    `SELECT m.*, u.username, u.display_name
       FROM messages m JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = $1 ${before ? 'AND m.id < $2' : ''}
      ORDER BY m.id DESC LIMIT ${limit}`,
    before ? [id, before] : [id]
  );
  const ids = rows.map((r) => r.id);
  let reactions = [];
  if (ids.length) {
    reactions = await db().query(
      `SELECT message_id, emoji, user_id FROM reactions WHERE message_id = ANY($1::int[])`,
      [ids]
    );
  }
  const byMessage = new Map();
  for (const r of reactions) {
    if (!byMessage.has(r.message_id)) byMessage.set(r.message_id, []);
    byMessage.get(r.message_id).push(r);
  }
  res.json({
    messages: rows
      .map((row) => shapeMessage({ ...row, reactions: byMessage.get(row.id) || [] }))
      .reverse(),
  });
});

app.post('/api/conversations/:id/messages', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !(await isMember(id, auth.id))) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const kind = ['text', 'file', 'voice'].includes(req.body?.kind) ? req.body.kind : 'text';
  let body = String(req.body?.body || '').slice(0, 4000);
  let attachmentUrl = null;
  let attachmentName = null;
  let attachmentType = null;
  let attachmentSize = null;

  if (kind !== 'text') {
    const decoded = decodeDataUrl(req.body?.dataUrl);
    if (!decoded) return res.status(400).json({ error: 'attachment_required' });
    if (decoded.buffer.length > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: 'file_too_large', maxBytes: MAX_UPLOAD_BYTES });
    }
    const safeName = String(req.body?.filename || 'upload').replace(/[^\w.\-]/g, '_').slice(0, 80);
    const key = `conversations/${id}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeName}`;
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const blob = await put(key, decoded.buffer, {
        access: 'public',
        contentType: decoded.mime,
        addRandomSuffix: false,
      });
      attachmentUrl = blob.url;
    } else {
      // No Blob token: inline the file in Postgres so it is at least durable.
      // Keeps local/dev and unprovisioned deployments functional.
      attachmentUrl = `data:${decoded.mime};base64,${decoded.buffer.toString('base64')}`;
    }
    attachmentName = safeName;
    attachmentType = decoded.mime;
    attachmentSize = decoded.buffer.length;
    if (!body) body = kind === 'voice' ? 'Voice message' : safeName;
  }

  if (!body.trim() && kind === 'text') {
    return res.status(400).json({ error: 'empty_message' });
  }

  const replyTo = req.body?.replyTo ? Number(req.body.replyTo) : null;
  const durationMs = req.body?.durationMs ? Math.min(Number(req.body.durationMs), 600000) : null;

  const rows = await db().query(
    `INSERT INTO messages (conversation_id, sender_id, body, kind, attachment_url,
                           attachment_name, attachment_type, attachment_size, duration_ms, reply_to)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id`,
    [
      id,
      auth.id,
      body,
      kind,
      attachmentUrl,
      attachmentName,
      attachmentType,
      attachmentSize,
      durationMs,
      replyTo,
    ]
  );
  const message = await messageById(rows[0].id);
  await emitToRoom(`conv:${id}`, 'message:new', message);
  res.status(201).json({ message });
});

app.post('/api/conversations/:id/read', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const id = Number(req.params.id);
  const lastId = Number(req.body?.lastReadId || 0);
  if (!Number.isInteger(id) || !(await isMember(id, auth.id))) {
    return res.status(403).json({ error: 'forbidden' });
  }
  await db().query(
    `INSERT INTO read_state (conversation_id, user_id, last_read_id, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (conversation_id, user_id)
     DO UPDATE SET last_read_id = GREATEST(read_state.last_read_id, EXCLUDED.last_read_id),
                   updated_at = now()`,
    [id, auth.id, lastId]
  );
  await emitToRoom(`conv:${id}`, 'read', {
    conversationId: id,
    userId: auth.id,
    lastReadId: lastId,
  });
  res.json({ ok: true });
});

app.post('/api/messages/:id/reactions', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const messageId = Number(req.params.id);
  const emoji = String(req.body?.emoji || '').slice(0, 8);
  if (!emoji) return res.status(400).json({ error: 'emoji_required' });
  const rows = await db().query('SELECT conversation_id FROM messages WHERE id = $1', [
    messageId,
  ]);
  if (!rows.length) return res.status(404).json({ error: 'not_found' });
  const conversationId = rows[0].conversation_id;
  if (!(await isMember(conversationId, auth.id))) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const existing = await db().query(
    'SELECT 1 FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
    [messageId, auth.id, emoji]
  );
  if (existing.length) {
    await db().query(
      'DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
      [messageId, auth.id, emoji]
    );
  } else {
    await db().query(
      'INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [messageId, auth.id, emoji]
    );
  }
  const message = await messageById(messageId);
  await emitToRoom(`conv:${conversationId}`, 'message:update', message);
  res.json({ message });
});

app.get('/api/messages/search', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ results: [] });
  const rows = await db().query(
    `SELECT m.id, m.conversation_id, m.body, m.created_at, u.username, c.name, c.type
       FROM messages m
       JOIN members me ON me.conversation_id = m.conversation_id AND me.user_id = $1
       JOIN users u ON u.id = m.sender_id
       JOIN conversations c ON c.id = m.conversation_id
      WHERE m.body ILIKE $2
      ORDER BY m.created_at DESC LIMIT 30`,
    [auth.id, `%${q}%`]
  );
  res.json({
    results: rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      body: r.body,
      createdAt: r.created_at,
      senderUsername: r.username,
      conversationName: r.type === 'group' ? r.name : r.username,
    })),
  });
});

// ------------------------------------------------------- call signalling ---

app.post('/api/calls/signal', async (req, res) => {
  const auth = requireUser(req, res);
  if (!auth) return;
  const to = Number(req.body?.to);
  const type = String(req.body?.type || '');
  const allowed = ['call:invite', 'call:answer', 'call:ice', 'call:decline', 'call:end'];
  if (!Number.isInteger(to) || !allowed.includes(type)) {
    return res.status(400).json({ error: 'invalid_signal' });
  }
  await emitToRoom(`user:${to}`, type, {
    from: auth.id,
    fromUsername: auth.username,
    ...(req.body.payload || {}),
  });
  res.json({ ok: true });
});

// ------------------------------------------------------------- error path ---

app.use((req, res) => {
  res.status(404).json({ error: 'not_found', path: req.path });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error('api_error', err?.message);
  if (err?.code === 'DB_MISSING' || /database_not_configured/.test(err?.message || '')) {
    return res.status(503).json({
      error: 'database_not_configured',
      message:
        'Provision Postgres (Neon) from the Vercel Marketplace so DATABASE_URL is injected.',
    });
  }
  res.status(500).json({ error: 'server_error' });
});

export default app;
