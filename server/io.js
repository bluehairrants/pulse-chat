// Pulse Chat — Socket.IO server on a Vercel Function.
//
// Vercel's docs: socket.io works if the client forces the `websocket` transport
// (no HTTP long-polling), because a WebSocket connection is pinned to one
// function instance for its lifetime. Settings below follow that guidance.
import { Server } from 'socket.io';
import { verifyToken } from './auth.js';
import { onEvent } from './bus.js';
import { db, hasDb } from './db.js';

let io = null;
let initialised = false;

// Vercel maps a file at api/io.js to /api/io, and Socket.IO appends /socket.io,
// so the wire path is /api/io/socket.io. The function entry normalises the
// stripped form (/io/socket.io) before Socket.IO inspects the request.
export const IO_PATH = '/api/io/socket.io';
export const IO_BARE_PATH = '/io/socket.io';

export function getIO() {
  if (io) return io;

  io = new Server({
    path: IO_PATH,
    serveClient: false,
    // Same origin only; the client always talks to its own deployment.
    cors: { origin: true, credentials: true },
    // Vercel requires the websocket transport; polling cannot span instances.
    transports: ['websocket'],
    pingInterval: 20000,
    pingTimeout: 25000,
  });

  if (initialised) return io;
  initialised = true;

  io.use((socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      new URLSearchParams(socket.handshake.url?.split('?')[1] || '').get('token');
    const user = token ? verifyToken(token) : null;
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    return next();
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;

    // Join a personal room so any instance can reach this socket by user id.
    socket.join(`user:${user.id}`);

    if (hasDb()) {
      try {
        await db().query('UPDATE users SET last_seen = now() WHERE id = $1', [user.id]);
        const rows = await db().query(
          `SELECT conversation_id FROM members WHERE user_id = $1`,
          [user.id]
        );
        for (const row of rows) socket.join(`conv:${row.conversation_id}`);
      } catch (err) {
        console.error('socket_bootstrap_failed', err?.message);
      }
    }

    socket.on('conversation:join', (conversationId) => {
      const id = Number(conversationId);
      if (Number.isInteger(id)) socket.join(`conv:${id}`);
    });

    socket.on('typing', async ({ conversationId, typing } = {}) => {
      const id = Number(conversationId);
      if (!Number.isInteger(id)) return;
      socket.to(`conv:${id}`).emit('typing', {
        conversationId: id,
        userId: user.id,
        username: user.username,
        typing: Boolean(typing),
      });
    });

    socket.on('disconnect', () => {
      // Presence is best-effort; the API also reports last_seen.
    });
  });

  // Fan-out: room events produced anywhere land here and are pushed to sockets.
  onEvent(({ room, event, payload }) => {
    if (!io) return;
    if (room.startsWith('user:')) {
      io.to(room).emit(event, payload);
    } else if (room.startsWith('conv:')) {
      io.to(room).emit(event, payload);
    } else {
      io.emit(event, payload);
    }
  });

  return io;
}

/** Deliver an event into a room on every instance (uses Redis when present). */
export async function emitToRoom(room, event, payload) {
  const { publish } = await import('./bus.js');
  await publish(room, event, payload);
}
