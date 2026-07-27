# Type Safety

> Type safety patterns in NonaCode.

---

## Overview

Strict TypeScript (`tsconfig.json:14` — `"strict": true`). No validation library (no Zod) — two hand-written validation layers instead. Service contracts are plain `interface`s with methods returning `Promise<T>`. Discriminated unions drive mutation inputs/results with `assertNever` exhaustiveness. The codebase is effectively `any`-free; `as` casts are allowed only after a runtime check has logically narrowed the value.

---

## TypeScript Strictness

`tsconfig.json:14` — `"strict": true`. **Notably absent**: `noUncheckedIndexedAccess`, `noImplicitOverride`, `noUnusedLocals`, `noImplicitReturns`, `exactOptionalPropertyTypes`. Target ES2022, moduleResolution `Bundler`, `isolatedModules: true`, `noEmit: true`.

> Consequence: index-access returns `T` not `T | undefined` — relevant for the `Readonly<Record<string, X>>` patterns used throughout. When adding new code, do not assume `arr[i]` or `map[key]` is `undefined`-checked by the compiler; add explicit guards where needed.

---

## Type Organization

Clear three-tier layout:

- **`src/shared/types.ts`** — cross-cutting primitives: `AppError` (class), `AppErrorCode` (union), `PaginationParams`, `PaginatedResponse<T>`, `Subscription`, `EventListener<T>`.
- **`src/contracts/*.ts`** — one file per service, an `interface` describing the service API. (`contracts/HealthService.ts:3-5`, `contracts/CronTaskService.ts:11-19`, `contracts/PlatformPort.ts:1-12` which splits `PlatformPort` into `DirectoryPort` + `ConfirmPort`).
- **`src/domain/*.ts`** — entities, snapshots, mutation inputs/results, validators, cloners, presentations. One file per aggregate (`cronTask.ts`, `memory.ts`, `pipeline.ts`, `agentSettings.ts`).
- **`src/app/createAppServices.ts:99-140`** — `AppServices` interface aggregates every contract; this is the DI bag passed to `AppShell`.

---

## How Service Contracts Are Written

**Plain `interface` with methods returning `Promise<T>`** — no abstract classes, no `type` aliases for services, no decorators. (`contracts/PipelineService.ts:12-19`):

```ts
export interface PipelineService {
  readonly capabilities: PipelineCapabilities;
  queryActive(cwd: string): Promise<PipelineSummary[]>;
  queryDetail(pipelineId: string): Promise<PipelineDetail>;
}
```

`PipelineService` exposes a `readonly capabilities` property — the only contract that does. Implementations are classes (`class MockCronTaskService implements CronTaskService` at `services/MockCronTaskService.ts:28`).

> **Rule**: When adding a service method, add it to the `contracts/<X>Service.ts` interface AND to **both** `Mock*Service` and `Tauri*Service`. The contract test (`MockServices.contract.test.ts`) verifies all Mock services conform.

---

## Validation

**No validation library (no Zod).** Two hand-written validation layers:

### 1. Domain-side validators — `*ValidationError(value: unknown): string | null`

Take `unknown`, return a user-facing string or `null`. Deeply recursive. (`domain/cronTask.ts:209-216`):

```ts
export function cronTaskDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron task draft must be an object';
  return canonicalRequiredTextValidationError(value.name, CRON_TASK_BOUNDS.name, 'Cron task name')
    ?? cronExpressionValidationError(value.cronExpression)
    ?? authoredRemainingRunsValidationError(value.remainingRuns)
    ?? cronTaskActionValidationError(value.action);
}
```

These run **inside domain constructors** (`createCronTaskCreateInput` → `validatedMutationInput` → throws `AppError('VALIDATION_ERROR', ...)` at `cronTask.ts:578-582`) AND **inside Mock services** before returning (`MockCronTaskService.ts:41-44` throws `AppError('IPC_ERROR', ...)` if the snapshot fails validation).

### 2. IPC mappers — `src/adapters/tauri/mappers/validation.ts`

Small throw-on-failure helpers for decoding raw Tauri payloads. `expectRecord`, `expectString`, `expectNumber`, `expectNullableString`, `expectArray`, `expectValueArray`, `expectEnum`, `invalidEnum`. Each throws `AppError('IPC_ERROR', ...)` via the `invalid()` helper (`validation.ts:5-11`). Consumer example (`adapters/tauri/mappers/pipelineMapper.ts:30-56`) reads DTO field-by-field with snake_case keys and returns a typed `PipelineSummary`. The Tauri service wraps `invoke` in `AppError.fromUnknown(error, 'IPC_ERROR')` (`services/TauriWorkspaceService.ts:32-41`).

---

## Discriminated Unions (Tagged Unions)

Heavily used for mutation inputs/results via the `action` discriminant field. (`domain/cronTask.ts:127-132`):

```ts
export type CronTaskMutationInput =
  | CronTaskCreateInput   // action: 'create'
  | CronTaskUpdateInput   // action: 'update'
  | CronTaskDeleteInput   // action: 'delete'
  | CronTaskEnableInput   // action: 'enable'
  | CronTaskDisableInput; // action: 'disable'
```

`CronTaskAction` is itself a tagged union on `kind: 'bash' | 'http' | 'prompt'` (`cronTask.ts:41-66`). Same pattern repeats for `MemoryMutationInput` (`memory.ts:200-204`), `AgentSettingsMutationInput` (`agentSettings.ts:137-146`). Switches over these unions always end in `default: return assertNever(input);` for exhaustiveness (`memory.ts:1051-1053`; `agentSettings.ts:648-650`).

### `as const satisfies` enum pattern

Mappers use `as const satisfies readonly T[]` for status arrays (`adapters/tauri/mappers/pipelineMapper.ts:19-28`).

---

## Type Guards and Assertions

- **`isRecord(value: unknown): value is Record<string, unknown>`** — the universal guard, defined locally in each domain file (`cronTask.ts:676-678`, `memory.ts:1047-1049`, `agentSettings.ts:644-646`). **Copy-pasted, not shared** — when adding a domain file, include its own `isRecord`.
- Other guards: `canonicalText`, `isPositiveInteger`, `isCanonicalIsoTimestamp` (`agentSettings.ts:630-642`); `includes<T extends string>(values, value): value is T` (`cronTask.ts:672-674`).
- **`assertNever(value: never): never`** — throws; defined per-domain, also copy-pasted (`memory.ts:1051-1053`, `agentSettings.ts:648-650`). Use it to force switch exhaustiveness.
- No `asserts x is T` assertion functions in source (only in test helpers).

### Brand / opaque types

**None.** No branded nominal types. `CronTaskId = string` (`cronTask.ts:23`) is just an alias. IDs are plain `string`.

---

## `any` / `as` Policy

- **`any`**: production `src` code is expected to remain `any`-free. Boundary tests may use deliberate casts to attach runtime-only poison fields or malformed payloads that TypeScript contracts intentionally exclude.
- **`as` casts**: 636 total across 136 files (mostly `.test.ts`). In non-test source the few `as` uses are:
  - `as T` after `validatedMutationInput(...)` returns the broad union (`cronTask.ts:393, 407, 435`) — sound because the validator already checked `action`.
  - `value as WireRecord` after `typeof === 'object'` checks (`validation.ts:17`); `value as T` after `values.includes` (`validation.ts:71`).
  - `input.action as CronTaskTargetAction` in `useCronTaskState.ts:174` — narrowing.
  - `cloneCronTaskMutationInput(input) as TInput` in `CronTaskController.ts:100` — generic preservation through a clone.
  - `value as string` / `value as AgentModelOption` inside validators after a field-level check passed (`agentSettings.ts:428, 432, 441`).

> **Policy**: `as` is allowed **after a runtime check has logically narrowed the value**, but not enforced by lint. No `// eslint-disable` or `@ts-expect-error` in source. When adding a cast, document why it is sound (or better: structure the code so the narrowing is visible to the compiler).

---

## Result / Error Types

**No `Result<T,E>` / `Either`.** Errors are thrown. The single unified error type is the `AppError` class (`shared/types.ts:7-51`):

```ts
export class AppError extends Error {
  readonly code: AppErrorCode;        // 'NETWORK_ERROR' | 'IPC_ERROR' | 'VALIDATION_ERROR' | 'NOT_FOUND' | ...
  readonly context?: Record<string, unknown>;
  static fromUnknown(error: unknown, defaultCode: AppErrorCode = 'UNKNOWN_ERROR'): AppError { ... }
  static unsupported(operation: string): AppError { ... }
}
```

Async failures are caught with `try/catch (cause)`, converted to a display string via helpers like `cronTaskDisplayError(cause, action)` (`useCronTaskState.ts:403-409`) that inspects `cause instanceof AppError && cause.code`. Successful operations return `Promise<boolean>` (true/false), not `Promise<Result>` — the `showingRetainedData` flag plus `loadError`/`createError` per-operation fields replace a proper Result.

> **Never leak private payloads into user-facing messages.** `useAppSettingsState.test.tsx:147-153` asserts the error string does NOT contain `'private payload'`.

---

## Form Typing Pattern

Forms live in `src/domain/*Form.ts` and export an interface describing **UI-only fields** (strings for numbers, separate `mode` for create/edit, row keys for arrays). (`domain/cronTaskForm.ts:17-35`):

```ts
export interface CronTaskFormModel {
  mode: 'create' | 'edit';
  taskId: string | null;
  name: string;
  remainingRunsMode: 'finite' | 'unlimited';
  remainingRuns: string;
  kind: CronTaskKind;
  bashScript: string;
}
```

Each form module exports: `create*Form()` (empty default), `edit*Form(source)` (seed from domain entity), and `*FormToDraft(form)` (form → domain draft, then delegate to `normalizeCronTaskDraft`). `agentSettingsForm.ts` adds `*Draft` types for sub-entities (`AgentTemplateDraft`, `DelegationRouteDraft`) and `create*Mutation(snapshot, draft)` builders that stamp on `expectedRevision` / `expectedModelCatalogRevision` (`agentSettingsForm.ts:71-81`). Form types are tested in `*.test.ts` siblings (`agentSettingsForm.test.ts:22-49`).

---

## Forbidden Patterns

- **`any`** in production source (tests may use deliberate boundary-only casts for malformed runtime shapes).
- **`as` without a preceding runtime check** that logically narrows the value.
- **Magic strings** for domain data in UI/mock-adapter layers (enforced by the hardcoding guard — see [quality-guidelines](./quality-guidelines.md)).
- **snake_case IPC fields in UI** — must be mapped to camelCase domain types first.
- **Direct `invoke()` / `@tauri-apps/*` imports** outside `Tauri*Service` / `adapters/tauri/`.
