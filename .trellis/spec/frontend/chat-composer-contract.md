# Chat Composer Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code loads Chat composer configuration, stores a conversation-scoped draft/context, accepts a user message, connects it to transcript/search projections, or applies the C05-C07 response/queue/stop/context behavior. C04-C07 are Mock-first; follow `provider-model-settings-contract.md` for A04 model availability, `chat-tool-queue-contract.md` for queued turns, and `chat-context-compaction-contract.md` for budget/compaction. Real file selection, Provider SDK/authentication, Rust storage, and remote send remain separate tasks.

## 2. Signatures

```typescript
interface ChatComposerService {
  loadConfiguration(input: ChatComposerScopeInput): Promise<ChatComposerConfiguration>;
  sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult>;
}

interface ChatComposerScopeInput {
  workspacePath: string;
  conversationId: string;
}

interface ChatComposerContext {
  workingDirectory: string;
  modelId: string;
  modeId: 'agent' | 'plan' | 'ask';
  attachments: ChatComposerAttachment[];
}

interface SendChatMessageInput extends ChatComposerScopeInput {
  content: string;
  context: ChatComposerContext;
}
```

`ChatComposerConfiguration` returns scope, read-only model/mode/working-directory options, deterministic attachment candidates, and `defaultContext`. `SendChatMessageResult` returns the same scope, the accepted `role='user'` `ChatMessage`, and canonical `acceptedContext`.

Limits are domain constants: `MAX_CHAT_MESSAGE_LENGTH = 12_000`, `MAX_COMPOSER_ATTACHMENTS = 4`, and `MAX_COMPOSER_ATTACHMENT_BYTES = 25 * 1024 * 1024`.

## 3. Contracts

- Composer domain DTOs are camelCase. UI imports the service/controller contract and never imports Mock fixtures, Tauri APIs, provider credentials, or transport shapes.
- `chatComposerFixtures.ts` owns mode/cwd/attachment business collections and the user-message factory. The enabled Model collection and default Model come only from the shared `MockProviderModelStore` projection. JSX and `MockChatComposerService` must not construct either catalog or `ChatMessage` objects inline.
- Known workspaces receive fixture-owned cwd/attachment options. Any non-empty dynamic workspace receives its root as the only cwd and no attachment candidates.
- `MockChatMessageStore` is the runtime source for C02 search, C03 transcript, and C04 send. `createAppServices` injects one store instance into all three services. Reads and appends return detached copies; reset restores `chatMessageFixture`.
- Send trims surrounding content, rejects blank/over-limit input, validates every selected option against the requested configuration, canonicalizes attachments by candidate ID, then appends one user message with runtime ID/time/event/error behavior and the next scope-local sequence.
- Attachment validation occurs in both UI and service. Duplicate IDs, more than four items, or total size above 25 MiB are rejected. A caller-supplied attachment name/path/size never overrides the canonical candidate.
- `ChatComposerController` owns independent configuration/send epochs. Scope change, cancellation, or a newer same-kind request makes late success and late failure resolve `null`. Current output must match request scope; send output must contain the trimmed current-scope user message.
- AppShell stores drafts by `chatComposerScopeKey(workspacePath, conversationId)`. The component stores selected context by the same key and reconciles cached values against every newly loaded configuration.
- AppShell passes the current Provider/Model catalog revision as `configurationVersion`. A version change reloads configuration without clearing the scoped draft; reconciliation retains a still-valid Model and falls back to `defaultContext.modelId` when the cached Model was disabled or removed.
- A05 Agent settings consumes the same Model projection without changing Composer modes or context. Entering either Settings tab hides Composer and preserves scoped drafts; a delegation test never calls `sendMessage`, appends transcript/search content, creates a Pipeline, or changes queue state.
- Successful send clears only that scope's draft and attachments, retains cwd/model/mode, and increments transcript refresh. Failure retains draft/context/attachments. Stale completion changes nothing in the current scope.
- Enter sends, Shift+Enter keeps a newline, and IME composition blocks accidental send. Loading/configuration error/missing conversation disables editing; configuration error exposes retry; in-flight send blocks duplicates.
- C05 marks `responseActive` before its first assistant update. With a C06 queue controller, textarea/context controls remain editable and submit becomes `加入发送队列`; `停止响应` remains a separate accessible action. Without a queue controller, the C05 editing lock remains the compatibility fallback.
- Queue enqueue uses the same canonical C04 validation, then clears only that scope's draft/attachments while retaining cwd/model/mode. Queue failure preserves draft/context. Pending items are immutable after acceptance and are rendered by the bounded tray, not the transcript.
- C07 adds a typed budget control to the context strip. The detail surface consumes `ChatContextScopeState`, not composer content, and shows queued-token projection separately from used context.
- Assistant terminal orchestration may keep the composer transition-locked while context refresh/compaction finishes. `responseActive` passed to the composer must still mean an actually active assistant so a terminal compaction does not render queue mode or a disabled stop control.
- `compacting`, failed automatic state, or automatic pending disables direct editing/send while keeping the budget/retry surface accessible. Manual/retry compaction is also disabled during active response/tool work or a `sending` queue head.
- Cwd/model/attachment options use accessible menus; modes use a segmented group; attachments use removable chips. The fixed-height bottom composer reserves transcript/locator padding. At narrow center widths the context strip scrolls horizontally without increasing root width.
- Main composer send never creates a Pipeline. Right Sidebar owns the independent Pipeline quick-create action.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty workspace, conversation, or trimmed content | `AppError` with `VALIDATION_ERROR`; no append |
| Content exceeds 12,000 characters | `VALIDATION_ERROR`; draft remains |
| Unknown cwd/mode/attachment ID or a Model absent from the current shared catalog | `VALIDATION_ERROR`; no append |
| Duplicate attachment, more than four, or total above 25 MiB | UI feedback and service `VALIDATION_ERROR`; no append |
| Runtime injects `chatComposer.loadConfiguration` error | Configuration error state with retry; editing disabled |
| Runtime injects `chatComposer.sendMessage` error | Draft/context/attachments remain; retry is available |
| Store receives duplicate ID or non-next sequence | `VALIDATION_ERROR`; store remains unchanged |
| Controller request differs from active scope | `VALIDATION_ERROR`; service is not called |
| Scope/epoch changes while load/send is pending | Resolve `null`; current UI state is untouched |
| Assistant response is active with C06 queue controller | Editing remains enabled; submit enqueues; stop is enabled only after an active assistant snapshot exists |
| Assistant response is active without queue controller | C05 compatibility lock disables editing/direct send |
| Stop is already pending | Stop control remains disabled until the terminal/stale result settles |
| Service returns mismatched scope/non-user/untrimmed message | `AppError` with `IPC_ERROR` |
| No active conversation | Explicit disabled composer; no send |
| Context is loading, compacting, failed, or automatic pending | Editing/direct send stays disabled; budget details remain available |
| Assistant is terminal but context transition is active | No queue-mode label or stop control; show context-compaction feedback |

## 5. Good / Base / Bad Cases

- Good: current configuration loads, the user selects cwd/model/Plan plus canonical attachments, sends once, sees the message immediately in transcript and user-only search, and retains cwd/model/mode with a cleared draft/attachment list.
- Base: a valid dynamic workspace has root-only cwd, no attachment candidates, and can still send a plain user message.
- Base: switching away and back restores each conversation's unsent draft/context while never sharing them with another workspace/conversation.
- Bad: a late send from conversation A clears conversation B's draft or refreshes B's transcript. Drop it through controller/component scope epochs.
- Bad: the main composer calls `PipelineService.create`. Chat acceptance and Pipeline quick-create are separate workflows.
- Bad: UI trusts caller attachment fields or duplicates fixture catalogs. Resolve IDs through the current configuration and keep catalogs in the fixture layer.

## 6. Tests Required

- Domain/store: scope-key distinction, detached input/context, initial list, next sequence, append identity/sequence rejection, detached reads, and reset.
- Mock service: known/dynamic configuration, shared current Model projection/default, canonical context/message, runtime ID/time/events/errors, trim/blank/length, invalid option IDs, duplicate/count/size limits, no-append failures, and reset.
- Controller: active-scope guards, independent replacement epochs, workspace/conversation stale success/failure, cancellation, and invalid configuration/send output.
- Component: loading/error/retry/no-scope, cwd/model/mode menus, add/dedupe/remove/count/size attachments, scope context restore, catalog-version reload with draft preservation/default fallback, Enter/Shift+Enter/IME, duplicate-send lock, failure preservation, and success clearing/retention.
- C05/C06 component/AppShell: queue-mode editing, distinct queue/stop actions, stop pending lock, automatic assistant start/drain, enqueue clearing/retention, paused/blocked tray, terminal unlock, and scope stale isolation.
- C07 component/AppShell: budget control/details, actual-assistant vs transition-lock separation, compaction feedback, failed retry access, and composer unlock only after ready context.
- Composition/AppShell: one shared message source, one shared Provider/Model store across settings/Composer/Queue/Streaming, published six-result `adapter` baseline before send, settings-to-Composer refresh, transcript refresh, search/locator visibility, draft/context isolation, no main-composer Pipeline create, and retained Right Sidebar create.
- Agent settings compatibility: tab entry/exit preserves drafts/context, shares but never duplicates the Model catalog, and delegation testing leaves Chat/queue/transcript/search unchanged.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and 1440x900/1024x768 browser checks. Assert root overflow zero, bounded menus/composer, locally scrollable context strip, final message above the composer, cleared draft/attachments, and retained mode.

## 7. Wrong vs Correct

Wrong: construct a message in the Mock service and route the main composer through Pipeline creation.

```typescript
const message = { role: 'user', content, /* business object inline */ };
await pipelineService.create({ cwd: workspacePath, taskSummary: content });
```

Correct: use fixture/store boundaries and refresh the transcript after typed Chat acceptance.

```typescript
const message = createComposerUserMessageFixture(id, workspacePath, conversationId, content, now, sequence);
const stored = messageStore.append(message);
const result = await chatComposerController.sendMessage(
  sendChatMessageInput(workspacePath, conversationId, content, context),
);
if (result) refreshTranscript();
```
