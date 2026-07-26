# Quality Guidelines

> Code quality standards for NonaCode frontend development.

---

## Overview

Quality is enforced by four pillars: (1) a **custom AST-based hardcoding guard** that forbids hardcoded domain/business data from leaking into UI and mock-adapter layers; (2) a **security capability gate** that default-denies unreviewed Tauri permissions/plugins/routes; (3) **colocated test files** at every layer with a deterministic mock scenario runtime; (4) **strict TypeScript** (`tsc --noEmit`). The build runs the two guards and strict type checks before `vite build`; tests remain a separate required command.

---

## Required Patterns

1. **Layered, contract-driven architecture** — dependencies flow one direction: `contracts → domain → services/adapters → features → app`. See [directory-structure](./directory-structure.md).
2. **Colocated tests** — every `.ts`/`.tsx` source has a `*.test.ts`/`*.test.tsx` sibling in the same directory.
3. **Feature triad** — `Controller.ts` + `View.tsx` + `use*State.ts`, each with a `.test` sibling.
4. **Domain logic is pure** — no I/O, no React, lives in `src/domain/` with validators + cloners.
5. **Service contracts** — every new service method is added to `contracts/<X>Service.ts` AND both `Mock*Service` and `Tauri*Service`.
6. **Mock data from fixtures** — `mocks/fixtures/` + `ScenarioRuntime` for time/IDs/delays. No `Date.now()`/`Math.random()`/`setTimeout` in mock code.
7. **Tauri access only** in `src/services/Tauri*.ts`, `src/{platform,adapters}/tauri/**`, or another explicitly approved platform adapter; IPC DTOs mapped to camelCase via `expect*` validators that throw `AppError('IPC_ERROR')`.
8. **Capability flags** on every service snapshot declare execution model (`'simulated'`/`'unavailable'`/`'disabled'`) — verified by the contract test.
9. **Errors** use `AppError` with typed codes; never leak private payloads into user-facing messages.
10. **Commit message** follows `type(scope): description` (see `.gitmessage`).

---

## Forbidden Patterns

Enforced by `scripts/frontend-hardcoding-guard.mjs` (custom AST lint using the `typescript` compiler API). The build runs this guard and `scripts/security-capability-gate.mjs` before type-checking and Vite.

### Tauri / IPC boundary

- **`tauri-import-outside-platform-boundary`** — `@tauri-apps/*` imports only allowed in `src/services/Tauri*.ts` or `src/{platform,adapters}/tauri/**`. Rejected in `.tsx`, `src/components/`, `src/features/`. (Guard `:99`)
- **`invoke-call-in-ui`** — UI must not call `invoke()` directly (incl. `window.__TAURI__.core.invoke` and `globalThis.__TAURI__['invoke']`). UI calls typed feature APIs instead. (Guard `:432-434`)
- **`direct-browser-platform-call`** — `window.confirm/prompt/alert` forbidden in UI; must use an injectable `PlatformPort`.
- **`ipc-dto-import-in-ui`** — UI must not import IPC DTO modules.
- **`ipc-shaped-field-in-ui`** — `snake_case` identifiers accessed in UI source must be mapped to camelCase first. Covers property access, destructuring, binding elements, property assignments. (Guard `:334, 474-487`)

### Business data in UI

- **`business-collection-in-ui`** — Array/object literals in `src/features/`, `src/components/`, `src/App.tsx`, or any `.tsx` with a "business shape" (object literals with keys like `{providerId, modelId}`, `{id, role, content}`, `{id, label/title}`, `{name, path, kind}`, OR context name containing a domain token like `workspace`/`pipeline`/`cron`/`tool`/`memory`). Business data must come from typed catalogs or scenario fixtures. Visual-only token maps (Tailwind classes, CSS vars) are exempted via `isVisualTokenString` (Guard `:228-236`) and `isReactHookDependencyArray` (`:195-213`). (Guard `:466-472`)
- **`business-object-in-mock`** — Mock adapters (`Mock*Service.ts`) must load business objects from typed fixtures, not inline them. Fixtures in `src/mocks/fixtures/` and `src/mocks/scenarios/` are exempt.
- **`action-prompt-literal-in-ui`** — Action prompts (≥12 chars) passed to `onCreateTask`/`createPipelineFromPrompt` must come from a typed quick-action catalog.
- **`workflow-mapping-in-ui`** — `case` clauses or binary comparisons against workflow values (`created/dispatched/running/completed/failed/cancelled/intake/design/coding/review`) belong in typed status/stage catalogs, not UI switch statements.

### Network / paths / identifiers in UI

- **`network-literal-in-ui`** / **`network-context-literal-in-ui`** / **`network-config-literal`** — URLs, `localhost/127.0.0.1/0.0.0.0`, and `host/port/url` context literals forbidden in UI; config files must have a single config source. Numeric `port` in `vite.config.ts` is flagged.
- **`absolute-path-in-ui`** — workspace/file paths (`D:\…`, `/home/…`, `/Users/…`, `/workspace/…`) and `cwd/workspacePath/directory/filePath/path` context literals forbidden in UI; must come from feature context or fixtures.
- **`fixed-branch-in-ui`** — `master/main/develop/development` literals or any `branch` context literal forbidden in UI.
- **`device-identifier-in-ui`** — MAC addresses and `WV####` watermarks forbidden in UI.

### Mock runtime determinism

- **`nondeterministic-mock-runtime`** — in mock adapters/fixtures/scenarios, `Date.now()`, `new Date()` (no args), `Math.random`, `crypto.randomUUID`, `performance.now`, `setTimeout`, `setInterval` are forbidden; time/IDs/delays must come from `ScenarioRuntime`. (Guard `:445-464`)

---

## How the Baseline Works

`scripts/frontend-hardcoding-baseline.json` is a versioned allowlist of accepted findings that **cannot be removed without an owner task**. Each entry requires `rule`, `file`, `ownerTask`, `removalCondition`, and `matches: [{fingerprint, occurrence}]`. The guard computes a sha256-derived 16-char `fingerprint` per match (`:42`) and an `occurrence` counter, then `evaluateFindings` (`:610`) reports:

- **`newFindings`** — not in baseline → **fail**.
- **`staleEntries`** — baseline entry no longer found → **also fail** (the baseline can only shrink).

So removing a baselined violation without cleaning it from the baseline is a failure. The single current entry (`:4-15`) is a `network-config-literal` in `src-tauri/tauri.conf.json` owned by task F05. `--print-baseline` regenerates a suggested baseline with `ownerTask`/`removalCondition` auto-assigned via `suggestedOwner` (`:583-596`).

---

## Required Commands

From `package.json:6-13`:

| Command | Purpose |
|---------|---------|
| `pnpm check:hardcoding` | Run the AST hardcoding guard (`node scripts/frontend-hardcoding-guard.mjs`) |
| `pnpm check:security` | Run the Tauri security/capability allowlist gate (`node scripts/security-capability-gate.mjs`) |
| `pnpm build` | `pnpm check:hardcoding && pnpm check:security && tsc --noEmit && tsc --noEmit -p tsconfig.node.json && vite build` |
| `pnpm test` | `vitest` (watch mode; CI uses `pnpm test --run` per `.gitmessage`) |
| `pnpm dev` / `pnpm preview` / `pnpm tauri` | Dev server / preview / Tauri build |

`vitest.config.ts:6-13` sets jsdom, setup file `src/test/setup.ts`, and `clearMocks/mockReset/restoreMocks: true`, `maxWorkers: 2`.

---

## Testing Requirements

### Conventions

- **Colocation** — `*.test.ts(x)` next to source (universal).
- **Style** — `describe('<Unit>', () => { it('…', async () => { ... }) })`. Imports `{ describe, expect, it, vi }` from `vitest`; RTL for components: `{ render, screen, fireEvent, waitFor, within }` from `@testing-library/react`.
- **AAA pattern** — Arrange (build fixture/stub), Act (call), Assert. Example `features/cron/CronTaskController.test.ts:17-31`: build `immediateRuntime()` + `MockCronTaskStore` + `CronTaskController`, call `load()`, assert length + detachment + revision.
- **Fixtures** — `mocks/fixtures/<area>Fixtures.ts` exports `create<Area>Fixture(reference?)` returning a validated, detached snapshot. Fixture files have their own `.test.ts`. (`mocks/fixtures/cronTaskFixtures.ts:11-80`).
- **Mock stores** — `Mock*Store` classes hold state, expose `read()` returning detached clones, and `begin*/complete*/rollback*` transaction methods. Tested directly.
- **Scenario runtime** — `ScenarioRuntime` injects deterministic `now()`/`isoNow()`/`nextId(prefix)`/`delay()`/`injectError`/`clearError`/`logEvent`. Tests stub `delay` to resolve immediately (`CronTaskController.test.ts:122-126`). Contract test uses `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync` (`MockServices.contract.test.ts:18-26`).
- **Hook tests** — `renderHook` with a `Harness` component capturing `use*State(...)` output into a `box.current` ref; `act()` for async mutations, `waitFor` for async resolution. (`features/cron/useCronTaskState.test.tsx:16-32, 197-205`).
- **View tests** — build a `cronState(overrides)` factory with `vi.fn()` callbacks (`CronTaskView.test.tsx:228-254`), render `<CronTaskView state={state} />`, fire events, assert callbacks called with `expect.objectContaining(...)`. Use `rerender` to cover loading/empty/error/retained states in one `it`.
- **Mapper tests** — feed snake_case payloads, assert camelCase output + `AppError('IPC_ERROR')` on invalid nested fields (`adapters/tauri/mappers/healthMapper.test.ts:58-70`).

### What is tested at each layer

| Layer | File pattern | Covers |
|-------|--------------|--------|
| Domain unit | `domain/*.test.ts` | pure logic: validators, factories, cloners, projections |
| Store unit | `mocks/Mock*Store.test.ts` | transaction semantics: revisions, staleness, exhaustion, rollback, atomic run+remaining-run, handoff idempotency |
| Mock service | `services/Mock*.test.ts` | per-service behavior with the scenario runtime |
| Service contract | `MockServices.contract.test.ts` | cross-cutting: camelCase output, NO snake_case wire fields, capability flags, error injection, sequential IDs, clean reset |
| Controller | `features/*/Controller.test.ts` | cancellation epochs, detached results, IPC-error rejection on malformed output, cloned inputs, same-target replacement |
| View render | `features/*.test.tsx` | form authoring, callback routing, loading/error/empty/retained states, a11y roles |
| Hook state | `features/use*.test.tsx` | load gating by `active`, retained data on refresh error, retry semantics, draft reset on service replacement, confirmation cancellation |
| Mapper | `adapters/tauri/mappers/*.test.ts` | snake_case→camelCase mapping + validation errors |
| Hardcoding guard meta | `src/test/hardcoding-guard.test.ts` | spawns the guard against temp repos to verify each rule + baseline accept/stale/duplicate behavior |

> **AI reviewer false-positive rule** (from `.trellis/spec/guides/index.md:54-66`): Every CRITICAL/WARNING finding must be verified against the actual code before prioritizing. Budget ~35% false-positive rate. Common patterns: trust-boundary confusion (treating internal manifests as untrusted input), ignoring design comments, variable misreading, tautological tests ("delete the feature, does the test still pass?").

---

## Commit Conventions

`.gitmessage` — format `type(scope): description`.

- **Types**: `feat | fix | test | docs | chore | refactor`
- **Scopes** (optional): `frontend | backend | db | workspace | pipeline`
- **Pre-commit checklist** (in Chinese):
  - □ 功能完整且可独立测试 (feature complete and independently testable)
  - □ 测试通过 (`pnpm test --run && pnpm build`)
  - □ 无已知缺陷 (no known defects)
  - □ 如在功能分支，允许多次提交 (multiple commits allowed on feature branches)
  - □ 合入主分支前会压缩为单一提交 (squashed to single commit before merging to main)

---

## Code Review Checklist

Inferred from guard + tests + guides — reviewers should check:

1. Hardcoding guard passes (`pnpm check:hardcoding`): no new findings, no stale baseline entries.
2. Security capability gate passes (`pnpm check:security`): no unreviewed Tauri permission/plugin/route or high-risk service implementation.
3. `tsc --noEmit` (and `-p tsconfig.node.json`) passes with `strict`.
4. `pnpm test --run` passes; new code has colocated `.test.ts(x)` siblings.
5. Domain logic is pure (no I/O, no React) and lives in `src/domain/` with validators + cloners.
6. New service methods are added to the `contracts/<X>Service.ts` interface AND to both `Mock*Service` and `Tauri*Service`.
7. Mock data comes from `mocks/fixtures/` and uses `ScenarioRuntime` for time/IDs/delays — no `Date.now()`/`Math.random()`/`setTimeout` in mock code.
8. Tauri access only in `src/services/Tauri*.ts`, `src/{platform,adapters}/tauri/**`, or another explicitly approved platform adapter; IPC DTOs mapped to camelCase domain types via `expect*` validators that throw `AppError('IPC_ERROR')`.
9. Feature module follows `Controller.ts` + `View.tsx` + `use*State.ts` with `.test` siblings.
10. UI contains no business collections, branch/path/URL literals, or snake_case field access.
11. Capability flags on every service snapshot declare execution model — verified by the contract test.
12. Errors use `AppError` with typed codes and never leak private payloads into user-facing messages.
13. Commit message follows `type(scope): description` and the pre-commit checklist in `.gitmessage`.
