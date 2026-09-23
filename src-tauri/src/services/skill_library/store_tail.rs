//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;

pub(crate) fn read_import_source(source_path: &str) -> Result<(String, Vec<u8>)> {
    let supplied = Path::new(source_path);
    let supplied_metadata = fs::symlink_metadata(supplied).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            validation::<()>("sourcePath").unwrap_err()
        } else {
            anyhow::Error::new(error).context("inspect Skill import source")
        }
    })?;
    if is_link_like(&supplied_metadata) {
        return validation("sourcePath");
    }
    let source = fs::canonicalize(supplied).context("resolve Skill import source")?;
    let source_metadata =
        fs::symlink_metadata(&source).context("inspect resolved Skill import source")?;
    if is_link_like(&source_metadata) {
        return validation("sourcePath");
    }
    if source_metadata.is_file() {
        let file_name = source
            .file_stem()
            .and_then(|name| name.to_str())
            .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
        if validate_skill_id(file_name).is_err() {
            return validation("sourcePath");
        }
        if source_metadata.len() > MAX_MANIFEST_BYTES {
            return validation("manifest");
        }
        let bytes = read_bounded_manifest(&source, &source_metadata)
            .ok_or_else(|| validation::<Vec<u8>>("manifest").unwrap_err())?;
        return Ok((file_name.to_owned(), bytes));
    }
    if !source_metadata.is_dir() {
        return validation("sourcePath");
    }
    let skill_id = source
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| validation::<()>("sourcePath").unwrap_err())?;
    if validate_skill_id(skill_id).is_err() {
        return validation("sourcePath");
    }
    let manifest_path = source.join(SKILL_MANIFEST_FILE);
    let manifest_metadata = fs::symlink_metadata(&manifest_path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            validation::<()>("manifest").unwrap_err()
        } else {
            anyhow::Error::new(error).context("inspect Skill import manifest")
        }
    })?;
    if !manifest_metadata.is_file()
        || is_link_like(&manifest_metadata)
        || manifest_metadata.len() > MAX_MANIFEST_BYTES
    {
        return validation("manifest");
    }
    let canonical_manifest =
        fs::canonicalize(&manifest_path).context("canonicalize Skill import manifest")?;
    if canonical_manifest.strip_prefix(&source).is_err() {
        return validation("sourcePath");
    }
    let bytes = read_bounded_manifest(&canonical_manifest, &manifest_metadata)
        .ok_or_else(|| validation::<Vec<u8>>("manifest").unwrap_err())?;
    Ok((skill_id.to_owned(), bytes))
}

pub(crate) fn render_canonical_manifest(input: &SkillLibraryCreateInput) -> Result<Vec<u8>> {
    let mut manifest = String::with_capacity(input.markdown.len() + 256);
    manifest.push_str("---\nname: \"");
    manifest.push_str(&input.name);
    manifest.push_str("\"\ndescription: \"");
    manifest.push_str(&input.description);
    manifest.push_str("\"\nversion: \"");
    manifest.push_str(&input.version);
    manifest.push_str("\"\ntags: [");
    for (index, tag) in input.tags.iter().enumerate() {
        if index > 0 {
            manifest.push_str(", ");
        }
        manifest.push('"');
        manifest.push_str(tag);
        manifest.push('"');
    }
    manifest.push_str("]\nenabled-by-default: false\n---\n");
    manifest.push_str(&input.markdown);
    if manifest.len() as u64 > MAX_MANIFEST_BYTES || parse_manifest(&manifest).is_none() {
        return validation("manifest");
    }
    Ok(manifest.into_bytes())
}

pub(crate) fn derive_validation_diagnostics(markdown: &str) -> Vec<SkillValidationDiagnostic> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines = normalized.lines().map(str::trim).collect::<Vec<_>>();
    let heading_index = lines.iter().position(is_top_level_heading);
    let mut diagnostics = Vec::new();
    if heading_index.is_none() {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "missing-heading".to_owned(),
            message: VALIDATION_MISSING_HEADING_MESSAGE.to_owned(),
        });
    }
    let has_instructions = heading_index.is_some_and(|index| {
        lines[index + 1..]
            .iter()
            .any(|line| !line.is_empty() && !line.starts_with("<!--") && !line.starts_with('#'))
    });
    if !has_instructions {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "missing-instructions".to_owned(),
            message: VALIDATION_MISSING_INSTRUCTIONS_MESSAGE.to_owned(),
        });
    }
    if markdown.contains(VALIDATION_FIXTURE_INVALID_MARKER) {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "error".to_owned(),
            code: "fixture-invalid".to_owned(),
            message: VALIDATION_FIXTURE_INVALID_MESSAGE.to_owned(),
        });
    } else if markdown.contains(VALIDATION_FIXTURE_WARNING_MARKER) {
        diagnostics.push(SkillValidationDiagnostic {
            severity: "warning".to_owned(),
            code: "fixture-warning".to_owned(),
            message: VALIDATION_FIXTURE_WARNING_MESSAGE.to_owned(),
        });
    }
    diagnostics
}

pub(crate) fn is_top_level_heading(line: &&str) -> bool {
    let Some(rest) = line.strip_prefix('#') else {
        return false;
    };
    let mut characters = rest.chars();
    matches!(characters.next(), Some(character) if character.is_whitespace())
        && characters.any(|character| !character.is_whitespace())
}

pub(crate) fn validation_status(diagnostics: &[SkillValidationDiagnostic]) -> &'static str {
    if diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == "error")
    {
        "invalid"
    } else if diagnostics.is_empty() {
        "valid"
    } else {
        "warning"
    }
}

pub(crate) fn check_create_preconditions(
    catalog: &ReconciledCatalog,
    input: &SkillLibraryCreateInput,
) -> Result<()> {
    if catalog.catalog_revision != input.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&input.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == input.id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("id");
    }
    Ok(())
}

pub(crate) fn check_import_preconditions(
    catalog: &ReconciledCatalog,
    input: &SkillLibraryImportInput,
    skill_id: &str,
    manifest: &SkillManifest,
) -> Result<()> {
    if catalog.catalog_revision != input.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&manifest.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == skill_id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("sourcePath");
    }
    Ok(())
}

/// Validates the closed registry-mutation shape (Task 8.3.1), mirroring
/// `MockSkillLibraryStore.assertRegistryRequest`.
pub(crate) fn validate_registry_request(request: &SkillLibraryRegistryMutationRequest) -> Result<()> {
    if !matches!(request.action.as_str(), "install" | "update" | "replace") {
        return validation("action");
    }
    if request.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    let target_shape_valid = if request.action == "install" {
        request.skill_id.is_none()
            && request.expected_skill_revision.is_none()
            && request
                .generated_skill_id
                .as_ref()
                .is_some_and(|id| validate_skill_id(id).is_ok())
    } else {
        request
            .skill_id
            .as_ref()
            .is_some_and(|id| validate_skill_id(id).is_ok())
            && request
                .expected_skill_revision
                .is_some_and(|revision| revision >= 1)
            && request.generated_skill_id.is_none()
    };
    if !target_shape_valid {
        return validation("skillId");
    }
    validate_registry_candidate(&request.candidate)
}

/// Validates the ClawHub-authored candidate bounds (Task 8.3.1), mirroring
/// `MockSkillLibraryStore.assertRegistryCandidate` plus the manifest bounds
/// used by `validate_create_input`.
pub(crate) fn validate_registry_candidate(candidate: &SkillLibraryRegistryCandidate) -> Result<()> {
    validate_frontmatter_scalar(&candidate.name, MAX_NAME_LENGTH, "name")?;
    validate_frontmatter_scalar(
        &candidate.description,
        MAX_DESCRIPTION_LENGTH,
        "description",
    )?;
    validate_frontmatter_scalar(&candidate.version, MAX_VERSION_LENGTH, "version")?;
    if !is_semantic_version(&candidate.version) {
        return validation("version");
    }
    if candidate.tags.is_empty() || candidate.tags.len() > MAX_TAGS {
        return validation("tags");
    }
    let mut normalized_tags = HashSet::new();
    for tag in &candidate.tags {
        validate_frontmatter_scalar(tag, MAX_TAG_LENGTH, "tags")?;
        if tag.contains(',') || !normalized_tags.insert(normalize_name(tag)) {
            return validation("tags");
        }
    }
    if utf16_len(&candidate.markdown) < 24
        || utf16_len(&candidate.markdown) > MAX_MANIFEST_BYTES as usize
        || candidate.markdown != candidate.markdown.trim()
        || candidate.markdown.contains('\0')
    {
        return validation("markdown");
    }
    Ok(())
}

pub(crate) fn check_registry_install_preconditions(
    catalog: &ReconciledCatalog,
    request: &SkillLibraryRegistryMutationRequest,
    generated_skill_id: &str,
) -> Result<()> {
    if catalog.catalog_revision != request.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    if catalog.projected.len() >= MAX_SKILLS {
        return validation("catalog");
    }
    let normalized_name = normalize_name(&request.candidate.name);
    if catalog.projected.iter().any(|entry| {
        entry.item.id == generated_skill_id || normalize_name(&entry.item.name) == normalized_name
    }) {
        return validation("skillId");
    }
    Ok(())
}

pub(crate) fn check_registry_update_preconditions(
    catalog: &ReconciledCatalog,
    request: &SkillLibraryRegistryMutationRequest,
    skill_id: &str,
    replacing: bool,
) -> Result<()> {
    if catalog.catalog_revision != request.expected_catalog_revision {
        return validation("expectedCatalogRevision");
    }
    let target = find_projected(&catalog.projected, skill_id)?.clone();
    if target.item.revision != request.expected_skill_revision.unwrap_or(0) {
        return validation("expectedSkillRevision");
    }
    if target.item.enablement_policy == "always-on" && replacing {
        return validation("skillId");
    }
    if normalize_name(&target.item.name) != normalize_name(&request.candidate.name) {
        return validation("candidate");
    }
    if !replacing && target.item.source != "clawhub" {
        return validation("skillId");
    }
    if replacing && target.item.source == "clawhub" {
        return validation("skillId");
    }
    Ok(())
}

/// Renders the canonical `SKILL.md` for a ClawHub registry candidate, mirroring
/// `render_canonical_manifest` for authored skills.
pub(crate) fn render_registry_manifest(request: &SkillLibraryRegistryMutationRequest) -> Result<Vec<u8>> {
    let mut manifest = String::with_capacity(request.candidate.markdown.len() + 256);
    manifest.push_str("---\nname: \"");
    manifest.push_str(&request.candidate.name);
    manifest.push_str("\"\ndescription: \"");
    manifest.push_str(&request.candidate.description);
    manifest.push_str("\"\nversion: \"");
    manifest.push_str(&request.candidate.version);
    manifest.push_str("\"\ntags: [");
    for (index, tag) in request.candidate.tags.iter().enumerate() {
        if index > 0 {
            manifest.push_str(", ");
        }
        manifest.push('"');
        manifest.push_str(tag);
        manifest.push('"');
    }
    manifest.push_str("]\nenabled-by-default: false\n---\n");
    manifest.push_str(&request.candidate.markdown);
    if manifest.len() as u64 > MAX_MANIFEST_BYTES || parse_manifest(&manifest).is_none() {
        return validation("manifest");
    }
    Ok(manifest.into_bytes())
}

pub(crate) fn tauri_capabilities() -> SkillLibraryCapabilities {
    SkillLibraryCapabilities {
        adapter: "tauri",
        persistence: "config",
        enablement: "persisted",
        preview: "filesystem",
        import: "filesystem",
        filesystem_access: "app-owned-read-write",
        package_execution: "disabled",
        network_access: "disabled",
        authoring: "filesystem",
        validation: "filesystem",
        packaging: "filesystem-artifact",
        stage_binding: "unavailable",
        scope: "application",
    }
}

/// Maps a stored source string to a static lifetime reference. Unknown values
/// fall back to "local" so a future source type never breaks the projection.
pub(crate) fn source_str(source: &str) -> &'static str {
    match source {
        "imported" => "imported",
        "clawhub" => "clawhub",
        _ => "local",
    }
}

pub(crate) fn validate_preview_input(input: &SkillLibraryPreviewInput) -> Result<()> {
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

pub(crate) fn validate_create_input(input: &SkillLibraryCreateInput) -> Result<()> {
    if input.action != "create" {
        return validation("action");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    if validate_skill_id(&input.id).is_err() {
        return validation("id");
    }
    validate_frontmatter_scalar(&input.name, MAX_NAME_LENGTH, "name")?;
    validate_frontmatter_scalar(&input.description, MAX_DESCRIPTION_LENGTH, "description")?;
    validate_frontmatter_scalar(&input.version, MAX_VERSION_LENGTH, "version")?;
    if !is_semantic_version(&input.version) {
        return validation("version");
    }
    if input.tags.is_empty() || input.tags.len() > MAX_TAGS {
        return validation("tags");
    }
    let mut normalized_tags = HashSet::new();
    for tag in &input.tags {
        validate_frontmatter_scalar(tag, MAX_TAG_LENGTH, "tags")?;
        if tag.contains(',') || !normalized_tags.insert(normalize_name(tag)) {
            return validation("tags");
        }
    }
    if utf16_len(&input.markdown) < 24
        || utf16_len(&input.markdown) > MAX_MANIFEST_BYTES as usize
        || input.markdown != input.markdown.trim()
        || input.markdown.contains('\0')
    {
        return validation("markdown");
    }
    Ok(())
}

pub(crate) fn validate_validation_input(input: &SkillLibraryValidationInput) -> Result<()> {
    if input.action != "validate" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

pub(crate) fn validate_package_input(input: &SkillLibraryPackageInput) -> Result<()> {
    if input.action != "package" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    if input.expected_preview_revision < 1 {
        return validation("expectedPreviewRevision");
    }
    Ok(())
}

pub(crate) fn validate_delete_input(input: &SkillLibraryDeleteInput) -> Result<()> {
    if input.action != "delete" {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

pub(crate) fn validate_import_input(input: &SkillLibraryImportInput) -> Result<()> {
    if input.action != "import" {
        return validation("action");
    }
    if input.expected_catalog_revision < 1 {
        return validation("expectedCatalogRevision");
    }
    let path = &input.source_path;
    if path.is_empty() || utf16_len(path) > 1024 || path != path.trim() || path.contains('\0') {
        return validation("sourcePath");
    }
    Ok(())
}

pub(crate) fn validate_frontmatter_scalar(value: &str, max_length: usize, field: &'static str) -> Result<()> {
    if value.is_empty()
        || value != value.trim()
        || utf16_len(value) > max_length
        || value.contains(['\0', '\n', '\r', '"', '\\'])
    {
        return validation(field);
    }
    Ok(())
}

pub(crate) fn is_semantic_version(value: &str) -> bool {
    let (numeric, prerelease) = match value.split_once('-') {
        Some((numeric, prerelease)) => (numeric, Some(prerelease)),
        None => (value, None),
    };
    let numeric_parts = numeric.split('.').collect::<Vec<_>>();
    if numeric_parts.len() != 3
        || numeric_parts.iter().any(|part| {
            part.is_empty() || !part.chars().all(|character| character.is_ascii_digit())
        })
    {
        return false;
    }
    match prerelease {
        None => true,
        Some(value) => {
            !value.is_empty()
                && value.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-')
                })
        }
    }
}

pub(crate) fn invalid_display_name(id: &str) -> String {
    format!("Invalid Skill ({id})")
}

/// Derives a bounded, snapshot-unique display name for a duplicate entry.
/// Skill IDs are unique, so the first candidate resolves every real duplicate;
/// the counter only guards an authored name that already equals that form.
pub(crate) fn unique_display_name(base: &str, id: &str, used: &HashSet<String>) -> String {
    for attempt in 1..=MAX_SKILLS + 1 {
        let suffix = if attempt == 1 {
            format!(" ({id})")
        } else {
            format!(" ({id}-{attempt})")
        };
        let head = truncate_utf16(base, MAX_NAME_LENGTH.saturating_sub(utf16_len(&suffix)));
        let candidate = if head.is_empty() {
            suffix.trim().to_owned()
        } else {
            format!("{head}{suffix}")
        };
        if !used.contains(&normalize_name(&candidate)) {
            return candidate;
        }
    }
    truncate_utf16(id, MAX_NAME_LENGTH)
}

pub(crate) fn truncate_utf16(value: &str, max_units: usize) -> String {
    let mut truncated = String::new();
    let mut units = 0;
    for character in value.chars() {
        let width = character.len_utf16();
        if units + width > max_units {
            break;
        }
        truncated.push(character);
        units += width;
    }
    truncated.trim().to_owned()
}

pub(crate) fn normalize_name(value: &str) -> String {
    value.trim().to_lowercase()
}

/// Accepts the documented frontmatter subset only: `---` delimiters, plain or
/// quoted scalars, inline or dash lists, and ignored unknown keys. Anything
/// outside that grammar classifies the entry invalid instead of reaching a
/// general-purpose deserializer.
pub(crate) fn parse_manifest(text: &str) -> Option<SkillManifest> {
    let normalized = text.replace("\r\n", "\n");
    let mut lines = normalized.lines();
    if lines.next()? != "---" {
        return None;
    }
    let mut frontmatter = Vec::new();
    let mut closed = false;
    for line in lines {
        if line == "---" {
            closed = true;
            break;
        }
        frontmatter.push(line);
    }
    if !closed || frontmatter.is_empty() {
        return None;
    }

    let mut scalars = HashMap::<String, String>::new();
    let mut lists = HashMap::<String, Vec<String>>::new();
    let mut seen = HashSet::<String>::new();
    let mut active_list: Option<String> = None;
    for raw_line in frontmatter {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(value) = line.strip_prefix("- ") {
            let key = active_list.as_ref()?;
            lists
                .entry(key.clone())
                .or_default()
                .push(parse_scalar(value)?);
            continue;
        }
        let (raw_key, raw_value) = line.split_once(':')?;
        let key = raw_key.trim().to_ascii_lowercase();
        if key.is_empty() || !seen.insert(key.clone()) {
            return None;
        }
        let value = raw_value.trim();
        active_list = None;
        if matches!(key.as_str(), "tags" | "dependencies") {
            if value.is_empty() {
                active_list = Some(key.clone());
                lists.entry(key).or_default();
            } else {
                lists.insert(key, parse_inline_list(value)?);
            }
        } else if matches!(
            key.as_str(),
            "name" | "description" | "version" | "enabled-by-default"
        ) {
            scalars.insert(key, parse_scalar(value)?);
        } else if value.is_empty() {
            active_list = Some(format!("ignored:{key}"));
        }
    }

    let name = scalars.remove("name")?;
    let description = scalars.remove("description")?;
    let version = scalars
        .remove("version")
        .unwrap_or_else(|| DEFAULT_VERSION.to_owned());
    validate_bounded_text(&name, MAX_NAME_LENGTH).ok()?;
    validate_bounded_text(&description, MAX_DESCRIPTION_LENGTH).ok()?;
    validate_bounded_text(&version, MAX_VERSION_LENGTH).ok()?;

    let tags = lists
        .remove("tags")
        .filter(|values| !values.is_empty())
        .unwrap_or_else(|| vec![DEFAULT_TAG.to_owned()]);
    if tags.len() > MAX_TAGS {
        return None;
    }
    let mut normalized_tags = HashSet::new();
    for tag in &tags {
        validate_bounded_text(tag, MAX_TAG_LENGTH).ok()?;
        if !normalized_tags.insert(normalize_name(tag)) {
            return None;
        }
    }
    let dependencies = lists.remove("dependencies").unwrap_or_default();
    if dependencies.len() > MAX_DEPENDENCIES {
        return None;
    }
    let mut dependency_ids = HashSet::new();
    for dependency in &dependencies {
        validate_skill_id(dependency).ok()?;
        if !dependency_ids.insert(dependency.clone()) {
            return None;
        }
    }
    let enabled_by_default = match scalars.get("enabled-by-default").map(String::as_str) {
        None | Some("false") => false,
        Some("true") => true,
        _ => return None,
    };
    Some(SkillManifest {
        name,
        description,
        version,
        tags,
        dependencies,
        enabled_by_default,
    })
}

pub(crate) fn parse_inline_list(value: &str) -> Option<Vec<String>> {
    let inner = value.strip_prefix('[')?.strip_suffix(']')?.trim();
    if inner.is_empty() {
        return Some(Vec::new());
    }
    inner.split(',').map(parse_scalar).collect()
}

pub(crate) fn parse_scalar(value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || matches!(value, "|" | ">") {
        return None;
    }
    let parsed = if let Some(inner) = value.strip_prefix('"').and_then(|v| v.strip_suffix('"')) {
        if inner.contains('"') || inner.contains('\\') {
            return None;
        }
        inner
    } else if let Some(inner) = value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
        if inner.contains('\'') {
            return None;
        }
        inner
    } else {
        if value.starts_with(['"', '\'']) || value.ends_with(['"', '\'']) {
            return None;
        }
        value
    };
    let parsed = parsed.trim();
    if parsed.is_empty() || parsed.contains(['\0', '\n', '\r']) {
        None
    } else {
        Some(parsed.to_owned())
    }
}

pub(crate) fn validate_enablement_input(input: &SkillLibraryEnablementInput) -> Result<()> {
    if !matches!(input.action.as_str(), "enable" | "disable") {
        return validation("action");
    }
    if validate_skill_id(&input.skill_id).is_err() {
        return validation("skillId");
    }
    if input.expected_skill_revision < 1 {
        return validation("expectedSkillRevision");
    }
    Ok(())
}

/// Mirrors the domain grammar `^[a-z0-9]+(?:[._:-][a-z0-9]+)*$` so a directory
/// name the TypeScript contract would reject never reaches the snapshot.
pub(crate) fn validate_skill_id(value: &str) -> Result<()> {
    if value.is_empty() || utf16_len(value) > MAX_ID_LENGTH {
        return validation("skillId");
    }
    let mut previous_separator = true;
    for character in value.chars() {
        if character.is_ascii_lowercase() || character.is_ascii_digit() {
            previous_separator = false;
        } else if matches!(character, '.' | '_' | ':' | '-') && !previous_separator {
            previous_separator = true;
        } else {
            return validation("skillId");
        }
    }
    if previous_separator {
        return validation("skillId");
    }
    Ok(())
}

pub(crate) fn validate_bounded_text(value: &str, max_length: usize) -> Result<()> {
    if value.is_empty() || value != value.trim() || utf16_len(value) > max_length {
        return validation("manifest");
    }
    Ok(())
}

pub(crate) fn validate_real_directory(metadata: &Metadata) -> Result<()> {
    if !metadata.is_dir() || is_link_like(metadata) {
        return validation("skillRoot");
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn is_link_like(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    metadata.file_type().is_symlink()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
pub(crate) fn is_link_like(metadata: &Metadata) -> bool {
    metadata.file_type().is_symlink()
}

/// FNV-1a over the manifest bytes plus their length. The fingerprint only has
/// to detect change for app-owned files; no content, path, or parser text is
/// derived from it or persisted alongside it.
pub(crate) fn fingerprint(bytes: &[u8]) -> String {
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in bytes.iter().chain(&bytes.len().to_le_bytes()) {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("{hash:016x}")
}

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

pub(crate) fn validation<T>(field: &'static str) -> Result<T> {
    Err(ServiceError::validation(field, "Skill library input or state is invalid").into())
}
