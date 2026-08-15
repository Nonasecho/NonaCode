# Per-Service Runtime Feature Routing

## Mechanism

Feature routing decides, per service slot, whether the composition instantiates the Mock or the Tauri implementation. It lives entirely in TypeScript:

- `src/app/runtimeConfig.ts`
  - `RUNTIME_FEATURE_KEYS` (`health`, `pipeline`, `workspace`, `conversationCatalog`, `chatTranscript`, `historySearch`, `providerModelSettings`, `agentCatalog`, `delegation`, `skillLibrary`, `cronTasks`, `cronRuns`) plus `RuntimeFeatureKey` are the single source of truth for feature keys. The constant is checked with `satisfies readonly (keyof RuntimeConfig['features'])[]`, and `createDefaultRuntimeConfig` builds `features` with `satisfies Record<RuntimeFeatureKey, DataSource>`, so a missing or extra key fails `tsc` in either direction.
  - `RuntimeConfig.features` must stay an inline type literal. The security gate (`scripts/security-capability-gate.mjs`, `collectRuntimeFeatureKeys`) AST-parses exactly that shape and compares the keys against the `runtimeFeatureKeys` allowlist in `scripts/security-capability-policy.json`.
  - `RuntimeConfigOverrides` supports `features?: Partial<RuntimeConfig['features']>`; each key falls back to the centralized default (`overrides?.dataSource ?? (isTauriAvailable() ? 'tauri' : 'mock')`).
  - `isTauriAvailable()` delegates to `src/adapters/tauri/runtime.ts`, which calls `@tauri-apps/api/core.isTauri()`. Tauri v2 supplies `globalThis.isTauri`; this project does not enable or depend on the optional `window.__TAURI__` global API.
  - `resolveEffectiveDataSource(requested)` returns `'mock'` when `'tauri'` is requested but `isTauriAvailable()` is false, otherwise the requested value.
- `src/app/createAppServices.ts`
  - `isMock(source)` routes through `resolveEffectiveDataSource`, so a browser environment where `isTauri()` is false never constructs a Tauri adapter even when the config requests `'tauri'`. The config object still records the requested value; the fallback happens only at composition time.
  - Each independent feature-routed slot lazily selects its Mock or Tauri implementation. Only the selected side is instantiated.
  - Contracts that require one coherent aggregate compare effective sources after browser fallback. Agent Catalog routes independently, but Delegation is replaced with `SourceMismatchDelegationService` when its effective source differs from Agent Catalog; the mismatch service has no backing dependency and always fails with a fixed `VALIDATION_ERROR`.
  - The 11 gated high-risk slots (`fileTree`, `workspaceDocument`, `scm`, `gitReview`, `terminal`, `backgroundJobs`, `tunnel`, `mcpHub`, `mcpServer`, `hooks`, `systemToolSettings`) must keep their direct `const x = new Mock*(...)` variable-declaration form; the gate's composition inventory only recognizes `NewExpression` initializers.

## Completion Boundary And The Mock-Composition Failure Mode

A Rust store/command and a `Tauri*Service` adapter do not make a feature real by themselves. The application consumes only the implementation selected in `createAppServices`; leaving that slot on a fixed `Mock*Service` means the UI still reads and mutates the in-memory fixture even though the backend code and IPC command exist.

This exact gap caused Agent Catalog and Delegation to appear implemented while the workspace-facing Agent page still showed Mock data and could not persist additions. To prevent the same false-positive status in later roadmap tasks, a slot is `IPC complete` only when all of the following evidence exists in the same vertical slice:

1. The Rust command is registered in `tauri::generate_handler!` and has store/command tests.
2. A runtime-validating TypeScript mapper and contract-specific `Tauri*Service` own the IPC boundary.
3. `RuntimeConfig.features` has an independently typed feature key and reviewed security-policy inventory entry.
4. `createAppServices` selects the Tauri implementation for the desktop default, retains the explicit Mock rollback, and falls back to Mock without constructing Tauri adapters in a browser.
5. Composition tests assert the concrete selected service in desktop, browser, and per-feature rollback configurations. Services that share one aggregate also need mixed-source coherence tests or an explicit fail-closed boundary.
6. The UI capability/copy reflects the effective implementation so persisted behavior is not described as session-only and simulated behavior is not described as execution.

Roadmap status and service counts must be derived from this end-to-end evidence, not from the existence of backend files. If any item is missing, describe the slot as partial or Mock-only and name the missing layer.

## Default Policy

All 36 feature keys and the separate `platform` source default to `'tauri'` in a Tauri desktop environment and `'mock'` in a browser. The keys are `health`, `pipeline`, `workspace`, `conversationCatalog`, `chatTranscript`, `historySearch`, `providerModelSettings`, `agentCatalog`, `delegation`, `stageWorkflow`, `executionPolicy`, `messageBus`, `todo`, `skillLibrary`, `memoryBrowser`, `memoryMutation`, `memoryOrganizer`, `cronTasks`, `cronRuns`, `mcpHub`, `mcpServer`, `clawHub`, `terminal`, `backgroundJobs`, `tunnel`, `fileTree`, `workspaceDocument`, `scm`, `chatComposer`, `chatTurnQueue`, `chatStreaming`, `chatContext`, `appSettings`, `appUpdates`, `systemToolSettings`, `hooks` (single source of truth: `RUNTIME_FEATURE_KEYS` in `src/app/runtimeConfig.ts`; Task 10.4.1 parity audit confirmed every key is `IPC complete` and defaults to `'tauri'` in desktop). `chatToolApproval` and `gitReview` have no independent key: they route with `chatStreaming` and `scm` respectively (IPC partial / shared aggregate, kept as-is by the parity decision). `capability` is a Retained frontend slot with no feature key and a fixed Mock projection. If a future key needs "mock until parity", extend the per-key default inside `createDefaultRuntimeConfig`; do not scatter defaults elsewhere.

Real read routes do not authorize Mock mutations. Until Task 5.1.1 provides the persisted chat writer, `isChatRuntimeAvailable(config)` is true only when Conversation Catalog, Transcript, and History Search all resolve to the shared Mock aggregate. Any real chat-history route keeps reads available but disables Mock composer, queue, stream, tool, and context mutations.

## Adding A New Feature Key (new Tauri service)

Do all of the following in the same change; the security gate fails on partial updates:

1. Add the key to the inline `features` type literal in `RuntimeConfig` (keep it a TypeLiteral).
2. Add the key to `RUNTIME_FEATURE_KEYS` and to the `features` construction in `createDefaultRuntimeConfig` (compile errors will point at any omission).
3. Add the key to `runtimeFeatureKeys` in `scripts/security-capability-policy.json`, and any new `Tauri*` import to `compositionImports`. This is a security review, not baseline regeneration — see [Security And Capability Gate](./security-capability-gate.md).
4. Add one routing ternary in `createAppServices` using `isMock(config.features.<key>)`. Gated high-risk slots additionally require their prerequisites and denial evidence before a real constructor is allowed.
5. Add tests: `runtimeConfig.test.ts` (key consistency, per-key override), `createAppServices.test.ts` (key switched to Tauri with `globalThis.isTauri === true`; browser fallback to Mock), and keep the Mock fallback until parity acceptance.
6. Run `pnpm check:security`, `pnpm test --run`, `pnpm build`.

Do not reserve feature keys for services without a real Tauri implementation.

## Rollback

Rolling a service back to Mock is a config change of one key and never requires reverting data. If only one of two aggregate-coupled keys is rolled back, the dependent operation must fail closed until both effective sources match; do not copy state across implementations to hide the mismatch.
