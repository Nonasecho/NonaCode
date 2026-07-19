# Workspace File Tree Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code defines file-tree paths/nodes, changes seeded workspace trees, performs tree mutations, coordinates file-tree requests, renders the Files view, or composes a future filesystem adapter. W02 owns navigation and metadata mutations; W03 extends the same stable nodes through `workspace-document-contract.md`; W04 owns Git state.

## 2. Signatures

The replaceable service boundary uses domain-only camelCase models:

```typescript
interface FileTreeService {
  readonly capabilities: FileTreeCapabilities;
  load(input: FileTreeScopeInput): Promise<FileTreeSnapshot>;
  refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot>;
  create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult>;
  rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult>;
  delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult>;
}

interface FileTreeSnapshot {
  workspacePath: string;
  separator: '/' | '\\';
  revision: number;
  root: FileTreeNode;
}

interface FileTreeMutationResult {
  workspacePath: string;
  snapshot: FileTreeSnapshot;
  selectedPath: string;
}
```

`FileTreeController` exposes `load`, `refresh`, `create`, `rename`, and `delete` with the same inputs and returns `T | null`. `null` means the request became stale and React must not change loading, error, snapshot, or selection state from that result.

Mock capability is explicit and adapter-owned:

```typescript
interface FileTreeCapabilities {
  source: 'mock-scenario';
  persistence: 'memory';
  content: 'deferred';
}
```

## 3. Contracts

- `src/domain/fileTree.ts` owns path parsing/joining, path-style sibling keys, recursive lookup, cloning, deterministic directory-first sorting, and complete snapshot validation. Browser code must not import Node `path`.
- Every node has a stable non-empty ID, canonical name, owning `workspacePath`, full `path`, `parentPath`, kind, modification time, size, and children. Files have no children and a non-negative integer size; directories have `sizeBytes: null`.
- The root is an immutable directory whose path equals `snapshot.workspacePath`, whose `parentPath` is `null`, and whose identity survives all descendant mutations. Create may target the root; rename/delete may not target it.
- Names are trimmed single segments. Empty names, `.`, `..`, `/`, `\\`, and Windows drive-qualified names are invalid. POSIX sibling comparison is case-sensitive; Windows sibling comparison is case-insensitive.
- Directory children are sorted by kind (directories first), then a deterministic path-style name key, then stable ID. IDs and paths are unique across the entire snapshot; every descendant path must equal `join(parent.path, node.name)`.
- `src/mocks/fixtures/fileTreeFixtures.ts` owns seeded tree shape and Mock tree capability metadata. `workspaceDocumentFixtures.ts` owns the aligned payload/size source for every file node.
- `MockWorkspaceFileStore` owns canonical trees and documents. `MockFileTreeService` owns operation events/delays/errors and delegates mutations to that shared store. Every public result is detached; failures leave canonical state unchanged.
- W04 may enumerate detached, path-sorted saved documents through `loadDocuments(workspacePath)` for read-only Git comparison. This helper must not expose or accept React drafts and must preserve W02/W03 mutation semantics.
- Runtime-created IDs and timestamps come from the shared `ScenarioRuntime`. Operation keys are `fileTree.load`, `fileTree.refresh`, `fileTree.create`, `fileTree.rename`, and `fileTree.delete`; reads and mutations use deterministic delays.
- Rename retains node/descendant IDs and rewrites the renamed node plus every descendant `path`/`parentPath`. Recursive delete removes the whole subtree and its document payloads. Create file initializes an empty payload; create/rename select the affected node; delete selects the former parent.
- `FileTreeController` owns independent read and mutation epochs. Workspace changes invalidate both. A newer read replaces an older read; a newer mutation replaces an older mutation; reads and mutations do not invalidate each other.
- The controller validates the returned workspace, complete snapshot, and `selectedPath` before AppShell receives current data. A stale success or rejection returns `null` without validating or surfacing the obsolete result.
- `createAppServices` composes `MockFileTreeService` for both browser and Tauri runtime until an approved real filesystem command/adapter exists. Do not add placeholder Tauri invokes.
- `AppShell` owns canonical visible snapshot, selected path, loading, mutation, and error state plus the W03 selected document/draft projection. Workspace change clears visible tree/document state immediately. File view entry loads the active available workspace; refresh preserves selection/draft only while stable identity exists.
- `WorkspaceFilesView` owns expansion and form state only. Root is always expanded. Component expansion must never mutate the service snapshot.
- Files is a first-class `AppView` available from expanded and collapsed navigation. It replaces Chat/composer and hides the Pipeline right sidebar. It is not a Dock tab implementation.
- Delete confirmation uses the injected `ConfirmPort`. Cancellation must not call `FileTreeService.delete`. While a mutation or form submission is pending, repeat create/rename/delete/refresh actions are disabled.
- Files renders metadata/actions for directories and delegates files to the typed W03 document surface. Content never enters `FileTreeNode`, and Git fields remain out of scope.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Request workspace differs from controller active workspace | `AppError('VALIDATION_ERROR', ...)`; service is not called |
| Workspace fixture/service scope is absent | `AppError('NOT_FOUND', ...)` |
| Name is empty, traversal, absolute, or contains a separator | `AppError('VALIDATION_ERROR', ...)` |
| Create parent is absent | `AppError('NOT_FOUND', ...)` |
| Create parent is a file | `AppError('VALIDATION_ERROR', ...)` |
| Create/rename collides under POSIX/Windows sibling rules | `AppError('VALIDATION_ERROR', ...)`; revision unchanged |
| Rename/delete targets root | `AppError('VALIDATION_ERROR', ...)` |
| Returned snapshot has wrong workspace, ownership, path, ID, size, or ordering | Controller throws `AppError('VALIDATION_ERROR', ...)` |
| Mutation `selectedPath` does not exist in returned snapshot | Controller throws `AppError('VALIDATION_ERROR', ...)` |
| Older read/mutation succeeds or fails after replacement/scope change | Controller returns `null`; current UI state is untouched |
| Delete confirmation returns false | No service call; busy state clears and selection remains |
| Current load/refresh fails | Inline error with retry; existing detached snapshot may remain visible |
| Active workspace is missing/unavailable | Files view shows an explicit unavailable state; mutations are disabled |

## 5. Good / Base / Bad Cases

- Good: `/mock/workspace` loads nested `assets`, `config`, and `src` directories; selecting a file renders typed metadata, while expanding nodes changes UI-only state.
- Good: rename `src` to `source`; descendant paths change recursively, descendant IDs remain stable, revision increases once, and the renamed directory becomes selected.
- Good: switch to the POSIX workspace while the default load is pending; the POSIX tree appears and the late default result returns `null`.
- Base: the available legacy workspace contains only its root. Root remains selected and expanded, shows an empty-folder state, and accepts the first child creation.
- Base: the Windows workspace renders a deeply nested long path with local pane scrolling and no root horizontal overflow.
- Bad: create `readme.md` beside `README.md` on Windows, create below a file, rename/delete root, or return a selected path that is absent from the snapshot.
- Bad: place fixture arrays in JSX, import host filesystem/path APIs into React, invent file content, or add nonexistent Tauri commands.
- Bad: add Git status fields to `FileTreeNode`, key tracked Git identity by path instead of stable node ID, or let Git inspection rewrite the Files snapshot.

## 6. Tests Required

- Domain: POSIX/Windows join/base/parent behavior, traversal and separator rejection, sibling comparison, deterministic ordering, deep clone isolation, lookup, global ID/path uniqueness, parent ownership, file/directory invariants, and root invariants.
- Mock service: capabilities, nested/empty/Windows/POSIX fixtures, load/refresh event keys, detached results, create file/folder, empty-root creation, recursive rename/delete, revision increments, root/file-parent rejection, path-style collisions, injected errors, reset, and instance isolation.
- Controller: active-scope rejection, detached current reads/mutations, invalid returned scope/tree/selection, read replacement, mutation replacement, workspace-switch stale success/failure, and read/mutation epoch independence.
- Component: accessible tree/expand/select controls, empty directory, loading/error/retry, create/rename submit/cancel, delete delegation, document-save busy locks, unavailable workspace, document delegation, and long-path/local-scroll classes.
- AppShell: expanded/collapsed Files navigation, Chat/composer/Pipeline hiding, create/rename, delete confirm cancel/accept, workspace reload, late old-workspace isolation, and return-to-workbench regression.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, 1440x900 and 1024x768 overflow checks, and Mock-backed `pnpm tauri build --debug --no-bundle`.

## 7. Wrong vs Correct

Wrong: derive paths and mutate fixture-backed nodes inside React.

```typescript
const created = {
  ...selected,
  path: `${selected.path}/${name}`,
};
selected.children.push(created);
```

Correct: send a typed domain input through the controller and replace visible state only with a current validated result.

```typescript
const result = await fileTreeController.create(
  createFileTreeNodeInput(workspacePath, parentPath, 'file', name),
);
if (result) {
  setFileTreeSnapshot(result.snapshot);
  setSelectedFilePath(result.selectedPath);
}
```
