# Alimenta Campus Vercel and Supabase Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy the Alimenta Campus SPA and Express API on Vercel with Supabase PostgreSQL, preserving the existing authentication, orders, menus, and admin behavior.

**Architecture:** Keep one Vercel project at the repository root: Vite builds to frontend/dist, while method-aware Vercel routes forward API requests to a Node function that exports the Express app. Replace the synchronous SQLite layer with asynchronous pg queries and versioned SQL migrations; use Supabase's transaction pooler for the function and Docker Compose PostgreSQL for local development and isolated tests.

**Tech Stack:** Node.js >=22.12, npm workspaces, React 19, Vite 8, Express 5, PostgreSQL 17, pg, bcrypt 6, jsonwebtoken 9, Vitest 4, React Testing Library, Docker Compose, Vercel Functions, Supabase PostgreSQL.

**Spec:** docs/superpowers/specs/2026-11-30-deploy-alimenta-campus-design.md (update its repository references to SamuelGislon/alimenta-campus before execution; this is the current origin).

## Global Constraints

- Production uses Supabase PostgreSQL; local development and tests use PostgreSQL from Docker Compose.
- The production database starts empty. Do not import data from the ignored SQLite file.
- The Vercel runtime uses Supabase's transaction pooler; database migrations use a separate direct or session-mode connection and run explicitly, never during function startup.
- Vercel Preview must never use the production database. Enable Preview API/database operations only after an isolated Supabase test database exists; otherwise return a safe unavailable response for API requests and keep the static preview usable.
- Keep API paths and response contracts, including POST /usuarios, POST /login, /auth/*, /pedidos, /cardapios, and /admin/*.
- Move the visual orders page from /pedidos to /meus-pedidos; GET /pedidos remains the protected API route.
- Keep bcrypt cost 12, HS256 access JWT expiration 15 minutes, refresh token validity 14 days, SHA-256 refresh-token hashes, and HttpOnly; Secure; SameSite=Strict; Path=/auth cookies.
- Login is limited to five failures per normalized account or client IP per 15 minutes. Persist limiter state in PostgreSQL and do not store raw account/IP keys.
- Admin creation is an explicit seed command, not a Vercel function startup action.
- Keep JWT_SECRET, DATABASE_URL, migration credentials, and seed credentials out of Git, browser bundles, Postman exports, and logs.
- The API will connect directly to PostgreSQL using a dedicated runtime role with only SELECT/INSERT/UPDATE/DELETE on application tables and no DDL or access to migration history. Keep Supabase PostgREST disabled/unexposed unless a separate review adds safe table policies; investigate the observed 3F000 error before public production traffic.
- The only Vercel source repository is SamuelGislon/alimenta-campus; Docker is local-only and is not part of the production deployment.

## Review Focus

- Two requests rotate the same refresh token concurrently: at most one rotation succeeds, replay revokes the family, and no refresh token from that family remains usable. Pin this in backend/tests/session.test.js.
- Concurrent login failures from separate API instances share the same account/IP threshold without deadlock or a sixth accepted attempt. Pin this in backend/tests/login-limiter.test.js.
- Spoofed X-Forwarded-For values cannot select an arbitrary rate-limit identity; only the configured trusted Vercel proxy hop determines the client IP. Pin this in backend/tests/login-limiter.test.js and verify deployed request behavior in the Vercel smoke test.
- Vercel method routing distinguishes GET /login (SPA) from POST /login (API), and GET /pedidos (protected API) from GET /meus-pedidos (SPA). Pin this in backend/tests/vercel-handler.test.js and scripts/vercel-routing.test.mjs.
- Missing production DB configuration or a pooler connection failure returns a generic 503 without exposing a connection URL, password, cookie, or token in the response or logs. Pin this in backend/tests/vercel-handler.test.js.

---

## File Map

- compose.yaml and scripts/docker-init-test-db.sql: local PostgreSQL 17 service, health check, persistent development database, and separate alimenta_campus_test database.
- backend/db/migrations/*.sql: ordered schema changes for users, refresh sessions, orders, menus, login-attempt buckets, indexes, constraints, and restricted runtime-role grants where supported.
- backend/src/database.js: pg.Pool factory, safe production TLS/pool settings, and withTransaction(pool, callback).
- backend/src/migrate.js: checksummed migration runner using a history table and advisory lock; exposes runMigrations(pool, migrationsDir) and an explicit CLI.
- backend/src/seed-admin.js and backend/src/seed-demo.js: explicit idempotent administrator seed plus fictional demonstration accounts, menus, and orders using environment-provided passwords.
- backend/src/app.js: Express factory and all existing API handlers converted to asynchronous PostgreSQL operations; no listening socket or implicit migration.
- backend/src/login-limiter.js: asynchronous PostgreSQL limiter using HMAC-hashed account/IP bucket identifiers.
- backend/src/server.js: local HTTP startup, pool initialization, configured proxy trust, and graceful pool shutdown.
- backend/tests/helpers.js: asynchronous HTTP test context using a unique schema in the test database; drops the schema and closes pools on cleanup.
- backend/tests/migrations.test.js, backend/tests/users.test.js, backend/tests/session.test.js, backend/tests/orders.test.js, backend/tests/login-limiter.test.js, backend/tests/catalogs.test.js, backend/tests/seed-admin.test.js, backend/tests/seed-demo.test.js, backend/tests/vercel-handler.test.js: PostgreSQL integration and serverless-adapter tests.
- backend/package.json, package-lock.json, package.json: replace SQLite dependency with pg; add migration/seed commands and root scripts.
- api/express.js: Vercel Node function adapter; creates/reuses the pool at module scope and exports the Express handler without calling listen().
- vercel.json: root build/output configuration, method-aware API routing before the SPA fallback, and function inclusion configuration.
- frontend/src/api.js: use local API origin during development and same-origin relative requests in Vercel production; preserve in-memory access token and one-time refresh retry.
- frontend/src/App.jsx, frontend/tests/app.test.jsx, frontend/tests/api.test.js: move the visual orders page and all navigation/return links to /meus-pedidos; pin production same-origin behavior and refresh flow.
- scripts/vercel-routing.test.mjs: assert the route table includes every API method/path and has no collision with SPA routes.
- scripts/deployment-config.test.mjs: check environment examples, ignored local secrets/databases, production build leakage, and Preview/production DB separation.
- .gitignore, backend/.env.example, frontend/.env.example, README.md, AGENTS.md, and postman/: document/configure local PostgreSQL, migration and seed commands, API base URL, Vercel/Supabase deployment, and safe Postman environments.

## Task 1: PostgreSQL local/test foundation and migrations

**Files:**
- Create: compose.yaml
- Create: scripts/docker-init-test-db.sql
- Create: backend/db/migrations/001_initial_schema.sql
- Create: backend/db/migrations/002_login_attempts.sql
- Create: backend/tests/migrations.test.js
- Create: backend/src/migrate.js
- Modify: backend/src/database.js
- Modify: backend/package.json
- Modify: package.json
- Modify: backend/tests/helpers.js

**Interfaces:**
- Produces createDatabase(connectionString, options = {}) -> pg.Pool and withTransaction(pool, callback) -> Promise<callbackResult>.
- Produces runMigrations(pool, migrationsDir) -> Promise<string[]>, returning versions applied by this invocation; checksum mismatch or migration failure rejects and rolls back the current migration.
- Test helper produces await createTestContext() -> { app, baseUrl, pool, close() }; it uses only DATABASE_URL_TEST, creates a randomly named schema per context, applies migrations there, and drops it on close().
- DATABASE_URL_TEST must parse to the database name alimenta_campus_test; test setup refuses any other database name.

- [ ] Step 1: Write failing migration tests for a clean schema, applying twice, e-mail uniqueness, order-to-user foreign key, cascade behavior, checksum mismatch, and rollback after a migration creates a table then fails.
- [ ] Step 2: Run the new migration tests and verify they fail because the PostgreSQL pool, migration runner, and schema files do not exist.
- [ ] Step 3: Add the Docker test database and PostgreSQL migration foundation. Define PostgreSQL 17, volume, health check, and test DB initialization. Add schema_migrations(version, checksum, applied_at), advisory locking, and one transaction per migration. Create integer identity IDs for users, refresh tokens, and menus; text IDs for orders; timestamptz timestamps; unique normalized e-mail; role/status checks; foreign keys with the current cascade behavior; and indexes for refresh family and user orders.
- [ ] Step 4: Run migration tests and verify they pass against the Docker test database; assert the database guard rejects a URL naming the local or production database.
- [ ] Step 5: Commit as feat: adiciona base PostgreSQL e migrations.

## Task 2: Move the API and existing behavior from SQLite to PostgreSQL

**Files:**
- Modify: backend/src/app.js
- Modify: backend/src/database.js
- Modify: backend/src/server.js
- Modify: backend/tests/helpers.js
- Modify: backend/tests/users.test.js
- Modify: backend/tests/session.test.js
- Modify: backend/tests/orders.test.js
- Create: backend/tests/catalogs.test.js
- Create: backend/tests/server-startup.test.js
- Modify: backend/package.json

**Interfaces:**
- createApp({ pool, jwtSecret, frontendOrigin, now, bcryptRounds, loginMaxFailures, loginWindowMs, logger }) -> Express.Application; all database handlers and authentication lookups are asynchronous.
- createDatabase() returns a pool configured from DATABASE_URL, with a small serverless limit (initially max: 1) and TLS certificate verification in production.
- withTransaction(pool, callback) checks out one client and always commits or rolls back and releases it.
- Existing HTTP paths, JSON fields, status codes, and Portuguese generic errors remain as documented in AGENTS.md and the existing Postman collection.

- [ ] Step 1: Adapt/write failing PostgreSQL integration assertions for normalized registration and duplicate 400, bcrypt hash and no hash leakage, generic invalid login 401, JWT expiration, cookie attributes, unauthorized order requests, own-order filtering, order ownership 403/404, admin role checks, menu listing/creation, and order status updates.
- [ ] Step 2: Run the API tests and verify they fail against the PostgreSQL implementation contract while the current app still requires SQLite.
- [ ] Step 3: Convert all SQL in app.js to parameterized PostgreSQL queries. Use $1 parameters, RETURNING id, async handlers, short refresh-token transactions with SELECT ... FOR UPDATE, family revocation on replay, and UTC ISO strings for public criado_em fields. Preserve user ID derivation from the verified JWT and all current validation rules.
- [ ] Step 4: Update the local server to require an already migrated database, fail closed with generic errors, and close the pool on shutdown. Remove better-sqlite3; do not execute migrations from server.js.
- [ ] Step 5: Run the complete backend suite against PostgreSQL and verify it passes. Include a test proving that starting the server does not add a migration-history entry.
- [ ] Step 6: Commit as refactor: migra API para PostgreSQL.

## Task 3: Persist login limiting and make refresh/login concurrency safe

**Files:**
- Modify: backend/src/login-limiter.js
- Modify: backend/src/app.js
- Modify: backend/src/server.js
- Modify: backend/db/migrations/002_login_attempts.sql
- Create: backend/tests/login-limiter.test.js
- Modify: backend/tests/session.test.js
- Modify: backend/tests/helpers.js

**Interfaces:**
- createLoginAttemptLimiter({ pool, hmacSecret, maxFailures = 5, windowMs = 900000, now = Date.now }) -> { isBlocked(keys), recordFailure(keys), clear(keys) }; all methods return promises.
- Keys supplied by app.js are account:<normalized-email> and ip:<req.ip>; the limiter persists only an HMAC-SHA-256 digest, bucket kind, count, and expiry.
- Extend createApp with rateLimitSecret and trustProxyHops. It instantiates this limiter and sets Express proxy trust only to the configured integer hop count; local default is zero.
- TRUST_PROXY_HOPS defaults to 0; Vercel production config trusts only the documented platform proxy hop, never Express trust proxy: true.

- [ ] Step 1: Write failing tests for five failed responses followed by 429, release after 15 minutes using the injected clock, account and IP buckets shared between two app instances, sorted concurrent bucket updates without deadlock, raw keys absent from database rows, successful login clearing both buckets, and spoofed forwarded headers under the configured trust policy.
- [ ] Step 2: Run the limiter tests and verify they fail because the current limiter is in-memory and synchronous.
- [ ] Step 3: Implement the async PostgreSQL limiter. Hash bucket identifiers with a dedicated RATE_LIMIT_SECRET; atomically upsert counts, expire/reset windows, and clear both keys after successful authentication. Keep the established contract: the first five incorrect attempts return generic 401; subsequent attempts during the window return 429.
- [ ] Step 4: Add the refresh replay concurrency test. Send two refresh requests concurrently with the same cookie; assert no more than one returns 200, the replay revokes the entire family, and any refresh token issued by the winning response is unusable afterward.
- [ ] Step 5: Run limiter and session tests and verify they pass across separate app/pool instances sharing the same test schema.
- [ ] Step 6: Commit as feat: persiste limite de login e protege rotacao.

## Task 4: Add explicit administrator and fictional demo seeding

**Files:**
- Create: backend/src/seed-admin.js
- Create: backend/src/seed-demo.js
- Modify: backend/src/server.js
- Modify: backend/package.json
- Create: backend/tests/seed-admin.test.js
- Create: backend/tests/seed-demo.test.js

**Interfaces:**
- seedAdmin(pool, { email, password, bcryptRounds = 12 }) -> Promise<{ id, email, papel }> validates the same e-mail/password rules and idempotently creates or updates the configured admin.
- seedDemoData(pool, { studentId, baseDate }) -> Promise<void> idempotently creates clearly labeled demo menus and deterministic demo orders for the fictitious student.
- Command: npm run seed:admin --workspace @alimenta-campus/backend; it reads MIGRATION_DATABASE_URL, ADMIN_EMAIL, and ADMIN_PASSWORD and prints only a non-sensitive success message.
- Command: npm run seed:demo --workspace @alimenta-campus/backend; it reads MIGRATION_DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_STUDENT_EMAIL, and DEMO_STUDENT_PASSWORD, with no credential values committed or printed.

- [ ] Step 1: Write failing seed tests for admin/student creation, normalized e-mail, bcrypt cost 12, repeat execution without duplicate users/menus/orders, invalid/missing credentials, clearly labeled fictional content, and no password/hash output.
- [ ] Step 2: Run the seed tests and verify they fail because boot seeding is still embedded in the server entry point.
- [ ] Step 3: Implement the explicit admin and demo seed commands using the migration/owner connection; use .invalid demo e-mail addresses, visibly label demo menus/orders, and remove ADMIN_* processing from server.js.
- [ ] Step 4: Run seed tests and verify they pass; test API startup creates no administrator when ADMIN_* values are present and demo seeding creates no duplicates.
- [ ] Step 5: Commit as feat: adiciona seed administrativo explicito.

## Task 5: Add the Vercel Express function and preserve method-specific routes

**Files:**
- Create: api/express.js
- Create: vercel.json
- Create: backend/tests/vercel-handler.test.js
- Create: scripts/vercel-routing.test.mjs
- Modify: package.json

**Interfaces:**
- api/express.js exports the Express handler and reuses one pg.Pool created lazily at module scope; it never calls listen() or migrates the database. Missing DATABASE_URL must be detected inside the handler and return generic 503 rather than throwing during module import.
- The function accepts the original HTTP method, path, query, headers, body, and cookies, and sends the request through the same createApp() factory as local development.
- vercel.json builds from the repository root with npm run build, publishes frontend/dist, routes API method/path pairs to the function before static fallback, and keeps ordinary SPA deep links on index.html.
- A missing DATABASE_URL or failed connection returns generic 503 {"erro":"serviço temporariamente indisponível"}. Internal logging must not include environment values, request bodies, authorization headers, or cookies.

 - [ ] Step 1: Write failing routing/handler tests for POST /usuarios, POST /login, POST /auth/refresh, POST /auth/logout, GET/POST /pedidos, GET /pedidos/:id, GET /cardapios, POST /admin/cardapios, GET /admin/pedidos, and POST /admin/pedidos/:id/status. Also test GET /login -> SPA, POST /login -> API, GET /pedidos -> protected API (401 without token), and GET /meus-pedidos -> SPA. Add missing-DB and pool-failure tests asserting generic 503 and redacted logs.
- [ ] Step 2: Run these tests and verify they fail because no Vercel handler or method-aware configuration exists.
- [ ] Step 3: Implement the handler adapter and route table. Use method-aware Vercel route entries for all existing endpoints, preserve path parameters and query strings when forwarding to Express, and put the SPA fallback last. Do not depend on Vercel Services/private-beta routing.
- [ ] Step 4: Run route-config and handler tests and verify they pass. Run npx vercel dev locally against the test database and repeat the method/path matrix through the local Vercel runtime.
- [ ] Step 5: Commit as feat: prepara API para Vercel Functions.

## Task 6: Make the existing SPA same-origin and separate the orders page path

**Files:**
- Modify: frontend/src/api.js
- Modify: frontend/src/App.jsx
- Modify: frontend/tests/api.test.js
- Modify: frontend/tests/app.test.jsx
- Modify: frontend/.env.example

**Interfaces:**
- Local development continues to use VITE_API_URL=http://localhost:3000.
- When VITE_API_URL is unset in a production build, API calls use relative same-origin paths; production does not require a VITE_* secret or a separately exposed API hostname.
- The visual orders page is /meus-pedidos; internal sidebar, empty-state, create-order, and post-order confirmation links use that route. API calls continue to use /pedidos.
- Access tokens remain in module memory only; refresh cookie is included on login, refresh, logout, and protected requests; one failed refresh does not trigger an unbounded retry.

- [ ] Step 1: Write failing frontend tests for same-origin production requests, local API URL, successful login submission, generic login error, startup session restoration, Authorization: Bearer, one retry after refresh, redirect to login when refresh fails, and /meus-pedidos route/navigation without touching local/session storage.
- [ ] Step 2: Run frontend tests and verify they fail for same-origin API defaults and /meus-pedidos routing.
- [ ] Step 3: Update the API base URL and SPA route/navigation. Keep all visual behavior and existing screen content, changing only URLs needed to eliminate the /pedidos collision.
- [ ] Step 4: Run frontend tests and build; verify they pass and dist contains the SPA fallback assets.
- [ ] Step 5: Commit as feat: prepara SPA para deploy same-origin.

## Task 7: Configure environment, Postman, and project documentation

**Files:**
- Modify: .gitignore
- Modify: backend/.env.example
- Modify: frontend/.env.example
- Modify: README.md
- Modify: AGENTS.md
- Modify: postman/Alimenta Campus - Local.postman_collection.json
- Modify: postman/README.md
- Create or modify: postman/Alimenta Campus - Production.postman_environment.json (variable values remain placeholders)
- Create: scripts/deployment-config.test.mjs

**Interfaces:**
- Backend env documents DATABASE_URL, local-only DATABASE_URL_TEST, local/one-off MIGRATION_DATABASE_URL, JWT_SECRET, RATE_LIMIT_SECRET, FRONTEND_ORIGIN, PORT, TRUST_PROXY_HOPS, ADMIN_EMAIL/ADMIN_PASSWORD, and DEMO_STUDENT_EMAIL/DEMO_STUDENT_PASSWORD.
- Frontend env documents only local VITE_API_URL; no production database, JWT, password, or token variable is exposed to Vite.
- Root scripts provide npm run db:up, npm run db:down, and npm run migrate --workspace @alimenta-campus/backend; API startup never applies migrations.
- Postman exports contain no real secrets or response tokens; the guide defines local/production base URL setup and manual test order.
- AGENTS.md and README state PostgreSQL 17, current routes, test database safety, explicit migration/seed commands, Preview isolation, and removal of SQLite from active development.

- [ ] Step 1: Add documentation/config contract tests asserting .env.example includes required variable names, .gitignore covers local env/database/coverage files, Postman exports contain no credential/token literals, and route docs reflect /meus-pedidos.
- [ ] Step 2: Run the new contract tests and verify they fail against current SQLite-based docs and environment examples.
- [ ] Step 3: Update env examples, ignore rules, README, AGENTS, and Postman docs/collection. Replace stale SQLite setup and Cristian repository references with the actual Samuel repository and PostgreSQL workflow. Explain the observed Supabase 3F000/PostgREST status as a preflight item, without presenting an unverified root cause.
- [ ] Step 4: Run documentation/config contract tests and verify they pass; inspect exported Postman files to confirm they contain only placeholders.
- [ ] Step 5: Commit as docs: documenta deploy Vercel e Supabase.

## Task 8: Verify Supabase and configure production safely

**Files:**
- Modify if needed: docs/superpowers/specs/2026-11-30-deploy-alimenta-campus-design.md
- Modify only if runtime findings require it: vercel.json, .env.example, README.md
- Cloud configuration: Supabase project iuipcklbotmpueskbrou; Vercel project imported from SamuelGislon/alimenta-campus.

**Interfaces:**
- Production Vercel environment contains only runtime values: transaction-pooler DATABASE_URL for a dedicated alimenta_api role, JWT_SECRET, RATE_LIMIT_SECRET, NODE_ENV=production, and exact production origin/proxy settings if required. The role has DML privileges only on application tables and no DDL privileges. Vercel does not contain migration or admin seed credentials.
- Production migration and demo seeding use a short-lived trusted command with MIGRATION_DATABASE_URL against Supabase's direct/session connection; the function uses a restricted runtime database role through the transaction pooler. DEMO_STUDENT_EMAIL/PASSWORD and ADMIN_EMAIL/PASSWORD exist only in a local ignored env file or temporary migration shell, never Vercel runtime variables.
- Preview has no production database URL. API Preview is enabled only when a separate Supabase test project/database is configured.

- [ ] Step 1: Perform read-only Supabase preflight. Confirm PostgreSQL version, application-table state, enabled schemas/API exposure, connection mode, and the source/context of the logged 3F000 error. Do not enable PostgREST or expose tables as part of this step.
- [ ] Step 2: Add a deployment-check test that rejects a Preview environment containing the production database host and rejects any secret or VITE_* database variable in the frontend build manifest.
- [ ] Step 3: Configure Vercel to import SamuelGislon/alimenta-campus at repository root with the recorded build/output settings. Add production-only runtime variables; leave Preview without database credentials until isolated test storage exists.
- [ ] Step 4: Run production migrations and explicit demo seed using a trusted connection not stored in Vercel runtime variables. Verify two fictitious users, labeled menus, demo orders, and migration history without printing credentials.
- [ ] Step 5: Deploy and run the production smoke sequence using the fictitious accounts: static landing/login pages; student login; refresh after page reload; demo menus/orders; 401 without access token; 403 for another user's order; admin menu/order routes; logout; and confirm the refresh cookie clears. Keep demo credentials out of source, Postman export, and logs.
- [ ] Step 6: Commit any deployment-only corrections as fix: ajusta configuracao do deploy and push the verified branch to origin only after the smoke sequence succeeds.

## Task 9: Full acceptance and handoff

**Files:**
- Modify only for defects found: source/tests/docs listed above.

- [ ] Step 1: Start local PostgreSQL and apply migrations with docker compose up -d postgres and npm run migrate --workspace @alimenta-campus/backend.
- [ ] Step 2: Run all checks with npm test and npm run build; expected: backend PostgreSQL integration tests, frontend tests, prototype-link checks, and Vite production build all pass.
- [ ] Step 3: Run local end-to-end flow through Vercel dev against the isolated test DB; assert method routing, auth refresh, ownership, admin role, and logout.
- [ ] Step 4: Verify security boundaries: no .env/database files staged; no secret in frontend/dist; no raw limiter identifiers or refresh tokens in database; no secrets in logs; Preview has no production DB URL.
- [ ] Step 5: Report deployed URLs, Supabase/Vercel configuration, smoke results, any remaining limitation, and commit/push identifiers.

## References

- [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json)
- [Vercel Node.js Functions](https://vercel.com/docs/functions/runtimes/node-js)
- [Supabase PostgreSQL connection methods and pooler](https://supabase.com/docs/guides/database/connecting-to-postgres)

## Execution Notes

- At the start of implementation, update the design document's repository value from CristianStedile/alimenta-campus to SamuelGislon/alimenta-campus and mark it approved only if the user approves this plan.
- The SQLite file is ignored local data. Leave it untouched; do not add migration/import code for it.
- If Supabase's existing 3F000 error cannot be explained, continue local implementation, but do not enable PostgREST or declare production ready until direct PostgreSQL connectivity and the exposed-schema state are verified.
- Use the Supabase transaction pooler for function runtime and a direct/session connection for migrations. Never run schema DDL through the transaction-mode runtime pool unless the driver and operation are explicitly verified to support it.
- The current plan does not add a public signup screen, forgot-password flow, Supabase Auth, credits, or new product behavior.
