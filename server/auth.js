// Pulse Chat — password hashing + JWT session tokens.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const ITERATIONS = 120000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(String(password), salt, ITERATIONS, 32, 'sha256').toString('hex');
  return `pbkdf2$${ITERATIONS}$${salt}$${derived}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, iter, salt, expected] = String(stored).split('$');
    if (scheme !== 'pbkdf2') return false;
    const derived = crypto
      .pbkdf2Sync(String(password), salt, Number(iter), 32, 'sha256')
      .toString('hex');
    const a = Buffer.from(derived, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('jwt_secret_missing');
  return value;
}

export function signToken(user) {
  return jwt.sign({ sub: String(user.id), username: user.username }, secret(), {
    expiresIn: '30d',
  });
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, secret());
    return { id: Number(payload.sub), username: payload.username };
  } catch {
    return null;
  }
}

export function tokenFromRequest(req) {
  const header = req.headers?.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  const cookie = req.headers?.cookie || '';
  const match = cookie.match(/(?:^|;\s*)pc_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function requireUser(req, res) {
  const token = tokenFromRequest(req);
  const user = token ? verifyToken(token) : null;
  if (!user) {
    res.status(401).json({ error: 'unauthorized' });
    return null;
  }
  return user;
}
