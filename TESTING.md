# Testing evidence

CampusDesk: IT help desk (CSE362c / CSE5531, Fall 2026).

This document records how the application was tested, what was run, and what the results were. It covers the automated test suite, a set of manual API checks against a running server, and five screenshots of the browser interface.

Testing was carried out on 17 December 2026.

## Environment

- Node.js v22.24.0 (package.json requires 22.13 or newer), npm 10.9.9, Linux x64.
- No third-party packages. `package.json` has no dependencies, so there is nothing to install.
- Database: a SQLite file created by the seed script (`data/helpdesk.db`). The automated suite creates its own temporary database and never touches `data/`.

## Commands

```bash
# 1. create the database, the accounts and 4 sample tickets
SEED_PASSWORD="choose-a-password" npm run seed

# 2. start the server
npm start            # http://localhost:3000

# 3. run the automated test suite
npm test
```

## Automated test run

Command: `npm test`, which runs Node's built-in test runner over `test/api.test.js`.

```
# tests 28
# suites 6
# pass 28
# fail 0
# cancelled 0
# skipped 0
# duration_ms 1226.8
```

The suite starts the real HTTP server on a random port, drives it with HTTP requests, and checks both the responses and the rows written to the database. Duration will vary slightly between machines.

## The 28 tests

### J2 create a ticket (5 tests)

| Test | What it proves |
| --- | --- |
| valid submission returns 201 and stores a row plus history | A well-formed ticket is accepted, saved, given a reference, and recorded in the history |
| invalid submissions return 400 with field errors and save nothing | Validation runs on the server, reports each bad field, and stores nothing when it fails |
| a requester cannot choose status or assignee when creating | A requester cannot set fields that belong to the technician workflow |
| SQL injection text is stored as plain text and the table survives | Queries are parameterised; injected text is stored as data, not executed |
| wrong content type, bad JSON, and oversized bodies are rejected | 415, 400 and 413 responses for malformed requests |

### J1 browse, search and filter (5 tests)

| Test | What it proves |
| --- | --- |
| the technician queue requires login | Browsing the queue without a session returns 401 |
| filters and search return only matching stored tickets | Status, priority, category and text filters return the right subset |
| invalid filter values return 400 | Filter input is validated, not passed through |
| % in a search is literal, not a wildcard | LIKE wildcards in user input are escaped |
| requester lookup needs the matching email and hides private fields | A reference alone is not enough; the response exposes only requester-facing fields |

### J3 review and update (10 tests)

| Test | What it proves |
| --- | --- |
| no login gives 401 and the stored ticket is unchanged | An unauthenticated update is refused and changes nothing |
| lead assigns, then the technician moves it open -> in_progress -> resolved and history records it | The full lifecycle works and each step is written to the history |
| ACCESS RULE: only the lead can assign, reassign, or unassign | A technician gets 403 when changing the assignee |
| ACCESS RULE: a technician cannot take over or drop an assigned ticket, but can still change its status | Role rules are applied per field, not per request |
| BUSINESS RULE: cannot skip from open straight to resolved | Invalid transitions return 409 `invalid_transition` |
| BUSINESS RULE: cannot resolve without a resolution note | Returns 409 `resolution_note_required` |
| BUSINESS RULE: an urgent ticket needs an assignee before work starts | Returns 409 `urgent_needs_assignee` |
| a resolved ticket is locked | No further changes to a resolved ticket |
| unknown fields, bad assignees, and empty updates are rejected | The update endpoint accepts only known, valid fields |
| delete: technician gets 403, lead needs a resolved ticket, then 204 | Deletion is lead-only and only for resolved tickets |

### Login and sessions (4 tests)

| Test | What it proves |
| --- | --- |
| wrong credentials return 401 and the cookie is HttpOnly + SameSite=Strict | Failed login is refused and the session cookie carries the protective flags |
| passwords are stored hashed, never in plain text | Only salted scrypt hashes reach the database |
| repeated failed logins are blocked with 429 | The login rate limit works |
| logout ends the session | The session is invalidated server-side |

### Security checks (3 tests)

| Test | What it proves |
| --- | --- |
| responses carry security headers | Content-Security-Policy and X-Content-Type-Options are sent |
| path traversal cannot read files outside public/ | Static file serving is confined to the public directory |
| unknown API routes give 404 and wrong methods give 405 | Routing rejects unknown paths and unsupported methods, with an Allow header |

### Persistence (1 test)

| Test | What it proves |
| --- | --- |
| a ticket and a login session survive a server restart | Data is in SQLite, not in memory, so it outlives the process |

## Manual checks against the running server

Run with `npm start` and `curl`, after seeding. Each line is what was sent and what came back.

| Request | Result |
| --- | --- |
| `POST /api/tickets` with a complete ticket | 201, ticket created with a reference such as `HD-TNYT6D` |
| `POST /api/tickets` with a bad email, short subject, bad category and bad priority | 400 `validation_failed`, one message per field |
| `GET /api/lookup?ref=<ref>&email=<matching>` | 200 with the ticket status |
| `GET /api/lookup?ref=<ref>&email=<wrong>` | 404, same answer as an unknown reference |
| `GET /api/tickets` with no session | 401 `unauthenticated` |
| `PATCH /api/tickets/:id` assignee, as a technician | 403 "Only the lead can assign tickets." |
| `PATCH /api/tickets/:id` assignee, as the lead | 200, assignee saved |
| `PATCH /api/tickets/:id` open to resolved directly | 409 `invalid_transition`, "Allowed next status: in_progress" |
| `PATCH /api/tickets/:id` resolve with no note | 409 `resolution_note_required` |
| `PATCH /api/tickets/:id` in_progress, then resolved with a note | 200 both times, history records each step |
| `DELETE /api/tickets/:id` as a technician | 403 |
| `DELETE /api/tickets/:id` as the lead, on a resolved ticket | 204 |
| `GET /` | 200 with `Content-Security-Policy` and `X-Content-Type-Options: nosniff` |
| `GET /../package.json` | 404, path traversal refused |

## Screenshots

Five screenshots from the running application on 17 December 2026, at a 1280x1200 window size. They are the images in `evidence/ui/`. The paths below are relative to the repository root, so they display when this document is read next to the `evidence` folder, and they are the same files the evidence folder holds.

![The report form filled in, before sending](evidence/ui/01-report-form-filled-before-submit.png)

*J2 create or submit: the report form filled in, before sending.*

![The confirmation with the generated reference](evidence/ui/02-submission-confirmation-with-reference.png)

*J2 create or submit: the confirmation with the generated reference.*

![The requester checking a reference and email](evidence/ui/03-requester-lookup-result.png)

*J1 browse or discover: the requester checking that reference and email, with the ticket status shown.*

![The technician queue after logging in as the lead](evidence/ui/04-technician-queue-signed-in-as-lead.png)

*J1 browse or discover: the technician queue after logging in as the lead, with the search and filter controls and the ticket list.*

![The ticket detail after the lead assigns it](evidence/ui/05-ticket-detail-assign-as-lead.png)

*J3 review or update: the ticket detail just after the lead assigned the urgent ticket to a technician, with the assignment in the history and the update form below it.*

## How this maps to the project requirements

The application was built against three user journeys and a set of access and business rules. The evidence for each:

| Requirement | Evidence |
| --- | --- |
| J1 Browse or discover: technicians search and filter the queue; a requester checks a ticket by reference and email | Tests in "J1 browse, search and filter"; screenshots 03 and 04; manual checks on `/api/tickets` and `/api/lookup` |
| J2 Create or submit: a ticket is validated, saved and given a reference | Tests in "J2 create a ticket"; screenshots 01 and 02; manual check on `POST /api/tickets` |
| J3 Review or update: the lead assigns, technicians move status and resolve with a note, history is kept | Tests in "J3 review and update"; screenshot 05; manual checks on `PATCH` and `DELETE` |
| Access rules: only the lead assigns; only technicians browse; requesters need reference plus email | Tests marked ACCESS RULE; manual 401 and 403 checks |
| Business rules: forward-only status, resolution note required, urgent needs an assignee, resolved is locked, delete only resolved | Tests marked BUSINESS RULE; manual 409 checks |
| Security: hashed passwords, session cookie flags, login rate limit, parameterised SQL, no script injection, confined static files | "Login and sessions" and "Security checks" groups; manual header and traversal checks |
| Persistence: data survives a restart | "Persistence" group |
| Setup and running instructions | Followed as written in the README on a clean copy: seed, start, test all worked without installing anything |

## What this evidence does not cover

- The browser interface is checked by the five screenshots in `evidence/ui/` and by the API-level tests behind it. There is no browser automation in the repository.
- No load, performance or accessibility testing was carried out.
- The login rate limiter and rate counters are held in memory and reset when the server restarts. Tickets, users and sessions are in SQLite.
- The application was run on Node 22 on Linux only. It has not been tried on Windows or macOS.
- The server listens on 127.0.0.1 and serves plain HTTP, so this evidence is from a local run, not a hosted deployment.
