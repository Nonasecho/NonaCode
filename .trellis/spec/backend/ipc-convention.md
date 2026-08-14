# Tauri IPC Convention

## Boundary Ownership

The complete boundary is:

```text
Rust command/DTO
  -> invoke payload
  -> src/adapters/tauri/ipc/<service>.ts
  -> src/adapters/tauri/mappers/<service>Mapper.ts
  -> src/services/Tauri<Service>Service.ts
  -> domain contract
```

- Only `src/services/Tauri*.ts`, `src/adapters/tauri/**`, and approved platform adapters may import `@tauri-apps/*`.
- UI, controllers, and domain modules never call `invoke` or consume IPC DTOs directly.
- The TypeScript contract/domain layer is camelCase and contains no transport-only fields.

## Command And Argument Naming

- Tauri command names are stable snake_case verbs, for example `query_pipeline_detail`.
- New commands use a service-specific prefix when a generic name could collide.
- TypeScript invoke argument object keys are camelCase; Rust function parameters remain snake_case. Lock the exact payload in transport tests.
- Do not rename an existing command or argument merely to make naming uniform. Compatibility changes require a staged adapter and tests.
- Add every new command to `tauri::generate_handler!` in the same change as the Tauri service call.

## Response Wire Casing

### New commands

New response DTOs use camelCase on the wire. Rust structs must make this explicit:

```rust
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExampleDto {
    pub example_id: String,
    pub updated_at: String,
}
```

### Existing commands

- Health response remains snake_case.
- Pipeline/Ledger responses remain snake_case.
- Workspace response remains camelCase.

These are compatibility facts, not patterns to choose between. Existing mappers own the differences. Do not bulk-convert legacy responses in an unrelated task.

## IPC DTOs

- Define request/response wire types in `src/adapters/tauri/ipc/<service>.ts`.
- DTO types document transport shape only. Do not import them into UI/domain code.
- Project caller-owned request objects onto explicit DTO fields before `invoke`; do not use object spread at a trust boundary because runtime callers can attach unknown secret/private fields despite the static contract.
- Do not use a domain type as the generic `invoke<T>` payload type unless the command literally returns that wire shape and a mapper still validates it.
- Keep legacy and versioned aliases explicit when a transition needs dual shapes.
- When Rust accepts and persists values that TypeScript later validates, both runtimes must use compatible syntax parsers and the contract's length unit. Current JavaScript string bounds are UTF-16 code-unit counts, so Rust parity uses `encode_utf16().count()` rather than Unicode scalar counts.

## Runtime Mappers

Every response is an untrusted runtime value. Existing Tauri services use `invoke<SomeIpcDto>()` as a compile-time annotation and then pass the value to mappers whose input is `unknown`; that generic does not validate runtime data. New services should make the boundary explicit by receiving `unknown`:

```ts
const dto: unknown = await invoke('load_example', args);
return mapExample(dto);
```

Do not bulk-edit the existing Health, Workspace, or Pipeline services only to remove their `invoke<T>` generic. Their current mappers already perform runtime validation; adopt the explicit `unknown` form in new or otherwise modified service code.

Mapper rules:

- Start with `expectRecord`, then validate every required field, enum, array, nested record, and nullability rule.
- Throw `AppError('IPC_ERROR', ...)` with safe context when payload shape is invalid.
- Return a fresh detached domain object; do not expose the raw wire object.
- Reject unknown enum/status values unless the domain contract explicitly supports forward-compatible unknowns.
- Legacy dual-read logic belongs in one mapper and must have removal criteria and tests.

## Tauri Services

- `Tauri<Service>Service` is the only owner of command names and invocation orchestration for that contract.
- Wrap invoke and mapper failures with `AppError.fromUnknown(cause, 'IPC_ERROR')`.
- Preserve more specific existing `AppError` codes where `fromUnknown` already does so; do not stringify and rethrow.
- Multi-command workflows must short-circuit after the first failure and be covered by ordered transport tests.
- Clone or explicitly map caller-owned inputs when mutation could cross an async boundary; secret-bearing inputs always use a closed field projection.
- A Tauri service must implement the exact current contract. Do not invent methods from UI labels or a planned roadmap.

## Error Transition

Task 0.3.1 migrated the registered custom Rust commands to `CommandResult<T>` and a shared structured rejection:

```text
{ code: AppErrorCode, message: string, context?: Record<string, string> }
```

- Store/service layers use typed `ServiceError` variants for validation, not found, and conflict before `anyhow` can erase business classification.
- `CommandError::from_anyhow` maps typed service, I/O, SQLite, and permission sources to stable codes. Unknown sources use a safe `UNKNOWN_ERROR` fallback.
- The envelope never serializes the raw error chain, user path, identifier, SQL, or private payload. Context contains only code-owned operation, field, and resource labels.
- TypeScript validates structured codes against `APP_ERROR_CODES` and normalizes through `AppError.fromUnknown(..., 'IPC_ERROR')`.
- Secret-bearing services may preserve the validated code while replacing every message with a code-owned constant and dropping context. Their UI surfaces use a fixed fallback with no displayable error codes.
- Authored Agent instructions, descriptions, roles, route labels, and delegation task summaries use the same boundary even though they are not credentials: Agent Catalog and Delegation adapters preserve only a validated code, replace message/context, and their `AppShell` surfaces call `safeErrorMessage(..., [])` so backend text cannot re-enter notifications.
- String errors remain a supported legacy wire format for older backend builds and are normalized to the caller's default code.
- Never parse arbitrary human-readable strings to recover an error code.

## Capabilities And Partial Services

- Capabilities describe executable behavior, not whether some Rust code exists.
- Missing contract operations remain explicitly unavailable and throw `AppError.unsupported(operation)`.
- Do not report parity until every contract method has transport, mapper, Rust implementation, registration, and boundary tests.
- Keep `PipelineService` lifecycle capabilities unavailable until Task 6.4.1 completes the contract. Since Task 6.4.1, `queryLifecycle`/`mutateLifecycle` are real IPC commands (`query_pipeline_lifecycle`/`mutate_pipeline_lifecycle`); `lifecycleMutations` is advertised as `simulated` and only execution remains `unavailable`.
- Before adding a high-risk Tauri feature route, permission, plugin, or service implementation, update and pass the [Security And Capability Gate](./security-capability-gate.md). Policy metadata alone does not enable a service; its prerequisites and named denial tests must exist.

## Required Tests

Mapper tests:

- Valid payload maps to detached domain data.
- Missing/wrong scalar field.
- Invalid enum/status.
- Wrong nullability and array/object shape.
- Invalid nested field.
- Legacy/new casing compatibility only where a staged migration exists.

Tauri service transport tests:

- Exact command name and camelCase argument payload.
- Unknown top-level and nested request properties are not forwarded across IPC, especially `secret`, `sourceText`, headers, paths, and private payload fields outside the declared DTO.
- Mapper output is returned, not raw DTO.
- Structured invoke rejection preserves its valid code/message/context by default; secret-bearing services instead preserve only the code and assert fixed message/context redaction. Legacy string, native transport, and mapper rejection normalize to `IPC_ERROR`.
- Multi-command call order and failure short-circuit.
- Unsupported operations do not invoke transport.
- Authored-content services include poison values from every private field in structured, legacy-string, native, mapper, and hostile-object failures; neither adapter errors nor UI notifications may contain them.

Transport unit tests mock `invoke`; they do not replace a real packaged Tauri smoke test.
