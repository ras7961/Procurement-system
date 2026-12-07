# Testing and CI

| Command | What it runs |
|---|---|
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint |
| `npm test` | vitest: unit, route, architecture, and real-MongoDB suites when `MONGODB_TEST_REPLICA_URI`, `MONGODB_TEST_STANDALONE_URI` or `MONGODB_TEST_URI` are set (otherwise those suites are reported as skipped) |
| `npm run test:e2e` | Playwright browser tests. Needs `MONGODB_DEMO_URI`, `MONGODB_DEMO_DB_NAME`, `DEMO_SEED_PASSWORD` (see `.env.demo.example`). Seeds the demo database if needed and starts `demo:dev` on port 3100. First run on a machine: `npx playwright install chromium`. |
| `npm run verify` | typecheck, lint, test |

CI (`.github/workflows/ci.yml`) runs on pull requests and pushes to `main`: install, typecheck, lint, `npm test` with a MongoDB replica set, `npm run build`, then the browser tests in a second job with a throw-away demo database and password. Failed browser runs upload the report and traces as an artifact.

Not yet verified: the workflow has not run on GitHub (it was checked as valid YAML and its commands were run locally).
