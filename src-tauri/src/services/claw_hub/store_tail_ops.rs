//! Helpers split out of `store_tail.rs` (#11).
//!
//! Child of `store_tail`; pub(crate) keeps the parent glob re-export legal.

use super::*;

pub(crate) fn validate_catalog_entry(entry: &ClawHubCatalogEntryDto) -> Result<()> {
    if valid_id(&entry.id).is_err() {
        return validation("id", "ClawHub entry ID is invalid");
    }
    if entry.sort_order < 1 {
        return validation("sortOrder", "ClawHub entry order must be positive");
    }
    if valid_slug(&entry.slug).is_err() {
        return validation("slug", "ClawHub slug is invalid");
    }
    if !canonical_text(&entry.name, MAX_NAME_LENGTH) {
        return validation("name", "ClawHub name is invalid");
    }
    if !canonical_text(&entry.publisher, MAX_PUBLISHER_LENGTH) {
        return validation("publisher", "ClawHub publisher is invalid");
    }
    if !canonical_text(&entry.summary, MAX_SUMMARY_LENGTH) {
        return validation("summary", "ClawHub summary is invalid");
    }
    if entry.tags.is_empty() || entry.tags.len() > MAX_TAGS {
        return validation("tags", "ClawHub tags must be a non-empty bounded array");
    }
    let mut normalized_tags = HashSet::new();
    for tag in &entry.tags {
        if !canonical_text(tag, MAX_TAG_LENGTH) || !normalized_tags.insert(normalize_query(tag)) {
            return validation("tags", "ClawHub tag is invalid");
        }
    }
    if entry.versions.is_empty() || entry.versions.len() > MAX_VERSIONS {
        return validation(
            "versions",
            "ClawHub versions must be a non-empty bounded array",
        );
    }
    let mut previous: Option<&str> = None;
    let mut seen = HashSet::new();
    for version in &entry.versions {
        if !is_semantic_version(version) || !seen.insert(version.clone()) {
            return validation("versions", "ClawHub version is invalid");
        }
        if let Some(prev) = previous {
            if compare_versions(prev, version).is_le() {
                return validation("versions", "ClawHub versions must be ordered newest first");
            }
        }
        previous = Some(version);
    }
    if !is_semantic_version(&entry.latest_version) {
        return validation("latestVersion", "ClawHub latest version is invalid");
    }
    if entry.versions.first() != Some(&entry.latest_version) {
        return validation(
            "latestVersion",
            "ClawHub latest version must be the first published version",
        );
    }
    if !is_valid_timestamp(&entry.updated_at) {
        return validation("updatedAt", "ClawHub updatedAt is invalid");
    }
    if entry.downloads < 0 {
        return validation("downloads", "ClawHub downloads must be non-negative");
    }
    Ok(())
}

// ===========================================================================
// Result validation (mirrors src/domain/clawHub.ts validators)
// ===========================================================================

pub(crate) fn validate_browse_result(result: &ClawHubBrowseResultDto) -> Result<()> {
    if result.catalog_revision < 1 {
        return validation(
            "catalogRevision",
            "ClawHub catalog revision must be positive",
        );
    }
    if result.library_catalog_revision < 1 {
        return validation(
            "libraryCatalogRevision",
            "Skill catalog revision must be positive",
        );
    }
    if !SORTS.contains(&result.sort.as_str()) {
        return validation("sort", "ClawHub sort is invalid");
    }
    if result.normalized_query != normalize_query(&result.normalized_query)
        || utf16_len(&result.normalized_query) > MAX_QUERY_LENGTH
    {
        return validation("normalizedQuery", "ClawHub normalized query is invalid");
    }
    if result.entries.len() > MAX_ENTRIES {
        return validation("entries", "ClawHub browse entries must be a bounded array");
    }
    let mut ids = HashSet::new();
    for entry in &result.entries {
        validate_projection(entry)?;
        if !ids.insert(entry.id.clone()) {
            return validation("entries", "Duplicate ClawHub browse entry");
        }
        if !entry_matches_query(entry, &result.normalized_query) {
            return validation("entries", "ClawHub browse entry does not match the query");
        }
    }
    if result.total != result.entries.len() as i64 {
        return validation("total", "ClawHub browse total is inconsistent");
    }
    // `has_more` may now be true (the browse page is bounded), but the contract
    // exposes no continuation cursor, so a non-null cursor stays invalid.
    if result.next_cursor.is_some() {
        return validation("pagination", "ClawHub bounded-result cursor must be absent");
    }
    Ok(())
}

pub(crate) fn validate_detail(detail: &ClawHubDetailDto) -> Result<()> {
    if detail.catalog_revision < 1 {
        return validation(
            "catalogRevision",
            "ClawHub catalog revision must be positive",
        );
    }
    if detail.library_catalog_revision < 1 {
        return validation(
            "libraryCatalogRevision",
            "Skill catalog revision must be positive",
        );
    }
    validate_projection(&detail.entry)?;
    if !canonical_text(&detail.description, MAX_DESCRIPTION_LENGTH) {
        return validation("description", "ClawHub detail description is invalid");
    }
    if !canonical_text(&detail.markdown, MAX_MARKDOWN_LENGTH) {
        return validation("markdown", "ClawHub detail Markdown is invalid");
    }
    Ok(())
}

pub(crate) fn validate_projection(entry: &ClawHubEntryProjectionDto) -> Result<()> {
    let entry_dto = ClawHubCatalogEntryDto {
        id: entry.id.clone(),
        sort_order: entry.sort_order,
        slug: entry.slug.clone(),
        name: entry.name.clone(),
        publisher: entry.publisher.clone(),
        summary: entry.summary.clone(),
        tags: entry.tags.clone(),
        versions: entry.versions.clone(),
        latest_version: entry.latest_version.clone(),
        updated_at: entry.updated_at.clone(),
        downloads: entry.downloads,
    };
    validate_catalog_entry(&entry_dto)?;
    if !INSTALL_STATUSES.contains(&entry.install_status.as_str()) {
        return validation("installStatus", "ClawHub install status is invalid");
    }
    if let Some(id) = &entry.installed_skill_id {
        if valid_id(id).is_err() {
            return validation("installedSkillId", "Installed Skill ID is invalid");
        }
    }
    if let Some(revision) = entry.installed_skill_revision {
        if revision < 1 {
            return validation(
                "installedSkillRevision",
                "Installed Skill revision must be positive",
            );
        }
    }
    if let Some(version) = &entry.installed_version {
        if !is_semantic_version(version) {
            return validation("installedVersion", "Installed Skill version is invalid");
        }
    }
    if let Some(reason) = &entry.conflict_reason {
        if !canonical_text(reason, MAX_CONFLICT_REASON_LENGTH) {
            return validation("conflictReason", "ClawHub conflict reason is invalid");
        }
    }
    let has_installed = entry.installed_skill_id.is_some()
        && entry.installed_skill_revision.is_some()
        && entry.installed_version.is_some();
    if entry.install_status == "not-installed" {
        if has_installed || entry.conflict_reason.is_some() {
            return validation(
                "installStatus",
                "Not-installed ClawHub entry cannot reference a Skill",
            );
        }
        return Ok(());
    }
    if !has_installed {
        return validation(
            "installStatus",
            "Installed or conflicting ClawHub entry requires a Skill reference",
        );
    }
    let conflict = matches!(
        entry.install_status.as_str(),
        "conflict" | "protected-conflict"
    );
    if conflict != entry.conflict_reason.is_some() {
        return validation(
            "conflictReason",
            "ClawHub conflict reason does not match install status",
        );
    }
    Ok(())
}

pub(crate) fn validate_mutation_result(result: &ClawHubMutationResultDto) -> Result<()> {
    if !MUTATION_ACTIONS.contains(&result.action.as_str()) {
        return validation("action", "ClawHub mutation action is invalid");
    }
    if !MUTATION_OUTCOMES.contains(&result.outcome.as_str()) {
        return validation("outcome", "ClawHub mutation outcome is invalid");
    }
    if !CONFLICT_POLICIES.contains(&result.conflict_policy.as_str()) {
        return validation("conflictPolicy", "ClawHub conflict policy is invalid");
    }
    if !CONFLICT_RESOLUTIONS.contains(&result.conflict_resolution.as_str()) {
        return validation(
            "conflictResolution",
            "ClawHub conflict resolution is invalid",
        );
    }
    if !is_semantic_version(&result.target_version) {
        return validation("targetVersion", "ClawHub target version is invalid");
    }
    if result.catalog_revision < 1 {
        return validation(
            "catalogRevision",
            "ClawHub catalog revision must be positive",
        );
    }
    if result.library_catalog_revision < 1 {
        return validation(
            "libraryCatalogRevision",
            "Skill catalog revision must be positive",
        );
    }
    validate_projection(&result.entry)?;
    let blocked = result.outcome == "blocked";
    if blocked != (result.skill.is_none() && result.preview.is_none()) {
        return validation(
            "skill",
            "Blocked ClawHub mutation cannot contain a canonical Skill result",
        );
    }
    if blocked {
        if !matches!(
            result.conflict_resolution.as_str(),
            "conflict-blocked" | "protected-blocked"
        ) {
            return validation(
                "conflictResolution",
                "Blocked ClawHub mutation requires a blocked resolution",
            );
        }
        return Ok(());
    }
    let skill = result.skill.as_ref().ok_or_else(|| {
        ServiceError::validation(
            "skill",
            "ClawHub mutation requires a canonical Skill result",
        )
    })?;
    let preview = result.preview.as_ref().ok_or_else(|| {
        ServiceError::validation("preview", "ClawHub mutation requires a Skill preview")
    })?;
    let entry = &result.entry;
    if skill.source != "clawhub"
        || skill.id != entry.installed_skill_id.clone().unwrap_or_default()
        || skill.revision != entry.installed_skill_revision.unwrap_or(0)
        || skill.version != result.target_version
        || skill.version != entry.installed_version.clone().unwrap_or_default()
        || preview.skill_id != skill.id
        || preview.skill_revision != skill.revision
        || preview.name != skill.name
        || preview.description != skill.description
        || preview.version != skill.version
    {
        return validation(
            "skill",
            "ClawHub mutation canonical Skill projection is inconsistent",
        );
    }
    let valid = match result.outcome.as_str() {
        "installed" => result.action == "install" && result.conflict_resolution == "none",
        "updated" => result.action == "update" && result.conflict_resolution == "none",
        "replaced" => {
            let expected = match result.conflict_policy.as_str() {
                "backup" => "backup-recorded",
                "overwrite" => "overwrite-confirmed",
                _ => "",
            };
            result.action == "install" && result.conflict_resolution == expected
        }
        _ => false,
    };
    if !valid {
        return validation("outcome", "ClawHub mutation outcome is inconsistent");
    }
    Ok(())
}

// ===========================================================================
// Sorting and matching (mirrors src/domain/clawHub.ts)
// ===========================================================================

pub(crate) trait EntryFields {
    fn entry_id(&self) -> &str;
    fn entry_name(&self) -> &str;
    fn entry_slug(&self) -> &str;
    fn entry_publisher(&self) -> &str;
    fn entry_summary(&self) -> &str;
    fn entry_tags(&self) -> &[String];
    fn entry_sort_order(&self) -> i64;
    fn entry_updated_at(&self) -> &str;
    fn entry_downloads(&self) -> i64;
}

impl EntryFields for ClawHubCatalogEntryDto {
    fn entry_id(&self) -> &str {
        &self.id
    }
    fn entry_name(&self) -> &str {
        &self.name
    }
    fn entry_slug(&self) -> &str {
        &self.slug
    }
    fn entry_publisher(&self) -> &str {
        &self.publisher
    }
    fn entry_summary(&self) -> &str {
        &self.summary
    }
    fn entry_tags(&self) -> &[String] {
        &self.tags
    }
    fn entry_sort_order(&self) -> i64 {
        self.sort_order
    }
    fn entry_updated_at(&self) -> &str {
        &self.updated_at
    }
    fn entry_downloads(&self) -> i64 {
        self.downloads
    }
}

impl EntryFields for ClawHubEntryProjectionDto {
    fn entry_id(&self) -> &str {
        &self.id
    }
    fn entry_name(&self) -> &str {
        &self.name
    }
    fn entry_slug(&self) -> &str {
        &self.slug
    }
    fn entry_publisher(&self) -> &str {
        &self.publisher
    }
    fn entry_summary(&self) -> &str {
        &self.summary
    }
    fn entry_tags(&self) -> &[String] {
        &self.tags
    }
    fn entry_sort_order(&self) -> i64 {
        self.sort_order
    }
    fn entry_updated_at(&self) -> &str {
        &self.updated_at
    }
    fn entry_downloads(&self) -> i64 {
        self.downloads
    }
}

pub(crate) fn entry_matches_query<T: EntryFields>(entry: &T, normalized_query: &str) -> bool {
    if normalized_query.is_empty() {
        return true;
    }
    [
        entry.entry_name(),
        entry.entry_slug(),
        entry.entry_publisher(),
        entry.entry_summary(),
    ]
    .into_iter()
    .chain(entry.entry_tags().iter().map(String::as_str))
    .any(|value| normalize_query(value).contains(normalized_query))
}

pub(crate) fn relevance_rank<T: EntryFields>(entry: &T, query: &str) -> i64 {
    if query.is_empty() {
        return entry.entry_sort_order();
    }
    let name = normalize_query(entry.entry_name());
    let slug = normalize_query(entry.entry_slug());
    if name == query || slug == query {
        return 0;
    }
    if name.starts_with(query) || slug.starts_with(query) {
        return 1;
    }
    if name.contains(query) || slug.contains(query) {
        return 2;
    }
    if normalize_query(entry.entry_publisher()).contains(query) {
        return 3;
    }
    if entry
        .entry_tags()
        .iter()
        .any(|tag| normalize_query(tag).contains(query))
    {
        return 4;
    }
    5
}

pub(crate) fn sort_entries<T: EntryFields>(entries: &mut [T], sort: &str, normalized_query: &str) {
    entries.sort_by(|left, right| {
        let primary = match sort {
            "recent" => parse_timestamp_ms(right.entry_updated_at())
                .cmp(&parse_timestamp_ms(left.entry_updated_at())),
            "downloads" => right.entry_downloads().cmp(&left.entry_downloads()),
            "name" => left
                .entry_name()
                .to_lowercase()
                .cmp(&right.entry_name().to_lowercase()),
            _ => {
                relevance_rank(left, normalized_query).cmp(&relevance_rank(right, normalized_query))
            }
        };
        primary
            .then(left.entry_sort_order().cmp(&right.entry_sort_order()))
            .then_with(|| left.entry_id().cmp(right.entry_id()))
    });
}

pub(crate) fn normalize_query(value: &str) -> String {
    value.trim().to_lowercase()
}

// ===========================================================================
// Semantic version comparison (mirrors compareClawHubVersions)
// ===========================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum VersionOrdering {
    Less,
    Equal,
    Greater,
}

impl VersionOrdering {
    pub(crate) fn is_gt(self) -> bool {
        matches!(self, VersionOrdering::Greater)
    }

    pub(crate) fn is_le(self) -> bool {
        !matches!(self, VersionOrdering::Greater)
    }
}

pub(crate) fn compare_versions(left: &str, right: &str) -> VersionOrdering {
    let left_parts = parse_semantic_version(left);
    let right_parts = parse_semantic_version(right);
    let (Some(left_parts), Some(right_parts)) = (left_parts, right_parts) else {
        return VersionOrdering::Equal;
    };
    for (index, left_part) in left_parts.iter().enumerate() {
        if *left_part != right_parts[index] {
            return if *left_part > right_parts[index] {
                VersionOrdering::Greater
            } else {
                VersionOrdering::Less
            };
        }
    }
    VersionOrdering::Equal
}

pub(crate) fn parse_semantic_version(value: &str) -> Option<[u64; 3]> {
    if !is_semantic_version(value) {
        return None;
    }
    let parts = value.split('.').collect::<Vec<_>>();
    Some([
        parts[0].parse().ok()?,
        parts[1].parse().ok()?,
        parts[2].parse().ok()?,
    ])
}

pub(crate) fn is_semantic_version(value: &str) -> bool {
    if value.is_empty() || utf16_len(value) > MAX_VERSION_LENGTH {
        return false;
    }
    let parts = value.split('.').collect::<Vec<_>>();
    parts.len() == 3
        && parts.iter().all(|part| {
            !part.is_empty()
                && part.chars().all(|character| character.is_ascii_digit())
                && !(part.len() > 1 && part.starts_with('0'))
        })
}

// ===========================================================================
// Shared validation helpers
// ===========================================================================

pub(crate) fn valid_id(value: &str) -> Result<()> {
    if value.is_empty() || utf16_len(value) > MAX_ID_LENGTH || value != value.trim() {
        return validation("id", "ClawHub ID is invalid");
    }
    let mut previous_separator = true;
    for character in value.chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() {
            previous_separator = false;
        } else if matches!(character, '.' | '_' | ':' | '-') && !previous_separator {
            previous_separator = true;
        } else {
            return validation("id", "ClawHub ID is invalid");
        }
    }
    if previous_separator {
        return validation("id", "ClawHub ID is invalid");
    }
    Ok(())
}

pub(crate) fn valid_slug(value: &str) -> Result<()> {
    if value.is_empty() || utf16_len(value) > MAX_SLUG_LENGTH || value != value.trim() {
        return validation("slug", "ClawHub slug is invalid");
    }
    let mut previous_separator = true;
    for character in value.chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() {
            previous_separator = false;
        } else if character == '-' && !previous_separator {
            previous_separator = true;
        } else {
            return validation("slug", "ClawHub slug is invalid");
        }
    }
    if previous_separator {
        return validation("slug", "ClawHub slug is invalid");
    }
    Ok(())
}

pub(crate) fn canonical_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && utf16_len(value) <= maximum_length && value == value.trim()
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn is_valid_timestamp(value: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(value).is_ok()
}

pub(crate) fn parse_timestamp_ms(value: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|date| date.timestamp_millis())
        .unwrap_or(0)
}

pub(crate) fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}
