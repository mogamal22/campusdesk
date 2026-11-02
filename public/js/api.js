// The only place that talks to the server. Every function returns parsed JSON or throws ApiError.
export class ApiError extends Error {
  constructor(status, code, message, fields = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

async function request(method, url, body) {
  const options = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the server. Check that it is running, then try again.');
  }
  if (response.status === 204) return null;
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* no JSON body */
  }
  if (!response.ok) {
    const e = data?.error;
    throw new ApiError(response.status, e?.code ?? 'error', e?.message ?? 'Something went wrong.', e?.fields ?? {});
  }
  return data;
}

const query = (params) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const api = {
  me: () => request('GET', '/api/me'),
  login: (username, password) => request('POST', '/api/login', { username, password }),
  logout: () => request('POST', '/api/logout'),
  technicians: () => request('GET', '/api/technicians'),
  listTickets: (filters) => request('GET', `/api/tickets${query(filters)}`),
  getTicket: (id) => request('GET', `/api/tickets/${id}`),
  createTicket: (data) => request('POST', '/api/tickets', data),
  updateTicket: (id, changes) => request('PATCH', `/api/tickets/${id}`, changes),
  deleteTicket: (id) => request('DELETE', `/api/tickets/${id}`),
  lookup: (ref, email) => request('GET', `/api/lookup${query({ ref, email })}`),
};
