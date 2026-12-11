// Thin REST client. Relative URLs only — the app is always served from its own
// origin, so no localhost and no cross-origin configuration is needed.

const TOKEN_KEY = 'pulse.token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
  }

  if (!response.ok) {
    const error = new Error(payload?.message || payload?.error || `http_${response.status}`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

export const api = {
  health: () => request('/api/health'),
  signup: (username, password, displayName) =>
    request('/api/auth/signup', { method: 'POST', body: { username, password, displayName } }),
  login: (username, password) =>
    request('/api/auth/login', { method: 'POST', body: { username, password } }),
  me: () => request('/api/me'),
  updateMe: (patch) => request('/api/me', { method: 'PATCH', body: patch }),
  searchUsers: (q) => request(`/api/users/search?q=${encodeURIComponent(q)}`),
  conversations: () => request('/api/conversations'),
  openDirect: (username) =>
    request('/api/conversations/direct', { method: 'POST', body: { username } }),
  createGroup: (name, usernames) =>
    request('/api/conversations/group', { method: 'POST', body: { name, usernames } }),
  messages: (id, before) =>
    request(`/api/conversations/${id}/messages${before ? `?before=${before}` : ''}`),
  sendMessage: (id, payload) =>
    request(`/api/conversations/${id}/messages`, { method: 'POST', body: payload }),
  markRead: (id, lastReadId) =>
    request(`/api/conversations/${id}/read`, { method: 'POST', body: { lastReadId } }),
  react: (messageId, emoji) =>
    request(`/api/messages/${messageId}/reactions`, { method: 'POST', body: { emoji } }),
  searchMessages: (q) => request(`/api/messages/search?q=${encodeURIComponent(q)}`),
  signal: (to, type, payload) =>
    request('/api/calls/signal', { method: 'POST', body: { to, type, payload } }),
};
