// All server-side validation lives here. Nothing is saved unless these checks pass.

export const CATEGORIES = ['wifi', 'account', 'printing', 'software', 'hardware', 'other'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const STATUSES = ['open', 'in_progress', 'resolved'];

// Business rule: a ticket only moves forward, one step at a time.
export const TRANSITIONS = {
  open: ['in_progress'],
  in_progress: ['resolved'],
  resolved: [],
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REF_RE = /^HD-[A-Z0-9]{6}$/;

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const clean = (x) => (typeof x === 'string' ? x.trim() : '');

function checkLength(errors, field, value, min, max, label) {
  if (value.length < min) errors[field] = `${label} must be at least ${min} characters.`;
  else if (value.length > max) errors[field] = `${label} must be at most ${max} characters.`;
}

// J2: new ticket from a requester.
export function validateNewTicket(input) {
  if (!isObject(input)) return { errors: { _body: 'Send a JSON object.' }, data: null };
  const errors = {};
  const data = {
    requester_name: clean(input.requester_name),
    requester_email: clean(input.requester_email).toLowerCase(),
    category: clean(input.category),
    priority: clean(input.priority),
    subject: clean(input.subject),
    description: clean(input.description),
  };

  checkLength(errors, 'requester_name', data.requester_name, 2, 80, 'Name');
  if (!data.requester_email) errors.requester_email = 'Email is required.';
  else if (data.requester_email.length > 254 || !EMAIL_RE.test(data.requester_email))
    errors.requester_email = 'Enter a valid email address.';
  if (!CATEGORIES.includes(data.category)) errors.category = `Category must be one of: ${CATEGORIES.join(', ')}.`;
  if (!PRIORITIES.includes(data.priority)) errors.priority = `Priority must be one of: ${PRIORITIES.join(', ')}.`;
  checkLength(errors, 'subject', data.subject, 5, 100, 'Subject');
  checkLength(errors, 'description', data.description, 20, 1000, 'Description');

  return { errors, data };
}

// J1: filters on the ticket list (query string).
export function validateFilters(params) {
  const errors = {};
  const filters = {};
  const q = (params.get('q') ?? '').trim();
  if (q.length > 100) errors.q = 'Search text must be at most 100 characters.';
  else if (q) filters.q = q;

  for (const [key, allowed] of [
    ['status', STATUSES],
    ['priority', PRIORITIES],
    ['category', CATEGORIES],
  ]) {
    const value = params.get(key);
    if (value === null || value === '') continue;
    if (!allowed.includes(value)) errors[key] = `${key} must be one of: ${allowed.join(', ')}.`;
    else filters[key] = value;
  }
  return { errors, filters };
}

// J1: requester looks up their own ticket.
export function validateLookup(params) {
  const errors = {};
  const ref = (params.get('ref') ?? '').trim().toUpperCase();
  const email = (params.get('email') ?? '').trim().toLowerCase();
  if (!REF_RE.test(ref)) errors.ref = 'Enter the reference from your confirmation, like HD-7K3F9Q.';
  if (!email || !EMAIL_RE.test(email)) errors.email = 'Enter the email you used when you reported the problem.';
  return { errors, ref, email };
}

// J3: technician update. Only these keys are accepted.
export function validatePatch(input) {
  if (!isObject(input)) return { errors: { _body: 'Send a JSON object.' }, data: null };
  const errors = {};
  const data = {};
  const allowed = ['status', 'assignee_id', 'resolution_note'];

  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) errors[key] = 'This field cannot be changed.';
  }
  if ('status' in input) {
    if (!STATUSES.includes(input.status)) errors.status = `Status must be one of: ${STATUSES.join(', ')}.`;
    else data.status = input.status;
  }
  if ('assignee_id' in input) {
    if (input.assignee_id === null) data.assignee_id = null;
    else if (!Number.isInteger(input.assignee_id) || input.assignee_id < 1)
      errors.assignee_id = 'Assignee must be a technician id or null.';
    else data.assignee_id = input.assignee_id;
  }
  if ('resolution_note' in input) {
    const note = clean(input.resolution_note);
    if (typeof input.resolution_note !== 'string' || note.length < 5 || note.length > 1000)
      errors.resolution_note = 'Resolution note must be 5 to 1000 characters.';
    else data.resolution_note = note;
  }
  return { errors, data };
}

export function parseId(text) {
  return /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : null;
}

// Escapes % and _ so a search for "100%" is a literal search, not a wildcard.
export function likePattern(text) {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
