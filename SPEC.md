# CoLearn

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option
<!-- One line: lab booking, study groups, club events, or the own project the lecturer approved. -->
Study groups

## Goals
- Students browse active study groups, search by course code, join when a place is available and cancel their membership.
- Organizers create, edit and close groups, set capacity and see who has registered.
- Organizers schedule sessions with a time and place, optionally request an editable plan suggestion and remove sessions. Students can review upcoming sessions.

## Deferred ideas
Filtering by study style or location, a separate group topic field, member-proposed meeting times and voting, automatic calendar invitations and generated Zoom links are outside this release. Organizers enter the meeting place themselves.

## Non-goals
- No payments: every event is free.
- No email or push notifications: members check the site.
- No mobile app: one web UI that also works on a phone screen.
- No Dating or Casual Social Matching: all group discovery is grounded strictly in subjects, courses, or shared learning goals.
- No Official Academic Record Keeping: will not track attendance for official credit or generate reports for university administration or professors.
- No Native Educational Content: will not create or host courses, lectures, or study materials.

## Constraints
- Node with Express, PostgreSQL, plain HTML and JavaScript in the UI.
- Passwords are stored only as a hash, never as readable text.

## The model feature
<!-- Which model, which modality, and what it does for a user.
     Name three things or the check fails: the input it receives, the output it produces,
     and what happens when the model is slow, rate-limited or wrong. -->
- The configured Gemini model comes from `MODEL_NAME`. Earlier live testing used Gemini 3.5 Flash Lite. The provider is called from `src/services/suggest.js` and nowhere else.
- Input: The title and the free-text notes the group owner types for a study session plus fixed planning instructions. No membership fields are added. Keep personal information out of free text.
- Output: A short plan of at most five bullet points for the session, shown in the session form for the owner to edit.
- When it fails: Missing configuration, a timeout or a 429 leaves the plan field unchanged and displays "Suggestion unavailable, write the plan yourself". If the answer is empty or longer than five points, it is discarded. Nothing is saved until the owner presses "Schedule session".

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Students sign in with an email address and password. Only a bcrypt hash of the password is stored.
- Optional Google sign-in uses the server authorization-code flow with state, nonce and PKCE S256. Ordinary Google login accepts existing accounts only. The first link requires a verified email, exactly one case-insensitive match and explicit confirmation with that account’s password. Later sign-ins use the verified Google subject. Ordinary login never creates a user or replaces a binding.

### Password registration (Slice 6 Step 1)

Signed-out visitors follow Create account from /login to GET /register. Registration creates an **unverified** email claim. It cannot prove mailbox ownership or confer email-based privileges. A duplicate response reveals availability. There is no email delivery, mailbox verification service or password recovery. Existing password login and Google confirmation still use bcrypt comparison without a new length check. Inputs sharing the first 72 bytes can compare alike. The minimum and byte ceiling below apply to new credentials only.

POST /api/register accepts uncompressed UTF-8 application/json up to 8192 bytes and exactly four strings. The service validates them in order.

- displayName is trimmed to 1–80 Unicode code points with a letter, number, punctuation or symbol. Exclude @, controls, line and paragraph separators and bidi controls.
- email excludes controls and is trimmed and lowercased. Use ASCII dot atoms up to 64 bytes total before @ and at least two alphanumeric domain labels with internal hyphens allowed, each up to 63 characters. Maximum 254 bytes overall. Plus tags and dots stay intact.
- password uses at least 15 Unicode code points, a non-whitespace character and at most 72 UTF-8 bytes. No CR, LF, trimming, normalization or truncation. passwordConfirmation must match exactly. All fields reject malformed Unicode and NUL.

The registration router checks a dedicated anonymous X-CSRF-Token from the page, valid across tabs for 15 minutes. A supplied Sec-Fetch-Site must be same-origin. Responses use no-store. Authenticated GET redirects to /groups and pending Google GET to /login. Both states block POST with 409. Invalid CSRF returns 403, unsupported formats 415, oversized bodies 413 and invalid inputs 400. Errors carry error and individual field errors also carry field.

The service hashes with bcrypt cost 10 and a fresh salt. The users data layer inserts once. Migration 005 retains raw uniqueness and adds unique lower(email). Under a write lock it stops for private review on collisions, blank, whitespace-bearing or non-ASCII legacy addresses or incompatible ASCII case mapping. No automatic account changes. Email conflict returns 409. After commit the existing session helper signs in the new user. Only then does 201 return user with id and displayName. An unexpected error returns 500. A failed session after insertion directs the visitor to sign in. No automatic retry.

Each app instance allows 30 anonymous registration page requests and five eligible POST attempts per IP (IPv6 /64) per separate 15-minute fixed window. Each bucket holds up to 10,000 live keys and refuses excess requests with 429 and Retry-After. Shared networks share limits and restarts clear counters. Before production deployment confirm exactly one trusted proxy replaces forwarding headers and direct origin access is blocked. Local registration uses the socket address. Multiple instances need coordinated limits and shared sessions and proofs.

### Google registration (Slice 6 Step 2)

With Google configured, /register offers Create account with Google. The button sends POST /auth/google/register/start with an empty JSON object and a dedicated anonymous X-CSRF-Token. The server regenerates the session and returns 200 with authorizationUrl. Only this endpoint records signup intent. GET /auth/google always initiates login. Both use the same verified ID token exchange with state, nonce and S256 PKCE. The server keeps single-use attempts and pending proofs for five minutes per stage, bound to the session. The OAuth cookie lasts ten minutes.

The callback requires a verified email and resolves an exact Google subject first, even after an email change. It never rewrites profile or credential data. For an unknown subject, one unbound password account at that email requires the existing explicit password-confirmed link. A different binding, ambiguous match or missing password on a link candidate fails closed. Only signup with zero matches can proceed to a name proof using the normalized verified address. No account is created in the callback.

GET /auth/google/register/confirm renders the anonymous name form. POST to the same path accepts only displayName under the password registration name rules. POST /auth/google/register/cancel takes an empty JSON object, consumes the proof, destroys the pending session and returns 204. Both use a separate proof-bound token. Invalid names can be corrected without extending expiry. The server consumes a valid proof before writing. A single insert stores the subject and SQL NULL password_hash. After session rotation and save, 201 returns user with id and displayName. A unique email or subject conflict cannot change the winning credentials or sign in the losing request.

The three POSTs require the configured Origin, same-origin if Sec-Fetch-Site is present, dedicated X-CSRF-Token and uncompressed UTF-8 JSON up to 8192 bytes. Starts and submissions have separate five-attempt quotas under the same address, window and capacity policy as password registration. Cancellation remains available at quota. Responses use no-store. Errors return error plus field for a name error. Statuses are 400 for malformed or invalid input, 403 for Origin or token refusal, 409 for conflicting sessions or identities, 410 for lost confirmation proofs, 413 for size, 415 for format, 429 with Retry-After for rate limits and 500 for unexpected failures. After an insert followed by session failure, use ordinary Google sign-in.

Migration 006 checks the existing unique keys, requires at least one credential and validates every non-null credential. Supported password hashes are 60-character bcrypt 2a or 2b encodings with cost 04–31. Google subjects are case-sensitive printable non-space ASCII, 1–255 characters. Incompatible data stops the migration for private review. Use a maintenance stop, migrate through 006 and start the null-safe application with working Google configuration. Alternatively deploy null-safe readers before migrating and enable signup last. Google-only users need Google configuration for web login. Password login for those users performs a dummy comparison and returns the usual 401. The operator MCP token lookup selects only ID and email.

Once any null hash exists, retain null-aware readers and subject sign-in on rollback. Restoring NOT NULL requires a separate approved migration and a locked check that no null hashes remain. Never invent credentials or modify existing accounts to downgrade. Multiple instances require shared atomic proof consumption, session storage and coordinated throttling.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
| Tool | What it does | Who may call it |
| --- | --- | --- |
| `my_upcoming_sessions` | Lists the upcoming study sessions, with time and place, of every group the token's owner belongs to | the token's owner |
| `open_groups` | Lists active groups for a course with their free places, including full groups | the token's owner |
| `join_group` | Adds the token's owner to an open group, refusing a group they are already in | the token's owner |

## UI
<!-- Stack, and the three or more screens. The graded checklist lives in docs/UI.md. -->
Express serves HTML, CSS and browser JavaScript for six pages. Sign in, Create account, Confirm display name and Link Google handle authentication. The Study groups page lists active groups with search, membership and organizer controls. The Group details page shows upcoming sessions and gives organizers a private roster and scheduling controls. The MCP tool `my_upcoming_sessions` combines sessions across a member’s groups. See [the UI checklist](docs/UI.md) for verified states and outstanding checks.

The Study groups page includes a keyboard-accessible “+ Create group” form independent of search and list updates. The organizer is included in Maximum participants. Success shows the saved group and an Open group link, even outside the current search.

## Architecture
<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->
One request, `POST /api/groups/2/join`, through every layer:

1. `src/app.js` builds the app: express-session reads the `sid` cookie, then the groups router from `src/routes/groups.js` matches the method and path.
2. `src/routes/requireAuth.js` (`requireApiAuth`) checks `req.session.userId`; with no session it answers 401 `{ error: "Please sign in first." }` and the handler never runs.
3. `src/routes/groups.js` reads the request and holds no rule: it rejects an id that is not digits only with 404, then calls `joinGroup({ groups }, { userId: req.session.userId, groupId: Number(req.params.id) })`. The user always comes from the session, never from the request body. It turns the result into 201, a `JoinError` into 404 or 409 through `JOIN_STATUS`, and passes any other error to the 500 handler.
4. `src/services/groups.js` (`joinGroup`) holds every rule and knows nothing about HTTP: a bad or out-of-range id, a missing or closed group → `not_found`; already a member → `already_member`; no free place → `full`. It decides all of this inside one transaction and returns `{ message: "You joined this group", group: { id, freePlaces } }`.
5. `src/data/groups.js` (`inGroupTransaction`) is the only place SQL for groups is written: `BEGIN`, `SELECT … FOR UPDATE` on the group row so two joins for the last place take turns, the membership count and insert, then `COMMIT`, or `ROLLBACK` on error. The `PRIMARY KEY (group_id, user_id)` on `memberships` in `migrations/001_slice1.sql` rejects a double join even if the code had a bug (error 23505, reported as `already_member`).
6. Back in the browser: `views/groups.html` is the page; `public/groups.js` renders each card (`card()`), and `changeMembership()` makes the REST call with `fetch('/api/groups/:id/join', { method: 'POST' })`. The state lives in the card's own elements: the button (Join, Joining…, Joined), the free-places line updated from `body.group.freePlaces`, and the message line (`role="status"` for success, `role="alert"` for a refusal). A 401 sends the browser to `/login`.

The MCP server enters at step 4. Its `join_group` tool calls the same `joinGroup`, so it gets the same rules and the same messages without going through HTTP.

Where this code does not match its own layering: the check on the group id is split in two. The route refuses anything that is not digits only, and the service refuses a number below 1 or above the Postgres integer range. I left it this way on purpose: how the id is written in the URL (`0x2`, `1e1`) is an HTTP concern, while which numbers can name a group is a rule the MCP tool needs too.

### Creating groups (Slice 5 Step 2)

Authenticated POST /api/groups accepts JSON with only `name`, `courseCode` and numeric `maxMembers`. The groups route verifies a dedicated session-bound X-CSRF-Token and passes the session user ID separately. The service trims a single-line title (1–120 UTF-16 units), trims and uppercases a course code (1–20 ASCII letters or digits starting with a letter), and requires an integer from 1 to 100. Editing shares these validation rules. The data layer inserts the active group and its organizer membership on one client in one transaction.

After commit, 201 returns a message and a group containing id, name, courseCode and freePlaces, with Location pointing to /api/groups/{id}. Invalid data returns 400, unauthenticated requests 401, invalid tokens 403, oversized bodies 413 and non-JSON requests 415. Unexpected failures use the generic 500 response. The existing list and MCP contracts are unchanged.

### Editing groups (Slice 5 Step 3)

The list page sends X-Include-Editable-Groups: 1 on GET /api/groups to request an additional `editableGroups` array of id and maxMembers for matching active groups organized by the viewer. The default list and public MCP summaries retain their existing fields. The organizer sees Edit group in place of Join and edits prefilled values in the shared form. Only one draft is open at a time.

Authenticated PUT /api/groups/:id accepts the same complete three fields as creation and requires a separate edit X-CSRF-Token. The service checks active status and organizer identity on the row locked by inGroupTransaction, then validates and counts memberships. Joins, cancellations and edits serialize on that row. A valid capacity below membership returns 409 with field maxMembers and the current minimum. Equality leaves zero places. The update changes only name, course_code and max_members. A later valid organizer save can overwrite an earlier edit.

After commit, 200 returns a message and a group containing id, name, courseCode, maxMembers and freePlaces. Invalid fields return 400, unauthenticated requests 401, token or organizer failures 403, unavailable targets 404, oversized bodies 413 and non-JSON requests 415. Database failures use the generic 500 response.

### Closing groups (Slice 5 Step 4)

The organizer confirms closure on an active group card. The dialog explains that search, direct access, upcoming lists and all group changes become unavailable. CoLearn retains memberships and every existing session, including plans. It sends no notifications and offers no reopen action.

`POST /api/groups/:id/close` takes the authenticated session user and decimal path ID only. Send the session’s dedicated close token in `X-CSRF-Token`. Success returns 200 with `{"message":"Group closed","group":{"id":42,"status":"closed"}}` for group 42. A repeated close returns 404. The existing active filters apply to HTTP and MCP.

The service checks active status and ownership under the same parent row lock as joining, leaving and editing. Scheduling validates and inserts on that transaction’s client. Deletion locates the parent first, locks it, re-reads the session and checks the locked owner before removal. A prior committed change stands. A writer waiting behind closure sees a closed group. Suggestions run outside write transactions and cannot save sessions.

### Registered members (AC-3)

Authenticated `GET /api/groups/:id/members` returns 200 with `{"members":[{"displayName":"Ana Petrova"}]}` or `{"members":[]}`. All responses use no-store. Only the session supplies identity. Signed-out and pending users receive 401. Invalid, missing and closed targets receive 404. Other signed-in users receive 403 for active groups they do not organize.

The service checks active status and ownership under the parent lock before fetching names on the same client. Membership rows determine inclusion. Order by display name then user ID, returning only the name. Blank names and names containing @ appear as “Unnamed member”. The details page loads the roster independently for organizers. Refresh members reads a new snapshot without reloading sessions or scheduling drafts. Reload the page to refresh both free places and names. Changes in another tab become visible on refresh.

### Screen rendering (Exercise 4)

| Screen | Rendering strategy | Reason | What the user sees while waiting |
| --- | --- | --- | --- |
| Sign in (`/login`) | Server-rendered HTML with browser-side form submission | The server controls whether Google sign-in is available. JavaScript submits the password form without a full page reload. | The sign-in form remains visible while the request is processed. |
| Create account (`/register`) | Server-rendered form and JavaScript submission | Bind the form to an anonymous session. | Creating account… with duplicate submissions blocked. |
| Study groups (`/groups`) | Server-rendered CoLearn account header with browser-rendered data | Search, join, leave, create, edit and close update the page without a full reload. | Loading study groups… and skeleton cards. |
| Group details (`/groups/:id`) | Server-rendered CoLearn account header with browser-rendered data | The organizer roster loads independently of upcoming sessions and the scheduling form. | Loading group… followed by Loading members… for organizers. |
| Google name confirmation (`/auth/google/register/confirm`) | Server-rendered form with JavaScript submission | The server binds the name to the pending proof. | Creating account… or Cancelling… with duplicate actions disabled. |
| Google account linking (`/auth/google/link`) | Server-rendered HTML | The server inserts a session-specific CSRF token before delivering the password confirmation form. | The browser waits for the server response during normal form navigation. |

Slice 5 Step 1 adds a shared header to both protected pages. The server renders the escaped session display name and a Sign out form before any group data loads. The header stays outside the changing main content. Personalized HTML uses `Cache-Control: no-store`. Both login methods generate one random CSRF token per authenticated session for `POST /logout`. Successful sign-out destroys that session, expires `sid` and redirects to `/login` with 303.

### Historical request waterfall (Exercise 4)

These observations predate the Slice 5 controls and describe the earlier deployment.

On 14 December 2026, the live study groups page was measured using browser DevTools with caching disabled and no network throttling.

| Request or event | Measured duration or elapsed time |
| --- | ---: |
| HTML document | 137 ms |
| `styles.css` | 77 ms |
| `groups.js` | 65 ms |
| Groups API fetch | 62 ms |
| DOMContentLoaded | 296 ms |
| Page load | 300 ms |
| All requests finished | 353 ms |

The HTML arrives before the browser fetches the group data. The API request is initiated by `groups.js`, so the page can show its heading, search controls and loading placeholders while waiting for the results. The server-rendered Google linking form instead requires the server to prepare the HTML with its CSRF token before delivery.

The four states of the study groups screen were checked on the live deployment:

- Loading: searching for `cs201` with network throttling displayed skeleton cards and “Loading study groups…”.
- Success: the search returned HTTP 200 and displayed Algorithms exam prep with three free places. The measured throttled request took 2.05 seconds.
- Empty: searching for `XX999` returned HTTP 200 and displayed “No study groups found for this course”.
- Error: switching DevTools to Offline and searching displayed “Could not reach the server. Check your connection and try again.” and a Try again button. Restoring the connection and pressing Try again returned HTTP 200 in 1.18 seconds and restored the empty state.

These are individual browser measurements, not guaranteed response times or a load test. The server-rendered linking screen was classified by inspecting its route and HTML, not by a separate waterfall measurement.

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 organizer sees registered members', ...).
     Say who acts, what they see, and what must be true in the database. -->
- [AC-1] A signed-in member who opens `/groups` and filters by a course code sees only active study groups for that course.
- [AC-2] A member who signs up for a study group with no free places sees the message "Group Full" and no new row appears in the `memberships` table.
- [AC-3] An organizer who opens a study group details page sees the list of members signed up, while a non-organizer who opens the same group does not see that list.
- [AC-4] A member who is already signed up for a group and presses sign up again gets a 409 Conflict status code and no duplicate row is added to `memberships`.
- [AC-5] With no Gemini key set, an organizer who types a title and notes for a session sees an empty plan field with the note "Suggestion unavailable, write the plan yourself", and can still save the session.
- [AC-6] A search query submitted with an invalid or non-existent course code renders an empty list with the message "No study groups found for this course".
- [AC-7] Cancelling a study group membership frees the place, and the group immediately accepts a new registration.
- [AC-8] An organizer who deletes a scheduled session no longer sees it on the group page, no row for it remains in the `sessions` table, and it disappears from the member's `my_upcoming_sessions` result.
- [AC-9] The MCP tool `join_group` refuses a request for a full study group with the same message the API returns, "Group Full", and no new row appears in `memberships`.

### Slice 1: sign-in and active study groups list
- [AC-10] A visitor who opens `/groups` without signing in lands on `/login`, and a request to `/api/groups` without a session gets 401 and no groups.
- [AC-11] After signing in with a seeded account, `/groups` shows the seeded active study groups, each with its name, course code and number of free places, and no closed group.
- [AC-12] Deleting one group row in the database and reloading `/groups` removes that group from the screen.
- [AC-13] A visitor who signs in with a wrong password sees the message "Wrong e-mail or password" and gets no session cookie.

### Slice 2: joining a study group
- [AC-14] A signed-in student who presses "Join" on an active group with free places sees "You joined this group", the card shows one free place less, and one new row for them appears in `memberships`.
- [AC-15] A signed-in student who tries to join a group with no free places gets 409 and sees "Group Full", and no new row appears in `memberships`.
- [AC-16] A student who is already a member and joins the same group again gets 409 and sees "You are already in this group", and `memberships` still has exactly one row for them in that group.
- [AC-17] Joining a closed group, or a group id that does not exist, gets 404 and sees "Group not found", and no row is added.
- [AC-18] A visitor who is not signed in and sends a join request gets 401, and no row is added.

### Slice 3: MCP tools for open groups and joining
- [AC-19] The MCP tool `open_groups`, called with a course code, returns only the active groups of that course with their free places, the same list `/api/groups` shows for that course, and no closed group.
- [AC-20] The MCP tool `join_group`, called with the token of a signed-in student for an active group with free places, adds exactly one row to `memberships` for that student and returns "You joined this group".
- [AC-21] The MCP tool `join_group` for a group the token's owner is already in returns "You are already in this group", and for a closed or missing group returns "Group not found", with no new row in either case.
- [AC-22] An MCP call without a valid token is refused and changes nothing in `memberships`.

### Slice 4a: study sessions and my_upcoming_sessions
- [AC-23] The owner of a group who schedules a session with a title, a place and a start time in the future gets 201, and one row for that group appears in `sessions`.
- [AC-24] A session with an empty title, an empty place or a start time in the past is refused with 400 and a readable message, and no row is added.
- [AC-25] Scheduling a session at the same start time as another session of the same group gets 409 "There is already a session at that time", and no second row appears.
- [AC-26] A signed-in member who is not the owner and tries to schedule or delete a session in an active group gets 403 "Only the group owner can do this", and `sessions` is unchanged.
- [AC-27] The owner who deletes a session in an active group gets 204, the session is gone from the group page, and no row for it remains in `sessions`.
- [AC-28] The MCP tool `my_upcoming_sessions` returns the upcoming sessions, with time and place, of every active group the token's owner belongs to, sorted by start time, with no past session and no session of a group they are not in.

### Slice 4b: suggested session plan (the model feature)
- [AC-29] The owner who presses "Suggest plan" with a title and notes gets a plan of one to five short bullet points in the plan field, which they can edit before saving; only the title and the notes are sent to the model, nothing about any member.
- [AC-30] When the model has no key, times out (5 seconds) or answers 429, the plan field stays empty with the note "Suggestion unavailable, write the plan yourself", and the session can still be saved.
- [AC-31] An answer that is empty, has more than five points, or a point longer than 200 characters is discarded and treated like AC-30.
- [AC-32] A member who is not the owner and asks for a suggestion gets 403 "Only the group owner can do this", and the model is never called.
- [AC-33] Nothing is saved by a suggestion: `sessions` changes only when the owner presses "Schedule session", and the saved row then holds the plan as edited.

### Google sign-in
- [AC-34] An existing user confirms their password once to link a verified Google identity, then signs in by subject. Password sign-in remains available without Google configuration.
- [AC-35] Pending users have no authenticated access. Invalid, expired, replayed or conflicting proofs grant no access and cannot replace a binding.

### Slice 5 Step 1 — CoLearn identity and sign-out
- [AC-36] All four pages show CoLearn branding and tab titles, including the loaded group title, while retaining functional headings.
- [AC-37] After password sign-in, both protected pages show the student's account name and Sign out button across navigation and reloads.
- [AC-38] First confirmed and returning Google sign-ins show the same header with the existing account name. Pending linking grants no authenticated identity or access.
- [AC-39] Sign out destroys the current server session, expires its cookie and returns the student to /login. Other sessions remain signed in.
- [AC-40] After sign-out, protected pages redirect to /login and protected APIs return 401 even with the previous cookie.
- [AC-41] At desktop and narrow widths the header remains usable by keyboard with visible focus and safely displays names containing special characters.

### Slice 5 Step 2 — Create study groups
- [AC-42] A signed-in student can open and cancel a labeled keyboard-accessible creation form in any list state. Cancel restores focus and writes nothing.
- [AC-43] Valid creation returns 201 and saves one active group with trimmed title, normalized course and the signed-in organizer as sole first member. Five places leave four available.
- [AC-44] Invalid titles, courses, unsupported fields and capacities other than integers from 1 through 100 cause no writes. The form explains errors and preserves correctable input.
- [AC-45] Anonymous and pending sessions get 401. Missing, invalid or foreign tokens get 403 for signed-in requests. Supplied organizer or status fields cannot create a group.
- [AC-46] A failed organizer membership insert rolls back the group insert, releases the client and returns a generic error.
- [AC-47] Repeated activation while creating sends one request. The form announces progress and restores controls after failure without automatic retries.
- [AC-48] Success shows the new group and an Open group link even outside the filter or after refresh failure. The saved group opens with organizer controls and persists across reload.
- [AC-49] The organizer consumes one place. Capacity 1 is full and capacity 100 leaves 99 free. Duplicate joins, owner leave restrictions, final-place handling and scheduling permissions are preserved. HTTP and MCP listings agree.

### Slice 5 Step 3 — Edit study groups
- [AC-50] Organizers see Edit group instead of Join and no Leave group on owned active cards, including full and filtered groups. Other students retain their controls and receive no editable values for those groups.
- [AC-51] Edit opens a labeled keyboard-accessible form prefilled with title, course and total capacity. Cancel writes nothing and restores focus. Opening another form cannot silently discard a draft.
- [AC-52] Successful organizer edits return 200 and persist normalized fields and recalculated free places while preserving the group ID, owner, status, creation time, memberships and scheduled sessions.
- [AC-53] Unsigned and pending users receive 401. Wrong or missing edit tokens and non-organizers receive 403. Invalid, missing and closed targets return 404 with valid credentials. Refusals leave data intact.
- [AC-54] Step 2 validation applies to edits, including integer capacity 1–100. Invalid input and unexpected identity fields return 400 without changes.
- [AC-55] Capacity equal to membership succeeds with zero free places. A lower valid capacity returns 409 with the current minimum and leaves every field unchanged.
- [AC-56] Joining and reducing capacity serialize on the same lock in both orders. Failed transactions leave no partial update.
- [AC-57] The form announces saving, prevents duplicate saves, preserves drafts on failure and never automatically retries. Successful changes refresh values and ordering, preserve search and leave a working confirmation link even when filtered out or refresh fails.
- [AC-58] HTTP and MCP agree on updated names, courses and free places. Default list and MCP response shapes stay unchanged. MCP exposes no organizer metadata or edit tool.

### Slice 5 Step 4 — Close study groups

- [AC-59] Only active organizer cards offer Close group, including full and filtered groups.
- [AC-60] The labeled dialog names the group and consequences. Cancel has initial focus. Cancel and Escape restore focus without writes. Open drafts are protected.
- [AC-61] Signed-out and pending users receive 401. Wrong, missing and cross-session tokens receive 403. Password and Google sessions issue separate close tokens.
- [AC-62] Active non-organizers receive 403. Invalid, missing and closed targets receive 404. Refusals write nothing.
- [AC-63] A confirmed organizer close returns 200 and changes only status, retaining identity, membership and session data.
- [AC-64] Closed groups disappear from active searches. Detail API, join, edit and leave return 404. Direct pages display Group not found.
- [AC-65] Close serializes with join, edit, leave and another close in both orders. Rollback preserves records.
- [AC-66] Closed groups refuse scheduling and suggestions with 404 before model use. Deletion returns 404 Session not found. Both session writes serialize with close.
- [AC-67] MCP open_groups and my_upcoming_sessions omit closed groups. join_group returns Group not found. Tool contracts stay unchanged.
- [AC-68] The UI prevents duplicate submissions, announces outcomes, preserves search and handles stale or uncertain results and failed refreshes without retrying writes.

### Slice 5 Step 5 — Registered members (AC-3)

- [AC-69] AC-3 organizers see each registration once on opening active details. Include the organizer only if registered and preserve duplicate names.
- [AC-70] AC-3 members who are not organizers and outsiders see no roster and make no roster request. Direct access returns 403. Signed-out and pending users receive 401.
- [AC-71] AC-3 returns ordered display names only with no-store, privacy fallbacks and literal text rendering.
- [AC-72] AC-3 refresh reflects committed joins and cancellations. Reads serialize in either order with both operations and exclude rolled-back changes.
- [AC-73] AC-3 invalid, absent and closed targets return 404. Roster reads serialize with closure. Closed details retain the missing-group state.
- [AC-74] AC-3 loading, success, empty, retry and access loss support responsive layouts and keyboard use. Failures clear names, late responses cannot restore them and ordinary refresh preserves drafts and sessions.
- [AC-75] AC-3 preserves group summaries, details payloads, free-place rules, session controls and MCP contracts without exposing rosters.

### Slice 6 Step 1 — Password registration

- [AC-76] Sign in links to a labeled, branded registration form with or without Google. The form establishes a private anonymous session.
- [AC-77] Only the four documented fields pass validation. Invalid data gives 400 without hashing or writing. Names and emails are normalized as documented.
- [AC-78] Accept exactly matching new passwords within the code point and byte bounds. Equal credentials on separate accounts have distinct cost-10 bcrypt hashes.
- [AC-79] Reject invalid session states, token failures, cross-site requests, malformed, oversized and unsupported bodies without creating an account.
- [AC-80] Per-client quotas include failures and parallel attempts, return retry timing and recover at expiry while bounding memory.
- [AC-81] Fresh and upgraded schemas enforce case-insensitive uniqueness. Dirty upgrades roll back. Two independent simultaneous registrations yield one 201, one 409 and one usable account.
- [AC-82] Registration rotates sid, shows the escaped name on both protected pages and issues independent working action tokens. Logout and subsequent password login work.
- [AC-83] Hash and database failures reveal no private diagnostics. Session failure after commit directs the visitor to sign in and grants no authenticated session.
- [AC-84] A single pending submission announces progress. Errors restore controls, clear secrets and move focus. Success announces sign-in and focuses Continue to study groups.
- [AC-85] Password sign-in remains available. A new account requires explicit password confirmation before first Google linking and can later sign in by subject. Ordinary Google login cannot create accounts. Only explicit Google registration with name confirmation can create one.

### Slice 6 Step 2 — Google registration

- [AC-86] Create account with Google appears only when configured. Disabled routes return 404 and password registration remains available.
- [AC-87] Only a valid registration start can establish signup intent. A login query cannot select it and concurrent starts cannot reuse the same anonymous session.
- [AC-88] Only a verified, current, session-bound Google exchange can advance once. No account is created by the callback.
- [AC-89] A linked subject signs into its original account even if the verified email changes. Email alone never grants access.
- [AC-90] An existing unbound password account requires password confirmation. Missing hashes and conflicting identities cannot link. A name proof cannot substitute for a link proof.
- [AC-91] New Google users remain anonymous pending a valid display name. Client-supplied identity fields are refused and an invalid name can be corrected.
- [AC-92] Confirmation creates one Google-only account without a password, membership or MCP token. A fresh session displays the escaped name, supports logout and allows later Google sign-in.
- [AC-93] Null or absent password hashes always fail password login with the ordinary 401 after one dummy comparison.
- [AC-94] Fresh and populated databases accept migration 006. Invalid credentials or missing uniqueness protections roll back. Each user needs a valid credential and both identity keys remain unique.
- [AC-95] Concurrent Google and password signup for one address yield one account, one success and one conflict in either commit order. The losing request receives no session.
- [AC-96] Competing Google subject, email and binding writes cannot overwrite credentials. A waiting insert can succeed after rollback.
- [AC-97] Confirmation, cancellation, expiry and session replacement prevent proof reuse. A losing request cannot overwrite the winning session cookie.
- [AC-98] Registration checks Origin, tokens, body limits and quotas. Private failures stay generic and an account committed before session failure can sign in with Google.
- [AC-99] The operator script can issue a token for a Google-only user with the correct ownership and no hash in the owner result.
- [AC-100] The UI prevents duplicate actions, announces progress and failures, supports cancellation and focuses the continuation link after successful signup.

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | `test/http/groups.test.js` · "AC-1 padded lowercase search returns only active groups of that course, including full groups" checks CS201 and full MA102 with their free-place counts. The supervisor also verified filtering in the browser. |
| AC-2 | Proved at slice level by AC-15: `test/http/join.test.js` · "AC-15 AC-2 a student who joins a group with no free places gets 409 "Group Full" and no new row" and "AC-15 AC-2 two students who join at the same time for the last free place…"; `test/services/join.test.js` · two "AC-15 AC-2 …" unit tests |
| AC-3 | `test/services/groupMembers.test.js`, `test/http/groupMembers.test.js` and `test/browser/group.test.js` explicitly test organizer and non-organizer views. See AC-69 through AC-75. |
| AC-4 | Proved at slice level by AC-16: `test/http/join.test.js` · "AC-16 AC-4 a member who joins the same group again gets 409 "You are already in this group" and still exactly one row"; `test/services/join.test.js` · three "AC-16 AC-4 …" unit tests |
| AC-5 | `test/http/suggest.test.js` · "AC-30 AC-5 with no Gemini key the owner who asks for a plan gets 200, an empty plan and the note, and can still schedule the session" |
| AC-6 | `test/services/groups.test.js` (2) checks unmatched, blank and repeated codes. `test/http/groups.test.js` (3) checks authentication, the labeled form and empty results including closed-only courses. `test/browser/groups.test.js` (6) checks that submitted searches clear previous cards and announce "No study groups found for this course", plus unfiltered browsing, retry, Show all and late responses. |
| AC-7 | `test/http/leave.test.js` (11) includes "AC-7 a full group accepts another student immediately after membership cancellation", plus authorization, rollback, concurrent requests and personal feed checks. `test/services/leave.test.js` (8) checks cancellation rules and recounting. `test/services/groups.test.js` and `test/http/groups.test.js` (1 each) check viewer eligibility. `test/browser/groups.test.js` (4) checks visibility, confirmation, filtered counts and error recovery. The supervisor verified the MA102 handoff in two browser sessions (0 → 1 → 0 free places). |
| AC-10 | `test/http/auth.test.js` · "AC-10 a visitor who opens /groups without signing in lands on /login"; `test/http/groups.test.js` · "AC-10 the list API refuses a visitor who is not signed in with a 401" |
| AC-11 | `test/http/groups.test.js` · "AC-11 after signing in with a seeded account, /groups shows the seeded active groups…"; `test/services/groups.test.js` · three "AC-11 …" unit tests |
| AC-12 | `test/http/groups.test.js` · "AC-12 deleting one group row in the database and reloading removes that group from the list" |
| AC-13 | `test/http/auth.test.js` · two "AC-13 …" tests (wrong password, unknown e-mail: 401, message, no cookie); `test/services/auth.test.js` · three "AC-13 …" unit tests |
| AC-14 | `test/http/join.test.js` · "AC-14 a student who joins an active group with free places gets 201 "You joined this group", one free place less, and one new row"; `test/services/join.test.js` · three "AC-14 …" unit tests (joins with one place less, last place leaves zero, a database error is passed on) |
| AC-15 | `test/http/join.test.js` · "AC-15 AC-2 a student who joins a group with no free places gets 409 "Group Full" and no new row" and "AC-15 AC-2 two students who join at the same time for the last free place: one gets in, the other gets 409 "Group Full""; `test/services/join.test.js` · two "AC-15 AC-2 …" unit tests (full, over its limit) |
| AC-16 | `test/http/join.test.js` · "AC-16 AC-4 a member who joins the same group again gets 409 "You are already in this group" and still exactly one row"; `test/services/join.test.js` · three "AC-16 AC-4 …" unit tests (member, member of a full group, duplicate-key error) |
| AC-17 | `test/http/join.test.js` · "AC-17 joining a closed group, a group id that does not exist, a malformed id or one too large for the database gets 404 "Group not found" and no row"; `test/services/join.test.js` · three "AC-17 …" unit tests (closed, missing, not a positive whole number up to 2147483647) |
| AC-18 | `test/http/join.test.js` · "AC-18 a visitor who is not signed in and sends a join request gets 401 and no row" |
| AC-9 | `test/mcp/tools.test.js` · "AC-9 join_group for a full group returns the API's message "Group Full" and adds no row" |
| AC-19 | `test/mcp/tools.test.js` · "AC-19 open_groups with a course code returns the same active groups and free places as /api/groups for that course", "AC-19 open_groups never returns a closed group: a course with only a closed group gives an empty list" and "AC-19 open_groups without a course code is refused with a readable message"; `test/services/groups.test.js` · three "AC-19 …" unit tests (one course only, case and spaces ignored, unknown course or no course code) |
| AC-20 | `test/mcp/tools.test.js` · "AC-20 join_group with a student's token for an active group with free places adds exactly one row and returns "You joined this group""; `test/mcp/server.test.js` · "AC-20 a join_group sent just before the client closes stdin is still carried out and answered, and then the server exits" |
| AC-21 | `test/mcp/tools.test.js` · "AC-21 join_group for a group the token's owner is already in returns "You are already in this group" and adds no row" and "AC-21 join_group for a closed or missing group returns "Group not found" and adds no row" |
| AC-22 | `test/mcp/tools.test.js` · "AC-22 join_group and open_groups without a valid token are refused and change nothing in memberships"; `test/mcp/server.test.js` · "AC-22 with no database and no MCP_TOKEN the server still answers initialize, tools/list and find_lecture, and refuses the project tools" and "AC-22 with a token but no database, join_group is refused with a readable message, and the server keeps answering"; `test/services/tokens.test.js` · five "AC-22 …" unit tests (only a hash is stored, missing or blank token, unknown token, lookup by hash, database error passed on) |
| AC-8 | Proved at slice level by AC-27 and AC-28: `test/http/sessions.test.js` · "AC-27 AC-8 the owner who removes a session gets 204, it is gone from the group page, and no row for it remains"; `test/mcp/sessions.test.js` · "AC-28 AC-8 a session the owner removes disappears from the member's my_upcoming_sessions and leaves no row"; `test/services/sessions.test.js` · two "AC-27 AC-8 …" / "AC-28 AC-8 …" unit tests |
| AC-23 | `test/http/sessions.test.js` · "AC-23 the owner who schedules a session with a title, a place and a future start time gets 201 and one row for that group" and "AC-23 a group that is missing, closed, or an id that is malformed or too large gets 404 "Group not found" and no row"; `test/services/sessions.test.js` · three "AC-23 …" unit tests (schedules and trims, real clock, missing or closed group or bad id) |
| AC-24 | `test/http/sessions.test.js` · "AC-24 an empty title, an empty place or a start time in the past gets 400 with a readable message and no row" and "AC-24 a body that is not valid JSON gets 400 and no row"; `test/services/sessions.test.js` · five "AC-24 …" unit tests (title, place, length, no time zone, past or now) |
| AC-25 | `test/http/sessions.test.js` · "AC-25 scheduling at the same start time as another session of the group gets 409, also with another offset, and no second row"; `test/services/sessions.test.js` · three "AC-25 …" unit tests (same time, duplicate-key backstop, other database error passed on) |
| AC-26 | `test/http/sessions.test.js` · "AC-26 a signed-in member who is not the owner gets 403 "Only the group owner can do this" for scheduling and removing, and sessions is unchanged" and "AC-26 a visitor who is not signed in gets 401 for the group page, scheduling and removing, and sessions is unchanged"; `test/services/sessions.test.js` · three "AC-26 …" unit tests (schedule, even with an invalid body; remove; isOwner false on the group page) |
| AC-27 | `test/http/sessions.test.js` · "AC-27 AC-8 the owner who removes a session gets 204, it is gone from the group page, and no row for it remains", "AC-27 the group page API shows the owner the upcoming sessions sorted by time, no past one, and isOwner true; a member gets isOwner false", "AC-27 the /groups/:id page is served to a signed-in user and sends a visitor to /login" and "AC-27 removing a session that does not exist, or with a malformed id, gets 404 "Session not found""; `test/services/sessions.test.js` · four "AC-27 …" unit tests |
| AC-28 | `test/mcp/sessions.test.js` · "AC-28 my_upcoming_sessions gives a member the upcoming sessions of their group with time and place, sorted by start time, and no past session", "AC-28 my_upcoming_sessions leaves out the sessions of a group the token's owner is not in", "AC-28 AC-8 a session the owner removes disappears from the member's my_upcoming_sessions and leaves no row" and "AC-28 my_upcoming_sessions without a valid token is refused and changes nothing in sessions"; `test/services/sessions.test.js` · two "AC-28 …" unit tests (user id and current time passed to the store, real clock) |
| AC-29 | `test/services/suggest.test.js` · "AC-29 the owner who asks with a title and notes gets the plan as bullet lines and no note; the model is asked once" and "AC-29 only the title and the notes are sent: nothing about the group, its owner or any member" and "AC-29 a formatted plan of exactly 1000 characters is returned intact" and "AC-29 a shorter suggestion keeps its original points after formatting" |
| AC-30 | `test/services/suggest.test.js` · "AC-30 AC-5 with no key or no model name there is no client, and the owner gets an empty plan with the note" and "AC-30 AC-5 the model gets 5 seconds; one that does not answer in time gives an empty plan with the note" and "AC-30 AC-5 a 429 from the model, or any other error status, gives an empty plan with the note" |
| AC-31 | `test/services/suggest.test.js` · "AC-31 an empty answer, or one with only blank lines or bare markers, is discarded: empty plan with the note" and "AC-31 an answer with six points is discarded: empty plan with the note" and "AC-31 an answer with one point over 200 characters is discarded: empty plan with the note" and "AC-31 a formatted plan over 1000 characters falls back even when each point fits" |
| AC-32 | `test/http/suggest.test.js` · "AC-32 a member who is not the owner and asks for a plan gets 403 "Only the group owner can do this", and sessions is unchanged" · `test/services/suggest.test.js` · "AC-32 a member who is not the owner gets "Only the group owner can do this", even with an empty title, and the model is never called" |
| AC-33 | `test/services/suggest.test.js` · "AC-33 a suggestion, successful or not, writes nothing to sessions" · `test/http/suggest.test.js` · "AC-33 a suggestion saves nothing: sessions is unchanged after several suggestions" and "AC-33 the owner who schedules with a plan gets 201 and the row holds the plan as edited, trimmed" · `test/services/sessions.test.js` · "AC-33 the owner schedules a session with a plan: the plan as edited is trimmed and written with the row" |
| AC-34 | `test/services/google.test.js`, `test/http/google.test.js`, `test/http/googleClient.test.js` cover first link, later login and optional configuration. |
| AC-35 | The same three suites cover verified claims, callback and confirmation failures, concurrent requests and session isolation. |
| AC-36 | `test/http/auth.test.js`, `test/http/google.test.js` and `test/browser/group.test.js` cover four branded pages and the dynamic title. |
| AC-37 | `test/http/auth.test.js` checks session names on both pages and ignores supplied identity. |
| AC-38 | `test/http/google.test.js` checks pending linking, confirmed and returning accounts. |
| AC-39 | `test/http/auth.test.js` and `test/http/google.test.js` check CSRF, isolation, destruction failure, cookie expiry and redirects. |
| AC-40 | `test/http/auth.test.js` and `test/http/google.test.js` check revoked session access. |
| AC-41 | `test/http/auth.test.js` checks native controls, header position and literal escaped names. Width, keyboard and focus require browser verification. |
| AC-42 | `test/http/createGroup.test.js`, `test/browser/groups.test.js` check markup, opening, cancel and focus. |
| AC-43 | `test/services/createGroup.test.js`, `test/http/createGroup.test.js`, `test/http/google.test.js` check normalization and ownership. |
| AC-44 | `test/services/createGroup.test.js`, `test/http/createGroup.test.js`, `test/browser/groups.test.js` check invalid data and boundaries. |
| AC-45 | `test/http/createGroup.test.js`, `test/http/google.test.js`, `test/services/createGroup.test.js` check session, token and spoofing refusals. |
| AC-46 | `test/http/createGroup.test.js` injects a membership failure after a real insert. `test/services/createGroup.test.js` checks propagation. |
| AC-47 | `test/browser/groups.test.js` checks pending submissions, network failure and recovery. |
| AC-48 | `test/browser/groups.test.js` and `test/http/createGroup.test.js` check confirmation, link, saved details and ownership. |
| AC-49 | `test/services/createGroup.test.js`, `test/http/createGroup.test.js`, `test/mcp/tools.test.js` check capacity, permissions and cross-interface listings. |
| AC-50 | `test/services/editGroup.test.js`, `test/http/editGroup.test.js`, `test/browser/groups.test.js` check filtered metadata and organizer controls. |
| AC-51 | `test/browser/groups.test.js` checks prefill, cancel, focus and draft protection. |
| AC-52 | `test/services/editGroup.test.js` and `test/http/editGroup.test.js` verify normalized results and preserved related data. |
| AC-53 | `test/services/editGroup.test.js`, `test/http/editGroup.test.js`, `test/http/google.test.js` check locked ownership, authentication, tokens and targets. |
| AC-54 | `test/services/editGroup.test.js` and `test/http/editGroup.test.js` check shared validation and refusals. |
| AC-55 | `test/services/editGroup.test.js` and `test/http/editGroup.test.js` check equality and conflict. |
| AC-56 | `test/http/editGroup.test.js` verifies blocking and rollback. `test/services/editGroup.test.js` checks error propagation. |
| AC-57 | `test/browser/groups.test.js` checks duplicate submission, failures, filter, order and confirmation. |
| AC-58 | `test/http/editGroup.test.js` and `test/mcp/tools.test.js` check response compatibility and updated listings. |
| AC-59 | `test/browser/groups.test.js` |
| AC-60 | `test/browser/groups.test.js` |
| AC-61 | `test/http/closeGroup.test.js`, `test/http/google.test.js` |
| AC-62 | `test/services/closeGroup.test.js`, `test/http/closeGroup.test.js` |
| AC-63 | `test/services/closeGroup.test.js`, `test/http/closeGroup.test.js` |
| AC-64 | `test/http/closeGroup.test.js`, `test/browser/group.test.js` |
| AC-65 | `test/services/closeGroup.test.js`, `test/http/closeGroup.test.js` |
| AC-66 | `test/http/closeGroup.test.js`, `test/services/sessions.test.js`, `test/http/sessions.test.js`, `test/http/suggest.test.js` |
| AC-67 | `test/mcp/tools.test.js`, `test/mcp/sessions.test.js` |
| AC-68 | `test/browser/groups.test.js` |
| AC-69 | `test/services/groupMembers.test.js`, `test/http/groupMembers.test.js`, `test/browser/group.test.js` |
| AC-70 | `test/services/groupMembers.test.js`, `test/http/groupMembers.test.js`, `test/browser/group.test.js` |
| AC-71 | `test/services/groupMembers.test.js`, `test/http/groupMembers.test.js`, `test/browser/group.test.js` |
| AC-72 | `test/http/groupMembers.test.js` observes PostgreSQL blocking and rollback for join and leave. |
| AC-73 | `test/http/groupMembers.test.js`, `test/services/groupMembers.test.js`, `test/browser/group.test.js` |
| AC-74 | `test/browser/group.test.js` exercises states and delayed responses in a VM. The student reported 18/18 AC-3 manual checks passed. Screen-reader behavior remains unverified. |
| AC-75 | `test/http/groupMembers.test.js`, `test/browser/group.test.js` and existing regressions in `test/mcp/tools.test.js` and `test/mcp/sessions.test.js` |
| AC-76 | `test/http/registration.test.js`, `test/http/registrationLimits.test.js` |
| AC-77 | `test/services/registration.test.js`, `test/http/registrationLimits.test.js` |
| AC-78 | `test/services/registration.test.js`, `test/http/registration.test.js` |
| AC-79 | `test/http/registrationLimits.test.js`, `test/http/registration.test.js` |
| AC-80 | `test/http/registrationLimits.test.js` |
| AC-81 | `test/http/registrationMigration.test.js`, `test/http/registration.test.js` |
| AC-82 | `test/http/registration.test.js` |
| AC-83 | `test/services/registration.test.js`, `test/http/registrationLimits.test.js` |
| AC-84 | `test/browser/register.test.js` |
| AC-85 | `test/http/registration.test.js`, `test/http/auth.test.js`, `test/http/google.test.js`, `test/services/google.test.js` |
| AC-86 | `test/http/googleRegistration.test.js`, `test/browser/googleRegistration.test.js` |
| AC-87 | `test/http/googleRegistration.test.js` |
| AC-88 | `test/http/googleRegistration.test.js`, `test/http/googleClient.test.js` |
| AC-89 | `test/services/googleRegistration.test.js`, `test/http/googleRegistration.test.js` |
| AC-90 | `test/services/googleRegistration.test.js`, `test/http/googleRegistration.test.js` |
| AC-91 | `test/services/googleRegistration.test.js`, `test/http/googleRegistration.test.js` |
| AC-92 | `test/services/googleRegistration.test.js`, `test/http/googleRegistration.test.js` |
| AC-93 | `test/services/googleRegistration.test.js`, `test/http/googleRegistration.test.js` |
| AC-94 | `test/http/googleRegistrationMigration.test.js` |
| AC-95 | `test/http/googleRegistrationRace.test.js` |
| AC-96 | `test/http/googleRegistrationRace.test.js` |
| AC-97 | `test/http/googleRegistration.test.js` |
| AC-98 | `test/http/googleRegistration.test.js`, `test/services/googleRegistration.test.js` |
| AC-99 | `test/http/googleRegistration.test.js` |
| AC-100 | `test/browser/googleRegistration.test.js` |

## Spec vs result

### Slice 6 Step 2

Google registration uses a separate intent and a confirmation page. The tests use fake Google providers, isolated local PostgreSQL and a browser VM. Live verification, production proxy checks and manual browser checks for this step remain pending.


### Slice 6 Step 1

Registration has automated service, PostgreSQL, HTTP and browser VM tests. Manual browser and screen-reader checks and production proxy verification remain pending.


### Slice 5 local release candidate · 8a01f6e

Steps 1–5 added the CoLearn account header and sign-out, creation with organizer registration, editing, closure and the organizer-only roster. Original AC-3 is implemented through AC-69–75. Service, HTTP and browser tests name AC-3 separately for both roles. A regression test caught a delayed response restoring names after scheduling detected closure. The page now clears names and discards stale responses.

The student reported manual checklist passes of 12/12, 14/14, 16/16, 15/15 and 18/18 respectively. The last includes direct API authorization and response privacy. [Readiness](READINESS.md#6-security-basics-checked) separates local results from historical deployment evidence.

The student confirmed **21/22** on the separate [final local UI checklist](docs/UI.md#the-four-states-on-every-screen). Loading passed 6/6 with feedback reported within approximately 100 ms, empty states 3/3 including a simulated empty roster, error handling 6/6 and success 6/7. No exact timing or measurement method was reported. Google sign-in was absent from the forwarded Codespaces login page, leaving Google linking with an appropriate local test fixture unconfirmed. The four global UI items remain open pending exhaustive evidence across applicable screens.

### Earlier slice records

Counts, outstanding work and first-person observations below describe each milestone at the time. The later search and cancellation work resolved AC-6 and AC-7.

<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
- Passed: AC-10, AC-11, AC-12 and AC-13. I checked each by hand (browser, curl, psql), and 15 tests cover them.
- Reinterpreted: the plan put the pages in `public/`, but the agent moved them to `views/`, because anything in `public/` is served without sign-in and `/groups.html` would have bypassed AC-10. The free-places calculation also moved from the data layer to the service, where business rules belong.
- Missed: the agent's first malformed-JSON test was a placeholder that always passed without calling the app. I rejected it and it was replaced with a real request that expects a 400 and no stack trace.
- Changed in the spec: AC-10 now also covers `/api/groups`, because the list comes from that API and the old criterion only protected the page.

Slice 2 (joining):
- Passed: AC-14 to AC-18, by tests (17) and by hand in the browser, curl and psql. Commenting out the rule lines made 9 tests fail.
- Missed: an id above the Postgres integer range gave a 500. Fixed in the service with a test. `0x2` and `1e1` passed `Number()`; the route now accepts digits only.
- Changed in the spec: nothing.

Slice 3 (MCP tools):
- Passed: AC-9 and AC-19 to AC-22, by tests and by hand through the MCP server with a real token and psql.
- Missed: a call sent just before the client closes stdin was answered "Could not reach the database right now". Fixed with a test.
- Reinterpreted: `open_groups` needs a token too, like `/api/groups` needs a session.
- Changed in the spec: `open_groups` "Who may call it" from "anyone" to "the token's owner".

Slice 4a (study sessions and my_upcoming_sessions):
- Passed: AC-8 and AC-23 to AC-28, by automated tests and manual verification using curl, psql, the browser and MCP calls with real tokens. All 86 tests passed, with 100% service coverage.
- The owner can schedule and delete sessions. Non-owners cannot perform these actions. The MCP tool returns only the upcoming sessions of groups the authenticated user belongs to.
- Missed: nothing identified during the final checkpoint within this slice's scope.
- Changed in the spec: nothing. Added Traceability rows for AC-8 and AC-23 to AC-28.

Slice 4b (suggested session plan):
- Passed: AC-5 and AC-29 to AC-33 within the scope of automated tests, code review and manual verification. I checked the no-key fallback in the browser, scheduled a session with an edited plan and verified the saved plan in psql.
- Missed: the model could return five individually valid points that exceeded the 1,000-character scheduling limit after formatting. Fixed by checking the complete formatted plan against the existing limit and returning the fallback when it is exceeded. Three regression tests were added.
- Changed in review: clarified the privacy hint so that it distinguishes the title and notes sent to the model from the information saved when scheduling a session.
- Final results: 119/119 tests passed, with zero failures, cancellations or skips. Service coverage is 100%. Overall coverage is 99.10% lines, 95.54% branches and 96.63% functions. Both coverage gates passed.
- Limitation: Live-provider verification: passed using Gemini 3.5 Flash Lite. The model generated a valid editable plan, and the edited plan was saved successfully and verified in PostgreSQL. Automated tests continue to use fake clients.
- Outstanding: Exercise 3 passes 17/18 checks. AC-6 and AC-7 still require implementation and tests outside this slice.
- Changed in the spec: no acceptance criteria were changed. Traceability rows were added for AC-5 and AC-29 to AC-33.

### Slice 4c — Course search and membership cancellation (AC-1, AC-6, AC-7)

- Students should be able to search for active study groups by course code. Invalid or nonexistent course codes should display an empty list with the message "No study groups found for this course". Cancelling a membership should free a place that another student can immediately claim.
- All three acceptance criteria were implemented. Course search supports case-insensitive matching, surrounding whitespace and full active groups. Membership cancellation is restricted to the authenticated non-owner member of an active group. Joining and leaving use the same database transaction locking mechanism to preserve capacity.
- Added 37 automated tests, bringing the total to 156 passing tests. All 119 previous tests continue to pass. Service coverage is 100% for lines, branches and functions. Overall coverage is 99.38% for lines, 97.03% for branches and 96.97% for functions. Both coverage gates passed. The Exercise 3 checker passed 18/18 checks.
- I tested valid and invalid course searches, empty results and network error recovery in the browser. Using two independent browser sessions, I verified that Carla could not join the full MA102 group, Boris could cancel his membership, and Carla could immediately claim the released place. The free-place count changed from 0 to 1 and back to 0.
- A card may retain an outdated Joined button if the same student cancels their membership in another browser tab. Reloading or submitting a new search resolves the display issue. I accepted this limitation because it does not affect database integrity or the required membership handoff.
- AC-3 was deferred at this stage. Slice 5 Step 5 implements it with standalone AC-3 test titles for both roles. The structural checker alone can match AC-30 by substring.
- Accepted for AC-1, AC-6 and AC-7. The existing architecture, authentication, MCP contracts, membership constraints and coverage thresholds were preserved.
