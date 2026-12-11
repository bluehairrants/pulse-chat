// Local development server: Express API + Socket.IO on one port, with Vite in
// middleware mode so the client hot-reloads. Vercel is not used here.
import http from 'node:http';
import { createServer as createViteServer } from 'vite';
import app from './server/app.js';
import { getIO } from './server/io.js';

const port = Number(process.env.PORT || 8787);

// Vite serves the client; it must not see API traffic. No proxy is configured,
// because this process owns /api — forwarding it to another port would answer
// from the wrong process (or fail with ECONNREFUSED when that port is idle).
const vite = await createViteServer({
  root: 'client',
  server: { middlewareMode: true, hmr: { port: port + 1 }, allowedHosts: true },
  appType: 'spa',
});

// Only hand requests to Express when they are API or Socket.IO traffic;
// everything else is the SPA, including client-side routes like /settings.
const server = http.createServer((req, res) => {
  const url = req.url || '/';
  if (url.startsWith('/api')) {
    app(req, res);
    return;
  }
  vite.middlewares(req, res);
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
