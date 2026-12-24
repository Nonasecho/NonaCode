-- Model-level sampling defaults (chat-flow §14.10).
-- NULL means "never send the field": the provider adapter default applies and
-- the request body carries no key at all. Existing rows migrate as NULL, so
-- every pre-existing Model keeps exactly its previous wire behavior.
ALTER TABLE provider_model_model ADD COLUMN temperature REAL;
ALTER TABLE provider_model_model ADD COLUMN top_p REAL;
