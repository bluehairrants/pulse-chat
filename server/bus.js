// Pulse Chat — shared event fan-out across function instances.
//
// Vercel pins each Socket.IO connection to a single Fluid function instance, and
// different connections can land on different instances. Redis pub/sub is what
// makes a message sent to instance A reach a socket held by instance B.
//
// If REDIS_URL is absent we degrade to a single-instance in-memory bus and say so
// in /api/health rather than pretending cross-instance delivery works.
import { EventEmitter } from 'node:events';
import { createClient } from 'redis';

const bus = new EventEmitter();
bus.setMaxListeners(0);

let publisher = null;
let subscriber = null;
let connecting = null;
let mode = 'memory'; // 'redis' | 'memory'

export function transportMode() {
  return mode;
}

export function hasRedis() {
  return Boolean(process.env.REDIS_URL);
}

function channel(room) {
  return `pulse:room:${room}`;
}

async function connect() {
  if (!hasRedis()) return null;
  if (connecting) return connecting;
  connecting = (async () => {
    const url = process.env.REDIS_URL;
    publisher = createClient({ url });
    subscriber = publisher.duplicate();
    publisher.on('error', () => {});
    subscriber.on('error', () => {});
    await publisher.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('pulse:room:*', (message, chan) => {
      try {
        const parsed = JSON.parse(message);
        bus.emit('event', { room: parsed.room, event: parsed.event, payload: parsed.payload });
      } catch {
        /* ignore malformed */
      }
    });
    mode = 'redis';
    return true;
  })().catch((err) => {
    connecting = null;
    mode = 'memory';
    console.error('redis_unavailable', err?.message);
    return null;
  });
  return connecting;
}

/** Publish an event to a room on every instance. */
export async function publish(room, event, payload) {
  // Always emit locally so the instance that produced the event still delivers.
  bus.emit('event', { room, event, payload });
  if (!hasRedis()) return;
  const ok = await connect();
  if (!ok || !publisher) return;
  try {
    await publisher.publish(channel(room), JSON.stringify({ room, event, payload }));
  } catch (err) {
    console.error('publish_failed', err?.message);
  }
}

/** Subscribe to every room event. Socket.IO wiring attaches here. */
export function onEvent(handler) {
  bus.on('event', handler);
  if (hasRedis()) connect();
  return () => bus.off('event', handler);
}

export async function warm() {
  await connect();
}
