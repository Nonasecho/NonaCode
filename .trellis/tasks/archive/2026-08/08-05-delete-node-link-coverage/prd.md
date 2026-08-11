# Cover NoFollowKind::Link branch in delete_node

## Goal

Add a test for the `NoFollowKind::Link` branch in `delete_node` (`src-tauri/src/services/workspace_files/store.rs:312`). This branch rejects symlink deletion with `ServiceError::validation("path", "workspace links cannot be deleted")` but currently has zero test coverage (flagged by P1 #1 publish_mutation verification as an orthogonal coverage gap).

## Approach

Create a test that:
1. Sets up a workspace with a real file plus a symlink pointing to that file (inside the workspace, so it doesn't trip escape/traversal rejection at `resolve_mutation_target` time).
2. Calls `delete_node` on the symlink path.
3. Asserts the error is `Validation { field: "path", .. }`.

Cross-platform: gate on the existing `symlink_to` helper (`src-tauri/src/services/workspace_files/store.rs:2278`) which returns `false` on Windows-without-privilege. Skip the test when symlink creation isn't permitted.

## Acceptance Criteria

- [ ] New test `delete_rejects_symlink_node` (or similar) exists in the workspace_files store test module.
- [ ] Test exercises the `NoFollowKind::Link => Err(...)` branch and asserts `Validation { field: "path" }`.
- [ ] Test uses the existing `symlink_to` helper for cross-platform skip-on-Windows-without-privilege behavior.
- [ ] `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` clean.
- [ ] All existing tests pass unchanged.
