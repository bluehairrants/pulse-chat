import { useEffect, useMemo, useState } from 'react';
import { BUILT_IN_THEMES, THEME_VARS, themeById } from './themes.js';
import { getDeviceIdentity, isEncryptedBlobPresent } from './device.js';
import { api } from './api.js';

// Theme + profile + device settings. Themes are pure presentation.
export default function Settings({ user, onClose, onSave, onLogout, health }) {
  const [tab, setTab] = useState('themes');
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [themeId, setThemeId] = useState(user.theme || 'midnight');
  const [customThemes, setCustomThemes] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('pulse.customThemes') || '[]');
    } catch {
      return [];
    }
  });
  const [device, setDevice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [draft, setDraft] = useState(() => ({
    name: 'My theme',
    vars: { ...themeById('midnight').vars },
  }));

  useEffect(() => {
    let cancelled = false;
    getDeviceIdentity().then((identity) => {
      if (!cancelled) setDevice(identity);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const allThemes = useMemo(() => [...BUILT_IN_THEMES, ...customThemes], [customThemes]);

  function persistCustom(next) {
    setCustomThemes(next);
    localStorage.setItem('pulse.customThemes', JSON.stringify(next));
  }

  function saveDraft() {
    const id = `custom-${Date.now()}`;
    const next = [...customThemes, { id, name: draft.name.trim() || 'My theme', vars: { ...draft.vars } }];
    persistCustom(next);
    setThemeId(id);
    onSave({ theme: id, displayName, customThemes: next });
    setMessage('Theme saved and applied.');
  }

  function deleteCustom(id) {
    const next = customThemes.filter((t) => t.id !== id);
    persistCustom(next);
    if (themeId === id) {
      setThemeId('midnight');
      onSave({ theme: 'midnight', displayName, customThemes: next });
    }
  }

  async function saveProfile() {
    setSaving(true);
    setMessage(null);
    try {
      const patch = { displayName, theme: themeId };
      if (themeId.startsWith('custom-')) {
        const found = customThemes.find((t) => t.id === themeId);
        if (found) patch.customTheme = found;
      }
      const res = await api.updateMe(patch);
      onSave({ ...res.user, customThemes });
      setMessage('Saved.');
    } catch (err) {
      setMessage(err.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="modal">
        <h2>Settings</h2>

        <div className="tabs" role="tablist">
          {['themes', 'profile', 'device', 'system'].map((name) => (
            <button
              key={name}
              role="tab"
              className="tab"
              aria-selected={tab === name}
              onClick={() => setTab(name)}
            >
              {name[0].toUpperCase() + name.slice(1)}
            </button>
          ))}
        </div>

        {tab === 'themes' && (
          <section>
            <div className="settings-grid">
              {allThemes.map((theme) => (
                <button
                  key={theme.id}
                  className="swatch"
                  data-active={themeId === theme.id}
                  onClick={() => {
                    setThemeId(theme.id);
                    onSave({ theme: theme.id, customThemes });
                  }}
                  title={theme.name}
                >
                  <span className="preview" aria-hidden="true">
                    <i style={{ background: theme.vars['--bg'] }} />
                    <i style={{ background: theme.vars['--panel'] }} />
                    <i style={{ background: theme.vars['--accent'] }} />
                  </span>
                  <span>{theme.name}</span>
                </button>
              ))}
            </div>

            {customThemes.length > 0 && (
              <p className="hint">
                Custom themes:{' '}
                {customThemes.map((t) => (
                  <button key={t.id} className="chip" onClick={() => deleteCustom(t.id)}>
                    {t.name} ✕
                  </button>
                ))}
              </p>
            )}

            <h2 style={{ marginTop: '1rem' }}>Create a custom theme</h2>
            <div className="field">
              <label htmlFor="theme-name">Theme name</label>
              <input
                id="theme-name"
                className="input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            {THEME_VARS.map((key) => (
              <div className="field" key={key} style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
                <label style={{ flex: 1, marginBottom: 0 }} htmlFor={`var-${key}`}>
                  {key.replace('--', '')}
                </label>
                <input
                  id={`var-${key}`}
                  type="color"
                  value={normalizeHex(draft.vars[key])}
                  onChange={(e) => setDraft({ ...draft, vars: { ...draft.vars, [key]: e.target.value } })}
                  style={{ width: 48, height: 30, background: 'none', border: '1px solid var(--line)', borderRadius: 8 }}
                />
              </div>
            ))}
            <div className="row">
              <button className="btn primary" onClick={saveDraft}>
                Save theme
              </button>
            </div>
          </section>
        )}

        {tab === 'profile' && (
          <section>
            <div className="field">
              <label htmlFor="display-name">Display name</label>
              <input
                id="display-name"
                className="input"
                value={displayName}
                maxLength={40}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Username (your contact handle)</label>
              <input className="input" value={`@${user.username}`} readOnly />
            </div>
            <p className="hint">
              Share <strong>@{user.username}</strong> so someone can find you. Usernames are
              case-insensitive and must be unique.
            </p>
            <div className="row">
              <button className="btn primary" onClick={saveProfile} disabled={saving}>
                {saving ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </section>
        )}

        {tab === 'device' && (
          <section>
            <p className="hint">
              This browser holds a random device id, encrypted with AES-GCM. It is a private
              label for this device only — it is <strong>not</strong> a message key and messages
              are <strong>not</strong> end-to-end encrypted.
            </p>
            <div className="field">
              <label>Device fingerprint</label>
              <input className="input" readOnly value={device?.fingerprint || 'Generating…'} />
            </div>
            <div className="field">
              <label>Storage check</label>
              <input
                className="input"
                readOnly
                value={isEncryptedBlobPresent() ? 'Ciphertext present in localStorage' : 'No ciphertext stored'}
              />
            </div>
          </section>
        )}

        {tab === 'system' && (
          <section>
            <p className="hint">Live service status from <code>/api/health</code>.</p>
            <div className="notice">
              <div><strong>Database:</strong> {health?.database?.reachable ? 'reachable' : 'unreachable'}</div>
              <div><strong>Shared pub/sub (Redis):</strong> {health?.realtime?.sharedPubSub ? 'configured' : 'not configured — single instance only'}</div>
              <div><strong>File storage (Blob):</strong> {health?.storage?.blob ? 'configured' : 'not configured — files are stored inline'}</div>
              <div><strong>Region:</strong> {health?.runtime?.region || 'unknown'}</div>
            </div>
            <p className="hint">
              WebSocket connections are pinned to one function instance and reconnect when a
              function reaches its duration limit. Calls need two real browsers with camera and
              microphone permission, and a TURN server on restrictive networks.
            </p>
            <div className="row">
              <button className="btn danger" onClick={onLogout}>
                Log out
              </button>
            </div>
          </section>
        )}

        {message && <p className="hint">{message}</p>}

        <div className="row">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function normalizeHex(value) {
  if (typeof value !== 'string') return '#000000';
  const match = value.match(/^#([0-9a-f]{6})$/i);
  if (match) return value;
  const short = value.match(/^#([0-9a-f]{3})$/i);
  if (short) {
    const [r, g, b] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}
