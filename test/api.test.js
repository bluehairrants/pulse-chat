// Pulse Chat smoke tests.
//
// These run against a live server (local or deployed) and require a configured
// Postgres database. Set PULSE_BASE_URL and PULSE_TEST_DB=1 to run.
//   PULSE_BASE_URL=http://127.0.0.1:8787 PULSE_TEST_DB=1 node --test test/api.test.js
//
// They cover REST + Socket.IO signaling. They do NOT test camera/microphone
// media, which needs two real browsers with permissions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const BASE = process.env.PULSE_BASE_URL || 'http://127.0.0.1:8787';
const HAS_DB = process.env.PULSE_TEST_DB === '1';
const suffix = Math.random().toString(36).slice(2, 8);

async function call(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

function connect(token) {
  return io(BASE, {
    path: '/api/io/socket.io',
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  });
}

function once(socket, event, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

test('health endpoint reports service state', async () => {
  const res = await call('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.service, 'pulse-chat');
  assert.equal(typeof res.body.database.reachable, 'boolean');
});

test('unknown API route returns 404 JSON', async () => {
  const res = await call('/api/definitely-not-a-route');
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'not_found');
});

test('unauthenticated access is rejected', async () => {
  const res = await call('/api/conversations');
  assert.equal(res.status, 401);
});

test('signup validates username and password', { skip: !HAS_DB }, async () => {
  const bad = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: 'x', password: 'short' },
  });
  assert.equal(bad.status, 400);
});

test('two users, direct chat, persistence', { skip: !HAS_DB }, async () => {
  const alice = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `alice_${suffix}`, password: 'password123', displayName: 'Alice' },
  });
  assert.equal(alice.status, 201, JSON.stringify(alice.body));
  const bob = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `bob_${suffix}`, password: 'password123', displayName: 'Bob' },
  });
  assert.equal(bob.status, 201, JSON.stringify(bob.body));

  // username discovery
  const found = await call(`/api/users/search?q=bob_${suffix}`, { token: alice.body.token });
  assert.equal(found.status, 200);
  assert.ok(found.body.users.some((u) => u.username === `bob_${suffix}`));

  // open direct conversation
  const conv = await call('/api/conversations/direct', {
    method: 'POST',
    body: { username: `bob_${suffix}` },
    token: alice.body.token,
  });
  assert.equal(conv.status, 201, JSON.stringify(conv.body));
  const conversationId = conv.body.conversation.id;

  // bob must see the conversation too
  const bobList = await call('/api/conversations', { token: bob.body.token });
  assert.ok(bobList.body.conversations.some((c) => c.id === conversationId));

  // realtime delivery to bob
  const bobSocket = connect(bob.body.token);
  await once(bobSocket, 'connect');
  bobSocket.emit('conversation:join', conversationId);
  const delivered = once(bobSocket, 'message:new');
  const sent = await call(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: { body: 'hello from alice' },
    token: alice.body.token,
  });
  assert.equal(sent.status, 201);
  const pushed = await delivered;
  assert.equal(pushed.body, 'hello from alice');
  bobSocket.close();

  // persistence: reload from REST
  const history = await call(`/api/conversations/${conversationId}/messages`, {
    token: bob.body.token,
  });
  assert.equal(history.status, 200);
  assert.equal(history.body.messages.at(-1).body, 'hello from alice');

  // non-member cannot read
  const carol = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `carol_${suffix}`, password: 'password123' },
  });
  const forbidden = await call(`/api/conversations/${conversationId}/messages`, {
    token: carol.body.token,
  });
  assert.equal(forbidden.status, 403);

  // reactions
  const messageId = history.body.messages.at(-1).id;
  const reacted = await call(`/api/messages/${messageId}/reactions`, {
    method: 'POST',
    body: { emoji: '👍' },
    token: bob.body.token,
  });
  assert.equal(reacted.status, 200);
  assert.deepEqual(reacted.body.message.reactions['👍'], [bob.body.user.id]);

  // search
  const search = await call('/api/messages/search?q=hello', { token: bob.body.token });
  assert.ok(search.body.results.some((r) => r.id === messageId));
});

test('group chat creation and membership', { skip: !HAS_DB }, async () => {
  const one = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `grp1_${suffix}`, password: 'password123' },
  });
  const two = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `grp2_${suffix}`, password: 'password123' },
  });
  const group = await call('/api/conversations/group', {
    method: 'POST',
    body: { name: 'Test Group', usernames: [`grp2_${suffix}`] },
    token: one.body.token,
  });
  assert.equal(group.status, 201, JSON.stringify(group.body));
  const id = group.body.conversation.id;

  const list = await call('/api/conversations', { token: two.body.token });
  const seen = list.body.conversations.find((c) => c.id === id);
  assert.ok(seen, 'second member sees the group');
  assert.equal(seen.type, 'group');
  assert.equal(seen.members.length, 2);
});

test('file upload persists and is retrievable', { skip: !HAS_DB }, async () => {
  const a = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `filea_${suffix}`, password: 'password123' },
  });
  const b = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `fileb_${suffix}`, password: 'password123' },
  });
  const conv = await call('/api/conversations/direct', {
    method: 'POST',
    body: { username: `fileb_${suffix}` },
    token: a.body.token,
  });
  const id = conv.body.conversation.id;
  const dataUrl = `data:text/plain;base64,${Buffer.from('pulse attachment').toString('base64')}`;
  const sent = await call(`/api/conversations/${id}/messages`, {
    method: 'POST',
    body: { kind: 'file', filename: 'note.txt', dataUrl },
    token: a.body.token,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.message.attachmentName, 'note.txt');
  assert.ok(sent.body.message.attachmentUrl);

  const history = await call(`/api/conversations/${id}/messages`, { token: b.body.token });
  assert.ok(history.body.messages.some((m) => m.kind === 'file'));

  // oversized payload rejected
  const huge = `data:application/octet-stream;base64,${'A'.repeat(9 * 1024 * 1024)}`;
  const rejected = await call(`/api/conversations/${id}/messages`, {
    method: 'POST',
    body: { kind: 'file', filename: 'big.bin', dataUrl: huge },
    token: a.body.token,
  });
  assert.ok([413, 500].includes(rejected.status), `expected rejection, got ${rejected.status}`);
});

test('call signaling routes offers/answers/ICE between users', { skip: !HAS_DB }, async () => {
  const caller = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `caller_${suffix}`, password: 'password123' },
  });
  const callee = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `callee_${suffix}`, password: 'password123' },
  });

  const calleeSocket = connect(callee.body.token);
  await once(calleeSocket, 'connect');

  const invite = once(calleeSocket, 'call:invite');
  await call('/api/calls/signal', {
    method: 'POST',
    body: {
      to: callee.body.user.id,
      type: 'call:invite',
      payload: { sdp: { type: 'offer', sdp: 'v=0 test offer' }, video: false },
    },
    token: caller.body.token,
  });
  const received = await invite;
  assert.equal(received.from, caller.body.user.id);
  assert.equal(received.sdp.type, 'offer');

  const callerSocket = connect(caller.body.token);
  await once(callerSocket, 'connect');
  const answer = once(callerSocket, 'call:answer');
  await call('/api/calls/signal', {
    method: 'POST',
    body: {
      to: caller.body.user.id,
      type: 'call:answer',
      payload: { sdp: { type: 'answer', sdp: 'v=0 test answer' } },
    },
    token: callee.body.token,
  });
  const answered = await answer;
  assert.equal(answered.sdp.type, 'answer');

  const ice = once(calleeSocket, 'call:ice');
  await call('/api/calls/signal', {
    method: 'POST',
    body: {
      to: callee.body.user.id,
      type: 'call:ice',
      payload: { candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host' } },
    },
    token: caller.body.token,
  });
  const candidate = await ice;
  assert.ok(candidate.candidate.candidate.startsWith('candidate:'));

  callerSocket.close();
  calleeSocket.close();
});

test('typing indicator relays over Socket.IO', { skip: !HAS_DB }, async () => {
  const a = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `typA_${suffix}`, password: 'password123' },
  });
  const b = await call('/api/auth/signup', {
    method: 'POST',
    body: { username: `typB_${suffix}`, password: 'password123' },
  });
  const conv = await call('/api/conversations/direct', {
    method: 'POST',
    body: { username: `typB_${suffix}` },
    token: a.body.token,
  });
  const id = conv.body.conversation.id;

  const bs = connect(b.body.token);
  await once(bs, 'connect');
  bs.emit('conversation:join', id);

  const typing = once(bs, 'typing');
  const as = connect(a.body.token);
  await once(as, 'connect');
  as.emit('conversation:join', id);
  await new Promise((r) => setTimeout(r, 150));
  as.emit('typing', { conversationId: id, typing: true });

  const event = await typing;
  assert.equal(event.conversationId, id);
  assert.equal(event.typing, true);
  assert.equal(event.username, `typa_${suffix}`.toLowerCase());
  as.close();
  bs.close();
});

test('socket rejects unauthenticated connections', { skip: !HAS_DB }, async () => {
  const socket = io(BASE, {
    path: '/api/io/socket.io',
    transports: ['websocket'],
    reconnection: false,
  });
  const error = await once(socket, 'connect_error');
  assert.match(error.message, /unauthorized/i);
  socket.close();
});
