ALTER TABLE provider_model_model ADD COLUMN context_window INTEGER;
ALTER TABLE provider_model_model ADD COLUMN max_tokens INTEGER;

UPDATE provider_model_model
SET context_window = CASE id
    WHEN 'claude-sonnet' THEN 200000
    WHEN 'claude-opus' THEN 200000
    WHEN 'gpt-5-codex' THEN 400000
    WHEN 'gemini-pro' THEN 1000000
    WHEN 'local-code' THEN 128000
    ELSE NULL
END,
max_tokens = CASE id
    WHEN 'claude-sonnet' THEN 8192
    WHEN 'claude-opus' THEN 32000
    WHEN 'gpt-5-codex' THEN 128000
    WHEN 'gemini-pro' THEN 64000
    WHEN 'local-code' THEN 16000
    ELSE NULL
END;
