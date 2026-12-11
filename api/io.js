// Pulse Chat — Socket.IO endpoint.
//
// Vercel maps this file to /api/io, so Socket.IO's path is /api/io/socket.io.
// Socket.IO 4.x has no request handler: it must attach to an http.Server, which
// is what Vercel's Node runtime gives us when we export a server instance.
// The client must force the websocket transport — long-polling cannot work
// across function instances.
import http from 'node:http';
import { getIO } from '../server/io.js';

const server = http.createServer((req, res) => {
  // Socket.IO handles its own upgrade/requests; anything else is a 404.
  if (!req.url?.startsWith('/api/io/socket.io')) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
    return;
  }
  res.writeHead(400);
  res.end();
});

const io = getIO();
io.attach(server);

export default server;
