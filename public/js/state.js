// Explicit application state. Change it only with setState(); the views re-render from it.
import { NEXT_STATUS } from './labels.js';

export const state = {
  view: 'submit', // 'submit' | 'lookup' | 'queue'
  user: null, // logged-in technician or null
  technicians: [],

  submit: { sending: false, done: false, ref: '', errors: {}, message: '' },
  lookup: { sending: false, errors: {}, message: '', ticket: null },
  login: { sending: false, message: '' },

  filters: { q: '', status: '', priority: '', category: '' },
  tickets: [],
  listState: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  listMessage: '',

  selectedId: null,
  detail: null, // { ticket, history }
  detailError: '',
  detailFieldErrors: {},
  saving: false,
  draft: { status: '', assignee_id: '', resolution_note: '' }, // edited form values (not re-rendered per keystroke)
};

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
export function setState(patch) {
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(state));
}

// ---- derived data (computed from state, never stored) ----
export function countByStatus(tickets) {
  const counts = { open: 0, in_progress: 0, resolved: 0 };
  for (const t of tickets) counts[t.status] += 1;
  return counts;
}

export function statusChoices(ticket) {
  return [ticket.status, ...NEXT_STATUS[ticket.status]];
}

export function hasActiveFilters(filters) {
  return Object.values(filters).some(Boolean);
}
