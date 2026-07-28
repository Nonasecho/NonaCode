ALTER TABLE skill_library_entry_state ADD COLUMN validation_fingerprint TEXT NULL CHECK (
    validation_fingerprint IS NULL OR length(validation_fingerprint) = 16
);

ALTER TABLE skill_library_entry_state ADD COLUMN validation_status TEXT NULL CHECK (
    validation_status IS NULL OR validation_status IN ('valid', 'warning', 'invalid')
);

ALTER TABLE skill_library_entry_state ADD COLUMN validation_checked_at TEXT NULL CHECK (
    validation_checked_at IS NULL OR length(trim(validation_checked_at)) > 0
);
