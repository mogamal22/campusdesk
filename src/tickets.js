// Database operations for tickets. Every query uses ? placeholders (no string-built SQL
// from user input; the only text added to SQL is fixed column names from a hard-coded list).
import { randomInt } from 'node:crypto';
import { transaction } from './db.js';
import { likePattern } from './validation.js';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid mix-ups

const SELECT_TICKET = `
  SELECT t.id, t.ref, t.subject, t.requester_name, t.requester_email, t.category, t.priority,
         t.description, t.status, t.assignee_id, u.display_name AS assignee_name,
         t.resolution_note, t.created_at, t.updated_at
  FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id`;

function generateRef(db) {
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
    const ref = `HD-${code}`;
    if (!db.prepare('SELECT 1 FROM tickets WHERE ref = ?').get(ref)) return ref;
  }
  throw new Error('Could not generate a unique reference');
}

export function createTicket(db, data) {
  return transaction(db, () => {
    const ref = generateRef(db);
    const result = db
      .prepare(
        `INSERT INTO tickets (ref, subject, requester_name, requester_email, category, priority, description)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(ref, data.subject, data.requester_name, data.requester_email, data.category, data.priority, data.description);
    const id = Number(result.lastInsertRowid);
    db.prepare(`INSERT INTO ticket_history (ticket_id, actor_id, action, to_status) VALUES (?, NULL, 'created', 'open')`).run(id);
    return getTicket(db, id);
  });
}

export function getTicket(db, id) {
  return db.prepare(`${SELECT_TICKET} WHERE t.id = ?`).get(id) ?? null;
}

export function getTicketByRef(db, ref) {
  return db.prepare(`${SELECT_TICKET} WHERE t.ref = ?`).get(ref) ?? null;
}

export function listTickets(db, filters) {
  const where = [];
  const args = [];
  for (const key of ['status', 'priority', 'category']) {
    if (filters[key]) {
      where.push(`t.${key} = ?`); // key comes from the hard-coded list above, never from the request
      args.push(filters[key]);
    }
  }
  if (filters.q) {
    const like = likePattern(filters.q);
    where.push(
      `(t.subject LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.ref LIKE ? ESCAPE '\\' OR t.requester_name LIKE ? ESCAPE '\\')`,
    );
    args.push(like, like, like, like);
  }
  const sql = `${SELECT_TICKET} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT 200`;
  return db.prepare(sql).all(...args);
}

export function getHistory(db, ticketId) {
  return db
    .prepare(
      `SELECT h.id, h.action, h.from_status, h.to_status, h.note, h.created_at, u.display_name AS actor_name
       FROM ticket_history h LEFT JOIN users u ON u.id = h.actor_id
       WHERE h.ticket_id = ? ORDER BY h.id`,
    )
    .all(ticketId);
}

export function deleteTicket(db, id) {
  return db.prepare('DELETE FROM tickets WHERE id = ?').run(id).changes;
}
