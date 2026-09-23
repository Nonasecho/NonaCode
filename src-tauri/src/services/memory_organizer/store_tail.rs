//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;
use rusqlite::params;

// ===========================================================================
// Projection and persistence
// ===========================================================================

pub(crate) fn project_models(
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<Vec<MemoryOrganizerModelRefDto>> {
    let models = snapshot
        .providers
        .iter()
        .flat_map(|provider| {
            provider
                .models
                .iter()
                .filter(|model| model.enabled)
                .map(|model| MemoryOrganizerModelRefDto {
                    id: model.id.clone(),
                    provider_id: provider.id.clone(),
                    label: model.label.clone(),
                })
        })
        .collect::<Vec<_>>();
    Ok(models)
}

pub(crate) fn validate_model_available(
    draft: &MemoryOrganizerSettingsDraftDto,
    snapshot: &ProviderModelSettingsSnapshot,
) -> Result<()> {
    let Some(model) = draft.model.as_ref() else {
        return Ok(());
    };
    let available = snapshot.providers.iter().any(|provider| {
        provider.models.iter().any(|candidate| {
            candidate.enabled
                && candidate.id == model.id
                && provider.id == model.provider_id
                && candidate.label == model.label
        })
    });
    if !available {
        return Err(
            ServiceError::validation("model", "Memory Organizer Model is unavailable").into(),
        );
    }
    Ok(())
}

pub(crate) struct SettingsRow {
    pub(crate) revision: i64,
    pub(crate) enabled: bool,
    pub(crate) model_id: Option<String>,
    pub(crate) model_provider_id: Option<String>,
    pub(crate) model_label: Option<String>,
    pub(crate) frequency: String,
    pub(crate) local_time: String,
    pub(crate) weekday: Option<i64>,
    pub(crate) target_scope: String,
    pub(crate) mode: String,
    pub(crate) next_run_at: Option<String>,
}

pub(crate) fn load_settings_row(conn: &rusqlite::Connection) -> Result<SettingsRow> {
    conn.query_row(
        "SELECT revision, enabled, model_id, model_provider_id, model_label,
                frequency, local_time, weekday, target_scope, mode, next_run_at
         FROM memory_organizer_settings WHERE singleton_id = 1",
        [],
        |row| {
            Ok(SettingsRow {
                revision: row.get(0)?,
                enabled: row.get::<_, i64>(1)? != 0,
                model_id: row.get(2)?,
                model_provider_id: row.get(3)?,
                model_label: row.get(4)?,
                frequency: row.get(5)?,
                local_time: row.get(6)?,
                weekday: row.get(7)?,
                target_scope: row.get(8)?,
                mode: row.get(9)?,
                next_run_at: row.get(10)?,
            })
        },
    )
    .context("read organizer settings singleton")
}

pub(crate) fn row_to_settings(row: &SettingsRow) -> MemoryOrganizerSettingsDto {
    let model = match (&row.model_id, &row.model_provider_id, &row.model_label) {
        (Some(id), Some(provider_id), Some(label)) => Some(MemoryOrganizerModelRefDto {
            id: id.clone(),
            provider_id: provider_id.clone(),
            label: label.clone(),
        }),
        _ => None,
    };
    MemoryOrganizerSettingsDto {
        draft: MemoryOrganizerSettingsDraftDto {
            enabled: row.enabled,
            model,
            frequency: row.frequency.clone(),
            local_time: row.local_time.clone(),
            weekday: row.weekday,
            target_scope: row.target_scope.clone(),
            mode: row.mode.clone(),
        },
        revision: row.revision,
        next_run_at: row.next_run_at.clone(),
    }
}

pub(crate) fn persist_settings(
    tx: &rusqlite::Transaction,
    settings: &MemoryOrganizerSettingsDto,
) -> Result<()> {
    let (model_id, model_provider_id, model_label) = match &settings.draft.model {
        Some(model) => (
            Some(&model.id),
            Some(&model.provider_id),
            Some(&model.label),
        ),
        None => (None, None, None),
    };
    let enabled: i64 = if settings.draft.enabled { 1 } else { 0 };
    tx.execute(
        "UPDATE memory_organizer_settings
         SET revision = ?1, enabled = ?2, model_id = ?3, model_provider_id = ?4,
             model_label = ?5, frequency = ?6, local_time = ?7, weekday = ?8,
             target_scope = ?9, mode = ?10, next_run_at = ?11
         WHERE singleton_id = 1",
        params![
            settings.revision,
            enabled,
            model_id,
            model_provider_id,
            model_label,
            settings.draft.frequency,
            settings.draft.local_time,
            settings.draft.weekday,
            settings.draft.target_scope,
            settings.draft.mode,
            settings.next_run_at,
        ],
    )
    .context("persist organizer settings singleton")?;
    Ok(())
}

// ===========================================================================
// Quota projection
// ===========================================================================

pub(crate) struct QuotaAggregate {
    pub(crate) scope: String,
    pub(crate) workspace_path: Option<String>,
    pub(crate) used: i64,
    pub(crate) unreviewed_count: i64,
    pub(crate) oldest_unreviewed_at: Option<String>,
}

pub(crate) fn build_quota_rows(
    conn: &rusqlite::Connection,
    input: &MemoryQuotaReadInputDto,
    now: DateTime<Utc>,
) -> Result<Vec<MemoryQuotaRowDto>> {
    let mut statement = conn
        .prepare(
            "SELECT scope, workspace_path,
                    COUNT(*) AS used,
                    SUM(CASE WHEN review_status = 'unreviewed' THEN 1 ELSE 0 END) AS unreviewed,
                    MIN(CASE WHEN review_status = 'unreviewed' THEN updated_at END) AS oldest
             FROM memory_meta
             WHERE type <> 'daily'
               AND ((scope = 'global' AND workspace_path IS NULL)
                    OR (scope = 'project' AND workspace_path IS NOT NULL))
             GROUP BY scope, workspace_path",
        )
        .context("prepare organizer quota aggregation")?;
    let aggregates = statement
        .query_map([], |row| {
            let scope: String = row.get(0)?;
            let workspace_path: Option<String> = row.get(1)?;
            Ok(QuotaAggregate {
                scope,
                workspace_path,
                used: row.get(2)?,
                unreviewed_count: row.get(3)?,
                oldest_unreviewed_at: row.get(4)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("query organizer quota aggregation")?;
    drop(statement);

    // The global scope row is always present (used 0 when the catalog is empty),
    // matching MockMemoryStore which seeds keys with the global scope unconditionally.
    let mut keys: Vec<MemoryQuotaScopeKeyDto> = vec![MemoryQuotaScopeKeyDto {
        scope: "global".to_owned(),
        workspace_path: None,
    }];
    for aggregate in &aggregates {
        if aggregate.scope == "project" {
            keys.push(MemoryQuotaScopeKeyDto {
                scope: "project".to_owned(),
                workspace_path: aggregate.workspace_path.clone(),
            });
        }
    }
    if let Some(workspace_path) = &input.workspace_path {
        let requested = MemoryQuotaScopeKeyDto {
            scope: "project".to_owned(),
            workspace_path: Some(workspace_path.clone()),
        };
        if !keys.iter().any(|key| {
            key.scope == requested.scope && key.workspace_path == requested.workspace_path
        }) {
            keys.push(requested);
        }
    }
    keys.sort_by_key(quota_key);

    let rows = keys
        .into_iter()
        .map(|key| {
            let aggregate = aggregates.iter().find(|aggregate| {
                aggregate.scope == key.scope && aggregate.workspace_path == key.workspace_path
            });
            let used = aggregate.map(|a| a.used).unwrap_or(0);
            let unreviewed_count = aggregate.map(|a| a.unreviewed_count).unwrap_or(0);
            let oldest = aggregate.and_then(|a| a.oldest_unreviewed_at.as_deref());
            let headroom = SCOPE_LIMIT - used;
            let oldest_unreviewed_age_days = oldest.and_then(|timestamp| {
                DateTime::parse_from_rfc3339(timestamp).ok().map(|parsed| {
                    let delta = now.signed_duration_since(parsed.with_timezone(&Utc));
                    delta.num_days().max(0)
                })
            });
            MemoryQuotaRowDto {
                key,
                used,
                limit: SCOPE_LIMIT,
                headroom,
                unreviewed_count,
                archived_count: 0,
                oldest_unreviewed_age_days,
                level: quota_level(headroom).to_owned(),
            }
        })
        .collect();
    Ok(rows)
}

pub(crate) fn quota_key(key: &MemoryQuotaScopeKeyDto) -> String {
    format!(
        "{}:{}",
        key.scope,
        key.workspace_path.as_deref().unwrap_or("")
    )
}

pub(crate) fn tightest_scope(rows: &[MemoryQuotaRowDto]) -> Option<MemoryQuotaScopeKeyDto> {
    rows.iter()
        .min_by(|a, b| {
            a.headroom
                .cmp(&b.headroom)
                .then_with(|| quota_key(&a.key).cmp(&quota_key(&b.key)))
        })
        .map(|row| MemoryQuotaScopeKeyDto {
            scope: row.key.scope.clone(),
            workspace_path: row.key.workspace_path.clone(),
        })
}

pub(crate) fn aggregate_level(rows: &[MemoryQuotaRowDto]) -> String {
    rows.iter()
        .map(|row| quota_level_index(&row.level))
        .max()
        .map(|index| QUOTA_LEVELS[index].to_owned())
        .unwrap_or_else(|| "normal".to_owned())
}

pub(crate) fn read_history_revision(conn: &rusqlite::Connection) -> Result<i64> {
    conn.query_row(
        "SELECT history_revision FROM memory_organizer_history_state WHERE key = 'singleton'",
        [],
        |row| row.get(0),
    )
    .context("read organizer history revision")
}

// ===========================================================================
// Pure ports of TS domain functions (src/domain/memoryOrganizer.ts)
// ===========================================================================

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn quota_level(headroom: i64) -> &'static str {
    if headroom <= 5 {
        "exhausted"
    } else if headroom <= 20 {
        "critical"
    } else if headroom <= 50 {
        "degraded"
    } else if headroom <= 100 {
        "notice"
    } else {
        "normal"
    }
}

pub(crate) fn quota_level_index(level: &str) -> usize {
    QUOTA_LEVELS
        .iter()
        .copied()
        .position(|value| value == level)
        .unwrap_or(0)
}

/// Port of `calculateMemoryOrganizerNextRun` (`src/domain/memoryOrganizer.ts:455`).
/// Produces byte-identical ISO strings (`...Z`, millis) for shared inputs.
pub(crate) fn calculate_next_run(
    draft: &MemoryOrganizerSettingsDraftDto,
    now: DateTime<Utc>,
) -> Option<String> {
    if !draft.enabled || draft.frequency == "none" {
        return None;
    }
    let (hour, minute) = parse_local_time(&draft.local_time)?;
    // candidate = today (UTC date) at hour:minute:00.000 UTC.
    let candidate = now
        .date_naive()
        .and_hms_opt(hour, minute, 0)
        .map(|naive| naive.and_utc())?;
    match draft.frequency.as_str() {
        "daily" => {
            let mut candidate = candidate;
            if candidate <= now {
                candidate += Duration::days(1);
            }
            Some(candidate.to_rfc3339_opts(SecondsFormat::Millis, true))
        }
        "weekly" => {
            let weekday = draft.weekday.unwrap_or(0); // 0 = Sunday, matching TS getUTCDay.
            let candidate_dow = candidate.weekday().num_days_from_sunday() as i64;
            let mut days = (weekday - candidate_dow + 7) % 7;
            if days == 0 && candidate <= now {
                days = 7;
            }
            let candidate = candidate + Duration::days(days);
            Some(candidate.to_rfc3339_opts(SecondsFormat::Millis, true))
        }
        _ => None,
    }
}

pub(crate) fn parse_local_time(local_time: &str) -> Option<(u32, u32)> {
    let (hour, minute) = local_time.split_once(':')?;
    let hour: u32 = hour.parse().ok()?;
    let minute: u32 = minute.parse().ok()?;
    Some((hour, minute))
}

// ===========================================================================
// Validators (Rust ports of src/domain/memoryOrganizer.ts validators)
// ===========================================================================

pub(crate) fn validation<T>(field: &'static str, detail: &str) -> Result<T> {
    Err(ServiceError::validation(field, detail.to_owned()).into())
}

pub(crate) fn is_canonical_id(value: &str) -> bool {
    is_canonical_text(value) && value.len() <= ID_MAX_LENGTH && is_match_id_grammar(value)
}

pub(crate) fn is_match_id_grammar(value: &str) -> bool {
    // Mirrors /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/: one or more lowercase-alphanumeric
    // segments separated by '.', '_', ':', or '-'.
    fn is_segment(segment: &str) -> bool {
        !segment.is_empty()
            && segment
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
    }
    value.split(['.', '_', ':', '-']).all(is_segment)
}

pub(crate) fn is_canonical_text(value: &str) -> bool {
    !value.is_empty() && value == value.trim()
}

pub(crate) fn is_bounded_text(value: &str) -> bool {
    is_canonical_text(value) && value.chars().count() <= TEXT_MAX_LENGTH
}

pub(crate) fn is_valid_timestamp(value: &str) -> bool {
    is_canonical_text(value) && DateTime::parse_from_rfc3339(value).is_ok()
}

pub(crate) fn includes(values: &[&str], value: &str) -> bool {
    values.contains(&value)
}

pub(crate) fn validate_model_ref(value: &MemoryOrganizerModelRefDto) -> Result<()> {
    if !is_canonical_id(&value.id)
        || !is_canonical_id(&value.provider_id)
        || !is_bounded_text(&value.label)
    {
        return validation("model", "Memory Organizer Model reference is invalid");
    }
    Ok(())
}

pub(crate) fn validate_model_catalog(models: &[MemoryOrganizerModelRefDto]) -> Result<()> {
    if models.len() > 100 {
        return validation(
            "modelCatalog",
            "Memory Organizer Model catalog must be a bounded array",
        );
    }
    let mut ids = HashSet::new();
    for model in models {
        validate_model_ref(model)?;
        if !ids.insert(model.id.as_str()) {
            return validation("modelCatalog", "Memory Organizer Model IDs must be unique");
        }
    }
    Ok(())
}

pub(crate) fn validate_settings_draft(value: &MemoryOrganizerSettingsDraftDto) -> Result<()> {
    if !includes(&FREQUENCIES, &value.frequency) {
        return validation("frequency", "Memory Organizer frequency is invalid");
    }
    if !is_valid_local_time(&value.local_time) {
        return validation("localTime", "Memory Organizer local time is invalid");
    }
    if value.frequency == "weekly" {
        match value.weekday {
            Some(weekday) if (0..=6).contains(&weekday) => {}
            _ => return validation("weekday", "Memory Organizer weekly day is invalid"),
        }
    } else if value.weekday.is_some() {
        return validation(
            "weekday",
            "Memory Organizer weekday is only valid for weekly frequency",
        );
    }
    if !includes(&TARGET_SCOPES, &value.target_scope) {
        return validation("targetScope", "Memory Organizer target scope is invalid");
    }
    if !includes(&MODES, &value.mode) {
        return validation("mode", "Memory Organizer mode is invalid");
    }
    if let Some(model) = &value.model {
        validate_model_ref(model)?;
    }
    Ok(())
}

pub(crate) fn validate_settings(value: &MemoryOrganizerSettingsDto) -> Result<()> {
    validate_settings_draft(&value.draft)?;
    if value.revision < 1 {
        return validation(
            "revision",
            "Memory Organizer settings revision must be positive",
        );
    }
    let scheduled = value.draft.enabled && value.draft.frequency != "none";
    if scheduled {
        match &value.next_run_at {
            Some(timestamp) if is_valid_timestamp(timestamp) => {}
            _ => {
                return validation(
                    "nextRunAt",
                    "Memory Organizer next run timestamp is invalid",
                )
            }
        }
    } else if value.next_run_at.is_some() {
        return validation(
            "nextRunAt",
            "Memory Organizer next run timestamp must be empty",
        );
    }
    Ok(())
}

pub(crate) fn validate_settings_update_input(value: &MemoryOrganizerSettingsUpdateInputDto) -> Result<()> {
    if value.expected_revision < 1 {
        return validation(
            "expectedRevision",
            "Memory Organizer expected settings revision must be positive",
        );
    }
    validate_settings_draft(&value.draft)
}

pub(crate) fn validate_quota_read_input(value: &MemoryQuotaReadInputDto) -> Result<()> {
    match &value.workspace_path {
        None => Ok(()),
        Some(workspace_path) if is_canonical_text(workspace_path) => Ok(()),
        _ => validation("workspacePath", "Memory quota workspace is invalid"),
    }
}

pub(crate) fn validate_quota_scope_key(value: &MemoryQuotaScopeKeyDto) -> Result<()> {
    if value.scope != "global" && value.scope != "project" {
        return validation("scope", "Memory quota scope is invalid");
    }
    if value.scope == "global" && value.workspace_path.is_some() {
        return validation("scope", "Global Memory quota cannot have a workspace");
    }
    if value.scope == "project" {
        match &value.workspace_path {
            Some(workspace_path) if is_canonical_text(workspace_path) => {}
            _ => return validation("workspacePath", "Project Memory quota requires a workspace"),
        }
    }
    Ok(())
}

pub(crate) fn validate_quota_row(value: &MemoryQuotaRowDto) -> Result<()> {
    validate_quota_scope_key(&value.key)?;
    for field in [
        value.used,
        value.limit,
        value.headroom,
        value.unreviewed_count,
        value.archived_count,
    ] {
        if field < 0 {
            return validation("row", "Memory quota row counts are invalid");
        }
    }
    if let Some(age) = value.oldest_unreviewed_age_days {
        if age < 0 {
            return validation(
                "oldestUnreviewedAgeDays",
                "Memory quota oldest unreviewed age is invalid",
            );
        }
    }
    if !includes(&QUOTA_LEVELS, &value.level) {
        return validation("level", "Memory quota row level is invalid");
    }
    if value.limit != SCOPE_LIMIT || value.headroom != value.limit - value.used {
        return validation(
            "headroom",
            "Memory quota row limit or headroom is inconsistent",
        );
    }
    if value.level != quota_level(value.headroom) {
        return validation("level", "Memory quota row level is inconsistent");
    }
    Ok(())
}

pub(crate) fn validate_quota_rows(rows: &[MemoryQuotaRowDto]) -> Result<()> {
    if rows.len() > (SCOPE_LIMIT as usize) + 1 {
        return validation("rows", "Memory quota rows must be a bounded array");
    }
    let mut keys = HashSet::new();
    for row in rows {
        validate_quota_row(row)?;
        if !keys.insert(quota_key(&row.key)) {
            return validation("rows", "Memory quota scopes must be unique");
        }
    }
    Ok(())
}

pub(crate) fn validate_quota_summary(value: &MemoryQuotaSummaryDto) -> Result<()> {
    if value.catalog_revision < 1 {
        return validation(
            "catalogRevision",
            "Memory quota catalog revision must be positive",
        );
    }
    if !is_valid_timestamp(&value.generated_at) {
        return validation("generatedAt", "Memory quota timestamp is invalid");
    }
    validate_quota_rows(&value.rows)?;
    if !includes(&QUOTA_LEVELS, &value.level) {
        return validation("level", "Memory quota level is invalid");
    }
    match &value.tightest_scope {
        None => {
            if !value.rows.is_empty() {
                return validation("tightestScope", "Memory quota tightest scope is required");
            }
        }
        Some(tightest) => {
            validate_quota_scope_key(tightest)?;
            if !value.rows.iter().any(|row| {
                row.key.scope == tightest.scope && row.key.workspace_path == tightest.workspace_path
            }) {
                return validation(
                    "tightestScope",
                    "Memory quota tightest scope must identify a row",
                );
            }
        }
    }
    let expected = aggregate_level(&value.rows);
    if value.level != expected {
        return validation("level", "Memory quota aggregate level is inconsistent");
    }
    Ok(())
}

pub(crate) fn validate_history_input(value: &MemoryOrganizerHistoryInputDto) -> Result<()> {
    if !includes(&HISTORY_FILTERS, &value.status_filter) {
        return validation("statusFilter", "Memory Organizer history filter is invalid");
    }
    Ok(())
}

pub(crate) fn validate_run_read_input(value: &MemoryOrganizerRunReadInputDto) -> Result<()> {
    if !is_canonical_id(&value.run_id) {
        return validation("runId", "Memory Organizer run read input is invalid");
    }
    Ok(())
}

pub(crate) fn is_valid_local_time(value: &str) -> bool {
    let Some((hour, minute)) = value.split_once(':') else {
        return false;
    };
    hour.len() == 2
        && minute.len() == 2
        && hour.chars().all(|c| c.is_ascii_digit())
        && minute.chars().all(|c| c.is_ascii_digit())
        && hour.parse::<u32>().is_ok_and(|h| h <= 23)
        && minute.parse::<u32>().is_ok_and(|m| m <= 59)
}

// ===========================================================================
// Task 3.2.2: execution helpers (runNow / apply / clear)
// ===========================================================================

pub(crate) fn canonical_workspace(path: &str) -> String {
    path.trim().replace('\\', "/")
}

pub(crate) fn bump_history_revision(conn: &rusqlite::Connection) -> Result<()> {
    conn.execute(
        "UPDATE memory_organizer_history_state
         SET history_revision = history_revision + 1 WHERE key = 'singleton'",
        [],
    )
    .context("bump organizer history revision")?;
    Ok(())
}

pub(crate) fn validate_run_input(value: &MemoryOrganizerRunInputDto) -> Result<()> {
    if value.expected_settings_revision < 1 {
        return validation(
            "expectedSettingsRevision",
            "Memory Organizer run expected settings revision is invalid",
        );
    }
    match &value.workspace_path {
        None => Ok(()),
        Some(workspace_path) if is_canonical_text(workspace_path) => Ok(()),
        _ => validation("workspacePath", "Memory Organizer run workspace is invalid"),
    }
}

pub(crate) fn validate_apply_input(value: &MemoryOrganizerApplyInputDto) -> Result<()> {
    if !is_canonical_id(&value.run_id)
        || value.expected_run_revision < 1
        || value.expected_catalog_revision < 1
    {
        return validation(
            "applyInput",
            "Memory Organizer apply revision metadata is invalid",
        );
    }
    if value.decision_ids.len() > MAX_HISTORY
        || value.acknowledged_decision_ids.len() > MAX_HISTORY
        || value.decision_ids.is_empty()
    {
        return validation(
            "decisionIds",
            "Memory Organizer selected decisions are invalid",
        );
    }
    let mut seen = HashSet::new();
    for id in &value.decision_ids {
        if !is_canonical_id(id) || !seen.insert(id.as_str()) {
            return validation(
                "decisionIds",
                "Memory Organizer selected decisions are invalid",
            );
        }
    }
    let selected: HashSet<&str> = value.decision_ids.iter().map(|s| s.as_str()).collect();
    for id in &value.acknowledged_decision_ids {
        if !selected.contains(id.as_str()) {
            return validation(
                "acknowledgedDecisionIds",
                "Memory Organizer acknowledgement must identify a selected decision",
            );
        }
    }
    Ok(())
}

pub(crate) fn validate_history_clear_input(value: &MemoryOrganizerHistoryClearInputDto) -> Result<()> {
    if value.expected_history_revision < 1 {
        return validation(
            "expectedHistoryRevision",
            "Memory Organizer history expected revision is invalid",
        );
    }
    Ok(())
}

pub(crate) fn validate_clear_memory_input(value: &MemoryOrganizerClearMemoryInputDto) -> Result<()> {
    if value.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Memory clear expected catalog revision is invalid",
        );
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub(crate) struct ScopeMemory {
    pub(crate) id: String,
    pub(crate) slug: String,
    pub(crate) revision: i64,
}

pub(crate) fn read_scope_memories(db: &AppDatabase, workspace: &str) -> Result<Vec<ScopeMemory>> {
    db.with_memory_index_read(|conn| {
        let mut stmt = conn
            .prepare(
                "SELECT id, slug, revision
                 FROM memory_meta
                 WHERE type <> 'daily'
                   AND (scope = 'global' OR (scope = 'project' AND workspace_path = ?1))
                 ORDER BY updated_at ASC",
            )
            .context("prepare scope memory query")?;
        let memories = stmt
            .query_map(params![workspace], |row| {
                Ok(ScopeMemory {
                    id: row.get(0)?,
                    slug: row.get(1)?,
                    revision: row.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
            .context("query scope memories")?;
        Ok(memories)
    })
}

pub(crate) fn empty_action_counts() -> std::collections::HashMap<String, i64> {
    let mut counts = std::collections::HashMap::new();
    for action in MEMORY_ORGANIZER_ACTIONS {
        counts.insert(action.to_owned(), 0);
    }
    counts
}

pub(crate) const MEMORY_ORGANIZER_ACTIONS: [&str; 5] = [
    "keep",
    "merge-into",
    "delete",
    "mark-review",
    "rewrite-hint",
];

pub(crate) fn counts_to_dto(
    counts: &std::collections::HashMap<String, i64>,
) -> MemoryOrganizerActionCountsDto {
    MemoryOrganizerActionCountsDto {
        keep: counts.get("keep").copied().unwrap_or(0),
        merge_into: counts.get("merge-into").copied().unwrap_or(0),
        delete: counts.get("delete").copied().unwrap_or(0),
        mark_review: counts.get("mark-review").copied().unwrap_or(0),
        rewrite_hint: counts.get("rewrite-hint").copied().unwrap_or(0),
    }
}

pub(crate) fn generate_run_id() -> String {
    let now = Utc::now();
    let stamp = now.format("%y%m%d%H%M%S%3f").to_string();
    let discriminant: u64 = (now.timestamp_nanos_opt().unwrap_or(0) as u64) % 0xFFFFFF;
    format!("organizer-run-{stamp}-{discriminant:03x}")
}

pub(crate) fn generate_fixture_decisions(memories: &[ScopeMemory]) -> Vec<MemoryOrganizerDecisionDto> {
    let mut decisions = Vec::new();
    let mut index = 0usize;
    let total = memories.len();
    for memory in memories {
        let sources = vec![MemoryOrganizerEntryRefDto {
            id: memory.id.clone(),
            slug: memory.slug.clone(),
            expected_revision: memory.revision,
        }];
        decisions.push(MemoryOrganizerDecisionDto {
            id: format!("decision-{index}"),
            action: "keep".to_owned(),
            risk: "low".to_owned(),
            reason: format!("Keep memory '{}' (fixture decision).", memory.slug),
            affected_slugs: vec![memory.slug.clone()],
            sources,
            target: None,
            target_draft: None,
            eligible: true,
            default_selected: true,
            requires_acknowledgement: false,
            acknowledgement_text: None,
            apply_state: "pending".to_owned(),
        });
        index += 1;
    }
    // If >5 memories, add a delete decision for the oldest.
    if total > 5 {
        let oldest = &memories[0];
        let sources = vec![MemoryOrganizerEntryRefDto {
            id: oldest.id.clone(),
            slug: oldest.slug.clone(),
            expected_revision: oldest.revision,
        }];
        decisions.push(MemoryOrganizerDecisionDto {
            id: format!("decision-{index}"),
            action: "delete".to_owned(),
            risk: "medium".to_owned(),
            reason: format!("Delete oldest memory '{}' (fixture decision).", oldest.slug),
            affected_slugs: vec![oldest.slug.clone()],
            sources,
            target: None,
            target_draft: None,
            eligible: true,
            default_selected: false,
            requires_acknowledgement: true,
            acknowledgement_text: Some(
                "Deleting this memory is irreversible; confirm to apply.".to_owned(),
            ),
            apply_state: "pending".to_owned(),
        });
    }
    decisions
}

pub(crate) fn apply_mark_review(
    db: &AppDatabase,
    sources: &[MemoryOrganizerEntryRefDto],
    updated: &mut Vec<String>,
) -> bool {
    let result = db.with_memory_index_mut(|conn| {
        for source in sources {
            conn.execute(
                "UPDATE memory_meta SET review_status = 'unreviewed' WHERE id = ?1",
                params![&source.id],
            )
            .context("mark memory unreviewed")?;
            updated.push(source.id.clone());
        }
        Ok::<_, anyhow::Error>(())
    });
    result.is_ok()
}

pub(crate) fn apply_delete(
    memory_store: &MemoryStore,
    db: &AppDatabase,
    sources: &[MemoryOrganizerEntryRefDto],
    workspace: &str,
    current_catalog: &mut i64,
    deleted: &mut Vec<String>,
) -> bool {
    let mut all_ok = true;
    for source in sources {
        let input = MemoryDeleteInputDto {
            action: "delete".to_owned(),
            workspace_path: workspace.to_owned(),
            memory_id: source.id.clone(),
            expected_catalog_revision: *current_catalog,
            expected_memory_revision: source.expected_revision,
        };
        match memory_store.delete(db, &input) {
            Ok(result) => {
                *current_catalog = result.catalog_revision;
                deleted.push(source.id.clone());
            }
            Err(_) => {
                all_ok = false;
            }
        }
    }
    all_ok
}

pub(crate) fn apply_merge_into(
    memory_store: &MemoryStore,
    db: &AppDatabase,
    decision: &MemoryOrganizerDecisionDto,
    workspace: &str,
    current_catalog: &mut i64,
    updated: &mut Vec<String>,
    deleted: &mut Vec<String>,
) -> bool {
    let Some(target) = &decision.target else {
        return false;
    };
    let Some(target_draft) = &decision.target_draft else {
        return false;
    };
    let update_input = MemoryUpdateInputDto {
        action: "update".to_owned(),
        workspace_path: workspace.to_owned(),
        memory_id: target.id.clone(),
        expected_memory_revision: target.expected_revision,
        draft: target_draft.clone(),
    };
    if memory_store.update(db, &update_input).is_err() {
        return false;
    }
    updated.push(target.id.clone());
    // Delete source memories except the target.
    let sources: Vec<MemoryOrganizerEntryRefDto> = decision
        .sources
        .iter()
        .filter(|s| s.id != target.id)
        .cloned()
        .collect();
    apply_delete(
        memory_store,
        db,
        &sources,
        workspace,
        current_catalog,
        deleted,
    )
}

