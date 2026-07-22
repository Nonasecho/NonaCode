# Y03 Implementation Plan

## 1. Planning And Baseline

- [x] Create the Y03 child task from the latest clean local `master`.
- [x] Research the approved roadmap, capability inventory, Y01/Y02 contracts,
  tiered Memory architecture, public Organizer semantics, and local Rust gap.
- [x] Validate planning artifacts and capture focused/full pre-implementation
  baselines.
- [x] Load `trellis-before-dev` and every routed frontend guideline before edits.

## 2. Domain, Fixtures, And Port

- [x] Add Organizer settings/quota/run/decision/apply/clear DTOs, constants,
  validators, correspondence checks, quota ladder, and clone helpers.
- [x] Add deterministic Organizer settings/history/report fixtures covering
  scheduled/manual, success/failure, decisions, notes, and rejection buckets.
- [x] Add the independent typed `MemoryOrganizerService` contract.
- [x] Add domain/fixture tests for every valid and invalid shape plus exact ladder
  boundaries and detached cloning.

## 3. Canonical Store And Service

- [x] Extend `MockMemoryStore` with Organizer settings/history/revisions, quota
  projection, run locks, deterministic plan snapshots, atomic apply batches,
  completed-history clear, canonical Memory clear, and reset invalidation.
- [x] Preserve membership/target lock semantics, merge-before-delete ordering,
  missing inbound traces, one catalog increment, entry revision rules, and whole-
  state validation.
- [x] Add `MockMemoryOrganizerService` using scenario delay/error/event logging and
  detached inputs/results.
- [x] Compose all Memory services over one store and make shared reset happen once.
- [x] Test settings, quota, run/history, apply success/failure/stale/double apply,
  concurrent ordinary mutations, clear cancel/commit, reset during delay, and
  detached results.

## 4. Controller And Hook

- [x] Add a cancellation-safe Organizer controller with workspace/service epochs,
  active request tokens, boundary validation, and result correspondence.
- [x] Add `useMemoryOrganizerState` for settings drafts, quota, history/filter/
  selection, decisions, pending/errors/success, exact apply retry, confirmation,
  and canonical refresh callbacks.
- [x] Suppress late projection after workspace/service replacement, cancellation,
  reset, or unmount while preserving recoverable authored state.
- [x] Add controller/hook tests for all operations, retained-data reads, exact
  retry invalidation, navigation retention, races, and reset.

## 5. View And App Composition

- [x] Add stable Browse/Organizer tabs without unmounting either state tree.
- [x] Build labelled settings controls, quota warning/summary, Run Now, filterable
  history, selected report metrics/notes, decision selection/apply, history clear,
  and Memory clear surfaces.
- [x] Preserve Y01/Y02 list/detail/dialog navigation, drafts, retries, and workspace
  reset behavior.
- [x] Wire Organizer service/hook/confirmation/model availability through app
  composition and AppShell.
- [x] Add view/AppShell tests for accessibility, mode retention, settings, quota,
  run/history/apply, both clears, errors/retries, and Y01/Y02 regression.

## 6. Focused And Full Gates

- [x] Focused Organizer plus Memory domain/store/service/controller/hook/view tests.
- [x] Focused AppShell Memory integration.
- [x] `pnpm check:hardcoding`
- [x] `pnpm exec tsc --noEmit --pretty false`
- [x] `pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false`
- [x] `pnpm test --run`
- [x] `pnpm build`
- [x] `pnpm tauri build --debug --no-bundle`
- [x] `python ./.trellis/scripts/task.py validate 07-22-mock-memory-organizer-ui`
- [x] `git diff --check`
- [x] Record exact results under `research/quality-gates.md`.

## 7. Browser Verification

- [x] Use a fresh Chrome context on an unused local port at 1440x900 and 1024x768.
- [x] Exercise mode switching, settings, quota, Run Now, history filter/selection,
  decision selection/apply, history clear, Memory clear, navigation retention,
  focus/keyboard behavior, and the highest-risk error/retry paths available from
  product controls.
- [x] Assert exact viewport size, no root horizontal overflow, zero incoherent
  overlap/clipping, stable controls, and zero application console/page/request/
  HTTP errors.
- [x] Save screenshots, structured evidence, and browser verification notes.

## 8. Review And Delivery

- [x] Run independent code, acceptance, and spec/hygiene reviews; verify cited
  findings in the main session.
- [x] Apply AC1-AC10 to implementation, tests, and browser evidence.
- [ ] Produce exactly one feature commit:
  `feat(frontend): add mock memory organizer controls` with `Task-Id: Y03`.
- [ ] Fast-forward merge to `master`, rerun post-merge tests/build/diff, archive
  separately, advance the continuation from 37/43 to 38/43 with N01 next, record
  the journal separately, push accumulated commits, and delete the feature branch.

## Expected Files

- `src/domain/memoryOrganizer.ts` and tests
- `src/contracts/MemoryOrganizerService.ts`
- `src/mocks/fixtures/memoryOrganizerFixtures.ts` and tests
- `src/mocks/MockMemoryStore.ts` and tests
- `src/services/MockMemoryOrganizerService.ts` and tests
- `src/features/memory/MemoryOrganizerController.ts` and tests
- `src/features/memory/useMemoryOrganizerState.ts` and tests
- `src/features/memory/MemoryOrganizerView.tsx` and tests
- Memory workspace composition, AppShell, and service composition
- task-local research and verification evidence

## Rollback Points

- Domain/fixture validation lands before store transactions.
- Store/service behavior passes before React wiring.
- Browse and mutation ports remain independently usable throughout.
- Reset restores one deterministic shared fixture generation.
- The final rollback unit is the single Y03 feature commit.
