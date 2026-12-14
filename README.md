# CoLearn

CoLearn helps students find study groups by course code and arrange study sessions. The course project option is **Study groups**. The application uses Node.js 22, Express, PostgreSQL and server-rendered HTML with browser JavaScript.

## Using CoLearn

- Choose **Create account** to register with a password or, when configured, choose **Create account with Google** and confirm your display name. Password registration does not verify email ownership. Use your own address. Google-only accounts require Google for web sign-in.
- Sign in with an existing account. If Google is configured, confirm your CoLearn password when linking your account for the first time. Use **Sign out** in the account header to end the current session.
- Open **Study groups** to browse active groups or search by course code. Full groups remain visible. Join a group with a free place or leave a group you joined. Organizers cannot leave their own groups.
- Choose **+ Create group** to become its organizer and first member. The limit of 1–100 includes the organizer. Organizers can edit their groups without reducing capacity below current membership. Closing a group removes it from active views and retains its records. There is no reopen action.
- Open a group to view upcoming sessions. Only the organizer can see registered members, schedule or delete sessions, or request an editable plan suggestion. **Refresh members** updates the roster. Reload the page to update both the roster and available places.

The optional plan generator sends the title and notes to an external provider. Keep personal information out of those fields. You can write a plan manually if suggestions are unavailable. A suggestion is saved only when you schedule the session.

## Run locally

Use Node.js 22, npm and a local PostgreSQL server. The examples below assume the course Codespace and a running PostgreSQL cluster on port 5432.

1. Run `npm ci` to install the locked dependencies.
2. Start PostgreSQL with `sudo service postgresql start` if needed. Create the local databases once if absent.

   ```sh
   sudo su postgres -c "createdb studygroups"
   sudo su postgres -c "createdb studygroups_test"
   ```

3. Use [.env.example](.env.example) as a reference. Supply a local `DATABASE_URL` for `studygroups` and an independent random `SESSION_SECRET` through the environment or an ignored local `.env`. Keep credentials private. Set `PORT` to override 3000.
4. Confirm the application database is the intended local development database. Run `npm run migrate` to apply outstanding numbered migrations.
5. For a disposable development database only, `npm run seed` creates demo accounts and groups. **This wipes existing data and tokens.** Never seed a shared or production database. Use the local demo accounts described in [AGENTS.md](AGENTS.md) and [scripts/demo-data.js](scripts/demo-data.js).
6. Run `npm start` and visit [the local app](http://localhost:3000). Public `GET /health` returns 200 when PostgreSQL responds and 503 on database failure.

For Google login and registration configure all three `GOOGLE_*` settings together and register the matching callback URI. For plan suggestions configure both `GEMINI_API_KEY` and `MODEL_NAME`. Password login and manual scheduling work without either integration.

## Test safely

**The test suite resets its database.** Follow the [database safety checks](AGENTS.md#tests-and-coverage) first. Verify that local PostgreSQL owns port 5432 and confirm the server identity and distinct database OIDs with read-only checks. Export both local URLs explicitly, using `DATABASE_URL` for `studygroups` and `TEST_DATABASE_URL` for disposable `studygroups_test`. Never use Neon for tests. Run these commands sequentially.

```sh
node checks/ex2.mjs
npm test
npm run coverage
node checks/ex3.mjs
```

Exercise 3 runs the suite again. Automated provider tests use doubles. Coverage requires 100% of service lines, branches and functions and at least 80% of lines across `src`. CI runs test, coverage, Docker build, MCP and specification jobs on pull requests and pushes to main. Exercise 4 contacts the configured live site even without a URL argument. Reserve it for authorized live verification.

## MCP server

Start the separate stdio server with `npm run --silent mcp`. The three CoLearn tools require a database connection and a user-bound `MCP_TOKEN`. For an existing local account, `npm run token -- <email>` prints the token once. Keep it private. Only its hash is stored.

| Tool | Result |
| --- | --- |
| `open_groups` | Active groups for a course, including full groups |
| `join_group` | Registers the token owner under the same rules as the web app |
| `my_upcoming_sessions` | Upcoming sessions across the token owner's active groups |

Run the protocol check with `node mcp-server/check.mjs -- node mcp-server/server.js` in an isolated local environment. The Docker image runs the HTTP app only.

## Deployment and evidence

For migration 006, stop the old app, migrate through 006 and start the null-safe version. Resolve incompatible credentials privately without rewriting accounts. Once Google-only users exist, retain null-aware readers and working Google login on rollback. Never backfill fake passwords. Before deployment verify that exactly one trusted proxy replaces forwarding headers and that direct origin access is restricted. Shared networks share registration quotas and restarts clear counters.

Build with `docker build -t studygroups:$(git rev-parse --short HEAD) .`. The image expects runtime configuration and an already migrated database. It performs no migrations or seeding. Use a single application process for this coursework deployment. Restarts clear sessions and pending Google proofs.

[Specification and acceptance criteria](SPEC.md) · [UI checklist and screenshots](docs/UI.md) · [Readiness and deployment history](READINESS.md) · [Course configuration](course.json) · [Agent log](AGENT_LOG.md) · [Defence notes](DEFENSE.md)
