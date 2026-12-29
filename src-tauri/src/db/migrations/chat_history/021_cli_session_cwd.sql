-- Migration 021: track working directory scope per persisted external CLI session.
--
-- Claude Code stores conversation transcripts keyed by working directory, so
-- resuming a session ID created in a Local checkout after switching to an
-- isolated Git Worktree (or Remote Host Daemon) fails unless scoped by CWD.

ALTER TABLE cli_conversation_session
ADD COLUMN working_directory TEXT NOT NULL DEFAULT '';
