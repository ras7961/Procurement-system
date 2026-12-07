# Stage 10.2: UI styling refinement and isolated user-testing environment

This is a refinement stage, not a feature stage: no new requirements, roles, permissions or API behaviour. Architecture is unchanged (the dependency-rule tests pass).

## UI
- `src/app/globals.css` is the single source of appearance: design tokens (colours, spacing, radii, shadows, type, focus ring, content width) as CSS variables, element rules (headings, links, inputs, buttons, tables), and component classes (`.page`, `.card`, `.field*`, `.btn*`, `.badge*`, `.alert-*`, `.loading`, `.empty`, `.dialog*`, `dl.facts`, `.pager`, `.demo-banner`) with one mobile breakpoint (640px).
- `src/presentation/shell/ui.tsx` primitives (`Page`, `Alert`, `Loading`, `Empty`, `Btn`, `Field`, `StatusBadge`, `Table`, `ConfirmDialog`, `Pager`) now apply those classes instead of inline styles. Screens reuse them; hard-coded colours in analytics/notification views became variables.
- Required form fields are marked and hinted consistently; the navigation marks the current page with `aria-current="page"`; tables scroll inside a wrapper on narrow screens.
- The palette follows the SRS mockups (Figures 23–30): dark brown page, reddish-brown rounded panels, orange action buttons, light-grey content areas (cards, tables, forms) with dark text, orange current-page link, blue "Procurement" in the title. All colours are tokens in `:root` of `globals.css`.
- No UI library was added.

## Demo database and seeding
- `src/infrastructure/configuration/DemoDatabaseGuard.ts`: validates `MONGODB_DEMO_URI`, `MONGODB_DEMO_DB_NAME`, `DEMO_SEED_PASSWORD` and the reset confirmation. Unit-tested.
- `scripts/demo/seeder.ts`, `data.ts`, `inProcessApi.ts`, entry points `scripts/demo-seed.ts` and `scripts/demo-launch.ts`.
- The seeder creates records only through the application's own route handlers (controllers, use cases, entities, validation, authorization, conflict rules), called in process. Only roles and the single Administrator are bootstrapped through repositories (no public way creates an Administrator).
- Idempotency: a marker document (`demo_seed_state`) is written last. Marker present means "already seeded"; data without a marker means refuse and ask for a reset.
- Reset: validates the settings and the exact `--confirm-reset=<name>`, re-checks the database name the container really opened, and drops only that database's collections.

See `docs/USER_TESTING_GUIDE.md` for commands, accounts and scenarios.

## Known limitations
- Synthetic documents are not seeded (the upload pipeline needs a configured storage directory; add through the UI).
- No AI analyses are seeded (they need a running Ollama model); generate one from the UI if Ollama is available.
- Seeding takes about a minute because closing a tender requires its deadline to pass and the seeder never edits the database directly.
- The Rejected award path is exercised on a tender that stays in its post-rejection state.
