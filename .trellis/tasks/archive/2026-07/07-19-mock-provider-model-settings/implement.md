# Implement: Mock Provider and Model Settings

## Branch and Dependencies

- Branch: `feat/mock-provider-model-settings`
- Base: latest clean `master` containing F03, F06, C04-C07, and A01-A03
- Roadmap ID: A04
- Dependencies: F03 and F06 are ff-only merged; the current master also contains the completed Composer and Pipeline work this task must preserve.
- Final feature commit:

  ```text
  feat(frontend): add mock provider and model settings

  Task-Id: A04
  ```

- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Create the feature branch from the latest clean `master` and run the baseline hardcoding, focused test, full test, and build gates.
- [x] Add Provider/Model settings domain DTOs, bounds, mutation/import discriminated unions, clone helpers, complete snapshot/preview validation, and presentation helpers.
- [x] Add the replaceable settings service contract and fixture-owned Provider/Model/import examples; keep every business collection outside React/controller code.
- [x] Implement `MockProviderModelStore` with canonical revisioned state, one exhaustive mutation dispatcher, default-Model normalization, credential status-only handling, opaque import previews, atomic apply/no-op, reset generation, detached reads, and instance isolation.
- [x] Implement `MockProviderModelSettingsService` with ScenarioRuntime operation keys/delays/errors/events and secret-free error/event behavior.
- [x] Add domain, fixture, store, and service tests before React integration, including stale/invalid atomic rejection, credential leakage probes, import conflicts, reset during delay, and detached-instance assertions.
- [x] Replace the production Composer model fixture source with the shared store projection; inject the same store into settings, `MockChatComposerService`, `MockChatTurnQueueService`, and `MockChatStreamingService`; make direct-send, queue, and streaming validation consume the current catalog.
- [x] Add Composer/Turn Queue/Streaming/createAppServices tests for enabled catalog projection, default fallback, disabled/removed model rejection, shared instance behavior, and unchanged cwd/mode/attachment/message/FIFO flows.
- [x] Add `ProviderModelSettingsController` with independent read/mutation/preview/apply epochs, current-output validation, stale success/failure suppression, reset invalidation, and secret-free retry semantics.
- [x] Add controller tests for malformed service output, rapid replacement, navigation/reset races, stale previews/revisions, and current error ownership.
- [x] Extend `AppView` and `AppHeader` settings navigation, then add AppShell settings load/mutation/import state and Composer refresh revision without disturbing other feature epochs.
- [x] Build the accessible Provider/Model settings view: Provider rail, Provider/Base URL editor, Model editor/default controls, credential status/set/clear form, import editor/preview/apply, loading/empty/error/retry/pending/no-op states, and Mock boundary copy.
- [x] Add component and AppShell tests for all workflows, settings navigation, right-sidebar/composer exclusion, return-state behavior, secret removal from DOM, model propagation with draft preservation, and stale navigation isolation.
- [x] Add `.trellis/spec/frontend/provider-model-settings-contract.md` and synchronize frontend index, directory, component, state, type-safety, and Chat Composer contracts.
- [x] Run focused A04/Composer/AppShell tests and `pnpm check:hardcoding`; remove every new/stale finding without adding a routine feature baseline.
- [x] Run full Vitest, production build, diff/task validation, 1440x900/1024x768 real-browser captures/measurements, and Mock-backed Tauri debug build; fix every failure.
- [x] Review the final diff for A04-only scope and confirm no raw secret, package/lock/Rust/IPC/network/keychain/filesystem work, A05 Agent, A06 Stage workflow, A07 execution policy, or unrelated feature entered the branch.

## Risk and Rollback Points

- The current Composer and Streaming services independently rebuild static model configuration. Update every production consumer and test double together so settings cannot create a split-brain catalog.
- A transient credential input is unusually sensitive even in Mock code. Never put it into generic mutation cloning, retry state, ScenarioRuntime events, AppError context, snapshots, notifications, or test snapshots.
- Import crosses an untyped JSON boundary. Keep parsing, normalization, duplicate detection, redaction, and schema ownership in one domain/store boundary rather than React.
- Provider/Model mutations affect the active Composer. Preserve scoped draft/context behavior and ensure unavailable cached Models fall back deterministically without clearing text.
- AppShell already coordinates many feature epochs. Keep settings read/mutation/import epochs independent and prevent navigation from leaking stale results or loading flags.
- Import apply and ordinary mutations must commit complete snapshots atomically. Partial Provider/Model/default updates can leave Composer with no valid Model.
- Rollback is the single A04 feature commit; no migration, backend data, real credential, or external Provider state exists.

## Test Gate

```powershell
pnpm vitest run src/domain/providerModelSettings.test.ts src/mocks/MockProviderModelStore.test.ts src/services/MockProviderModelSettingsService.test.ts src/services/MockChatComposerService.test.ts src/services/MockChatTurnQueueService.test.ts src/services/MockChatStreamingService.test.ts src/features/provider-settings src/app/createAppServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate .trellis/tasks/07-19-mock-provider-model-settings
pnpm tauri build --debug --no-bundle
```

Visual checks: real Chrome at 1440x900 and 1024x768 for loading, long Provider/Model values, configured/missing/needs-attention credentials, Provider/Model mutation, import preview/conflict/error/no-op/apply, and service failure/retry. Assert document/body horizontal overflow `0`, bounded local scrolling, no header/sidebar overlap, and no Composer/Pipeline right sidebar while settings is active.

Verification evidence:

- Focused A04/Composer/AppShell verification passed `11` test files / `120` tests. Full Vitest passed `72` files / `491` tests.
- `pnpm check:hardcoding` remained at `4` baselined findings with `0` new and `0` stale; production build, `git diff --check`, task validation, and `pnpm tauri build --debug --no-bundle` passed.
- After `ff-only` merge to `master`, the full `72` files / `491` tests and production build passed again.
- Real Chrome CDP captured the settings surface with long Provider fields at 1440x900 and import conflict/error plus a real last-enabled-Model mutation failure/retry state at 1024x768. Every measurement reported root/body horizontal overflow `0`, no Header/left-sidebar overlap, no viewport-right overflow, and no Composer or Pipeline sidebar in settings; the mutation retry action remained visible.
- At 1440x900 the settings detail used local scrolling (`770 px` content in a `699 px` pane). At 1024x768 the detail/import panes scrolled locally (`806/676 px` content in `567/542 px` panes for the conflict state) while all actions remained reachable.

## Commit and Merge Plan

1. Keep A04 implementation, tests, task artifacts, and required frontend spec updates on `feat/mock-provider-model-settings`.
2. After final gates, leave exactly one feature commit relative to `master` with the roadmap message and `Task-Id: A04` trailer.
3. Use `git merge --ff-only feat/mock-provider-model-settings` from clean `master`.
4. Run master regression, archive A04 in a separate task bookkeeping commit, record the journal separately, and delete the local feature branch.
