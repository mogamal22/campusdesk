# CampusDesk evidence

This folder holds the evidence for the final submission: what the application does when it
is run, recorded rather than described. Nothing in it was written from reading the code.

## How it was produced

One session on 17 December 2026, on a clean copy of the repository:

1. The `data/` folder from an earlier run was deleted, so the database had to be rebuilt
   from `schema.sql` by `scripts/seed.js`. The repository does not ship a database file;
   `data/` is ignored by version control.
2. `npm run seed` created the three accounts and four sample tickets (see `quality/01`).
3. `npm start` served the application on port 3100 (see `quality/05`), with no `npm install`
   step, because the project has no dependencies.
4. Every request in the `http`, `validation` and `security` folders was sent to that server
   with `curl`. The five images in `ui/` come from the same build in a browser window.

Environment: Node v22.24.0 on Linux (see `quality/02`).

## How to read a transcript

Each `.txt` file opens with a line saying what it shows, then the exact command that was run,
then the request and the complete response: status line, headers and body. Nothing is edited
out except the session cookie value, which is masked (see the notes below). A reader can copy
any command and repeat it.

## Folders

| Folder | What is in it |
| --- | --- |
| `ui/` | The browser interface, five screenshots |
| `ui/01-report-form-filled-before-submit.png` | J2 submit: the report form filled in, before the Send button is pressed. Captured in a 1280-wide window. |
| `ui/02-submission-confirmation-with-reference.png` | J2 submit: the confirmation page with the generated reference and the note to keep it with the email. |
| `ui/03-requester-lookup-result.png` | J1 browse: the requester checking that reference and email, and seeing the ticket status and last update. |
| `ui/04-technician-queue-signed-in-as-lead.png` | J1 browse: the technician queue signed in as the lead, with the search box, the three filters, the counts and five tickets with their status and priority. |
| `ui/05-ticket-detail-assign-as-lead.png` | J3 review: the ticket detail as the lead, just after assigning the urgent ticket to a technician. The assignment is recorded in the history and the update form below it holds the assignee, the status and the save button. |
| `http/` | The three journeys, request by request |
| `http/00-journey-order.txt` | The order the transcripts in this folder were produced in; each file is one step of one of the three journeys. |
| `http/01-post-ticket-201-created.txt` | A requester with no account submitting a complete ticket; the server returns 201 and a generated reference. |
| `http/02-get-lookup-200.txt` | The requester checking that ticket with the reference and the email used to submit it. |
| `http/03-post-login-200.txt` | A technician logging in; the response sets the session cookie. |
| `http/04-get-me-200.txt` | The session being resolved back to a user on the next request. |
| `http/05-get-technicians-200.txt` | The assignable technicians, used to fill the assignment menu. |
| `http/06-get-queue-filtered-200.txt` | J1 browse: the queue filtered by status, priority and free text, with the counts the interface shows. |
| `http/07-get-ticket-by-id-200.txt` | One ticket with its history, as the detail view requests it. |
| `http/08-patch-assign-200.txt` | J3: the lead assigning the ticket to a technician. |
| `http/09-post-login-technician-200.txt` | A second account logging in, to show the technician role doing the work. |
| `http/10-patch-status-in-progress-200.txt` | J3: the technician moving the assigned ticket to In progress. |
| `http/11-patch-resolve-200.txt` | J3: resolving the ticket, which requires the resolution note. |
| `http/12-delete-resolved-204.txt` | The lead deleting a resolved ticket, which returns 204 with no body. |
| `validation/` | Server-side validation and the business rules |
| `validation/01-post-empty-and-short-fields-400.txt` | Every field wrong at once: the server rejects the request and names each field with its own message, and nothing is saved. |
| `validation/02-post-bad-email-400.txt` | One field wrong: an address with no @ is refused while the rest of the form is valid. |
| `validation/03-post-unknown-category-and-priority-400.txt` | Values outside the allowed lists for category and priority are refused by name. |
| `validation/04-post-malformed-json-400.txt` | A body that is not valid JSON is refused before any field is read. |
| `validation/05-post-wrong-content-type-415.txt` | A body sent as plain text instead of JSON is refused with 415. |
| `validation/06-post-oversized-body-413.txt` | A body larger than the 10 KB limit is refused with 413 before it is parsed. |
| `validation/07-patch-skip-a-status-409.txt` | Status trying to jump from Open straight to Resolved, which the server refuses with 409 invalid_transition. |
| `validation/08-patch-resolve-without-note-409.txt` | Resolving without the resolution note, which the server refuses with 409 resolution_note_required. |
| `validation/09-patch-urgent-without-assignee-409.txt` | An urgent ticket cannot start work before it has an owner: 409 urgent_needs_assignee. |
| `validation/10-patch-resolved-ticket-409.txt` | A resolved ticket is locked: any further change gets 409 ticket_locked. |
| `validation/11-delete-unresolved-409.txt` | Deleting a ticket that is not resolved is refused with 409 not_resolved. |
| `validation/12-unknown-route-404.txt` | A path the server does not serve returns 404 with a JSON error, not a stack trace. |
| `quality/` | The automated test suite and the run environment |
| `quality/01-clean-setup-and-seed.txt` | The repository copied to an empty directory, the committed data folder removed, and the database rebuilt by the seed script alone. |
| `quality/02-environment.txt` | The exact runtime the evidence was produced on. |
| `quality/03-npm-test-full-output.txt` | The complete output of the automated test suite on this clean copy. |
| `quality/04-npm-test-summary.txt` | The counts from the run in 03, and the name of every test, grouped by the journey it belongs to, so a reader can see what each one proves without opening the code. |
| `quality/05-server-start.txt` | The server starting from the seeded database, with no npm install step. |
| `security/` | Access control, headers, injection and rate limiting |
| `security/01-response-headers.txt` | The security headers sent with every page: a content security policy that forbids inline script, clickjacking and MIME-sniffing protection, and a referrer policy. |
| `security/02-path-traversal-404.txt` | Three attempts to read files outside public/, all refused with 404. |
| `security/03-auth-required-401.txt` | The queue, a single ticket, the technician list and a write all refuse an anonymous caller with 401. |
| `security/04-assign-as-technician-403.txt` | A technician changing the assignee is refused with 403, and the rule is checked on the server, not hidden in the interface. |
| `security/05-delete-as-technician-403.txt` | A technician deleting a ticket is refused with 403. |
| `security/06-session-cookie-flags.txt` | The session cookie is HttpOnly and SameSite=Strict, so script cannot read it and another site cannot make the browser send it. |
| `security/07-lookup-wrong-email-404.txt` | A wrong email and an unknown reference give exactly the same 404, so the endpoint cannot be used to discover which references exist. |
| `security/08-sql-injection-stored-as-text.txt` | A SQL fragment sent as a ticket subject is stored and returned as ordinary text; the tickets table still answers afterwards. |
| `security/09-script-payload-stored-as-text.txt` | An HTML script payload sent as a subject comes back as literal text, never as markup the browser would run; the interface builds elements with text nodes and the content security policy forbids inline script. |
| `security/10-login-rate-limit-429.txt` | Repeated failed logins for the same username are cut off with 429 after five attempts, which limits password guessing. |

## Notes

- Session cookie values are masked in this copy as `<token masked in this copy>`. The flags on
  the cookie, which are the point of those files, are unchanged.
- The password used for the run was a throwaway set for this session only. The seed script
  prints it once; it is not stored in the repository.
- The login limiter and the rate counters live in memory, so they reset when the server
  restarts. That is why `security/10` works on a freshly started server.

## What this folder does not show

- The browser interface beyond the five screenshots. They cover the report form, the
  confirmation, the requester lookup, the technician queue and one ticket detail with the
  update form. The status change with a resolution note, and the refusal messages the
  interface shows for a wrong role, are covered by the HTTP transcripts and the automated
  tests rather than by a screenshot.
- A hosted or deployed instance. The application listens on 127.0.0.1 over plain HTTP by
  design, so all evidence is from a local run.
- Commit history or contributors. That lives on the repository host, not in a local run.
- A copy of the approved project requirements document. The tests and these checks follow the
  application's own journeys and rules as the README states them.
