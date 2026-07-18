# Design: Mock Rich Chat Transcript

## Boundaries

```text
AppShell -> ChatTranscriptPanel -> ChatTranscriptController -> ChatTranscriptService
                                                        -> MockChatTranscriptService
                                                        -> canonical Chat fixtures
canonical Chat fixtures -> historySearchFixtures projection -> C02 MockHistorySearchService
ChatTranscriptPanel ---------------------> ChatMessageContent
C02 LocatedHistorySegment --------------> ChatMessageContent
```

- `src/domain/chatTranscript.ts` owns `ChatMessage`, roles, list input/page and input factories.
- `src/contracts/ChatTranscriptService.ts` exposes the read-only `listMessages(input)` contract.
- `src/mocks/fixtures/chatTranscriptFixtures.ts` is the canonical workspace/conversation message source and owns rich content. C02 projects its narrower `HistoryMessage` shape from this source.
- `src/services/MockChatTranscriptService.ts` owns scope filtering, latest/older pagination, validation, cloning, runtime delay/error/event behavior.
- `src/features/chat/ChatTranscriptController.ts` owns active scope and request epochs. Stale fulfillment/rejection resolves `null`; mismatched service output is rejected.
- `src/features/chat/ChatMessageContent.tsx` owns safe React Markdown/GFM/KaTeX/code/image/link rendering and delegates Mermaid fences to `MermaidDiagram.tsx`.
- `src/features/chat/ChatTranscriptPanel.tsx` owns view state, retry/load-older interaction and prepend scroll preservation. It never imports Mock, fixture, Tauri, or transport code.
- `AppShell` composes the controller and passes the current workspace/conversation. `LocatedHistorySegment` reuses `ChatMessageContent` while retaining C02 navigation behavior.

## Domain and Pagination Contract

`listMessages({ workspacePath, conversationId, cursor?, limit? })` returns:

```text
ChatTranscriptPage {
  workspacePath,
  conversationId,
  items: ChatMessage[],       // ascending sequence within this page
  olderCursor: string | null, // opaque to UI
  total
}
```

With no cursor, the Mock selects the last `limit` messages. Its private cursor is the exclusive end index for the next older slice. Older pages are also returned ascending, then prepended by the panel. Scope filtering happens before cursor math. The UI treats the cursor as opaque and deduplicates by message ID defensively when merging.

Message identity is `(workspacePath, conversationId, id, sequence)`. C03 supports only `user | assistant`; later system/tool/tool-call presentation remains owned by C06. All returned fixtures are cloned so UI state cannot mutate the service source.

## Canonical Fixture Compatibility

The new Chat fixture absorbs every C02 message unchanged before adding rich transcript turns. `historySearchFixtures.ts` maps Chat messages to its existing `HistoryMessage` DTO and retains the established conversation-title lookup and result factories. New `/mock/workspace` user prompts avoid the term `adapter`, preserving six user-only C02 results; assistant content may contain it because filtering precedes pagination.

A checked-in bitmap under `public/mock/` is referenced by Markdown so image rendering is exercised without a network dependency. Fixture Markdown covers GFM table/task list, fenced code, inline/block math, Mermaid, image and an HTTPS link.

## Rendering and Safety

- `react-markdown` + `remark-gfm` parse CommonMark/GFM.
- `remark-math` + `rehype-katex` + KaTeX CSS render math.
- `mermaid` parses diagram fences with `startOnLoad: false` and `securityLevel: 'strict'`; render effects ignore late completion after unmount/content change and show an accessible failure state.
- Fenced non-Mermaid code uses semantic `pre > code`, a language label when present, stable dark styling and local horizontal scrolling. Copy controls are deferred because the current `PlatformPort` has no clipboard capability.
- Raw HTML support is not enabled. A URL transform permits relative/hash and `http`, `https`, `mailto` links, but image sources only allow relative or `http(s)` URLs. Unsafe URLs become inert.
- External anchors receive `target="_blank"` and `rel="noopener noreferrer"`. Images use alt text, lazy loading, bounded width/height and an error fallback.

## State and Race Handling

`ChatTranscriptController.setActiveScope()` increments an epoch whenever workspace or conversation changes. Each latest/older request captures both scope and a request generation. A response/error that no longer matches returns `null`. Starting a replacement request invalidates its predecessor.

`ChatTranscriptPanel` clears messages only for a new scope or latest retry. Older failure preserves visible messages/cursor and exposes a retry button. When older messages prepend, it restores the scroll offset from the previous `scrollHeight`, preventing the viewport from jumping. The panel uses stable loading placeholders and bounded scroll containers.

AppShell clears the C02 located segment when the user explicitly selects another conversation. A located segment remains a focused context view, rendered with the shared rich renderer; closing it returns to the active conversation transcript rather than the old welcome-only surface.

## Compatibility and Rollback

- C01/C02 public contracts remain source-compatible; only the C02 fixture implementation changes to a projection.
- Existing composer continues to create Pipeline tasks until C04 owns Chat composition. C03 does not change its controls or platform ports.
- `createAppServices` adds an always-Mock transcript service, matching conversation/history behavior while real Chat transport is deferred.
- No Rust, IPC, database, runtime-config or hardcoding baseline change is required.
- Rollback is the single C03 feature commit plus its package dependencies and bitmap asset; C01/C02 remain independently functional.

## Verification Strategy

- Domain/service tests: input factory, latest/older pages, isolation, empty, validation, clones, events and injected failure.
- Controller tests: delegation, stale success/failure, replacement request, scope/output validation.
- Renderer tests: GFM/code/math/image/link/raw-HTML safety and mocked Mermaid success/failure.
- Panel tests: loading, empty, initial retry, older prepend/retry, scope change and accessible state.
- AppShell/C02 regressions: active transcript, empty created conversation, history search locator/highlight and retained Workspace/Pipeline/composer surfaces.
- Full gates and desktop screenshots at 1440x900 and 1024x768.
