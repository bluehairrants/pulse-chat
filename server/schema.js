// Pulse Chat — schema + migration guard.
// `ensureSchema()` runs once per function instance (cached promise) so that
// pushes and cold starts are cheap. All statements are idempotent.
import { db, hasDb } from './db.js';

let ready = null;

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
     id            SERIAL PRIMARY KEY,
     username      TEXT NOT NULL,
     username_lc   TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL,
     display_name  TEXT,
     theme         TEXT NOT NULL DEFAULT 'midnight',
     custom_theme  JSONB,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_seen     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS conversations (
     id         SERIAL PRIMARY KEY,
     type       TEXT NOT NULL DEFAULT 'direct',
     name       TEXT,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS members (
     conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
     user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (conversation_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS messages (
     id              SERIAL PRIMARY KEY,
     conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
     sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     body            TEXT NOT NULL DEFAULT '',
     kind            TEXT NOT NULL DEFAULT 'text',
     attachment_url  TEXT,
     attachment_name TEXT,
     attachment_type TEXT,
     attachment_size INTEGER,
     duration_ms     INTEGER,
     reply_to        INTEGER REFERENCES messages(id) ON DELETE SET NULL,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS messages_conv_created_idx ON messages (conversation_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS read_state (
     conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
     user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     last_read_id    INTEGER NOT NULL DEFAULT 0,
     updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (conversation_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS reactions (
     message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
     user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     emoji      TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (message_id, user_id, emoji)
   )`,
];

// Postgres raises these codes when an object already exists (e.g. two function
// instances racing on first request). The schema is idempotent by design, so
// they mean "already done", not "failed".
const BENIGN_CODES = new Set([
  '42P07', // duplicate_table
  '42710', // duplicate_object
  '42P16', // invalid_table_definition (index exists)
  '23505', // unique_violation (seed row already present)
]);

export function ensureSchema() {
  if (!hasDb()) return Promise.resolve(false);
  if (ready) return ready;

  // Hold the in-flight promise explicitly. Two concurrent callers must share
  // one migration; re-entering DDL while a sibling is mid-statement produces
  // spurious "already exists" failures that would otherwise surface as 500s.
  const run = (async () => {
    for (const statement of STATEMENTS) {
      try {
        await db().query(statement);
      } catch (err) {
        if (!BENIGN_CODES.has(err?.code)) throw err;
      }
    }
    return true;
  })().catch((err) => {
    // Allow a later request to retry; a transient failure should not brick the
    // instance for its whole lifetime.
    ready = null;
    throw err;
  });

  ready = run;
  return run;
}

export async function seedDemoUser(hash) {
  await ensureSchema();
  const rows = await db().query(`SELECT id FROM users WHERE username_lc = 'demo'`);
  if (rows.length) return;
  const passwordHash = hash ? hash('password123') : null;
  if (!passwordHash) return;
  try {
    await db().query(
      `INSERT INTO users (username, username_lc, password_hash, display_name)
       VALUES ('demo', 'demo', $1, 'Demo User') ON CONFLICT (username_lc) DO NOTHING`,
      [passwordHash]
    );
  } catch (err) {
    if (!BENIGN_CODES.has(err?.code)) throw err;
  }
}
