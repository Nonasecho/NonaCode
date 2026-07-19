# Design: Mock Workspace File Browser

## Boundaries

```text
active Workspace from W01
  -> FileTreeController scope + epochs
  -> FileTreeService
       -> MockFileTreeService -> fixture-owned in-memory trees
       -> future Tauri/remote adapters (not W02)
  -> WorkspaceFilesView
       tree pane | selected metadata/actions pane
```

- `src/domain/fileTree.ts` owns path style, node/snapshot/capability/mutation DTOs, clone helpers, path helpers, and tree validation.
- `src/contracts/FileTreeService.ts` owns load/refresh/create/rename/delete signatures expressed only in domain models.
- `src/mocks/fixtures/fileTreeFixtures.ts` owns all business trees and factories.
- `MockFileTreeService` owns canonical mutable trees per workspace and reconstructs them on reset.
- `FileTreeController` validates workspace scope and service output, then converts stale read/mutation results to `null`.
- `WorkspaceFilesView` owns only UI expansion/form state. `AppShell` owns active Workspace, current snapshot, selected path, read/mutation loading, and view navigation.

## Domain Contract

```text
FileTreeNode {
  id
  workspacePath
  parentPath
  path
  name
  kind: directory | file
  modifiedAt
  sizeBytes
  children
}

FileTreeSnapshot {
  workspacePath
  separator: / | \
  revision
  root
}

FileTreeCapabilities {
  source: mock-scenario
  persistence: memory
  content: deferred
}
```

Files have `children: []`; directories may be empty. `sizeBytes` is a non-negative integer for files and `null` for directories. The root has `parentPath: null`, immutable name/path, and kind `directory`.

Path helpers operate on the snapshot separator rather than the host platform. Names are trimmed and must be one non-empty segment. POSIX sibling collision is case-sensitive; Windows collision is case-insensitive. Tree validation checks workspace ownership, parent/path composition, unique IDs/paths, and directory-first stable child order.

## Service and Mutation Model

The service stores one canonical snapshot per workspace. Every method logs, checks injected errors, delays through `ScenarioRuntime`, then returns a deep clone.

```text
load({ workspacePath }) -> snapshot
refresh({ workspacePath }) -> snapshot
create({ workspacePath, parentPath, kind, name })
  -> { snapshot, selectedPath: created.path }
rename({ workspacePath, path, name })
  -> { snapshot, selectedPath: renamed.path }
delete({ workspacePath, path })
  -> { snapshot, selectedPath: former parentPath }
```

Rename updates every descendant path while retaining stable IDs and metadata other than the renamed node's `modifiedAt`. Delete removes a whole subtree. Each successful mutation increments revision exactly once. Failure leaves canonical revision/tree unchanged.

W02 does not add a Tauri service. `createAppServices` injects the Mock implementation for browser and desktop runtime and exposes a typed Mock-only capability. A future adapter can replace the contract without changing the files view.

## Controller and Race Handling

The controller tracks active workspace, a read epoch, and a mutation epoch.

- Workspace change invalidates both epochs.
- A newer load/refresh replaces an older read; a stale rejection returns `null`.
- A mutation captures active workspace and mutation epoch. Canonical work may finish after navigation, but its result/error cannot enter the new UI scope.
- Repeated UI mutations are prevented by AppShell/prop busy state; the controller still rejects mismatched returned workspace/tree invariants.
- Output validation occurs before React receives the snapshot or next selection.

AppShell clears visible snapshot, selection, and error immediately on workspace change, then loads the new tree only while `activeView === 'files'`. Returning to workbench does not destroy canonical Mock state.

## UI Composition

- Add `files` to `AppView` and make the existing collapsed Workspace rail plus a new expanded “文件” navigation button open it.
- `WorkspaceFilesView` fills the center viewport and hides Chat/composer and the Pipeline right sidebar.
- The left pane contains header actions and an accessible recursive tree with local vertical/horizontal bounds.
- The right pane shows selected node metadata and create/rename/delete actions. With no selection, it explains how to choose a node. File content is never requested.
- Create defaults to the selected directory or the selected file's parent. Rename/delete are disabled for root. Delete confirmation is injected from `services.platform.confirm`.
- Expansion state is keyed by node path and reconciled after rename/delete. Root is always expanded; new directories can be expanded automatically after creation.
- 1024px remains a two-pane file view because the Pipeline sidebar is absent. The layout may collapse metadata below the tree only if needed to prevent root overflow.

## Compatibility and Rollback

- W01 Workspace catalog and mutation semantics remain unchanged.
- Existing workbench/Chat/Pipeline controllers do not consume file-tree state.
- W03 can replace the metadata placeholder with typed preview/editor consumers without changing W02 tree selection or mutation contracts.
- W04 can consume file paths/IDs for Git decoration later without storing SCM state in FileTreeNode during W02.
- Rollback is the single W02 feature commit; no filesystem or data migration exists.

## Verification Strategy

- Domain/service tests prove path, tree, mutation, detachment, reset, and error invariants.
- Controller tests prove read/mutation epoch and scope behavior.
- Component tests prove accessible recursive navigation and forms.
- AppShell tests prove files-view routing, workspace scope, platform confirmation, and workbench isolation.
- Full gates include hardcoding, all Vitest tests, build, diff/task validation, Mock-backed Tauri debug build, and 1440x900/1024x768 captures.
