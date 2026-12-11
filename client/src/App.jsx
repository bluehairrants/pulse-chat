import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { applyTheme, themeById } from './themes.js';
import { useSocket } from './useSocket.js';
import { useVoiceRecorder } from './useVoiceRecorder.js';
import { useCall } from './useCall.js';
import Settings from './Settings.jsx';
import CallOverlay from './CallOverlay.jsx';
import { Avatar, Modal, clockTime, relativeTime, bytesLabel, useFilePicker } from './ui.jsx';

// ---------------------------------------------------------------- utilities ---

function readCustomThemes() {
  try {
    return JSON.parse(localStorage.getItem('pulse.customThemes') || '[]');
  } catch {
    return [];
  }
}

// --------------------------------------------------------------------- auth ---

function AuthScreen({ onAuthenticated, health }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === 'login'
          ? await api.login(username, password)
          : await api.signup(username, password, displayName);
      setToken(result.token);
      onAuthenticated(result.user);
    } catch (err) {
      const map = {
        invalid_credentials: 'Wrong username or password.',
        username_taken: 'That username is already taken.',
        invalid_username: 'Use 3–20 characters: a–z, 0–9 or underscore.',
        weak_password: 'Password must be at least 8 characters.',
        database_not_configured: 'The database is not connected yet.',
      };
      setError(map[err.message] || err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="auth-brand">
          <Avatar name="Pulse" />
          <div>
            <h1>Pulse Chat</h1>
            <p>Private messaging, groups, files and calls</p>
          </div>
        </div>
        <div className="card">
          {health && health.database && !health.database.configured && (
            <div className="notice" style={{ marginBottom: '.9rem', borderColor: '#b45309' }}>
              <strong>Setup needed: no database connected.</strong>
              <br />
              Accounts and messages need Postgres. In the Vercel dashboard open
              <strong> Storage → Marketplace → Neon</strong>, install the free tier, and make sure
              <code> DATABASE_URL</code> is linked to this project. Then reload this page — the form
              below will start working.
            </div>
          )}
          <div className="switch-auth" role="tablist">
            <button
              role="tab"
              className="tab"
              aria-selected={mode === 'login'}
              onClick={() => setMode('login')}
            >
              Log in
            </button>
            <button
              role="tab"
              className="tab"
              aria-selected={mode === 'signup'}
              onClick={() => setMode('signup')}
            >
              Create account
            </button>
          </div>
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="username">Username</label>
              <input
                id="username"
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                placeholder="your_handle"
                required
              />
            </div>
            {mode === 'signup' && (
              <div className="field">
                <label htmlFor="display">Display name (optional)</label>
                <input
                  id="display"
                  className="input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  autoComplete="name"
                  placeholder="Your Name"
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
              />
            </div>
            {error && <p className="error">{error}</p>}
            <button className="btn primary" style={{ width: '100%' }} disabled={busy} type="submit">
              {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
            </button>
          </form>
          <p className="hint">
            Demo account: <strong>demo</strong> / <strong>password123</strong>
          </p>
        </div>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- others ---

function NewChatModal({ onClose, onDirect, onCreateGroup }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [groupName, setGroupName] = useState('');
  const [selected, setSelected] = useState([]);
  const [tab, setTab] = useState('direct');

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      api.searchUsers(query).then((res) => setResults(res.users)).catch(() => setResults([]));
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  function toggle(username) {
    setSelected((current) =>
      current.includes(username) ? current.filter((u) => u !== username) : [...current, username]
    );
  }

  return (
    <Modal title="Start a new chat" onClose={onClose}>
      <div className="tabs" role="tablist">
        <button role="tab" className="tab" aria-selected={tab === 'direct'} onClick={() => setTab('direct')}>
          Direct
        </button>
        <button role="tab" className="tab" aria-selected={tab === 'group'} onClick={() => setTab('group')}>
          Group
        </button>
      </div>

      <div className="field">
        <label htmlFor="find">Find people by @username</label>
        <input
          id="find"
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. demo"
        />
      </div>

      <div>
        {results.length === 0 && query && <p className="hint">No matches.</p>}
        {results.map((user) => (
          <button
            key={user.id}
            className="conv"
            onClick={() => {
              if (tab === 'direct') onDirect(user.username);
              else toggle(user.username);
            }}
          >
            <Avatar name={user.displayName || user.username} size="sm" />
            <span className="conv-body">
              <span className="conv-title">
                <strong>{user.displayName || user.username}</strong>
              </span>
              <span className="conv-sub">@{user.username}</span>
            </span>
            {tab === 'group' && (
              <span className="chip" data-selected={selected.includes(user.username)}>
                {selected.includes(user.username) ? 'Added' : 'Add'}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'group' && (
        <>
          <div className="field" style={{ marginTop: '.8rem' }}>
            <label htmlFor="group-name">Group name</label>
            <input
              id="group-name"
              className="input"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Weekend plans"
            />
          </div>
          {selected.length > 0 && (
            <div className="chips">
              {selected.map((name) => (
                <button key={name} className="chip" data-selected="true" onClick={() => toggle(name)}>
                  @{name} ✕
                </button>
              ))}
            </div>
          )}
          <div className="row">
            <button
              className="btn primary"
              disabled={!groupName.trim() || selected.length === 0}
              onClick={() => onCreateGroup(groupName.trim(), selected)}
            >
              Create group
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------- app ---

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [health, setHealth] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [typingUsers, setTypingUsers] = useState({});
  const [showNew, setShowNew] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [replyTo, setReplyTo] = useState(null);
  const [error, setError] = useState(null);
  const [socketState, setSocketState] = useState('idle');
  const [uploading, setUploading] = useState(false);

  const activeIdRef = useRef(null);
  activeIdRef.current = activeId;
  const listRef = useRef(null);
  const filePicker = useFilePicker();
  const voice = useVoiceRecorder();

  const token = getToken();

  // ---- theme ----
  useEffect(() => {
    if (!user) return;
    const custom = readCustomThemes();
    applyTheme(themeById(user.theme || 'midnight', custom));
  }, [user]);

  // ---- boot: health + session ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const h = await api.health();
        if (!cancelled) setHealth(h);
      } catch {
        /* health is informational */
      }
      if (getToken()) {
        try {
          const me = await api.me();
          if (!cancelled) setUser(me.user);
        } catch {
          setToken(null);
        }
      }
      if (!cancelled) setBooting(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- realtime ----
  const onSocketEvent = useCallback((name, payload) => {
    if (name === 'message:new') {
      const cid = payload.conversationId;
      if (cid === activeIdRef.current) {
        setMessages((current) =>
          current.some((m) => m.id === payload.id) ? current : [...current, payload]
        );
        api.markRead(cid, payload.id).catch(() => {});
      }
      setConversations((current) => {
        let found = false;
        const next = current.map((conversation) => {
          if (conversation.id !== cid) return conversation;
          found = true;
          const isActive = cid === activeIdRef.current;
          return {
            ...conversation,
            lastMessage: payload.body,
            lastAt: payload.createdAt,
            unread: isActive ? 0 : (conversation.unread || 0) + 1,
          };
        });
        if (!found && cid) {
          api.conversations().then((res) => setConversations(res.conversations)).catch(() => {});
        }
        return next;
      });
    } else if (name === 'message:update') {
      setMessages((current) => current.map((m) => (m.id === payload.id ? payload : m)));
    } else if (name === 'conversation:new') {
      api.conversations().then((res) => setConversations(res.conversations)).catch(() => {});
    } else if (name === 'typing') {
      setTypingUsers((current) => ({ ...current, [payload.conversationId]: payload }));
      setTimeout(() => {
        setTypingUsers((current) => {
          const next = { ...current };
          if (next[payload.conversationId]?.userId === payload.userId) {
            delete next[payload.conversationId];
          }
          return next;
        });
      }, 4000);
    }
  }, []);

  const { socket, status } = useSocket(user ? token : null, { onEvent: onSocketEvent });

  useEffect(() => setSocketState(status), [status]);

  const call = useCall({ socket, selfId: user?.id, onError: setError });

  // ---- load conversations when signed in ----
  useEffect(() => {
    if (!user) return;
    api
      .conversations()
      .then((res) => {
        setConversations(res.conversations);
        if (res.conversations.length && !activeIdRef.current) {
          setActiveId(res.conversations[0].id);
        }
      })
      .catch((err) => setError(err.message));
  }, [user]);

  // ---- load messages for the active conversation ----
  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    api
      .messages(activeId)
      .then((res) => {
        if (cancelled) return;
        setMessages(res.messages);
        const last = res.messages[res.messages.length - 1];
        if (last) api.markRead(activeId, last.id).catch(() => {});
      })
      .catch((err) => setError(err.message));
    socket?.emit('conversation:join', activeId);
    return () => {
      cancelled = true;
    };
  }, [activeId, socket]);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  // ---- message search ----
  useEffect(() => {
    if (!user || !searchQuery.trim()) {
      setSearchResults([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      api
        .searchMessages(searchQuery)
        .then((res) => setSearchResults(res.results))
        .catch(() => setSearchResults([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, user]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || null,
    [conversations, activeId]
  );

  // ---- actions ----

  async function refreshConversations() {
    const res = await api.conversations();
    setConversations(res.conversations);
    return res.conversations;
  }

  async function sendText(event) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || !activeId) return;
    setDraft('');
    try {
      const res = await api.sendMessage(activeId, {
        body,
        kind: 'text',
        replyTo: replyTo?.id || null,
      });
      setMessages((current) =>
        current.some((m) => m.id === res.message.id) ? current : [...current, res.message]
      );
      setReplyTo(null);
      refreshConversations().catch(() => {});
    } catch (err) {
      setError(err.message);
      setDraft(body);
    }
  }

  async function attachFile() {
    if (!activeId) return;
    const file = await filePicker.pick();
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setError('Files must be 8 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const res = await api.sendMessage(activeId, {
        kind: 'file',
        body: draft.trim() || file.name,
        dataUrl: file.dataUrl,
        filename: file.name,
        replyTo: replyTo?.id || null,
      });
      setMessages((current) =>
        current.some((m) => m.id === res.message.id) ? current : [...current, res.message]
      );
      setDraft('');
      setReplyTo(null);
      refreshConversations().catch(() => {});
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function toggleRecording() {
    if (!activeId) return;
    if (!voice.recording) {
      await voice.start();
      return;
    }
    const clip = await voice.stop();
    if (!clip) return;
    setUploading(true);
    try {
      const res = await api.sendMessage(activeId, {
        kind: 'voice',
        body: 'Voice message',
        dataUrl: clip.dataUrl,
        filename: `voice-${Date.now()}.webm`,
        durationMs: clip.durationMs,
      });
      setMessages((current) =>
        current.some((m) => m.id === res.message.id) ? current : [...current, res.message]
      );
      refreshConversations().catch(() => {});
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function react(message, emoji) {
    try {
      const res = await api.react(message.id, emoji);
      setMessages((current) => current.map((m) => (m.id === res.message.id ? res.message : m)));
    } catch (err) {
      setError(err.message);
    }
  }

  function onTypingInput(value) {
    setDraft(value);
    if (activeId && socket) {
      socket.emit('typing', { conversationId: activeId, typing: value.length > 0 });
    }
  }

  async function openDirect(username) {
    try {
      const res = await api.openDirect(username);
      await refreshConversations();
      setActiveId(res.conversation.id);
      setShowNew(false);
    } catch (err) {
      setError(err.message);
    }
  }

  async function createGroup(name, usernames) {
    try {
      const res = await api.createGroup(name, usernames);
      await refreshConversations();
      setActiveId(res.conversation.id);
      setShowNew(false);
    } catch (err) {
      setError(err.message);
    }
  }

  function logout() {
    setToken(null);
    setUser(null);
    setConversations([]);
    setMessages([]);
    setActiveId(null);
    setShowSettings(false);
  }

  // ---- render ----
  if (booting) {
    return (
      <div className="auth">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (!user) return <AuthScreen onAuthenticated={setUser} health={health} />;

  const typingEntry = activeId ? typingUsers[activeId] : null;

  return (
    <div className="app" data-mobile-view={activeId ? 'chat' : 'list'}>
      {filePicker.element}
      <aside className="sidebar">
        <header className="sidebar-head">
          <Avatar name={user.displayName || user.username} />
          <div className="me-chip">
            <div>
              <strong>{user.displayName || user.username}</strong>
              <small>
                @{user.username}
                {socketState === 'connected' ? ' · live' : socketState === 'reconnecting' ? ' · reconnecting…' : ''}
              </small>
            </div>
          </div>
          <button className="icon-btn" onClick={() => setShowNew(true)} title="New chat" aria-label="New chat">
            ✎
          </button>
          <button
            className="icon-btn"
            onClick={() => setShowSettings(true)}
            title="Settings"
            aria-label="Settings"
          >
            ⚙
          </button>
        </header>

        <div className="search-row">
          <input
            className="input"
            placeholder="Search messages…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search messages"
          />
        </div>

        {searchResults.length > 0 ? (
          <div className="list">
            {searchResults.map((result) => (
              <button
                key={result.id}
                className="conv"
                onClick={() => {
                  setActiveId(result.conversationId);
                  setSearchQuery('');
                }}
              >
                <div className="conv-body">
                  <div className="conv-title">
                    <strong>{result.conversationName}</strong>
                    <time>{relativeTime(result.createdAt)}</time>
                  </div>
                  <div className="conv-sub">
                    @{result.senderUsername}: {result.body}
                  </div>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="list">
            {conversations.length === 0 && (
              <p className="empty-list">
                No chats yet. Tap ✎ to find someone by @username or start a group.
              </p>
            )}
            {conversations.map((conversation) => (
              <button
                key={conversation.id}
                className="conv"
                data-active={conversation.id === activeId}
                onClick={() => setActiveId(conversation.id)}
              >
                <Avatar name={conversation.title} />
                <span className="conv-body">
                  <span className="conv-title">
                    <strong>
                      {conversation.type === 'group' ? `👥 ${conversation.title}` : conversation.title}
                    </strong>
                    <time>{relativeTime(conversation.lastAt)}</time>
                  </span>
                  <span className="conv-sub">
                    {conversation.lastMessage || 'No messages yet'}
                  </span>
                </span>
                {conversation.unread > 0 && <span className="badge">{conversation.unread}</span>}
              </button>
            ))}
          </div>
        )}
      </aside>

      <main className="chat">
        {activeConversation ? (
          <>
            <header className="chat-head">
              <button
                className="icon-btn"
                onClick={() => setActiveId(null)}
                aria-label="Back to chats"
                style={{ display: 'none' }}
              >
                ←
              </button>
              <Avatar name={activeConversation.title} size="sm" />
              <div className="grow">
                <strong>{activeConversation.title}</strong>
                <small>
                  {activeConversation.type === 'group'
                    ? `${activeConversation.members.length} members`
                    : `@${activeConversation.members.find((m) => m.id !== user.id)?.username || 'chat'}`}
                </small>
              </div>
              {activeConversation.type === 'direct' && (
                <>
                  <button
                    className="icon-btn"
                    title="Voice call"
                    aria-label="Voice call"
                    onClick={() => {
                      const other = activeConversation.members.find((m) => m.id !== user.id);
                      if (other) call.startCall(other, { video: false });
                    }}
                  >
                    📞
                  </button>
                  <button
                    className="icon-btn"
                    title="Video call"
                    aria-label="Video call"
                    onClick={() => {
                      const other = activeConversation.members.find((m) => m.id !== user.id);
                      if (other) call.startCall(other, { video: true });
                    }}
                  >
                    🎥
                  </button>
                </>
              )}
            </header>

            <div className="messages" ref={listRef}>
              {messages.map((message) => (
                <article
                  key={message.id}
                  className="msg"
                  data-mine={message.senderId === user.id}
                >
                  <div className="msg-actions">
                    <button onClick={() => react(message, '👍')} title="React 👍">👍</button>
                    <button onClick={() => react(message, '❤️')} title="React ❤️">❤️</button>
                    <button onClick={() => setReplyTo(message)} title="Reply">↩</button>
                  </div>
                  <div className="bubble">
                    {activeConversation.type === 'group' && message.senderId !== user.id && (
                      <div className="sender">{message.senderDisplayName}</div>
                    )}
                    {message.replyTo && (
                      <div className="reply-quote">
                        {messages.find((m) => m.id === message.replyTo)?.body || 'Earlier message'}
                      </div>
                    )}
                    <MessageBody message={message} />
                    <div className="meta">
                      <span>{clockTime(message.createdAt)}</span>
                      {message.senderId === user.id && <span>✓</span>}
                    </div>
                  </div>
                  {Object.keys(message.reactions || {}).length > 0 && (
                    <div className="reactions">
                      {Object.entries(message.reactions).map(([emoji, users]) => (
                        <button
                          key={emoji}
                          className="reaction"
                          data-mine={users.includes(user.id)}
                          onClick={() => react(message, emoji)}
                        >
                          {emoji} {users.length}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {messages.length === 0 && <p className="empty-list">No messages yet. Say hello.</p>}
            </div>

            <div className="typing">
              {typingEntry?.typing ? `${typingEntry.username} is typing…` : ''}
            </div>

            {replyTo && (
              <div className="typing">
                Replying to: {replyTo.body?.slice(0, 60)}{' '}
                <button className="chip" onClick={() => setReplyTo(null)}>
                  cancel
                </button>
              </div>
            )}

            <form className="composer" onSubmit={sendText}>
              <button
                type="button"
                className="icon-btn"
                onClick={attachFile}
                disabled={uploading}
                title="Attach a file"
                aria-label="Attach a file"
              >
                📎
              </button>
              <button
                type="button"
                className={`icon-btn ${voice.recording ? 'on' : ''}`}
                onClick={toggleRecording}
                title={voice.recording ? 'Stop and send' : 'Record a voice note'}
                aria-label={voice.recording ? 'Stop and send' : 'Record a voice note'}
              >
                {voice.recording ? '⏹' : '🎙'}
              </button>
              {voice.recording ? (
                <span className="recording">● {voice.elapsed}s — tap ⏹ to send</span>
              ) : (
                <textarea
                  className="textarea"
                  rows={1}
                  placeholder={uploading ? 'Uploading…' : 'Type a message'}
                  value={draft}
                  onChange={(e) => onTypingInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) sendText(e);
                  }}
                />
              )}
              <button className="send" type="submit" disabled={!draft.trim() && !voice.recording} aria-label="Send">
                ➤
              </button>
            </form>
            {voice.error && <p className="error" style={{ padding: '0 1rem .5rem' }}>{voice.error}</p>}
          </>
        ) : (
          <div className="empty-list" style={{ margin: 'auto' }}>
            Select a chat, or start a new one.
          </div>
        )}
      </main>

      {showNew && (
        <NewChatModal
          onClose={() => setShowNew(false)}
          onDirect={openDirect}
          onCreateGroup={createGroup}
        />
      )}

      {showSettings && (
        <Settings
          user={user}
          health={health}
          onClose={() => setShowSettings(false)}
          onSave={(next) => {
            setUser((current) => ({ ...current, ...next }));
            if (next.theme) {
              applyTheme(themeById(next.theme, next.customThemes || readCustomThemes()));
            }
          }}
          onLogout={logout}
        />
      )}

      <CallOverlay call={call} />

      {error && (
        <div className="modal-backdrop" role="alertdialog" aria-modal="true">
          <div className="modal" style={{ maxWidth: 380 }}>
            <h2>Something went wrong</h2>
            <p className="hint">{error}</p>
            <div className="row">
              <button className="btn primary" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MessageBody({ message }) {
  if (message.kind === 'file' && message.attachmentUrl) {
    const type = message.attachmentType || '';
    if (type.startsWith('image/')) {
      return <img src={message.attachmentUrl} alt={message.attachmentName || 'image'} />;
    }
    if (type.startsWith('video/')) {
      return <video src={message.attachmentUrl} controls playsInline />;
    }
    if (type.startsWith('audio/')) {
      return <audio src={message.attachmentUrl} controls />;
    }
    return (
      <a href={message.attachmentUrl} target="_blank" rel="noreferrer" download>
        <span className="file-row">
          <span aria-hidden="true">📄</span>
          <span>
            <span className="name">{message.attachmentName || 'file'}</span>
            <br />
            <span className="size">{bytesLabel(message.attachmentSize)}</span>
          </span>
        </span>
      </a>
    );
  }

  if (message.kind === 'voice' && message.attachmentUrl) {
    return (
      <>
        <audio src={message.attachmentUrl} controls />
        <div className="size">
          🎙 {message.durationMs ? `${Math.round(message.durationMs / 1000)}s` : 'voice note'}
        </div>
      </>
    );
  }

  return message.body;
}
