# Repository Structure

```text
src/
  app/              Next.js routes (API + pages)
  entities/         Domain models and rules
  usecases/         Application/business use cases
  interfaces/       Ports (repository/service contracts)
  controllers/      HTTP adapters
  repositories/     MongoDB adapters
  services/         Shared service adapters (crypto, pdf, tokens)
  infrastructure/   Config, DB connection, storage, AI, container
  presentation/     UI components/screens/helpers
  shared/           Pure shared utilities

tests/              unit, integration, architecture, e2e, support
docs/               system, API, architecture, database, operations
scripts/            workers and maintenance scripts
```

Dependency direction is inward (app/controllers -> usecases/interfaces -> entities). Enforced by ESLint and `tests/architecture/dependency-rule.test.ts`.
