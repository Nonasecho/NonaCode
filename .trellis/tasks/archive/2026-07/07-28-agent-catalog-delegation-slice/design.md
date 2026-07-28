# Design: Agent Catalog And Delegation Vertical Slice

## Boundary

This task is one cohesive config-backed aggregate exposed through two contracts and two independent rollout keys.

```text
Provider Model Settings tables ----+
                                   +-> one config lock/transaction -> AgentSettingsStore
Agent state/templates/routes ------+                              |-> agent_catalog_* commands
                                                                  +-> delegation_test command
                                                                          |
                                              Tauri mappers/services -> AppServices slots -> Agent settings UI
```

The catalog becomes durable. Delegation remains a validation-and-receipt simulation; no runtime execution is added.

## 1. Config Schema And Ownership

- Re-read `db/migrations/mod.rs` before implementation and take the next free config migration number.
- Add three additive tables:
  - singleton Agent state: revision and default orchestrator ID;
  - ordered Agent templates: identity, unique non-negative `sort_order`, kind/origin, enabled state, authored fields, preferred model ID;
  - ordered delegation routes: unique non-negative `sort_order`, label, enabled state, source/target IDs, and trigger policy.
- Load both collections with `ORDER BY sort_order ASC` and rewrite contiguous stable order during whole-aggregate persistence so restart and semantic no-op comparison are deterministic.
- Use `ON DELETE RESTRICT` foreign keys from state/routes to Agent templates, a unique source-target route pair, and a source-not-target check. Persist in this exact dependency order: delete state, routes, templates; insert templates, state, routes.
- Validate every expected FK/unique/kind/default/preferred-model failure against detached Rust state and return typed `ServiceError` before SQL. Database constraints are corruption backstops, not the public business-error path.
- Keep `preferred_model_id` as validated text rather than a Provider-model foreign key. Provider persistence replaces its model rows transactionally, and the domain intentionally supports a now-unavailable preferred model through fallback.
- Seed the existing typed fixture values. New databases and upgraded databases therefore begin with the same catalog semantics.

## 2. Shared Provider Root And Transactions

- Expose a crate-private Provider snapshot loader that accepts the already-held config connection/transaction. Do not call `ProviderModelSettingsStore::load_settings` while holding the config mutex.
- `load_catalog` holds one config lock while loading Provider and Agent rows, then projects enabled model options and fallback bindings.
- `mutate_catalog` opens one config transaction, loads both roots, validates both expected revisions, applies one mutation to a detached state, normalizes the default orchestrator, validates the projected snapshot, and persists only when semantic state changes.
- A changed mutation writes the whole small Agent aggregate in dependency order and increments Agent revision once. Failure before commit leaves all rows unchanged.
- Provider mutations do not update Agent revision. The next Agent load reflects the new `modelCatalogRevision` and fallback status.

## 3. Mutation And Validation Semantics

Rust mirrors the current domain/Mock behavior for all nine actions:

- create/update template require a currently available preferred model;
- built-in templates cannot be removed; referenced templates must first lose their routes;
- disabling the current default chooses the first enabled orchestrator in stable order, and disabling the last enabled orchestrator fails;
- route IDs and source-target pairs are unique; sources are orchestrators and targets are subagents; create/update with a missing or wrong-kind endpoint is a validation error, matching the current Mock projection path;
- update operations preserve immutable fields and route enabled state;
- directly requested missing templates/routes are `NOT_FOUND`; invalid/stale/invariant failures are `VALIDATION_ERROR`; missing endpoints during delegation are defensive corrupt-state `NOT_FOUND` cases;
- canonical text and ID limits use UTF-16 code-unit counts to match JavaScript.

Exact public messages are not a compatibility surface. Typed error codes and code-owned field/resource context are.

## 4. Delegation Receipt

`delegation_test` loads both roots under the same config lock, validates the request and revisions, resolves an enabled route and enabled endpoints, then selects the target's effective model from the projected Provider catalog.

The backend generates `delegation-receipt-<uuid>` and a canonical millisecond UTC timestamp ending in `Z`, matching JavaScript `toISOString()`. The returned receipt is detached, uses `outcome: simulated` and `executionOccurred: false`, and is never inserted into SQLite. Tests inject deterministic metadata through a private store helper; production commands use backend-generated values.

## 5. Capabilities And UI Truth

`AgentSettingsCapabilities.persistence` becomes `'session-only' | 'config'`.

- Mock projection: catalog/delegation simulated, execution unavailable, persistence session-only.
- Tauri projection: catalog/delegation simulated, execution unavailable, persistence config.

Every Agent view string that currently says Mock/session-only, including header badges, route descriptions, delegation section labels/forms, and receipt/source text, derives from this capability or becomes source-neutral. Config persistence must never imply that delegation executes or that future Mock execution consumers share this store. UI tests cover both capability values.

## 6. IPC And Privacy Boundary

Commands:

- `agent_catalog_load()` -> `AgentSettingsSnapshotDto`
- `agent_catalog_mutate(input)` -> `AgentSettingsSnapshotDto`
- `delegation_test(input)` -> `DelegationReceiptDto`

All new Rust DTOs serialize camelCase. TypeScript mappers start from `unknown`, validate every field and domain invariant, and return fresh objects.

Use `TauriAgentCatalogService` and `TauriDelegationService` so each contract has an independent feature route. Every request is projected field by field, including nested template/route variants. Mutation/delegation errors preserve a validated error code but replace message/context with fixed code-owned text because inputs contain authored private content.

## 7. Routing And Mixed Sources

Add `agentCatalog` and `delegation` keys to the inline runtime feature type, key constant, default construction, security policy, and composition tests. In Tauri both default to real; in a browser both fall back to Mock.

The two keys remain independently switchable as required by the roadmap. Composition compares their effective sources after browser fallback. When they differ, it still routes Agent Catalog by its key but replaces Delegation with a small fixed `SourceMismatchDelegationService` that rejects every request with a safe `VALIDATION_ERROR`; it never calls either backing store. Tests cover both mixed directions with identical fresh revisions and IDs. This is a rollback/debug boundary, not a claim that two independent aggregates are coherent.

Mock-only downstream execution coordination keeps its private Mock Agent store until its owner task. No persisted Agent state is copied into it in this slice.

## 8. Upgrade, Recovery, And Security

- Add focused migration tests from the previous config version with representative workspace/Provider rows.
- Keep the supported global config fixture at v1 and upgrade it through all registered migrations; extend representative assertions and fresh-target restore checks to Agent state.
- The schema is additive and has no down migration. Rollback changes either feature key to Mock while the new tables remain readable; data recovery uses the existing WAL-safe backup/fresh-target restore procedure.
- No permission, plugin, path, process, network, or secret store is added. Security changes are limited to the exact runtime feature and Tauri composition import allowlists plus their rejection fixtures.

## 9. Risks

- Re-entering the config mutex through the public Provider store can deadlock; use a connection-level loader.
- A Provider-model foreign key would break fallback and Provider replace-all persistence; keep the reference logical.
- Incorrect persistence order can violate Agent foreign keys; cover mutation rollback and restart reads.
- Mixed feature sources can share fresh revisions and IDs; enforce source mismatch at composition rather than relying on data coincidence.
- Authored instructions/task summaries can leak through transport errors; use closed DTOs, safe Rust envelopes, fixed frontend error text, and poison-value tests.
- Seed or Rust validation drift from TypeScript can make first launch fail; compare representative seed projection and all domain bounds in tests.

## Rollout And Rollback

- Enable both real keys by default only after migration/store/mapper/transport/composition parity passes.
- Roll back either contract with its feature key. No schema rollback is required.
- Restore user data only from a verified WAL-safe backup into a fresh target. No down migration or in-place replacement is claimed.
