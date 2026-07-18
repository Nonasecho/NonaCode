# Implement: Mock Conversation Catalog Flows

## Branch

`feat/mock-conversation-catalog-ui`, based on the latest `master` after G04 reconciliation.

## Steps

- [x] Define conversation domain DTOs and service contract.
- [x] Add deterministic workspace-scoped conversation fixtures.
- [x] Implement Mock conversation catalog service with pagination, stable sorting, mutations, errors, and reset.
- [x] Add conversation controller with workspace and request-epoch guards.
- [x] Compose the service in `createAppServices` and load it from `AppShell`.
- [x] Replace static recent-thread sidebar content with the typed catalog panel.
- [x] Add service, controller, panel, and AppShell regression tests for all PRD scenarios.
- [x] Run hardcoding guard, full Vitest, TypeScript/Vite build, and diff checks.
- [ ] Compress the branch to one feature commit with `Task-Id: C01`, archive the task, journal the session, ff-only merge into `master`, run master smoke checks, and delete the local branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
```

## Risk Notes

- Keep `ConversationCatalogService` domain-only so C02 history search can consume it without changing UI boundaries.
- Preserve stale request no-op semantics when workspace selection changes during list or mutation calls.
- Do not add hardcoding baseline entries; fixtures belong under `src/mocks/fixtures/` and are already an approved boundary.
