CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
    slug UNINDEXED,
    description,
    body,
    aliases,
    tokenize='unicode61'
);
