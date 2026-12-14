// The HTTP server: routing, request parsing, access rules, business rules, and static files.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, transaction } from './db.js';
import * as v from './validation.js';
import * as auth from './auth.js';
import * as tickets from './tickets.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

const MAX_BODY_BYTES = 10_000;

class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

function send(res, status, body, extraHeaders = {}) {
  const headers = { ...SECURITY_HEADERS, ...extraHeaders };
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  headers['Content-Type'] = 'application/json; charset=utf-8';
  headers['Cache-Control'] = 'no-store';
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function sendError(res, err) {
  send(res, err.status, { error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) } });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
      req.resume();
      return reject(new HttpError(415, 'unsupported_media_type', 'Send the request as application/json.'));
    }
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooBig = true; // keep draining, stop storing
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return reject(new HttpError(413, 'payload_too_large', 'The request body is too large.'));
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'invalid_json', 'The request body is not valid JSON.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'bad_request', 'The request could not be read.')));
  });
}

export function createApp({
  dbPath,
  publicDir = fileURLToPath(new URL('../public/', import.meta.url)),
  loginMaxAttempts = 5,
  loginWindowMs = 15 * 60 * 1000,
  secureCookies = false,
}) {
  const db = openDb(dbPath);
  const limiter = auth.createLoginLimiter(loginMaxAttempts, loginWindowMs);
  const root = path.resolve(publicDir);

  const cookieFlags = `HttpOnly; SameSite=Strict; Path=/${secureCookies ? '; Secure' : ''}`;

  // ---- access helpers ----
  const requireUser = (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'unauthenticated', 'Log in as a technician to do this.');
    return ctx.user;
  };
  const requireLead = (ctx) => {
    const user = requireUser(ctx);
    if (user.role !== 'lead') throw new HttpError(403, 'forbidden', 'Only a lead technician can do this.');
    return user;
  };

  // ---- routes ----
  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, regex: new RegExp(`^${pattern}$`), handler });

  route('POST', '/api/login', async (ctx) => {
    const body = await readJson(ctx.req);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username || !password || username.length > 60 || password.length > 200)
      throw new HttpError(400, 'validation_failed', 'Enter a username and password.');

    const key = `${ctx.req.socket.remoteAddress}|${username.toLowerCase()}`;
    if (limiter.isBlocked(key))
      throw new HttpError(429, 'too_many_attempts', 'Too many failed logins. Wait a few minutes and try again.');

    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    const ok = auth.verifyPassword(password, row ? row.password_hash : auth.DUMMY_HASH) && row;
    if (!ok) {
      limiter.recordFailure(key);
      throw new HttpError(401, 'invalid_credentials', 'Wrong username or password.');
    }
    limiter.reset(key);
    const token = auth.createSession(db, row.id);
    const maxAge = Math.floor(auth.SESSION_TTL_MS / 1000);
    send(
      ctx.res,
      200,
      { user: { id: row.id, username: row.username, display_name: row.display_name, role: row.role } },
      { 'Set-Cookie': `sid=${token}; ${cookieFlags}; Max-Age=${maxAge}` },
    );
  });

  route('POST', '/api/logout', async (ctx) => {
    auth.deleteSession(db, ctx.token);
    send(ctx.res, 204, undefined, { 'Set-Cookie': `sid=; ${cookieFlags}; Max-Age=0` });
  });

  route('GET', '/api/me', async (ctx) => {
    send(ctx.res, 200, { user: ctx.user });
  });

  route('GET', '/api/technicians', async (ctx) => {
    requireUser(ctx);
    send(ctx.res, 200, { technicians: db.prepare('SELECT id, display_name FROM users ORDER BY display_name').all() });
  });

  // J1 (technician): browse, search and filter the queue.
  route('GET', '/api/tickets', async (ctx) => {
    requireUser(ctx);
    const { errors, filters } = v.validateFilters(ctx.url.searchParams);
    if (Object.keys(errors).length) throw new HttpError(400, 'validation_failed', 'Check the filters.', errors);
    send(ctx.res, 200, { tickets: tickets.listTickets(db, filters) });
  });

  // J1 (requester): look up one ticket with its reference and email.
  route('GET', '/api/lookup', async (ctx) => {
    const { errors, ref, email } = v.validateLookup(ctx.url.searchParams);
    if (Object.keys(errors).length) throw new HttpError(400, 'validation_failed', 'Check the details.', errors);
    const t = tickets.getTicketByRef(db, ref);
    // Same answer for "no such ticket" and "wrong email" so references cannot be guessed.
    if (!t || t.requester_email !== email)
      throw new HttpError(404, 'not_found', 'No ticket matches that reference and email.');
    send(ctx.res, 200, {
      ticket: {
        ref: t.ref,
        subject: t.subject,
        category: t.category,
        priority: t.priority,
        status: t.status,
        assignee_name: t.assignee_name,
        resolution_note: t.resolution_note,
        created_at: t.created_at,
        updated_at: t.updated_at,
      },
    });
  });

  // J2: create a ticket (no login needed).
  route('POST', '/api/tickets', async (ctx) => {
    const body = await readJson(ctx.req);
    const { errors, data } = v.validateNewTicket(body);
    if (Object.keys(errors).length) throw new HttpError(400, 'validation_failed', 'Fix the highlighted fields.', errors);
    const ticket = tickets.createTicket(db, data);
    send(ctx.res, 201, { ticket: { ref: ticket.ref, status: ticket.status, subject: ticket.subject } }, { Location: `/api/lookup` });
  });

  route('GET', '/api/tickets/(\\d+)', async (ctx, idText) => {
    requireUser(ctx);
    const id = v.parseId(idText);
    const ticket = id && tickets.getTicket(db, id);
    if (!ticket) throw new HttpError(404, 'not_found', 'Ticket not found.');
    send(ctx.res, 200, { ticket, history: tickets.getHistory(db, id) });
  });

  // J3: technician updates status, assignee, resolution note.
  route('PATCH', '/api/tickets/(\\d+)', async (ctx, idText) => {
    const user = requireUser(ctx);
    const id = v.parseId(idText);
    const body = await readJson(ctx.req);
    const { errors, data } = v.validatePatch(body);
    if (Object.keys(errors).length) throw new HttpError(400, 'validation_failed', 'Check the update.', errors);

    const current = id && tickets.getTicket(db, id);
    if (!current) throw new HttpError(404, 'not_found', 'Ticket not found.');

    // ---- access rule: only the lead assigns, reassigns, or unassigns tickets ----
    if ('assignee_id' in data && data.assignee_id !== current.assignee_id && user.role !== 'lead')
      throw new HttpError(403, 'forbidden', 'Only the lead can assign tickets.', {
        assignee_id: 'Ask the lead to assign this ticket.',
      });

    // ---- business rules ----
    if (current.status === 'resolved')
      throw new HttpError(409, 'ticket_locked', 'A resolved ticket cannot be changed.');

    const newStatus = data.status ?? current.status;
    const statusChanges = newStatus !== current.status;
    const newAssignee = 'assignee_id' in data ? data.assignee_id : current.assignee_id;
    const assigneeChanges = newAssignee !== current.assignee_id;

    if (newAssignee !== null && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(newAssignee))
      throw new HttpError(400, 'validation_failed', 'Check the update.', { assignee_id: 'No technician has that id.' });

    if (statusChanges && !v.TRANSITIONS[current.status].includes(newStatus))
      throw new HttpError(409, 'invalid_transition', `A ticket cannot go from ${current.status} to ${newStatus}.`, {
        status: `Allowed next status: ${v.TRANSITIONS[current.status].join(', ') || 'none'}.`,
      });

    if (newStatus === 'in_progress' && current.priority === 'urgent' && newAssignee === null)
      throw new HttpError(409, 'urgent_needs_assignee', 'An urgent ticket needs an assignee before work starts. Ask the lead to assign it.', {
        assignee_id: 'The lead must assign a technician first.',
      });

    if ('resolution_note' in data && newStatus !== 'resolved')
      throw new HttpError(400, 'validation_failed', 'Check the update.', {
        resolution_note: 'A resolution note can only be added when resolving the ticket.',
      });

    if (newStatus === 'resolved' && statusChanges && !data.resolution_note)
      throw new HttpError(409, 'resolution_note_required', 'A ticket cannot be resolved without a resolution note.', {
        resolution_note: 'Describe how the problem was fixed.',
      });

    if (!statusChanges && !assigneeChanges)
      throw new HttpError(400, 'no_changes', 'Nothing to update: the values are the same as before.');

    // ---- save (all or nothing) ----
    transaction(db, () => {
      db.prepare(
        `UPDATE tickets SET status = ?, assignee_id = ?, resolution_note = COALESCE(?, resolution_note),
         updated_at = datetime('now') WHERE id = ?`,
      ).run(newStatus, newAssignee, data.resolution_note ?? null, id);

      if (assigneeChanges) {
        const name = newAssignee === null ? 'unassigned' : db.prepare('SELECT display_name FROM users WHERE id = ?').get(newAssignee).display_name;
        db.prepare(`INSERT INTO ticket_history (ticket_id, actor_id, action, note) VALUES (?, ?, 'assigned', ?)`).run(id, user.id, name);
      }
      if (statusChanges) {
        db.prepare(
          `INSERT INTO ticket_history (ticket_id, actor_id, action, from_status, to_status, note)
           VALUES (?, ?, 'status_changed', ?, ?, ?)`,
        ).run(id, user.id, current.status, newStatus, data.resolution_note ?? null);
      }
    });

    send(ctx.res, 200, { ticket: tickets.getTicket(db, id), history: tickets.getHistory(db, id) });
  });

  // Delete: lead technicians only, and only for resolved tickets.
  route('DELETE', '/api/tickets/(\\d+)', async (ctx, idText) => {
    requireLead(ctx);
    const id = v.parseId(idText);
    const ticket = id && tickets.getTicket(db, id);
    if (!ticket) throw new HttpError(404, 'not_found', 'Ticket not found.');
    if (ticket.status !== 'resolved')
      throw new HttpError(409, 'not_resolved', 'Only resolved tickets can be deleted.');
    tickets.deleteTicket(db, id);
    send(ctx.res, 204);
  });

  // ---- static files ----
  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'bad_request', 'Bad path.');
    }
    if (rel.includes('\0')) throw new HttpError(400, 'bad_request', 'Bad path.');
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) throw new HttpError(404, 'not_found', 'Not found.');
    let content;
    try {
      content = fs.readFileSync(file);
    } catch {
      throw new HttpError(404, 'not_found', 'Not found.');
    }
    const type = MIME[path.extname(file)];
    if (!type) throw new HttpError(404, 'not_found', 'Not found.');
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : content);
  }

  // ---- request handler ----
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);

      const matches = routes
        .map((r) => ({ r, m: url.pathname.match(r.regex) }))
        .filter((x) => x.m);
      if (!matches.length) throw new HttpError(404, 'not_found', 'No such API route.');
      const hit = matches.find((x) => x.r.method === req.method);
      if (!hit) {
        res.setHeader('Allow', matches.map((x) => x.r.method).join(', '));
        throw new HttpError(405, 'method_not_allowed', 'That method is not allowed here.');
      }

      const token = auth.parseCookies(req.headers.cookie).sid;
      const ctx = { req, res, url, token, user: auth.findSessionUser(db, token) };
      await hit.r.handler(ctx, ...hit.m.slice(1));
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err);
      console.error('Unexpected error:', err);
      sendError(res, new HttpError(500, 'server_error', 'Something went wrong on the server.'));
    }
  });

  return {
    server,
    db,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}
