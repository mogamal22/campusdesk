// Wires browser events to state changes. Flow: event -> api call -> setState -> views re-render.
import { api, ApiError } from './api.js';
import { state, setState, subscribe } from './state.js';
import { render, syncDraftFields } from './views.js';

const $ = (id) => document.getElementById(id);

subscribe(render);

function focusFirstInvalid() {
  document.querySelector('[aria-invalid="true"]')?.focus();
}

function freshDraft(ticket) {
  return { status: ticket.status, assignee_id: ticket.assignee_id ?? '', resolution_note: '' };
}

function sessionEnded() {
  setState({
    user: null,
    tickets: [],
    selectedId: null,
    detail: null,
    listState: 'idle',
    login: { sending: false, message: 'Your session ended. Log in again.' },
  });
}

// ---------- navigation ----------
document.querySelector('nav').addEventListener('click', (event) => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  setState({ view: button.dataset.view });
  if (button.dataset.view === 'queue' && state.user) loadTickets();
});

// ---------- J2: submit a ticket ----------
$('ticket-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.submit.sending) return;
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  setState({ submit: { ...state.submit, sending: true, errors: {}, message: '' } });
  try {
    const { ticket } = await api.createTicket(data);
    form.reset();
    setState({ submit: { sending: false, done: true, ref: ticket.ref, errors: {}, message: '' } });
    $('submit-done').focus();
  } catch (err) {
    const fields = err instanceof ApiError ? err.fields : {};
    setState({
      submit: {
        sending: false,
        done: false,
        ref: '',
        errors: fields,
        message: err.status === 400 ? 'Fix the highlighted fields, then send again.' : err.message,
      },
    });
    focusFirstInvalid();
  }
});

$('another-button').addEventListener('click', () => {
  setState({ submit: { sending: false, done: false, ref: '', errors: {}, message: '' } });
  $('requester_name').focus();
});

// ---------- J1 (requester): look up a ticket ----------
$('lookup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.lookup.sending) return;
  setState({ lookup: { sending: true, errors: {}, message: '', ticket: null } });
  try {
    const { ticket } = await api.lookup($('lookup-ref').value, $('lookup-email').value);
    setState({ lookup: { sending: false, errors: {}, message: '', ticket } });
    $('lookup-result').focus();
  } catch (err) {
    setState({
      lookup: {
        sending: false,
        errors: err.fields ?? {},
        message: err.status === 400 ? 'Check the highlighted fields.' : err.message,
        ticket: null,
      },
    });
    focusFirstInvalid();
  }
});

// ---------- technician login / logout ----------
$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.login.sending) return;
  setState({ login: { sending: true, message: '' } });
  try {
    const { user } = await api.login($('username').value, $('password').value);
    $('password').value = '';
    setState({ user, login: { sending: false, message: '' } });
    await Promise.all([loadTechnicians(), loadTickets()]);
  } catch (err) {
    $('password').value = '';
    setState({ login: { sending: false, message: err.message } });
  }
});

$('logout-button').addEventListener('click', async () => {
  try {
    await api.logout();
  } finally {
    setState({
      user: null,
      tickets: [],
      selectedId: null,
      detail: null,
      listState: 'idle',
      login: { sending: false, message: '' },
    });
  }
});

// ---------- J1 (technician): browse, search, filter ----------
let listRequest = 0;

async function loadTickets() {
  const mine = ++listRequest; // ignore answers that arrive after a newer request
  setState({ listState: 'loading', listMessage: '' });
  try {
    const { tickets } = await api.listTickets(state.filters);
    if (mine !== listRequest) return;
    setState({ tickets, listState: 'ready' });
  } catch (err) {
    if (mine !== listRequest) return;
    if (err.status === 401) return sessionEnded();
    setState({ tickets: [], listState: 'error', listMessage: err.message });
  }
}

async function loadTechnicians() {
  try {
    const { technicians } = await api.technicians();
    setState({ technicians });
  } catch {
    /* the update form will simply offer no assignees */
  }
}

let searchTimer;
$('f-q').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    setState({ filters: { ...state.filters, q: event.target.value } });
    loadTickets();
  }, 250);
});
for (const key of ['status', 'priority', 'category']) {
  $(`f-${key}`).addEventListener('change', (event) => {
    setState({ filters: { ...state.filters, [key]: event.target.value } });
    loadTickets();
  });
}
$('filters').addEventListener('submit', (event) => event.preventDefault());

// ---------- J3: open a ticket and update it ----------
$('ticket-list').addEventListener('click', async (event) => {
  const row = event.target.closest('[data-id]');
  if (!row) return;
  await selectTicket(Number(row.dataset.id));
});

async function selectTicket(id) {
  setState({ selectedId: id, detail: null, detailError: '', detailFieldErrors: {} });
  try {
    const detail = await api.getTicket(id);
    if (state.selectedId !== id) return;
    setState({ detail, draft: freshDraft(detail.ticket) });
    $('detail').focus();
  } catch (err) {
    if (err.status === 401) return sessionEnded();
    setState({ selectedId: null, listState: 'error', listMessage: err.message });
  }
}

const detailBox = $('detail');

detailBox.addEventListener('change', (event) => {
  if (event.target.id === 'u-status') state.draft.status = event.target.value;
  if (event.target.id === 'u-assignee') state.draft.assignee_id = event.target.value;
  syncDraftFields(state);
});
detailBox.addEventListener('input', (event) => {
  if (event.target.id === 'u-note') state.draft.resolution_note = event.target.value;
});

detailBox.addEventListener('click', async (event) => {
  if (event.target.id === 'back-button') {
    setState({ selectedId: null, detail: null });
    document.querySelector(`.ticket-row[aria-current]`)?.focus();
  }
  if (event.target.id === 'delete-button') {
    const { ticket } = state.detail;
    if (!window.confirm(`Delete ${ticket.ref} permanently? This cannot be undone.`)) return;
    try {
      await api.deleteTicket(ticket.id);
      setState({ selectedId: null, detail: null, detailError: '' });
      await loadTickets();
    } catch (err) {
      if (err.status === 401) return sessionEnded();
      setState({ detailError: err.message });
    }
  }
});

detailBox.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.saving) return;
  const { ticket } = state.detail;
  const { draft } = state;

  // Build only what changed.
  const changes = {};
  if (draft.status !== ticket.status) changes.status = draft.status;
  const wantedAssignee = draft.assignee_id === '' ? null : Number(draft.assignee_id);
  if (wantedAssignee !== ticket.assignee_id) changes.assignee_id = wantedAssignee;
  if (draft.status === 'resolved' && draft.status !== ticket.status && draft.resolution_note.trim() !== '')
    changes.resolution_note = draft.resolution_note;

  if (!Object.keys(changes).length) {
    setState({ detailError: 'Change the status or the assignee first.', detailFieldErrors: {} });
    $('detail-error')?.focus();
    return;
  }

  setState({ saving: true, detailError: '', detailFieldErrors: {} });
  try {
    const detail = await api.updateTicket(ticket.id, changes);
    setState({ saving: false, detail, draft: freshDraft(detail.ticket) });
    await loadTickets();
  } catch (err) {
    if (err.status === 401) return sessionEnded();
    setState({ saving: false, detailError: err.message, detailFieldErrors: err.fields ?? {} });
    $('detail-error')?.focus();
  }
});

// ---------- start ----------
(async function init() {
  try {
    const { user } = await api.me();
    if (user) {
      setState({ user });
      await loadTechnicians();
    }
  } catch {
    /* not logged in, or server unreachable: the forms still show errors when used */
  }
  render(state);
})();
