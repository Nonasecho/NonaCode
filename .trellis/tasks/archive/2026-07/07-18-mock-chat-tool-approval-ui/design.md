# Design: Mock Chat Tool Approval and Queue Flows

## Boundaries

```text
C06 tool fixture branch
  -> MockChatStreamingService active run
  -> structured tool call on assistant snapshot
  -> approval gate
  -> approved/rejected Mock result branch
  -> existing C05 terminal result

ChatComposer queue-mode submit
  -> ChatTurnQueueController
  -> ChatTurnQueueService canonical FIFO store
  -> claim head
  -> ChatComposerService.sendMessage
  -> ChatStreamingService.startResponse
  -> shared MockChatMessageStore
```

- `src/domain/chatTools.ts` owns tool definition, input field, call status, decision, result and scope-state DTOs.
- `src/domain/chatTurnQueue.ts` owns queue item, snapshot, action and consume DTOs.
- `src/contracts/ChatToolApprovalService.ts` exposes current-scope state plus one-shot approve/reject.
- `src/contracts/ChatTurnQueueService.ts` exposes canonical enqueue/list/remove/pause/resume/claim/complete/block primitives. It does not call Tauri or execute tools.
- `MockChatStreamingService` implements both C05 streaming and C06 approval contracts so one active-run record owns the approval gate, stop flag and continuing event stream.
- `MockChatTurnQueueService` owns scope-local FIFO state. It receives the shared runtime and reuses extracted C04 submission canonicalization instead of duplicating model/mode/cwd/attachment validation.
- `ChatToolApprovalController` owns current-scope action epochs and validates service snapshots before forwarding them.
- `ChatTurnQueueController` owns current-scope list/action epochs and the canonical consume orchestration across queue, composer and streaming services.
- `AppShell` projects only the active scope's live assistant, approval action, queue snapshot and drain state. Services/stores remain canonical.

## Domain Model

`ChatAssistantResponseSnapshot` gains an ordered `toolCalls` collection. Existing messages and C05 fixtures use an empty collection after normalization.

```text
ChatToolCallSnapshot {
  id
  assistantMessageId
  runId
  attempt
  tool: { id, label, description }
  inputFields: [{ name, label, value, sensitive }]
  approvalReason
  status:
    awaitingApproval | approved | rejected | running |
    succeeded | failed | cancelled
  requestedAt
  decidedAt
  startedAt
  endedAt
  result: null | {
    kind: success | error | denied | cancelled
    summary
    output
    error
    durationMs
  }
}
```

Tool input is a typed display projection, not arbitrary JSON. C06 does not expose secrets; `sensitive=true` values render masked. Tool IDs and display metadata live in fixtures/catalog boundaries, never JSX.

Assistant active statuses add `awaitingApproval` and `toolRunning`. Streaming update kinds add requested/approved/rejected/started/succeeded/failed/cancelled tool transitions. The controller validates:

- message/run/attempt/call identity and call ordering are immutable;
- only one call is awaiting approval per run;
- new calls append; existing calls cannot disappear or reorder;
- status follows the legal one-way graph;
- decision/result/timestamps appear only in states that own them;
- content/thinking/usage retain C05 prefix and monotonic rules.

`ChatTurnQueueSnapshot` is scope-local:

```text
ChatTurnQueueSnapshot {
  workspacePath
  conversationId
  paused
  items: ChatQueuedTurn[]
}

ChatQueuedTurn {
  id
  workspacePath
  conversationId
  content
  context
  position
  status: queued | sending | blocked
  createdAt
  updatedAt
  error
}
```

The store array is the FIFO source of truth; `position` is projected on every detached snapshot. Content/context become immutable after enqueue. Only status/timestamps/error change during claim/block/resume.

## Tool Lifecycle

Default C05 plans remain unchanged. Two exact C06 fixture prompts select tool-aware plans:

```text
thinking
  -> toolRequested / awaitingApproval
  -> wait for decision or stop

approve
  -> approved
  -> toolStarted / running
  -> toolSucceeded OR toolFailed
  -> assistant content explanation
  -> completed

reject
  -> rejected + denied result
  -> assistant content explanation
  -> completed

stop while waiting/running
  -> cancelled result
  -> assistant stopped
```

The active run stores an approval resolver keyed by assistant message ID and call ID. `decideToolCall` validates scope/message/run/attempt/call and atomically records the first decision before resolving the run. Stop resolves any approval wait as cancellation and prevents later fixture events. Retry clears old tool calls and generates a new run/call identity.

Tool execution is only delayed fixture progression. A failed tool result is business output, not a thrown transport error; the assistant completes with a typed explanation. Runtime injection errors still follow C05 failed-assistant behavior.

## Queue Lifecycle

When no response is active, ChatComposer keeps the C04 direct-send path. During an active/waiting/running response, it switches to queue mode while leaving content/context editable and exposes stop as a separate control.

Enqueue canonicalizes the exact C04 submission before storing it. On success the composer clears draft/attachments and retains cwd/model/mode just like direct send. Queue items are immutable FIFO snapshots; UI may remove only `queued` or `blocked` items.

`ChatTurnQueueController.consumeNext` performs one canonical turn:

1. claim the FIFO head (`queued|blocked -> sending`);
2. call `ChatComposerService.sendMessage` with the stored canonical snapshot;
3. on send failure, mark the same head `blocked`, preserve its position/error and pause the scope;
4. on send success, complete/remove the queue item because the user message now exists canonically;
5. start the assistant through the shared streaming service and forward validated updates only to the current UI epoch;
6. let the canonical send/stream finish even if the user changes scope; stale UI callbacks/results resolve `null`.

This ordering prevents both message loss and duplicate user-message append. A scope change after C04 acceptance cannot requeue the consumed item. Remaining items stay queued and resume draining when that scope is active again.

The consume promise remains stale after a scope epoch change, but its validated canonical queue/stream snapshots may project again if the same owning scope becomes active before that consume finishes. AppShell keeps queue mode active through this in-flight gap, preventing a direct concurrent send and keeping a later tool approval visible.

Non-stop terminal outcomes schedule the next consume when the active scope is idle. Explicit stop first pauses the queue, then stops the response. Resume clears a blocked head's error/status back to queued, unpauses the scope and drains one item. The drain ref/epoch permits only one claim per scope at a time.

## Scope, Rehydration and Races

`ChatToolApprovalService.getScopeState` returns the active tool-aware assistant snapshot, if any. On workspace/conversation change AppShell:

- invalidates approval/queue UI epochs;
- clears only live/action projections;
- loads the new scope's queue snapshot and active tool state;
- derives `responseActive`, stop availability and pending approval from canonical state;
- ignores late old-scope list/action/update/error callbacks.

Background runs remain message-local as in C05. Approval gates can remain pending while another scope streams. Returning to the old scope restores the pending card and actions instead of creating a second run.

If a run becomes terminal after `getScopeState` resolves but before `followScope` subscribes, the service returns the canonical terminal message from the shared store. React must not keep the earlier active snapshot or leave the composer in queue mode after this lookup/subscription race.

## UI Composition

- `ChatToolCallPanel` renders inside `ChatAssistantResponsePanel`, between thinking and assistant content.
- Pending approval shows tool identity, reason, masked/typed input fields and approve/reject buttons. Action pending disables both.
- Terminal tool cards show approved/rejected/cancelled/result state, bounded output and accessible error/status text.
- `ChatTurnQueuePanel` is a bounded tray attached to the composer. It shows FIFO position, content preview, context summary, blocked/paused feedback, remove buttons and one resume action.
- Queue tray uses a maximum height with internal vertical scrolling. Transcript bottom clearance accounts for the tray's maximum footprint; root width never grows.
- Queue mode keeps Enter-to-submit, Shift+Enter and IME rules. The primary action labels queueing distinctly; stop remains separately reachable.

## Compatibility and Rollback

- Legacy assistant fixtures without tool metadata normalize to an empty list and render exactly as C03/C05.
- C05 default/failure/retry behavior remains unchanged unless an exact C06 fixture prompt is used.
- C02 keeps filtering `role='user'` after message-source projection; queue/tool metadata never enters search.
- Right-sidebar `ToolAction` launchers are not agent-executable tools and remain a separate F03/T01 catalog.
- No Redux/Zustand, Rust command, IPC DTO, database, provider SDK, terminal, MCP or persistent permission is added.
- Rollback is the single C06 feature commit; C05 returns to response-active composer locking and no approval/queue surface.

## Verification Strategy

- Domain/store/service tests prove legal tool transitions, one-shot decisions, cancellation, retry identity, FIFO snapshots and detached clones.
- Controller tests prove output validation, replacement epochs, canonical stale completion, no duplicate claim and scope rehydration.
- Component/AppShell tests prove approval branches, queue-mode submit, stop-pause/resume, blocked send retention, auto-drain and scope isolation.
- Focused C02-C06 regressions run before full hardcoding/test/build/diff/task gates.
- Browser validation covers approval pending, tool success/failure/rejection, queued/paused/blocked states and responsive clearance at 1440x900 and 1024x768.
