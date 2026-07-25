# Hook Guidelines

> How hooks are used in NonaCode.

---

## Overview

Custom hooks follow a **`use*State` suffix** naming and implement the **Controller + View + `use*State` triad**. Hooks are the ONLY place React state lives; they instantiate a plain `*Controller` class (held by `useMemo`), hold all React state, and return a single **state + actions object** typed by a `shared/*State.ts` interface. There is no React Query/SWR — data fetching is `controller.load()` inside `useCallback` actions triggered from `useEffect`. The load-bearing idiom is a **token + epoch cancellation pattern** repeated in every async action.

Hooks are NOT Context-wrapped — `app/AppShell.tsx` calls each hook directly and passes results down as props.

---

## Custom Hook Patterns

### The Controller + View + `use*State` triad

Three layers per feature:

1. **`*Controller.ts`** — plain class wrapping a service contract. Owns cancellation epochs and validation, returns detached/cloned domain snapshots. No React. (`features/cron/CronTaskController.ts:26-32`):

```ts
export class CronTaskController {
  private globalEpoch = 0;
  private loadEpoch = 0;
  private readonly taskEpochs = new Map<string, number>();
  constructor(private readonly service: CronTaskService) {}
  cancelLoad(): void { this.loadEpoch += 1; }
  async load(): Promise<CronTaskSnapshot | null> { ... }
}
```

2. **`use*State.ts`** — the hook. Instantiates the controller via `useMemo`, holds all state, exposes a state+actions object. The ONLY controller consumer. (`features/cron/useCronTaskState.ts:26-43`):

```ts
export function useCronTaskState(service, confirmPort, active): CronTaskState {
  const controller = useMemo(() => new CronTaskController(service), [service]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [snapshot, setSnapshot] = useState<CronTaskSnapshot | null>(null);
  ...
}
```

3. **`*View.tsx`** — pure presentational component consuming the `*State` object as a single prop (`features/cron/CronTaskView.tsx:56-61`). The View calls actions directly off the state object: `onClick={() => void state.refresh()}`.

### Return shape: state + actions object (NOT a tuple)

Every hook returns a single object literal combining state fields and action functions. The return type is a named interface defined in `src/shared/*State.ts` (`shared/cronTaskState.ts:16-39` declares both fields like `snapshot`, `loading`, `targetOperations` and methods like `refresh(): Promise<boolean>`, `reconcileSnapshot?(...)`).

`features/cron/useCronTaskState.ts:358-382` returns `{ snapshot, selectedTaskId, loading, ..., refresh, selectTask, createTask, updateTask, deleteTask, ... }`. `features/app-settings/useAppSettingsState.ts:359-388` returns `{ settingsSnapshot, updateSnapshot, settingsLoading, ..., refreshSettings, mutateSettings, setTheme, ... }`.

**Exception**: `features/tool-dock/useToolDockState.ts:16-34` is the minimal variant — no Controller class, no service, no epochs. It returns a `{ snapshot, dispatch }` pair over a `ToolDockSurfaceCatalog` (a pure reducer). It declares its own `ToolDockStateController` interface inline (`:11-14`).

---

## Data Fetching

**No React Query, no SWR, no `useSWR`/`useQuery`.** Fetching calls `controller.load()` (or `controller.listMessages(...)`, `controller.browse(...)`) inside `useCallback` async actions, triggered from `useEffect`:

```ts
// features/cron/useCronTaskState.ts:349-356
useEffect(() => {
  if (!active) { cancelVisibleWork(); return; }
  void refresh();
  return cancelVisibleWork;
}, [active, cancelVisibleWork, refresh]);
```

Services return **Promises** (`Promise<CronTaskSnapshot>`, etc.), never observables. There is no streaming/observable pattern for shared state; live chat updates flow callback-style through Controllers. (A `Subscription` type exists in `shared/types.ts:74-76` but is not used for shared state.)

### Async actions — the token + epoch cancellation idiom (LOAD-BEARING)

Every async action follows the same skeleton. This is the most important and most repeated pattern (`features/cron/useCronTaskState.ts:85-112`):

```ts
const refresh = useCallback(async (): Promise<boolean> => {
  if (!activeRef.current) return false;
  const token = Symbol('cron-task-load');
  const epoch = projectionEpochRef.current;
  loadTokenRef.current = token;
  setLoading(true);
  try {
    const next = await controller.load();
    if (!next || loadTokenRef.current !== token
      || projectionEpochRef.current !== epoch || !activeRef.current) {
      return false;
    }
    commitSnapshot(next);
    return true;
  } catch (cause) {
    if (loadTokenRef.current === token && projectionEpochRef.current === epoch && activeRef.current) {
      setLoadError(cronTaskDisplayError(cause, 'load'));
      setShowingRetainedData(snapshotRef.current !== null);
    }
    return false;
  } finally {
    if (loadTokenRef.current === token) { loadTokenRef.current = null; setLoading(false); }
  }
}, [commitSnapshot, controller]);
```

Elements: (a) `Symbol(...)` token stored in a ref; (b) numeric epoch ref bumped on reset/cancel; (c) guard at the top to reject concurrent work; (d) re-check token+epoch+active after each `await`; (e) only mutate state if still current; (f) `finally` clears the token. Replicated in `useAppSettingsState.ts:96-124, 126-154, 156-198`, `useSkillLibraryState.ts:162-192`, `useMemoryBrowserState.ts:214-254, 256-317`, and ~10 inline blocks in `app/AppShell.tsx:541-562, 691-714, 806-836, 941-971, 1062-1092, 1135-1165`.

### `useRef` mirrors

Each piece of state read inside an async callback has a parallel ref, updated synchronously in the render body (`activeRef.current = active` at `useCronTaskState.ts:33`) or inside setters. `useAppSettingsState.ts:41-52` declares `activeRef`, `servicesRef`, `projectionEpochRef`, `settingsSnapshotRef`, `loadTokenRef`, `mutationTokenRef`, `retryRef`. `useMemoryBrowserState.ts:120-136` is the most extreme (~17 refs). Forgetting a ref update produces stale reads inside async callbacks — tests exist precisely to catch this (`useAppSettingsState.test.tsx:219-245`, `ChatTranscriptPanel.test.tsx:148-188`).

### Retained-data + retry pattern

Hooks keep the last successful snapshot visible when a refresh fails (`showingRetainedData`), and stash a "retry input" to replay the mutation: `useCronTaskState.ts:181` (`retryInputsRef` Map), `:281-296` `retryTaskOperation` re-runs stored input if revisions still match. `useAppSettingsState.ts:184-188` (`settingsRetryRef`), `:223-232` `retrySettingsMutation`. `useMemoryBrowserState.ts:132-136` (`browseRetryRef`, `mutationRetryRef`).

---

## Effect Usage Patterns

- **Scope-guard effects** (dominant): on `active` or `workspacePath` change, reset all state, bump an epoch, fire `refresh()`, return `cancelAll()` cleanup. `useCronTaskState.ts:324-356`, `useSkillLibraryState.ts:737-798`, `useMemoryBrowserState.ts:642-717`.
- **Service-identity replacement effects**: when the `service` prop reference changes, hard-reset everything. `useAppSettingsState.ts:331-341` checks `servicesRef.current.settingsService !== settingsService`, then nulls refs and cancels. Same in `useCronTaskState.ts:324-347` (`serviceIdentityRef`/`serviceEpochRef`).
- **External refresh/version prop effects**: `useSkillLibraryState.ts:800-804` watches `externalRefreshVersion`; `features/chat/ChatTranscriptPanel.tsx:91-95` watches `refreshVersion`.
- **DOM-measurement effects** with `ResizeObserver` + `requestAnimationFrame` (the only DOM-touching effects): `features/chat/ChatTranscriptPanel.tsx:118-136` (ResizeObserver on content), `:97-116` (rAF auto-scroll).
- **Theme apply effect** at the shell: `app/AppShell.tsx:518-533` writes `dataset.appTheme`/`style.colorScheme`/`lang` on `<html>`.

---

## Memoization

- **`useMemo`** for derived/computed values and controller construction — never for JSX wrapping:
  - Controllers: `useCronTaskState.ts:31`, `useAppSettingsState.ts:37-40`, `useSkillLibraryState.ts:60`, `useMemoryBrowserState.ts:92-96`, and ~20 controllers in `app/AppShell.tsx:368-439` — all `useMemo(() => new XController(service), [service])`.
  - Derived selection: `useSkillLibraryState.ts:806-809` (`selectedSkill`), `:831-833` (`visibleSkills`); `features/chat/ChatTranscriptPanel.tsx:57-60` (`displayMessages`); `features/chat-composer/ChatComposer.tsx:174-181`.
  - Cheap computed flags (e.g. `canSend`, `queueMode`) are plain consts, not memoized (`features/chat-composer/ChatComposer.tsx:227-233`).

- **`useCallback`** wraps **every** action exposed from a hook. `useCronTaskState.ts:85-382` — `refresh`, `selectTask`, `reconcileSnapshot`, `createTask`, `runTargetOperation`, `updateTask`, `setTaskEnabled`, `deleteTask`, `retryTaskOperation`, `clearTaskError`, `cancelVisibleWork` are all `useCallback` with hand-maintained dependency arrays. `useAppSettingsState.ts:70-329` has 11 `useCallback` actions. Actions must be referentially stable so View `onClick` props don't churn.

---

## Naming Conventions

- Hook files: `use*State.ts` (camelCase) — `useAppSettingsState`, `useCronTaskState`, `useSkillLibraryState`, `useToolDockState`, `useMemoryBrowserState`, `useTerminalJobsState`, `useTunnelState`, `useMcpHubState`, `useMcpServerState`, `useSystemToolsState`, `useClawHubState`, `useMemoryOrganizerState`, `useCronRunState`.
- The hook file `import type`s the matching `*State` interface from `src/shared/*State.ts` (e.g. `useCronTaskState.ts:22` imports `CronTaskState`).

---

## How Hooks Are Tested

Two styles, both via `@testing-library/react` + `vitest`:

1. **`renderHook` for pure state hooks** (`features/app-settings/useAppSettingsState.test.tsx:22-25`):

```ts
const { result, rerender } = renderHook(
  ({ active }) => useAppSettingsState(services.settings, services.updates, active),
  { initialProps: { active: false } },
);
await waitFor(() => expect(result.current.settingsSnapshot).not.toBeNull());
await act(async () => { expect(await result.current.setTheme('dark')).toBe(true); });
rerender({ active: true });
```

2. **`render(<View>)` for the triad** (`features/chat/ChatTranscriptPanel.test.tsx:30-47`) — constructs a real `ChatTranscriptController` with a mocked `ChatTranscriptService` (plain object with `vi.fn()` methods), renders the panel, and asserts via role/label queries. Mocks under `src/mocks/` are **real service implementations**, not just stubs — `ScenarioRuntime` lets tests `injectError('appSettings.mutate', ...)` and `clearError(...)` to simulate infra failures and retries, confirming the retry pattern is a first-class tested behavior.

---

## Common Mistakes

- **Ref/state dual-bookkeeping is manual and error-prone.** Each hook must write `activeRef.current = active` in the render body and keep `*Ref.current = ...` in sync inside every setter. `useMemoryBrowserState.ts:141-159` has `applyPage`/`applyDetail`/`applySelection`/`setDraftQuery` helpers that exist solely to keep refs and state in lockstep. Forgetting one produces stale reads inside async callbacks.
- **`cancelVisibleWork` must be exhaustive.** Every state field must be reset or it leaks across scope switches. `useCronTaskState.ts:306-322` and `useAppSettingsState.ts:307-329` carefully enumerate every `setX(null)`/`setX(false)`; a missed field causes stale projection on the next activation.
- **`reconcileSnapshot?` optional method** on `shared/cronTaskState.ts:34` — the only optional method, because not every consumer wires cross-hook reconciliation. Callers must null-check (`AppShell.tsx:474` uses `?.`). Treat optionality as a smell; prefer wiring it.
- **`useToolDockState` has no dedicated test** — the only `use*State` hook without a `.test.ts(x)` sibling. Coverage comes indirectly through `ToolDockView.test.tsx`. Add a dedicated test when extending it.
- **Monolithic hooks.** `useSkillLibraryState.ts` is 901 lines, `useMemoryBrowserState.ts` 782, `useAppSettingsState.ts` 414, `useCronTaskState.ts` 421. `AppShell` inlines ~10 more controller+token+setState blocks (`AppShell.tsx:535-1240`) following the same idiom but NOT extracted into `use*State` hooks — a consistency gap. When adding stateful feature wiring, prefer extracting a `use*State` hook over inlining in `AppShell`.
