# Backend Vertical Slice Template

## Definition

A vertical slice makes one current service contract or a cohesive method group usable through the real Tauri composition. It includes persistence/runtime, Rust IPC, TypeScript decoding, service composition, tests, rollout, and rollback evidence.

Do not create separate Trellis tasks for store, command, mapper, and tests when none is independently usable. Keep those as ordered steps inside one child task.

## Planning Checklist

- Contract and methods: exact `src/contracts/<Service>.ts` symbols.
- Domain inputs/results/capabilities: exact `src/domain/*` symbols and validators.
- Shared state: current Mock stores/services and other real services that must share an aggregate.
- Database ownership: chat history, config, memory, or no persistence.
- Risks: path, process, network, secret, user data, concurrency, cancellation, recovery.
- Security gate: exact permission/plugin/feature changes, path authorization, denial-test evidence, and accepted-risk impact from [Security And Capability Gate](./security-capability-gate.md).
- Dependencies: only completed roadmap/Trellis tasks.
- Rollout: per-service feature key, default value, Mock fallback, parity criteria.
- Recovery: upgrade fixture, backup/restore, compensation, and repair check from [Migration Upgrade And Recovery](./migration-recovery.md) as applicable.

## Expected Files

Use only the files the slice needs, but account for every layer:

```text
src-tauri/src/db/migrations/<db>/<NNN_name>.sql    # when schema changes
src-tauri/src/db/migrations/mod.rs                 # register migration
src-tauri/src/services/<service>/mod.rs
src-tauri/src/services/<service>/store.rs          # or runtime.rs
src-tauri/src/commands/<service>.rs
src-tauri/src/commands/mod.rs
src-tauri/src/lib.rs                               # state + initialization + handler

src/adapters/tauri/ipc/<service>.ts
src/adapters/tauri/mappers/<service>Mapper.ts
src/adapters/tauri/mappers/<service>Mapper.test.ts
src/services/Tauri<Service>Service.ts
src/services/TauriServices.test.ts                 # transport coverage
src/app/runtimeConfig.ts
src/app/createAppServices.ts
src/app/createAppServices.test.ts                  # mixed routing
```

Existing contracts/domain/Mock behavior change only when the task explicitly changes product behavior. A backend migration task normally implements the current contract rather than redesigning it.

## Implementation Order

1. Freeze the contract method list and acceptance examples.
2. Assign database/runtime ownership and define invariants.
3. Add and test migration/store/runtime behavior.
4. Add thin commands, AppState ownership, and handler registration.
5. Define wire DTOs and runtime mappers.
6. Implement the Tauri service, including capabilities and unsupported behavior.
7. Add the independent runtime feature route and preserve Mock fallback.
8. Run mapper, transport, composition, Rust, upgrade, and recovery tests.
9. Update the service matrix/evidence and record rollout/rollback.

## Test Matrix

| Boundary | Minimum evidence |
|---|---|
| Rust validation/store | Happy path, invalid input, missing/conflict, state transition, scope isolation |
| Migration | Previous supported version + representative rows -> latest + data/index/constraint checks; use [Migration Upgrade And Recovery](./migration-recovery.md) |
| Command registration | Every invoked command appears in `generate_handler!` |
| Mapper | Valid, malformed scalar/nested/enum/nullability/array, detached output |
| Tauri transport | Command name, args, ordering, failure normalization, unsupported no-call |
| Composition | Mock-only, Tauri-only, and mixed feature routing |
| Lifecycle | Timeout/cancel/shutdown/restart for long-lived operations |
| Rollback | Feature fallback plus data recovery/compatibility evidence |
| Security | Capability policy, default-deny tests, path/process/network/secret rejection, approved Mock state before enablement |

## Validation Commands

Run focused tests during implementation, then the full affected-scope gate:

```powershell
pnpm test --run
pnpm check:security
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
git diff --check
```

If the task changes the roadmap or contract baseline, also run:

```powershell
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
```

## Rollout And Rollback

- Add a feature route before enabling the real adapter.
- Default to Tauri only after contract parity and smoke acceptance for the target environment.
- Keep Mock fallback until the final parity task explicitly removes it.
- For additive migrations, rollback normally disables the feature while the newer schema remains readable.
- For user data, prove WAL-safe backup/fresh-target restore per [Migration Upgrade And Recovery](./migration-recovery.md) before release. Never describe an unavailable down migration as rollback.
- Record known differences between Mock and Tauri; do not hide them behind a successful type check.

## Review Questions

- Does the real implementation cover the exact contract, rather than a similarly named imagined API?
- Can a malformed Rust payload reach domain/UI without mapper rejection?
- Can two workspaces/users/scopes observe each other's data?
- Can retry or restart duplicate a mutation, message, run, or process?
- Can an error or trace expose a token, prompt, private payload, absolute path, or unbounded output?
- Does capability reporting match what the Tauri service can actually execute?
- Can this service alone return to Mock without reverting unrelated services or data?

## Phase 1 Child-Task Template (Appendix)

Copyable skeleton for the first Phase 1 vertical slices. Consumers: Task 1.1.1 (Conversation Catalog), Task 1.2.1 (Chat Transcript), Task 1.3.1 (History Search). Contract methods below are the frozen, real symbols; do not invent others.

| Task | Contract | Methods (exact) |
|---|---|---|
| 1.1.1 | `src/contracts/ConversationCatalogService.ts` | `list`, `select`, `create`, `rename`, `delete`, `setPinned`, `setShared` |
| 1.2.1 | `src/contracts/ChatTranscriptService.ts` | `listMessages` |
| 1.3.1 | `src/contracts/HistorySearchService.ts` | `search`, `loadSegment` |

Reminder: migration numbers are never pre-reserved in planning documents. At implementation time, read `src-tauri/src/db/migrations/mod.rs` and take the next free consecutive number for the target database (chat history for all three tasks).

### prd.md skeleton

```markdown
# <Task N.N.N>: <Service> Vertical Slice

## Goal
Make <Contract> usable through the real Tauri composition against the chat-history database, with Mock fallback preserved.

## Requirements
- Implement the exact contract methods: <paste the frozen method list from the table above>.
- Database ownership: chat history; behavior parity with the current Mock service for pagination/ordering/scope.
- Independent runtime feature key with Mock fallback (see feature-routing.md).
- No security-gate policy change unless a new permission/plugin is genuinely required.

## Acceptance Criteria
- [ ] Every contract method reachable end-to-end (store -> command -> mapper -> Tauri service -> composition).
- [ ] Workspace/scope isolation, invalid input, missing/conflict cases tested in Rust.
- [ ] Mapper malformed-payload rejection and transport failure normalization tested in TS.
- [ ] Feature key routes independently; single-key rollback to Mock covered in createAppServices.test.ts.
- [ ] Migration (if any) upgrades a previous-version fixture per migration-recovery.md.

## Out Of Scope
- Contract/domain redesign; other services' feature keys; UI changes.
```

### design.md skeleton

```markdown
# 设计：<Task N.N.N> <Service> Vertical Slice

## Boundary
<Expected Files list from this template, pruned to the layers the slice touches.>

## Data & Invariants
- Migration number: assigned at implementation time from db/migrations/mod.rs (do not pre-reserve).
- Store invariants, revision/conflict semantics, scope isolation rules.

## IPC & Mapping
- Command names, wire DTO casing per ipc-convention.md, error classification per the shared error harness.

## Rollout / Rollback
- Feature key `<key>` default `mock`; rollback = flip key back to Mock; additive schema stays readable.

## Risks
- <path/data/concurrency/recovery risks and their tests.>
```

### implement.md skeleton

```markdown
# 实施计划：<Task N.N.N>

## Steps
- [ ] 1. Freeze contract methods + acceptance examples (verify against src/contracts/<Service>.ts).
- [ ] 2. Assign migration number from db/migrations/mod.rs (if schema changes) and add store + Rust tests.
- [ ] 3. Add thin commands, AppState wiring, generate_handler! registration.
- [ ] 4. Add wire DTOs + mappers + mapper tests.
- [ ] 5. Implement Tauri<Service>Service + transport tests.
- [ ] 6. Add feature route + composition/rollback tests.
- [ ] 7. Full gate: cargo fmt/clippy/test, pnpm test --run, pnpm build, pnpm check:security, git diff --check.
```

### Suggested implement.jsonl entries

```jsonl
{"file": ".trellis/spec/backend/index.md", "reason": "Backend checklists and layer index."}
{"file": ".trellis/spec/backend/vertical-slice-template.md", "reason": "Slice structure, test matrix, and this appendix."}
{"file": ".trellis/spec/backend/ipc-convention.md", "reason": "Wire casing, command naming, error envelope."}
{"file": ".trellis/spec/backend/feature-routing.md", "reason": "Feature key registration and rollback steps."}
{"file": ".trellis/spec/backend/migration-recovery.md", "reason": "Upgrade fixture and backup/restore requirements."}
{"file": "src/contracts/<Service>.ts", "reason": "Frozen contract methods for this slice."}
```

### Suggested check.jsonl entries

```jsonl
{"file": ".trellis/spec/backend/security-capability-gate.md", "reason": "Confirm no policy drift and gate stays green."}
{"file": ".trellis/spec/backend/lifecycle-observability.md", "reason": "Confirm long-lived operations follow lifecycle policy."}
{"file": "src/app/createAppServices.test.ts", "reason": "Verify mixed routing and single-key rollback coverage."}
```
