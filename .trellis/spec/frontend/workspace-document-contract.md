# Workspace Document and Editor Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code classifies workspace documents, changes seeded file content, composes tree/document Mock services, loads or saves a selected file, preserves editor drafts, renders text/Markdown/code/image/unsupported content, or extends the Files details pane. W03 is Mock-first and content-aware; W04 Git state, T01 generic Dock tabs, real filesystem commands, autosave, image mutation, and language tooling remain separate work.

## 2. Signatures

The replaceable service boundary uses domain-only camelCase models:

```typescript
interface WorkspaceDocumentService {
  readonly capabilities: WorkspaceDocumentCapabilities;
  load(input: WorkspaceDocumentScopeInput): Promise<WorkspaceDocument>;
  save(input: SaveWorkspaceDocumentInput): Promise<SaveWorkspaceDocumentResult>;
}

interface WorkspaceDocument {
  workspacePath: string;
  nodeId: string;
  path: string;
  name: string;
  kind: 'text' | 'markdown' | 'code' | 'image' | 'unsupported';
  mimeType: string;
  language: string | null;
  encoding: 'utf-8' | null;
  editable: boolean;
  content: string | null;
  image: { src: string; alt: string; width: number; height: number } | null;
  revision: number;
  modifiedAt: string;
  sizeBytes: number;
}

interface SaveWorkspaceDocumentInput extends WorkspaceDocumentScopeInput {
  baseRevision: number;
  content: string;
}

interface SaveWorkspaceDocumentResult {
  workspacePath: string;
  document: WorkspaceDocument;
  snapshot: FileTreeSnapshot;
}
```

`WorkspaceDocumentController` exposes `load` and `save` with the same inputs and returns `T | null`. `null` means a newer file/workspace/operation replaced the request and React must not change current document, draft, loading, saving, error, or tree state from that result.

## 3. Contracts

- `src/domain/workspaceDocument.ts` owns document kinds, name classification, MIME/language metadata, UTF-8 byte sizing, clone/validation helpers, the 1 MiB editable-content limit, inputs/results, and Mock capability metadata. React must not infer document kind/content from fixture objects.
- `MockWorkspaceFileStore` is the single canonical in-memory owner for both `FileTreeSnapshot` values and document payloads. `MockFileTreeService` and `MockWorkspaceDocumentService` share one store in `createAppServices` for both browser and Tauri runtime.
- Every file node in a seeded tree has exactly one document payload by stable node ID. Directory nodes have none. Tree size/modified time and projected document metadata must agree.
- Editable payloads remain text-backed across rename. Their presentation is reclassified from the current name: Markdown, typed code (including JSON/TOML/TS/TSX), or plain text. Image and unsupported payload kinds remain fixed and read-only even if renamed.
- Create file initializes an empty UTF-8 editable payload at document revision 1. Rename retains payload/revision by node ID and projects the new path/name. Recursive delete removes every descendant payload. Reset reconstructs trees and documents together; default store/service instances remain isolated.
- Save validates an explicit document `baseRevision`, stages changes on detached tree/document maps, writes content and UTF-8 size, applies one runtime timestamp to document/tree metadata, increments document and tree revisions exactly once, validates both outputs, then commits both maps together.
- Runtime operation keys are `workspaceDocument.load` and `workspaceDocument.save`. IDs/timestamps/delays/errors/events come from the shared `ScenarioRuntime`; no wall-clock, random, host filesystem, or placeholder Tauri command is allowed.
- `WorkspaceDocumentController` owns active workspace plus selected node ID/path and independent load/save epochs. Selection/workspace changes invalidate both; a newer load replaces only loads and a newer save replaces only saves.
- AppShell clears the visible document before each selected-file load. Drafts use stable `(workspacePath, nodeId)` identity and store `{ content, baseRevision }`. Switching files/workspaces hides rather than deletes surviving drafts; rename retains them; delete/refresh prunes only IDs absent from the returned tree.
- W04 Git comparison reads only canonical saved documents from `MockWorkspaceFileStore`. A React draft becomes visible to Git only after a successful atomic save result; navigation to Git must preserve but never project the unsaved draft.
- Save failure preserves the draft. Save success atomically replaces the visible document and tree snapshot and removes the saved draft. Revert removes the draft and restores canonical content. Saving locks workspace selection, file selection, refresh, create, rename, delete, repeat save, and editor input.
- Markdown preview uses `src/shared/markdown/MarkdownContent.tsx`, the same strict GFM/KaTeX/Mermaid/link/image/raw-HTML implementation as Chat. Code uses an accessible monospaced textarea with a bounded line-number gutter and local scrolling. Images are bounded read-only previews; unsupported files render an explicit typed state.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Workspace/node/path differs from controller active selection | `AppError('VALIDATION_ERROR')`; service is not called |
| Workspace, file node, or payload is absent | `AppError('NOT_FOUND')` |
| Scope targets a directory | `VALIDATION_ERROR` |
| `baseRevision` is invalid or differs from canonical document revision | `VALIDATION_ERROR`; tree/document state unchanged |
| Content is not a string or exceeds 1 MiB UTF-8 | `VALIDATION_ERROR`; state unchanged |
| Save targets image or unsupported payload | `UNSUPPORTED_OPERATION`; state unchanged |
| Returned document has wrong identity/presentation/content/revision | Controller throws `VALIDATION_ERROR` |
| Returned tree is invalid or node size/time does not match document | Controller throws `VALIDATION_ERROR` |
| Older load/save succeeds or fails after replacement/scope change | Controller returns `null`; current UI state is untouched |
| Current load fails | File details show inline retry; previous file content stays cleared |
| Current save fails | Draft remains editable and retryable; canonical tree/document stay unchanged |
| Markdown contains raw HTML or unsafe URL schemes | No executable HTML or active unsafe URL is mounted |
| Image or Mermaid rendering fails | Accessible fallback remains bounded inside the details pane |

## 5. Good / Base / Bad Cases

- Good: edit `README.md`, preview the unsaved Markdown through the shared strict renderer, press Ctrl/Cmd+S, and receive document revision +1 plus tree revision +1 with matching size/time.
- Good: edit a file, select another file, return, rename the original, refresh, and recover the same draft by stable node ID; deleting it removes that draft.
- Good: select `history-search.png` and render the real bundled 1440×900 bitmap as a bounded read-only preview.
- Base: a runtime-created empty file loads as editable text with size 0, one visible line number when code-like, and explicit empty copy.
- Base: an unsupported binary renders MIME/size and no textarea/save action.
- Bad: key drafts by path, mutate tree metadata after document commit, accept a stale revision, let a late previous file replace current state, duplicate Markdown parsing in Files, or invoke host filesystem/Tauri APIs.
- Bad: derive Git status/diff from `workspaceDocumentDrafts`, clear a surviving draft when entering Git, or save implicitly as part of Git refresh.

## 6. Tests Required

- Domain/fixtures: classification, clone/validation, UTF-8 multibyte sizing, 1 MiB limit, every file/payload identity, sizes/times, image metadata, and unsupported content.
- Store: detached load, empty create, rename reclassification with stable ID/content, recursive payload deletion, atomic save/revisions/metadata, stale/oversized/read-only/directory/identity rejection, reset, and instance isolation.
- Services/controllers: capabilities, operation keys/delays/errors, current detached load/save, invalid output, replaced operations, workspace/file switch stale success/failure, and independent load/save epochs.
- Shared Markdown: Chat and Files import one strict owner; assert GFM, code, KaTeX, Mermaid success/failure, safe/unsafe links/images, raw HTML blocking, and image fallback.
- Components: directory metadata, loading/error/retry, text/Markdown/code/image/empty/unsupported, edit/preview, dirty/save/revert, Ctrl/Cmd+S, failed-draft retention, saving locks, long lines, and local overflow classes.
- AppShell: immediate stale clearing, file/workspace races, draft restoration/rebase, create/rename/delete/refresh synchronization, save tree metadata, workbench return, and Chat/composer/Pipeline hiding in Files.
- Full gates: `pnpm check:hardcoding`, focused W03 tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, 1440×900 and 1024×768 overflow/preview checks, Mock-backed Tauri debug build, and post-merge master regression.

## 7. Wrong vs Correct

Wrong: let React own path-keyed content and update the tree after a separate save.

```typescript
drafts.set(document.path, nextContent);
await documentService.save(input);
setFileTreeSnapshot(updateSizeLater(fileTreeSnapshot));
```

Correct: keep stable-node drafts in AppShell and accept only one current atomic service result.

```typescript
drafts.set(workspaceDocumentDraftKey(workspacePath, nodeId), {
  content: nextContent,
  baseRevision: document.revision,
});

const result = await workspaceDocumentController.save(input);
if (result) {
  setWorkspaceDocument(result.document);
  setFileTreeSnapshot(result.snapshot);
}
```
