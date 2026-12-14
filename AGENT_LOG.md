# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## 2026-10-14 · Testing tool find_lecture.
- Goal: Verify that the find_lecture tool correctly retrieves lecture titles and topics by lecture number.
- Delegated: Gemini CLI session, tool discovery, and find_lecture execution.
- Checkpoints: 12/12 checks passed, successful tool permission prompt and response.
- Went wrong: Nothing.
- Changed by hand:

## 2026-10-14 · Testing tool find_lecture after changing descripiton of the tool.
- Goal: Checking the difference in the response of Gemini when changing the description of the tool.
- Delegated: Gemini CLI session, tool discovery, and find_lecture execution.
- Checkpoints: 12/12 checks passed, successful tool permission prompt and response.
- Went wrong: Nothing.
- Changed by hand: The description of the find_lectures tool.

## 2026-12-13 · Slice 1: sign-in and active study groups list (AC-10 to AC-13)
- Goal: Build slice 1 from SPEC.md and nothing else: local sign-in, a protected `/groups` page, and the list of active groups with free places.
- Delegated: Claude Code planned the slice: tables, endpoints, screens and files, each mapped to a criterion and checked against the Non-goals. After approval it built the slice in three steps, stopping after each one for me to check:
  1. Database: migration `001_slice1.sql`, migrate and seed scripts, `studygroups_test`.
  2. Sign-in: users data, auth service, login route and page, page guard, tests, CI postgres service.
  3. List screen: groups data, service, `/api/groups`, groups page with its loading, empty, error and success states, AC-11 and AC-12 tests.
- Checkpoints:
  - Plan approved with three changes: only express, pg, bcrypt and express-session as dependencies; a postgres service in CI; `sudo su postgres -c` instead of `sudo -u postgres`.
  - Step 1: checked the tables and the bcrypt hashes in psql.
  - Step 2: 9/9 tests passing, 100% coverage on services.
  - Step 3: 15/15 tests passing, 100% on services and 98% overall. `checks/ex2.mjs` is 31/32 as before; only the spec-vs-result note is missing.
  - Step 8: I checked AC-10 to AC-13 by hand in the browser, with curl and psql.
- Went wrong:
  - The agent did not show the plan again when I asked, and answered "No response requested."
  - The first draft of the malformed-JSON test was a placeholder that always passed without calling the app. I rejected it and asked for a real test, which now posts `{bad json` and expects a readable 400.
  - The agent tried `git stash` to compare check results. I refused, because it would have hidden my uncommitted edits.
- Changed by hand: I created `.env` myself. Deviations from the plan:
  - The HTML pages live in `views/`, not `public/`, so `/groups.html` cannot be fetched past the sign-in check.
  - The test helper exposes `base` for raw `fetch` calls.
  - Tests use `TEST_DATABASE_URL`, or `DATABASE_URL` with `_test` appended, and never touch the dev database.
  - Rewrote AC-10 to also cover /api/groups, and renamed the 401 test to carry AC-10.

## 2026-12-13 · Slice 2: joining a study group (AC-14 to AC-18)
- Goal: Build slice 2 from SPEC.md and nothing else: a signed-in student joins an active group with free places, and the four refusals (full 409, already a member 409, closed or missing 404, not signed in 401).
- Autonomy: Claude Code in "ask before edits" mode. It may read any file and run `npm test`, `npm run coverage` and `node checks/*.mjs` without asking. It must ask before every file write, every other command, and everything on the "Always ask before" list in AGENTS.md. It never commits or pushes: I make every commit myself.
- Checkpoints (the agent stops and waits for me at each):
  1. After the plan, before any code.
     - Done: I reviewed the plan against three questions. The rule is in the service (joinGroup, inside a transaction with SELECT ... FOR UPDATE on the group row), not in the route. 401 comes from requireApiAuth before the service, and there is no 403 because any signed-in student may join any active group. Nothing extra: no migration (memberships already has PRIMARY KEY (group_id, user_id)), no new dependencies, and MCP join_group, leaving a group and "already joined" on load are out of scope. I asked for three changes (see "Changed in review") and approved the plan with manual approval of every edit, not auto mode.
  2. After the failing tests for AC-14 to AC-18 are written, before any code that makes them pass.
     - Done: 17 new tests were written first: 11 unit tests in test/services/join.test.js and 6 HTTP tests in test/http/join.test.js. All failed for the right reason: the unit tests with "joinGroup is not a function"; the HTTP tests with 404 because the route did not exist yet; AC-17 failed on the message text, so it tests the text and not only the status; AC-18 got 404, not a false pass. The 15 old tests still passed (32 tests, 15 pass, 17 fail). I did not commit failing tests: the unit tests are committed with the service, the HTTP tests with the route. The race test is probabilistic, so I decided to check the lock in the code at step 3.
  3. After the join service and its route pass the tests: I check the rows in `memberships` with psql.
     - Done: npm test 32/32, coverage 100% on services and 98.29% overall. In psql on the test database: Ana's join added exactly one row in "Databases weekly"; there are no duplicate memberships; the race group holds exactly 2 members (limit 2). Boris won the race in my run, and Carla got 409 and has no row anywhere. The agent pointed out that Number() accepts 0x2 and 1e1; I had a digits-only check added in the route, since the URL format is an HTTP concern, and 0x2 and 1e1 added to the AC-17 HTTP test.
  4. After the Join button on the groups screen: I join, then try the full group and a double join, in the browser.
     - Done: in the browser, Ana joined "Databases weekly" (3 → 2 free places, still 2 after reload); Carla got "Group Full" on "Linear algebra duo"; Boris got "You are already in this group" on "Algorithms exam prep"; closing "Databases weekly" in psql and pressing Join gave "Group not found"; deleting the sid cookie and pressing Join sent me to /login; Tab and Enter work with a visible focus outline. psql matched the screen: Ana's row in "Databases weekly", no row for Carla, no duplicates. With the server stopped, Codespaces' port forwarder still answers (502), so the page shows the general "could not … right now" message; "Could not reach the server" appears only when the browser is offline. Known limits, as planned: the page doesn't show which groups you're already in, a refused card keeps its number until reload, and there is no Sign out button (switching users means deleting the sid cookie). Keyboard focus is lost after a successful join (the button becomes disabled); noted for later.
- Results per step:
  - Step 1 (seed): added Carla, a student in no group; npm test still 15/15. Committed.
  - Step 3 (data layer + service): service tests 18/18 pass with 100% lines, branches and functions on src/services/; npm test 26 pass, with only the 6 HTTP join tests failing until the route exists. I checked in src/data/groups.js that inGroupTransaction locks the group row with SELECT ... FOR UPDATE inside BEGIN/COMMIT, rolls back on error and always releases the connection, and that all its SQL is parameterized. I checked that listActiveGroups was kept when the service file was rewritten. Committed with test/services/join.test.js.
  - Step 4 (route): POST /api/groups/:id/join behind requireApiAuth; the user comes from the session; JoinError codes map to 404/409/409; a digits-only id check comes first; any other error goes to the 500 handler. npm test 32/32. Committed with test/http/join.test.js.
  - Step 5 (Join button): Join per card with pending, success, refused, 401 and network states, all text via textContent; npm test 32/32. Committed.
  - Proving the tests bite: I commented out the three rule lines in joinGroup (not found, already a member, full); npm test showed 9 failures naming AC-15, AC-16 and AC-17. git restore put the rule back and the suite passed again (32/32). CI on GitHub: test job green.
- Status codes by hand (curl, two users from the seed): Ana joining "Databases weekly" gave 201 with freePlaces 2; Carla joining the full "Linear algebra duo" gave 409 "Group Full"; no cookie gave 401; Ana joining again gave 409 "You are already in this group"; Carla joining the closed group gave 404 "Group not found". No 403: slice 2 has no owner-only action. The owner-only rule (only the group owner schedules, reschedules or cancels a session, others get 403) is planned for the sessions slice.
- Delegated: Claude Code (Opus 5.5) read SPEC.md and AGENTS.md and wrote the plan. After review it worked one step per turn, stopping after each for me to test, read the diff and commit:
  - Step 1: added Carla to `scripts/seed.js`.
  - Step 2: wrote the failing tests first, `test/services/join.test.js` (11 unit tests, fake store) and `test/http/join.test.js` (6 tests that count rows in `memberships`, including the race on a one-place group the test sets up itself), and ran them to show 17 failing for the expected reasons.
  - Step 3: `inGroupTransaction` in `src/data/groups.js`, and `joinGroup` and `JoinError` in `src/services/groups.js`, plus the id range check I asked for.
  - Step 4: the route in `src/routes/groups.js`, plus the digits-only id check I asked for.
  - Step 5: the Join button and its states in `public/groups.js` and `public/styles.css`.
  - Step 6: the Traceability rows for AC-2, AC-4 and AC-14 to AC-18 in SPEC.md, and this entry.
  - It ran npm test, npm run coverage and the checks itself; I ran the tests again, read every diff, checked the database in psql and the screen in the browser, and made every commit. It did not touch "Spec vs result", dependencies, migrations or CI.
- Went wrong:
  - The first always-ask test failed: the session was in auto mode, so Claude installed dayjs without asking. I uninstalled it, left auto mode, and re-ran the test in a fresh session, where Claude asked before npm install and I said no.
  - A gap the tests missed, found by the agent after step 3: a group id above the Postgres integer range (2147483647) passed the service's check and would have given a 500. The agent proposed handling it in the route; I had it put in the service instead, so the future MCP join_group gets the same "Group not found". Fixed in its own commit, with 2147483648 added to the AC-17 unit test.
- Changed by hand: I wrote the slice 2 criteria (AC-14 to AC-18) in SPEC.md, the four new always-ask items in AGENTS.md, the autonomy line and checkpoints in this entry, the checkpoint results, and the architecture note in SPEC.md. I wrote no app code by hand: every code change came from the agent after I reviewed it. To prove the tests bite, I commented out the three rule lines in joinGroup and put them back with git restore. I split the commits by step, and amended the id-range commit so it includes its test.
- Changed in review: the plan already kept the rule in the service, used 401 from requireApiAuth with no 403, and added no dependencies or migration. I changed three things: the agent must not write the Spec vs result note (that is mine); the AC-2 and AC-4 traceability rows also get the new tests; the race test sets up its own one-place group on the test database instead of relying on seed data.
- Plan (approved after review):
  - Migration: none. `memberships` already has PRIMARY KEY (group_id, user_id), which backs AC-16. No dependencies (dayjs stays uninstalled).
  - Endpoint: POST /api/groups/:id/join, no body; the user comes from the session. 201 joined · 401 not signed in (requireApiAuth) · 404 closed, missing or non-numeric id · 409 already a member (checked before full) · 409 "Group Full" · 500 existing handler, no stack trace.
  - Rule: joinGroup in src/services/groups.js throws JoinError (not_found / already_member / full); the messages live in the service so the future MCP join_group returns the same text.
  - Race: the data layer runs the join in a transaction with SELECT … FOR UPDATE on the group row; the service decides inside it; a 23505 unique violation is mapped to already_member as a backstop.
  - Authorization: 401 from requireApiAuth; any signed-in user may join any active group, so no 403 in this slice.
  - Files: scripts/seed.js (add Carla, no memberships), src/data/groups.js, src/services/groups.js, src/routes/groups.js, public/groups.js, public/styles.css, SPEC.md Traceability only.
  - UI per card: Join → "Joining…" → "You joined this group", free places −1, button "Joined"; errors in a role="alert" line; 401 → /login; network failure message; textContent only.
  - Tests: test/services/join.test.js (AC-14 to AC-17, fake store, 100% service coverage); test/http/join.test.js (AC-14 to AC-18 on the test DB, counting rows in memberships, including two simultaneous joins for the last place in a group the test creates itself).
  - Steps, each tested and committed by me: 1 seed Carla · 2 failing tests (checkpoint 2) · 3 data + service · 4 route (checkpoint 3, psql) · 5 Join button (checkpoint 4, browser) · 6 Traceability and log.
  - Out of scope: MCP join_group (AC-9), leaving a group (AC-7), showing "already joined" on load.

## 2026-12-14 · Slice 3: MCP tools open_groups and join_group (AC-9, AC-19 to AC-22)
- Goal: Make the project's MCP server a second front door to the same rules: `open_groups` calls `listActiveGroups` and `join_group` calls `joinGroup`, acting as the user who owns `MCP_TOKEN`. Nothing else.
- Autonomy: Claude Code in "ask before edits" mode, never auto mode. It may read any file and run `npm test`, `npm run coverage`, `node checks/*.mjs` and `node mcp-server/check.mjs` without asking. It must ask before every file write, every other command, and everything on the "Always ask before" list in AGENTS.md (adding an MCP tool and any migration are on it). It never commits or pushes: I make every commit myself.
- Checkpoints (the agent stops and waits for me at each):
  1. After the plan, before any code.
     - Done: see "Changed in review". I approved the plan with manual approval of every edit, not auto mode.
  2. After the failing tests for AC-9 and AC-19 to AC-22 are written, before any code that makes them pass.
     - Done: 50 tests, 33 pass, 17 fail for the right reasons: the course filter did not exist yet (AC-19 unit tests), `userIdForToken` did not exist (AC-22 unit tests), and `mcp-server/tools.js` did not exist (every test in `test/mcp/`). The old tests still passed. Decision: the course code matches regardless of case and surrounding spaces.
  3. After the token check and the two tools pass the tests: I check with `grep` that `mcp-server/` contains no SQL and imports `src/services/`, and run `node mcp-server/check.mjs -- npm run --silent mcp`.
     - Done: `grep -rniE "\b(select|insert|update|delete)\b\s" mcp-server/` finds nothing. `tools.js` requires only `src/services/groups` and `src/services/tokens`; `server.js` requires `src/db` and the `src/data/` factories only to build the data layer it hands to the services, the same way `src/app.js` does for the routes. `check.mjs` 12/12 through `npm run --silent mcp`, and 12/12 with no `.env`, no database and no token, as CI runs it. npm test 50/50, services 100%, 98.53% overall.
  4. After it works end to end: I call `join_group` through the MCP server with a real token and check the row in `memberships` with psql, and the same refusal messages as the API.
     - Done: with a new token for Carla on the dev database, `open_groups` CS305 listed "Databases weekly" with its free places; `join_group` gave "You joined this group"; the same call again "You are already in this group"; "Linear algebra duo" gave "Group Full"; the closed group "Group not found"; a bogus token "A valid MCP_TOKEN is required". psql: exactly one new row, Carla in "Databases weekly", and nothing from the refused calls. Before this, the agent's own run through a pipe found the stdin bug (see "Went wrong").
- Results per step:
  - Step 1 (token storage): migration `002_mcp_tokens.sql`, `src/data/tokens.js`, `newToken`/`hashToken` in `src/services/tokens.js`, and `npm run token -- <email>`. Only the SHA-256 hash is stored; the token is printed once. Committed.
  - Step 2 (failing tests): `test/services/tokens.test.js` and `test/services/groups.test.js` additions, `test/mcp/tools.test.js`, `test/mcp/server.test.js`. 17 failing as expected (checkpoint 2). Committed with the code that makes them pass.
  - Step 3 (services): course filter in `listActiveGroups` (case and spaces ignored; no course code keeps the old behaviour for `/api/groups`), `userIdForToken` and `TokenError`. 26/26 service tests, services 100%. Committed.
  - Step 4 (MCP wiring): `mcp-server/tools.js` with `open_groups` and `join_group`, token checked first, refusals returned as `isError` with the service's own message, other errors logged to stderr only; `server.js` lists the tools, opens the database only on the first project-tool call and waits for async replies; the `mcp` script loads `.env`. 50/50, `check.mjs` 12/12 (checkpoint 3). Committed.
  - Step 5 (end to end and docs): found and fixed the stdin bug with a test first; 51/51, services 100%, `check.mjs` 12/12. SPEC.md: `open_groups` "who may call it" is now "the token's owner"; Traceability rows for AC-9 and AC-19 to AC-22. `mcp-server/README.md` and `.env.example` explain how to make a token. Committed in two commits (fix, docs).
- Delegated: Claude Code (Opus 5.5) wrote the plan, then worked one step per turn: the token table, data and service; the failing tests; the course filter and `userIdForToken`; `mcp-server/tools.js` and the server wiring; the stdin fix with its test; the SPEC, README and `.env.example` changes. It ran npm test, coverage, `check.mjs` and the course checks itself, and ran a first end-to-end check on the test database. I read every diff before approving it, ran all checks again myself, ran checkpoint 4 on the dev database, and made every commit.
- Went wrong:
  - The agent first wrote test files with cat/heredoc and sed. I refused and had it use its normal file edits.
  - The token files were first named with "mcp" in the path (`src/data/mcpTokens.js`), which `checks/ex3.mjs` would have flagged as SQL in MCP code. Renamed before any commit.
  - The agent's end-to-end run through a pipe showed that closing stdin ended the database pool while `join_group` was still running, so the reply was "Could not reach the database right now" instead of "You joined this group". The tests had missed it because they never close stdin early. The agent first added a failing test (`runToEnd` in `test/mcp/server.test.js`), then changed `server.js` to wait for calls still in progress before `pool.end()`.
  - Screenshots I shared showed `MCP_TOKEN` from `.env`. I deleted every row in `mcp_tokens` with psql and made a new token. I now close `.env` before taking screenshots.
  - Known limit, not fixed: a line that is not valid JSON still crashes the MCP server, as in Exercise 1.
- Changed by hand: I wrote AC-19 to AC-22 in SPEC.md, the autonomy line and checkpoints of this entry, and the checkpoint results. I replaced the token in `.env`, deleted the old token rows, and ran checkpoint 4 myself. I wrote no app code by hand.
- Changed in review: In review the agent pointed out that `mcp-server/server.js` requires `src/db` and `src/data/` to build the data layer; I kept it, because the tools themselves only call services and this is the same wiring `src/app.js` does for the routes.

## 2026-12-14 · Slice 4a: study sessions and my_upcoming_sessions (AC-8, AC-23 to AC-28)
- Goal: Build slice 4a from SPEC.md and nothing else: a `sessions` table; the group owner schedules and deletes sessions, everyone else gets 403; a group page with its upcoming sessions; and the MCP tool `my_upcoming_sessions` calling the same service.
- Autonomy: Claude Code in "ask before edits" mode, never auto mode. It may read any file and run `npm test`, `npm run coverage`, `node checks/*.mjs` and `node mcp-server/check.mjs` without asking. It must ask before every file write, every other command, and everything on the "Always ask before" list in AGENTS.md (a migration, a new MCP tool and changes to the seed are on it or close to it). It never commits or pushes: I make every commit myself.
- Checkpoints (the agent stops and waits for me at each):
  1. After the plan, before any code.
    - Done: the plan keeps every rule in src/services/sessions.js (owner-only 403, validation 400, duplicate start time 409 with the 23505 backstop, missing or closed group 404) and the messages in the service, so my_upcoming_sessions gets the same text. Order of checks: 404 → 403 → 400 → 409, so a non-owner learns nothing from validation. No new dependencies; the plan column is added now for slice 4b. I asked for four changes (see "Changed in review").
  2. After the failing tests for AC-23 to AC-28 are written, before any code that makes them pass.
    - Done: 67 tests, 50 pass, 17 fail. Every old test still passes. The failures are all new and for the expected reasons: src/services/sessions and src/data/sessions do not exist yet (the unit test file fails as a whole), relation "sessions" does not exist, the seed has no SESSIONS export, and tools/list has no my_upcoming_sessions. New: test/services/sessions.test.js (21 unit tests with fake stores and a fixed clock), test/http/sessions.test.js (11 tests counting rows on the test database), test/mcp/sessions.test.js (4 tests). I did not commit the failing tests; they go in with the code that makes them pass.
  3. After the migration, service and routes pass: I check the rows in `sessions` with psql and the status codes 201, 400, 403, 409 and 204 with curl.
    - Done: I ran npm run migrate and npm run seed on the dev database myself; psql showed the three seeded sessions. With curl as Ana: 201 "Session scheduled", the same time again 409, a past time 400; as Boris 403 for scheduling and removing; without a cookie 401. psql showed exactly one new row, and after Ana's DELETE (204) it was gone. npm test: 80/86, the 6 failures are the MCP tool (step 4) and the group page (step 5). Services 100%.
  4. After `my_upcoming_sessions` passes: I check that `mcp-server/` has no SQL and run `node mcp-server/check.mjs -- npm run --silent mcp`, then call the tool with a real token.
    - Done: grep for SQL words in mcp-server/ finds nothing; node mcp-server/check.mjs -- npm run --silent mcp 12/12; ex3 "at least three project tools" now passes. With real tokens on the dev database: Boris got his two upcoming sessions of "Algorithms exam prep", soonest first, and not the past one; Carla got "You have no upcoming study sessions"; a bogus token got "A valid MCP_TOKEN is required".
  5. After the group page: I schedule and delete a session in the browser as the owner, and check that a member sees no form.
    - Done: in the browser as Ana I scheduled a session on "Algorithms exam prep", got "There is already a session at that time" for the same start time, and deleted a session; the list updated without a reload. As Boris the page showed the sessions but no form and no Delete buttons. npm test 86/86, services 100%, ex2 32/32, ex3 13/18 (the rest is slice 4b and 4c).
- Results per step:
  - Step 3 (migration, data, service, routes): 003_sessions.sql with UNIQUE (group_id, starts_at); src/data/sessions.js holds all session SQL; src/services/sessions.js holds every rule and message (404 → 403 → 400 → 409, 23505 backstop); src/routes/sessions.js has no rule, user only from the session, digits-only ids. Seed adds 2 future and 1 past session to "Algorithms exam prep". Committed with the unit and HTTP tests.
  - Step 4 (MCP): my_upcoming_sessions in mcp-server/tools.js checks the token first and calls only listUpcomingSessionsForUser; SessionError is returned as a tool refusal like the others; server.js adds sessions to the lazily built deps. 85/86 tests (only the step 5 page test fails), check.mjs 12/12, no SQL words in mcp-server/. Committed.
  - Step 5 (UI): views/group.html and public/group.js with loading, empty, error and success states; the form and Delete buttons only for the owner; all text via textContent; the picker's local time sent as an ISO string with Z. A "View sessions" link on each card on /groups. Traceability rows for AC-8 and AC-23 to AC-28 in SPEC.md. Committed.
- Delegated: Claude Code (Opus 5.5) wrote the plan, the failing tests (unit, HTTP and MCP), the migration, data layer, service, routes, the MCP tool, the group page, and the Traceability rows. It ran the tests and checks itself. I approved every edit, ran migrate and seed myself, did checkpoints 3 to 5 by hand (curl, psql, MCP with real tokens, the browser), and made every commit.
- Went wrong:
  - The first test run at checkpoint 2 failed on every database test with ECONNREFUSED: the codespace had restarted overnight and Postgres was not running. The agent found the cause and started it with `sudo service postgresql start` after my approval, and the tests ran again.
  - In review I wrongly told the agent that `checks/project.mjs` did not exist. It checked with `ls checks/`, showed that it does, and still kept to my request to verify with `checks/ex2.mjs` and `checks/ex3.mjs`.
- Changed by hand:
  - I ran npm run migrate and npm run seed on the dev database myself, and made a new MCP token afterwards because the seed deletes all tokens.
- Changed in review: I wrongly thought checks/project.mjs did not exist and asked for checks/ex2.mjs and checks/ex3.mjs instead; the agent pointed out that it does exist and kept to my request. I replaced its weaker SQL grep with the exact one checks/ex3.mjs uses. I approved updating the tool names in test/mcp/server.test.js, because adding my_upcoming_sessions changes the spec, not a rule. It must still ask before npm run migrate and npm run seed on the dev database.

## 2026-12-14 · Slice 4b: suggested session plan (AC-5, AC-29 to AC-33)
- Goal: Build slice 4b from SPEC.md and nothing else: src/services/suggest.js calls Gemini with only the session title and notes, with a timeout, a fallback and output checks; an owner-only suggest endpoint; a "Suggest plan" button and an editable plan field in the schedule form; the plan saved with the session.
- Autonomy: Claude Code in "accept edits" mode: it edits files without asking but must ask before every command and everything on the "Always ask before" list in AGENTS.md (sending user data to a third-party model is on it). Never auto mode. It stops at each checkpoint; there I review git diff (especially test/), run the tests and checks, and make every commit myself.
- Checkpoints (the agent stops and waits for me at each):
  1. After the plan, before any code.
    - Done: the plan names Gemini only in src/services/suggest.js (key in the x-goog-api-key header, never in the URL), with AbortSignal.timeout(5000) and one catch that returns the fallback for no key, timeout, 429, errors and invalid answers. The owner check runs before the model is called; only the title and notes are in the prompt and nothing is logged. createApp does not read the environment, so tests can never reach Gemini even with a key in .env. No migration (sessions.plan exists), no new dependency. I approved it in accept-edits mode.
  2. After the failing tests, before any code that makes them pass.
    - Done: 90 tests, 87 pass, 3 fail. Every old test passes; no line of an existing test was removed (git diff test/services/sessions.test.js shows only additions). The failures are the expected ones: test/services/suggest.test.js cannot load src/services/suggest.js yet, and two AC-33 tests fail because the plan is not saved yet. One new AC-33 test (empty plan adds no plan key) already passes, as a guard for step 2. All tests use a fake client or a fake fetch.
  3. After suggest.js and the endpoint pass: I check with curl as owner and member, with no key, and the ex3 model checks.
    - Done: with no GEMINI_API_KEY, after restarting the server: as Ana, suggest gave 200 with an empty plan and "Suggestion unavailable, write the plan yourself"; as Boris 403; without a cookie 401; for the closed group 404 "Group not found"; an empty title 400. The sessions count was 3 before and after, so a suggestion saves nothing. Scheduling with a plan gave 201 and psql showed the plan trimmed; "plan": 42 gave 400 "Plan must be text". npm test 108/108 (0 cancelled), services 100%, ex3 16/18 with all five model checks passing. grep shows Gemini only in src/services/suggest.js.
  4. After the UI: I try "Suggest plan" in the browser with no key, then save a session with an edited plan and check the row in psql.
    - Done. The supervisor approved Checkpoint 4 after the manual browser check of suggesting a plan without a key and scheduling with an edited plan. During that check the student supplied PostgreSQL verification from `SELECT title, plan FROM sessions ORDER BY id DESC LIMIT 1;`. The query returned one row titled "Graphs" with the following persisted plan.
      1. Review graph representations and weighted graphs (10 min).
      2. Explain Dijkstra's shortest path algorithm (15 min).
      3. Solve a practical example together (20 min).
      4. Discuss time complexity and common mistakes (10 min).
      5. Summarize key concepts and answer questions (5 min).
- Results per step:
  - Steps 1, 2 and 4 (unit tests, service, route): src/services/suggest.js is the only file that names Gemini (key in the x-goog-api-key header), with AbortSignal.timeout(5000) and one catch returning the fallback; the prompt holds only title and notes; POST /api/groups/:id/sessions/suggest checks the owner before the model and saves nothing; scheduleSession accepts an optional plan (max 1000). Committed with the unit tests.
  - Step 3 (HTTP tests). The eight tests in `test/http/suggest.test.js` cover scheduling after the no-key fallback, access refusals, group lookup, invalid input, suggestions leaving sessions unchanged, and saving or rejecting an edited plan.
  - Step 5 (UI). In `views/group.html` and `public/group.js`, the owner can request a suggestion using the title and notes. The form shows progress, keeps a draft on fallback and asks before replacing it. Scheduling sends the edited plan and omits the notes.
  - Step 6. Documented optional Gemini settings in `.env.example` and linked AC-5 and AC-29 through AC-33 to existing tests in `SPEC.md`. The supervisor retains the Spec vs result section.
  - Final verification: npm test 119/119, with zero failures, cancellations or skips. Services have 100% line, branch and function coverage. Overall coverage is 99.10% lines, 95.54% branches and 96.63% functions. Both coverage gates passed. git diff --check passed. No existing tests were removed, renamed or weakened.
  - Exercise 3: 17/18 checks passed. The remaining failure is acceptance criterion traceability for AC-6 and AC-7. Both require genuine implementation and tests outside Slice 4b. I did not allow the agent to rename unrelated tests or modify the checker to make it pass.
  - Outstanding outside Slice 4b. AC-6 requires an empty list and "No study groups found for this course" for invalid or unknown course codes. AC-7 requires membership cancellation to free a place immediately for another registration. Both remain project-wide requirements without matching tests.
- Delegated: Claude Code wrote the implementation plan, failing tests, model service, suggestion endpoint and session plan persistence. Work temporarily moved to OpenAI Codex during Slice 4b. Codex reviewed the HTTP tests and UI implementation, completed Step 6 documentation and verification, investigated the missing AC-6 and AC-7 traceability, and performed a final review against commit 2348a16. After my approval, it corrected the formatted plan length limit and the privacy hint, added three regression tests and reran the verification checks. I retained control over scope, checkpoint approval, commits and pushes.
- Went wrong:
  - Checkpoint 3: npm test showed 0 failures but 9 tests cancelled (cancelledByParent). The fake model in the AC-30 timeout test only waited for the abort signal, so Node saw nothing left to run and cancelled that test and the 8 after it in test/services/suggest.test.js. The agent changed only that fake to keep a timer open like a real request; no assertion changed. Lesson: "fail 0" is not enough, check that pass equals tests.
  - My first curl run at checkpoint 3 hit the server I had started before the changes, so every suggest call gave 404 and the plan was ignored. I restarted npm start and ran the checks again; the two sessions the old server created were deleted as Ana (204).
  - During Step 6, PostgreSQL was stopped. After I approved starting it, the sandbox still could not access the database or bind the required local HTTP ports. I approved running the verification commands outside the sandbox. The successful reruns passed all tests and both coverage gates.
  - The final review found that five valid 200-character points could produce a formatted plan of 1,014 characters, exceeding the scheduling limit of 1,000. The original tests checked the limits separately and missed their interaction. I requested a correction and regression tests.
  - The privacy hint incorrectly implied that the session title was not saved. I requested clearer wording distinguishing model inputs from saved session data.
  - The structural checker still reports missing AC-6 and AC-7 test names. Investigation showed that these are genuine outstanding requirements, not merely missing labels. I kept the failure visible rather than artificially satisfying the checker.
- Changed by hand:
  - I ran the manual checkpoint checks using curl, the browser and psql.
  - I restarted the application after discovering that my original curl requests were reaching an outdated server.
  - I verified the no-key fallback and saved an edited plan for the session titled "Graphs", then checked the persisted plan in PostgreSQL.
  - I reviewed the agent's reports, approved the necessary verification commands and decided how to resolve the two final review findings.
  - I completed the Spec vs result section myself. I wrote no application code by hand.
- Changed in review:
  - Five 200-character points produced a 1,014-character plan after formatting. Suggestions now use the existing 1,000-character scheduling limit after adding bullets and line breaks. Longer plans trigger the usual fallback without truncation. Regression tests cover 1,000, 1,001 and 1,014 characters and a shorter valid plan.
  - The privacy hint implied that the title was never saved. It now distinguishes what goes to the model from what scheduling saves and explains that notes are not stored separately.
  - Successful model responses were tested with fakes. The student verified the no-key browser flow and the saved plan above. Successful model responses were tested with fakes during development. The student verified the no-key browser flow and the saved plan above. Live-provider verification was performed separately after the Slice 4b commit, as documented below.
- Additional live-provider verification: Gemini 2.5 Flash returned HTTP 404 because it is no longer available to new users. I verified the API key and available models, then switched to gemini-3.5-flash-lite and restarted the application. The live model successfully generated four valid bullet points for a Binary search trees session. I manually added a fifth point, scheduled the session and verified the edited plan in PostgreSQL. Updated .env.example to use the working model. No application code, timeout, validation rules or tests were changed.

## 2026-12-14 · Slice 4c · Course search and membership cancellation (AC-1, AC-6, AC-7)

- Goal and plan. Starting from `4e2ee9d` and 119 passing tests, trace the existing search and join paths, write failing tests, implement search, then cancellation in the backend and browser, and verify each step before updating traceability.
- Delegated. Codex investigated, wrote the tests, implemented the approved changes and ran verification. The supervisor approved the decisions and checkpoints, performed the browser checks and retained control of Spec vs result, commits and pushes.
- Approved search behavior. Reuse the shared course filter for `GET /api/groups`. Omit `courseCode` to browse all active groups. Match trimmed codes case-insensitively, including full groups. Blank, repeated or unmatched values return no results. Search uses no invented code format. Show all clears the filter. Retry uses the last submitted value and stale responses cannot replace newer results.
- Approved cancellation behavior. Only a signed-in non-owner member of an active group can leave. `DELETE /api/groups/:id/membership` takes the caller from the session alone. The service checks the locked group, then permanently removes exactly that membership and recounts before commit. Joining uses the same group lock. The place becomes available at commit with no reservation. Success returns 200, an unsigned request 401, an owner 403, a closed, missing or invalid group 404, and a nonmember or repeat request 409. Unexpected errors return 500.
- Approved UI. Expose `leaveableGroupIds` alongside the HTTP list, preserving group objects and MCP contracts. Keep Join and require confirmation for Leave group. Use server counts, disable conflicting actions while pending and refresh eligibility under the submitted filter. Keep SQL in the data layer and the existing capacity calculation, membership constraints and join rules.

### Checkpoints

1. Tests first. Added 37 tests. All 119 baseline tests and four new guards passed. The other 33 failed as expected (123/156 passing). No existing assertions changed.
2. Search. 131/156 passed. One AC-6 HTTP assertion also expected the deferred AC-7 metadata. All six empty-result queries independently returned 200 and empty groups. The other 24 failures were AC-7 cases. The original assertion stayed in place.
3. Cancellation backend. 153/156 passed, including the deferred AC-6 assertion and all 21 AC-7 backend tests. A failed recount rolled back the deletion. Concurrent cancellations freed one seat and only one competing registration won it. Leaving removed the group's sessions from the departing member's personal feed while preserving the sessions and the owner's feed. Three browser cases remained.
4. Browser controls. 156/156 passed after adding confirmed cancellation, pending controls, feedback and eligibility refresh in `public/groups.js`. The browser tests execute the shipped script with DOM and fetch doubles.
5. Final verification. PostgreSQL needed starting. The identity preflight confirmed `studygroups_test` (OID 16390), distinct from `studygroups` (OID 16384). Only test fixtures were reset. `npm test` and both `npm run coverage` passes each ran 156/156 with zero failures, cancellations, skips or todos. Services reached 100% lines, branches and functions. Overall coverage reached 99.38% lines, 97.03% branches and 96.97% functions. Both existing gates passed. `node checks/ex3.mjs` passed 18/18 and `git diff --check` passed. All final verification commands exited 0.

### Supervisor browser evidence

- AC-1 and AC-6. Valid searches showed the matching active groups, including full MA102. Malformed, nonexistent, blank and closed-only searches cleared the cards and showed "No study groups found for this course". Offline search offered Try again. After editing the input to MA102 without submitting, retry still requested XX999. Submitting MA102 then showed Linear algebra duo. The layout fit a 600 px viewport.
- AC-7. In two independent sessions on the isolated test database, Carla first saw "Group Full" for MA102. Boris confirmed cancellation, saw "You left this group" and lost the Leave group button as free places rose from 0 to 1. Carla joined from her existing session. Free places returned to 0, Joined and Leave group appeared, and "You joined this group" replaced the refusal.

### Limitations and handoff

- Known low-severity display issue. After a student joins in one tab and leaves in another, an in-place refresh of the first tab can remove Leave group while leaving Joined disabled. The card retains its local joined flag. Resubmitting the search, choosing Show all or reloading rebuilds the card. This was identified in review and remains unfixed in Slice 4c.
- AC-3 remains a separate outstanding requirement for organizer-only visibility of the member list. Exercise 3 searches combined test text for substrings, so `AC-30` can satisfy a search for `AC-3`. The 18/18 structural score cannot establish that the roster behavior works. Neither AC-3 nor the checker changed.
- The eventual commit must include the three new untracked files `test/browser/groups.test.js`, `test/http/leave.test.js` and `test/services/leave.test.js` alongside the tracked changes.

## Exercise 4 — Step 1: Environment configuration and test database isolation

- **Investigation.** At `f992e78`, both required startup checks accepted whitespace. The template omitted two of eight inputs and implied OAuth was active. Comparing raw database URLs could miss equivalent targets or allow a remote reset.
- **Tests first.** The student ran 44 new isolated tests in `test/config/`. Startup had 12 passes and 2 expected failures. Database selection had 6 passes and 24 expected failures. All 26 failures were expected.
- **Approved changes.** The existing guards in `src/db.js` and `src/app.js` reject blank values while preserving nonblank inputs and error messages. `test/helpers/db.js` checks original paths and local database identity before pool creation, migration or seeding. A safe local override can accompany a hosted application URL. `.env.example` documents sources, adds `TEST_DATABASE_URL` and `SEED_PASSWORD`, and labels the public origin and OAuth settings deferred. Optional model fallback, authentication and MCP contracts remain unchanged.
- **Isolated verification.** The agent received only file-level failures in the sandbox. Individually approved retries outside it passed both suites. The student also verified 14/14 startup and 30/30 database cases.
- **Database preflight.** The student confirmed local PostgreSQL 15, with `postgres` owning port 5432 on `127.0.0.1` and `::1`. Read-only checks identified `studygroups` (OID 16384) and `studygroups_test` (OID 16390). The student cleared inherited settings and supplied an explicit local `TEST_DATABASE_URL` for tests and coverage.
- **Student results.** All 200 tests passed, including the previous 156, with zero failures, skips or cancellations. Service lines, branches and functions reached 100%. Both coverage gates passed, the Exercise 3 structural checker scored 18/18 and `git diff --check` was clean. Empty and whitespace-only values for each of `SESSION_SECRET` and `DATABASE_URL` produced four exits with code 1 before listening. Errors named the variable without exposing values. Git ignored `.env`, listed no tracked copy and showed `.env.example` modified.
- **Limits.** Startup checks presence only. Database availability and secret strength remain unchecked. URLs cannot prove physical identity through proxies or tunnels. OAuth is unimplemented and AC-3 remains deferred until after Exercise 4. Historical secret exposure has not been investigated. Production deployment remains unverified.

## Exercise 4 — Step 2: Credential review and prevention

- The agent reviewed 79 tracked paths and 184 distinct blobs across 37 commits reachable from local refs and reflogs. Filename, assignment, credential signature, URL and entropy checks found placeholders, demo and test values, and no apparent private credentials. Only `.env.example` was tracked among environment files.
- The student independently confirmed the inventory and found zero historical matches for recognizable Gemini, Google OAuth, GitHub credential or private key formats. Only `.env.example` matched sensitive filenames. The supervisor reviewed 13 screenshots of the student's broader search. Visible hits included authentication code and documentation alongside examples and fixtures. None showed an apparent private credential.
- The student privately replaced a known local session placeholder shorter than 32 characters. Verification confirmed a configured value of at least 32 characters that passed the placeholder check. Startup on port 3000 and browser login succeeded. The tree stayed clean and `.env` remained ignored and untracked.
- Earlier records document an MCP token exposed in a screenshot, then revoked and replaced. Rotate or revoke exposed credentials at the issuer before considering history cleanup. Keep values out of prompts, logs, reports and screenshots.
- Added ignore rules for local configuration, credential JSON, keys and database dumps. Searches can miss unfamiliar formats and material outside local history. Ignore rules cannot protect tracked content.
- Before deployment, provision independent random session secrets and production credentials, review account access and isolate database targets. Public demo passwords allow predictable logins. The seed/reset procedure can erase data and must never run on production or Neon. Keep database tests and coverage on verified disposable local PostgreSQL. AC-3 remains deferred until after Exercise 4.

## Exercise 4 — Step 3: Production provisioning

- Added `npm run provision:production` for the student to run privately after review. Shared the demo records and timing without importing the destructive seed. Inlining the extracted declarations reproduced the original seed source, including its exports.
- The command uses a validated Neon target, hidden confirmations and independent bcrypt hashes at cost 10. A single transaction locks and checks all five application tables before inserting 3 users, 4 groups, 6 memberships and 3 sessions. It leaves migration history alone.
- The initial fake client misread a multiline query. Fixed its whitespace handling. All 12 isolated tests passed with doubles, including cancellation, contention, rollback and sanitized errors.
- Initial provisioning rejected Neon's additional `channel_binding` parameter. Updated the validator and added regression tests for optional `channel_binding=require` with mandatory `sslmode=verify-full` in either order.
- Interactive password confirmation failed in Codespaces. Added optional `--password-file` for a temporary, caller-owned regular file with one link and mode 600. Both paths share the same safeguards. Added Git and Docker exclusions. All 19 focused tests passed with synthetic inputs and doubles.

### Student verification

- On the Neon `production` branch, `neondb` had three applied migrations and six tables. Repeating the migration command returned `Nothing to apply`.
- Provisioning succeeded with three distinct private passwords. The student verified initial counts of 3 users, 4 groups, 6 memberships, 3 sessions, 0 MCP tokens and 3 migrations, and confirmed removal of the temporary password file.
- The student accessed the application using Neon, created the session “Exercise 4 Neon verification” and independently confirmed session ID 4 and group ID 1 in the Neon SQL Editor.
- Local PostgreSQL listener and database identity preflight passed. Both coverage runs passed 219/219 tests each with zero failures or skips. Service coverage reached 100% for lines, branches and functions. Overall coverage reached 99.63% of lines, 97.78% of branches and 96.30% of functions. The Exercise 3 checker passed 18/18.

### Remaining limitations

Channel binding enforcement remains unconfirmed. Deleting the temporary file cannot guarantee erasure from snapshots. Docker exclusions await a build test. The development seed remains destructive and must never run on Neon or production. AC-3 remains deferred. Public deployment and OAuth remain unverified.

## What the agent did that I did not ask for

Slice 2 (joining a study group), read with `git diff dffe444 HEAD`:
- Changed slice 1 code while building slice 2: the free-places calculation in `src/services/groups.js` became a shared `freePlaces` helper used by `listActiveGroups` too, and `public/groups.js` got a `showFreePlaces` helper used by the list. Kept: behaviour is the same and the AC-11 tests still pass.
- Made every group card taller (`min-height` 8.5rem → 13rem in `public/styles.css`), which also changes the slice 1 list and its loading placeholders. Kept: it makes room for the Join button and the message line.
- Wrote more unit tests than the plan listed: a database error is passed on and not reported as a refusal, the last place leaves zero, a group over its limit counts as full, and a member of a full group is told they are already in it. Kept: each tests a real case.
- Added accessibility details I had not asked for: an id on each group name and `aria-describedby` on its Join button, and `aria-busy` while joining. Kept.
- First styled the card message with a negative margin and `!important`, then replaced it on its own with a `group-card__feedback` wrapper. Kept the second version.
- Updated the header comments of `src/routes/groups.js` and `public/groups.js`. Kept.
- Saved a memory note in its own Claude settings (outside the repository) to work one step per turn and leave testing, commits and "Spec vs result" to me. Kept; nothing in the repository.
- In auto mode, before I tightened the setup, it installed `dayjs` without asking. Removed (`npm uninstall dayjs`); `package.json` has no new dependency.
- Not done, as asked: no migration, no CI change in slice 2, no change to any test's assertions (only the titles got AC-2 and AC-4), and "Spec vs result" untouched.
- Added an empty line before "## Always ask before" in AGENTS.md. Harmless; kept.
- Left AGENT_LOG.md without a final newline. Cosmetic; fixed by hand.

Slice 3 (MCP tools):
- Updated the Commands section of AGENTS.md (the MCP server's environment variables and `npm run token`). It only adds commands and changes no rule. Kept.
- Exported `testDatabaseUrl` from `test/helpers/db.js` and added `replies` and a `runToEnd` helper to `test/mcp/server.test.js` for the new test. Kept.
- Made `server.js` close the database pool when stdin closes, so the process can exit. Kept; this is what later caused the stdin bug, now fixed and tested.
- Ran its own end-to-end check on the test database, creating a token there. Kept: it found the stdin bug, and it never touched the dev database.
- Saved a note in its own Claude settings to use file edits, not cat/heredoc or sed. Nothing in the repository.
- Not done, as asked: no new dependencies, no CI change, no change to an existing test's expected status or message, and "Spec vs result" untouched.

Slice 4a:
- updated the seed line in AGENTS.md and mcp-server/README.md to mention sessions. Documentation only. Kept.

Slice 4b:
- The agent also changed `public/styles.css`. Textareas share input styling and resize vertically. The outlined secondary button and wrapping suggestion row leave room for muted status text without shifting the form.
- Kept the CSS changes after review because they support the editable plan field, secondary action and suggestion status message.
- No new dependencies, migrations, MCP tools, CI changes or coverage threshold changes were introduced. The actual .env was not modified. Spec vs result remained reserved for me.

Exercise 4, Steps 4–5
- Added public database health checks, a readable 404 for all unmatched routes and sanitized diagnostics. Kept existing parser responses and authentication rules.
- Built studygroups:step45 using locked production packages. Isolated smoke test verified UID 1000, port 3000, 503 after 3065 ms, socket cleanup and /login availability during a simulated database outage.
- Five focused tests passed with 100% line, branch and function coverage for the health service. No live database, private environment files, destructive tests or full coverage run. Existing session MemoryStore warning remains.

Exercise 4 startup regression
- Supervisor reported 214/224 passing. The startup pool double lacked .on(), causing all ten failures when the server registered its idle error listener.
- The double now extends EventEmitter. The probe verifies exactly one error listener before app creation. Production code and existing assertions are unchanged.
- All 14 startup tests passed outside the sandbox after spawnSync returned EPERM inside it. No full suite rerun.
- Outstanding production limitation: express-session MemoryStore can leak memory and cannot share sessions across processes.

Exercise 4, Steps 4–5 — independent supervisor verification
- The Docker image built successfully and ran as the non-root user `node`. Image checks confirmed that private environment files, Git history, the seed script and tests were excluded.
- The container connected to Neon. `GET /health` returned HTTP 200 with `{"status":"ok","db":"ok"}`. The browser displayed the existing Neon verification session.
- An unknown page returned HTTP 404 and malformed JSON returned HTTP 400. Both responses included readable messages.
- In a separate container with the database unavailable, `GET /health` returned HTTP 503 with `{"status":"error","db":"down"}` while `/login` returned HTTP 200. The terminal logged `Database health check failed ECONNREFUSED`.
- The local PostgreSQL identity preflight passed. After the startup test double was corrected, both coverage runs passed 224/224 tests and both coverage gates passed.
- Service coverage reached 100% for lines, branches and functions. Overall coverage reached 99.47% for lines, 97.41% for branches and 96.52% for functions.
- The Exercise 3 checker passed 18/18 checks.
- A supervisor screenshot exposed credentials. Confirmation of credential rotation is pending. The MemoryStore production limitation remains open.

Exercise 4, Step 6 — CI prepared for supervisor review
- Replaced conditional fallbacks with Node 22, npm ci, independent test, coverage and Docker jobs. Retained MCP and spec checks. Each database job verifies its own PostgreSQL service before resets.
- Docker built from tracked inputs. A temporary cluster initialized under /tmp but sandbox socket restrictions blocked startup. No new suite results claimed. The independently verified baseline remains 224/224, 100% service lines, branches and functions, 99.47% overall lines.
- No tests skipped. GitHub runs, merge protection and the separately approved demonstration remain with the supervisor.

## Exercise 4 — Step 8 · Google sign-in

- Wrote focused tests first, then added optional Google OIDC with state, nonce, S256 PKCE, signed ID-token validation and single-use five-minute proofs. Migration 004 adds a nullable unique Google subject.
- Intentional security decision approved by the user. A verified Google email can outlive ownership of a third-party mailbox. Require an unambiguous existing account and its password before first linking. Subsequent sign-in uses the verified subject. No registration or email-based reassignment.
- Both login paths regenerate and save the session. Production requires HTTPS behind one trusted proxy with Secure, HttpOnly, SameSite=Lax cookies. Keep MemoryStore and pending proofs in one process for coursework only. Restarts lose sessions and proofs, multiple instances cannot share them, and memory use can grow. A production rollout at scale needs shared sessions and atomic proof consumption.
- 24 focused tests passed with doubles and locally signed fixtures. The new Google service reached 100% lines, branches and functions. No database runs, full coverage, live provider, Render or Neon verification. CI and existing thresholds unchanged.

### Step 8 · Independent supervisor verification

- The supervisor verified the local PostgreSQL listener and database OIDs. Both local coverage runs passed 234/234 tests each, with zero failures and zero skipped.
- Service coverage reached 100% for lines, branches and functions. Overall coverage reached 99.62% for lines, 97.65% for branches and 96.38% for functions.
- Both coverage gates passed with exit code 0. The Exercise 3 checker passed 18/18 checks.
- Production migration 004 on Neon and live Google authentication on Render remain pending.

## 2026-12-14 · Exercise 4 — Steps 6–7: CI and production deployment

- Goal: Enforce automated verification before deploying the application to Render.
- Delegated: Codex implemented the CI workflow, coverage enforcement and Docker build verification. ChatGPT supervised the checkpoints and reviewed the results.
- Checkpoints:
  - Commit 430131f passed all five CI jobs.
  - Deliberately skipping a model test in commit 8b2dc54 caused the coverage gate to fail.
  - Restoring the test in commit 761d78e returned CI to green.
  - Deployed the Docker application to Render with Neon as the production database.
  - The public health endpoint returned HTTP 200 with both application and database healthy.
  - Deliberately introduced a failing assertion in commit 6ed6413. CI failed and Render did not deploy that commit.
  - Restored the assertion in commit e6e869d. CI passed and deployment succeeded.
- Went wrong: The free Render instance can take approximately 50 seconds or longer to wake after inactivity.
- Changed by hand: Configured Render, entered production credentials privately, checked GitHub Actions and Render events, and made the commits and pushes.

## 2026-12-14 · Exercise 4 — Step 8: Live Google authentication and model verification

- Goal: Verify Google authentication and Gemini suggestions in production.
- Delegated: Codex implemented and tested the approved authentication design. ChatGPT supervised migration and deployment verification.
- Checkpoints:
  - Applied migration 004 to Neon. Repeating the migration reported Nothing to apply.
  - Configured the Google OAuth client and production callback URL.
  - Verified Google authentication against an existing application account.
  - Confirmed the linked Google subject in Neon without exposing its value.
  - Verified that Gemini 3.5 Flash Lite generated a valid four-point editable session plan in production.
  - The last full local verification passed 234/234 tests, with 100% service line, branch and function coverage.
- Went wrong:
  - The first Google sign-in attempt failed because the verified Google email did not match an existing account.
  - Screenshots exposed production credentials during configuration.
- Changed by hand:
  - Updated the intended existing account email after reviewing the account-linking behavior.
  - Configured Google and Gemini credentials privately.
  - Rotated the exposed Neon database password, Gemini API key and session secret.
- Remaining limitations: Local Google OAuth was not independently verified. Sessions and pending OAuth proofs remain process-local.

## 2026-12-14 · Exercise 4 — Step 9: Persistence across redeployment

- Goal: Demonstrate that production data survives application redeployment.
- Delegated: ChatGPT prepared the manual verification procedure.
- Checkpoints:
  - Created the session "Exercise 4 Persistence Test - 14 December" in the deployed application.
  - Redeployed the application through Render.
  - Signed in again and confirmed that the session remained visible.
- Went wrong: No persistence failure was observed during this check.
- Changed by hand: Created the session, initiated the redeployment and verified the result in the browser.

## 2026-12-14 · Exercise 4 — Step 10: Failure handling and rollback

- Goal: Verify readable failures and demonstrate recovery from an unwanted deployment.
- Delegated: ChatGPT prepared the isolated database failure and rollback procedures.
- Checkpoints:
  - Started an isolated Docker container with an unavailable database.
  - The health endpoint returned HTTP 503 and reported the database as down.
  - Login displayed a readable failure message.
  - Logs identified ECONNREFUSED without exposing database credentials.
  - Malformed production JSON returned HTTP 400.
  - An unauthenticated join request returned HTTP 401.
  - Deployed a temporary heading change in commit 8811e8b.
  - Rolled back to the previous deployment and confirmed restoration of the original heading in 50.65 seconds.
  - Reverted the temporary change in commit ce2e9ad and verified successful CI and deployment.
- Went wrong: Automatic deployment of the temporary heading change was delayed, so I initiated deployment manually. The cause of the delay was not established.
- Changed by hand: Ran the failure simulation, inspected the browser and logs, performed the rollback and reverted the temporary commit.
- Limitation: The database failure was simulated in isolation. The rollback demonstrated recovery from a controlled visual change, not a production crash.

## 2026-12-14 · Exercise 4 — Steps 11–15: Readiness and UI verification

- Goal: Document rendering decisions, operational readiness, accessibility and production verification.
- Delegated: ChatGPT helped interpret the exercise requirements, review evidence, draft documentation and prepare verification commands.
- Checkpoints:
  - Documented server-rendered forms and browser-rendered application data in SPEC.md.
  - Demonstrated loading, empty, error and success states on the live study groups screen.
  - Verified successful retry after restoring network connectivity.
  - Recorded a request waterfall with a finish time of 353 ms and 6.4 kB transferred.
  - Completed the nine required sections of READINESS.md.
  - Checked responsive widths, keyboard navigation, visible focus, contrast and main touch targets.
  - Verified model thinking, failure handling and editable suggestions.
  - Configured the production URL in course.json.
  - Production GET /health returned HTTP 200 with {"status":"ok","db":"ok"}.
  - The first Exercise 4 checker run passed 30/34 checks.
  - After correcting documentation and running in an isolated repository copy, the checker passed 33/34 checks.
- Went wrong:
  - The checker described a local .env file as committed, although Git confirmed that only .env.example was tracked.
  - The initial readiness draft did not explicitly satisfy the model data disclosure and pricing checks.
  - The supervisor initially proposed ticking all four UI states despite incomplete screen-by-screen verification. The final checklist retained the four unticked items and documented the limitation.
  - Two model screenshots were captured but were not present at their expected repository paths during the last file verification.
- Changed by hand:
  - Reviewed and saved SPEC.md, READINESS.md and docs/UI.md.
  - Captured browser and deployment evidence.
  - Added the explicit model data disclosure and illustrative request-cost calculation.
  - Configured course.json and ran the structural checker.
- Remaining limitations:
  - Four UI checklist items remain unticked because equivalent states were not exhaustively verified on every screen.
  - The exact loading indicator appearance time was not measured.
  - Actual model token consumption was not recorded.
  - AC-3 organizer-only roster visibility remains deferred.
  - The application has not been load-tested with 100 simultaneous students.
  - Shared production sessions and OAuth proofs remain future work.

## 2026-12-14 · Exercise 4 — Step 16: Final review

- Goal: Prepare the final submission while preserving an honest record of verification and remaining limitations.
- Delegated: ChatGPT reviewed the accumulated evidence and prepared the final documentation updates.
- Checkpoints:
  - Confirmed that Render automatic deployment is set to After CI Checks Pass.
  - Confirmed rotation of the exposed Gemini API key and session secret.
  - Confirmed that private environment files are ignored and untracked.
  - Recorded the latest Exercise 4 structural result as 33/34, not 34/34.
- Went wrong: Token counts for the later Codex sessions were not retained.
- Changed by hand: Reviewed the documentation and retained responsibility for the final commit and push.
- USAGE.md was intentionally left unchanged. No missing token counts or costs were invented.

## 2026-12-14 · Slice 5 — Step 1 · CoLearn branding, signed-in identity and sign-out

- The supervisor approved the implementation plan for AC-36 through AC-41. The plan covered branding all four pages, sharing a server-rendered header across authenticated pages, reusing the existing session identity and adding a CSRF-protected sign-out form. Existing password and Google account-linking rules stayed unchanged.
- All four pages and browser titles now use CoLearn branding. The group list and detail pages show the signed-in account’s escaped display name across navigation and reloads. The header stays visible during loading, empty, success and error states.
- Both login methods generate a cryptographically random sign-out token once per authenticated session so open tabs can share it. POST /logout validates the token, destroys the current server session, expires the sid cookie and redirects to /login. Independent sessions remain signed in.
- Before database tests, verified that local PostgreSQL owned the port 5432 listeners. Read-only checks confirmed that studygroups (OID 16384) and studygroups_test (OID 16390) were distinct databases on the same local cluster. Only the disposable studygroups_test database was reset.
- All seven new tests failed before implementation and passed afterward. The focused run passed 18/18 and the full suite passed 241/241.
- Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.63% for lines, 97.53% for branches and 96.53% for functions. The Exercise 3 checker passed 18/18 checks.
- The student reported that all 12 manual Step 1 browser checks passed.
- Remaining limitations include process-local MemoryStore sessions, which are lost on restart, and stale content that can remain visible in already-open tabs until the next request or reload. Live Google logout verification is pending deployment.

## Slice 5 — Step 2 · Create study groups

- The supervisor approved the inline “+ Create group” form and authenticated POST /api/groups endpoint for AC-42 through AC-49. New groups accept an integer capacity of 1–100 inclusive, counting the organizer. Existing capacity and membership rules remain unchanged.
- The service validates and normalizes the title and course code, checks capacity and rejects client-supplied organizer identities. The endpoint uses a dedicated session-bound CSRF token. One PostgreSQL transaction creates the active group and inserts the signed-in organizer as its first member.
- The form prevents duplicate in-flight submissions, preserves input on failure and never automatically retries creation. The confirmation and Open group link remain available if the list refresh fails.
- Before database tests, verified that local PostgreSQL owned the port 5432 listeners. Read-only checks confirmed the cluster identity and distinct OIDs for studygroups (16384) and studygroups_test (16390). Only the disposable studygroups_test database was reset.
- The AC-46 rollback test passed. After a real group insert, an injected membership insertion failure triggered rollback. The client was released and an independent lookup confirmed that the group did not persist.
- All 13 new tests failed before implementation and passed afterward. The focused suite passed 38/38 and the full suite passed 254/254.
- Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.65% for lines, 97.53% for branches and 96.03% for functions. The Exercise 3 checker passed 18/18 checks.
- The student confirmed that all 14 manual browser checklist items passed.
- Live Google verification remains pending. Automated Google tests used doubles. Persistent organizer-specific card controls are deferred to Step 3. Duplicate submission protection applies to one form, so independent tabs can still create similar groups.

## Slice 5 — Step 3 · Edit study groups

- The supervisor approved organizer-only editing of active study groups under AC-50 through AC-58. Organizers see Edit group in place of Join and can update the title, course code and maximum participants in a prefilled form.
- Creation and editing share validation, including the integer capacity limit of 1–100. PUT /api/groups/:id requires a dedicated session-bound edit CSRF token. The service checks organizer identity and counts members under the same row lock used for joins and cancellations. Capacity may equal the membership count but cannot fall below it.
- Successful edits preserved group identity, organizer, memberships and scheduled sessions. Automated tests compared the stored group and related rows before and after editing.
- Before destructive tests, verified that local PostgreSQL owned the port 5432 listeners. Read-only checks confirmed cluster identifier 7718851530242439861 and distinct OIDs for studygroups (16384) and studygroups_test (16390). Only the disposable studygroups_test database was reset.
- Both concurrency tests passed using independent real PostgreSQL clients. PostgreSQL confirmed that the second request waited in each case. When the join acquired the lock first, the capacity reduction returned 409. When the edit acquired it first, the join returned 409 “Group Full”. Neither outcome exceeded capacity.
- The rollback test passed. An injected failure after a real update triggered rollback and client release. A separate read confirmed that the original group and related rows were unchanged.
- All 17 new tests failed before implementation and passed afterward. The focused suite passed 47/47 and the full suite passed 271/271.
- Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.67% for lines, 97.53% for branches and 96.23% for functions. The Exercise 3 checker passed 18/18 checks.
- The student confirmed that all 16 manual browser checklist items passed.
- The last valid concurrent organizer edit wins. Already-open tabs can display stale information until refreshed. Live Google verification remains pending.

## Slice 5 — Step 4 · Close study groups

- AC-59 through AC-68 cover organizer-only closure of active study groups. The Close group dialog explains the consequences and requires explicit confirmation. POST /api/groups/:id/close uses the signed-in identity and a dedicated session-bound closeGroupCsrf token for both password and Google sign-in.
- The service verifies organizer ownership under lock and changes only the group status to closed. Group identity, memberships and all past and future session records and plans are preserved. Closed groups disappear from active searches and upcoming session lists.
- Closure shares the parent group row lock with joining, editing, leaving, another close, scheduling and session deletion. Deletion re-reads the session after acquiring the lock. All 12/12 real PostgreSQL concurrency tests passed. Independent connections and pg_blocking_pids confirmed blocking in both orders for each operation.
- Before destructive tests, verified that local PostgreSQL owned the port 5432 listeners. Read-only checks confirmed cluster identifier 7718851530242439861 and distinct OIDs for studygroups (16384) and studygroups_test (16390). Only the disposable studygroups_test database was reset.
- An injected failure after a real status update triggered rollback and client release. A separate read confirmed that the group, memberships and sessions matched the original snapshot.
- The RED baseline recorded 85 passed and 24 failed. The first implementation run exposed an error in the new close-before-leave assertion. It omitted the second member added during setup. The corrected assertion compares all membership rows with the pre-close snapshot when closure wins.
- An early Exercise 3 checker run failed under sandbox restrictions. It reported 16/18 checks, with socket access blocked and Git history undetected. The final run with verified local database overrides passed 18/18 checks.
- The final focused suite passed 109/109 and the full suite passed 297/297. Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.68% for lines, 97.56% for branches and 96.39% for functions.
- The student confirmed that all 15 manual browser checklist items passed.
- CoLearn offers no reopening, history viewer or automatic cancellation notifications. Already-open tabs can display stale information until refreshed. Live Google verification remains pending. Automated Google tests used doubles.

## Slice 5 — Step 5 · Organizer-only member roster

- Implemented the original AC-3 and AC-69 through AC-75. Organizers see the registered members on their active group details page, including themselves if registered. Duplicate names remain separate. The service checks active status and organizer identity from the signed-in session before querying names. Non-organizers cannot retrieve the roster through direct API requests.
- GET /api/groups/:id/members returns only displayName for each registration and sets Cache-Control to no-store. The roster refreshes independently of upcoming sessions and scheduling drafts.
- Roster reads share the parent group row lock with joins, cancellations and closure. Refresh reflects committed membership changes and excludes rolled-back writes. All 9/9 concurrency and rollback tests passed. Independent PostgreSQL clients and pg_blocking_pids confirmed blocking in both lock orders for each operation.
- Before destructive tests, verified that local PostgreSQL owned the port 5432 listeners. Read-only checks confirmed cluster identifier 7718851530242439861 and distinct OIDs for studygroups (16384) and studygroups_test (16390). Explicit local database URLs were used throughout, including the checker’s nested tests. Only studygroups_test was reset.
- The RED baseline recorded 3 passed and 20 failed. The first implementation passed 23/23 focused tests and 318/318 full-suite tests.
- A regression test revealed that a delayed roster response could restore names after scheduling reported group closure. The fix clears the roster and invalidates pending responses when access is lost. The final focused suite passed 25/25 and the full suite passed 320/320.
- Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.57% for lines, 97.52% for branches and 96.55% for functions. The Exercise 3 checker passed 18/18 checks.
- The student confirmed that all 18 manual AC-3 checklist items passed, including direct API authorization and response privacy.
- The roster is a snapshot. Group details and roster counts load separately and can reflect different moments until the page is refreshed. The conservative fallback displays “Unnamed member” for any name containing @, including legitimate handles. Screen-reader behavior remains unverified.

## Slice 5 — Step 6 · Final release preparation

- Updated README.md, SPEC.md, READINESS.md, docs/UI.md and AGENTS.md for CoLearn. The supervisor reviewed the five-file documentation diff and found no blocking issues. All 75 acceptance criteria were preserved verbatim. The documents distinguish local evidence from earlier deployment records, preserve historical screenshots and measurements, and record AC-3 completion and deferred ideas.
- Before database tests, verified that local PostgreSQL owned the port 5432 listeners. The local socket and read-only TCP checks agreed on cluster 7718851530242439861, with distinct OIDs for studygroups (16384) and studygroups_test (16390). Explicit local DATABASE_URL and TEST_DATABASE_URL values applied to the suite, coverage and nested Exercise 3 tests. Only studygroups_test was reset.
- The full suite and both coverage runs each passed 320/320 tests. Service coverage reached 100% for lines, branches and functions. Overall coverage was 99.57% for lines, 97.52% for branches and 96.55% for functions. Both coverage gates passed.
- Exercise 2 passed 32/32 and Exercise 3 passed 18/18. The first sandboxed MCP protocol check timed out and reported 2/8. The same isolated command passed 12/12 outside the sandbox. The exact cause of the timeouts remains unconfirmed. The local Docker build passed with tag studygroups:8a01f6e.
- The student confirmed 21/22 final local UI checks. Loading passed 6/6 with feedback reported within approximately 100 ms, empty states 3/3 including a simulated roster, error handling 6/6 and success 6/7. No exact timings or measurement method were supplied. Google sign-in was absent from the forwarded Codespaces login page, so Google linking with an appropriate local test fixture remains unconfirmed.
- The four global UI items remain unchecked pending exhaustive evidence. Screen-reader behavior and the historical model pricing remain unverified. Process-local sessions, stale cross-tab and roster snapshots, the conservative name fallback and irreversible group closure remain limitations. Release CI, Render deployment, live Exercise 4 checks and production smoke tests remain pending.

## Slice 6 — Step 1 · Password registration

- Implemented AC-76 through AC-85. Create account on the login page opens GET /register. The form announces progress, prevents repeat submissions, focuses errors and clears passwords after submission. On success it announces sign-in and focuses Continue to study groups.
- POST /api/register accepts up to 8192 bytes of uncompressed UTF-8 JSON. The service validates display name, email, password and confirmation, trims the name and lowercases the trimmed email. A dedicated anonymous session CSRF token expires after 15 minutes. Signed-in users and sessions with pending Google sign-in cannot register.
- New passwords must match exactly, contain at least 15 Unicode code points and fit within 72 UTF-8 bytes. Registration uses bcrypt cost 10 with a fresh random salt. Existing password login and Google confirmation retain bcrypt’s legacy behavior. Longer inputs sharing the first 72 bytes can compare alike.
- Registration reserves an unverified email address and grants no privileges based on mailbox ownership. The conflict response reveals availability, and an earlier claim can block the mailbox owner from registering. Google linking still requires verified Google proof and explicit password confirmation. Google signup, email verification, email delivery and password recovery remain deferred.
- Migration 005 retains raw email uniqueness and adds a unique index on lower(email). Under a write lock it stops for private review on case collisions, empty, whitespace-bearing or non-ASCII addresses, or incompatible case mapping. It never rewrites, merges or deletes accounts. Isolated PostgreSQL fixtures verified fresh installation, upgrade and rollback. Concurrent registrations from independent sessions produced one 201, one 409 and one account whose password matched only the winner.
- After insertion the shared session helper rotates sid and issues fresh action tokens. A failed session save leaves the committed account available for ordinary login. After an uncertain network outcome, try signing in before registering again.
- Before destructive tests, verified PostgreSQL owned the local port 5432 listeners. Read-only checks confirmed cluster 7718851530242439861 and distinct OIDs for studygroups (16384) and studygroups_test (16390). Only studygroups_test was reset. The student subsequently confirmed successful local migrations 004 and 005 on studygroups (OID 16384). Running migration again returned “Nothing to apply.”
- All 10 initial registration tests failed before implementation, then passed. The expanded focused suite passed 14/14. The full regression suite and both coverage runs each passed 334/334. Service coverage reached 100% for lines, branches and functions. Overall line coverage reached 99.62%. Exercise 2 passed 32/32 and Exercise 3 passed 18/18.
- The student confirmed 10/10 manual browser checks passed. The supervisor passed the backend review and did not independently review the frontend or test source.
- Each process allows 30 registration page requests and five submission attempts per IP or IPv6 /64 in separate 15-minute windows, with 10,000 live keys per bucket. Shared networks share quotas. Restarts clear counters, sessions and pending Google proofs. Multiple processes require coordinated limits and shared storage.
- Tests simulated one HTTPS proxy hop. Before production deployment, verify that the sole trusted proxy replaces forwarding headers, direct origin access is restricted and client addresses are attributed correctly. No production deployment or live Google verification has occurred for this step. Automated Google checks used doubles.

## Slice 6 — Step 2 · Google registration and release review

- Based on `5112f95`, added explicit Google registration and AC-86 through AC-100. Ordinary Google login still cannot create accounts. A verified subject identifies a returning user. Matching a password account requires password confirmation before linking. A new identity requires a separate single-use name proof. Only successful insertion and session establishment return 201.
- Migration 006 checks the existing identity indexes and credential formats before allowing a null password hash. Password login handles a missing hash with a dummy comparison and the ordinary refusal. The operator MCP token lookup reads only ID and email. No credential replacement or automatic email linking was added.
- The initial 12 new tests failed before implementation, then passed. The supervisor corrections recheck password registration CSRF expiry after body parsing inside the session lock and persist a missing Google start token without extending an existing registration deadline. Before correction, the streamed request returned 201 instead of 403 and the missing token rendered as `undefined`. The restart removed those original logs. The earlier conversation records the failures.
- After the restart, PostgreSQL owned both loopback listeners on port 5432. The administrative and explicit local TCP checks agreed on cluster 7718851530242439861, studygroups OID 16384 and studygroups_test OID 16390. Only studygroups_test was reset. The fresh runs passed 2/2 correction regressions, 34/34 focused tests and 354/354 full tests. Both coverage runs passed 354/354, with service lines, branches and functions each at 100%. Overall coverage reached 99.66% lines, 97.33% branches and 95.45% functions. Exercise 2 passed 32/32 and Exercise 3 passed 18/18. These counts overlap.
- The student confirmed that the temporary private HTTPS fixture started, both database identities matched, port 4317 was Private, and Opera displayed /login and /register without Google actions in off mode. The empty registration POST returned HTTP 403 with `STOP: private HTTPS fixture rejected Origin` before the application could return the expected 400. The exact cause of the Origin mismatch was not established.
- The student and supervisor discontinued the temporary browser exercise. The off-mode rendering observation is partial evidence. The submission was blocked and the remaining manual checks were unperformed. No 14-item pass, live Google registration, production migration or deployment is claimed. No security checks were relaxed.
- Reviewed the 28 pending files against the baseline. The [release procedure](READINESS.md#slice-6-production-sequence) requires an approved revision, private preflight, a maintenance window, migrations 005 then 006 and a null-safe application. Historical deployment evidence cannot establish the current production revision or schema.

## Slice 6 — Production release · 14 December 2026

- Render deployed `0d6c972` at 23:25. PR and main CI passed. Automated tests passed 354/354 with 100% service line, branch and function coverage. The existing Exercise 4 result remains 33/34.
- Direct Neon preflight passed at `2026-12-14T21:21:48Z`. The initial migration completion output was unavailable. Read-only checks verified migrations 005 and 006, indexes and constraints. Counts were unchanged at 3 accounts, 4 groups, 6 memberships, 5 sessions and 0 MCP tokens. The idempotency check passed with `Nothing to apply.`
- Production health returned HTTP 200 with a healthy database. All six existing-functionality smoke tests passed. Password registration, automatic sign-in, subsequent login and duplicate email rejection passed. A returning Google account signed in through registration. New Google account creation remains manually unverified.
- Maintenance isolation was unverified. Neon’s six-hour recovery window was confirmed. Restore was not tested. Credential exposure remains an unresolved security risk.
