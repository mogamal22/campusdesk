// Run with: npm test
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusdesk-'));
const dbPath = path.join(tmpDir, 'test.db');

let app;
let base;
let leadId;
let techId;

async function start(options = {}) {
  app = createApp({ dbPath, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
}

async function call(method, url, body, cookie) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function login(username, password = 'test-password-1') {
  const res = await call('POST', '/api/login', { username, password });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

const validTicket = {
  requester_name: 'Amira Samy',
  requester_email: 'Amira.Samy@Example.edu',
  category: 'wifi',
  priority: 'normal',
  subject: 'Wi-Fi drops in library',
  description: 'The Wi-Fi disconnects every few minutes on the second floor.',
};

const ticketCount = () => app.db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n;
const rowByRef = (ref) => app.db.prepare('SELECT * FROM tickets WHERE ref = ?').get(ref);

async function newTicket(overrides = {}) {
  const res = await call('POST', '/api/tickets', { ...validTicket, ...overrides });
  assert.equal(res.status, 201);
  return { ref: res.body.ticket.ref, id: rowByRef(res.body.ticket.ref).id };
}

before(async () => {
  await start();
  leadId = createUser(app.db, { username: 'lead', display_name: 'Lead Lee', role: 'lead', password: 'test-password-1' });
  techId = createUser(app.db, { username: 'tech', display_name: 'Tech Tom', role: 'technician', password: 'test-password-1' });
});

after(async () => {
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('J2 create a ticket', () => {
  test('valid submission returns 201 and stores a row plus history', async () => {
    const before = ticketCount();
    const res = await call('POST', '/api/tickets', validTicket);
    assert.equal(res.status, 201);
    assert.match(res.body.ticket.ref, /^HD-[A-Z0-9]{6}$/);
    assert.equal(ticketCount(), before + 1);

    const row = rowByRef(res.body.ticket.ref);
    assert.equal(row.status, 'open');
    assert.equal(row.requester_email, 'amira.samy@example.edu'); // normalised to lower case
    const history = app.db.prepare('SELECT action FROM ticket_history WHERE ticket_id = ?').all(row.id);
    assert.deepEqual(history.map((h) => h.action), ['created']);
  });

  test('invalid submissions return 400 with field errors and save nothing', async () => {
    const cases = [
      [{ requester_name: '' }, 'requester_name'],
      [{ requester_email: 'not-an-email' }, 'requester_email'],
      [{ category: 'coffee' }, 'category'],
      [{ priority: 'asap' }, 'priority'],
      [{ subject: 'abc' }, 'subject'],
      [{ description: 'too short' }, 'description'],
      [{ description: 'x'.repeat(1001) }, 'description'],
    ];
    const before = ticketCount();
    for (const [override, field] of cases) {
      const res = await call('POST', '/api/tickets', { ...validTicket, ...override });
      assert.equal(res.status, 400, `expected 400 for ${field}`);
      assert.ok(res.body.error.fields[field], `expected an error on ${field}`);
    }
    assert.equal(ticketCount(), before);
  });

  test('a requester cannot choose status or assignee when creating', async () => {
    const res = await call('POST', '/api/tickets', { ...validTicket, status: 'resolved', assignee_id: techId });
    assert.equal(res.status, 201);
    const row = rowByRef(res.body.ticket.ref);
    assert.equal(row.status, 'open');
    assert.equal(row.assignee_id, null);
  });

  test('SQL injection text is stored as plain text and the table survives', async () => {
    const evil = "Robert'); DROP TABLE tickets;--";
    const res = await call('POST', '/api/tickets', { ...validTicket, subject: evil });
    assert.equal(res.status, 201);
    assert.equal(rowByRef(res.body.ticket.ref).subject, evil);
    assert.ok(ticketCount() > 0);
  });

  test('wrong content type, bad JSON, and oversized bodies are rejected', async () => {
    let res = await fetch(base + '/api/tickets', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hi' });
    assert.equal(res.status, 415);
    res = await fetch(base + '/api/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    assert.equal(res.status, 400);
    res = await fetch(base + '/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validTicket, description: 'x'.repeat(20_000) }),
    });
    assert.equal(res.status, 413);
  });
});

describe('J1 browse, search and filter', () => {
  test('the technician queue requires login', async () => {
    assert.equal((await call('GET', '/api/tickets')).status, 401);
    assert.equal((await call('GET', '/api/tickets/1')).status, 401);
  });

  test('filters and search return only matching stored tickets', async () => {
    const cookie = await login('tech');
    const urgent = await newTicket({ priority: 'urgent', category: 'account', subject: 'Locked out of account' });

    let res = await call('GET', '/api/tickets?priority=urgent&category=account', undefined, cookie);
    assert.equal(res.status, 200);
    assert.ok(res.body.tickets.length >= 1);
    assert.ok(res.body.tickets.every((t) => t.priority === 'urgent' && t.category === 'account'));
    assert.ok(res.body.tickets.some((t) => t.ref === urgent.ref));

    res = await call('GET', '/api/tickets?q=locked+out', undefined, cookie);
    assert.ok(res.body.tickets.some((t) => t.ref === urgent.ref));
  });

  test('invalid filter values return 400', async () => {
    const cookie = await login('tech');
    const res = await call('GET', '/api/tickets?status=banana', undefined, cookie);
    assert.equal(res.status, 400);
    assert.ok(res.body.error.fields.status);
  });

  test('% in a search is literal, not a wildcard', async () => {
    const cookie = await login('tech');
    const res = await call('GET', '/api/tickets?q=%25', undefined, cookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.tickets.length, 0);
  });

  test('requester lookup needs the matching email and hides private fields', async () => {
    const { ref } = await newTicket({ requester_email: 'owner@example.edu' });
    let res = await call('GET', `/api/lookup?ref=${ref}&email=owner@example.edu`);
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket.ref, ref);
    assert.equal(res.body.ticket.requester_email, undefined);
    assert.equal(res.body.ticket.description, undefined);

    res = await call('GET', `/api/lookup?ref=${ref}&email=someone.else@example.edu`);
    assert.equal(res.status, 404);
    res = await call('GET', `/api/lookup?ref=HD-ZZZZZZ&email=owner@example.edu`);
    assert.equal(res.status, 404);
    res = await call('GET', `/api/lookup?ref=bad&email=nope`);
    assert.equal(res.status, 400);
  });
});

describe('J3 review and update', () => {
  test('no login gives 401 and the stored ticket is unchanged', async () => {
    const { id } = await newTicket();
    const res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' });
    assert.equal(res.status, 401);
    assert.equal(app.db.prepare('SELECT status FROM tickets WHERE id = ?').get(id).status, 'open');
  });

  test('lead assigns, then the technician moves it open -> in_progress -> resolved and history records it', async () => {
    const techCookie = await login('tech');
    const leadCookie = await login('lead');
    const { id } = await newTicket();

    let res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId }, leadCookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket.assignee_name, 'Tech Tom');

    res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' }, techCookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket.status, 'in_progress');

    res = await call('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution_note: 'Replaced the access point.' }, techCookie);
    assert.equal(res.status, 200);

    const row = app.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
    assert.equal(row.status, 'resolved');
    assert.equal(row.resolution_note, 'Replaced the access point.');
    assert.deepEqual(res.body.history.map((h) => h.action), ['created', 'assigned', 'status_changed', 'status_changed']);
  });

  test('ACCESS RULE: only the lead can assign, reassign, or unassign', async () => {
    const techCookie = await login('tech');
    const leadCookie = await login('lead');
    const { id } = await newTicket();

    // technician: 403 and nothing changes
    let res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId }, techCookie);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'forbidden');
    assert.equal(app.db.prepare('SELECT assignee_id FROM tickets WHERE id = ?').get(id).assignee_id, null);

    // not logged in: 401
    assert.equal((await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId })).status, 401);

    // lead: can assign, reassign, and unassign
    res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId }, leadCookie);
    assert.equal(res.status, 200);
    res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: leadId }, leadCookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.ticket.assignee_name, 'Lead Lee');
    res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: null }, leadCookie);
    assert.equal(res.status, 200);
    assert.equal(app.db.prepare('SELECT assignee_id FROM tickets WHERE id = ?').get(id).assignee_id, null);
  });

  test('ACCESS RULE: a technician cannot take over or drop an assigned ticket, but can still change its status', async () => {
    const techCookie = await login('tech');
    const leadCookie = await login('lead');
    const { id } = await newTicket();
    await call('PATCH', `/api/tickets/${id}`, { assignee_id: leadId }, leadCookie);

    let res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: null }, techCookie);
    assert.equal(res.status, 403);
    res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId }, techCookie);
    assert.equal(res.status, 403);
    assert.equal(app.db.prepare('SELECT assignee_id FROM tickets WHERE id = ?').get(id).assignee_id, leadId);

    // sending the assignee that is already set is not a change, so it is allowed
    res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress', assignee_id: leadId }, techCookie);
    assert.equal(res.status, 200);
  });

  test('BUSINESS RULE: cannot skip from open straight to resolved', async () => {
    const cookie = await login('tech');
    const { id } = await newTicket();
    const res = await call('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution_note: 'Fixed it somehow.' }, cookie);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'invalid_transition');
    assert.equal(app.db.prepare('SELECT status FROM tickets WHERE id = ?').get(id).status, 'open');
  });

  test('BUSINESS RULE: cannot resolve without a resolution note', async () => {
    const cookie = await login('tech');
    const { id } = await newTicket();
    await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' }, cookie);
    const res = await call('PATCH', `/api/tickets/${id}`, { status: 'resolved' }, cookie);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'resolution_note_required');
    const row = app.db.prepare('SELECT status, resolution_note FROM tickets WHERE id = ?').get(id);
    assert.equal(row.status, 'in_progress');
    assert.equal(row.resolution_note, null);
  });

  test('BUSINESS RULE: an urgent ticket needs an assignee before work starts (only the lead can supply one)', async () => {
    const techCookie = await login('tech');
    const leadCookie = await login('lead');
    const { id } = await newTicket({ priority: 'urgent' });

    let res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' }, techCookie);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'urgent_needs_assignee');
    assert.equal(app.db.prepare('SELECT status FROM tickets WHERE id = ?').get(id).status, 'open');

    res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress', assignee_id: techId }, techCookie);
    assert.equal(res.status, 403); // technician cannot assign

    res = await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress', assignee_id: techId }, leadCookie);
    assert.equal(res.status, 200);
  });

  test('a resolved ticket is locked', async () => {
    const cookie = await login('lead');
    const { id } = await newTicket();
    await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' }, cookie);
    await call('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution_note: 'Cleared the queue.' }, cookie);
    const res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: techId }, cookie);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ticket_locked');
  });

  test('unknown fields, bad assignees, and empty updates are rejected', async () => {
    const cookie = await login('lead');
    const { id } = await newTicket();
    let res = await call('PATCH', `/api/tickets/${id}`, { priority: 'low' }, cookie);
    assert.equal(res.status, 400);
    res = await call('PATCH', `/api/tickets/${id}`, { assignee_id: 9999 }, cookie);
    assert.equal(res.status, 400);
    res = await call('PATCH', `/api/tickets/${id}`, { status: 'open' }, cookie);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'no_changes');
    res = await call('PATCH', `/api/tickets/999999`, { status: 'in_progress' }, cookie);
    assert.equal(res.status, 404);
  });

  test('delete: technician gets 403, lead needs a resolved ticket, then 204', async () => {
    const techCookie = await login('tech');
    const leadCookie = await login('lead');
    const { id } = await newTicket();

    assert.equal((await call('DELETE', `/api/tickets/${id}`, undefined)).status, 401);
    assert.equal((await call('DELETE', `/api/tickets/${id}`, undefined, techCookie)).status, 403);
    assert.equal((await call('DELETE', `/api/tickets/${id}`, undefined, leadCookie)).status, 409);

    await call('PATCH', `/api/tickets/${id}`, { status: 'in_progress' }, leadCookie);
    await call('PATCH', `/api/tickets/${id}`, { status: 'resolved', resolution_note: 'Done and verified.' }, leadCookie);
    assert.equal((await call('DELETE', `/api/tickets/${id}`, undefined, leadCookie)).status, 204);
    assert.equal(app.db.prepare('SELECT 1 FROM tickets WHERE id = ?').get(id), undefined);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM ticket_history WHERE ticket_id = ?').get(id).n, 0);
  });
});

describe('login and sessions', () => {
  test('wrong credentials return 401 and the cookie is HttpOnly + SameSite=Strict', async () => {
    let res = await call('POST', '/api/login', { username: 'tech', password: 'wrong' });
    assert.equal(res.status, 401);
    res = await call('POST', '/api/login', { username: 'tech', password: 'test-password-1' });
    assert.equal(res.status, 200);
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
  });

  test('passwords are stored hashed, never in plain text', () => {
    const row = app.db.prepare('SELECT password_hash FROM users WHERE username = ?').get('tech');
    assert.ok(!row.password_hash.includes('test-password-1'));
    assert.match(row.password_hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  });

  test('repeated failed logins are blocked with 429', async () => {
    let last;
    for (let i = 0; i < 6; i++) last = await call('POST', '/api/login', { username: 'lockme', password: 'nope' });
    assert.equal(last.status, 429);
  });

  test('logout ends the session', async () => {
    const cookie = await login('tech');
    assert.equal((await call('GET', '/api/me', undefined, cookie)).body.user.username, 'tech');
    assert.equal((await call('POST', '/api/logout', undefined, cookie)).status, 204);
    assert.equal((await call('GET', '/api/me', undefined, cookie)).body.user, null);
  });
});

describe('security checks', () => {
  test('responses carry security headers', async () => {
    const res = await fetch(base + '/api/me');
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  test('path traversal cannot read files outside public/', async () => {
    const status = await new Promise((resolve, reject) => {
      const port = app.server.address().port;
      http
        .get({ host: '127.0.0.1', port, path: '/..%2f..%2fpackage.json' }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    assert.equal(status, 404);
  });

  test('unknown API routes give 404 and wrong methods give 405', async () => {
    assert.equal((await call('GET', '/api/nope')).status, 404);
    assert.equal((await call('PUT', '/api/tickets')).status, 405);
  });
});

describe('persistence', () => {
  test('a ticket and a login session survive a server restart', async () => {
    const cookie = await login('tech');
    const { ref, id } = await newTicket({ subject: 'Survives restart' });

    await app.close();
    await start(); // same database file

    const list = await call('GET', '/api/tickets?q=Survives+restart', undefined, cookie);
    assert.equal(list.status, 200);
    assert.ok(list.body.tickets.some((t) => t.ref === ref));
    assert.equal(rowByRef(ref).id, id);
  });
});
