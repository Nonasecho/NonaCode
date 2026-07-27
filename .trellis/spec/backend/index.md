# Backend Development Guidelines

> Project-specific conventions for the NonaCode Tauri/Rust backend and its TypeScript IPC boundary.

## Scope

These guides apply when a task adds or changes any of the following:

- Rust state, services, stores, commands, or SQLite migrations under `src-tauri/src/`.
- Tauri IPC DTOs and mappers under `src/adapters/tauri/`.
- `Tauri*Service` implementations and command/event transport.
- Per-service composition and rollout in `RuntimeConfig` and `createAppServices`.

The current source code is authoritative. If a guide conflicts with a checked-in contract, migration, or registered command, preserve compatibility and update the guide in the same task.

## Guides

| Guide | Purpose |
|---|---|
| [Rust Structure](./rust-structure.md) | Module boundaries, AppState ownership, stores, commands, migrations, concurrency, and tests |
| [IPC Convention](./ipc-convention.md) | Command naming, wire casing, DTO decoding, error transition, capabilities, and transport tests |
| [Security And Capability Gate](./security-capability-gate.md) | Tauri allowlist, accepted risks, path authorization, process/network insertion points, and redaction |
| [Migration Upgrade And Recovery](./migration-recovery.md) | Supported-version fixtures, WAL-safe backup, fresh-target restore, and cross-DB repair evidence |
| [Per-Service Runtime Feature Routing](./feature-routing.md) | Feature key single source, default policy, composition fallback, and steps for adding a new key |
| [Lifecycle, Cancellation And Observability](./lifecycle-observability.md) | LifecycleSupervisor API, cooperative cancellation, per-kind limits, shutdown, and tracing field whitelist |
| [Vertical Slice Template](./vertical-slice-template.md) | Required end-to-end files, implementation order, validation, rollout, and rollback |
| [Chat History Data](./chat-history-data.md) | Persisted `messages_json` schema, corruption semantics, and reader/writer ownership |
| [History Search](./history-search.md) | FTS5 trigram query strategy, rank vs chrono sort, snippet generation, and Mock divergences |
| [Compatibility Decisions](./compatibility-decisions.md) | Locked decisions for existing Health, Workspace, and Pipeline IPC surfaces |

The frontend rules remain mandatory, especially `.trellis/spec/frontend/quality-guidelines.md` and `.trellis/spec/frontend/type-safety.md`.

## Pre-Development Checklist

Before changing a backend service:

- [ ] Resolve the active Trellis task and read its PRD, design, implement plan, and injected context.
- [ ] Read the exact `src/contracts/<Service>.ts` and relevant `src/domain/*` types. Do not infer methods from UI text or Mock class names.
- [ ] Locate the current composition entry in `src/app/createAppServices.ts` and all shared Mock stores/services used by the slot.
- [ ] Check `src-tauri/src/lib.rs` for current `AppState` ownership and registered command names.
- [ ] Check `src-tauri/src/db/migrations/mod.rs` and the target database before assigning a migration number.
- [ ] Read [Migration Upgrade And Recovery](./migration-recovery.md) before changing a migration or user-data recovery behavior.
- [ ] Identify path, process, network, secret, user-data, cancellation, and shutdown risks.
- [ ] Read [Security And Capability Gate](./security-capability-gate.md) before adding a Tauri permission/plugin, filesystem path, process, network, secret-bearing error, or high-risk feature route.
- [ ] Define the per-service feature route and Mock fallback before implementation.
- [ ] Define upgrade, rollout, rollback, and recovery evidence. Existing SQLite migrations have no down path.
- [ ] Read [Compatibility Decisions](./compatibility-decisions.md) before changing Health, Workspace, or Pipeline.

## Quality Check

For every completed vertical slice:

- [ ] Rust command names used by TypeScript are registered in `tauri::generate_handler!`.
- [ ] Commands are thin; validation, transactions, state transitions, and row mapping live in the service/store layer.
- [ ] SQL values are bound parameters. User-controlled values never form SQL fragments.
- [ ] New response DTOs have explicit camelCase serialization and are decoded from `unknown` by a runtime mapper.
- [ ] Mapper tests cover valid data plus malformed field, enum, nullability, array/object, and compatibility cases.
- [ ] Transport tests cover command name, argument casing, call order, failure normalization, and short-circuit behavior.
- [ ] Rust tests cover happy path, invalid input, not found/conflict, scope isolation, and upgrade behavior where relevant.
- [ ] Migration changes prove the previous supported fixture, WAL-safe backup/restore evidence, and cross-DB repair behavior where applicable.
- [ ] Partial implementations advertise unavailable capabilities and throw a stable unsupported error for missing methods.
- [ ] Mock fallback and independent feature routing remain available until parity acceptance.
- [ ] Logs and errors contain enough operation context without secret or private payload data.
- [ ] `pnpm check:security` passes; disabled high-risk services remain on the policy-approved Mock implementations.

Run the commands required by the affected scope:

```powershell
pnpm test --run
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

The repository has no `pnpm lint` script.
