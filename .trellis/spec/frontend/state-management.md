# State Management

> How state is managed in NonaCode.

---

## Overview

**No external state library.** No Zustand, Redux, Jotai, Recoil, MobX, Valtio. No `createContext` Provider, no `useReducer`. State is managed exclusively with React primitives: `useState`, `useRef`, `useMemo`, `useCallback`, `useEffect`. The entire app is composed in a single root component that builds services and passes them as props:

```ts
// src/App.tsx:5-9
export default function App() {
  const config = createDefaultRuntimeConfig();
  const services = createAppServices(config);
  return <AppShell services={services} />;
}
```

There is **no URL state / no router** — no `react-router`, no `useSearchParams`, no `useNavigate`. Navigation is plain `useState<AppView>` in `AppShell` (`src/app/AppShell.tsx:191, 206` — `type AppView = 'workbench' | 'memory' | 'files' | 'git' | 'settings' | 'skills' | 'mcp'`).

---

## State Categories

Four tiers are clearly separated:

### 1. Domain state — pure TS modules (`src/domain/`)
Pure functions, no React, no singletons. Export types, validators, cloners, normalizers (e.g. `cronTaskFromDraft`, `cloneCronTaskSnapshot`). Reusable by tests, services, controllers, hooks, presentations.

### 2. Service-held state — mock stores (`src/services/`, `src/mocks/`)
- **Mock implementations** (`MockCronTaskService` at `services/MockCronTaskService.ts:28-33`) hold a `Mock*Store` + `ScenarioRuntimeLike`; the store mutates in-memory. Services are stateful classes.
- **Tauri implementations** (`services/TauriWorkspaceService.ts:11-42`) are stateless IPC wrappers that just `invoke<T>()` and map.
- Services return **Promises** (`Promise<CronTaskSnapshot>`, etc.), never observables. There is no streaming/observable pattern for shared state.

### 3. View state — React hooks (`src/features/<feature>/use*State.ts`)
The ONLY place React state actually lives. Each feature owns a hook. NOT Context-wrapped — `AppShell` calls all hooks directly and passes results down as props (`app/AppShell.tsx:446-516`).

### 4. Controllers — the hidden fourth tier (`src/features/<feature>/*Controller.ts`)
Plain classes held by `useMemo` in `AppShell`/hooks. They own cancellation epochs but **NOT domain state** (`features/cron/CronTaskController.ts:26-32`):

```ts
export class CronTaskController {
  private globalEpoch = 0;
  private loadEpoch = 0;
  private readonly taskEpochs = new Map<string, number>();
  constructor(private readonly service: CronTaskService) {}
}
```

They validate service results with domain validators and re-throw `AppError` (`CronTaskController.ts:64-66`).

---

## The `shared/*State.ts` Pattern

These are **plain TypeScript interface/type declarations only** — they do NOT hold state and export no implementations. They define the **view-model contract** for a feature: the fields + action callbacks a View needs. (`shared/cronTaskState.ts:16-39`):

```ts
export interface CronTaskState {
  snapshot: CronTaskSnapshot | null;
  selectedTaskId: string | null;
  loading: boolean;
  loadError: string | null;
  showingRetainedData: boolean;
  targetOperations: Readonly<Record<string, CronTaskTargetOperationState>>;
  refresh(): Promise<boolean>;
  selectTask(taskId: string): void;
  createTask(draft: CronTaskDraft, enabled: boolean): Promise<boolean>;
  reconcileSnapshot?(snapshot: CronTaskSnapshot): void;  // optional — cross-hook coupling
}
```

A few also export **pure factory helpers** for sub-state records (frozen constants + small constructor functions):

```ts
// shared/cronTaskState.ts:41-55
export const EMPTY_CRON_TASK_TARGET_OPERATION: CronTaskTargetOperationState = Object.freeze({
  pendingAction: null, failedAction: null, error: null, retryAvailable: false,
});
export function createCronTaskTargetOperationState(...): CronTaskTargetOperationState { ... }
```

`shared/tunnelState.ts:18-42` has a `createTunnelState(...)` factory returning the whole state object — just a bag-of-fields constructor, not a reducer.

---

## Server / Async State

Every async operation follows the **token + epoch + try/finally** pattern for cancellation (canonical example: `features/cron/useCronTaskState.ts:85-112`). `Symbol` tokens guard against stale promise resolutions; a monotonically increasing `projectionEpochRef` guards against full reset. Retriable mutations stash a clone of the input in a ref (`retryInputsRef`) for later replay. The same shape repeats across `useAppSettingsState`, `useTunnelState`, `useMemoryBrowserState`, and inline `AppShell` handlers.

> See [hook-guidelines](./hook-guidelines.md) for the full idiom.

---

## Derived / Presentation State (pure functions)

`src/domain/*Presentation.ts` modules export **pure functions** from domain entities to view models (label + tone). They also own readonly option catalogs (`CRON_TASK_KIND_OPTIONS`, `PIPELINE_STATUS_CATALOG`). Called inline inside render — not memoized into state. (`domain/cronTaskPresentation.ts:46-51`):

```ts
export function cronTaskStatusPresentation(task: Pick<CronTask, 'enabled' | 'remainingRuns'>): CronTaskStatusPresentation {
  if (task.remainingRuns === 0) return { label: '已耗尽', tone: 'warning' };
  return task.enabled ? { label: '已启用', tone: 'success' } : { label: '已停用', tone: 'neutral' };
}
```

`cronTaskPresentation.test.ts` confirms the pure-function contract.

---

## When Something Becomes "shared" vs Local

- **`shared/*State.ts`** = the cross-cutting **view-model contract** for a feature (what fields + actions a view needs). Always an interface, imported by the hook, consumed by the view.
- **`domain/*.ts`** = pure logic/validation/cloning reusable by tests, services, controllers, hooks, and presentations.
- **`features/*/use*State.ts`** = the React implementation of a `shared/*State.ts` contract. Local to a feature.
- **`app/AppShell.tsx`** = the only place that composes multiple feature hooks; holds cross-feature wiring (e.g. `cronRunState` → `cronTaskState.reconcileSnapshot` callback at `AppShell.tsx:469-475`).

---

## Common Mistakes

- **AppShell is a god-component** — ~3853 lines, ~150 `useState` calls, every feature's state plumbed by hand. No Context means every state update re-renders the whole tree. When adding a feature, prefer extracting a `use*State` hook over inlining in `AppShell`.
- **Hand-rolled cancellation is verbose and easy to get wrong** — the token/epoch dance repeats dozens of times instead of being abstracted. When adding a new async action, copy the idiom from `useCronTaskState.ts:85-112` verbatim rather than inventing a variant.
- **`reconcileSnapshot?`** is optional on `CronTaskState` (`shared/cronTaskState.ts:34`) — a leaky abstraction for cross-feature coupling. Callers must null-check (`AppShell.tsx:474` uses `?.`).
- **`String(cause)` for errors** in the hook layer can leak raw error text; sanitize at the boundary via `AppError` checks (`useCronTaskState.ts:403-409`, `useAppSettingsState.ts`). `useAppSettingsState.test.tsx:147-153` asserts the error string does NOT contain `'private payload'`.
