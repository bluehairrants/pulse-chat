import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getToken } from './api.js';

/**
 * Persistent Socket.IO connection.
 *
 * The websocket transport is mandatory on Vercel: each connection is pinned to a
 * single function instance and long-polling cannot survive across instances.
 * Vercel also closes sockets when the function hits its duration limit, so
 * reconnection is expected behaviour, not an error.
 */
export function useSocket(token, { onEvent } = {}) {
  const [status, setStatus] = useState('idle');
  const socketRef = useRef(null);
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!token) {
      setStatus('idle');
      return undefined;
    }

    const socket = io({
      path: '/api/io/socket.io',
      transports: ['websocket'],
      auth: { token },
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 8000,
    });
    socketRef.current = socket;

    socket.on('connect', () => setStatus('connected'));
    socket.on('disconnect', () => setStatus('disconnected'));
    socket.on('connect_error', () => setStatus('reconnecting'));

    const events = [
      'message:new',
      'message:update',
      'conversation:new',
      'read',
      'typing',
      'call:invite',
      'call:answer',
      'call:ice',
      'call:decline',
      'call:end',
    ];
    const listeners = events.map((name) => {
      const listener = (payload) => handlerRef.current?.(name, payload);
      socket.on(name, listener);
      return [name, listener];
    });

    return () => {
      for (const [name, listener] of listeners) socket.off(name, listener);
      socket.close();
      socketRef.current = null;
    };
  }, [token]);

  return { socket: socketRef.current, status, socketRef };
}
