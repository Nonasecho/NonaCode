# Design: Mock Chat Composer and Context Controls

## Boundaries

```text
AppShell -> ChatComposer -> ChatComposerController -> ChatComposerService
                                               -> MockChatComposerService
                                               -> composer configuration fixtures
                                               -> shared MockChatMessageStore

MockChatMessageStore -> MockChatTranscriptService -> C03 panel
                     -> MockHistorySearchService  -> C02 search/locator
```

- `src/domain/chatComposer.ts` owns composer scope/configuration/context/send DTOs and input factories.
- `src/contracts/ChatComposerService.ts` exposes `loadConfiguration(input)` and `sendMessage(input)`.
- `src/mocks/fixtures/chatComposerFixtures.ts` owns model/mode/workspace cwd/attachment catalogs and configuration factories. No model/menu/path business arrays live in JSX or Mock service code.
- `src/mocks/chatMessageStore.ts` owns the mutable canonical Mock message list, detached reads, append identity/sequence checks, next sequence, and reset.
- `MockChatTranscriptService` and `MockHistorySearchService` read the store on every request; `MockChatComposerService` validates configuration and appends accepted user messages.
- `src/features/chat-composer/ChatComposerController.ts` owns active scope and independent configuration/send epochs.
- `src/features/chat-composer/ChatComposer.tsx` owns menus, selected context, per-scope in-memory context cache, attachment chips, keyboard behavior, load/send UI state, and emits `onSent` only for current success.
- `AppShell` owns per-scope drafts and transcript refresh version. It no longer routes the main composer to Pipeline create; the right sidebar retains its separate typed Pipeline flow.

## Domain and Service Contract

```text
loadConfiguration({ workspacePath, conversationId })
  -> ChatComposerConfiguration {
       workspacePath, conversationId,
       models[], modes[], workingDirectories[], attachmentCandidates[],
       defaultContext { workingDirectory, modelId, modeId, attachments: [] }
     }

sendMessage({ workspacePath, conversationId, content, context })
  -> ChatComposerSendResult { message, acceptedContext }
```

The service trims content and validates every selected ID against the configuration for the request workspace. Accepted attachments are canonical clones from candidates, not caller objects. The service uses `ScenarioRuntime.nextId('message-user')`, `isoNow()`, delay/error/event hooks, and `store.nextSequence(scope)` before append. It appends only after all validation and injected failure checks pass.

C04 message role is always `user`. The result contains no assistant placeholder or streaming state; C05 extends the turn lifecycle without changing C04 context validation.

## Shared Message Store

`MockChatMessageStore` begins with detached `chatMessageFixture` copies and exposes a small internal interface:

```text
listMessages() -> ChatMessage[]
nextSequence(workspacePath, conversationId) -> number
append(message) -> ChatMessage
reset() -> void
```

Append rejects duplicate ID or non-next sequence. `createAppServices` constructs one store per app runtime and injects it into history, transcript, and composer. Service unit tests construct isolated stores. This keeps C02/C03 published fixture identity stable while making C04 runtime messages immediately searchable and readable.

## Configuration and Context

- Models are a read-only C04 selection catalog; provider management remains A04.
- Modes are typed IDs with fixture-supplied labels/descriptions. JSX renders options generically and does not switch on mode IDs.
- Known workspace fixtures provide root plus deterministic subdirectories/candidates. Any other valid workspace receives a root-only cwd and no attachment candidates.
- Attachment constraints are exported domain constants (`4`, `25 MiB`) used by service and UI to prevent drift.
- `ChatComposer` caches selected context by scope in a ref and AppShell caches drafts by scope. A scope load uses cached selections only if they are still present in the newly loaded configuration; otherwise it falls back to defaults.
- Successful send clears draft and attachments for that scope while retaining cwd/model/mode. Failed or stale send does not mutate the cache.

## UI and Interaction

The composer remains an absolute bottom work surface but gains a stable-height context strip above the textarea. The strip is locally horizontally scrollable at narrow center widths and contains:

- cwd menu button with folder icon and truncated label;
- model menu button with CPU icon and typed label;
- Agent/Plan/Ask segmented mode buttons;
- removable attachment chips.

The bottom row contains attachment menu trigger, send status/error feedback, and a send icon button. Menus open above the composer inside a bounded list with keyboard-native buttons. Enter sends only when not Shift-modified and not composing; Shift+Enter remains a textarea newline.

Transcript and locator bottom scroll padding is raised to match the stable C04 composer height. Popovers and strip overflow remain inside the center column; root width stays equal to viewport width.

## Race and Error Handling

`setActiveScope()` invalidates both load and send epochs. Each method validates request scope before calling the service and validates returned scope/message after completion. A newer same-scope load/send also invalidates its predecessor. Stale fulfillment/rejection resolves `null`.

The component distinguishes configuration error from send error. Configuration error disables editing and exposes retry. Send error retains draft/context/attachments and exposes another send attempt. `onSent` runs only after current success, so AppShell cannot refresh/clear a newer scope because of an old response.

## Compatibility and Rollback

- C02/C03 contracts remain source-compatible; their Mock constructors switch from readonly arrays to a message-source interface, with focused regression tests.
- Existing canonical fixtures and six-result `adapter` baseline remain unchanged before runtime sends.
- Pipeline services/controllers are unchanged; only the main composer callback is removed from `createPipelineFromPrompt`.
- No package dependency, Rust, IPC, database, PlatformPort, hardcoding baseline, or runtime config change is required.
- Rollback is the single C04 feature commit; C03 returns to its existing read-only composer placeholder behavior.

## Verification Strategy

- Store/service/controller unit tests cover all contract and race branches.
- Component tests cover every menu, context cache, attachment limit, keyboard path, loading/error/send state, and accessible label.
- AppShell tests prove transcript/search integration and Pipeline separation.
- Full hardcoding/test/build/diff/task gates plus 1440x900 and 1024x768 Playwright screenshots/overflow/overlap measurements.
