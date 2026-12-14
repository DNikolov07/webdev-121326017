# Instructions for the agent

Read this file at the start of every session. Keep it short and correct; update it when the project changes.

## Project
<!-- One or two sentences: what the app does and for whom. Link SPEC.md. -->
See `SPEC.md` for goals, non-goals and acceptance criteria.
CoLearn is a web app where students create or join study groups for a course and schedule study sessions with a time and a place. Organizers edit and close groups, view registered members and manage sessions. Members see upcoming sessions per group on the web and across groups with MCP.

## Commands
<!-- How to install, run, test. Keep these exact and working. -->
- Install: `npm install`
- Database: `DATABASE_URL` comes from `.env` (see `.env.example`) or the environment. Local: `postgres://postgres:postgres@localhost:5432/studygroups`; tests use `studygroups_test`.
- Create a database: `sudo su postgres -c "createdb <name>"` (`sudo -u postgres` asks for a password in this codespace).
- Migrate: `npm run migrate` (applies `migrations/NNN_*.sql` once each, tracked in `schema_migrations`)
- Seed: `npm run seed` (wipes and refills users, groups, memberships, sessions; demo password `studygroups-demo` or `SEED_PASSWORD`)
- Provision a migrated, empty Neon database privately with `npm run provision:production`. Unset inherited `DATABASE_URL` first. Use one `DATABASE_URL` assignment in ignored `.env.neon` with a PostgreSQL URL, explicit Neon host and mandatory `sslmode=verify-full`. The only optional query parameter is `channel_binding=require` in either order. Verify the intended project and branch privately.
- Generate three independent passwords in a password manager and confirm each at the hidden prompts. Use 16+ characters, at least 10 distinct characters, three of lowercase, uppercase, digits and symbols, no whitespace and at most 72 UTF-8 bytes. Never use the development seed on Neon.
- If hidden prompts are unreliable, use `npm run provision:production -- --password-file` with a temporary, owner-only regular file `.env.provision` (mode 600). Use one literal unquoted assignment per line for `ANA_PASSWORD`, `BORIS_PASSWORD` and `CARLA_PASSWORD`. Never source, stage or copy the file into a build. Remove it immediately after use, including failed attempts. Preserve the exclusion in any Dockerfile-specific ignore file.
- Check provisioning with doubles only using `node --test test/services/provision.test.js`.
- Run: `sudo service postgresql start && npm start` (serves http://localhost:3000)
- Public `GET /health` returns 200 when PostgreSQL responds and 503 on failure. Check HTTP behavior with doubles using `node --test test/http/health.test.js`.
- Build with `docker build -t studygroups:$(git rev-parse --short HEAD) .`. Supply `DATABASE_URL` and `SESSION_SECRET` at runtime. The image listens on `PORT` (default 3000) and runs no database setup.
- Password registration requires migration 005. Stop for private review on incompatible email data. Never merge accounts. GET /register issues an anonymous token for POST /api/register. Registration emails are unverified and never authorize linking. New passwords require 15+ code points and at most 72 UTF-8 bytes. Legacy bcrypt comparisons still ignore bytes after 72.
- Registration limits are per instance and shared network, reset on restart. Before deployment verify one trusted proxy replaces forwarding headers and direct access is blocked. See SPEC.md for limits and contracts.
- Registration and both login methods establish the session display name and a per-session CSRF token for POST /logout. Protected pages use the shared server-rendered header.
- Google login and registration require all three GOOGLE_* settings. Stop the old app, migrate through 006 and start null-safe code before enabling signup. Stop on incompatible credentials. Never roll back to password-required readers with Google-only rows. Google-only accounts depend on working Google configuration for web access.
- GET /auth/google cannot create accounts. Only POST /auth/google/register/start sets signup intent. Keep single-use attempts, links and name confirmations separate. Existing password accounts require explicit confirmation to link. Use one process for MemoryStore, proofs and throttling. Google HTTP tests now include destructive local database tests. Use the same preflight as npm test and fake providers only.
- Group creation uses POST /api/groups with a separate per-session CSRF token. New capacity is 1–100 including the organizer. Insert the group and organizer membership in one transaction.
- PUT /api/groups/:id uses a dedicated edit CSRF token. Authorize the active group organizer and count members inside the same row lock as joins and leaves. Creation and editing share validation.
- POST /api/groups/:id/close requires closeGroupCsrf and the active organizer. Change only status. Serialize close, join, leave, edit, scheduling and session deletion on the parent group row. Re-read the session after locking for deletion. Keep model calls outside transactions.
- GET /api/groups/:id/members returns display names only. Check active status and organizer identity under the parent lock before reading memberships on the same client. Keep rosters out of summaries and MCP.
- Test: `npm test` (requires running PostgreSQL and wipes and reseeds the verified local test database)
- `node checks/ex3.mjs` runs the destructive test suite again. Use the same verified local database exports. `node checks/ex4.mjs` contacts the live site from course.json by default. Reserve it for approved live checks. `node checks/project.mjs` invokes both.
- Coverage: `npm run coverage` (same preflight and destructive resets as tests)
- MCP server: `npm run --silent mcp` (reads `.env`; `open_groups`, `join_group` and `my_upcoming_sessions` need `DATABASE_URL` and `MCP_TOKEN`)
- MCP token: `npm run token -- <email>` (prints a token once for an existing user; only its hash is stored; `npm run seed` deletes all tokens)

## Conventions
<!-- Folder layout, naming, where business rules live, how errors are returned to the client. -->
- Three layers that do not skip each other: `src/routes/` → `src/services/` → `src/data/`. No SQL outside `src/data/`.
- Rules about who may edit a group and who may join go in `src/services/`, and every rule gets a test. The model call lives only in `src/services/suggest.js`.
- Database access uses the `pg` package with parameterized queries; the connection string comes from `DATABASE_URL`.

## Layers
<!-- Fill in the file or folder for each layer. -->
Requests arrive two ways and both end in the same place:

- HTTP route handler → service → data access → database
- MCP tool → **the same service** → data access → database

A route handler reads the request and turns a result into a status code. A service holds the
rules and knows nothing about HTTP or about MCP. Only the data layer writes SQL. An MCP tool
that talks to the database directly is a second, unguarded way into your data: never add one.

## The model feature
<!-- Provider, env var, and the call site. -->
- The provider is named in exactly one file: `src/services/suggest.js` (Gemini, key in `GEMINI_API_KEY`, model in `MODEL_NAME`).
- The key comes from an environment variable and is never committed or logged.
- Every call has a timeout and a deterministic fallback, so the app still works when the provider is down or rate-limited.
- The model's output is validated before display: one to five non-empty bullet points, at most 200 characters per point and at most 1000 characters after formatting. Invalid output triggers the fallback. Nothing is saved until the owner schedules the session.
- Tests never call the provider: they pass in a fake client.

## The MCP server
<!-- Where it lives and how it authenticates. -->
- Lives in `mcp-server/`, grew out of Exercise 1.
- Every tool calls a service function; none touches the data layer or the database directly.
- It carries a user, and enforces exactly the same authorization rules as the HTTP API.
- Adding a tool means adding a row to the table in `SPEC.md` too.

## Tests and coverage
- Automated database tests and coverage may use only the disposable local `studygroups_test`. Never target Neon or another remote database. Never seed production with the test reset procedure.
- Before destructive runs, verify that local PostgreSQL owns the listener on port 5432. Confirm the actual server and test database identity with a read-only check. If the application shares that cluster, verify distinct database names and OIDs. URL validation alone cannot establish physical identity through tunnels or proxies.
- Keep an explicit `TEST_DATABASE_URL` for the verified target. Use `postgres://` or `postgresql://` with `localhost`, `127.0.0.1` or `[::1]`, port 5432 and exactly `/studygroups_test` without query or fragment. Only an omitted override allows derivation from local `/studygroups`. A blank override fails.
- Every acceptance criterion in `SPEC.md` has an id like `AC-3`, and a test whose title contains that id.
- CI runs on main pushes and pull requests. The independent coverage job requires 100% service lines, branches and functions and 80% overall lines. Test and coverage jobs each compare the local cluster identifier and database OID with their own PostgreSQL service before resets.
- A test is evidence. Changing a test so the code passes destroys the evidence.


## Credential safety
- Never commit real credentials or expose them in agent prompts, reports, logs or screenshots. Ignore rules and pattern searches reduce risk but cannot prove secrets are absent.
- Generate separate cryptographically random session secrets for development and production. Never use public demo passwords for production accounts.
- Never run the destructive seed or reset procedure against production or Neon. Automated database tests and coverage require verified disposable local PostgreSQL as described above.
- If a credential is exposed, revoke or rotate it at the issuer before considering Git history cleanup.

## Always ask before
- deleting files or folders
- editing a migration that has already run
- installing or removing dependencies
- pushing, tagging or changing CI
- anything that touches secrets or `.env`
- changing an authentication or authorization rule
- adding, renaming or removing an MCP tool
- changing a coverage threshold
- sending user data to a third-party model
- changing who may join a group or how full is decided (the free-places rule)
- changing a primary key, unique constraint or foreign key on `memberships`
- running `npm run seed` or any SQL that deletes rows outside the test database
- changing a test's expected status code or message to make it pass

## Never
- commit secrets, passwords, API keys or an OAuth client secret
- weaken or delete a test to make it pass
- lower a coverage threshold or switch off a CI job to make the build green
- add an MCP tool that reaches past the service layer
- log a prompt that contains somebody's personal data
