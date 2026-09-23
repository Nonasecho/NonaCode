//! Helpers split out of `store_tail.rs` (#11).
//!
//! Child of `store_tail`; pub(crate) keeps the parent glob re-export legal.

use super::*;
use rusqlite::params;

pub(crate) fn parse_relation_counts(supersedes: &str, conflicts: &str) -> (i64, i64) {
    let sup: Vec<String> = serde_json::from_str(supersedes).unwrap_or_default();
    let con: Vec<String> = serde_json::from_str(conflicts).unwrap_or_default();
    (sup.len() as i64, con.len() as i64)
}

pub(crate) fn split_relations(relations: &[MaterializedRelation]) -> (String, String) {
    let mut supersedes: Vec<String> = Vec::new();
    let mut conflicts: Vec<String> = Vec::new();
    for relation in relations {
        if relation.availability == "available" || relation.availability == "missing" {
            if relation.kind == "supersedes" {
                supersedes.push(relation.target_slug.clone());
            } else {
                conflicts.push(relation.target_slug.clone());
            }
        }
    }
    (
        serde_json::to_string(&supersedes).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&conflicts).unwrap_or_else(|_| "[]".to_string()),
    )
}

pub(crate) fn materialize_relations(
    tx: &Transaction,
    drafts: &[MemoryRelationDraftDto],
    source: RelationSource,
) -> Result<Vec<MaterializedRelation>> {
    if drafts.len() > MAX_RELATIONS {
        return Err(
            ServiceError::validation("relations", "Memory relations list is too long").into(),
        );
    }
    let mut relations = Vec::new();
    for draft in drafts {
        if draft.target_slug == source.slug {
            return Err(
                ServiceError::validation("relations", "Memory cannot relate to itself").into(),
            );
        }
        if !is_relation_kind(&draft.kind) {
            return Err(
                ServiceError::validation("relations", "Memory relation kind is invalid").into(),
            );
        }
        let target = tx
            .query_row(
                "SELECT id, slug, description, scope, workspace_path FROM memory_meta WHERE slug = ?1",
                params![draft.target_slug],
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
                if id == source.id {
                    return Err(ServiceError::validation(
                        "relations",
                        "Memory cannot relate to itself",
                    )
                    .into());
                }
                if scope == "project"
                    && (source.scope == "global"
                        || source.workspace_path != workspace_path.as_deref())
                {
                    return Err(ServiceError::validation(
                        "relations",
                        "Memory relation crosses workspace visibility",
                    )
                    .into());
                }
                relations.push(MaterializedRelation {
                    kind: draft.kind.clone(),
                    target_id: Some(id),
                    target_slug: slug,
                    target_description: description,
                    availability: "available".to_string(),
                });
            }
            None => {
                return Err(ServiceError::not_found(
                    "relations",
                    "Memory relation target is unavailable",
                )
                .into());
            }
        }
    }
    Ok(relations)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn update_meta_row(
    tx: &Transaction,
    id: &str,
    next_revision: i64,
    body_path: &str,
    draft: &MemoryEditableDraftDto,
    resolved: &ResolvedConfidence,
    relations: &[MaterializedRelation],
    timestamp: &str,
    body: &str,
) -> Result<()> {
    let aliases_json = serde_json::to_string(&draft.aliases).context("serialize aliases")?;
    let (supersedes, conflicts) = split_relations(relations);
    tx.execute(
        "UPDATE memory_meta SET
            description = ?1, confidence = ?2, confidence_auto_downgraded = ?3,
            source_quote = ?4, reasoning = ?5, supersedes = ?6, conflicts_with = ?7,
            aliases = ?8, revision = ?9, body_path = ?10, updated_at = ?11
         WHERE id = ?12",
        params![
            draft.description,
            resolved.confidence,
            resolved.confidence_auto_downgraded as i64,
            draft.source_quote,
            draft.reasoning,
            supersedes,
            conflicts,
            aliases_json,
            next_revision,
            body_path,
            timestamp,
            id,
        ],
    )
    .context("update Memory meta row")?;
    let slug: String = tx
        .query_row(
            "SELECT slug FROM memory_meta WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .context("read Memory slug for FTS")?;
    upsert_fts_rows(tx, id, &slug, &draft.description, body, &draft.aliases)?;
    Ok(())
}

pub(crate) fn update_review_status(
    tx: &Transaction,
    id: &str,
    next_revision: i64,
    status: &str,
    timestamp: &str,
) -> Result<()> {
    tx.execute(
        "UPDATE memory_meta SET review_status = ?1, revision = ?2, updated_at = ?3 WHERE id = ?4",
        params![status, next_revision, timestamp, id],
    )
    .context("update Memory review status")?;
    Ok(())
}

pub(crate) fn upsert_fts_rows(
    tx: &Transaction,
    id: &str,
    slug: &str,
    description: &str,
    body: &str,
    aliases: &[String],
) -> Result<()> {
    let aliases_text = aliases.join(" ");
    remove_fts_rows(tx, id)?;
    tx.execute(
        "INSERT INTO memory_fts (rowid, slug, description, body, aliases) VALUES (NULL, ?1, ?2, ?3, ?4)",
        params![slug, description, body, aliases_text],
    )
    .context("insert Memory FTS row")?;
    let rowid: i64 = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO memory_fts_tri (rowid, slug, text) VALUES (NULL, ?1, ?2)",
        params![
            slug,
            format!("{slug}\n{description}\n{body}\n{aliases_text}")
        ],
    )
    .context("insert Memory trigram FTS row")?;
    // Persist the memory id <-> fts rowid mapping via memory_meta body_path is insufficient;
    // we rely on slug-keyed FTS and delete-by-slug is not supported by FTS5 without rowid.
    let _ = rowid;
    Ok(())
}

pub(crate) fn remove_fts_rows(tx: &Transaction, id: &str) -> Result<()> {
    // FTS rows are keyed by rowid; until a durable rowid mapping is stored,
    // remove both indexes by the unique Memory slug and fail the surrounding
    // metadata transaction closed if either index cannot be updated.
    let slug: Option<String> = tx
        .query_row(
            "SELECT slug FROM memory_meta WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .context("read Memory slug for FTS removal")?;
    if let Some(slug) = slug {
        tx.execute("DELETE FROM memory_fts WHERE slug = ?1", params![slug])
            .context("delete Memory FTS row")?;
        tx.execute("DELETE FROM memory_fts_tri WHERE slug = ?1", params![slug])
            .context("delete Memory trigram FTS row")?;
    } else {
        // No metadata row means there is no trustworthy slug mapping for this
        // id. Callers deleting an existing Memory resolve the row first; create
        // is the only expected no-row path and has no prior FTS rows to remove.
        return Ok(());
    }
    Ok(())
}

pub(crate) fn generate_memory_id(tx: &Transaction, slug: &str) -> Result<String> {
    let mut id = slug.to_string();
    if id.len() > ID_MAX_LENGTH - ID_DISCRIMINATOR_LEN - 1 {
        id = id[ID_MAX_LENGTH - ID_DISCRIMINATOR_LEN - 1..].to_string();
    }
    let sequence = next_id_sequence(tx)?;
    let discriminator = format!("{sequence:08x}");
    let id = format!("{id}-{discriminator}");
    Ok(id)
}

pub(crate) fn next_id_sequence(tx: &Transaction) -> Result<u64> {
    let count: i64 = tx
        .query_row("SELECT COUNT(*) FROM memory_meta", [], |row| row.get(0))
        .context("count Memory entries for id")?;
    Ok(count as u64 + 1)
}

pub(crate) fn cursor_offset(cursor: Option<&str>, catalog_revision: i64) -> Result<i64> {
    match cursor {
        None => Ok(0),
        Some(value) => {
            let parts: Vec<&str> = value.split(':').collect();
            if parts.len() != 2 {
                return Err(
                    ServiceError::validation("cursor", "Memory cursor is malformed").into(),
                );
            }
            let revision: i64 = parts[0]
                .parse()
                .map_err(|_| ServiceError::validation("cursor", "Memory cursor is malformed"))?;
            let offset: i64 = parts[1]
                .parse()
                .map_err(|_| ServiceError::validation("cursor", "Memory cursor is malformed"))?;
            if revision != catalog_revision {
                return Err(ServiceError::validation(
                    "cursor",
                    "Memory cursor is stale for the current catalog revision",
                )
                .into());
            }
            Ok(offset)
        }
    }
}

pub(crate) fn cursor_from_offset(offset: i64, total: i64, catalog_revision: i64) -> Option<String> {
    if offset < total {
        Some(format!("{catalog_revision}:{offset}"))
    } else {
        None
    }
}

pub(crate) fn resolve_confidence(confidence: &str, source_quote: &Option<String>) -> ResolvedConfidence {
    if confidence == "high" {
        if let Some(quote) = source_quote {
            if quote.len() >= 5 {
                return ResolvedConfidence {
                    confidence: "high".to_string(),
                    confidence_auto_downgraded: false,
                };
            }
            return ResolvedConfidence {
                confidence: if quote.is_empty() {
                    "low".to_string()
                } else {
                    "medium".to_string()
                },
                confidence_auto_downgraded: true,
            };
        }
        return ResolvedConfidence {
            confidence: "low".to_string(),
            confidence_auto_downgraded: true,
        };
    }
    if confidence == "medium" && source_quote.is_none() {
        return ResolvedConfidence {
            confidence: "low".to_string(),
            confidence_auto_downgraded: true,
        };
    }
    ResolvedConfidence {
        confidence: confidence.to_string(),
        confidence_auto_downgraded: false,
    }
}

pub(crate) fn is_relation_kind(value: &str) -> bool {
    RELATION_KINDS.contains(&value)
}

// --- Validation helpers ---

pub(crate) fn validate_browse_input(input: &MemoryBrowseInputDto) -> Result<()> {
    require_workspace_path(&input.workspace_path)?;
    if input.query.len() > QUERY_MAX_LENGTH {
        return Err(ServiceError::validation("query", "Memory query is too long").into());
    }
    if !input.query.is_empty() && input.query.chars().count() < QUERY_MIN_LENGTH {
        return Err(ServiceError::validation(
            "query",
            "Memory query must be at least 3 characters",
        )
        .into());
    }
    if input.scope_filter != "all" && !SCOPES.contains(&input.scope_filter.as_str()) {
        return Err(
            ServiceError::validation("scopeFilter", "Memory scope filter is invalid").into(),
        );
    }
    if input.type_filter != "all" && !ALL_TYPES.contains(&input.type_filter.as_str()) {
        return Err(ServiceError::validation("typeFilter", "Memory type filter is invalid").into());
    }
    if input.limit <= 0 || input.limit > PAGE_LIMIT_MAX {
        return Err(ServiceError::validation("limit", "Memory page limit is invalid").into());
    }
    Ok(())
}

pub(crate) fn validate_read_input(input: &MemoryReadInputDto) -> Result<()> {
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    Ok(())
}

pub(crate) fn validate_create_input(input: &MemoryCreateInputDto) -> Result<()> {
    if input.action != "create" {
        return Err(ServiceError::validation("action", "Memory create action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    if input.expected_catalog_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedCatalogRevision",
            "Memory catalog revision must be positive",
        )
        .into());
    }
    validate_create_draft(&input.draft)?;
    Ok(())
}

pub(crate) fn validate_create_draft(draft: &MemoryCreateDraftDto) -> Result<()> {
    require_slug(&draft.slug)?;
    if !SCOPES.contains(&draft.scope.as_str()) {
        return Err(ServiceError::validation("scope", "Memory scope is invalid").into());
    }
    if !WRITABLE_TYPES.contains(&draft.r#type.as_str()) {
        return Err(ServiceError::validation("type", "Memory type is invalid").into());
    }
    validate_editable_draft(&draft.editable)?;
    Ok(())
}

pub(crate) fn validate_update_input(input: &MemoryUpdateInputDto) -> Result<()> {
    if input.action != "update" {
        return Err(ServiceError::validation("action", "Memory update action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    validate_editable_draft(&input.draft)?;
    Ok(())
}

pub(crate) fn validate_delete_input(input: &MemoryDeleteInputDto) -> Result<()> {
    if input.action != "delete" {
        return Err(ServiceError::validation("action", "Memory delete action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_catalog_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedCatalogRevision",
            "Memory catalog revision must be positive",
        )
        .into());
    }
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    Ok(())
}

pub(crate) fn validate_accept_input(input: &MemoryAcceptInputDto) -> Result<()> {
    if input.action != "accept" {
        return Err(ServiceError::validation("action", "Memory accept action is invalid").into());
    }
    require_workspace_path(&input.workspace_path)?;
    require_memory_id(&input.memory_id)?;
    if input.expected_memory_revision <= 0 {
        return Err(ServiceError::validation(
            "expectedMemoryRevision",
            "Memory revision must be positive",
        )
        .into());
    }
    Ok(())
}

pub(crate) fn validate_editable_draft(draft: &MemoryEditableDraftDto) -> Result<()> {
    require_canonical_text(&draft.description, DESCRIPTION_MAX_LENGTH, "description")?;
    validate_body(&draft.body)?;
    if !CONFIDENCE_LEVELS.contains(&draft.confidence.as_str()) {
        return Err(ServiceError::validation("confidence", "Memory confidence is invalid").into());
    }
    if let Some(quote) = &draft.source_quote {
        require_canonical_text(quote, SOURCE_QUOTE_MAX_LENGTH, "sourceQuote")?;
    }
    if let Some(reasoning) = &draft.reasoning {
        require_canonical_text(reasoning, REASONING_MAX_LENGTH, "reasoning")?;
    }
    validate_aliases(&draft.aliases)?;
    validate_relation_drafts(&draft.relations)?;
    Ok(())
}

pub(crate) fn validate_body(body: &str) -> Result<()> {
    if body.is_empty() || body.len() > BODY_MAX_BYTES {
        return Err(ServiceError::validation("body", "Memory body is required and bounded").into());
    }
    Ok(())
}

pub(crate) fn validate_aliases(aliases: &[String]) -> Result<()> {
    if aliases.len() > MAX_ALIASES {
        return Err(ServiceError::validation("aliases", "Memory alias list is too long").into());
    }
    let mut seen = std::collections::HashSet::new();
    for alias in aliases {
        require_canonical_text(alias, ALIAS_MAX_LENGTH, "alias")?;
        let normalized = alias.to_lowercase();
        if !seen.insert(normalized) {
            return Err(ServiceError::validation("aliases", "Memory alias is duplicated").into());
        }
    }
    Ok(())
}

pub(crate) fn validate_relation_drafts(relations: &[MemoryRelationDraftDto]) -> Result<()> {
    if relations.len() > MAX_RELATIONS {
        return Err(
            ServiceError::validation("relations", "Memory relations list is too long").into(),
        );
    }
    let mut seen = std::collections::HashSet::new();
    for draft in relations {
        if !is_relation_kind(&draft.kind) {
            return Err(
                ServiceError::validation("relations", "Memory relation kind is invalid").into(),
            );
        }
        require_slug(&draft.target_slug)?;
        let key = (draft.kind.clone(), draft.target_slug.to_lowercase());
        if !seen.insert(key) {
            return Err(
                ServiceError::validation("relations", "Memory relation is duplicated").into(),
            );
        }
    }
    Ok(())
}

pub(crate) fn require_workspace_path(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > 512 || value.contains('\0') {
        return Err(
            ServiceError::validation("workspacePath", "Memory workspace path is invalid").into(),
        );
    }
    Ok(())
}

pub(crate) fn require_memory_id(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > ID_MAX_LENGTH || value != value.trim() || !is_id(value) {
        return Err(ServiceError::validation("memoryId", "Memory ID is invalid").into());
    }
    Ok(())
}

pub(crate) fn require_slug(value: &str) -> Result<()> {
    if value.is_empty() || value.len() > SLUG_MAX_LENGTH || value != value.trim() || !is_slug(value)
    {
        return Err(ServiceError::validation("slug", "Memory slug is invalid").into());
    }
    Ok(())
}

pub(crate) fn require_canonical_text(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty() || value.len() > max_length || value != value.trim() || value.contains('\0')
    {
        return Err(ServiceError::validation(
            field,
            "Memory text is required, trimmed, and bounded",
        )
        .into());
    }
    Ok(())
}

pub(crate) fn is_id(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    for ch in chars.clone() {
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '-')) {
            return false;
        }
    }
    let mut last_was_sep = false;
    for ch in value.chars() {
        if matches!(ch, '.' | '_' | ':' | '-') {
            if last_was_sep {
                return false;
            }
            last_was_sep = true;
        } else {
            last_was_sep = false;
        }
    }
    !last_was_sep
}

pub(crate) fn is_slug(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    for ch in chars {
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ':')) {
            return false;
        }
    }
    !value.ends_with(['-', '_', '.', ':'])
}
