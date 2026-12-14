# Production Readiness Report — CoLearn

## Slice 6 production release

Render deployed `0d6c972` at 23:25 on 14 December 2026. PR and main CI passed. [Local verification](#slice-6-local-verification) recorded 354/354 automated tests passing and 100% service coverage for lines, branches and functions. The existing Exercise 4 result remains 33/34.

**Production checks** · Health returned HTTP 200 with a healthy database. All six existing-functionality smoke tests passed. Password registration, automatic sign-in, subsequent login and duplicate email rejection passed. A returning Google user signed in through registration. New Google account creation remains manually unverified.

**Database** · The initial migration completion output was unavailable. Read-only verification confirmed migrations 005 and 006 in the ledger and the expected indexes and constraints. Counts before and after migration matched at 3 accounts, 4 groups, 6 memberships, 5 sessions and 0 MCP tokens. The repeat run returned `Nothing to apply.`

**Open risks** · Credential exposure remains an unresolved security risk. Maintenance isolation was unverified. Neon’s six-hour recovery window was confirmed. Database restore was not tested.

## 1. Live URL and how to verify it

The Exercise 4 deployment used Docker on Render with PostgreSQL hosted on Neon. The addresses below identify that deployment.

Live URL: https://webdev-121326017.onrender.com

Health endpoint: https://webdev-121326017.onrender.com/health

The earlier deployment supported password authentication, Google sign-in, course search, group membership management, session scheduling and AI-generated session plans.

**How I checked:** I opened the live application in a private browser window, signed in with Google and accessed the study groups and group details pages. I also ran:

```bash
curl -i https://webdev-121326017.onrender.com/health
```

The endpoint returned HTTP 200 with:

```json
{"status":"ok","db":"ok"}
```

Database persistence was verified by creating a session titled "Exercise 4 Persistence Test - 14 December", manually redeploying the application on Render and signing in again. The session was still present after deployment.

**How I checked:** I compared the session displayed before and after the redeployment. Its title, date and location were preserved.

GitHub Actions runs five jobs on main pushes and pull requests covering tests, coverage, Docker, MCP and the Exercise 2 specification. All five passed for the restored application.

**How I checked:** I inspected the GitHub Actions results. I also deliberately pushed a failing test and verified that Render did not deploy that commit. After restoring the test, the checks passed and deployment succeeded.

## 2. Environment variables

Slice 6 adds migrations 005 and 006 after Google linking migration 004. The Docker image requires an already migrated database and runtime configuration. Google-only accounts depend on all three Google settings and a working provider for web access. The adapter disables Google routes if configuration is incomplete or the callback differs from its pinned value. There is no independent Google signup switch.

| Variable | Purpose | Requirement |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | Required |
| `SESSION_SECRET` | Signs authentication session cookies | Required |
| `PORT` | HTTP listening port | Provided by Render in production |
| `NODE_ENV` | Selects production behavior | Production configuration |
| `GEMINI_API_KEY` | Authenticates Gemini requests | Optional |
| `MODEL_NAME` | Selects the Gemini model | Required for model suggestions |
| `GOOGLE_CLIENT_ID` | Identifies the Google OAuth application | Required for Google sign-in |
| `GOOGLE_CLIENT_SECRET` | Authenticates the OAuth client | Required for Google sign-in |
| `GOOGLE_REDIRECT_URI` | Google OAuth callback URL | Required for Google sign-in |
| `TEST_DATABASE_URL` | Isolated local test database | Local testing only |
| `SEED_PASSWORD` | Optional local seed password | Local development only |
| `MCP_TOKEN` | Authenticates project MCP tools | MCP client configuration |

`PUBLIC_BASE_URL` is also present in the configuration, but is currently reserved rather than required by the application.

The production database credentials, session secret and provider credentials are stored privately. `.env.example` contains configuration examples rather than live provider credentials.

**How I checked:** I reviewed `.env.example`, the application startup code and the Render environment configuration. I verified that `.env` and `.env.neon` are ignored by Git and are not tracked.

The application refuses to start when either required startup variable is missing, empty or contains only whitespace.

**How I checked:** I ran:

```bash
SESSION_SECRET= npm start
DATABASE_URL= npm start
SESSION_SECRET="   " npm start
DATABASE_URL="   " npm start
```

Each command exited with code 1 and an error identifying the missing configuration variable.

The model key is optional. Its absence does not prevent the application from starting or users from scheduling sessions manually.

**How I checked:** Automated tests and an earlier browser test verified the no-key fallback.

The destructive test database reset is restricted to approved local PostgreSQL database URLs. Production data must never be reset using the test or seed commands.

**How I checked:** Before running the test suite, I verified the local PostgreSQL listener, database names and database OIDs. The test database was `studygroups_test`, separate from the development database and Neon.

### Slice 6 production sequence

**Operator runbook** · See the [release record](#slice-6-production-release) for verified outcomes. Use one controlled maintenance window. The password reader in `ce2e9ad`, like the one in `5112f95`, passes the stored hash to bcrypt for an existing user. Neither version supports a Google-only user with a null hash. Verify the actual running revision and every other reader before proceeding.

1. **Prepare the release.** After separate approval, pin the complete reviewed revision including all new files. Confirm release CI and the exact Docker build. Hold automatic deployment and ensure the old image cannot restart during cutover. Prepare an independently usable null-safe recovery build that retains subject login, or an approved roll-forward plan. Keep an independently verified recovery point and a tested restore procedure. Stop if these prerequisites are unavailable.
2. **Verify the target privately.** Use a controlled migration job from that same source revision with Node 22, locked dependencies and only the intended production database connection supplied privately. The runtime Docker image excludes scripts and migrations. Confirm the provider project, branch, direct host, database, role, verified TLS and schema independently. Never paste connection strings into commands, output or reports. Verify production HTTPS, one trusted proxy hop, overwritten forwarding headers, accurate client IP, unchanged browser Origin and restricted direct access. Confirm the existing private session secret and complete Google configuration, including the registered callback `https://webdev-121326017.onrender.com/auth/google/callback`. Do not substitute a different origin.
3. **Quiesce writes.** Put ingress into maintenance, drain requests, stop all old application instances and pause other writers and migration jobs. Confirm the recovery point covers the final pre-migration state. Run the following read-only checks in the verified database. Keep results private. Use the same role and schema resolution as the runner.

```sql
BEGIN READ ONLY;
SELECT current_database(), current_user, current_schema(),
       to_regclass('users') = to_regclass('public.users') AS intended_users,
       to_regclass('schema_migrations') = to_regclass('public.schema_migrations') AS intended_ledger;
SELECT name FROM public.schema_migrations ORDER BY name;
SELECT count(*) AS duplicate_email_groups
FROM (SELECT lower(email) FROM public.users GROUP BY lower(email) HAVING count(*) > 1) AS duplicates;
SELECT lower('ABCDEFGHIJKLMNOPQRSTUVWXYZ') = 'abcdefghijklmnopqrstuvwxyz' AS ascii_case_ok;
SELECT count(*) AS accounts,
       count(*) FILTER (WHERE email IS NULL OR email = '' OR email ~ '[[:space:]]'
         OR octet_length(convert_to(email, 'UTF8')) <> char_length(email)) AS incompatible_email,
       count(*) FILTER (WHERE password_hash IS NULL) AS null_hashes,
       count(*) FILTER (WHERE password_hash IS NULL AND google_sub IS NULL) AS missing_credential,
       count(*) FILTER (WHERE password_hash IS NOT NULL AND password_hash COLLATE "C"
         !~ '^[$]2[ab][$](0[4-9]|[12][0-9]|3[01])[$][./A-Za-z0-9]{53}$') AS invalid_hash,
       count(*) FILTER (WHERE google_sub IS NOT NULL AND google_sub COLLATE "C"
         !~ '^[!-~]{1,255}$') AS invalid_subject
FROM public.users;
SELECT (SELECT count(*) FROM public.groups) AS groups,
       (SELECT count(*) FROM public.memberships) AS memberships,
       (SELECT count(*) FROM public.sessions) AS sessions,
       (SELECT count(*) FROM public.mcp_tokens) AS tokens;
SELECT attnotnull FROM pg_attribute
WHERE attrelid = 'public.users'::regclass AND attname = 'password_hash';
SELECT c.relname, i.indisvalid, i.indisready, i.indisunique, i.indimmediate,
       pg_get_indexdef(i.indexrelid)
FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = 'public.users'::regclass ORDER BY c.relname;
SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid = 'public.users'::regclass ORDER BY conname;
COMMIT;
```

4. **Decide whether to proceed.** Require the intended database, public schema and both resolution checks true. Compare the ledger and migration directory against exactly `001_slice1.sql`, `002_mcp_tokens.sql`, `003_sessions.sql`, `004_google_sub.sql`, `005_users_email_lower_unique.sql`, `006_google_only_users.sql` in order. Only a contiguous ledger through 004, 005 or 006 is acceptable. Stop on unknown, missing earlier or out-of-order migrations, schema drift or extra pending files. Require ASCII case mapping true and zero duplicate groups, incompatible emails, missing credentials, invalid hashes and invalid subjects. Before 006 require password_hash NOT NULL and zero null hashes. If 006 is already recorded, nullable hashes are expected and any null hash rules out legacy readers. Check the valid, ready, immediate, non-partial unique indexes on email and google_sub named users_email_key and users_google_sub_key. If 005 is recorded, also require users_email_lower_uidx on lower(email) and the validated users_email_no_space check. Stop on conflicts for private review. Never print identities, merge accounts, backfill passwords, rewrite previous migrations or edit the ledger by hand.
5. **Run once, from source.** With only 005 and 006 outstanding, run `node scripts/migrate.js` in the verified job with its injected DATABASE_URL. Expect `Applied: 005_users_email_lower_unique.sql, 006_google_only_users.sql`. If already through 005, expect only 006. If through 006, verify the schema before treating a no-op as success. The runner applies every outstanding file, each with its own ledger insert and transaction. Migration 005 excludes writers, checks the data and adds email protections. Migration 006 takes an exclusive table lock, validates the three unique indexes and credential checks, then permits null hashes. Both use a five-second lock timeout. If 006 fails, 005 can remain committed. Keep maintenance active, inspect the ledger and resolve the cause privately before resuming. Never run provisioning, seed, tests, coverage or course checkers against production.
6. **Verify before serving.** Repeat the read-only checks. Require unchanged user and related counts and unchanged null-hash count, all six ledger entries, all three unique indexes, validated email and credential checks (users_has_credential, users_password_format, users_google_subject_format) and attnotnull false for password_hash. Repeat `node scripts/migrate.js` from the same frozen revision and expect `Nothing to apply.` A no-op alone cannot establish schema compatibility.
7. **Cut over.** With public traffic still held, start one process of the reviewed null-safe image. The Google login and registration routes enable together when configured. Confirm only the new revision serves requests. Under separate live-check authorization verify /health returns 200 with database OK, anonymous page redirect and API 401, sign-in, session rotation, secure cookie attributes, sign-out, expected registration controls and Origin handling. Use designated accounts and separately approved writes for signup, linking and returning subject verification. Treat the first Google-only insert as the rollback boundary. Reopen traffic only after sign-off. Monitor authentication errors, 403/409/429/5xx rates and database failures without logging identity data or callback parameters.

**Rollback boundary.** Migration 005 preserves existing columns and compatible readers if all data passes preflight. Migration 006 alone creates no null hashes. With writes stopped, a verified zero null-hash count and confirmed compatibility of all old writers with the new checks, a previously approved legacy image can be considered while retaining the additive protections. After any null hash exists, keep the old image offline. Use a null-aware recovery build or roll forward with working Google sign-in. If necessary, restrict new signup traffic at ingress while preserving login. Do not remove Google configuration as a signup switch. Restoring NOT NULL needs separate approval and a locked zero-null check in a new migration. A database restore requires a separate data-loss assessment.

## 3. What happens when things fail

### Database unavailable

The health endpoint reports database connection failures without exposing connection credentials.

**How I checked:** I built the Docker image and started an isolated container with an intentionally unavailable database:

```bash
docker run --rm -it \
-p 3000:3000 \
-e NODE_ENV=development \
-e DATABASE_URL=postgres://127.0.0.1:5432/unavailable \
-e SESSION_SECRET=isolated-failure-test-only \
--name studygroups-failure-test \
studygroups:step10
```

The application started, but `/health` returned HTTP 503:

```json
{"status":"error","db":"down"}
```

Attempting to sign in displayed:

> Signing in failed. Please try again.

The terminal recorded:

```text
Database health check failed ECONNREFUSED
HTTP 500 POST /api/login ECONNREFUSED
```

No database credentials or stack trace were displayed to the user. I stopped the container afterward.

This was an isolated simulation of database unavailability, not an actual Neon outage.

### Malformed and unauthorized requests

Invalid requests receive readable error messages instead of internal exceptions.

**How I checked:** I sent malformed JSON to the live login endpoint:

```bash
curl -i -X POST \
https://webdev-121326017.onrender.com/api/login \
-H 'Content-Type: application/json' \
-d '{'
```

Result: HTTP 400.

```json
{"error":"That request could not be read."}
```

I then attempted to join a group without authentication:

```bash
curl -i -X POST \
https://webdev-121326017.onrender.com/api/groups/1/join \
-H 'Content-Type: application/json' \
-d '{}'
```

Result: HTTP 401.

```json
{"error":"Please sign in first."}
```

Neither response exposed a stack trace or internal database information.

### Historical application rollback

Render can restore an earlier successful deployment.

**How I checked:** I temporarily changed the study groups heading to "Study groups - Rollback test" in commit `8811e8b`. All five CI checks passed. I manually deployed the commit and verified the changed heading on the live website.

I then used Render's Rollback action to restore deployment `ba3865f`. The original heading returned.

Measured rollback recovery time: **50.65 seconds**.

I restored the original source code using Git revert in commit `ce2e9ad`. All five CI checks passed, and the restored version was deployed.

This historical exercise covered a visual change. It provides no evidence of safe rollback across migration 006 or of database recovery.

## 4. Four states of one screen

I selected the study groups screen because students need clear feedback while searching for groups.

| State | What the user sees | How I checked |
| --- | --- | --- |
| Loading | Loading study groups… and skeleton cards | Enabled network throttling in DevTools and submitted a course search |
| Success | Matching study group cards and available places | Searched for CS201 and observed Algorithms exam prep |
| Empty | No study groups found for this course | Searched for the nonexistent course XX999 |
| Error | Connection error message and Try again button | Selected Offline in DevTools and submitted another search |

**How I checked recovery:** I restored the network connection and clicked Try again. The request returned HTTP 200 and the empty state was displayed again.

The search controls remained visible while the data was loading. The user could distinguish a successful search with no results from a failed network request.

Screenshot evidence is collected in `docs/ui/` and referenced from `docs/UI.md`.

## 5. Request waterfall

I measured the live study groups page on 14 December 2026 using browser DevTools, with caching disabled and no network throttling.

| Request or event | Measured time |
| --- | ---: |
| HTML document | 137 ms |
| CSS stylesheet | 77 ms |
| JavaScript file | 65 ms |
| Groups API request | 62 ms |
| DOMContentLoaded | 296 ms |
| Page load | 300 ms |
| All requests finished | 353 ms |
| Total transferred | 6.4 kB |

**How I checked:** I cleared the Network panel, reloaded the live study groups page and inspected the request durations and waterfall.

The study groups page uses browser-side rendering for its group data. The server delivers the HTML shell first, and `groups.js` subsequently requests the group data from `/api/groups`.

This allows the browser to display the page structure and loading placeholders while waiting for the API response.

In contrast, the Google account linking screen is server-rendered because the server inserts a session-specific CSRF token before returning the HTML.

**How I checked:** I inspected the Express routes, HTML files and browser JavaScript. I also observed the loading state under network throttling. One throttled search took 2.05 seconds.

These measurements describe individual requests in my browser. They are not average response times, cold-start measurements or evidence of performance under heavy load.

## 6. Security basics checked

**Environment file verification:** `git ls-files` confirmed that only `.env.example` is tracked. `git check-ignore -v` confirmed that `.env`, `.env.neon` and `.env.provision` are ignored.

The Exercise 4 checker tests whether a local `.env` file exists rather than whether it is committed to Git. Therefore, the check reports a false failure in a configured development workspace. The private configuration remains outside version control.

### Credentials and Git history

Private environment files are excluded from Git. Additional ignore rules protect common credential files and database dumps.

**How I checked:** I used `git check-ignore`, `git ls-files` and searches through the available Git history. I reviewed historical references to secrets, passwords, tokens and API keys. No confirmed active provider credential was identified in the inspected repository history.

Credentials exposed during earlier development screenshots were treated as security incidents. The Neon password and Gemini API key were rotated. An earlier MCP token exposure was also addressed by revoking and replacing the token.

These actions do not establish that unauthorized access never occurred. The repository history search also cannot guarantee the absence of every possible secret.

### Slice 5 authorization and privacy

Both login methods establish the shared account header. POST /logout checks a session-bound CSRF token and destroys the current session. Group creation, editing and closure each use a separate CSRF token. Creation registers the organizer atomically. Editing enforces the current membership floor. Closing preserves group, membership and session records while removing the group from active views.

AC-3 is implemented. The service checks active status and organizer identity under the same parent row lock used by membership changes and closure before reading names. GET /api/groups/:id/members returns only displayName entries with no-store. Unsigned or pending users receive 401, active non-organizers 403 and missing or closed groups 404. Group summaries and MCP tools carry no roster.

**How I checked** · The local suite exercises service authorization, HTTP responses, both lock orders and rollback, and browser behavior with simulated responses. See the [AC-3 traceability row](SPEC.md#traceability) and the [student checklist results](docs/UI.md#evidence-by-revision).

### Earlier authentication and authorization checks

Passwords are stored as bcrypt hashes. Protected API routes require an authenticated session. Group membership actions use the authenticated user's identity rather than a user ID supplied by the browser.

**How I checked:** I reviewed the authentication and membership routes, ran the automated tests and verified that an unauthenticated join request returned HTTP 401.

### Google OAuth

Google authentication uses the authorization-code flow with state, nonce, PKCE S256 and signed ID-token validation.

The first account link requires a verified email, an unambiguous existing account and confirmation of that account's CoLearn password. Later sign-ins use the verified Google subject.

**How I checked:** I configured the authorized Google callback URL, applied migration 004 to Neon and linked the existing Ana account. A database query confirmed that the original user with ID 1 was linked and the other two users remained unlinked. No duplicate account was created.

After redeployment, I signed in with Google again without repeating the CoLearn password confirmation.

### HTTPS and sessions

The production website uses HTTPS. Production session cookies are configured with Secure, HttpOnly and SameSite=Lax attributes. Both authentication methods regenerate the session.

**How I checked:** I inspected the application configuration, reviewed the authentication tests and successfully authenticated through the live HTTPS website.

### Slice 6 local verification

The student confirmed 10/10 manual **Step 1** password registration checks. The supervisor reviewed that backend. Those results do not cover Step 2.

The accepted **Step 2** runs after the Codespace restart used fake providers, browser JavaScript VM tests and verified local PostgreSQL. Only studygroups_test was reset. Administrative and TCP checks agreed on cluster 7718851530242439861 and distinct OIDs for studygroups (16384) and studygroups_test (16390). The original pre-correction logs were lost during the restart. The following results come from completed reruns.

| Check | Result |
| --- | --- |
| CSRF correction regressions | 2/2 |
| Focused registration suites | 34/34 |
| Full regression suite | 354/354, zero failures, cancellations or skips |
| Service coverage | 354/354 tests. Lines 100%, branches 100%, functions 100% |
| Overall coverage | 354/354 tests. Lines 99.66%, branches 97.33%, functions 95.45% |
| Exercise 2 and Exercise 3 | 32/32 and 18/18 respectively, including the nested test run |

The suites overlap. PostgreSQL fixtures covered upgrade and rollback, credential constraints and six concurrent write scenarios, including both password-versus-Google commit orders. The corrected route checks expiry after body parsing before registration. A missing Google start token is saved without extending a valid password token’s lifetime.

**Manual Step 2 observations** · The student confirmed both database identities, successful fixture startup and Private visibility for port 4317. In Opera, the login and registration pages rendered with Google actions absent in off mode. The empty registration form POST returned HTTP 403 with `STOP: private HTTPS fixture rejected Origin`. The fixture rejected the request before application validation could return the expected 400. The actual Origin received by the fixture and the reason for the mismatch remain unconfirmed.

The student and supervisor discontinued this exercise. Item 1 has partial off-mode rendering evidence. The POST check was blocked. Items 2–14 were not performed. No manual end-to-end Google signup, linking, accessibility or live-provider pass is recorded. The automated tests remain separate evidence. No Origin, CSRF, HTTPS or cookie requirement was relaxed.

### Slice 5 local verification

At `8a01f6e`, `npm test` and both coverage runs each completed 320/320 tests with zero failures or skips. These figures supersede the earlier 234-test OAuth baseline. The Step 5 log separately records 25/25 focused tests, including nine concurrency and rollback cases.

| Coverage measurement | Result |
| --- | ---: |
| Service lines | 100% |
| Service branches | 100% |
| Service functions | 100% |
| Overall lines | 99.57% |
| Overall branches | 97.52% |
| Overall functions | 96.55% |

**How I checked** · Local PostgreSQL listener and identity checks preceded the runs. Only studygroups_test was reset. Tests used fake provider clients. Both coverage gates passed. The local Docker image studygroups:8a01f6e built successfully. The isolated MCP protocol checker passed 12/12. Exercise 2 passed 32/32 and Exercise 3 passed 18/18, including its nested test run. Exercise 4 was not run for this candidate.

The student reported 12/12, 14/14, 16/16, 15/15 and 18/18 manual checks for Steps 1–5 respectively. Step 5 included direct API authorization and response privacy. These totals describe the individual feature checklists.

### Slice 5 final manual UI evidence

The student reported **21/22** on the [final UI checklist](docs/UI.md#the-four-states-on-every-screen). Loading passed 6/6 with feedback estimated within approximately 100 ms. No exact timings or measurement method were supplied. Empty states passed 3/3, including a simulated empty roster. Error handling passed 6/6, including retry, draft preservation and manual fallback. Success passed 6/7 across password login/logout, group management, membership, roster updates, session scheduling/deletion and editable suggestions.

The forwarded Codespaces login page did not display Google sign-in. Linking with an appropriate local test fixture remains unconfirmed. The earlier live OAuth observations do not verify this local flow.

These results demonstrate the tested behavior, not the absence of every security vulnerability.

## 7. Known gaps, ranked by risk

**Slice 6 release risks** · Password registration reserves an unverified email and can reveal availability. A prior claim can block the mailbox owner. No recovery, merge or email verification service exists. Linking requires the existing password. Legacy bcrypt comparisons still ignore bytes after 72. Quotas are shared on the same network and reset on process restart. Google-only users have no password fallback. Production proxy configuration and new Google account creation remain unverified.

- Low risk — The four global UI items remain open. The student’s final checklist covers specific cases. Exhaustive coverage across applicable screens, including Google linking, remains unverified.

If 100 students were to start using the application tomorrow, I would prioritize the following risks.

| Rank | Risk | Impact | Proposed improvement |
| --- | --- | --- | --- |
| 1 — High | In-memory authentication sessions and OAuth proofs | Restarts sign users out, pending authentication attempts are lost, memory usage can grow, and multiple instances cannot share authentication state | Use a shared persistent session store and atomic OAuth proof consumption |
| 2 — High | Production capacity is untested | Concurrent students could exceed application, database or model-provider capacity | Run controlled load tests and introduce appropriate resource limits, monitoring and rate limiting |
| 3 — Medium | Render free-tier cold starts | Students may experience a long initial wait after inactivity | Use suitable hosting capacity and measure cold-start performance |
| 4 — Medium | Operational recovery is incomplete | Only a historical visual rollback was demonstrated. Database restoration and a null-safe rollback remain unverified | Document and test database recovery procedures |
| 5 — Low | Membership state can become stale across browser tabs | A card may display an outdated Joined button after membership cancellation in another tab | Refresh membership state when the page regains focus |

**How I checked:** I observed authentication session loss after redeployment, reviewed the MemoryStore implementation and warning, inspected the outstanding acceptance criteria and reproduced the cross-tab membership display limitation during Exercise 3.

No production load test with 100 students or database backup restoration drill has been performed.

Exercise 3 uses substring matching and can count AC-30 for AC-3. The service, HTTP and browser tests now include standalone AC-3 titles for both roles.

**Additional local limitations** · Independent tabs can create similar groups because duplicate submission protection applies per form. The last valid edit wins. Closure has no reopening, history viewer or notifications. The roster is a snapshot. Its count and the separately fetched free-place count may reflect different moments until a full reload. Names containing @ display as “Unnamed member”, including legitimate handles. Screen-reader behavior and live Google sign-out on this candidate remain unverified.

The application is suitable for demonstrating the implemented coursework features. I would address the high-risk items before offering it to a large student population.

## 8. Model feature

The earlier deployment used Gemini 3.5 Flash Lite (`gemini-3.5-flash-lite`) to suggest study session plans.

**Cost per model request**

Historical example dated 14 December 2026, citing [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing). **Pricing unverified.** The rates and free-tier terms have not been independently confirmed for this review. The runtime model depends on MODEL_NAME.

Model: `gemini-3.5-flash-lite`, standard paid-tier pricing.

| Token type | Price per million tokens |
|---|---:|
| Input | $0.30 |
| Output, including thinking tokens | $2.50 |

For an illustrative request with 200 input tokens and 300 billable output tokens:

- Input cost: 200 / 1,000,000 × $0.30 = $0.00006.
- Output cost: 300 / 1,000,000 × $2.50 = $0.00075.
- Total estimated cost per request: $0.00081.
- Estimated cost for 1,000 equivalent requests: $0.81.

The example assumes eligible requests within free-tier limits incur no charge.

**How I checked:** The historical calculation uses the stated rates and example token counts. Actual token consumption was not recorded by the application, so this is an estimate rather than a measured bill. The application does not currently enforce an explicit model output-token budget, and actual costs may vary.

**What data leaves the application:** The application sends the session title, optional owner-written notes and fixed planning instructions to Google's Gemini API, an external third-party provider.

The request does not include user IDs, group IDs, membership lists, account email addresses, passwords, session cookies, MCP tokens or database credentials. The server's Gemini API key is transmitted separately in the authentication header.

Users should avoid entering personal or confidential information in the title or notes, because these free-text fields are transmitted to the provider.

**How I checked:** Inspected `buildPrompt()`, `createModelClient()` and `suggestPlan()` in `src/services/suggest.js`. Only the validated title and notes are passed into the fixed prompt. The model is called only after group ownership and input validation checks succeed.

The model call has a five-second timeout. Missing configuration, rate limiting, invalid output and provider errors produce the fallback message:

> Suggestion unavailable, write the plan yourself

The user can still write and save a session plan manually.

**How I checked:** I reviewed `src/services/suggest.js` and ran automated tests using fake model clients. These tests cover missing configuration, timeout, HTTP 429, invalid output, excessive length and owner-only authorization.

I also tested the no-key fallback in the browser during Exercise 3.

**Live provider verification:** After rotating the Gemini API key and configuring Render, I opened the session scheduling form as the group owner and requested a suggested plan. Gemini returned four bullet points. I scheduled the persistence test session and verified that the session survived redeployment.

The model does not save sessions automatically. The owner remains responsible for reviewing the generated content and submitting the form.

**Known limitation:** Model availability, response quality and provider quotas are external dependencies. Automated tests use fake clients, and I have not deliberately caused a live provider outage or exhausted its quota.

## 9. MCP

The project contains an MCP server that exposes three project tools:

| Tool | Purpose |
| --- | --- |
| `open_groups` | Finds active study groups for a course |
| `join_group` | Joins a study group on behalf of the authenticated token owner |
| `my_upcoming_sessions` | Returns upcoming sessions belonging to the token owner's groups |

The MCP tools call the same service layer used by the HTTP routes. This preserves membership limits, authorization rules and consistent error messages.

Project tools require a valid MCP token. Tokens are stored as hashes rather than readable values.

**How I checked:** During Exercise 3, I called the MCP server with a real token and verified its behavior using PostgreSQL. Automated tests cover invalid tokens, duplicate membership, full groups, closed groups, upcoming session filtering and shared service behavior.

The MCP CI check passed for the restored deployment commit. The Exercise 3 checker also confirmed that the MCP server speaks the protocol, exposes at least three project tools and uses the service layer.

**Deployment limitation:** The Render Docker image runs the HTTP application. The MCP server is a separate local process and is not exposed as a public Render endpoint. I have not demonstrated a remote production MCP service.

This separation avoids exposing an additional public service without appropriate authentication and deployment controls.