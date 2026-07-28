-- Migration 005: Add source column to skill_library_entry_state
-- Distinguishes app-owned skills (source='local') from user-imported skills (source='imported')

ALTER TABLE skill_library_entry_state ADD COLUMN source TEXT NOT NULL DEFAULT 'local';
