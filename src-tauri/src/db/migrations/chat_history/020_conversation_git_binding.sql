-- Migration 020: dual-mode session <-> Git binding (Local Checkout vs Isolated Worktree).
--
-- Defaults every conversation to lightweight `local` checkout mode (no row needed)
-- and stores managed `worktree` bindings when a user provisions an isolated Git
-- worktree for parallel multi-CLI execution.

CREATE TABLE IF NOT EXISTS conversation_git_binding (
    conversation_id TEXT PRIMARY KEY,
    workspace_path TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('local', 'worktree')),
    worktree_path TEXT,
    branch_name TEXT,
    base_branch TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE
);
