// Local development server: Express API + Socket.IO on one port, with Vite in
// middleware mode so the client hot-reloads. Vercel is not used here.
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import app from './server/app.js';
import { getIO } from './server/io.js';

const port = Number(process.env.PORT || 8787);

// Vite runs in middleware mode but still needs its HMR websocket. The proxy is
// deliberately absent for API traffic: this server handles /api itself, so
// forwarding it to another port would answer from the wrong process (or fail
// with ECONNREFUSED whenever that port is not the one being used).
const vite = await createViteServer({
  server: { middlewareMode: true, hmr: { port: port + 1 } },
  appType: 'spa',
});

const server = http.createServer(app);

// Socket.IO speaks first; anything it does not claim falls through to Vite.
server.on('request', (req, res) => {
  if (!req.url?.startsWith('/api/io/socket.io')) {
    vite.middlewares(req, res);
  }
});

const io = getIO();
io.attach(server);

server.listen(port, '0.0.0.0', () => {
  console.log(`Pulse Chat dev server on http://0.0.0.0:${port}`);
  console.log(
    `db=${Boolean(process.env.DATABASE_URL)} redis=${Boolean(process.env.REDIS_URL)} blob=${Boolean(
      process.env.BLOB_READ_WRITE_TOKEN
    )} jwt=${Boolean(process.env.JWT_SECRET)}`
  );
});
