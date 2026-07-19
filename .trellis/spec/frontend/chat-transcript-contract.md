# Chat Transcript Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code lists conversation messages, prepends older transcript pages, renders Markdown-rich Chat content, projects a C05/C06 live assistant snapshot, inserts a C07 checkpoint marker, or reuses message content inside a C02 locator. The transcript remains a Mock-first read projection; C04 appends user messages and C05/C06 replace assistant snapshots through separate write contracts. Follow the tool/queue and context-compaction contracts. Rust storage and a real Tauri Chat adapter are separate work.

## 2. Signatures

```typescript
interface ChatTranscriptService {
  listMessages(input: ChatTranscriptInput): Promise<ChatTranscriptPage>;
}

interface ChatTranscriptInput {
  workspacePath: string;
  conversationId: string;
  cursor?: string | null;
  limit?: number;
}

interface ChatTranscriptPage {
  workspacePath: string;
  conversationId: string;
  items: ChatMessage[];
  olderCursor: string | null;
  total: number;
}
```

`ChatMessage` contains `id`, `workspacePath`, `conversationId`, `role: 'user' | 'assistant'`, `content`, `createdAt`, and `sequence`; C05 assistant rows may add the lifecycle metadata defined by `chat-streaming-contract.md`.

## 3. Contracts

- Message identity is `(workspacePath, conversationId, id, sequence)`. A request and every returned item must remain inside the same workspace/conversation scope.
- With no cursor, `listMessages` returns the latest page. Each page is ordered by ascending `sequence` for display. `olderCursor` loads the page immediately before the current oldest page; UI treats it as opaque.
- The Mock cursor is an exclusive end index after scope filtering. It slices `[max(0, end-limit), end)` and returns the new start as `olderCursor`, or `null` at the beginning. Scope filtering must happen before cursor math.
- `chatMessageFixture` is the canonical seed. At runtime `MockChatMessageStore` is the message source for C02 search, C03 transcript, and C04 send; `createAppServices` injects one shared instance. Do not duplicate message content, IDs, sequences, or workspace/conversation ownership.
- Transcript reads the message source on every request. After a current-scope C04 send, AppShell increments `refreshVersion`; the panel reloads latest messages and scrolls the accepted user message above the fixed composer.
- A C05 `liveMessage` upserts by message ID over the paged row and sorts by sequence. The panel never replays stream deltas or retains duplicate retry attempts.
- C06 tool calls render inside `ChatAssistantResponsePanel`, after thinking and before assistant content. They never create independent transcript rows or alter message sequence/search eligibility.
- C07 completed checkpoints arrive separately from `ChatMessage[]`. Project a marker immediately after the loaded message whose sequence equals `compactedThroughSequence`; failed/compacting attempts do not create transcript markers.
- A checkpoint marker has checkpoint identity only: no message ID, role, sequence, transcript total, search eligibility, or locator identity. Multiple completed generations at one boundary remain ordered by generation.
- `ChatTranscriptController` owns active scope plus a replacement-request epoch. A newer request or scope change makes both late fulfillment and late rejection resolve `null`. A current response must have matching scope, unique message IDs, strictly ascending sequence, and `total >= items.length`.
- Older-page failure preserves visible messages and the retry cursor. Successful prepend deduplicates by ID, sorts by sequence, and restores the scroll offset relative to the old `scrollHeight`.
- `ChatMessageContent` is the shared renderer for the transcript and C02 locator. Use `react-markdown`/GFM, `remark-math`/KaTeX, and Mermaid; do not handwrite Markdown, math, or diagram parsers.
- Raw HTML is not enabled. Links allow relative/hash plus `http`, `https`, and `mailto`; images allow relative plus `http(s)`. Unsafe schemes become inert. External anchors use `target="_blank"` and `rel="noopener noreferrer"`.
- Mermaid uses dynamic import, `startOnLoad: false`, `securityLevel: 'strict'`, a unique ID per effect execution, and late-result cancellation. Do not call Mermaid `bindFunctions` for untrusted transcript content.
- Code, tables, Mermaid, formulas, long words, and images must overflow or wrap inside their own bounded container. Transcript and locator scroll areas reserve enough bottom padding for the absolute composer so the final message can scroll completely above it.
- When the C06 queue tray is visible, transcript and locator use the larger bounded bottom clearance. At maximum tray height, the final message must still scroll above the tray/composer stack with non-negative measured clearance.
- A new live response enables follow-to-bottom. Observe the transcript content wrapper with `ResizeObserver` so late Mermaid/image/rich-content growth cannot push the response under the composer. Disable follow only after explicit user wheel/scrollbar intent, not on layout-driven/programmatic scroll events.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty workspace path or conversation ID | `AppError` with `VALIDATION_ERROR` |
| Limit is outside 1-50 | `VALIDATION_ERROR` |
| Cursor is not a non-negative integer string | `VALIDATION_ERROR` |
| Cursor end exceeds the scoped message count | `VALIDATION_ERROR` |
| Controller request differs from active scope | `VALIDATION_ERROR`; service is not called |
| Scope/request epoch changes while a call is pending | Resolve `null`; current UI loading/error state is untouched |
| Service page has mismatched scope, duplicates, unordered sequence, or impossible total | `AppError` with `IPC_ERROR` |
| Runtime injects `chat.listMessages` error | Preserve existing older page content; show initial or older retry as appropriate |
| Markdown contains raw HTML or an unsafe URL scheme | Do not mount executable HTML or an active URL |
| Mermaid parsing fails | Show an accessible diagram fallback and source; keep the transcript mounted |
| Image loading fails | Show an accessible alt/failure placeholder without changing transcript width |
| Checkpoint is failed/compacting or its boundary is not in the loaded page | Do not render a marker in that page |

## 5. Good / Base / Bad Cases

- Good: latest messages render in ascending order, older pages prepend without duplicates, rich content stays bounded, and C02 locator uses the same renderer while preserving target highlight/live feedback.
- Base: a newly created conversation has no fixture messages and renders an explicit empty state with the existing composer still available.
- Bad: the user switches conversation while the previous transcript is pending; the old success or error must not replace the new conversation state.
- Bad: an older request fails after messages are visible; do not clear the current page or discard the cursor needed for retry.
- Bad: a second history fixture copies Chat message text; later content or locator edits can drift. Project from the canonical Chat fixture instead.

## 6. Tests Required

- Mock service: latest page, two or more older cursors, ascending order, no duplicates, empty conversation, workspace/conversation isolation, detached copies, validation, event log, and injected error.
- Controller: active-scope rejection, stale success, stale failure after replacement, response scope, duplicate IDs, sequence ordering, and impossible totals.
- Renderer: GFM table/task list, fenced code, KaTeX, Mermaid success/failure, bitmap image, external-link attributes, unsafe link/image schemes, and raw HTML non-execution.
- Panel: stable loading, empty, initial error/retry, older prepend, older error/retry preserving messages, scope change, and accessible controls/status.
- C05/C06 panel integration: live upsert, same-slot retry, structured pending/success/failure/rejected/cancelled tool cards, response/tool action locks, resize-driven follow, user scroll-away, and terminal message clearance above composer/queue surfaces.
- C07 panel integration: marker boundary ordering, failed-attempt exclusion, bounded summary/facts, non-message identity, resize/scroll clearance, and unchanged transcript totals.
- C02/C04/AppShell: canonical seed preserves published locator IDs/sequences and six `/mock/workspace` user results for `adapter` before send; accepted C04 message appears in transcript/search/locator; closing locator returns to active transcript; created conversation is empty.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, plus 1440x900 and 1024x768 browser screenshots. Assert root horizontal overflow is zero, final message clears the composer, Mermaid SVG has non-zero pixels/markup, KaTeX exists, and the bitmap has non-zero natural dimensions.

## 7. Wrong vs Correct

Wrong: keep separate transcript/search runtime arrays and append an older page in arrival order.

```typescript
const transcriptMessages = [/* one mutable copy */];
const historyMessages = [/* another mutable copy */];
setMessages((current) => [...current, ...olderPage.items]);
```

Correct: inject one runtime message source into transcript/search/composer and prepend/deduplicate older UI pages by identity and sequence.

```typescript
const messageStore = new MockChatMessageStore(chatMessageFixture);
const transcript = new MockChatTranscriptService(runtime, messageStore);
const history = new MockHistorySearchService(runtime, messageStore);
const composer = new MockChatComposerService(runtime, messageStore);

setMessages((current) => mergeTranscriptMessages(olderPage.items, current));
```
