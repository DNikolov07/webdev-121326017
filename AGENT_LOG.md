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
  2. After the failing tests for AC-14 to AC-18 are written, before any code that makes them pass.
  3. After the join service and its route pass the tests: I check the rows in `memberships` with psql.
  4. After the Join button on the groups screen: I join, then try the full group and a double join, in the browser.
- Delegated:
- Went wrong: The first always-ask test failed: the session was in auto mode, so Claude installed dayjs without asking. I uninstalled it, left auto mode, and re-ran the test in a fresh session, where Claude asked before npm install and I said no.
- Changed by hand:
- Changed in review: the plan already kept the rule in the service (joinGroup, inside a transaction with SELECT ... FOR UPDATE), used 401 from requireApiAuth with no 403 (no owner rule in this slice), and added no dependencies or migration. I changed: the agent must not write the Spec vs result note (that is mine); the AC-2 and AC-4 traceability rows also get the new tests; the race test sets up its own one-place group instead of relying on seed data.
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
  Changed in review: the plan already kept the rule in the service (joinGroup, inside a transaction with SELECT ... FOR UPDATE), used 401 from requireApiAuth with no 403 (no owner rule in this slice), and added no dependencies or migration. I changed three things: the agent must not write the Spec vs result note (that is mine); the AC-2 and AC-4 traceability rows also get the new tests; the race test sets up its own one-place group on the test database instead of relying on seed data.