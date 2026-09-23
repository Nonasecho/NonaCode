/**
 * The length and collection bounds the validators read.
 *
 * Part of the split of the former 1 036-line `domain/memory.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export const MEMORY_ID_MAX_LENGTH = 96;

export const MEMORY_SLUG_MAX_LENGTH = 120;

export const MEMORY_WORKSPACE_PATH_MAX_LENGTH = 512;

export const MEMORY_QUERY_MAX_LENGTH = 200;

/**
 * Trigram FTS5 tokenizer requires >=3 codepoints; the Rust backend rejects
 * shorter queries with a typed VALIDATION_ERROR. The Mock must produce the
 * same error so swapping services does not change observable behavior.
 */
export const MEMORY_QUERY_MIN_LENGTH = 3;

export const MEMORY_DESCRIPTION_MAX_LENGTH = 500;

export const MEMORY_BODY_MAX_LENGTH = 8_192;

export const MEMORY_SOURCE_QUOTE_MAX_LENGTH = 1_000;

export const MEMORY_REASONING_MAX_LENGTH = 2_000;

export const MEMORY_ALIAS_MAX_LENGTH = 120;

export const MEMORY_MAX_ALIASES = 12;

export const MEMORY_MAX_RELATIONS = 16;

export const MEMORY_MAX_ENTRIES = 500;

export const MEMORY_MATCH_EXCERPT_MAX_LENGTH = 180;

export const MEMORY_PAGE_LIMIT_MAX = 50;

export const MEMORY_PAGE_LIMIT_DEFAULT = 20;

export const MEMORY_INITIAL_CATALOG_REVISION = 1;
