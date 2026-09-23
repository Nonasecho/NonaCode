//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;
use rusqlite::params;


#[path = "store_tail_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

#[derive(Debug)]
pub(crate) struct StagedBody {
    pub(crate) body_path: String,
    pub(crate) path: PathBuf,
    pub(crate) cleanup: bool,
}

impl StagedBody {
    pub(crate) fn new(body_path: String, path: PathBuf) -> Self {
        Self {
            body_path,
            path,
            cleanup: true,
        }
    }

    pub(crate) fn body_path(&self) -> &str {
        &self.body_path
    }

    pub(crate) fn commit(mut self) -> String {
        self.cleanup = false;
        std::mem::take(&mut self.body_path)
    }
}

impl Drop for StagedBody {
    fn drop(&mut self) {
        if self.cleanup {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub(crate) fn is_supported_body_name(name: &str) -> bool {
    is_owned_body_name(name)
        || name
            .strip_suffix(BODY_FILE_SUFFIX)
            .is_some_and(|id| id.len() <= ID_MAX_LENGTH && is_id(id))
}

pub(crate) fn is_owned_body_name(name: &str) -> bool {
    name.strip_prefix(BODY_FILE_PREFIX)
        .and_then(|value| value.strip_suffix(BODY_FILE_SUFFIX))
        .is_some_and(is_simple_uuid)
}

pub(crate) fn is_owned_orphan_name(name: &str) -> bool {
    is_owned_body_name(name)
        || name
            .strip_prefix(BODY_TEMP_PREFIX)
            .and_then(|value| value.strip_suffix(BODY_TEMP_SUFFIX))
            .is_some_and(is_simple_uuid)
}

pub(crate) fn is_simple_uuid(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub(crate) struct CreateRow<'a> {
    pub(crate) id: &'a str,
    pub(crate) slug: &'a str,
    pub(crate) scope: &'a str,
    pub(crate) workspace_path: Option<&'a str>,
    pub(crate) r#type: &'a str,
    pub(crate) editable: &'a MemoryEditableDraftDto,
    pub(crate) resolved: &'a ResolvedConfidence,
    pub(crate) relations: &'a [MaterializedRelation],
    pub(crate) body_path: &'a str,
    pub(crate) timestamp: &'a str,
}

#[derive(Debug, Clone)]
pub(crate) struct MemoryRow {
    pub(crate) id: String,
    pub(crate) revision: i64,
    pub(crate) slug: String,
    pub(crate) scope: String,
    pub(crate) workspace_path: Option<String>,
    pub(crate) r#type: String,
    pub(crate) description: String,
    pub(crate) confidence: String,
    pub(crate) confidence_auto_downgraded: bool,
    pub(crate) review_status: String,
    pub(crate) body_path: String,
    pub(crate) source_quote: Option<String>,
    pub(crate) reasoning: Option<String>,
    pub(crate) supersedes: String,
    pub(crate) conflicts_with: String,
    pub(crate) aliases: String,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

pub(crate) struct ResolvedConfidence {
    pub(crate) confidence: String,
    pub(crate) confidence_auto_downgraded: bool,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub(crate) struct MaterializedRelation {
    pub(crate) kind: String,
    pub(crate) target_id: Option<String>,
    pub(crate) target_slug: String,
    pub(crate) target_description: Option<String>,
    pub(crate) availability: String,
}

pub(crate) struct RelationSource<'a> {
    pub(crate) id: &'a str,
    pub(crate) slug: &'a str,
    pub(crate) scope: &'a str,
    pub(crate) workspace_path: Option<&'a str>,
}

pub(crate) struct BrowseCandidate {
    pub(crate) row: MemoryRow,
    pub(crate) matched: Option<BrowseMatch>,
}

#[derive(Clone)]
pub(crate) struct BrowseMatch {
    pub(crate) field: String,
    pub(crate) excerpt: String,
}

pub(crate) const MAX_ENTRIES: usize = 500;
pub(crate) const QUERY_MAX_LENGTH: usize = 200;
/// Trigram FTS5 tokenizer requires ≥3 codepoints to produce any token.
/// Keep in sync with MEMORY_QUERY_MIN_LENGTH in src/domain/memory.ts.
pub(crate) const QUERY_MIN_LENGTH: usize = 3;
pub(crate) const PAGE_LIMIT_MAX: i64 = 50;
pub(crate) const BODY_MAX_BYTES: usize = 8 * 1024;
pub(crate) const SLUG_MAX_LENGTH: usize = 120;
pub(crate) const ID_MAX_LENGTH: usize = 96;
pub(crate) const DESCRIPTION_MAX_LENGTH: usize = 500;
pub(crate) const SOURCE_QUOTE_MAX_LENGTH: usize = 1_000;
pub(crate) const REASONING_MAX_LENGTH: usize = 2_000;
pub(crate) const ALIAS_MAX_LENGTH: usize = 120;
pub(crate) const MAX_ALIASES: usize = 12;
pub(crate) const MAX_RELATIONS: usize = 16;
pub(crate) const MATCH_EXCERPT_MAX_LENGTH: usize = 180;
pub(crate) const FTS_MATCH_LIMIT: i64 = 1000;

pub(crate) const WRITABLE_TYPES: &[&str] = &["user", "feedback", "project", "reference"];
pub(crate) const ALL_TYPES: &[&str] = &["user", "feedback", "project", "reference", "daily"];
pub(crate) const SCOPES: &[&str] = &["global", "project"];
pub(crate) const CONFIDENCE_LEVELS: &[&str] = &["low", "medium", "high"];
pub(crate) const RELATION_KINDS: &[&str] = &["supersedes", "conflicts-with"];
pub(crate) const MATCH_FIELDS: &[&str] = &["slug", "description", "body", "alias", "source-quote"];

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn canonical_workspace(path: &str) -> String {
    path.trim().replace('\\', "/")
}

pub(crate) fn normalize_query(value: &str) -> String {
    let trimmed = value.trim();
    let mut out = String::with_capacity(trimmed.len());
    let mut last_space = false;
    for ch in trimmed.chars() {
        if ch.is_whitespace() {
            if !last_space {
                out.push(' ');
            }
            last_space = true;
        } else {
            out.push(ch);
            last_space = false;
        }
    }
    out.to_lowercase()
}

pub(crate) fn load_memory_row(conn: &Connection, id: &str) -> Option<MemoryRow> {
    conn.query_row(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta WHERE id = ?1",
        params![id],
        memory_row_mapper,
    )
    .ok()
}

pub(crate) fn memory_row_mapper(row: &rusqlite::Row) -> rusqlite::Result<MemoryRow> {
    Ok(MemoryRow {
        id: row.get(0)?,
        revision: row.get(1)?,
        slug: row.get(2)?,
        scope: row.get(3)?,
        workspace_path: row.get(4)?,
        r#type: row.get(5)?,
        description: row.get(6)?,
        confidence: row.get(7)?,
        confidence_auto_downgraded: row.get::<_, i64>(8)? != 0,
        review_status: row.get(9)?,
        body_path: row.get(10)?,
        source_quote: row.get(11)?,
        reasoning: row.get(12)?,
        supersedes: row.get(13)?,
        conflicts_with: row.get(14)?,
        aliases: row.get(15)?,
        created_at: row.get(16)?,
        updated_at: row.get(17)?,
    })
}

pub(crate) fn row_visible(row: &MemoryRow, workspace_path: &str) -> bool {
    row.scope == "global" || row.workspace_path.as_deref() == Some(workspace_path)
}

pub(crate) fn select_fts_match_slugs(conn: &Connection, normalized_query: &str) -> Result<Vec<String>> {
    let mut stmt = conn
        .prepare(
            "SELECT slug FROM memory_fts_tri
             WHERE text MATCH ?
             ORDER BY rank
             LIMIT ?",
        )
        .context("prepare Memory FTS tri match statement")?;
    let rows = match stmt.query_map(params![normalized_query, FTS_MATCH_LIMIT], |row| {
        row.get::<_, String>(0)
    }) {
        Ok(rows) => rows,
        Err(_) => {
            return Err(ServiceError::validation(
                "query",
                "Memory query was rejected by the search index",
            )
            .into());
        }
    };
    let mut slugs = Vec::new();
    for row in rows {
        match row {
            Ok(slug) => slugs.push(slug),
            // FTS5 parses the MATCH expression lazily during row iteration, so
            // syntax errors surface here rather than at query_map time. Surface
            // them as validation errors so callers can map to HTTP 400 rather
            // than 500; benign per-row corruption is also folded in because the
            // FTS index is derived and rebuildable.
            Err(_) => {
                return Err(ServiceError::validation(
                    "query",
                    "Memory query was rejected by the search index",
                )
                .into());
            }
        }
    }
    Ok(slugs)
}

pub(crate) fn collect_browse_candidates(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    if normalized_query.is_empty() {
        collect_browse_no_query(conn, workspace_path, scope_filter, type_filter)
    } else {
        collect_browse_with_query(
            store,
            conn,
            workspace_path,
            scope_filter,
            type_filter,
            normalized_query,
        )
    }
}

pub(crate) fn collect_browse_no_query(
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
) -> Result<Vec<BrowseCandidate>> {
    let mut sql = String::from(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta
         WHERE (scope = 'global' OR workspace_path = ?)",
    );
    let mut params_vec: Vec<&dyn rusqlite::ToSql> = vec![&workspace_path];
    if scope_filter != "all" {
        sql.push_str(" AND scope = ?");
        params_vec.push(&scope_filter);
    }
    if type_filter != "all" {
        sql.push_str(" AND type = ?");
        params_vec.push(&type_filter);
    }
    sql.push_str(" ORDER BY updated_at DESC, slug ASC");

    let mut stmt = conn
        .prepare(&sql)
        .context("prepare Memory browse (no query) statement")?;
    let rows = stmt
        .query_map(params_vec.as_slice(), memory_row_mapper)
        .context("query Memory browse (no query) rows")?;
    let mut candidates = Vec::new();
    for row in rows {
        let row = row.context("read Memory browse (no query) row")?;
        candidates.push(BrowseCandidate { row, matched: None });
    }
    Ok(candidates)
}

pub(crate) fn collect_browse_with_query(
    store: &MemoryStore,
    conn: &Connection,
    workspace_path: &str,
    scope_filter: &str,
    type_filter: &str,
    normalized_query: &str,
) -> Result<Vec<BrowseCandidate>> {
    // Bail out early when the FTS index has no hits; this also lets us treat any
    // FTS syntax error as a validation error before we touch memory_meta.
    let fts_slugs = select_fts_match_slugs(conn, normalized_query)?;
    if fts_slugs.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders = vec!["?"; fts_slugs.len()].join(",");
    let mut sql = format!(
        "SELECT id, revision, slug, scope, workspace_path, type, description, confidence,
                confidence_auto_downgraded, review_status, body_path, source_quote, reasoning,
                supersedes, conflicts_with, aliases, created_at, updated_at
         FROM memory_meta
         WHERE slug IN ({placeholders})
         AND (scope = 'global' OR workspace_path = ?)"
    );
    let mut params_vec: Vec<&dyn rusqlite::ToSql> = Vec::new();
    for slug in &fts_slugs {
        params_vec.push(slug);
    }
    params_vec.push(&workspace_path);
    if scope_filter != "all" {
        sql.push_str(" AND scope = ?");
        params_vec.push(&scope_filter);
    }
    if type_filter != "all" {
        sql.push_str(" AND type = ?");
        params_vec.push(&type_filter);
    }

    let mut stmt = conn
        .prepare(&sql)
        .context("prepare Memory browse (with query) statement")?;
    let rows = stmt
        .query_map(params_vec.as_slice(), memory_row_mapper)
        .context("query Memory browse (with query) rows")?;
    let mut candidates = Vec::new();
    for row in rows {
        let row = row.context("read Memory browse (with query) row")?;
        let body = store
            .read_body_for_match(&row.body_path)
            .unwrap_or_default();
        let aliases: Vec<String> = serde_json::from_str(&row.aliases).unwrap_or_default();
        let matched = compute_field_priority_match(&row, &body, &aliases, normalized_query)
            .map(|(field, excerpt)| BrowseMatch { field, excerpt });
        if let Some(matched) = matched {
            candidates.push(BrowseCandidate {
                row,
                matched: Some(matched),
            });
        }
    }
    candidates.sort_by(compare_browse_candidates);
    Ok(candidates)
}

pub(crate) fn compute_field_priority_match(
    row: &MemoryRow,
    body: &str,
    aliases: &[String],
    normalized_query: &str,
) -> Option<(String, String)> {
    // Field priority MUST stay aligned with MEMORY_MATCH_FIELDS in
    // src/domain/memory.ts and the Mock's createMemoryMatch candidate walk.
    // Order: slug → description → body → each alias (storage order) → source-quote.
    let static_candidates: [(&str, &str); 3] = [
        ("slug", &row.slug),
        ("description", &row.description),
        ("body", body),
    ];
    for (field, value) in static_candidates {
        if !value.is_empty() {
            if let Some(excerpt) = matching_excerpt(value, normalized_query) {
                return Some((field.to_string(), excerpt));
            }
        }
    }
    for alias in aliases {
        if !alias.is_empty() {
            if let Some(excerpt) = matching_excerpt(alias, normalized_query) {
                return Some(("alias".to_string(), excerpt));
            }
        }
    }
    if let Some(source_quote) = row.source_quote.as_deref() {
        if !source_quote.is_empty() {
            if let Some(excerpt) = matching_excerpt(source_quote, normalized_query) {
                return Some(("source-quote".to_string(), excerpt));
            }
        }
    }
    None
}

pub(crate) fn matching_excerpt(value: &str, normalized_query: &str) -> Option<String> {
    let normalized_value = value.to_lowercase();
    let match_index = normalized_value.find(normalized_query)?;
    let leading_room = (MATCH_EXCERPT_MAX_LENGTH.saturating_sub(normalized_query.len())) / 2;
    let start = match_index.saturating_sub(leading_room);
    let end = (start + MATCH_EXCERPT_MAX_LENGTH).min(value.len());
    let mut prefix = if start > 0 { "..." } else { "" }.to_string();
    prefix.push_str(&value[start..end]);
    if end < value.len() {
        prefix.push_str("...");
    }
    Some(prefix)
}

pub(crate) fn compare_browse_candidates(
    left: &BrowseCandidate,
    right: &BrowseCandidate,
) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    if let (Some(lm), Some(rm)) = (left.matched.as_ref(), right.matched.as_ref()) {
        let left_rank = MATCH_FIELDS
            .iter()
            .position(|field| *field == lm.field)
            .unwrap_or(MATCH_FIELDS.len());
        let right_rank = MATCH_FIELDS
            .iter()
            .position(|field| *field == rm.field)
            .unwrap_or(MATCH_FIELDS.len());
        if left_rank != right_rank {
            return left_rank.cmp(&right_rank);
        }
    }
    let time_diff = right.row.updated_at.cmp(&left.row.updated_at);
    if time_diff != Ordering::Equal {
        return time_diff;
    }
    left.row.slug.cmp(&right.row.slug)
}

pub(crate) fn project_browse_item(candidate: &BrowseCandidate) -> MemoryBrowseItemDto {
    let summary = project_summary(&candidate.row);
    let match_field = candidate.matched.clone().map(|m| MemoryMatchDto {
        field: m.field,
        excerpt: m.excerpt,
    });
    MemoryBrowseItemDto {
        memory: summary,
        match_field,
    }
}

pub(crate) fn project_summary(row: &MemoryRow) -> MemorySummaryDto {
    let (supersedes, conflicts) = parse_relation_counts(&row.supersedes, &row.conflicts_with);
    MemorySummaryDto {
        id: row.id.clone(),
        revision: row.revision,
        slug: row.slug.clone(),
        scope: row.scope.clone(),
        workspace_path: row.workspace_path.clone(),
        r#type: row.r#type.clone(),
        description: row.description.clone(),
        confidence: row.confidence.clone(),
        confidence_auto_downgraded: row.confidence_auto_downgraded,
        review_status: row.review_status.clone(),
        source_quote: row.source_quote.clone(),
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
        relation_counts: MemoryRelationCounts {
            supersedes,
            conflicts_with: conflicts,
        },
    }
}

pub(crate) fn project_detail(tx: &Connection, row: MemoryRow, body: String) -> Result<MemoryDetailDto> {
    let aliases: Vec<String> = serde_json::from_str(&row.aliases).unwrap_or_default();
    let relations = project_relations(tx, &row)?;
    Ok(MemoryDetailDto {
        summary: project_summary(&row),
        body,
        reasoning: row.reasoning.clone(),
        aliases,
        relations,
    })
}

pub(crate) fn project_relations(tx: &Connection, row: &MemoryRow) -> Result<Vec<MemoryRelationDto>> {
    let supersedes: Vec<String> = serde_json::from_str(&row.supersedes).unwrap_or_default();
    let conflicts: Vec<String> = serde_json::from_str(&row.conflicts_with).unwrap_or_default();
    let mut relations = Vec::new();
    for slug in supersedes {
        relations.push(resolve_relation_target(
            tx,
            "supersedes",
            &slug,
            &row.scope,
            row.workspace_path.as_deref(),
        )?);
    }
    for slug in conflicts {
        relations.push(resolve_relation_target(
            tx,
            "conflicts-with",
            &slug,
            &row.scope,
            row.workspace_path.as_deref(),
        )?);
    }
    Ok(relations)
}

pub(crate) fn resolve_relation_target(
    tx: &Connection,
    kind: &str,
    target_slug: &str,
    source_scope: &str,
    source_workspace: Option<&str>,
) -> Result<MemoryRelationDto> {
    let target = tx
        .query_row(
            "SELECT id, slug, description, scope, workspace_path FROM memory_meta WHERE slug = ?1",
            params![target_slug],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .ok();
    match target {
        Some((id, slug, description, scope, workspace_path)) => {
            let available = !(scope == "project"
                && (source_scope == "global" || source_workspace != workspace_path.as_deref()));
            Ok(MemoryRelationDto {
                kind: kind.to_string(),
                target_id: Some(id),
                target_slug: slug,
                target_description: description,
                availability: if available { "available" } else { "missing" }.to_string(),
            })
        }
        None => Ok(MemoryRelationDto {
            kind: kind.to_string(),
            target_id: None,
            target_slug: target_slug.to_string(),
            target_description: None,
            availability: "missing".to_string(),
        }),
    }
}





