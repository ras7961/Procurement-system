# Stage 26: Deployment and Production Readiness

Branch `stage-26-deployment-readiness`, started from the accepted Stage 25 commit `cf9e60a`. Nothing here was pushed or merged.

**How to read the labels.** Every claim is marked **Verified** (run in this stage, result recorded), **Partially verified** (run in a narrower form, scope stated), **Not verified** (written down, not run), or **Not applicable**. A local production-mode run is not an external deployment. A passing security test is not a security certification. A backup that was restored once on a scratch database proves that one restore, not a recovery plan. The AI was a stand-in model, not a real language model.

---

## 1. Objective

Make the application something another person can deploy, configure, start, monitor, back up, restore and roll back from this document alone, and prove as much of that as can honestly be proven on one machine. The work was: fail-fast production configuration, a security review of the production path, MongoDB production notes, a production build and start, local-AI readiness, logging and health, backup and recovery, and a regression run.

Out of scope and not done: deployment to any external host or cloud, TLS certificate issuance, third-party monitoring, high availability, disaster recovery drills across machines, a real GGUF model validation.

## 2. Deployment architecture

```
 Browser ──https──► Reverse proxy (TLS, rate limits) ──http──► Next.js server (node, `next start`, one process)
                                                                   │  ├─ route handlers → controllers → use cases → repositories
                                                                   │  ├─ in-process jobs (close tenders at deadline, deliver notifications)
                                                                   │  └─ local document folder (DOCUMENT_STORAGE_DIR)
                                                                   ├──► MongoDB (own host or managed; credentials in MONGODB_URI)
                                                                   └──► llama-server (optional, loopback only, local model file)
```

- One Node.js process serves pages and API. There is no separate API server, queue, cache or worker that must be started (an optional separate notification worker and award-reconciliation worker exist, both off by default).
- The reverse proxy terminates TLS. The application does **not** read `X-Forwarded-*` headers: it trusts only `APP_ORIGIN` (see section 8).
- The AI server is local and optional. Without it the rest of the system works.
- Status: this layout was run locally as: `next start` on port 3200 over plain http on loopback, MongoDB 8 standalone on another port, llama-server stand-in on loopback. The reverse proxy was **not** run (Not verified).

## 3. System requirements

| Item | Requirement | Status |
|---|---|---|
| Node.js | 22 LTS (verified on 22.23). No `engines` field is declared in `package.json` | Verified on 22 only |
| OS | Linux x64 (verified). The argon2 password hashing uses a native addon: it must install on the target OS/arch | Verified on Linux only |
| MongoDB | Verified on 8.x only (other versions not tested). A replica set is optional: multi-document transactions are used when available, with a documented fallback on a standalone server | Standalone Verified; replica set Partially verified (section 5) |
| RAM / CPU | Not measured. The Next.js process with the pool of 10 MongoDB connections ran comfortably on a small container; no load or capacity test was done | Not verified |
| Disk | Application + `node_modules` + `.next` (build output); MongoDB data; the document folder; backups (the scratch database of ~1,200 documents backed up to 608 KB) | Partially verified |
| AI (optional) | `llama-server` from llama.cpp plus a GGUF model; RAM depends on the model (a 7B-class quantised model needs several GB) | Not verified (no real model) |
| Network | App → MongoDB, app → llama-server (loopback), users → proxy → app. The code has no other outbound dependency (no cloud AI, no telemetry service of ours; Next.js's own anonymous telemetry was not inspected) | Partially verified (the production run worked with only those connections configured) |

## 4. Environment configuration

`.env.example` (new in this stage) lists every variable with a description and **no values**. `.env`, `.env.local` and `.env.*.local` are git-ignored; a scan of the tracked files for credentials, keys and connection strings with passwords found none (section 14).

**Required in production** (the server refuses to start without them):

| Variable | Rule |
|---|---|
| `NODE_ENV` | `production` (set explicitly in the service definition) |
| `MONGODB_URI` | `mongodb://` or `mongodb+srv://`; holds credentials in production |
| `MONGODB_DB_NAME` | dedicated name; never `procurement_demo*` for real data |
| `JWT_SECRET` | at least 32 characters, not a placeholder, at least 10 distinct characters. Generate with `openssl rand -base64 48`. Changing it signs every user out |
| `APP_ORIGIN` | the exact public origin, `https://host[:port]`, no path, no trailing slash (loopback `http://localhost:port` is allowed only for a local production run) |

**Optional, safe defaults:** `PORT` (3000), `LOG_LEVEL` (info), `MONGODB_SERVER_SELECTION_TIMEOUT_MS` (5000), `JWT_ACCESS_TOKEN_TTL_SECONDS` (3600, idle timeout), `JWT_SESSION_MAX_LIFETIME_SECONDS` (28800), `DOCUMENT_STORAGE_DIR` (`<app>/storage/documents`), `DOCUMENT_MAX_FILE_BYTES` (10 MiB), `IN_PROCESS_JOBS` (on), `IN_PROCESS_JOBS_INTERVAL_SECONDS` (60), and the AI variables in section 7.

**Optional but warned at start-up:** `AWARD_AUTHORITY_ADMIN_USER_IDS` (unset means nobody can assign award approval authority: the system fails closed), `LLAMA_SERVER_URL` (unset means the AI reports "not configured").

**Dev-only behaviour that must not apply in production** (and what stops it):

| Development behaviour | Production protection | Status |
|---|---|---|
| A temporary signing secret is generated when `JWT_SECRET` is unset | `JWT_SECRET` is required, weak values rejected | Verified (start refused, exit 1) |
| `APP_ORIGIN` defaults to `http://localhost:3000` | `APP_ORIGIN` required, https enforced | Verified |
| Session cookie without `Secure` | `Secure` is on when `NODE_ENV=production` | Verified (Set-Cookie inspected) |
| Demo banner / demo database | `PROCUREMENT_DEMO_MODE` set in production stops the start | Verified (unit test) |
| `unsafe-eval` and websockets in the CSP, no HSTS | production CSP has neither; HSTS sent | Verified (response headers) |

**Start-up check (new).** `src/infrastructure/startup/StartupCheck.ts` is called from `src/instrumentation.ts` when the server starts. In production a problem is logged (setting **names** only, never values) and the process exits with code 1. Outside production problems are only logged. Verified by: 8 unit tests, and two real start attempts (missing database name / secret / origin; placeholder secret with an http origin), both refused with exit 1 and with no connection-string password in the output.

Limits: the check validates presence and shape, not reachability (a wrong MongoDB host starts fine and `/api/health` reports `unhealthy`), and the build itself needs no environment variables (verified: `npm run build` succeeded with none set).

## 5. MongoDB setup

**Create the database and a dedicated user (documented, not executed in this stage; Not verified).** On the MongoDB host, with authentication enabled:

```js
use admin
db.createUser({ user: "procurement_app", pwd: passwordPrompt(),
  roles: [{ role: "readWrite", db: "procurement_prod" }] })   // no admin or cluster roles
```

`MONGODB_URI=mongodb://procurement_app:<password>@<host>:27017/?authSource=admin&tls=true` (add `replicaSet=` for a replica set). Use TLS between the app and a remote MongoDB. Bind MongoDB to a private interface only. The collections are created by the application on first use; do not create them by hand.

**Connection behaviour (Verified).** One shared client per process, pool of 10, server-selection timeout 5 s (`MONGODB_SERVER_SELECTION_TIMEOUT_MS`). Outage test with the real server: with MongoDB stopped, `/api/health` answered 503 `unhealthy` after the 5 s timeout, every API call answered **503 `SERVICE_UNAVAILABLE`** with a safe message (no host, driver or stack text), static pages still loaded; after MongoDB was restarted, the same running server recovered by itself (health 200, API 200) with no restart. This test found a defect: a database outage on an already-open connection was answered with 500 `INTERNAL_ERROR`. It is fixed in `src/controllers/apiResponse.ts` (connectivity errors map to 503) and covered by `tests/unit/database-outage-response.test.ts`.

**Indexes (Verified on a used database; creation strategy Partially verified).** Indexes are created automatically, idempotently, the first time each repository is used, and the repository awaits index creation **before** its first operation, so a unique index always exists before the first write to that collection. There is no separate init command. After a first run through the system the following existed (all verified by listing the scratch database after the full lifecycle run). `[U]` = unique, `[TTL]` = expires automatically.

| Collection | Indexes |
|---|---|
| users | `email_unique_ci` [U] (case-insensitive) |
| roles | `roleName_unique` [U] |
| suppliers | `registrationNumberKey_unique` [U], `userId_unique` [U], `verificationStatus_registrationDate` |
| supplierAffiliations | `supplierId_userId_unique` [U], `userId_recordedAt` |
| tenders | `status_submissionDeadline`, `brokerId_createdAt` |
| bids | `tenderId_supplierId_unique` [U] (one bid per supplier per tender), `tenderId_status_submissionDate`, `supplierId_submissionDate` |
| committeeAssignments | `tenderId_evaluatorId_unique` [U] |
| evaluations | `bidId_evaluatorId_round_unique` [U], plus three read indexes |
| evaluationReports | `tenderId_version_unique` [U], `supersedesReportId_unique` [U] |
| awards | `tenderId_pending_unique` [U], `evaluationReportId_unique` [U], two read indexes |
| awardDecisions | `awardId_unique` [U], `tenderId_decidedAt` |
| awardApprovalAuthorities | `activeKey_unique` [U], two read indexes |
| reevaluations | `awardId_unique` [U], `tenderId_round_unique` [U], `tenderId_open_unique` [U] |
| contracts | `tenderId_unique` [U], `awardId_unique` [U], `contractReference_unique` [U], two read indexes |
| contractAmendments | `contractId_sequence_unique` [U] |
| contractMilestones, supplierPerformance | read indexes |
| documents | `seriesId_version_unique` [U], `storageKey_unique` [U], `entityType_entityId_uploadedAt` |
| notifications | `eventId_recipientUserId_unique` [U], two read indexes |
| workflow_events | `eventKey_unique` [U], `status_nextAttemptAt`, `status_lockedUntil` |
| audit_events | four indexes on `occurredAt` combined with actor/action/entity |
| login_attempts | `expireAt_ttl` [TTL] (sign-in throttle state expires by itself) |
| revoked_tokens | `expiresAt_ttl` [TTL] (revoked sessions are forgotten once they would have expired) |
| aiAnalyses, procurementRequests | read indexes |

The Stage 25 lifecycle run (296 checks) exercised the uniqueness rules through the API (duplicate bid, duplicate registration number, duplicate award, and so on) against these indexes.

**Transactions.** Multi-document transactions are used only when the server is a replica set or sharded cluster, detected at run time (`supportsTransactions()`); on a standalone server the same operations run with conditional updates and the unique indexes above as the guard. Everything in this stage ran on a **standalone** server. The replica-set path is covered by the repository's own integration tests that take a replica-set URI (`MONGODB_TEST_REPLICA_URI`); see section 14 for whether they ran. For production, a replica set is recommended (it is also the precondition for MongoDB's own online backups and failover), but a standalone server is supported.

**Health.** `GET /api/health` runs a `ping` and reports latency; 200 `healthy` or 503 `unhealthy` (Verified, including the outage above).

**Shutdown.** The process registers a SIGTERM/SIGINT handler that stops the job timer and closes the MongoDB client. See section 6 for what was observed.

**Safety rules followed.** All MongoDB work in this stage used a scratch server and scratch databases (`procurement_demo_s26`, `procurement_s26_restore_check`) holding synthetic data. No existing or production database was touched or dropped.

## 6. Build and startup

```bash
npm ci                    # exact versions from package-lock.json
npm run build             # next build; needs no environment variables; sets NODE_ENV=production for the bundle
# environment variables set in the service definition (section 4), then:
npm start -- -p 3000      # next start
```

- `next start` serves the `.next` build output and `public/`. Static assets are fingerprinted and cached by the browser; HTML and API responses are dynamic (the build lists every route as dynamic, `ƒ`).
- Security headers (`next.config.ts`) are written into the build, so **build with NODE_ENV=production** (`next build` does this itself). HSTS and the production CSP were present in the verified run.
- Bind address and port: `-p`/`PORT`, and `-H`/`HOSTNAME` (default all interfaces). Behind a proxy, bind to loopback (`-H 127.0.0.1`) so only the proxy can reach it.
- Upload storage: `DOCUMENT_STORAGE_DIR` must be writable by the service user, outside `public`, `src` and `.next` (the start-up check rejects those and relative paths). If the folder is missing or unwritable, document operations fail with a safe 503 `DOCUMENT_STORAGE_UNAVAILABLE`; the rest works. Include the folder in every backup.
- Example systemd unit (**Not verified**; written, not run):

```ini
[Service]
User=procurement
WorkingDirectory=/opt/procurement
EnvironmentFile=/etc/procurement/env        # mode 600, owner root; holds the section 4 variables
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1
Restart=on-failure
TimeoutStopSec=15
```

**Verified locally:** `npm run build` succeeded (also after the Stage 26 changes); `next start` ran from that build with a clean environment (`env -i`) and only the section 4 variables; `/api/health` answered; all four roles signed in; the 296-check Stage 25 lifecycle script passed against it (section 14).

**Shutdown observed.** SIGTERM to `next start`: the process exited and the `[shutdown] SIGTERM received` line was logged. Next.js stops accepting new connections and lets running requests finish, then exits; our handler stops the job timer. The line `MongoDB connection closed` was **not** observed before the process exited, so a clean client close on shutdown is **not verified** (MongoDB sees the sockets drop, which is harmless for correctness because every write is a single operation or a transaction that finished before the request completed). Status: **Partially verified**.

**Single process.** The in-process jobs run once per process. Running several instances of the app is safe for the jobs (they claim work atomically and are idempotent), but no multi-instance test was run (Not verified).

## 7. Local AI setup

The AI is optional and never decides: it returns recommendations for authorised human reviewers.

- `LLAMA_SERVER_URL=http://127.0.0.1:8080` (origin only), optional `LLAMA_MODEL_NAME`, `AI_ENABLED=false` to switch it off, `LLAMA_SERVER_TIMEOUT_MS` (60 000), `AI_MAX_OUTPUT_TOKENS` (2048), `AI_HEALTH_TIMEOUT_MS` (2000), `LLAMA_CONTEXT_TOKENS` (optional cap).
- Start (a model file is never committed and none was downloaded in this stage):

```bash
llama-server -m /path/to/model.gguf --host 127.0.0.1 --port 8080 -c 16384
```
  `--host 127.0.0.1` matters: llama-server has no API key and allows all origins; never expose it beyond the machine. The model path is a llama-server argument, not an application setting. Stop it with SIGTERM (`kill <pid>`). Start order does not matter: the app re-checks the AI every 10 s.
- Context size: the evidence for one question must fit. If it does not, the answer is a typed `AI_CONTEXT_TOO_LARGE` error, not a truncated or invented answer. The Stage 25 run used `-c 16384`.
- Health: `/api/health` → `checks.ai` is `available`, `unavailable` or `not_configured`. It never changes the overall status (`healthy` stays `healthy`).

**Verified in the production-mode run, with the stand-in model:** AI `not_configured` (no URL): health healthy, assistant returns a clean 503 `AI_MODEL_UNAVAILABLE`, core API works. AI available: lifecycle AI sections passed. AI server stopped while the app ran: health reported `unavailable` within 11 s, AI requests answered a typed 503, procurement endpoints (tenders, bids, evaluation, award, contract) kept working, and the server logged only the safe message, no prompt text.

**Not verified:** any real model. The stand-in answers "Scripted OK." to everything, so it proves plumbing, filters and failure handling, not answer quality, latency, memory use or the 60 s timeout under a real model. **Real GGUF validation (the Stage 24 kit) is still outstanding, and the AI must not be called production-ready until it is done.** Use `tests/e2e/stage24-real-model.cjs`.

## 8. Security configuration

Reviewed on the production path and checked against the running production server by `tests/e2e/stage26-deploy-check.cjs` (45 checks, all passed) and the Stage 25 lifecycle script.

| Control | Setting | Status |
|---|---|---|
| Session cookie | `procurement_session`: `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age`. The token is never in a JSON body | Verified |
| Session life | 1 h idle (sliding), 8 h absolute, logout revokes server-side (old cookie then 401) | Verified |
| Authentication | Argon2id hashes; unknown user and wrong password give the same answer | Verified (lifecycle A04, A05) |
| Authorisation | Role checks in the controller layer. Supplier, broker, committee and administrator were each checked against permitted and forbidden endpoints. A forged cookie gives 401 | Verified |
| Brute force | 5 failures per e-mail in 15 min → 429 with `Retry-After`, stored in MongoDB so it survives restarts; password change shares the same limit | Verified |
| CSRF / trusted origin | POST/PUT/PATCH/DELETE must carry an `Origin` (or, when there is none, a `Referer`) whose origin equals `APP_ORIGIN`; a foreign origin, or neither header, gives 403. JSON bodies only, 16 KiB cap (both 400). No CORS headers | Verified |
| Security headers | CSP (no `unsafe-eval`, `frame-ancestors 'none'`, `upgrade-insecure-requests`), HSTS 2 years, `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP/CORP; no `X-Powered-By` | Verified (pages and API) |
| Error responses | Fixed safe messages; unknown route 404 without path or stack; 500 and 503 never contain driver, host or stack text | Verified |
| Sensitive data in responses | `/auth/me` and health contain no hash, token, secret, connection string or path | Verified |
| Sensitive data in logs | See section 9 | Verified |
| Sealed bids and supplier data | Other suppliers' bids and prices are not returned; the lifecycle run asserts this per role, and that no rival price appears in AI answers | Verified (Stage 25 sections, re-run against production mode) |
| File uploads | Size cap (`DOCUMENT_MAX_FILE_BYTES`), type/signature checks, stored outside `public` under generated keys, integrity hash | Verified by existing tests (Stage 8/11); not re-tested by hand here |
| Dev tools / debug | No debug routes; no source maps are served by `next start`; `poweredByHeader` off | Verified (headers); source-map absence Not checked |
| Rate limiting | **Only** sign-in and password change are limited, per e-mail account. There is **no limit** on public registration (`POST /api/auth/register`), no per-IP limit, and no limit on AI requests | Gap, see below |

**Reverse proxy (required in production; Not verified).** Terminate TLS there, forward the original `Host`, and add the rate limits the application lacks. Minimal nginx shape:

```nginx
limit_req_zone $binary_remote_addr zone=auth:10m rate=10r/m;
server {
  listen 443 ssl http2;  server_name procurement.example.org;
  # ssl_certificate / ssl_certificate_key ...
  client_max_body_size 12m;                        # documents up to DOCUMENT_MAX_FILE_BYTES
  location ~ ^/api/auth/(login|register)$ { limit_req zone=auth burst=5 nodelay; proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; }
  location / { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_read_timeout 120s; }  # AI answers can take a minute
}
```

`APP_ORIGIN` must equal the address users type (`https://procurement.example.org`); a mismatch makes every sign-in answer 403. The application never uses `X-Forwarded-For`, so there is no spoofable client-IP logic to configure.

Passing these checks is evidence, not certification. No penetration test, dependency audit or independent review was done in this stage.

## 9. Logging and health monitoring

- **Logs:** one JSON object per line on stdout/stderr (`timestamp`, `level`, `message`, optional `context`, `error`), levels `info`, `warn`, `error` via `LOG_LEVEL`. Secret-like keys are redacted by `src/shared/utilities/redact.ts`. Let the service manager or container runtime collect and rotate stdout; the application writes no log files.
- **Start-up and shutdown** lines: `[startup] ...` (warnings and problems by setting name), `MongoDB connection established` (database name only), `[shutdown] ...`.
- **Request failures** are logged as `Request failed` with the operation name and the error name/code (the wording was "Authentication request failed" for every operation; corrected in this stage).
- **Log hygiene (Verified).** After the full 296-check lifecycle run, the AI outage test and the 45-check deployment script, the server log contained: no password, no session token (four roles checked), no argon2 hash, no `mongodb://user:pw@` string, no bid proposal text (lifecycle M01/M02), and not the signing secret.
- **Health:** `GET /api/health` (no login, `Cache-Control: no-store`): `{status, timestamp, environment, checks:{application, configuration:{valid,issues}, database:{status,latencyMs}, ai:{status}}}`. `issues` name settings only. 200 when the database is up, 503 otherwise. Point the load balancer or uptime probe at it. Use a probe interval of at least 10 s (the AI result is cached 10 s).
- **Not provided:** metrics, tracing, alerting, dashboards, log shipping. No third-party monitoring service was added or contacted. Diagnostics today: `/api/health`, the log stream, and the `audit_events` collection (administrator screen `/audit`).

## 10. Backup and recovery

Full procedure: `docs/OPERATIONS_BACKUP.md` (built-in tool). Summary and results of the real test:

```bash
BACKUP_DIR=/secure/backups MONGODB_URI=... MONGODB_DB_NAME=procurement_prod npm run backup:db
# restore into a NEW, EMPTY database (never the live one):
MONGODB_RESTORE_URI=... MONGODB_RESTORE_DB_NAME=procurement_restore_check \
  npm run backup:restore -- /secure/backups/<folder> --confirm-restore=procurement_restore_check
```

**Verified (this stage, real MongoDB, scratch data).** Backup of the scratch database (27 collections, 1,188 documents) wrote one folder with owner-only permissions (directory 700, files 600). Restore into a separate empty database finished with "Checksums matched". Then compared with the source: 27 of 27 collections have equal document counts, equal index names, and the `users` collection is byte-for-byte identical after sorting. The tool refused to restore into the live database. The Stage 25/earlier integration test also proves it refuses a non-empty target and an edited backup.

**After a restore, verify:** the printed counts; `/api/health` against the restored database; sign in as an administrator; open one tender with bids and one contract; check `/audit`.

**To switch production to restored data:** stop the app; set `MONGODB_DB_NAME` (and URI if needed) to the restored database; start; run the checks above. Keep the old database until the restored one is accepted.

**Limits (stated plainly):**
- The tool exports one database as JSON lines at one moment, without a snapshot: writes during a long backup may be captured inconsistently across collections. Run it at quiet times, or use `mongodump --oplog` on a replica set for a consistent backup. `mongodump`/`mongorestore` and Atlas snapshots were **not tested** here (the tools are not installed in the workspace).
- **Uploaded documents are not in the database backup.** Copy `DOCUMENT_STORAGE_DIR` at the same time; a restore without it leaves document records whose files are missing (downloads then fail with an integrity/storage error). The combined restore of database plus files was not tested.
- Backups contain real data and password hashes: encrypt them at rest, restrict access, and keep copies off the host.
- No schedule, retention or off-site copy is configured by the application. Suggested: nightly, 7 daily + 4 weekly, monthly restore drill.
- Recovery time and recovery point were not measured. No claim of disaster recovery or high availability is made.

## 11. Deployment procedure

1. Prepare: Node 22, MongoDB reachable, application user and (optionally) llama-server; create the service user and the document folder (mode 700, owned by the service user); generate `JWT_SECRET`.
2. Get the code at the release commit: `git clone`, `git checkout <commit>`. `npm ci`.
3. Write the environment file (section 4) with mode 600, outside the repository.
4. `npm run build`. Keep the previous build directory (or the previous release folder) for rollback.
5. First deployment only: create the roles and the first administrator. `npm run seed:roles` creates the roles; the first administrator account has no bootstrap script in this stage, so it must be created by whoever operates the database (Not verified for a fresh production database; the verified runs used the demo seed). Then set `AWARD_AUTHORITY_ADMIN_USER_IDS` to the administrators' user ids and restart.
6. Start the service. Read the first log lines: no `[startup] configuration problem`, `MongoDB connection established`.
7. `curl -s https://<host>/api/health` → `healthy`, database `up`.
8. Run section 14's checklist.
9. Take a first backup (section 10) and keep it.

Not verified: steps 1, 2 and 5 on a fresh machine and fresh production database; the systemd unit; the proxy.

## 12. Rollback procedure

- **Application only (no data change in the release):** stop the service, switch to the previous release folder/build (keep its `node_modules` and environment file), start, check `/api/health`. Indexes are only ever added, so an older build runs against a newer database.
- **Bad configuration:** the server will not start (exit 1, log names the setting). Fix the environment file; nothing else changed.
- **Bad data change:** restore the last good backup into a new database (section 10), verify it, then point the app at it. Do not restore over the live database (the tool refuses).
- Sessions survive a rollback if `JWT_SECRET` is unchanged. Changing it signs everyone out, which is safe.
- A rollback was **not** rehearsed as a whole; the pieces (restart on a different build, restore to a new database, refusal of bad configuration) were each run.

## 13. Troubleshooting

| Symptom | Likely cause and check |
|---|---|
| Process exits at start, log shows `[startup] configuration problem: X` | The named setting is missing or invalid (section 4) |
| Every sign-in answers 403 | `APP_ORIGIN` does not match the address in the browser (scheme, host, port); or the proxy rewrites `Origin` |
| Sign-in succeeds but the next page is signed out | The cookie is `Secure` and the site is served over plain http (not localhost). Serve over https |
| `/api/health` 503, `database: down` | MongoDB unreachable or credentials wrong. Check the host, `authSource`, TLS and that the user has `readWrite` on `MONGODB_DB_NAME`. The app recovers by itself when MongoDB returns |
| API returns 503 `SERVICE_UNAVAILABLE` | Same as above, for requests in flight |
| 429 at sign-in | 5 failures in 15 min for that e-mail. Wait for `Retry-After`, or clear that e-mail's rows in `login_attempts` (administrator action on the database) |
| `AI_MODEL_UNAVAILABLE` / health `ai: unavailable` | llama-server down, still loading, or wrong `LLAMA_SERVER_URL`. Core work continues |
| `AI_CONTEXT_TOO_LARGE` | Model context smaller than the evidence: start llama-server with a larger `-c` |
| Document upload/download fails with 503 | `DOCUMENT_STORAGE_DIR` missing, not writable, or not restored with the database |
| Tenders do not close at their deadline | `IN_PROCESS_JOBS=false`, or the process is down; the job runs every `IN_PROCESS_JOBS_INTERVAL_SECONDS` |
| Build fails | `npm ci` first; Node version; the native `argon2` addon needs a build toolchain if no prebuilt binary matches |

## 14. Verification checklist and results

All of this was run in this stage on one Linux machine, in production mode, against a scratch MongoDB 8 (standalone) and synthetic data (the demo seed, 15 users, 11 tenders), with a stand-in llama-server where AI is mentioned.

| # | Check | Result | Status |
|---|---|---|---|
| 1 | `npm run build` | succeeded, before and after the changes, with no environment variables | Verified |
| 2 | Start with missing/invalid configuration (two cases) | refused, exit 1, settings named, no secrets in output | Verified |
| 3 | `next start` from the build, clean environment | started, "Ready", warnings for the unset AI setting | Verified |
| 4 | `/api/health` | 200, database up with latency, AI status shown, no sensitive text | Verified |
| 5 | MongoDB outage and recovery under the running server | 503 for health and API during, automatic recovery after (a defect was found and fixed here) | Verified |
| 6 | Four roles sign in, permitted and forbidden endpoints, unauthenticated, forged cookie, cross-origin, oversized body, wrong content type | `tests/e2e/stage26-deploy-check.cjs`: **45 / 45** (run on three builds, with the AI not configured and with it stopped) | Verified |
| 7 | Full workflow (tenders, bids, sealed bids, committee, evaluation, award, contract, documents, assistant, throttling, logs) against the production server | Stage 25 lifecycle script: **296 / 296** | Verified (stand-in AI) |
| 8 | AI unavailable does not stop core procurement | health `unavailable`, assistant typed 503, tenders/bids/contracts 200 | Verified |
| 9 | Log hygiene | no password, token, hash, DB credentials, secret, bid text | Verified |
| 10 | Backup then restore into a scratch database, compared | 27/27 collections, 1,188 docs, indexes and users identical; live target refused | Verified |
| 11 | Secret scan of the tracked files and the diff | see below | Verified |
| 12 | Graceful shutdown | signal handled and logged; MongoDB close not observed before exit | Partially verified |
| 13 | Reverse proxy, TLS, systemd, fresh-host install, first production administrator | not run | Not verified |
| 14 | Replica set, authenticated MongoDB, remote MongoDB over TLS | not run in this stage | Not verified |
| 15 | `mongodump`/`mongorestore`, off-site backup, documents + database restored together | not run | Not verified |
| 16 | Load, capacity and failover | not run | Not verified |
| 17 | Real GGUF model | not run | Not verified |
| 18 | Browser suite against the production-mode server | not run (the browser suite targets the demo dev server; it passed there, 62 / 62) | Not verified for production mode |

### Regression run (final code; exact commands and results)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0, no errors |
| `npx eslint .` | exit 0, no findings |
| `npm run build` | exit 0, **0 warnings** (see the two build findings below) |
| `npx vitest run` with `MONGODB_TEST_URI` and `MONGODB_TEST_STANDALONE_URI` (scratch standalone MongoDB 8) and `MONGODB_TEST_REPLICA_URI` (scratch single-node replica set), i.e. unit, integration, architecture, security and real-MongoDB suites | 139 files passed, 1 skipped; **2,707 tests passed, 22 skipped, 0 failed** (242 s). The skips are the suites that need a real model or other opt-in environments. Stage 26 added 10 tests (8 start-up check and shutdown, 2 outage response) |
| Same command, earlier run in this stage | 2,706 passed, **1 failed**: `security-realmongo.test.ts` "concurrent wrong guesses are ALL counted". It passed 3 of 3 when run alone and in the final full run. Cause identified: the test uses a fixed date in June 2026 (`T0`), so the throttle record is already expired in real time, and my scratch MongoDB ran its TTL cleaner every second (`ttlMonitorSleepSecs=1`) and could delete the record mid-test. It is a test fragility, not a product defect; the test was **not** changed and is reported as flaky under a 1 s TTL monitor |
| `npx playwright test` (62 tests, chromium, one worker) on a freshly reset and seeded demo database with the stand-in AI configured | **62 passed** (11.5 min). This includes the Stage 25 spec `stage25-ui.spec.ts` (11 tests) and `stage16.spec.ts` (fresh data) |
| Playwright, first attempt in this stage | failed from the first test: the dev server could not compile pages. See finding 1 below |
| `node tests/e2e/stage26-deploy-check.cjs` against `next start` from the final build (clean environment, scratch DB) | **44 / 44** (45 with the signing-secret log check when the secret is supplied; that run passed too). Also passed with the AI stopped |
| `node tests/e2e/stage25-lifecycle.cjs` against the same production-mode server (stand-in AI, then the AI server stopped by the script) | **296 / 296**, 0 failed, run on the final build (earlier builds in this stage: also 296 / 296 once the AI server was configured; a run without any AI server failed only the AI-dependent checks, as expected) |

**Findings from verification (all fixed, all re-verified):**

1. *A start-up check that broke development.* My first version of `src/instrumentation.ts` called `process.exit`, which Next.js refuses to compile in that file ("Node.js API in the Edge Runtime"). `npm run build` still succeeded and only printed a warning, but in development every page failed to compile and 4 Playwright tests failed before I looked at why. Fixed by moving the call into the Node-only `enforceStartupCheck()`; the build now has no warnings, and the whole Playwright suite passes. Lesson recorded: a green build is not proof when warnings are printed.
2. *Database outage answered 500.* See section 5. Fixed and unit tested; re-verified with the real outage on the final build before the last rebuild; the final build contains the same code.
3. *Whole-project file tracing warnings.* Importing the document-storage check from `instrumentation.ts` made Turbopack warn "Dynamic filesystem access causes tracing of the whole project". Fixed with `turbopackIgnore` markers in `DocumentStorageConfiguration.ts` (no behaviour change; its existing tests pass).
4. *`.env.example` was missing* although the README tells users to copy it. Created.

The outage test (finding 2) was run on the build before the final two small fixes (3 and the instrumentation move); the final build was re-checked with the start-up refusal tests, the deploy check and the full lifecycle, but the live MongoDB stop/start was **not repeated** on the very last build (Partially verified for that build).


## 15. Known limitations

1. **No rate limit on public registration, per-IP, or AI endpoints** (sign-in and password change are limited per e-mail). Use the proxy limits in section 8. Registration only creates a *Pending* account that cannot sign in until approved, which limits the harm but not the database growth.
2. **No bootstrap for the first administrator** on an empty production database (only the demo seed creates accounts); one must be created by the operator.
3. **Shutdown:** the MongoDB client is not confirmed closed before Next.js exits (section 6).
4. **Backup tool is a logical, non-snapshot export**, does not include uploaded files, and has not been compared with `mongodump`. No schedule is provided.
5. **No metrics or alerting**; monitoring is the health endpoint plus logs.
6. **Single process, in-process jobs**: if the process is down, tenders do not close at their deadline until it is back (they close at the next run; none is missed, but the delay is the downtime). Several instances were not tested.
7. **Environment checks are static**: a wrong but well-formed `MONGODB_URI` starts and reports `unhealthy`.
8. **AI:** stand-in model only. No real-model quality, latency, memory or timeout validation. Older documents (earlier stages) still mention Ollama; the code does not use it.
9. **Existing test debt** carried from Stage 25: `tests/playwright/stage16.spec.ts` passes only on a freshly seeded database (it depends on data order).
10. **Headers are baked at build time**: a build made without `NODE_ENV=production` would omit HSTS; `next build` sets it itself, but custom build scripts must not override it.

## 16. Final production-readiness assessment

**Classification: Partially ready: suitable for a controlled pilot on one host, not yet for an unattended production launch.**

What supports it (Verified): the production build runs; a production-mode server starts only with a valid configuration; cookies, headers, CSRF, role access, sealed-bid protection, throttling and log hygiene hold under the full lifecycle; a database outage is reported honestly and recovers on its own; AI loss does not stop procurement; a real backup restored cleanly into a scratch database.

What stands between this and production: a real deployment with TLS and a reverse proxy (with the rate limits the application lacks), the first-administrator procedure, a tested backup routine that includes the uploaded files (and ideally `mongodump` on a replica set), a clean-shutdown confirmation or an accepted risk, a capacity check, and the real-model AI validation, without which **the AI features must not be described as production-ready**.

The system has **not** been deployed to any production or external environment. Nothing in this document claims high availability, disaster recovery, certification or monitoring beyond what is marked Verified above.
