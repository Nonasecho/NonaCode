ALTER TABLE provider_model_model ADD COLUMN protocol TEXT
    CHECK (protocol IS NULL OR protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages'));
