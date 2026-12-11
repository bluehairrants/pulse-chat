// Pulse Chat — all /api/* traffic (REST + Socket.IO) in one Vercel Function.
//
// Vercel maps a file at api/index.js to the exact path /api only, so a
// catch-all file is needed for nested routes such as /api/health. It also
// carries the websocket upgrade, because a function that exports an
// http.Server holds a WebSocket while a plain handler cannot.
//
// Depending on how the platform mounts a catch-all, the incoming URL may
// already include /api or arrive with it stripped. Express normalises the
// request path itself; here we normalise the upgrade path before Socket.IO's
// engine inspects it, so both mounts work.
import http from 'node:http';
import app from '../server/app.js';
import { getIO, IO_PATH, IO_BARE_PATH } from '../server/io.js';

const IO_BARE = IO_BARE_PATH; // '/io/socket.io'

const server = http.createServer(app);

// Only touches websocket upgrades; plain HTTP is left to Express.
const upgrade = server.emit.bind(server);
server.emit = (event, req, ...rest) => {
  if (event === 'upgrade' && req?.url?.startsWith(IO_BARE)) {
    req.url = `/api${req.url}`;
  }
  return upgrade(event, req, ...rest);
};

const io = getIO();
io.attach(server);

// Fail loudly in logs if the wired path ever drifts from the client's path.
if (io.path() !== IO_PATH) {
  console.error('socket_path_mismatch', io.path(), IO_BARE_PATH);
}

export default server;
