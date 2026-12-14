// Creates the technician accounts and a few sample tickets (safe to run more than once).
// Passwords are never stored in the repository: set SEED_PASSWORD, or a random one is printed once.
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb } from '../src/db.js';
import { createUser } from '../src/auth.js';
import { createTicket } from '../src/tickets.js';

const dbPath = process.env.DB_PATH || path.join('data', 'helpdesk.db');
const db = openDb(dbPath);

const accounts = [
  { username: 'lead', display_name: 'Dr.Ahmed Ayoub', role: 'lead' },
  { username: 'tech1', display_name: 'Mostafa', role: 'technician' },
  { username: 'tech2', display_name: 'Fares', role: 'technician' },
];

console.log(`Database: ${dbPath}`);
for (const account of accounts) {
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(account.username)) {
    console.log(`  ${account.username}: already exists, left unchanged`);
    continue;
  }
  const password = process.env.SEED_PASSWORD || randomBytes(6).toString('base64url');
  createUser(db, { ...account, password });
  console.log(`  ${account.username} (${account.role}) password: ${password}`);
}

if (db.prepare('SELECT COUNT(*) AS n FROM tickets').get().n === 0) {
  const samples = [
    ['Amr Yehia', 'amr.yehia@example.edu', 'wifi', 'high', 'Wi-Fi drops in library', 'The campus Wi-Fi disconnects every few minutes on the second floor of the library, so I cannot finish online quizzes.'],
    ['Omar Alaa', 'omar.alaa@example.edu', 'account', 'urgent', 'Locked out before exam', 'My student account is locked after a password reset and I have an online exam starting this afternoon.'],
    ['Youssef Nabih', 'youssef.nabih@example.edu', 'printing', 'normal', 'Lab printer prints blank pages', 'The printer in lab B12 prints blank pages for every job I send, even from different computers.'],
    ['Mohamed Raed', 'mohamed.raed@example.edu', 'software', 'low', 'Need MATLAB on lab PC', 'Please install MATLAB on the shared computer in room C3, it is required for the signals course.'],
  ];
  for (const [requester_name, requester_email, category, priority, subject, description] of samples)
    createTicket(db, { requester_name, requester_email, category, priority, subject, description });
  console.log('  added 4 sample tickets');
}
db.close();
