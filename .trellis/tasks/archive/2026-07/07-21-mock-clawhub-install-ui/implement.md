# Implementation Plan: Mock ClawHub Install Flows

## Delivery Context

- Roadmap ID: K02
- Branch: `feat/mock-clawhub-install-ui`
- Base: `master@08b24a1`
- Dependency: K01 canonical Skill library is complete
- Final feature commit:

  ```text
  feat(frontend): add mock clawhub install flows

  Task-Id: K02
  ```

## Ordered Implementation

- [x] Converge PRD/design/implementation/research artifacts, validate the task,
  and activate K02 through `task.py start`.
- [x] Load `trellis-before-dev`, frontend specs, cross-layer/reuse guidance, K01
  store/service/hook contracts, and the K02 task artifacts before product edits.
- [x] Add `src/domain/clawHub.ts` and tests for bounds, catalogs, search/sorts,
  semantic versions, projections, input/result validation, cloning, merges,
  action legality, conflict policies/outcomes, and labels.
- [x] Add deterministic ClawHub fixtures and tests for unique IDs/slugs/order,
  all install/conflict states, multiple versions, long detail, immutable cloning,
  and no URL/network/package claims.
- [x] Add `MockClawHubStore` and extend `MockSkillLibraryStore` with shared
  membership/per-Skill registry transactions; test derivation, install/update/
  replace, protected targets, locks, rollback, reset, detachment, and isolation.
- [x] Add `ClawHubService` plus `MockClawHubService` and tests for operation-only
  events, runtime delay/failure/IDs/time, version-aware mutation, blocked conflict,
  retry, generation protection, and cross-store atomicity.
- [x] Add `ClawHubController`, `useClawHubState`, shared state factories, and tests
  for independent epochs, correspondence, retained data/detail, version/policy
  intent, confirmation cancel, safe retries, late navigation completion,
  replacement, and library mutation signals.
- [x] Add `ClawHubView` and `SkillsWorkspaceView` with tests for accessible tabs,
  search/sort/detail, all status/action states, target version, conflict policy,
  overwrite confirmation, long content, and locally contained scrolling.
- [x] Compose one shared Skill store into K01/K02, mount both hooks at AppShell
  scope, add Library/ClawHub navigation, and extend composition/AppShell tests for
  Mock/Tauri/mixed injection, K01 refresh, navigation restoration, replacement,
  and unrelated-feature isolation.
- [x] Add `.trellis/spec/frontend/clawhub-contract.md`; update the frontend index,
  K01 contract, and only directly affected general frontend specs.
- [x] Run focused tests and hardcoding/type/build gates, load `trellis-check`, fix
  every verified finding, and repeat until the full-scope review is green.
- [x] Run browser checks at 1440x900 and 1024x768 plus the Mock-backed Tauri
  debug build; persist state, cross-tab mutation, overflow, and overlap evidence.
- [x] Produce exactly one K02 feature commit, ff-only merge to `master`, run
  post-merge regression, archive, update continuation to 34/43 and 9 remaining,
  record the journal separately, push, and remove the local feature branch.

## Expected Files

```text
src/domain/clawHub.ts
src/domain/clawHub.test.ts
src/contracts/ClawHubService.ts
src/mocks/fixtures/clawHubFixtures.ts
src/mocks/fixtures/clawHubFixtures.test.ts
src/mocks/MockClawHubStore.ts
src/mocks/MockClawHubStore.test.ts
src/services/MockClawHubService.ts
src/services/MockClawHubService.test.ts
src/features/clawhub/ClawHubController.ts
src/features/clawhub/ClawHubController.test.ts
src/features/clawhub/useClawHubState.ts
src/features/clawhub/useClawHubState.test.tsx
src/features/clawhub/ClawHubView.tsx
src/features/clawhub/ClawHubView.test.tsx
src/features/skills/SkillsWorkspaceView.tsx
src/features/skills/SkillsWorkspaceView.test.tsx
src/shared/clawHubState.ts
src/domain/skillLibrary.ts
src/mocks/fixtures/skillLibraryFixtures.ts
src/mocks/MockSkillLibraryStore.ts
src/features/skills/useSkillLibraryState.ts
src/app/createAppServices.ts
src/app/createAppServices.test.ts
src/app/AppShell.tsx
src/app/AppShell.test.tsx
.trellis/spec/frontend/clawhub-contract.md
.trellis/spec/frontend/skill-library-contract.md
.trellis/spec/frontend/index.md
```

## Focused Test Gate

```powershell
pnpm test --run src/domain/clawHub.test.ts src/mocks/fixtures/clawHubFixtures.test.ts src/mocks/MockClawHubStore.test.ts src/mocks/MockSkillLibraryStore.test.ts src/services/MockClawHubService.test.ts src/features/clawhub/ClawHubController.test.ts src/features/clawhub/useClawHubState.test.tsx src/features/clawhub/ClawHubView.test.tsx src/features/skills/SkillsWorkspaceView.test.tsx src/features/skills/useSkillLibraryState.test.tsx src/app/createAppServices.test.ts src/app/AppShell.test.tsx
```

## Full Gates

```powershell
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-21-mock-clawhub-install-ui
pnpm tauri build --debug --no-bundle
```

## Browser Verification Matrix

At both 1440x900 and 1024x768:

1. Open Skills through expanded/collapsed Sidebar, switch Library/ClawHub with
   pointer and arrow keys, navigate away/back, and verify state restoration.
2. Exercise initial/background loading, search, every sort, no-match, valid empty,
   retained browse/detail error/retry, selection replacement, and long detail.
3. Install a selected version, switch to Library, and verify the new disabled
   ClawHub Skill and read-only preview without a real package operation.
4. Update an existing ClawHub Skill and verify stable ID, advanced Skill revision,
   preserved enablement, unchanged membership revision, and refreshed preview.
5. Exercise conflict `fail`, `backup`, canceled overwrite, confirmed overwrite,
   protected target, injected failure/retry, and stale/reset suppression.
6. Verify accessible names/focus/live feedback, disabled duplicate actions,
   local wrapping/scrolling, zero root horizontal overflow, and zero
   Header/Sidebar/content overlap.

## Risk and Rollback Points

- The shared K01 store is the canonical cross-feature boundary. ClawHub must not
  retain a second installed flag or mutate React-owned arrays.
- Membership and per-Skill revisions have distinct ownership. New install
  serializes membership; update/replace changes only one existing Skill revision.
- `backup` is simulated status only and must never claim a path or recoverable
  archive. `overwrite` requires confirmation before the service/event boundary.
- K02 must not grow into K03, MCP, real registry/package work, or persistent
  settings. The rollback unit is the one K02 feature commit.
