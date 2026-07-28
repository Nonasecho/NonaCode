# Agent Catalog And Delegation Baseline

## Contract And Composition Facts

- `AgentCatalogService` exposes `loadCatalog` and `mutateCatalog`; `DelegationService` exposes `testDelegation`.
- Current composition returns one `MockAgentSettingsService` for both slots. Its store projects from the frontend `MockProviderModelStore`, even when the Provider settings slot itself routes to Tauri.
- Roadmap Task 2.2.1 requires a shared config aggregate, commands, two contract adapters, provider/model reference checks, mutation parity, delegation receipts, and stable failure classification.

## Domain And Mock Parity

- Agent state has one revision, a default orchestrator, five seeded templates, and three seeded routes.
- Every mutation carries Agent and model-catalog expected revisions. Stale values are validation errors and must not write.
- All nine actions preserve built-in removal protection, default-orchestrator availability, route source/target kinds, and unique source-target pairs. Semantic no-ops do not increment revision.
- Provider model availability is projected at read time. An unavailable preferred model falls back to the enabled Provider default without changing Agent revision.
- Delegation validates a route and returns a detached simulated receipt. It never executes or persists a run.
- Authored mutations are intentionally not retained for automatic retry; instructions, labels, roles, descriptions, and task summaries are private payloads.

## Persistence And Concurrency Facts

- Config migrations currently end with Provider Model Settings. The implementation must re-read the registry and take the next free number.
- `AppDatabase` protects each SQLite connection with a non-reentrant mutex. A new Agent store must not call the public Provider store while already inside `with_config*`.
- Provider persistence deletes/reinserts Provider/model rows in one transaction. A foreign key from Agent preferred model to Provider models would break both that persistence strategy and Agent fallback semantics.
- A crate-private Provider snapshot loader over an already-held connection lets Agent load/mutate/test read both roots coherently.

## Decisions

1. Persist Agent state/templates/routes in `config.sqlite3` as one aggregate.
2. Use logical preferred-model references, validated on create/update, with read-time fallback after later Provider changes.
3. Add two independent runtime keys and two TypeScript Tauri service classes over one Rust store.
4. Extend only the persistence capability to `session-only | config`; delegation stays simulated and execution unavailable.
5. Treat mixed Mock/Tauri routes as fail-closed rollback/debug configurations. Because fresh seeds can share revisions and IDs, composition must install a no-call Delegation mismatch service rather than relying on data mismatch.
6. Keep Message Bus, Todo, Stage Workflow, Composer, Queue, and execution consumers on their owner tasks.

## Validation Targets

- Config migration and recovery: previous version plus representative rows to latest; seed, constraints, backup/fresh restore, exact version.
- Rust store: all mutations, staleness, no-op, atomic rollback, restart, Provider fallback, receipt errors/no side effects.
- Mapper/transport: full malformed matrix, exact commands/casing, detached output, closed private inputs, fixed errors.
- Composition/security: two keys, four mixed combinations, browser fallback, exact policy imports, no new permissions.
- UI/docs: truthful persistence/delegation copy and roadmap/spec evidence.
