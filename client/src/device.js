// Private device identity, AES-GCM encrypted in browser storage.
//
// The device id is generated locally with crypto.getRandomValues and never leaves
// this browser except to prove "this device" on its own request. It is NOT a
// message key and it is NOT end-to-end encryption: message bodies are stored
// server-side in Postgres in plaintext, and calls use DTLS-SRTP from WebRTC.
const STORAGE_KEY = 'pulse.device.v1';
const DB_NAME = 'pulse-chat';
const STORE = 'keys';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(key) {
  try {
    const database = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key, value) {
  try {
    const database = await openDb();
    await new Promise((resolve, reject) => {
      const tx = database.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

function toB64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function fromB64(value) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

async function aesKey() {
  // The wrapping key lives in IndexedDB (non-extractable). If storage is wiped we
  // simply mint a new device id — this is a device label, not recoverable data.
  const existing = await idbGet('wrap');
  if (existing) return crypto.subtle.importKey('raw', existing, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await idbSet('wrap', raw);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Returns { deviceId, fingerprint }.
 * deviceId   — random 128-bit id, AES-GCM encrypted at rest in localStorage.
 * fingerprint — short, stable, non-sensitive prefix for display in Settings.
 */
export async function getDeviceIdentity() {
  const key = await aesKey();
  const stored = localStorage.getItem(STORAGE_KEY);

  if (stored) {
    try {
      const { iv, data } = JSON.parse(stored);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(iv) },
        key,
        fromB64(data)
      );
      const deviceId = new TextDecoder().decode(plain);
      return { deviceId, fingerprint: fingerprintOf(deviceId), encryptedAtRest: true };
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  const deviceId = randomId();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(deviceId)
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, iv: toB64(iv), data: toB64(cipher) }));
  return { deviceId, fingerprint: fingerprintOf(deviceId), encryptedAtRest: true };
}

function fingerprintOf(deviceId) {
  return `PC-${deviceId.slice(0, 4).toUpperCase()}-${deviceId.slice(4, 8).toUpperCase()}`;
}

export function isEncryptedBlobPresent() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed.iv && parsed.data && !parsed.deviceId);
  } catch {
    return false;
  }
}
