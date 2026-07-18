# Chat Transcript Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code lists conversation messages, prepends older transcript pages, renders Markdown-rich Chat content, or reuses message content inside a C02 locator. C03 is read-only and Mock-first. Composer context (C04), streaming (C05), tool calls (C06), compaction (C07), Rust storage, and a real Tauri Chat adapter are separate work.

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

`ChatMessage` contains `id`, `workspacePath`, `conversationId`, `role: 'user' | 'assistant'`, `content`, `createdAt`, and `sequence`.

## 3. Contracts

- Message identity is `(workspacePath, conversationId, id, sequence)`. A request and every returned item must remain inside the same workspace/conversation scope.
- With no cursor, `listMessages` returns the latest page. Each page is ordered by ascending `sequence` for display. `olderCursor` loads the page immediately before the current oldest page; UI treats it as opaque.
- The Mock cursor is an exclusive end index after scope filtering. It slices `[max(0, end-limit), end)` and returns the new start as `olderCursor`, or `null` at the beginning. Scope filtering must happen before cursor math.
- `chatTranscriptFixtures.ts` is the canonical Mock message source. C02 `historySearchFixtures.ts` projects its narrower `HistoryMessage` values from the Chat fixture. Do not duplicate message content, IDs, sequences, or workspace/conversation ownership.
- `ChatTranscriptController` owns active scope plus a replacement-request epoch. A newer request or scope change makes both late fulfillment and late rejection resolve `null`. A current response must have matching scope, unique message IDs, strictly ascending sequence, and `total >= items.length`.
- Older-page failure preserves visible messages and the retry cursor. Successful prepend deduplicates by ID, sorts by sequence, and restores the scroll offset relative to the old `scrollHeight`.
- `ChatMessageContent` is the shared renderer for the transcript and C02 locator. Use `react-markdown`/GFM, `remark-math`/KaTeX, and Mermaid; do not handwrite Markdown, math, or diagram parsers.
- Raw HTML is not enabled. Links allow relative/hash plus `http`, `https`, and `mailto`; images allow relative plus `http(s)`. Unsafe schemes become inert. External anchors use `target="_blank"` and `rel="noopener noreferrer"`.
- Mermaid uses dynamic import, `startOnLoad: false`, `securityLevel: 'strict'`, a unique ID per effect execution, and late-result cancellation. Do not call Mermaid `bindFunctions` for untrusted transcript content.
- Code, tables, Mermaid, formulas, long words, and images must overflow or wrap inside their own bounded container. Transcript and locator scroll areas reserve enough bottom padding for the absolute composer so the final message can scroll completely above it.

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
- C02/AppShell: canonical fixture preserves published locator IDs/sequences and six `/mock/workspace` user results for `adapter`; located rich content still scrolls/highlights; closing locator returns to active transcript; created conversation is empty.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, plus 1440x900 and 1024x768 browser screenshots. Assert root horizontal overflow is zero, final message clears the composer, Mermaid SVG has non-zero pixels/markup, KaTeX exists, and the bitmap has non-zero natural dimensions.

## 7. Wrong vs Correct

Wrong: keep separate transcript/search message arrays and append an older page in arrival order.

```typescript
const historyMessages = [/* copied Chat content */];
setMessages((current) => [...current, ...olderPage.items]);
```

Correct: project search data from the canonical fixture and prepend/deduplicate older messages by identity and sequence.

```typescript
export const historyMessageFixture = chatMessageFixture.map((message) => ({ ...message }));

setMessages((current) => mergeTranscriptMessages(olderPage.items, current));
```
