// Rendering: turns the current state into what is on screen. No network calls here.
import { h, frag } from './dom.js';
import { countByStatus, hasActiveFilters, statusChoices } from './state.js';
import { CATEGORY_LABELS, PRIORITY_LABELS, STATUS_LABELS, formatDate } from './labels.js';

const $ = (id) => document.getElementById(id);

// ---------- small shared helpers ----------
function showMessage(el, text) {
  el.textContent = text;
  el.hidden = !text;
}

function applyFieldErrors(pairs) {
  for (const [inputId, errorId, message] of pairs) {
    const input = $(inputId);
    const error = $(errorId);
    error.textContent = message ?? '';
    error.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

const badge = (status) => h('span', { class: 'badge', 'data-status': status }, STATUS_LABELS[status]);

// ---------- navigation and session ----------
function renderChrome(state) {
  for (const button of document.querySelectorAll('nav [data-view]')) {
    if (button.dataset.view === state.view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const name of ['submit', 'lookup', 'queue']) $(`view-${name}`).hidden = state.view !== name;

  $('session').hidden = !state.user;
  $('session-name').textContent = state.user ? `${state.user.display_name} (${state.user.role})` : '';
}

// ---------- J2: submit ----------
const SUBMIT_FIELDS = ['requester_name', 'requester_email', 'category', 'priority', 'subject', 'description'];

function renderSubmit(state) {
  const { sending, done, ref, errors, message } = state.submit;
  $('ticket-form').hidden = done;
  $('submit-done').hidden = !done;
  $('done-ref').textContent = ref;
  showMessage($('submit-summary'), message);
  applyFieldErrors(SUBMIT_FIELDS.map((name) => [name, `err-${name}`, errors[name]]));
  $('submit-button').disabled = sending;
  $('submit-button').textContent = sending ? 'Sending…' : 'Send ticket';
}

// ---------- J1 (requester): lookup ----------
function renderLookup(state) {
  const { sending, errors, message, ticket } = state.lookup;
  applyFieldErrors([
    ['lookup-ref', 'err-ref', errors.ref],
    ['lookup-email', 'err-email', errors.email],
  ]);
  showMessage($('lookup-message'), message);
  document.querySelector('#lookup-form button').disabled = sending;

  const box = $('lookup-result');
  box.hidden = !ticket;
  box.replaceChildren();
  if (!ticket) return;
  box.append(
    frag(
    h('h2', {}, ticket.subject),
    h('p', {}, h('strong', { class: 'ref' }, ticket.ref), ' ', badge(ticket.status)),
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, 'Type'), h('dd', {}, CATEGORY_LABELS[ticket.category]),
      h('dt', {}, 'Priority'), h('dd', {}, PRIORITY_LABELS[ticket.priority]),
      h('dt', {}, 'Assigned to'), h('dd', {}, ticket.assignee_name ?? 'Not assigned yet'),
      h('dt', {}, 'Reported'), h('dd', {}, formatDate(ticket.created_at)),
      h('dt', {}, 'Last update'), h('dd', {}, formatDate(ticket.updated_at)),
    ),
    ticket.resolution_note ? h('p', {}, h('strong', {}, 'How it was fixed: '), ticket.resolution_note) : null,
    ),
  );
}

// ---------- J1 (technician): queue ----------
function renderQueue(state) {
  const loggedIn = Boolean(state.user);
  $('login-panel').hidden = loggedIn;
  $('queue-panel').hidden = !loggedIn;
  showMessage($('login-message'), state.login.message);
  document.querySelector('#login-form button').disabled = state.login.sending;
  if (!loggedIn) return;

  renderCounts(state);
  renderList(state);
  renderDetail(state);
  $('queue-layout').classList.toggle('has-selection', state.selectedId !== null);
}

function renderCounts(state) {
  const c = countByStatus(state.tickets); // derived from the loaded tickets
  const total = state.tickets.length;
  $('counts').textContent =
    state.listState === 'ready' || total
      ? `${total} ${total === 1 ? 'ticket' : 'tickets'} shown: ${c.open} open, ${c.in_progress} in progress, ${c.resolved} resolved.`
      : '';
}

function renderList(state) {
  const list = $('ticket-list');
  const message = $('list-message');
  list.replaceChildren();

  if (state.listState === 'loading' && !state.tickets.length) message.textContent = 'Loading tickets…';
  else if (state.listState === 'error') message.textContent = state.listMessage;
  else if (!state.tickets.length)
    message.textContent = hasActiveFilters(state.filters)
      ? 'No tickets match these filters. Clear a filter or change the search.'
      : 'No tickets yet. New reports will appear here.';
  else message.textContent = '';

  for (const t of state.tickets) {
    list.append(
      h(
        'li',
        {},
        h(
          'button',
          {
            type: 'button',
            class: 'ticket-row',
            'data-id': t.id,
            'data-priority': t.priority,
            'aria-current': t.id === state.selectedId ? 'true' : false,
          },
          h('span', { class: 'row-top' }, h('span', { class: 'row-ref' }, t.ref), badge(t.status)),
          h('span', { class: 'row-subject' }, t.subject),
          h(
            'span',
            { class: 'row-meta' },
            h('span', {}, CATEGORY_LABELS[t.category]),
            h('span', {}, `${PRIORITY_LABELS[t.priority]} priority`),
            h('span', {}, t.assignee_name ?? 'Unassigned'),
          ),
        ),
      ),
    );
  }
}

// ---------- J3: ticket detail and update form ----------
let lastDetail = { detail: undefined, error: undefined, fields: undefined, selected: undefined };

function renderDetail(state) {
  const box = $('detail');
  const unchanged =
    lastDetail.detail === state.detail &&
    lastDetail.error === state.detailError &&
    lastDetail.fields === state.detailFieldErrors &&
    lastDetail.selected === state.selectedId;
  syncSaving(state);
  if (unchanged) return;
  lastDetail = { detail: state.detail, error: state.detailError, fields: state.detailFieldErrors, selected: state.selectedId };

  box.replaceChildren();
  if (state.selectedId === null || !state.detail) {
    const text = state.selectedId === null ? 'Select a ticket to see its details and update it.' : 'Loading ticket…';
    box.append(h('p', { class: 'empty' }, text));
    return;
  }
  const { ticket, history } = state.detail;
  const resolved = ticket.status === 'resolved';

  box.append(
    frag(
    h('button', { type: 'button', id: 'back-button', class: 'back-button secondary' }, 'Back to queue'),
    h('h2', {}, ticket.subject),
    h('p', {}, h('strong', { class: 'ref' }, ticket.ref), ' ', badge(ticket.status)),
    h(
      'dl',
      { class: 'facts' },
      h('dt', {}, 'Requester'), h('dd', {}, ticket.requester_name),
      h('dt', {}, 'Email'), h('dd', {}, ticket.requester_email),
      h('dt', {}, 'Type'), h('dd', {}, CATEGORY_LABELS[ticket.category]),
      h('dt', {}, 'Priority'), h('dd', {}, PRIORITY_LABELS[ticket.priority]),
      h('dt', {}, 'Assigned to'), h('dd', {}, ticket.assignee_name ?? 'Nobody yet'),
      h('dt', {}, 'Reported'), h('dd', {}, formatDate(ticket.created_at)),
    ),
    h('h3', {}, 'Problem description'),
    h('p', { class: 'description' }, ticket.description),
    resolved ? h('p', {}, h('strong', {}, 'Resolution: '), ticket.resolution_note) : null,
    h('h3', {}, 'History'),
    h('ol', { class: 'history' }, history.map(historyItem)),
    resolved ? resolvedFooter(state, ticket) : updateForm(state, ticket),
    ),
  );
}

function historyItem(entry) {
  const who = entry.actor_name ?? 'The requester';
  let text;
  if (entry.action === 'created') text = 'Ticket reported.';
  else if (entry.action === 'assigned')
    text = entry.note === 'unassigned' ? `${who} removed the assignee.` : `${who} assigned it to ${entry.note}.`;
  else
    text = `${who} changed the status from ${STATUS_LABELS[entry.from_status]} to ${STATUS_LABELS[entry.to_status]}.${entry.note ? ` Note: ${entry.note}` : ''}`;
  return h('li', {}, `${formatDate(entry.created_at)}: ${text}`);
}

function resolvedFooter(state, ticket) {
  return h(
    'div',
    {},
    h('p', {}, 'This ticket is resolved, so it can no longer be changed.'),
    state.detailError ? h('p', { class: 'form-summary', role: 'alert' }, state.detailError) : null,
    state.user.role === 'lead'
      ? h('button', { type: 'button', id: 'delete-button', class: 'danger', 'data-id': ticket.id }, 'Delete ticket')
      : null,
  );
}

function updateForm(state, ticket) {
  const { draft, detailFieldErrors: errs } = state;
  const isLead = state.user.role === 'lead';
  const fieldError = (name) => (errs[name] ? h('p', { class: 'field-error', id: `u-err-${name}` }, errs[name]) : null);

  return h(
    'form',
    { id: 'update-form', 'data-id': ticket.id },
    h('h3', {}, 'Update this ticket'),
    state.detailError ? h('p', { class: 'form-summary', id: 'detail-error', role: 'alert', tabindex: '-1' }, state.detailError) : null,
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'u-assignee' }, 'Assigned to'),
      h(
        'select',
        {
          id: 'u-assignee',
          disabled: !isLead,
          'aria-describedby': isLead ? false : 'hint-assignee',
          'aria-invalid': errs.assignee_id ? 'true' : false,
        },
        h('option', { value: '', selected: draft.assignee_id === '' }, 'Nobody'),
        state.technicians.map((tech) =>
          h('option', { value: tech.id, selected: String(tech.id) === String(draft.assignee_id) }, tech.display_name),
        ),
      ),
      isLead ? null : h('p', { class: 'hint', id: 'hint-assignee' }, 'Only the lead can assign tickets.'),
      fieldError('assignee_id'),
    ),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'u-status' }, 'Status'),
      h(
        'select',
        { id: 'u-status', 'aria-invalid': errs.status ? 'true' : false },
        statusChoices(ticket).map((s) => h('option', { value: s, selected: s === draft.status }, STATUS_LABELS[s])),
      ),
      fieldError('status'),
    ),
    h(
      'div',
      { class: 'field', id: 'note-field', hidden: draft.status !== 'resolved' },
      h('label', { for: 'u-note' }, 'How was it fixed?'),
      h('textarea', { id: 'u-note', rows: '4', maxlength: '1000', 'aria-invalid': errs.resolution_note ? 'true' : false }, draft.resolution_note),
      fieldError('resolution_note'),
    ),
    h('button', { type: 'submit', id: 'save-button' }, 'Save changes'),
  );
}

// Typing in the update form changes only the draft, so the form is not rebuilt per keystroke.
export function syncDraftFields(state) {
  const note = $('note-field');
  if (note) note.hidden = state.draft.status !== 'resolved';
}

function syncSaving(state) {
  const save = $('save-button');
  if (save) {
    save.disabled = state.saving;
    save.textContent = state.saving ? 'Saving…' : 'Save changes';
  }
}

export function render(state) {
  renderChrome(state);
  renderSubmit(state);
  renderLookup(state);
  renderQueue(state);
}
