ALTER TABLE provider_model_provider ADD COLUMN protocol TEXT NOT NULL DEFAULT 'openai-completions'
    CHECK (protocol IN ('openai-completions', 'openai-responses', 'anthropic-messages'));

UPDATE provider_model_provider SET protocol = 'anthropic-messages' WHERE id = 'anthropic';
