# Y02 Implementation Plan

## 1. Planning And Baseline

- [x] Run task/diff validation against the converged planning artifacts.
- [x] Capture the pre-implementation focused Memory and AppShell test baseline (7 files / 42 tests; AppShell Memory 1 test).
- [x] Load `trellis-before-dev` and the routed frontend specs before code changes.
- [x] Read every exact source file to be edited; use adjacent MCP/Skills patterns only as reference.

## 2. Domain And Fixtures

- [x] Add review status, entry revision, store-wide catalog revision, revision-bearing browse cursors, mutation relation references, typed operation inputs/results, clone helpers, and validators to `src/domain/memory.ts`.
- [x] Reject daily create, mutable identity fields, invalid evidence, duplicate/self/cross-workspace relations, stale revisions, and malformed results at the appropriate boundary.
- [x] Extend fixtures with deterministic revisions/review states and at least one unreviewed entry while preserving Y01 search/filter/relation coverage.
- [x] Expand domain/fixture tests for valid and invalid mutation shapes.

## 3. Store And Services

- [x] Extend `MockMemoryStore` with catalog revision, generation-safe create/update/delete/accept transactions, membership/target locks, rollback, reset invalidation, cloning, and whole-state validation.
- [x] Canonicalize authored relation slugs and preserve missing inbound traces during delete, including revision bumps for affected sources.
- [x] Add `MemoryMutationService` without expanding `MemoryBrowserService`.
- [x] Add `MockMemoryMutationService` with deterministic logging, injected delay/failure, generation checks, rollback, and detached results.
- [x] Compose browser and mutation services over the same store and verify reset consistency.
- [x] Add store/service tests for success, validation, globally duplicate slugs, stale catalog/cursor/entry revisions, duplicate locks, atomic failure, reset during delay, hidden-workspace inbound relation conversion without leakage, relation integrity, and detached cloning.

## 4. Controllers And State

- [x] Add a mutation controller that validates boundary inputs/results and supports cancellation-safe use from the hook.
- [x] Extend `useMemoryBrowserState` with legal actions, pending tokens, mutation errors, success feedback, draft reset version, delete confirmation, exact accept/delete retries, and canonical browse/read reconciliation.
- [x] Keep authored create/update drafts component-local and mounted across temporary navigation; preserve them on failure and never silently replay content-bearing input.
- [x] Suppress stale mutation/reconciliation projection after workspace/service replacement, reset, cancellation, or unmount; document that UI cancellation does not revoke an already accepted service mutation.
- [x] Add controller/hook tests covering successful flows, projection cancellation, recoverable versus terminal failures, exact retry invalidation, stale revisions, concurrent intents, retained data, and selection behavior under filters.

## 5. View And Composition

- [x] Replace the read-only header state with legal create/edit/delete/accept commands.
- [x] Build a labelled keyboard-accessible create/edit dialog with immutable identity in edit mode, confidence/source quote/reasoning fields, aliases, and conflict target selection.
- [x] Show review status, mutation pending/error/success states, missing relation traces, and exact retry affordances.
- [x] Keep listbox navigation, search, filters, pagination, evidence display, and available relation navigation working.
- [x] Wire mutation service and confirmation port through app service composition and AppShell.
- [x] Add view/AppShell tests for create/edit/conflict, accept, delete confirm/cancel, failure/retry, accessibility semantics, and Y01 regressions.

## 6. Focused And Full Gates

- [x] Focused Memory tests:
  - `pnpm test --run src/domain/memory.test.ts src/mocks/MockMemoryStore.test.ts src/services/MockMemoryBrowserService.test.ts src/services/MockMemoryMutationService.test.ts src/features/memory/MemoryBrowserController.test.ts src/features/memory/MemoryMutationController.test.ts src/features/memory/useMemoryBrowserState.test.tsx src/features/memory/MemoryBrowserView.test.tsx`
- [x] Focused AppShell Memory integration:
  - `pnpm test --run src/app/AppShell.test.tsx -t Memory`
- [x] Hardcoding guard: `pnpm check:hardcoding`
- [x] TypeScript: `pnpm exec tsc --noEmit --pretty false`
- [x] Node TypeScript: `pnpm exec tsc -p tsconfig.node.json --noEmit --pretty false`
- [x] Full tests: `pnpm test --run`
- [x] Production build: `pnpm build`
- [x] Diff hygiene: `git diff --check`
- [x] Task validation: `python ./.trellis/scripts/task.py validate 07-22-mock-memory-mutation-ui`
- [x] Tauri debug shell: `pnpm tauri build --debug --no-bundle`
- [x] Record exact command results under `research/quality-gates.md`.

## 7. Browser Verification

- [x] Start the local frontend on an unused port and use a fresh Chrome context.
- [x] At 1440x900, exercise product-triggerable create, edit/conflict add/remove, accept, confirmed delete, filters, pagination, and relation navigation; cover delete cancellation and injected failure/retry in focused tests because they have no browser-only trigger.
- [x] At 1024x768, repeat the highest-risk form/detail flows and verify wrapping, focus, dialog sizing, and stable controls.
- [x] Confirm no horizontal overflow, incoherent overlap, clipping, blank content, console errors, or failed requests.
- [x] Save screenshots plus `research/browser-verification.md` and structured evidence.

## 8. Review And Delivery

- [x] Run an independent read-only implementation review and verify only cited findings in the main session.
- [x] Apply the PRD acceptance matrix to code/tests/browser evidence.
- [x] Produce exactly one feature commit: `feat(frontend): add mock memory mutation flows` with trailer `Task-Id: Y02`.
- [x] Fast-forward merge to clean `master`, rerun post-merge full tests/build/diff validation, and archive the task in a separate task commit.
- [x] Update the parent continuation handoff from 36/43 to 37/43 with Y03 next, record the developer journal separately, push `master`, and delete the feature branch.

## Expected Files

- `src/domain/memory.ts` and tests
- `src/contracts/MemoryMutationService.ts`
- `src/mocks/fixtures/memoryFixtures.ts`
- `src/mocks/MockMemoryStore.ts` and tests
- `src/services/MockMemoryMutationService.ts` and tests
- `src/features/memory/MemoryMutationController.ts` and tests
- `src/features/memory/useMemoryBrowserState.ts` and tests
- `src/features/memory/MemoryBrowserView.tsx` and tests
- `src/app/createAppServices.ts`
- `src/app/AppShell.tsx` and focused integration tests
- task-local research evidence and planning artifacts

## Rollback Points

- Store/domain changes are validated before UI wiring; failures can be isolated before composition changes.
- Browser service remains independently usable throughout implementation.
- Runtime reset reloads fixtures and invalidates delayed operations.
- The final implementation is one feature commit and can be reverted atomically.
