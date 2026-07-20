# Agent and Delegation Settings Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the Mock Agent/Subagent template catalog, projects Agent Model preferences, edits delegation routes, tests a delegation route, or changes the Settings section tabs. A05 is deterministic, session-memory, and non-executing. It does not invoke a Model, start an Agent, create a worktree, send a Chat message, create a tool approval, write Message Bus/Todo state, persist configuration, or add a backend capability.

A06 owns Stage workflow/model binding but does not add Stage-to-Agent binding. A07 owns execution policy, orchestration, worktrees, Message Bus, and Todo. C06 owns Chat tool approval and turn queue behavior. None of those behaviors belong to this contract.

## 2. Signatures

```typescript
interface AgentCatalogService {
  loadCatalog(): Promise<AgentSettingsSnapshot>;
  mutateCatalog(input: AgentSettingsMutationInput): Promise<AgentSettingsSnapshot>;
}

interface DelegationService {
  testDelegation(input: DelegationRequestInput): Promise<DelegationReceipt>;
}

interface AgentSettingsSnapshot {
  revision: number;
  modelCatalogRevision: number;
  capabilities: {
    catalog: 'simulated';
    delegation: 'simulated';
    execution: 'unavailable';
    persistence: 'session-only';
  };
  defaultOrchestratorId: string;
  defaultModelId: string;
  availableModels: AgentModelOption[];
  templates: AgentTemplate[];
  routes: DelegationRoute[];
}

interface DelegationReceipt {
  outcome: 'simulated';
  executionOccurred: false;
  agentRevision: number;
  modelCatalogRevision: number;
  route: DelegationRoute;
  source: DelegationIdentitySnapshot;
  target: DelegationIdentitySnapshot;
  effectiveTargetModel: AgentModelOption;
  taskSummary: string;
}
```

Every catalog mutation and delegation request carries both `expectedRevision` and `expectedModelCatalogRevision`.

## 3. Contracts

- `src/domain/agentSettings.ts` owns camelCase DTOs, bounds, presentation labels, complete snapshot/receipt validation, detached clone helpers, Model projection, and the exhaustive mutation union. React does not create Agent templates, routes, or Model options.
- `src/domain/agentSettingsForm.ts` owns form-to-mutation normalization. Forms trim authored fields before the service boundary and preserve both rendered revisions.
- `src/mocks/fixtures/agentSettingsFixtures.ts` owns built-in/custom identities and delegation routes. Fixture collections are never duplicated in components, controllers, or services.
- One `MockAgentSettingsStore` owns Agent revision, default orchestrator, templates, routes, and reset generation. It stages and validates a complete detached state, commits once, and leaves canonical state unchanged on every failure.
- A catalog always has one enabled default orchestrator. Zero enabled Subagents and zero routes are valid. Built-ins cannot be removed; a custom template referenced by a route cannot be removed; duplicate source/target route pairs are invalid.
- `createAppServices` injects the same `MockProviderModelStore` into Provider settings, Composer, Queue, Streaming, and Agent settings. A05 owns no Provider/Model array.
- A template keeps `preferredModelId`. Reads project `effectiveModelId` from the current enabled A04 catalog. An unavailable preference falls back to A04's canonical default without changing Agent revision or stored preference; re-enabling it restores the preferred Model.
- Mutations and delegation tests reject stale Agent or Model catalog revisions atomically. They never silently write against a changed A04 catalog.
- `MockAgentSettingsService` logs operation keys only, uses deterministic runtime IDs/time/delay/error/reset behavior, and returns detached values. Runtime events and errors never add template instructions or delegation task summaries.
- Delegation testing is stateless. It validates one enabled route and enabled endpoints, then returns one deterministic receipt with `executionOccurred=false`. It creates no run/history, process, Model call, transcript row, queue item, tool call, Pipeline, worktree, Message Bus/Todo item, file write, or persisted setting.
- `AgentSettingsController` owns independent read, mutation, and delegation epochs. Replacement/cancellation makes late success and failure resolve `null`; only current output is runtime-validated and cloned. Mutation invalidates pending delegation output.
- AppShell keeps one `AppView='settings'` and a `providers | agents | stages | execution` section. It lazy-loads only the active section, cancels the section being left, cancels all four controllers on Settings exit, isolates section errors/tokens, and preserves detached snapshots plus Chat/workspace/conversation state.
- Generic Agent mutation retry stores only `RetriableAgentSettingsMutationInput`: toggle, remove, and default-selection operations containing IDs/booleans. Template/route authored content and delegation task summaries stay component-local and require explicit form resubmission.
- The Agent view uses bounded template/detail panes plus unframed route and delegation sections. It exposes loading/error/retry, valid no-Subagent/no-route states, pending locks, local validation, destructive confirmation, fallback copy, and an explicitly simulated receipt without nested cards or root overflow.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Invalid/duplicate template or route identity, wrong kinds, duplicate endpoint pair, or over-bound text | `VALIDATION_ERROR`; canonical Agent state unchanged |
| Mutation leaves no enabled orchestrator or invalid default | `VALIDATION_ERROR`; no partial commit |
| Built-in removal or referenced custom-template removal | `VALIDATION_ERROR` |
| Missing template/route | `NOT_FOUND` |
| Stale Agent or Model catalog revision | `VALIDATION_ERROR`; refresh before resubmission |
| Preferred Model later becomes unavailable | Read-only canonical fallback; preference and Agent revision unchanged |
| Disabled route or endpoint during delegation test | `VALIDATION_ERROR`; no receipt/run |
| Malformed current snapshot/receipt or mismatched request identity/revision | Controller `IPC_ERROR` |
| Read/mutation/delegation is replaced, tab changes, or Settings closes | Resolve `null`; current section state and notification stay untouched |
| Authored template/route mutation fails | Local form draft remains; generic retry unavailable |
| Content-free toggle/remove/default mutation fails | Detached explicit retry may be offered |
| Delegation fails | Task summary remains only in the mounted form; explicit resubmit only |

## 5. Good / Base / Bad Cases

- Good: the user edits a template against the current Agent and Model revisions, receives one detached catalog revision, tests an enabled route, and sees a deterministic receipt that explicitly reports `executionOccurred=false` without changing Chat, Pipeline, queue, tool, worktree, or persisted state.
- Good: A04 disables a preferred Model, the next Agent refresh preserves `preferredModelId`, projects the canonical default with `bindingStatus='fallback'`, and restores the preferred effective Model when A04 re-enables it without changing the Agent revision.
- Base: a valid catalog has no enabled Subagent or no delegation route. The settings surface renders an explicit unavailable/empty state while template editing and the enabled default orchestrator remain usable.
- Base: switching among Provider, Agent, Stage, and Execution settings cancels only the section being left, preserves each detached canonical snapshot, and reloads the destination from its owning service without clearing Chat drafts or workspace/conversation selection.
- Bad: a component duplicates Model options, silently submits stale revisions, or treats a delegation receipt as an Agent run. These paths split canonical state or claim execution that never occurred.
- Bad: runtime events, generic retry state, notifications, or errors retain authored instructions, route text, credential data, or delegation task summaries. Authored content stays in the initiating local form and requires explicit resubmission.

## 6. Tests Required

- Domain/fixtures: identity/bounds, detached clones, default invariant, valid no-Subagent/no-route state, Model fallback/restore, complete snapshot/receipt validation, and content-free retry projection.
- Store/service: template and route CRUD, referenced-template protection, stale dual revisions, atomic rollback, deterministic default fallback, delegation route/endpoint checks, event redaction, reset during delayed work, detachment, and separate-instance isolation.
- Composition: one shared Provider/Model store across A04, Composer, Queue, Streaming, and A05; current fallback and restored preference; no independent production Model array.
- Controller: malformed output, independent epochs, rapid replacement, cancellation, mutation-invalidated delegation, and request/receipt correspondence.
- Component/AppShell: tabs and keyboard semantics, active-section lazy load/cancellation, section error isolation, all template/route/delegation workflows, authored draft preservation, content-free retry, receipt/error states, Header pressed state, Composer/Pipeline exclusion, Chat draft preservation, and navigation/tab stale-result suppression.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, Trellis task validation, Mock-backed Tauri debug build, and 1440x900/1024x768 real-browser overflow checks.

## 7. Wrong vs Correct

Wrong: duplicate Models and make a delegation test look like execution.

```typescript
const models = ['gpt-5-codex', 'claude-sonnet'];
await agent.run({ routeId, taskSummary });
```

Correct: read the shared catalog and return a non-executing receipt through typed ports.

```typescript
const snapshot = await agentCatalog.loadCatalog();
const receipt = await delegation.testDelegation({
  expectedRevision: snapshot.revision,
  expectedModelCatalogRevision: snapshot.modelCatalogRevision,
  routeId,
  taskSummary,
});
// receipt.executionOccurred is always false.
```
