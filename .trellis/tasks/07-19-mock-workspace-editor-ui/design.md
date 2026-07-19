# Design: Mock Workspace Editor and Previews

## Boundaries

```text
W02 FileTreeService / selected FileTreeNode
          |
          v
MockWorkspaceFileStore  <----- fixture-owned trees + documents
     |             |
     v             v
MockFileTreeService   MockWorkspaceDocumentService
     |             |
FileTreeController   WorkspaceDocumentController
          \         /
           AppShell
              |
     WorkspaceFilesView
       tree | document/details pane
```

- `src/domain/workspaceDocument.ts` owns document DTOs, classification/presentation helpers, UTF-8 size calculation, cloning, validation, save inputs/results, and capability metadata.
- `src/contracts/WorkspaceDocumentService.ts` owns load/save signatures expressed only in domain models.
- `src/mocks/fixtures/workspaceDocumentFixtures.ts` owns seeded text/Markdown/code/image/unsupported business documents keyed by W02 node ID.
- `MockWorkspaceFileStore` becomes the canonical in-memory owner for both file-tree snapshots and document payloads. W02 service behavior remains assignable and unchanged from the consumer perspective.
- `MockFileTreeService` owns operation events/delays/errors and delegates canonical mutations to the shared store.
- `MockWorkspaceDocumentService` owns document load/save events/delays/errors and delegates canonical reads/writes to the same store.
- `WorkspaceDocumentController` validates current scope/output and turns obsolete load/save completion into `null`.
- `WorkspaceFilesView` continues to own tree expansion and forms. A focused document/details component owns edit/preview mode and keyboard handling; AppShell owns canonical loaded document and draft maps.

## Domain Contract

```text
WorkspaceDocument {
  workspacePath
  nodeId
  path
  name
  kind: text | markdown | code | image | unsupported
  mimeType
  language
  encoding: utf-8 | null
  editable
  content: string | null
  image: { src, alt, width, height } | null
  revision
  modifiedAt
  sizeBytes
}

SaveWorkspaceDocumentResult {
  workspacePath
  document
  snapshot
}
```

The backing payload is keyed by stable node ID. Path/name are projected from the current tree so rename does not orphan content. Text-like presentation kind/language is reclassified from the current filename; binary image/unsupported payload kind remains fixed.

`save` accepts `(workspacePath, nodeId, path, baseRevision, content)`. The result must contain the same workspace/node/path, document revision `base + 1`, a valid W02 tree snapshot with revision incremented once, and matching node size/time metadata.

## Shared Store and Mutation Model

- Store construction clones file-tree fixtures and document fixtures, validates referential integrity, and rejects missing/duplicate document node IDs.
- Create directory adds no document. Create file adds an empty UTF-8 payload classified from the new name.
- Rename retains node ID and payload; text-like kind/language follows the new extension. Existing AppShell drafts stay keyed by node ID.
- Recursive delete collects all subtree node IDs and removes their payloads. AppShell removes draft entries for IDs no longer present in the returned snapshot.
- Save validates base revision before mutation, writes content, updates document/tree metadata from `ScenarioRuntime.isoNow()`, calculates UTF-8 bytes with browser-safe `TextEncoder`, and increments both revisions once.
- Failure paths mutate a clone first or validate before writes, so canonical tree/document state remains unchanged.
- Reset reconstructs both maps from fixtures. Each service/store instance remains isolated.

## Controller and Draft Races

The document controller tracks active workspace, selected node ID/path, a load epoch, and a save epoch.

- Workspace or selected-node change invalidates both epochs.
- A newer load replaces an older load; a newer save replaces an older save.
- A load does not invalidate a save and a save does not invalidate a load, but AppShell disables selection-changing file mutations during the visible save.
- Current output is validated only after stale checks. Invalid current identity, kind, revision, image/content shape, or returned tree produces `VALIDATION_ERROR` before React state changes.

AppShell keeps drafts in a map keyed by `workspacePath + nodeId`:

```text
draft = { content, baseRevision }
dirty = draft.content !== loaded.content
```

Selection clears the visible document immediately, then restores a matching draft after the new canonical document loads. Save success replaces both canonical document and tree snapshot, then resets the draft baseline. Save failure preserves the draft. Revert replaces the draft with the loaded canonical content. Rename retains the key; delete removes absent-node keys.

## UI Composition

- Directory selection preserves the W02 metadata/actions pane.
- File selection renders header metadata plus a bounded document surface.
- Text: editable textarea, save/revert controls, empty-file copy.
- Markdown: Edit/Preview segmented control; preview renders the current draft through a shared strict Markdown component.
- Code: language badge, fixed-width textarea, generated line-number gutter, horizontal/vertical local scrolling, no execution or language tooling.
- Image: bounded `<img>` using typed fixture URL, intrinsic dimensions, accessible alt and failure fallback, read-only notice.
- Unsupported: typed non-editable explanation without guessing text or downloading bytes.
- Save/revert controls show dirty, saving, saved, and error states. `Ctrl+S`/`Cmd+S` only intercepts when the selected document is editable and dirty.

The existing Chat Markdown implementation is extracted into `src/shared/markdown/` so Chat and Files share URL safety, raw HTML blocking, GFM, math, Mermaid, code blocks, and image fallback. `ChatMessageContent` remains a thin compatibility wrapper.

## Compatibility and Rollback

- W02 `FileTreeService`, controller, paths, selection, and view navigation remain public contracts; the internal canonical owner changes to a shared Mock store.
- No Tauri command or runtime feature flag is added. Browser and desktop inject the same shared Mock store.
- W04 can consume current paths/node IDs later without document or draft fields entering `FileTreeNode`.
- Rollback is the single W03 feature commit. Mock memory has no migration or persisted data.

## Verification Strategy

- Domain/store/service tests prove fixture alignment, classification, atomic save/tree metadata, mutations, reset, detachment, and errors.
- Controller tests prove selected-file/workspace epochs and invalid output rejection.
- Shared renderer tests prove Chat compatibility and Files Markdown safety.
- Component/AppShell tests prove preview/editor/draft/save/revert and W02 mutation synchronization.
- Full gates include hardcoding, all Vitest tests, production build, diff/task validation, 1440x900/1024x768 visual measurements, and Mock-backed Tauri debug build.
