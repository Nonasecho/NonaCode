# Final public-surface coverage, hardcoding, and desktop acceptance

## Goal

Deliver the I01 Phase-I governance acceptance for the approved 43-task roadmap:
record the canonical capability coverage matrix, re-run the no-hardcoding gate and
the complete cross-functional quality suite, and capture desktop integration
evidence across the full Mock product surface. I01 is verification-only; it adds
no business implementation. Any defect discovered is filed back to its feature
task/branch, not patched inside this integration commit.

## Background

- The approved roadmap lists I01 as `Final public-surface coverage, hardcoding,
  and desktop acceptance`, depending on all included feature tasks.
- The canonical capability inventory (`liveagent-capability-inventory.md`)
  defines the public surface, the original-implementation boundary, the
  business-hardcoding boundary, and the coverage completion definition.
- All 42 preceding atomic tasks (G01-G03, F01-F06, W01-W04, C01-C07,
  A01-A07, T01-T03, M01-M02, K01-K03, Y01-Y03, N01-N02, S01, S02) are
  fast-forward merged to `master` with their final feature commits, archives,
  and continuation updates recorded.
- `T04`, `R01`, and `R02` remain permanently excluded by the user and must not
  appear as coverage gaps.

## Requirements

### I01-R1: Capability coverage matrix

- Produce `coverage-matrix.md` mapping every LiveAgent-referenced public
  capability domain to its NonaCode typed contract, deterministic Mock
  service, feature view, settings surface (where applicable), and owning
  roadmap task(s).
- Every included capability is marked `covered`; `T04`, `R01`, `R02` are marked
  `excluded` with the user scope revision reason.
- The matrix records the coverage completion definition evidence: domain
  contract, deterministic Mock adapter/fixture/scenario, UI free of direct
  Tauri/database/static-array coupling, state coverage (happy/empty/loading/
  error/retry/race/late-result as applicable), component-test verification,
  independent Mock contract test, adapter replaceability, and original
  implementation.

### I01-R2: No-hardcoding gate

- `pnpm check:hardcoding` passes with the established baseline and zero new
  or stale findings.
- The single baseline finding is documented and unchanged.

### I01-R3: Cross-functional quality suite

- Both existing TypeScript configurations pass (`tsc --noEmit` and
  `tsconfig.node.json`).
- Full Vitest suite passes at the post-S02 count (192 files / 1211 tests).
- Production build passes.
- Mock-backed Tauri debug no-bundle passes.
- `python ./.trellis/scripts/task.py validate` passes for I01.
- `git diff --check` is clean.

### I01-R4: Desktop integration evidence

- Fresh system Chrome at exact 1440x900 and 1024x768 viewports exercises the
  complete surface: AppShell navigation across every primary view and every
  Settings section, with zero root horizontal overflow, zero overlapping/
  unnamed/overflowing controls, and zero application errors.
- The cross-surface sweep covers at least one representative interaction per
  included capability domain and confirms navigation retention and the
  Mock/session-only/no-execution boundary where applicable.

### I01-R5: Governance closure

- One final squashed feature commit on `test/frontend-mock-surface-acceptance`
  with the `Task-Id: I01` trailer and `test(frontend): verify complete mock
  product surface` message, fast-forward merged to `master`.
- Archive the I01 task, update the continuation handoff to 43/43 complete, and
  record a journal session.

## Acceptance Criteria

- [ ] `coverage-matrix.md` records every public capability domain as covered
  or user-excluded with contract, Mock service, view, settings surface, and
  owning task(s).
- [ ] `pnpm check:hardcoding`, both TypeScript checks, full Vitest, production
  build, Mock-backed Tauri debug no-bundle, task validation, and
  `git diff --check` pass.
- [ ] Fresh-browser desktop geometry passes at 1440x900 and 1024x768 with zero
  overflow/overlap/errors across the complete surface.
- [ ] The single squashed I01 commit is fast-forward merged to `master`,
  archived, and recorded in the continuation and journal.
- [ ] No business implementation, Rust command, IPC DTO, database schema, or
  dependency is added by I01.

## Out of Scope

- Any new feature, capability, view, settings section, contract, Mock service,
  or test beyond recording the matrix and re-running gates.
- Reopening or patching a feature defect inside I01; such work returns to its
  feature task/branch.
- SSH/SFTP, Gateway, or Remote WebUI surfaces (permanently user-excluded).
