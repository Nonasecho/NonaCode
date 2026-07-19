# Mock Workspace Editor and Previews

## Goal

Turn the W02 Files view into a deterministic, workspace-scoped preview and editing surface for text, Markdown, code, and images. Users can inspect seeded files, edit supported text documents, explicitly save or revert drafts, and continue using file-tree operations without introducing a real filesystem adapter.

## Background

- W02 owns typed file-tree identity, path invariants, create/rename/delete/refresh behavior, workspace switching, selection, and the two-pane Files view. W03 must extend that contract instead of bypassing it.
- The approved inventory assigns `FilePreviewApi` and `WorkspaceEditorApi` to W03. W04 owns Git state/review and T01 owns generic Dock tabs.
- The frontend already includes a strict Markdown renderer with GFM, KaTeX, Mermaid, safe links/images, and raw-HTML blocking. W03 should share that implementation rather than duplicate parsing or security rules.
- No Monaco/CodeMirror dependency or real Tauri file command exists. The MVP must stay accessible, deterministic, and Mock-backed in browser and desktop runtime.

## Requirements

- Define camelCase document contracts separate from `FileTreeNode`: stable workspace/node/path identity, document kind, MIME type, optional language, encoding, editable state, content or image preview metadata, document revision, modified time, and size. React must not infer content from fixture objects or read host files.
- Support presentation kinds `text`, `markdown`, `code`, `image`, and `unsupported`. Text/Markdown/code are UTF-8 editable documents; images are read-only previews; unsupported/binary content has an explicit non-editable state.
- Seed deterministic document fixtures for the W02 default, POSIX, and Windows trees. Cover Markdown with GFM/math/Mermaid, JSON/TOML/plain text, TypeScript/TSX, a real bundled Mock image, an empty created file, long code lines, and unsupported content.
- Keep seeded tree nodes and documents referentially aligned by stable node ID. The visible image node must map to the existing bundled bitmap instead of a missing or synthesized URL.
- Introduce one shared in-memory Mock workspace file store used by `MockFileTreeService` and the new document service. Create file initializes empty text-like content, rename retains content through stable node identity, recursive delete removes descendant documents, and reset reconstructs both trees and documents.
- Saving an editable document must atomically update the canonical document plus the owning tree node's `sizeBytes` and `modifiedAt`, increment document revision and tree revision exactly once, and return a detached document/tree result.
- Save uses an explicit base document revision. A stale revision, directory target, image/unsupported target, invalid scope/identity, or oversized/non-string content is rejected without changing canonical document or tree state.
- The document service uses shared `ScenarioRuntime` IDs/timestamps/delays/errors/events, returns detached values, supports reset, and keeps instances isolated. Browser and Tauri runtime both compose the explicit Mock implementation.
- `WorkspaceDocumentController` owns active workspace and selected-node scope plus independent load/save epochs. Late success/failure from a previous file, workspace, or replaced operation returns `null` and cannot replace current document, draft, loading, saving, or error state.
- Selecting a directory keeps W02 metadata/actions and does not call the document service. Selecting a file immediately clears the previous visible document, loads the selected canonical document, and exposes loading/error/retry/unsupported states inside the details pane.
- Preserve unsaved drafts by stable `(workspacePath, nodeId)` for the current application session. Switching files or workspaces may hide a draft but must restore it when returning to the same surviving node. Rename preserves the draft; delete removes affected drafts.
- Show dirty state whenever draft content differs from the loaded canonical content. Provide explicit Save and Revert actions, disable repeated saves, keep a failed draft intact, and support `Ctrl+S` / `Cmd+S` without submitting unrelated forms.
- Markdown files provide accessible Edit and Preview modes using the shared strict renderer. Preview reflects the current draft, including unsaved changes, while raw HTML and unsafe URLs remain inert.
- Code files use an accessible monospaced multiline editor with a bounded line-number gutter and typed language label. Do not add a heavyweight editor dependency, syntax execution, language server, autocomplete, formatting, or terminal behavior.
- Plain text uses the same canonical draft/save flow without Markdown rendering. Empty files remain editable and visually distinct from loading or missing content.
- Image files render bounded intrinsic metadata and the bundled Mock bitmap with accessible alt/failure states. W03 does not crop, annotate, transform, upload, or save image pixels.
- File-tree create/rename/delete/refresh controls remain usable and synchronized with editor state. Saving updates visible tree metadata; refresh preserves the selected node/draft only while stable identity still exists.
- At 1440x900 and 1024x768, tree, editor/preview, line numbers, long code/path content, image, dirty controls, and forms remain usable with zero root horizontal overflow and local scrolling.
- Add an English seven-section executable workspace-document/editor contract and synchronize file-tree, frontend index, state, component, type, and directory specs.

## Acceptance Criteria

- [x] Domain/store tests cover document classification, clone/validation, fixture/tree referential integrity, UTF-8 size calculation, create/rename/delete/save/reset, stale revisions, unsupported/image rejection, detached results, and instance isolation.
- [x] Service/controller tests cover deterministic operation keys, current load/save, replaced operations, file/workspace switches, stale success/failure, invalid returned identity/tree/document/revision, and atomic next state.
- [x] Shared Markdown tests prove Chat and Files use the same safe GFM/KaTeX/Mermaid/link/image/raw-HTML behavior without feature-to-feature parsing duplication.
- [x] Component tests cover directory metadata, text/Markdown/code/image/empty/unsupported states, edit/preview switching, dirty/save/revert, keyboard save, loading/error/retry, failed save retention, busy locks, and long-content bounds.
- [x] AppShell tests cover selected-file loading, immediate stale clearing, workspace/file race isolation, draft restoration, rename/delete/create synchronization, tree metadata updates after save, and workbench return without Chat regression.
- [x] Default Mock Files visibly supports Markdown preview, TypeScript/JSON/TOML/text editing, bundled image preview, explicit save/revert, and deterministic persisted state for the lifetime of the Mock service.
- [x] Browser and Tauri runtime use a shared Mock workspace file store with no host filesystem read/write or new Rust command.
- [x] W04 Git, T01 Dock tabs, C04 attachments, autosave, collaboration/conflicts, and existing Workspace/Pipeline/Chat behavior remain outside the mutation boundary and green.
- [x] 1440x900 and 1024x768 visual checks show bounded editor/preview/image surfaces, local scrolling, visible dirty/save state, and zero root overflow.
- [x] `pnpm check:hardcoding`, focused document/file/AppShell tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and post-merge master regression all pass.

## Out of Scope

- Real filesystem/Tauri read/write/watch commands, disk persistence, permission prompts, remote/SFTP documents, or backend schema changes.
- Monaco, CodeMirror, language servers, syntax execution, autocomplete, diagnostics, formatting, multi-cursor editing, minimaps, or editor extensions.
- Autosave, collaborative editing, external-change conflict resolution, undo history across reloads, version history, or merge tooling.
- Image mutation, upload/download, clipboard image editing, PDF/media preview, archive extraction, or arbitrary binary rendering.
- Git status/diff/history/review (W04), generic Dock tabs/resizing (T01), Chat attachments (C04), terminal/jobs (T02), and SSH/SFTP (T04).
