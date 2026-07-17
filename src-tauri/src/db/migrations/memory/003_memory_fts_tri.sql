CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts_tri USING fts5(
    slug UNINDEXED,
    text,
    tokenize='trigram'
);
