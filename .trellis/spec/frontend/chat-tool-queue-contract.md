# Chat Tool Approval and Turn Queue Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code adds structured tool activity to a Chat assistant response, asks for a one-shot tool decision, follows an active tool-aware run after a scope change, or queues a later user turn while the current response is active. C06 is deterministic and Mock-first; C07 adds queue-token projection and compaction-before-claim ordering. Persistent permission policy belongs to S02; real terminal, filesystem, network, MCP, provider protocol, Rust IPC, and database execution are separate work.

## 2. Signatures

```typescript
interface ChatToolApprovalService {
  getScopeState(input: ChatToolScopeInput): Promise<ChatToolScopeState>;
  followScope(input: ChatToolFollowInput, onUpdate: ChatStreamingListener): Promise<ChatStreamingResult | null>;
  decideToolCall(input: ChatToolDecisionInput): Promise<ChatToolDecisionResult>;
}

interface ChatTurnQueueService {
  list(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  enqueue(input: SendChatMessageInput): Promise<ChatTurnQueueEnqueueResult>;
  remove(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot>;
  pause(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  resume(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  claimNext(input: ChatComposerScopeInput): Promise<ChatTurnQueueClaimResult>;
  complete(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot>;
  block(input: ChatTurnQueueBlockInput): Promise<ChatTurnQueueSnapshot>;
}

class ChatTurnQueueController {
  consumeNext(
    input: ChatComposerScopeInput,
    onUpdate: ChatTurnQueueListener,
  ): Promise<ChatTurnQueueConsumeResult | null>;
}
```

`ChatAssistantResponseSnapshot.toolCalls` is an ordered collection of `ChatToolCallSnapshot`. A call owns stable `id`, assistant message/run/attempt identity, typed tool metadata, typed display fields, approval reason, lifecycle timestamps, and an optional typed result. A queue snapshot owns `workspacePath`, `conversationId`, `paused`, and FIFO `items`; each item owns stable content/context, fixture-owned `estimatedTokens`, position, `queued | sending | blocked`, timestamps, and an optional error.

## 3. Contracts

- Tool calls remain structured activity inside the owning assistant message. Do not create synthetic `tool` or `system` transcript rows, and do not index tool input/result in C02 user search.
- A05 delegation testing is not a C06 tool call or approval. It creates no tool activity/result/decision, queue item, assistant stream, transcript row, or persistent permission state; C06 lifecycle and FIFO behavior remain unchanged.
- The legal call graph is `awaitingApproval -> approved -> running -> succeeded|failed`, `awaitingApproval -> rejected`, or any active call to `cancelled` on stop. Identity, order, input, reason, and owning run/attempt are immutable. At most one call may be active in a run.
- Exact prompts `演示 tool approval 与结果` and `演示 tool execution 失败` select the C06 success and typed-failure plans. All other C05 fixtures keep their existing event order.
- `decideToolCall` accepts only the current scope/message/run/attempt/call and only the first approve/reject decision. Approve continues deterministic Mock execution; reject records a denied result and the assistant explains it before completing.
- Tool execution failure is a business result (`kind: 'error'`) followed by normal assistant explanation/completion. Runtime or service failure remains the C05 failed-assistant path.
- Stop resolves a pending approval, cancels an approved/running call, preserves partial thinking/content/usage, and makes later decisions/results stale. Retry reuses the assistant message ID/sequence, increments attempt, assigns a new run ID, clears old tool activity, and creates new call IDs.
- `getScopeState` rehydrates the canonical active assistant snapshot. `followScope` attaches to the active completion; if the run finishes between state lookup and subscription, it must return the canonical terminal message instead of leaving React on an active snapshot.
- Queue enqueue uses the same `canonicalizeChatSubmission` rules as direct C04 send. Stored content/context are immutable, positions are projected from array order, and queued items do not consume transcript sequence or become searchable until C04 accepts them.
- Queue validation receives the current Model projection from the same `MockProviderModelStore` instance as settings, Composer, and Streaming. Queue code must not own a Provider/Model array; catalog changes affect validation without changing FIFO semantics.
- `estimatedTokens` is a non-negative fixture-owned projection. C07 sums all canonical pending items into `projectedQueuedTokens`; that sum never enters current `usedTokens`.
- Consumption order is `claim FIFO head -> C04 send -> complete/remove head -> C05/C06 start`. A send failure blocks the same head and pauses the scope. Never remove before send acceptance and never retry an already accepted user message as a queue item.
- Only queued/blocked items may be removed. Resume clears the blocked head back to queued, clears its error, and unpauses. One scope may have at most one sending head and one drain flight.
- Non-stop terminal outcomes auto-drain the next queued item while unpaused. Explicit stop pauses before stopping and preserves remaining items; only explicit resume restarts them. Removing the final item does not implicitly clear paused state.
- C07 changes the idle boundary: non-stop terminal refreshes/compacts context before the next `claimNext`. Resume first canonicalizes the queue, then completes pending compaction, then publishes the unpaused snapshot that permits exactly one drain flight.
- Compaction failure leaves queue items/order/status intact and blocks claim through the context interaction gate. Retry completion releases the existing head; never re-enqueue it.
- Canonical send/stream work may finish after a workspace/conversation switch. Callbacks are suppressed while another scope is active and the stale consume result remains `null`; if the owning scope becomes active again before completion, already validated canonical snapshots may project into that scope so an approval cannot become hidden. Returning also reloads queue/tool state and must not duplicate send or response creation.
- `ChatToolCallPanel` renders between thinking and assistant content. `ChatTurnQueuePanel` is a bounded tray above the composer. When the tray is visible, transcript/locator bottom padding must cover its maximum footprint; long values scroll or wrap locally and root horizontal overflow stays zero.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Blank scope, message/run/call ID, content, or queue error | `VALIDATION_ERROR`; canonical state is unchanged |
| Decision is duplicate, stale, cross-scope, wrong run/attempt, or not pending | `NOT_FOUND` or `VALIDATION_ERROR`; no tool continuation |
| Tool snapshot changes immutable identity/order/input or uses an illegal transition | Store/controller `VALIDATION_ERROR` or `IPC_ERROR` |
| More than one active tool call exists in one run | Store/controller rejects the snapshot |
| Runtime fails during tool execution plumbing | Active tool becomes a failed result as part of the failed assistant snapshot; no fake success |
| Queue item content/context is invalid, including a Model absent from the current shared catalog | Same C04 `VALIDATION_ERROR`; no enqueue |
| Queue item estimate is negative/non-integer | Controller `IPC_ERROR`; snapshot is rejected |
| Remove targets a sending item | `VALIDATION_ERROR`; item remains |
| Claim occurs while paused | Return `item: null` with the canonical snapshot |
| Another queue item is already sending | `VALIDATION_ERROR`; do not claim a second head |
| C04 send fails after claim | Head becomes `blocked`, error remains visible, queue becomes paused |
| Scope/epoch changes during list/action/consume/follow | Canonical work may finish; stale result resolves `null`; callbacks render only while their owning scope is active |
| Service returns mismatched scope, invalid FIFO position/status, or malformed assistant identity | Controller `IPC_ERROR` |
| Run finishes between rehydration lookup and follow subscription | Return the canonical terminal result and unlock the current scope |
| Pending/failed automatic compaction exists before claim/resume | Compact/retry first; `claimNext` remains blocked on failure |

## 5. Good / Base / Bad Cases

- Good: a tool request pauses one assistant run, the user approves, typed success renders in the same assistant card, and the assistant completes before FIFO drain starts the next queued turn.
- Good: the user stops while approval is pending; the call becomes cancelled, the queue remains paused, and resume later sends the unchanged head exactly once.
- Good: queued C04 send fails; the blocked head, canonical context, position, and error remain visible until explicit resume succeeds.
- Base: a legacy/C05 assistant message has no tool calls and renders unchanged; an idle scope with no queue has no queue tray.
- Bad: append a separate tool transcript row or search tool output. Tool activity is assistant metadata and C02 remains user-only.
- Bad: remove the queue head before C04 acceptance or re-enqueue it after a stale UI completion. Either path loses a turn or duplicates a user message.
- Bad: rehydrate an active snapshot, miss its terminal event before subscribing, and leave `responseActive=true`. `followScope` must fall back to the canonical terminal row.

## 6. Tests Required

- Domain/store: deep clones; owner identity; one-active-call rule; legal/illegal transitions; stop cancellation; retry call reset/new identity; queue position projection and detached context.
- Mock streaming/approval: exact success/failure fixtures; approve/reject; sensitive input; success/error/denied/cancelled result; stop while waiting/running; duplicate/stale decision; runtime failure; scope lookup; follower updates; terminal fallback race.
- Queue service: canonical enqueue against the shared current Model catalog; FIFO list/claim/complete; remove restrictions; pause/resume; blocked head retention; scope isolation; reset; deterministic runtime events/errors.
- C07 queue projection: default/exact/attachment estimates, detached copies, pending sum excluded from used context, compaction-before-claim order, failure retention, and resume-before-FIFO.
- Controllers: active-scope guards; malformed outputs; replacement epochs; stale canonical completion; owning-scope callback recovery; single claim; queue send failure; follow/decision identity validation.
- Components/AppShell: pending and disabled decision actions; success/failure/rejected/cancelled cards; long values; queue-mode Enter/IME behavior; immutable tray; remove/resume; auto-drain; explicit stop-pause; blocked recovery; scope switch/rehydration; C02-C05 regressions.
- Agent settings compatibility: simulated delegation receipts do not alter tool/queue snapshots, decisions, drain guards, or active response state.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and 1440x900/1024x768 browser captures. Assert root overflow is zero, queue/composer do not overlap, and the final message has non-negative clearance above the maximum bottom-surface footprint.

## 7. Wrong vs Correct

Wrong: append a synthetic tool message and remove a queue item before canonical send acceptance.

```typescript
messageStore.append({ role: 'tool', content: rawToolJson });
await queue.complete(action);
await composer.sendMessage(queuedTurnSendInput(item));
```

Correct: replace the owning assistant snapshot and complete the FIFO head only after the shared C04 contract accepts it.

```typescript
messageStore.replaceAssistantMessage(nextToolSnapshot);
const sent = await composer.sendMessage(queuedTurnSendInput(claimed));
const queue = await queueService.complete(chatTurnQueueActionInput(
  claimed.workspacePath,
  claimed.conversationId,
  claimed.id,
));
await streaming.startResponse(startChatResponseInput(
  sent.workspacePath,
  sent.conversationId,
  sent.message.id,
  sent.acceptedContext.modelId,
  sent.acceptedContext.modeId,
), listener);
```
