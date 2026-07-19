# Chat Context and Compaction Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code projects model-context budget, source injection, queued-token estimates, automatic/manual compaction, checkpoint summaries, or the idle boundary between an assistant terminal result and the next composer/queue action. C07 is deterministic and Mock-first. Full `ChatMessage` history remains owned by the shared message store; real tokenizers, provider windows, persistence, Memory/Skills management, restore, rollback, and branching remain separate work.

## 2. Signatures

```typescript
interface ChatContextService {
  getScopeState(input: ChatComposerScopeInput): Promise<ChatContextScopeState>;
  compact(
    input: ChatContextCompactionInput,
    onUpdate: ChatContextCompactionListener,
  ): Promise<ChatContextCompactionResult>;
  followScope(input: ChatComposerScopeInput): Promise<ChatContextCompactionResult | null>;
}

interface ChatContextScopeState extends ChatComposerScopeInput {
  generation: number;
  status: 'healthy' | 'warning' | 'critical' | 'compacting' | 'failed';
  automaticCompactionPending: boolean;
  budget: ChatContextBudget;
  sources: ChatContextSourceSnapshot[];
  activeCheckpoint: ChatContextCheckpoint | null;
  checkpoints: ChatContextCheckpoint[];
}

interface ChatContextBudget {
  maxTokens: number;
  usedTokens: number;
  remainingTokens: number;
  reservedTokens: number;
  warningAtTokens: number;
  criticalAtTokens: number;
  projectedQueuedTokens: number;
}
```

Source order is `system -> history -> checkpoint -> attachments -> memory -> skills`. Injection state is `included | deferred | excluded`. A checkpoint owns stable `id`, target `generation`, `manual | automatic` trigger, `compacting | completed | failed` status, `compactedThroughSequence`, before/after tokens, summary, retained facts, source snapshots, timestamps, and optional error. Failed/compacting checkpoints use `afterTokens=null`; only completed checkpoints publish savings.

## 3. Contracts

- All values are camelCase domain DTOs. React imports the controller/domain contract and never reads fixture payloads, provider token data, arbitrary JSON, or transport fields.
- Budget arithmetic is exact: `remainingTokens = max(0, maxTokens - usedTokens - reservedTokens)`. `usedTokens` equals the ordered source-token sum. Thresholds satisfy `warningAtTokens < criticalAtTokens <= maxTokens`.
- Token values, thresholds, source contributions, compaction delay/content, and queue estimates are fixture-owned projections. Never derive them from JSX character counts, message counts, wall time, or a fake tokenizer.
- `projectedQueuedTokens` is the sum of canonical queued-item `estimatedTokens`; it never contributes to `usedTokens`, context generation, transcript sequence, or search before C04 acceptance.
- A completed checkpoint replaces older history only in effective-context projection. The shared `MockChatMessageStore` keeps every original message, ID, sequence, rich-content body, and C02 user-search eligibility unchanged.
- Automatic pending becomes true only when a critical projection has a non-stop terminal assistant message after the latest completed boundary. Explicit `stopped` does not create or execute automatic compaction.
- Manual compaction requires an idle scope: no active assistant/tool state and no `sending` queue head. One scope has at most one compaction flight. Duplicate/stale/cross-scope actions are rejected or resolve `null` through controller epochs.
- Lifecycle order is `non-stop terminal -> refresh context -> compact if pending -> queue claim or composer unlock`. Explicit stop is `pause queue -> stop -> refresh only`. Resume is `resume canonical queue -> compact pending context -> publish unpaused snapshot -> FIFO claim`.
- Success atomically advances one generation, appends an immutable completed checkpoint, clears automatic pending, and leaves messages/queue content/order untouched. Failure appends a visible failed attempt, preserves the previous generation and budget, retains pending queue items, and blocks drain until retry.
- `followScope` reattaches to a canonical compaction after scope return. Completion may persist while another scope is active, but an old visit's callbacks cannot project into the new scope.
- Scope rehydration may execute a never-attempted automatic pending transition that became terminal while another scope was active. It must not retry an `activeCheckpoint.status === 'failed'` attempt implicitly; only an explicit queue resume or the visible retry action may start that retry.
- Transcript projection inserts completed checkpoints after the loaded message whose `sequence === compactedThroughSequence`. A marker is not a `ChatMessage`, owns no message ID/sequence, and is never passed to search/locator data.
- Composer details remain inside the center viewport. At 1024px width the panel narrows with the center column, scrolls internally, stays above the composer, and must not create root horizontal overflow.
- Exact automatic fixture prompt: `演示 context 自动压缩与 checkpoint`.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Blank workspace/conversation or unknown trigger | `VALIDATION_ERROR`; no state mutation |
| Budget arithmetic, threshold order, source order, token integer, or source sum is invalid | Controller `IPC_ERROR` |
| Deferred/excluded source reports non-zero tokens | Controller `IPC_ERROR` |
| Automatic action has no pending flag | `VALIDATION_ERROR`; no checkpoint |
| Assistant/tool is active or a queue head is `sending` | `VALIDATION_ERROR`; compaction does not start |
| Another compaction flight exists in the scope | `VALIDATION_ERROR`; stable active checkpoint remains |
| Completion changes checkpoint identity/boundary or skips generation | Controller `IPC_ERROR` |
| Completed checkpoint is rewritten or omitted from later state | Controller `IPC_ERROR` |
| Runtime compaction error after start | Failed checkpoint, `afterTokens=null`, prior generation/budget/messages/queue retained |
| Scope/action epoch changes in flight | Canonical service work may finish; old UI result/update resolves `null` or is suppressed |
| Scope return loads a failed automatic checkpoint | Render the canonical failed state and keep drain blocked; do not call `compact` until explicit resume/retry |
| Stop reaches terminal while critical | Queue remains paused; refresh projection only; no automatic compact call |
| Resume sees pending/failed automatic state | Compact/retry before `claimNext`; failure keeps drain blocked |

## 5. Good / Base / Bad Cases

- Good: the exact prompt completes, becomes critical/pending, compacts to generation two, renders a non-message checkpoint, then claims the unchanged queued head exactly once.
- Good: automatic compaction fails; the UI shows the typed error and previous budget, search/transcript/queue remain complete, retry succeeds, then FIFO drain continues.
- Good: switching away and back after failure rehydrates the same failed checkpoint without another compaction call; an explicit resume/retry then advances the attempt exactly once.
- Base: a healthy scope shows ordered system/history/attachment/memory/skills projections and a manual action; pending queue estimates appear separately without changing used context.
- Base: switching away during compaction suppresses old callbacks; returning loads compacting/completed canonical state and follows the same checkpoint flight.
- Bad: delete old messages or rewrite their content to simulate savings. This breaks transcript identity and C02 locator/search.
- Bad: clear an unpaused queue or claim its head before pending compaction finishes. This loses the required terminal-to-next-turn boundary.
- Bad: calculate tokens from `content.length`, count queue items as used context, or add Memory/Skills CRUD to the projection surface.

## 6. Tests Required

- Domain: arithmetic, threshold labels, ordered source/injection validation, checkpoint terminal shapes, immutable completed transitions, generation monotonicity, transcript-entry projection, and deep clones.
- Queue fixtures/controller: deterministic `estimatedTokens`, detached snapshots, non-negative validation, and queue projection excluded from used tokens.
- Mock service: seeded/runtime contributions, exact prompt, manual/automatic success, failure/retry, single-flight, active/sending rejection, reset, follow race, scope isolation, immutable messages, and retained queue.
- Controller: active-scope guards, malformed arithmetic/source/checkpoint output, replacement epochs, stale success/failure, compacting-to-terminal validation, checkpoint rewrite rejection, and generation jumps.
- Components: healthy/warning/critical/compacting/failed labels, budget bar, source injection rows, queued projection, manual/retry locks, recent checkpoints, bounded long summary/facts, and failed accessibility.
- AppShell: terminal-before-claim order, manual marker without message mutation, failure blocking/retry, explicit stop no-auto behavior, pending resume-before-FIFO, tool approval compatibility, exact fixture, scope-return rehydration, and C02-C06 regressions.
- AppShell scope-return regression: a failed automatic checkpoint remains visible and `compact` call count stays unchanged until explicit resume/retry.
- Visual: 1440x900 and 1024x768 root overflow zero; context dialog inside the center viewport with positive composer gap; queue/tool surfaces non-overlapping; final message/checkpoint clearance non-negative.

## 7. Wrong vs Correct

Wrong: mutate canonical history and unlock/drain as soon as streaming returns.

```typescript
messageStore.deleteThrough(boundary);
setResponseActive(false);
await queue.claimNext(scope);
```

Correct: preserve history and interpose typed context orchestration at the idle boundary.

```typescript
const terminal = await streaming.startResponse(input, onUpdate);
if (terminal.message.assistant?.status === 'stopped') {
  await contextController.getScopeState(scope);
} else if (await ensureChatContextReady(scope.workspacePath, scope.conversationId)) {
  await drainQueuedTurns(scope.workspacePath, scope.conversationId);
}
```
