// Password hashing, sessions, and the login rate limiter.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(':');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

// Used so a wrong username takes about as long as a wrong password.
export const DUMMY_HASH = hashPassword('not-a-real-password');

export function createUser(db, { username, display_name, role, password }) {
  const result = db
    .prepare('INSERT INTO users (username, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
    .run(username, display_name, role, hashPassword(password));
  return Number(result.lastInsertRowid);
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// The browser gets the random token; the database only stores its hash.
export function createSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    sha256(token),
    userId,
    Date.now() + SESSION_TTL_MS,
  );
  return token;
}

export function findSessionUser(db, token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .get(sha256(token));
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    deleteSession(db, token);
    return null;
  }
  return { id: row.id, username: row.username, display_name: row.display_name, role: row.role };
}

export function deleteSession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Limits failed logins per (ip + username) so passwords cannot be guessed quickly.
export function createLoginLimiter(maxAttempts, windowMs) {
  const attempts = new Map();
  return {
    isBlocked(key) {
      const entry = attempts.get(key);
      if (!entry) return false;
      if (entry.resetAt < Date.now()) {
        attempts.delete(key);
        return false;
      }
      return entry.count >= maxAttempts;
    },
    recordFailure(key) {
      const entry = attempts.get(key);
      if (!entry || entry.resetAt < Date.now()) attempts.set(key, { count: 1, resetAt: Date.now() + windowMs });
      else entry.count += 1;
    },
    reset(key) {
      attempts.delete(key);
    },
  };
}
