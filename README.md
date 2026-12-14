# CampusDesk: IT help desk

A small ServiceHub web app for CSE362c / CSE5531 (Fall 2026). Students and staff report IT problems as tickets; technicians search, assign, and resolve them. It is a real client-server app: a browser interface, an HTTP API with server-side validation, and a SQLite database file that survives restarts.

## Prerequisites

- **Node.js 22.13 or newer** (check with `node -v`). Nothing else: the project uses only Node's built-in modules, so there is **no `npm install` step** and no packages to download.

## Setup and run

```bash
# 1. Create the database, technician accounts and sample tickets
SEED_PASSWORD="choose-a-password" npm run seed     # macOS / Linux
#   Windows PowerShell:  $env:SEED_PASSWORD="choose-a-password"; npm run seed
#   Without SEED_PASSWORD, a random password is generated and printed once.

# 2. Start the server
npm start

# 3. Open http://localhost:3000
```

Seeded accounts (all use the password you chose): `lead` (lead technician), `tech1`, `tech2` (technicians). Passwords are never stored in the repository; only salted scrypt hashes are saved in the database.

Settings (optional environment variables): `PORT` (default 3000), `DB_PATH` (default `data/helpdesk.db`).

To start fresh, stop the server, delete the `data/` folder, and run the seed again.

## Run the tests

```bash
npm test
```

Runs 28 automated API tests against a temporary database (it never touches `data/`).

## The three user journeys

**J1 Browse or discover**
- *Technician:* log in under "Technician queue", then search by text and filter by status, priority, and type. The list and the counts line update from the server's answer. Select a ticket to see its details and history.
- *Requester:* under "Check a ticket", enter the reference and email to see the ticket's status.
- Request: `GET /api/tickets?status=open&priority=urgent&q=exam`

**J2 Create or submit**
- Under "Report a problem", fill in the form. The server validates every field, saves the ticket with status Open and a generated reference like `HD-7K3F9Q`, and the page shows a confirmation.
- Request: `POST /api/tickets` returns `201`, or `400` with field-level errors (nothing saved).

**J3 Review or update**
- The **lead** assigns tickets to technicians (and can reassign or unassign them). Any logged-in **technician** can move a ticket's status forward and write the resolution note when resolving. Technicians see who a ticket is assigned to but cannot change it. The detail view, list, and history update.
- Request: `PATCH /api/tickets/:id`. No login gives `401`; a technician trying to change the assignee gets `403`.

## Roles and access rules (enforced by the server)

| Action | Not logged in | Technician | Lead |
| --- | --- | --- | --- |
| Submit a ticket, look up own ticket | yes | yes | yes |
| Browse the queue, open tickets | no (401) | yes | yes |
| Move status forward, add resolution note | no (401) | yes | yes |
| **Assign, reassign, or unassign a ticket** | no (401) | **no (403)** | **yes** |
| Delete a resolved ticket | no (401) | no (403) | yes |

A technician who sends the assignee a ticket already has (no change) is not blocked.

## Business rules (enforced by the server)

1. Status only moves forward: Open, then In progress, then Resolved (otherwise `409 invalid_transition`).
2. A ticket cannot be resolved without a resolution note (`409 resolution_note_required`).
3. An urgent ticket needs an assignee before work starts (`409 urgent_needs_assignee`). Because only the lead assigns, a technician must ask the lead to assign an urgent ticket first.
4. A resolved ticket is locked (`409 ticket_locked`).
5. A lead can delete a ticket, but only a resolved one (`409` otherwise).

## API summary

| Method and path | Who | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/tickets` | anyone | 201 | 400, 413, 415 |
| `GET /api/lookup?ref=&email=` | anyone (needs matching email) | 200 | 400, 404 |
| `GET /api/tickets?q=&status=&priority=&category=` | technician | 200 | 400, 401 |
| `GET /api/tickets/:id` | technician | 200 | 401, 404 |
| `PATCH /api/tickets/:id` | technician (status, note); lead only (assignee) | 200 | 400, 401, 403, 404, 409 |
| `DELETE /api/tickets/:id` | lead only | 204 | 401, 403, 404, 409 |
| `POST /api/login`, `POST /api/logout`, `GET /api/me` | | 200 / 204 | 400, 401, 429 |
| `GET /api/technicians` | technician | 200 | 401 |

Errors always look like `{ "error": { "code": "...", "message": "...", "fields": { ... } } }`.

## Project layout

```
server.js            entry point
schema.sql           database tables (also the schema evidence)
scripts/seed.js      accounts and sample data
src/app.js           routes, status codes, access and business rules, static files
src/validation.js    all input validation
src/tickets.js       database queries (parameterised)
src/auth.js          password hashing, sessions, login rate limit
src/db.js            database setup and transactions
public/              the browser interface (index.html, styles.css, js/ modules)
test/api.test.js     automated tests
```

Front-end modules: `api.js` (the only code that calls the server), `state.js` (explicit state and derived data), `views.js` (state to screen), `main.js` (events), `dom.js` (safe element builder), `labels.js` (display names).

## Security controls (and where to verify them)

| Threat | Control | Evidence |
| --- | --- | --- |
| SQL injection | Parameterised queries only | test "SQL injection text is stored as plain text" |
| Script injection (XSS) | UI builds elements with text nodes, never HTML strings; Content-Security-Policy blocks inline scripts | test for headers; try a subject like `<img src=x onerror=alert(1)>` and see it shown as text |
| Unauthorised updates | Session cookie plus server-side role checks | tests "no login gives 401", "only the lead can assign", "delete: technician gets 403" |
| Password theft | Salted scrypt hashes; passwords never in the repo | test "passwords are stored hashed" |
| Password guessing | Failed-login limit per IP and username (429) | test "repeated failed logins are blocked" |
| Session theft / CSRF | `HttpOnly` and `SameSite=Strict` cookie; JSON-only writes | test "cookie is HttpOnly + SameSite=Strict" |
| Guessing ticket references | Same 404 for wrong ref or wrong email; random references | test "requester lookup needs the matching email" |
| File access outside `public/` | Path check on static files | test "path traversal cannot read files outside public/" |
| Huge or malformed requests | 10 KB limit, JSON and content-type checks | test "wrong content type, bad JSON, and oversized bodies" |

## Checking the server-side validation by hand

The browser form also checks input, but the server never trusts it. Try the API directly:

```bash
curl -i -X POST http://localhost:3000/api/tickets \
  -H "Content-Type: application/json" \
  -d '{"requester_name":"A","requester_email":"nope","category":"x","priority":"y","subject":"hi","description":"short"}'
```

You should see `400` with an error for each field, and no new row in the database.

## Known limitations

- Anyone can submit a ticket (no spam protection). Requesters do not have accounts: they use their reference and email.
- The login limiter and rate counters live in memory, so they reset when the server restarts. Tickets, users and sessions are in SQLite.
- The server listens on `127.0.0.1` only and uses plain HTTP: it is designed to run locally, not to be hosted.
- Dates are stored in UTC and shown in the browser's time zone.
