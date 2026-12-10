# API

- HTTP routes live under `src/app/api/`.
- Each route handler is thin: it delegates to a controller from `src/infrastructure/container.ts`.
- Behavior and access rules are documented in [SYSTEM_DOCUMENTATION.md](../SYSTEM_DOCUMENTATION.md) and the Stage 26 deployment notes.

This project does not currently ship a generated OpenAPI spec.
