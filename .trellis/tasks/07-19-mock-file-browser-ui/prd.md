# Mock Workspace File Browser

## Goal

Add a deterministic, workspace-scoped file browser where users can navigate a typed tree and safely exercise basic create, rename, delete, refresh, expand, and selection flows before W03 adds file content preview/editing and a real filesystem adapter exists.

## Background

- W01 already owns the active Workspace catalog, Windows/POSIX workspace paths, missing/default rules, and workspace-switch race protection.
- No file tree domain model, service, fixture, controller, or UI exists. The current shell has workbench, Skills, and MCP views only; the collapsed sidebar contains a non-functional Workspace rail action.
- The approved inventory assigns tree/refresh/selection to `FileTreeApi` across W02/W03. W03 specifically owns text, Markdown, image, and code preview/editing; W04 owns Git status/review; T01 owns generic Dock tabs.
- There is no approved Rust filesystem command or Tauri file adapter in this roadmap. W02 must remain Mock-first and must not read the host filesystem.

## Requirements

- Define camelCase file tree contracts with stable node identity, workspace path, parent path, full path, name, kind, children, timestamps, optional size, revision, path separator, and adapter capability. React must not inspect fixture objects, Node filesystem values, or transport DTOs.
- Keep Pipeline `FileTreeService`-style boundaries separate from `WorkspaceService`: Workspace catalog chooses the root; file tree list/mutations operate within that active root and can later be replaced independently.
- Support POSIX and Windows path styles without importing Node `path` into browser code. Path helpers must join, split, and compare siblings correctly for `/` and `\`, reject empty names, `.`/`..`, embedded separators, absolute names, and root escape attempts.
- A file tree root is immutable and exactly matches its workspace path. Every descendant must have one parent directory in the same workspace; IDs and paths are unique; directory children remain deterministically ordered with directories before files and stable name ordering.
- Provide fixture-owned workspace trees for `/mock/workspace`, a POSIX workspace, a Windows workspace, and an empty workspace. The default tree must include nested source/config/assets data needed by later W03/W04 scenarios without embedding content in React.
- `MockFileTreeService` must expose detached snapshots, deterministic delay/error/event keys, independent instance state, and reset. Runtime-created IDs/timestamps must use the shared `ScenarioRuntime`.
- Support create file, create directory, rename, recursive delete, list/load, and refresh. Create/rename must reject sibling collisions using case-sensitive POSIX and case-insensitive Windows comparison. Root rename/delete and create-under-file must be rejected.
- Mutation results must return the canonical detached tree plus a deterministic next selection: created/renamed node for create/rename, and the deleted node's parent for delete. Cancelled delete confirmation must not call the service.
- `FileTreeController` must own active-workspace consistency plus independent read/mutation epochs. A late success or failure from another workspace or replaced operation must not update the current view, loading, mutation, selection, or error state.
- Add a first-class `files` AppView reached from both expanded and collapsed sidebar navigation. This view replaces Chat/composer and hides the Pipeline right sidebar; it must not introduce T01-style dock tab management.
- Render a dense desktop files surface with a bounded tree pane and a selected-node details/action pane that W03 can extend. The tree must expose accessible expand/collapse and selection controls, current selection, empty directories, loading, error/retry, and refresh.
- Provide accessible create-file/create-folder and rename forms with explicit submit/cancel states. Delete must use the injected `ConfirmPort`; repeated actions are disabled while a mutation is pending.
- The details pane may show typed metadata and an explicit “preview/editing arrives in W03” state only. It must not read, render, edit, or synthesize file content.
- Workspace switching clears stale visible tree/selection immediately, loads the new canonical tree, and preserves no path from the previous root. Returning to a workspace may reload canonical data; UI-only expansion state must never mutate service data.
- Missing/unavailable Workspace disables the file surface with an explicit message. An empty available Workspace remains a valid root where create actions work.
- At 1440x900 and 1024x768, tree rows, long Windows/POSIX paths, forms, and selected metadata must remain usable with zero root horizontal overflow and local pane scrolling.
- Add an English seven-section executable file-tree contract and synchronize frontend index/state/component/type boundaries.

## Acceptance Criteria

- [x] Domain/path tests cover POSIX/Windows joins, parent/name derivation, separator rejection, traversal rejection, sibling comparison, tree cloning, uniqueness, parent ownership, and deterministic ordering.
- [x] Mock service tests cover seeded nested/empty trees, detached snapshots, create file/folder, rename, recursive delete, root/file-parent rejection, POSIX/Windows collisions, errors, reset, and instance isolation.
- [x] Controller tests cover current read/mutation, stale success/failure, workspace switch, replaced operations, invalid returned scope/tree, and deterministic next selection.
- [x] Component tests cover accessible tree expansion/selection, loading/error/retry, empty directories, create/rename forms, delete confirm/cancel, busy locks, and long-path bounds.
- [x] AppShell tests prove files-view navigation from expanded/collapsed sidebars, right-sidebar/composer hiding, workspace-scoped reload, stale result isolation, and return to workbench without Chat regression.
- [x] Default Mock files view visibly supports nested navigation and basic operations without host filesystem access; Tauri runtime also uses the explicit Mock-only capability rather than nonexistent commands.
- [x] W03 preview/editor, W04 Git, T01 dock, C04 attachment, and existing Workspace/Pipeline/Chat behavior remain outside the mutation boundary and green.
- [x] 1440x900 and 1024x768 visual checks show bounded tree/details panes, long-path wrapping, local scrolling, and zero root overflow.
- [x] English executable spec and related frontend indexes are synchronized.
- [ ] `pnpm check:hardcoding`, focused file/workspace tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri desktop smoke, and post-merge master regression all pass.

## Out of Scope

- Real filesystem/Tauri commands, permission prompts, native file watchers, disk persistence, remote/SFTP trees, or backend schema changes.
- File content read/write, text/Markdown/image/code preview, editor tabs, syntax editing, autosave, binary rendering, or conflict handling (W03).
- Git status badges, branch/diff/history/review, ignore rules, or repository mutations (W04).
- Upload, download, drag-and-drop, move, copy, duplicate, clipboard path, archive extraction, bulk selection, or search.
- Generic Dock tab lifecycle/resizing (T01), Chat attachments/content parsing (C04), terminal/background jobs (T02), and SSH/SFTP (T04).
