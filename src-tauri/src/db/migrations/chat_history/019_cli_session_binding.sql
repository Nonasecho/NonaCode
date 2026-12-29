-- Migration 019: external CLI session continuation & cross-CLI handoff cursor.
--
-- Stores `(conversation_id, cli_kind) -> external_session_id` so multi-turn
-- conversations resume via `claude --resume <session_id>` or
-- `codex exec resume <thread_id>`, while `last_sequence` lets NonaCode inject
-- a concise handoff block whenever intermediate turns ran on a different CLI.

CREATE TABLE IF NOT EXISTS cli_conversation_session (
    conversation_id TEXT NOT NULL,
    cli_kind TEXT NOT NULL CHECK (cli_kind IN ('claude-code-cli', 'codex-cli')),
    external_session_id TEXT NOT NULL CHECK (length(trim(external_session_id)) > 0),
    last_sequence INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, cli_kind),
    FOREIGN KEY (conversation_id) REFERENCES chatHistory(id) ON DELETE CASCADE
);
