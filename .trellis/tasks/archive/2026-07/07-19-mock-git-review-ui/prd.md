# Mock Git Status and Review Surfaces

## Goal

Add an original, deterministic, workspace-scoped Mock Git inspection surface where users can choose a branch to review, inspect working-tree/index status, read unified file diffs, browse commit history, and track which files they have viewed. The feature must remain replaceable by future real SCM adapters without reading the host repository or mutating Git state.

## Background

- The approved capability inventory assigns branch selection, status, diff, commit history, and code review to `ScmApi` and `GitReviewApi` in W04.
- W01 owns workspace availability and workspace-switch races. W02 owns stable file-tree node IDs and POSIX/Windows paths. W03 owns canonical Mock document content and explicit save; Git fields must stay out of `FileTreeNode` and `WorkspaceDocument`.
- `MockWorkspaceFileStore` is the current canonical in-memory tree/document owner. W04 can compare its current state with fixture-owned Git HEAD/index baselines so W02 create/rename/delete and W03 save become visible after Git refresh without duplicating file state in React.
- T01 owns generic Dock tabs. W04 therefore uses a first-class Git application view and does not introduce a reusable Dock system.
- No approved Rust Git command, libgit2 binding, shell execution, or Tauri SCM adapter exists in this roadmap.

## Requirements

- Define camelCase Git/SCM domain contracts separate from workspace, file-tree, document, Pipeline, and transport DTOs. Cover repository availability, branches, working/index change groups, stable change identity, file status, additions/deletions, commit summaries, unified diff hunks/lines, and review progress.
- Keep the public replaceable boundaries explicit as `ScmService` and `GitReviewService`. Browser and Tauri runtime must compose deterministic Mock implementations only; React must not import fixtures, Tauri APIs, Node Git libraries, or invoke shell commands.
- Provide fixture-owned repositories for the default, POSIX, Windows, and empty legacy workspaces. Cover a changed repository, a clean repository, long Windows paths, renamed/deleted/untracked/binary/conflicted examples, multiple inspectable branches, commit history, and a no-repository state.
- Represent Git HEAD/index baselines independently from the current Mock workspace tree. Stable node ID is the primary identity for tracked files; deleted historical paths may have no current node, and newly created runtime node IDs become untracked.
- Derive the current branch's status from HEAD versus index and index versus the shared `MockWorkspaceFileStore` working tree. W02 create/rename/delete and committed W03 saves must appear after a Git refresh; unsaved W03 drafts must not appear.
- Keep staged, unstaged, untracked, and conflicted groups explicit. A file may have separate staged and unstaged changes. Rename preserves node identity and carries old/new paths; deleted changes retain the historical path; binary changes never guess text content.
- Branch selection is a read-only inspection context. It changes the reviewed branch/history/diff data but does not checkout, rewrite the shared Files tree, discard drafts, or mutate a real repository. The UI must label this boundary clearly.
- Load deterministic branch-scoped commit history with author display name, timestamp, subject, short hash, parent relation, and change summary. Do not expose fabricated provider/model/Pipeline metadata.
- Render deterministic unified diffs with typed context/addition/deletion lines and old/new line numbers. Long paths and lines scroll locally; empty, binary, deleted, renamed, and conflict states have explicit bounded presentations.
- Review progress is session-memory Mock state keyed by workspace, branch/target, and stable change ID. Users can mark/unmark a file as viewed; branch, workspace, or target changes cannot leak viewed state into another review.
- The controller owns active workspace/branch/target scope plus independent repository/history, diff, and review epochs. Late success/failure from an older workspace, branch, selected change, commit, or replaced request returns `null` and cannot overwrite current loading/error/data/review state.
- Add a first-class `git` AppView to expanded and collapsed navigation. It replaces Chat/composer and hides the Pipeline sidebar, while leaving Files/W03 state intact for return navigation.
- The Git view uses a bounded two-pane desktop layout: branch/repository controls and Changes/History navigation on the left, selected diff/review detail on the right. Loading, empty, no-repository, error, retry, clean, and unavailable-workspace states must be distinct.
- Workspace switching immediately clears visible Git state and invalidates all Git epochs. Entering or refreshing Git reloads canonical Mock status; selecting another branch/history entry/change clears stale detail immediately.
- No business branch names, commits, paths, authors, diffs, or status arrays may live in components/controllers. Presentation mappings belong in typed domain/catalog helpers and business data belongs in fixtures/store results.
- At 1440x900 and 1024x768, branch controls, grouped changes, history, review progress, long Windows paths, and diff lines remain usable with zero root horizontal overflow and local pane scrolling.
- Add an English seven-section executable Git/SCM frontend contract and synchronize the frontend index, component, state, type-safety, directory, file-tree, and workspace-document guidance.

## Acceptance Criteria

- [x] Domain/fixture tests cover enums, cloning/validation, fixture/tree referential integrity, HEAD/index/working comparisons, staged plus unstaged identity, runtime create/rename/delete/save projection, long Windows paths, binary/conflict data, history ordering, and no-repository workspaces.
- [x] Store/service tests cover deterministic operation keys/delays/errors, detached results, reset and instance isolation, branch-scoped data, dynamic working-tree refresh, unified text diff generation, binary fallback, and reviewed-state isolation.
- [x] Controller tests cover active-scope rejection, invalid returned repository/history/diff/review data, repository/history replacement, selected-change replacement, workspace/branch/target switches, stale success/failure, and independent epochs.
- [x] Component tests cover branch inspection, Changes/History switching, staged/unstaged/untracked/conflicted groups, clean/no-repository/loading/error/retry states, commit selection, rename/delete/binary/conflict diffs, mark viewed, accessible names, and local overflow classes.
- [x] AppShell tests cover expanded/collapsed Git navigation, Chat/composer/Pipeline hiding, workspace reload, late old-workspace/branch/change isolation, W02/W03 mutation-to-status refresh, unsaved-draft exclusion, Files return with draft intact, and workbench regression.
- [x] Browser and Tauri runtime use Mock `ScmService`/`GitReviewService`; no package, Rust command, host Git process, filesystem read, or transport DTO is added.
- [x] The view visibly supports branch-scoped inspection, status groups, unified diff, commit history, and per-file viewed progress for the default Mock repository, with clean/POSIX, Windows-long-path, and no-repository scenarios.
- [x] 1440x900 and 1024x768 visual checks show bounded panes, readable diff colors/line numbers, local horizontal scrolling, usable review controls, and zero root/body overflow.
- [x] The executable Git/SCM contract and related frontend specs are synchronized without weakening W02/W03 ownership boundaries.
- [x] `pnpm check:hardcoding`, focused Git/file/document/AppShell tests, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and post-merge master regression all pass.

## Out of Scope

- Real `.git` discovery, filesystem reads/watchers, Git CLI subprocesses, libgit2, Rust commands, credentials, remotes, or backend schema changes.
- Checkout/switch, stage/unstage, discard, commit/amend, push/pull/fetch, merge/rebase/cherry-pick/revert, stash, tag, branch CRUD, conflict resolution, patch apply, or destructive confirmation flows.
- Inline review comments, threaded discussions, approvals, external pull requests, provider-hosted review APIs, or collaboration/persistence across app restarts.
- Syntax-aware or side-by-side diff engines, blame, search, arbitrary historical file checkout, large-repository virtualization, or binary/media rendering.
- Generic Dock tabs/resizing (T01), Terminal/jobs (T02), SSH/SFTP repositories (T04), Pipeline review/apply (A03), Chat attachments (C04), or real remote workspaces (R02).
