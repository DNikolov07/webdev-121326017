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
- Went wrong:
- Changed by hand: