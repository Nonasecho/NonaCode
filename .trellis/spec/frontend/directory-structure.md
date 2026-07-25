# Directory Structure

> How frontend code is organized in NonaCode (React 19 + TypeScript + Tauri 2 desktop app).

---

## Overview

The frontend is a strict **layered, contract-driven** architecture. Dependencies flow one direction:

```
contracts (ports) → domain (pure logic) → services/adapters (impls) → features (UI) → app (composition)
```

UI never touches Tauri IPC or snake_case DTOs directly. Every feature is a self-contained module with a Controller + View + `use*State` hook triad and colocated tests.

---

## Directory Layout

```
src/
├── contracts/      # Service port interfaces (one file per feature). Pure types, no impl.
├── domain/         # Pure domain logic: entities, validators, cloners, presentations. No I/O, no React.
├── services/       # Contract implementations: Mock*Service (browser/test) + Tauri*Service (prod IPC)
├── adapters/tauri/ # Tauri boundary: ipc/ (raw invoke), mappers/ (snake_case → camelCase + validation)
├── features/       # Feature modules, each in features/<name>/ — Controller.ts + View.tsx + use*State.ts
├── app/            # Composition root: AppShell.tsx, createAppServices.ts, runtimeConfig.ts
├── components/      # Shared presentational components (AppHeader, Sidebar, RightSidebar, common.tsx)
├── shared/          # Cross-feature state contracts (*State.ts interfaces), shared types, markdown renderers
├── mocks/           # Mock infra: Mock*Store.ts, fixtures/*.ts, scenarioRuntime.ts
├── test/            # Test support: setup.ts, time.ts, hardcoding-guard.test.ts
├── App.tsx          # Root: builds config + services, renders <AppShell>
└── main.tsx         # Vite entry
src-tauri/src/       # Rust backend: commands/, db/migrations/, services/
```

### Top-level directory purposes

| Directory | Responsibility | Example |
|-----------|----------------|---------|
| `contracts/` | TypeScript interfaces declaring feature service APIs. ~40 files. Methods return `Promise<T>` of domain types. | `contracts/CronTaskService.ts:11-19` |
| `domain/` | Pure logic: entity types, factory functions, validators, cloners, presentation helpers. ~60 files, each with `.test.ts` sibling. No I/O, no React. | `domain/cronTask.ts`, `domain/cronTaskPresentation.ts` |
| `services/` | Implementations of contracts. `Mock*Service` (browser/test) and `Tauri*Service` (production). Composition root selects per-feature. | `services/MockCronTaskService.ts:28`, `services/TauriWorkspaceService.ts:11` |
| `adapters/tauri/` | Tauri-specific boundary. `ipc/` = raw `invoke` wrappers; `mappers/` = snake_case DTO → camelCase domain + validation that throws `AppError('IPC_ERROR')`. | `adapters/tauri/mappers/validation.ts:5-72` |
| `features/` | Feature modules, each self-contained in `features/<name>/`. ~30 dirs. Internal: `Controller.ts`, `View.tsx`, optional `use*State.ts`, each with `.test` sibling. | `features/cron/` |
| `app/` | Application shell + composition root. `createAppServices.ts` selects Mock vs Tauri per-feature via `RuntimeConfig.features`. | `app/createAppServices.ts:142-312` |
| `components/` | Shared presentational components reused across features. | `components/common.tsx`, `components/Sidebar.tsx` |
| `shared/` | Cross-feature view-model contracts (`*State.ts` interfaces), `types.ts` (`AppError`), `markdown/` renderers. | `shared/cronTaskState.ts:16-39`, `shared/types.ts:7-51` |
| `mocks/` | Mock infrastructure: `Mock*Store.ts` (stateful stores), `fixtures/*.ts` (deterministic typed data), `scenarioRuntime.ts` (deterministic clock/ID/delay). | `mocks/scenarioRuntime.ts:21-90` |
| `test/` | Test support: RTL setup, fixed test clock, hardcoding-guard meta-test. | `test/setup.ts:5-9`, `test/time.ts:3` |

---

## Feature-Module Internal Pattern

Every `features/<name>/` follows the **Controller + View + `use*State` triad** (confirmed for `cron/`, `agent-settings/`, `clawhub/`, `memory/`, `mcp-management/`, `terminal-jobs/`, etc.):

```
src/features/cron/
├── CronTaskController.ts          + CronTaskController.test.ts
├── CronTaskView.tsx               + CronTaskView.test.tsx
└── useCronTaskState.ts            + useCronTaskState.test.tsx
```

- **`*Controller.ts`** — plain class wrapping a service contract. Owns cancellation epochs, validates service results with domain validators, returns detached/cloned snapshots. No React. Example: `features/cron/CronTaskController.ts:26-32`.
- **`use*State.ts`** — the React hook. Instantiates the controller via `useMemo`, holds all React state, exposes a state+actions object typed by a `shared/*State.ts` interface. The ONLY consumer of the controller. Example: `features/cron/useCronTaskState.ts:26-43`.
- **`*View.tsx`** — pure presentational component consuming the `*State` object as a single prop. Example: `features/cron/CronTaskView.tsx:56-61`.

Variations: some features omit the hook (e.g. `chat/`, `pipeline/` have Controller + Panel only); some omit the controller (e.g. `settings/`, `tool-dock/`). The `use*State` form is used when stateful wiring is needed. `AppShell` wires the triad: `useCronTaskState(...)` → `<CronTaskView state={...} />` (`app/AppShell.tsx:464-480`).

---

## Colocated Tests Convention

Every `.ts`/`.tsx` source has a `*.test.ts`/`*.test.tsx` sibling in the **same directory**. This is universal — domain logic, mock stores, fixtures, controllers, views, and hooks all have colocated tests:

- `domain/cronTask.ts` + `domain/cronTask.test.ts`
- `mocks/MockCronTaskStore.ts` + `mocks/MockCronTaskStore.test.ts`
- `mocks/fixtures/cronTaskFixtures.ts` + `mocks/fixtures/cronTaskFixtures.test.ts`
- `features/cron/CronTaskController.ts` + `.test.ts`

Vitest picks them up by glob (`vitest.config.ts` has no explicit `include`; defaults to `**/*.{test,spec}.*`). Known gap: `features/tool-dock/useToolDockState.ts` has no dedicated test — coverage comes indirectly through `ToolDockView.test.tsx`.

---

## Mocks Substructure

| Subdir/File | Purpose |
|-------------|---------|
| `mocks/Mock*Store.ts` | Stateful in-memory stores backing Mock services. Manage per-target transactions, enforce revision/staleness/exhaustion rules, return detached clones. |
| `services/Mock*Service.ts` | Wraps a store + `ScenarioRuntime`, adds async delays and error injection, implements the contract. (Note: lives in `src/services/`, not `src/mocks/`.) |
| `mocks/fixtures/*.ts` | Deterministic typed builders. `create<Area>Fixture(reference?)` returns a validated, cloned snapshot. Self-validate before returning. Example: `mocks/fixtures/cronTaskFixtures.ts:11-80`. |
| `mocks/scenarioRuntime.ts` | Deterministic runtime: `now()`, `isoNow()`, `nextId(prefix)`, `delay()`, `injectError/clearError/maybeThrow`, `logEvent/getEvents`, `reset/step`. Single source for time/IDs/delays. |

---

## Naming Conventions

- **Components / Controllers / Stores / Services / Fixtures**: PascalCase — `CronTaskView.tsx`, `CronTaskController.ts`, `MockCronTaskStore.ts`, `TauriHealthService.ts`.
- **Hooks / shared state slices / config**: camelCase — `useCronTaskState.ts`, `cronTaskState.ts`, `runtimeConfig.ts`.
- **Feature directories**: kebab-case for multi-word dirs (`chat-composer`, `terminal-jobs`, `stage-workflow`, `mcp-management`); single-word or established compound names may stay PascalCase/compound (`chat`, `cron`, `memory`, `skills`).
- **Test siblings**: `<SourceName>.test.{ts,tsx}` exact match, same directory.
- **Fixture module files**: lowercase camel (`cronTaskFixtures.ts`) with PascalCase builder functions (`createCronTaskFixture`).
- **Rust modules** (src-tauri): snake_case (`workspace.rs`, `store.rs`); SQL migrations `NNN_name.sql` (`001_chathistory.sql`).
- **No barrel exports / `index.ts` files** — every consumer imports named exports directly from the source file (e.g. `app/AppShell.tsx:135-136`). Type re-exports within a hook file are the only exception (`features/skills/useSkillLibraryState.ts:47-51`).

---

## Module Organization — Adding a New Feature

1. Create `src/contracts/<Feature>Service.ts` — an `interface` with methods returning `Promise<DomainType>`.
2. Add domain types/logic in `src/domain/<feature>.ts` (+ `.test.ts`), and presentation in `<feature>Presentation.ts` if view models are needed.
3. Implement `src/services/Mock<Feature>Service.ts` (+ `.test.ts`) backed by a `src/mocks/Mock<Feature>Store.ts` (+ `.test.ts`) and a `src/mocks/fixtures/<feature>Fixtures.ts` (+ `.test.ts`). Add to `MockServices.contract.test.ts`.
4. Implement `src/services/Tauri<Feature>Service.ts` (+ `.test.ts`) using `adapters/tauri/ipc/` + `adapters/tauri/mappers/`.
5. Wire both into `src/app/createAppServices.ts` via `RuntimeConfig.features`.
6. Create the feature triad under `src/features/<feature-name>/`: `<Feature>Controller.ts`, `<Feature>View.tsx`, `use<Feature>State.ts` — each with a `.test` sibling.
7. Define the view-model contract in `src/shared/<feature>State.ts`.
8. Mount the triad in `src/app/AppShell.tsx`.

---

## Examples (well-organized reference modules)

- **`features/cron/`** — the canonical full triad (Controller + View + hook, all tested). Start here when unsure.
- **`features/memory/`** — multi-controller hook (`useMemoryBrowserState` drives both `MemoryBrowserController` and `MemoryMutationController`).
- **`features/tool-dock/`** — minimal hook variant (no Controller class, no service, pure reducer over a catalog).
- **`domain/cronTask.ts`** + **`domain/cronTaskPresentation.ts`** + **`domain/cronTaskForm.ts`** — the domain trio (entity / view-model / form).
