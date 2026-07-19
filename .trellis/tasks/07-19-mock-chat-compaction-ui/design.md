# Design: Mock Chat Context Compaction Flows

## Boundaries

```text
shared MockChatMessageStore + queue snapshots
  -> MockChatContextService
  -> typed budget/source/checkpoint state
  -> ChatContextController epochs + transition validation
  -> AppShell orchestration
       terminal -> compactIfNeeded -> queue drain/unlock
  -> ChatContextBudget UI + transcript checkpoint marker
```

- `src/domain/chatContext.ts` owns budget, source, checkpoint, action/update/result and clone/validation helpers.
- `src/contracts/ChatContextService.ts` exposes canonical scope state plus manual/automatic compaction.
- `MockChatContextService` reads the shared message source and fixture-owned context contribution catalog. It owns scope generation, checkpoints, pending/failed state and one compaction flight per scope.
- C07 may extend queued turns with fixture-owned `estimatedTokens`; `projectedQueuedTokens` is detached from current `usedTokens`.
- `ChatContextController` owns state/action epochs and validates arithmetic, threshold order, generation monotonicity, checkpoint identity/boundary, source ordering and stale output.
- `AppShell` remains the orchestration owner for direct C04->C05 work and C06 queue drain. It interposes `compactIfNeeded` only at idle lifecycle boundaries.

## Domain Model

```text
ChatContextScopeState {
  workspacePath
  conversationId
  generation
  status: healthy | warning | critical | compacting | failed
  automaticCompactionPending
  budget: {
    maxTokens
    usedTokens
    remainingTokens
    reservedTokens
    warningAtTokens
    criticalAtTokens
    projectedQueuedTokens
  }
  sources: ChatContextSourceSnapshot[]
  activeCheckpoint: ChatContextCheckpoint | null
  checkpoints: ChatContextCheckpoint[]
}

ChatContextCheckpoint {
  id
  generation
  trigger: manual | automatic
  status: compacting | completed | failed
  compactedThroughSequence
  beforeTokens
  afterTokens
  summary
  retainedFacts
  sources
  startedAt
  endedAt
  error
}
```

Source kinds are `system | history | checkpoint | attachments | memory | skills`. Injection state is `included | deferred | excluded`; only memory/skills use deferred/excluded in C07 fixtures. Token fields are non-negative integers and budget arithmetic is exact: `remainingTokens = max(0, maxTokens - usedTokens - reservedTokens)`.

## Budget Projection

The service projects contributions from canonical messages and fixture-owned estimators. This is a Mock product contract, not tokenization. Components receive only final typed values.

- Legacy seeded history has deterministic source totals by scope.
- Runtime accepted messages receive contribution metadata from a fixture factory; assistant tool activity and attachments may add typed contributions.
- A completed checkpoint replaces older history contribution with the checkpoint summary contribution while the full message store remains unchanged.
- Queue estimates remain projected-only until C04 acceptance. They are displayed but do not advance generation or current use.
- Exact prompt `演示 context 自动压缩与 checkpoint` marks the scope critical after its assistant reaches a non-stop terminal state.

## Lifecycle Orchestration

`compactIfNeeded(scope)` runs only when the scope has no active assistant/tool run and no sending queue head.

```text
direct response terminal
  -> refresh context
  -> if automatic pending: compact
  -> refresh transcript/context
  -> unlock composer or drain queue

queued response terminal
  -> refresh context
  -> if automatic pending: compact
  -> if queue unpaused: claim next FIFO head

explicit stop terminal
  -> queue remains paused
  -> do not auto compact
  -> wait for explicit resume

resume
  -> if automatic pending: compact first
  -> then claim next FIFO head
```

Manual compaction uses the same service operation with `trigger='manual'`. Repeated actions are locked by controller/action state and service single-flight. A failed compaction retains the previous generation/checkpoint and blocks automatic drain until retry.

## Checkpoint and Transcript Projection

Compaction never mutates `ChatMessage`. The transcript receives checkpoint snapshots separately and inserts a `ChatContextCheckpointMarker` after the last message whose sequence is `<= compactedThroughSequence`. The marker has no message ID/sequence and is excluded from search/locator source data.

The marker shows trigger, before/after budget, bounded summary and retained facts. The context detail surface lists recent checkpoints newest-first but the service keeps canonical order/generation.

## Scope and Race Handling

- Scope changes invalidate context state/action UI epochs independently from streaming/tool/queue controllers.
- A canonical compaction may finish while another scope is active. Its state is stored, but stale success/error resolves `null` for the old UI visit.
- Returning reloads context, queue and active run state. `compacting` keeps the composer/queue drain locked; completed/failed state renders without recreating the operation.
- Compaction and queue drain use separate per-scope single-flight guards. AppShell never lets both claim ownership of the same idle transition.
- C06's owning-scope callback recovery remains valid; a tool approval cannot be hidden by context refresh.

## UI Composition

- Add a compact budget control to the composer toolbar with status label and used/max values.
- Open an accessible bounded context detail surface containing budget bar, source breakdown, queued projection, injection states, manual/retry action and recent checkpoint.
- `compacting` disables direct send, queue resume and manual action but leaves stop behavior owned by active C05/C06 state.
- Keep context detail overlay inside the center viewport and above bottom surfaces. It must not increase root width or permanently increase transcript padding.
- Add checkpoint markers to transcript/locator rendering without changing message cards or C02 locator identity.

## Compatibility and Rollback

- Existing C03-C06 fixtures normalize to healthy/warning context state unless the exact C07 prompt or injected error is used.
- Search continues reading the full message store and filters `role='user'` before pagination.
- C05/C06 assistant message identity, tool calls, stop/retry and queue contracts remain unchanged except for optional context generation/checkpoint association if required by validation.
- No real provider/tokenizer, Tauri command, database, Memory/Skills service, global store or persistent checkpoint is added.
- Rollback is the single C07 feature commit; C06 remains fully functional without context UI/orchestration.

## Verification Strategy

- Domain/service tests prove arithmetic, source/injection projection, detached state, automatic/manual success/failure/retry, immutable completed checkpoints and reset.
- Controller tests prove scope/output validation, replacement epochs, stale completion and checkpoint transition rules.
- AppShell tests prove terminal-before-drain ordering, stop/resume behavior, tool/queue compatibility, compaction failure blocking and scope rehydration.
- Transcript/composer tests prove marker placement/search exclusion, accessible details, long summary bounds and busy/action locks.
- Browser checks cover healthy/critical/compacting/failed/completed states with and without queue/tool surfaces at 1440x900 and 1024x768.
