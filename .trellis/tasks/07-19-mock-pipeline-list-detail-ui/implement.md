# Implement: Mock Pipeline List, Detail, and Stage Timeline

## Branch and Dependencies

- Branch: `feat/mock-pipeline-list-detail-ui`
- Base: latest clean `master` containing A01 and F06 plus C01-C07
- Roadmap ID: A02
- Dependencies: A01 and F06 are ff-only merged.
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Add typed Pipeline source/capability metadata and domain clone/validation/presentation helpers without changing A01 IPC DTO ownership.
- [x] Replace the empty Mock Pipeline store with fixture-owned workspace summaries/details covering multiple simultaneous Pipelines, ordered Stage histories, nullable fields, retries, and long summaries.
- [x] Add Mock reset/detached snapshot behavior and keep A01 create compatible by creating the matching detail record.
- [x] Extend `PipelineController` with an independent detail epoch, selected-target validation, ownership checks, cancellation/invalidation, and stale success/failure handling.
- [x] Add focused domain/service/controller tests before composing React state.
- [x] Extract the current right-sidebar Pipeline cards into a focused accessible master-detail surface with selected state, capability notice, detail loading/error/retry, close/reopen, and ordered Stage timeline.
- [x] Compose selected Pipeline/detail state in `AppShell`; preserve it across collapse/expand and compatible refresh, clear it on workspace switch/removal, and prevent stale detail writes.
- [x] Add component and AppShell tests for Mock parallel Pipelines, selection isolation, Tauri ledger-only/missing-field copy, list/detail failures, empty state, persistence, and workspace races.
- [x] Add `.trellis/spec/frontend/pipeline-list-detail-contract.md` and synchronize the frontend index plus Pipeline/state/component contracts.
- [x] Run focused Pipeline tests and `pnpm check:hardcoding`; remove every new/stale hardcoding finding.
- [x] Run `pnpm test --run`, `pnpm build`, `git diff --check`, and task validation; fix all failures on the feature branch.
- [x] Capture and inspect 1440x900 and 1024x768 Mock list/detail/timeline states, including long content; cover detail error/retry with component and AppShell tests; assert zero root overflow and no bottom-surface overlap.
- [x] Run Mock-backed Tauri desktop smoke and preserve existing Tauri ledger build/runtime behavior.
- [x] Review the final feature diff against A02 only; ensure no A03 lifecycle controls or unrelated feature files entered the branch.

## Risk and Rollback Points

- `src/app/AppShell.tsx` already coordinates many independent feature epochs. Keep Pipeline list/detail state isolated and verify workspace changes do not regress Chat scope recovery.
- `src/components/RightSidebar.tsx` owns both Pipeline and secondary tool surfaces. Preserve the 420 px/64 px shell contract and tool accessibility while extracting focused Pipeline components.
- `PipelineService` is implemented by Mock and Tauri adapters and used in test doubles. Any capability-contract change must update all implementations and fixtures atomically.
- Do not broaden A01 transport DTOs merely to enrich Mock UI. Fields unavailable from Tauri must remain nullable/unavailable and explicitly described as ledger-only.
- If the feature must be reverted, revert the single A02 feature commit; no migration or backend rollback is required.

## Test Gate

```powershell
pnpm vitest run src/features/pipeline src/services/MockServices.contract.test.ts src/services/TauriServices.test.ts src/app/AppShell.test.tsx
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate
pnpm tauri build --debug --no-bundle
```

Visual checks: Mock-backed desktop/browser at 1440x900 and 1024x768 for list, selected detail, long timeline, loading, empty, and detail-error states. Verify zero root horizontal overflow and no overlap with Chat composer, queue, context, or tool surfaces.

## Verification Results

- Focused Pipeline/AppShell suites: 52 tests passed before the final full gate.
- Final full gate: 50 files and 301 tests passed; hardcoding guard reported 4 existing baseline findings, 0 new, and 0 stale.
- `pnpm build`, `git diff --check`, and task validation passed.
- 1440x900 and 1024x768 browser captures showed 420 px sidebar width, selected detail with three ordered Stage entries, and root overflow `0`; detail error/retry is covered by component and AppShell tests.
- `pnpm tauri build --debug --no-bundle` produced `src-tauri/target/debug/nonacode.exe` without changing Rust commands or schema.

## Commit and Merge Plan

1. Keep all A02 implementation, tests, and required frontend spec updates on `feat/mock-pipeline-list-detail-ui`.
2. After the final gate, leave exactly one feature commit relative to `master`:

   ```text
   feat(frontend): add mock pipeline list and detail

   Task-Id: A02
   ```

3. Use `git merge --ff-only feat/mock-pipeline-list-detail-ui` from clean `master`.
4. Run the master minimum regression, archive the child in a separate task bookkeeping commit, record the journal in a separate journal commit, then delete the local feature branch.
