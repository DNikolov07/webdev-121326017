# Production Readiness Report — CoLearn

**Local candidate** · CoLearn `8a01f6e` with Slice 5 Steps 1–5. The course project option is Study groups.

**Release status** · Local checks are recorded in section 6. The student confirmed 21/22 final local UI checks. Global UI state verification remains open. This candidate has no confirmed production deployment, live smoke test or release CI result here. Earlier evidence supports a coursework demonstration only. The risks in section 7 still apply.

**Evidence boundary** · The first-person observations, commands, measurements, provider checks and deployment records below come from Exercise 4 on 14 December 2026 or earlier unless explicitly labeled Slice 5. No live service was queried for this local review.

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

Slice 5 adds no migration, dependency or environment variable relative to `f03217f`. The Docker image still requires a migrated database and runtime configuration. Google linking requires migration 004. The earlier deployment record below describes its application. Current remote settings and schema have not been rechecked.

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

### Deployment rollback

Render can restore an earlier successful deployment.

**How I checked:** I temporarily changed the study groups heading to "Study groups - Rollback test" in commit `8811e8b`. All five CI checks passed. I manually deployed the commit and verified the changed heading on the live website.

I then used Render's Rollback action to restore deployment `ba3865f`. The original heading returned.

Measured rollback recovery time: **50.65 seconds**.

I restored the original source code using Git revert in commit `ce2e9ad`. All five CI checks passed, and the restored version was deployed.

This was a controlled visual-change rollback demonstration, not a recovery from an actual application crash.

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

- Low risk — The four global UI items remain open. The student’s final checklist covers specific cases. Exhaustive coverage across applicable screens, including Google linking, remains unverified.

If 100 students were to start using the application tomorrow, I would prioritize the following risks.

| Rank | Risk | Impact | Proposed improvement |
| --- | --- | --- | --- |
| 1 — High | In-memory authentication sessions and OAuth proofs | Restarts sign users out, pending authentication attempts are lost, memory usage can grow, and multiple instances cannot share authentication state | Use a shared persistent session store and atomic OAuth proof consumption |
| 2 — High | Production capacity is untested | Concurrent students could exceed application, database or model-provider capacity | Run controlled load tests and introduce appropriate resource limits, monitoring and rate limiting |
| 3 — Medium | Render free-tier cold starts | Students may experience a long initial wait after inactivity | Use suitable hosting capacity and measure cold-start performance |
| 4 — Medium | Operational recovery is incomplete | Deployment rollback is verified, but production database backup restoration has not been demonstrated | Document and test database recovery procedures |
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