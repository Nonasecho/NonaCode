-- System tool settings and Hook enablement (Task 9.3.1). Application-scoped
-- singleton aggregate in the config database: one row (singleton_id = 1)
-- holding two independent optimistic-lock revisions plus two JSON state
-- blocks — one for the system tool permission catalog and one for the Hook
-- enablement catalog. The row shape mirrors the shared Mock aggregate
-- (src/mocks/MockSystemToolsStore.ts) and the TypeScript domain
-- (src/domain/systemTools.ts): the permission catalog is the 6
-- SYSTEM_TOOL_IDS in catalog order and the Hook catalog is the 4 HOOK_IDS in
-- catalog order, each with its own revision.
--
-- The store seeds lazily on first access with the fixture mirroring
-- src/mocks/fixtures/systemToolsFixtures.ts verbatim (revision 1 for both
-- blocks). The contract has no workspace parameter, so the aggregate is a
-- singleton: application scope, no workspace path key.
--
-- This table persists configuration records only; no tool executes and no
-- Hook callback is registered (execution/hostExecution/registration stay
-- disabled). Rows are plain data records and reopen deterministically after
-- an app restart.

CREATE TABLE IF NOT EXISTS system_tool_hooks_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    system_tools_revision INTEGER NOT NULL CHECK (system_tools_revision >= 1),
    hooks_revision INTEGER NOT NULL CHECK (hooks_revision >= 1),
    system_tools_json TEXT NOT NULL CHECK (json_valid(system_tools_json)),
    hooks_json TEXT NOT NULL CHECK (json_valid(hooks_json)),
    updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);
