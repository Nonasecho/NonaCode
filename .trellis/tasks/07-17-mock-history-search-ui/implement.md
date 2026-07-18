# Implement: Mock History Search and Navigation

## Branch

`feat/mock-history-search-ui`, based on latest `master` after C01.

## Steps

- [x] Define History Search domain DTOs, factories, and service contract.
- [x] Add deterministic message/search fixtures aligned with C01 workspace and conversation IDs.
- [x] Implement Mock search and segment loading with user-only filtering, pagination, snippets, errors, and locator validation.
- [x] Implement search/locator controller epochs and active workspace guard.
- [x] Add debounced History Search panel and plain located-segment surface.
- [x] Compose service/controller in AppServices/AppShell and wire AppHeader open/close.
- [x] Add service, controller, panel, locator, and AppShell regression tests for every PRD scenario.
- [x] Run hardcoding, full Vitest, build, diff, task validation, and desktop screenshot checks.
- [ ] Commit once with `Task-Id: C02`, archive/journal, ff-only merge to `master`, run master regression, and delete the branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
```

## Risk Notes

- Filter roles before pagination so assistant matches cannot consume result slots or leak through later pages.
- Treat cursors as invalid after query/filter mutations; reset to page one and guard late responses by epoch plus request identity.
- Keep located rendering plain-text and feature-local so C03 can replace it without widening C02 into a rich transcript task.
