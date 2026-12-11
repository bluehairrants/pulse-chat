// Pulse Chat — PostgreSQL access.
//
// Uses postgres.js over TCP. Neon's serverless driver only speaks HTTP to its own
// endpoint, which breaks plain Postgres (local dev, self-hosted, other providers),
// so it is deliberately not used here.
//
// A single client is reused across Fluid function invocations in the same
// instance. Connections are pooled and lazily released; `max: 3` keeps Neon's
// free tier comfortable while still allowing concurrent requests.
import postgres from 'postgres';

let client = null;
let adapter = null;

function connectionString() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    ''
  );
}

export function hasDb() {
  return Boolean(connectionString());
}

export function db() {
  if (adapter) return adapter;
  const url = connectionString();
  if (!url) {
    const err = new Error('database_not_configured');
    err.code = 'DB_MISSING';
    throw err;
  }

  client = postgres(url, {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    // Neon and most managed providers require TLS; local Postgres usually does not.
    ssl: /localhost|127\.0\.0\.1|sslmode=disable/.test(url) ? false : 'require',
    prepare: false, // required for PgBouncer-style poolers
  });

  // Thin adapter exposing the .query(text, params) shape the API uses.
  adapter = {
    query: async (text, params = []) => Array.from(await client.unsafe(text, params)),
  };
  return adapter;
}

export async function closeDb() {
  if (client) {
    await client.end({ timeout: 5 });
    client = null;
    adapter = null;
  }
}
