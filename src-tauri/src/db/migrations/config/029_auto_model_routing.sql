-- Migration 029: dormant Auto Work model-role bindings.
--
-- Missing rows mean that a phase inherits the accepted task's start model.
-- Bindings are deleted when their target model is deleted; service mutations
-- perform the same cleanup explicitly so snapshots and import previews can
-- report the change before persistence.

CREATE TABLE provider_model_role (
    role TEXT PRIMARY KEY CHECK (
        role IN ('judge', 'direct', 'plan', 'execute', 'review', 'search')
    ),
    model_id TEXT NOT NULL,
    FOREIGN KEY (model_id) REFERENCES provider_model_model(id) ON DELETE CASCADE
);

