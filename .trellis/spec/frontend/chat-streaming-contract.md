# Chat Streaming Frontend Contract

## 1. Scope / Trigger

Use this contract whenever a successful Chat composer send starts an assistant response, a Mock fixture publishes thinking/content/usage snapshots, the user stops or retries a response, or AppShell projects an active assistant message into the transcript. C05 is Mock-first, C06 extends the snapshot lifecycle with structured tool activity, and C07 interposes typed context refresh/compaction after terminal results; follow the Provider/Model, tool/queue, and context-compaction contracts. Provider SDKs and transport streaming remain separate.

## 2. Signatures

```typescript
interface ChatStreamingService {
  startResponse(input: StartChatResponseInput, onUpdate: ChatStreamingListener): Promise<ChatStreamingResult>;
  stopResponse(input: ChatResponseActionInput): Promise<ChatStreamingResult>;
  retryResponse(input: ChatResponseActionInput, onUpdate: ChatStreamingListener): Promise<ChatStreamingResult>;
}

interface StartChatResponseInput {
  workspacePath: string;
  conversationId: string;
  triggerMessageId: string;
  modelId: string;
  modeId: 'agent' | 'plan' | 'ask';
}

interface ChatResponseActionInput {
  workspacePath: string;
  conversationId: string;
  assistantMessageId: string;
}
```

Every listener update is `{ kind, message }`, where `message` is a detached full `ChatMessage` snapshot. Results repeat `workspacePath`, `conversationId`, and the terminal assistant message.

## 3. Contracts

- Assistant metadata is optional on legacy messages and required for C05 responses: `triggerMessageId`, `runId`, `attempt`, `status`, `thinking`, `modelId`, `modeId`, `usage`, `startedAt`, `updatedAt`, `endedAt`, and `error`.
- Status is `pending | thinking | streaming | awaitingApproval | toolRunning | completed | stopped | failed`. Only the last three are terminal. `usage` is fixture-owned `{ inputTokens, outputTokens, totalTokens, elapsedMs }`; React never estimates tokens, duration, or billing.
- Start validates the same-scope trigger user message and composer model/mode, appends one empty assistant message at the next sequence, and emits `started -> thinkingDelta* -> contentDelta* -> usage -> completed|failed`.
- Model validation reads the current projection from the same `MockProviderModelStore` instance used by settings, Composer, and Turn Queue. Streaming must not retain a static Model array; a disabled or removed Model is rejected before a new assistant row is appended.
- Active-run identity is message-local. A monotonic generation may distinguish replacement/reset of the same assistant slot, but starting another workspace/conversation must not invalidate an existing run. Cancellation checks read the registered `activeRuns.get(assistantMessageId)` entry, not one global current-generation value.
- Stop waits for the owning run, preserves its latest thinking/content/usage snapshot, and returns `stopped`; it never fabricates completion or appends a second row.
- Retry is allowed only for current-scope `stopped|failed`. It keeps message ID, scope, sequence, created time, and trigger association; increments `attempt`, assigns a new `runId`, clears old partial/error/usage, and replaces the same store slot.
- C06 tool updates are full assistant snapshots and follow the immutable owner/order and legal-transition rules in `chat-tool-queue-contract.md`. Stop cancels active tool calls; retry clears old attempt tool calls before publishing the new run.
- `ChatStreamingController` owns the active scope and response epoch. It validates update kind/status, immutable identity, prefix growth, monotonic usage, terminal results, and stale success/failure. React consumes validated full snapshots rather than replaying deltas.
- AppShell marks the response active before the first update, so the composer cannot send a second turn. The composer action becomes `停止响应`; stopping/retrying has a distinct pending lock. Terminal snapshots refresh the canonical transcript while the live row remains an upsert projection.
- A terminal streaming update ends actual assistant activity, but AppShell may retain an internal idle-transition lock until C07 context refresh/compaction finishes. The composer receives actual assistant activity separately so terminal compaction cannot expose a stop button or queue mode.
- Non-stop terminal results call `ensureChatContextReady` before queue drain or composer unlock. `stopped` results refresh context only; stop never starts automatic compaction.
- Scope changes clear the current live/action projection and invalidate callbacks. The service may finish the old run in the background; reopening that scope reads its canonical partial/terminal message. Late events/errors never enter the new scope.
- Tool-aware rehydration uses `getScopeState` plus `followScope`. A run that becomes terminal between those calls must return its canonical terminal snapshot so `responseActive` cannot remain stuck.
- Transcript follow state starts for a new live message and remains active across rich-content/bitmap/Mermaid size changes through a content `ResizeObserver`. Only explicit user wheel/scrollbar intent may disable follow; layout-driven or programmatic scroll events must not do so. The last live/terminal row must remain above the absolute composer.
- The deterministic failure fixture trigger is `演示 assistant streaming 失败与重试`: attempt one fails with partial content and attempt two completes. C02 search still filters `role === 'user'` before pagination.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Blank scope/message/model fields | `VALIDATION_ERROR`; no append/replacement |
| Missing or non-user trigger | `NOT_FOUND`; no assistant row |
| Unknown mode or Model absent from the current shared catalog | `VALIDATION_ERROR` |
| Another active run in the same scope | `VALIDATION_ERROR`; other scopes remain active |
| Existing response for the trigger | `VALIDATION_ERROR` |
| Stop target is absent, terminal, wrong scope, or already stopping | `NOT_FOUND` or `VALIDATION_ERROR` |
| Retry target is absent or not `stopped|failed` | `NOT_FOUND` or `VALIDATION_ERROR` |
| Replacement changes immutable identity/trigger or skips an attempt | Store `VALIDATION_ERROR`; canonical row unchanged |
| Post-append runtime event error | Preserve partial snapshot and finalize `failed` with stable error |
| Update/result has wrong scope, identity, status, prefix, usage, or terminal shape | Controller `IPC_ERROR` |
| Scope/epoch changes during start/stop/retry | Resolve `null`; current scope UI/error/loading remains untouched |
| User scrolls away while streaming | Stop auto-follow until the viewport returns near the bottom or a new response starts |
| Non-stop terminal has automatic context pending | Keep next-turn transition locked until compaction completes or fails visibly |
| Stopped terminal is critical | Refresh projection only; do not compact or resume a paused queue |

## 5. Good / Base / Bad Cases

- Good: C04 accepts a user message, C05 emits detached thinking/content/usage snapshots, the transcript follows size changes, and completion unlocks the composer with one canonical assistant row.
- Good: the user stops after partial output, sees preserved usage and retry, then retries the same message ID/sequence as attempt two.
- Base: a legacy assistant message has no C05 metadata and renders through the existing rich-message path without status controls.
- Bad: conversation B starts while conversation A streams and a global generation comparison silently terminates A. Runs in different scopes must remain independent.
- Bad: UI appends every retry attempt as a new message or independently reduces deltas. Replace the canonical slot and consume service snapshots.
- Bad: a layout-driven scroll event disables follow after Mermaid/image expansion, pushing the live row under the composer. Track explicit user scroll intent and observe content resize.

## 6. Tests Required

- Store/domain: detached deep clones, same-scope trigger association, immutable replacement identity, attempt/run rules, reset, and user metadata rejection.
- Mock service: lifecycle event order, current shared Model validation, progressive snapshots/usage, two-scope concurrent completion, stop preservation, deterministic failure, same-slot retry, injected post-append failure, validation, and reset.
- Controller: active-scope rejection, update/result validation, replacement epoch, stale start/stop/retry success and failure, prefix/usage/tool-transition monotonicity, and terminal enforcement.
- C06 approval follow: pending scope lookup, follower updates, switch-away stale suppression, and terminal fallback when completion wins the subscription race.
- Transcript/response panel: pending/thinking/streaming/completed/stopped/failed, disclosure behavior, cursor, usage/error, retry lock, live upsert, ResizeObserver follow, and explicit user scroll-away.
- Composer/AppShell: automatic start, duplicate-send lock, stop action, failed same-slot retry, scope stale isolation/canonical reload, user-only search, and Pipeline separation.
- C07 integration: terminal-before-context ordering, no stop UI during terminal compaction, stopped no-auto behavior, compaction failure lock, and scope-return checkpoint rehydration.
- Full/visual gates: hardcoding, all Vitest tests, build, diff, task validation, plus 1440x900 and 1024x768 thinking/streaming/stopped/completed captures. Assert root horizontal overflow is zero, response/retry controls do not overlap, and last-message clearance above the composer is non-negative.

## 7. Wrong vs Correct

Wrong: cancel every older run whenever any response starts, then rebuild UI state from deltas.

```typescript
const generation = ++this.generation;
if (generation !== this.generation) return partial;
setMessage((current) => ({ ...current, content: current.content + delta }));
```

Correct: validate the registered message-local run and publish one detached snapshot from the canonical service/store path.

```typescript
const registered = this.activeRuns.get(active.assistantMessageId);
if (registered?.generation !== active.generation) return currentResult;

const stored = messageStore.replaceAssistantMessage(nextSnapshot);
listener(createChatStreamingUpdateFixture(kind, stored));
```
