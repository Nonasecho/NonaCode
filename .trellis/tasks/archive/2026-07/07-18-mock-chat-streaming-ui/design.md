# Design: Mock Chat Streaming and Thinking States

## Boundaries

```text
C04 ChatComposer success
  -> AppShell streaming coordinator
  -> ChatStreamingController
  -> ChatStreamingService
  -> MockChatStreamingService
  -> typed response scenario fixtures
  -> shared MockChatMessageStore

ChatStreamingController update callback
  -> AppShell active response state
  -> ChatTranscriptPanel live projection
  -> stop/retry controls

shared MockChatMessageStore
  -> MockChatTranscriptService
  -> MockHistorySearchService (user-only eligibility unchanged)
```

- `src/domain/chatStreaming.ts` owns response scope/input, assistant metadata, usage, event/update and result DTOs.
- `src/contracts/ChatStreamingService.ts` exposes start, stop and retry without Tauri/provider types.
- `src/mocks/fixtures/chatStreamingFixtures.ts` owns thinking/content chunk plans, progressive usage, failure outcomes and retry-success plans.
- `MockChatMessageStore` gains detached lookup/replace operations with immutable identity validation.
- `MockChatStreamingService` owns active-run state, deterministic event progression, stop flags, failure finalization and same-slot retry.
- `src/features/chat-streaming/ChatStreamingController.ts` owns active scope and response epoch; it validates every callback update and terminal result before forwarding them.
- `ChatTranscriptPanel` renders optional assistant metadata and a live message projection; it remains the owner of message presentation and rich content rendering.
- `ChatComposer` receives response activity/stopping props. C05 changes only the final action control and editing lock; C04 configuration/draft/context behavior remains intact.
- `AppShell` coordinates C04 success with C05 start and owns only the current-scope live response/action state.

## Domain Model

`ChatMessage` receives optional assistant-only metadata while existing C03 fixture messages remain source-compatible:

```text
assistant?: {
  triggerMessageId
  runId
  attempt
  status: pending | thinking | streaming | completed | stopped | failed
  thinking
  modelId
  modeId
  usage: { inputTokens, outputTokens, totalTokens, elapsedMs } | null
  startedAt
  updatedAt
  endedAt
  error
}
```

Invariants:

- `assistant` is valid only for `role='assistant'`.
- `triggerMessageId` identifies a same-scope user message with lower sequence.
- message `id`, scope, role, sequence and `createdAt` never change after append.
- thinking/content/usage/status/run/attempt timestamps are mutable only through store replacement.
- legacy assistant fixtures without metadata render as completed C03 messages.

Service contract shape:

```text
startResponse(input, onUpdate) -> terminal ChatStreamingResult
stopResponse({ scope, assistantMessageId }) -> terminal ChatStreamingResult
retryResponse({ scope, assistantMessageId }, onUpdate) -> terminal ChatStreamingResult
```

Each update contains an event kind and a detached full assistant `ChatMessage`. Full snapshots keep React/controller consumers from replaying partial delta logic differently from the store.

## Deterministic Streaming Lifecycle

Start validates the trigger user message and accepted C04 model/mode, rejects another active response in the same scope, appends one empty assistant message with the next sequence, then emits fixture events in order:

```text
started -> thinkingDelta* -> contentDelta* -> usage -> completed
```

The fixture layer selects a deterministic plan from the user content and attempt. The default plan completes. A typed failure-demo prompt produces a partial first attempt ending in `failed`; attempt two uses the retry-success plan. Runtime error injection after append is converted into the same visible failed terminal state. Validation/pre-start failures reject without append.

`ScenarioRuntime` supplies ID, timestamps, delay, event log and injected errors. Fixture events supply deltas and progressive usage/elapsed snapshots; UI never tokenizes content or reads wall-clock time.

## Stop and Retry

The service keeps an active record per assistant message with a generation and `stopRequested` flag. `stopResponse` validates current scope/message, logs/delays through the runtime, marks the flag and awaits the streaming loop's terminal snapshot. The loop checks the flag before applying the next fixture event and replaces the message with `stopped`, preserving the latest partial content/thinking/usage.

Retry accepts only stopped/failed assistant messages. It replaces the same message slot with:

- identical ID/scope/sequence/createdAt/trigger association;
- `attempt + 1` and a new runtime `runId`;
- empty content/thinking, null usage/error/endedAt and pending status.

It then runs the selected retry fixture. Completed messages are not retryable in C05.

## Race and UI State

`ChatStreamingController.setActiveScope()` invalidates callback and completion epochs. A newer start/retry replaces an older request. Stop delegates against the current assistant without invalidating the owning run; same-scope duplicate actions are blocked in UI and rejected in the service.

AppShell marks the response active before awaiting the first update, so C04 cannot submit a second turn. Current updates set the live message; terminal completion unlocks the composer and refreshes C03. Scope change clears only the active UI projection and invalidates callbacks; the Mock service may finish in the background, and a later transcript load reads its canonical terminal snapshot.

The transcript merges `liveMessage` over the paged row with the same ID and auto-follows only when the viewport is already near the bottom or the response just started. Thinking is expanded while active and becomes user-toggleable at terminal state. Stopped/failed rows expose retry; active rows do not.

The composer send control becomes `停止响应` while active. Context controls and textarea are disabled because C06 owns queued turns. Stop has a distinct in-flight state so repeated clicks are impossible.

## Compatibility and Rollback

- C03 plain assistant fixtures keep rendering unchanged because assistant metadata is optional.
- C04 send/configuration contracts remain source-compatible; AppShell consumes `acceptedContext` to start C05.
- C02 continues filtering `role='user'` before pagination, so thinking/content never become search results.
- C06 can extend assistant/tool/queue state later without changing C05 attempt identity.
- No dependency, Rust command, IPC DTO, provider SDK, database or hardcoding baseline change is required.
- Rollback is the single C05 feature commit; C04 returns to non-streaming user acceptance with existing transcript refresh.

## Verification Strategy

- Store/service/controller unit tests cover identity invariants, lifecycle order, progressive snapshots, stop/failure/retry/reset and stale callbacks/results.
- Transcript/composer tests cover every visible state and accessible action.
- AppShell tests prove C04 auto-start, send lock/stop/retry, scope isolation, canonical reload and user-only search compatibility.
- Full hardcoding/test/build/diff/task gates and 1440x900/1024x768 browser captures cover active thinking, streaming content, stopped/retry and completed usage states.
