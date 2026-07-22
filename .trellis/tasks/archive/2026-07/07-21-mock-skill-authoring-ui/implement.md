# Implementation Plan: Mock Skill Authoring and Stage Bindings

## 1. Preconditions

- [x] Confirm clean latest `master` contains K01, K02, A06, and the continuation
  handoff commits.
- [x] Activate `feat/mock-skill-authoring-ui` through Trellis and load frontend
  specs with `trellis-before-dev` before code edits.

## 2. Domain and Fixtures

- [x] Extend Skill capability, authoring, validation, package artifact, delete,
  cloning, validation, correspondence, and merge contracts with focused tests.
- [x] Extend Stage stored/snapshot/mutation contracts with workspace `skillIds`,
  Skill catalog capture, availability projection, and focused tests.
- [x] Add deterministic Skill validation/package fixture data and Stage binding
  fixtures; test uniqueness, referential integrity, detached data, reset, and
  workspace isolation.

## 3. Stores and Services

- [x] Extend `MockSkillLibraryStore` membership/per-Skill transactions for
  create, validate, package, and delete while preserving K01/K02 semantics.
- [x] Extend `SkillLibraryService` and `MockSkillLibraryService` with logged,
  delayed, injected-error-aware, rollback-safe K03 operations.
- [x] Inject the canonical Skill store into Stage workflow projection/mutation;
  validate bindings and capture Skill revisions alongside provider revisions.
- [x] Add binding-reference inspection so deletion is blocked without silent
  cross-workspace cleanup.
- [x] Test cross-feature locks, stale revisions, reset, errors, rollback, and
  detached results.

## 4. Controller and React State

- [x] Add create/validate/package/delete epochs, correspondence checks, retries,
  confirmation cancellation, retained-data behavior, and service replacement to
  the Skill controller/state with tests.
- [x] Carry Skill catalog revision through Stage controller/AppShell mutations
  and keep workspace-switch/read/mutation cancellation behavior intact.
- [x] Update service composition and reset wiring so all consumers share one
  canonical Skill store and unrelated service state remains isolated.

## 5. UI

- [x] Add an accessible inline Skill authoring form reachable from header and
  empty states.
- [x] Add active validation report, simulated artifact, protected/bound deletion,
  and per-Stage binding controls to Skill detail.
- [x] Add bound Skill configuration/projection to the Stage editor without
  duplicating Skill ownership.
- [x] Preserve Library/ClawHub tabs, K01/K02 controls, keyboard behavior,
  loading/error/retry/live regions, stable dimensions, wrapping, and responsive
  master/detail layout.
- [x] Add component/AppShell tests for happy, empty, invalid, failure, retry,
  cancellation, stale, reset, workspace-isolated binding, and navigation flows.

## 6. Specs and Focused Validation

- [x] Add/update frontend executable contracts for Skill authoring and Stage
  binding, including Mock-only capability truthfulness and ownership rules.
- [x] Run focused K03 + K01/K02/A06 tests for domain, fixtures, stores, services,
  controller/state, views, composition, and AppShell.
- [x] Run `pnpm check:hardcoding` and resolve every new/stale finding.

## 7. Final Gates

- [x] `pnpm test --run`
- [x] `pnpm build`
- [x] `git diff --check`
- [x] `python ./.trellis/scripts/task.py validate 07-21-mock-skill-authoring-ui`
- [x] `pnpm tauri build --debug --no-bundle`
- [x] Fresh Chrome at 1440x900 and 1024x768 covering create, validation,
  package, delete protection/success, bindings, workspace isolation,
  error/retry/reset, keyboard/focus, and zero overflow/overlap.

## 8. Delivery

- [x] Record verification evidence under task research.
- [x] Squash K03 to one `feat(frontend): add mock skill authoring and bindings`
  commit with `Task-Id: K03`, ff-only merge to `master`, rerun post-merge
  regression, archive the task, update continuation count, and record the
  journal separately.
