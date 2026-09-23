//! Helpers for `store.rs`, split out of that file (#11).
//!
//! Declared from the production file as a private child module: a child module can reach the
//! parent's private types and fields, and `pub(crate)` here exposes these items to the parent
//! (and its test child, which imports some of them by name) without widening the public API.

use super::*;


#[path = "store_tail_ops.rs"]
mod ops;
pub(crate) use self::ops::*;

impl Default for ClawHubStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Capabilities
// ===========================================================================

pub(crate) fn capabilities() -> ClawHubCapabilitiesDto {
    ClawHubCapabilitiesDto {
        adapter: "tauri",
        catalog: "config",
        detail: "fixture",
        installation: "simulated",
        update: "simulated",
        conflict_resolution: "simulated",
        library_sync: "canonical-skill-library",
        persistence: "config",
        network_access: "disabled",
        filesystem_access: "disabled",
        package_execution: "disabled",
        pagination: "bounded-truncated",
        scope: "application",
    }
}

// ===========================================================================
// Catalog seeding (lazy, mirrors src/mocks/fixtures/clawHubFixtures.ts)
// ===========================================================================

pub(crate) struct CatalogState {
    pub(crate) revision: i64,
    pub(crate) entries: Vec<ClawHubCatalogEntryDto>,
    pub(crate) details: std::collections::HashMap<String, ClawHubDetailContent>,
}

pub(crate) struct ClawHubDetailContent {
    pub(crate) description: String,
    pub(crate) markdown: String,
}

pub(crate) fn ensure_seeded(connection: &mut Connection) -> Result<()> {
    let transaction = connection
        .transaction()
        .context("start ClawHub catalog seed")?;
    let seeded: bool = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM clawhub_catalog_state WHERE singleton_id = 1)",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map(|value| value != 0)
        .context("query ClawHub catalog seed state")?;
    if !seeded {
        seed_catalog(&transaction)?;
    }
    transaction
        .commit()
        .context("commit ClawHub catalog seed")?;
    Ok(())
}

pub(crate) fn seed_catalog(transaction: &Transaction<'_>) -> Result<()> {
    transaction
        .execute(
            "INSERT OR IGNORE INTO clawhub_catalog_state (singleton_id, catalog_revision)
             VALUES (1, 1)",
            [],
        )
        .context("seed ClawHub catalog state")?;
    for entry in fixture_entries() {
        transaction
            .execute(
                "INSERT OR IGNORE INTO clawhub_catalog_entry (
                    id, sort_order, slug, name, publisher, summary, tags_json,
                    versions_json, latest_version, updated_at, downloads
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    entry.id,
                    entry.sort_order,
                    entry.slug,
                    entry.name,
                    entry.publisher,
                    entry.summary,
                    serde_json::to_string(&entry.tags).context("serialize ClawHub tags")?,
                    serde_json::to_string(&entry.versions).context("serialize ClawHub versions")?,
                    entry.latest_version,
                    entry.updated_at,
                    entry.downloads,
                ],
            )
            .context("seed ClawHub catalog entry")?;
        transaction
            .execute(
                "INSERT OR IGNORE INTO clawhub_detail_content (entry_id, description, markdown)
                 VALUES (?1, ?2, ?3)",
                params![entry.id, entry.description, entry.markdown],
            )
            .context("seed ClawHub detail content")?;
    }
    Ok(())
}

pub(crate) fn read_catalog(connection: &Connection) -> Result<CatalogState> {
    let revision: i64 = connection
        .query_row(
            "SELECT catalog_revision FROM clawhub_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .context("read ClawHub catalog revision")?;
    let mut statement = connection
        .prepare(
            "SELECT id, sort_order, slug, name, publisher, summary, tags_json,
                    versions_json, latest_version, updated_at, downloads
             FROM clawhub_catalog_entry ORDER BY sort_order ASC",
        )
        .context("prepare ClawHub entry query")?;
    let entries = statement
        .query_map([], map_catalog_entry)
        .context("query ClawHub entries")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("map ClawHub entries")?;
    for entry in &entries {
        validate_catalog_entry(entry)?;
    }
    if entries.len() > MAX_ENTRIES {
        return validation("catalog", "ClawHub catalog exceeds the entry bound");
    }
    let mut statement = connection
        .prepare(
            "SELECT entry_id, description, markdown
             FROM clawhub_detail_content ORDER BY entry_id ASC",
        )
        .context("prepare ClawHub detail query")?;
    let details = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                ClawHubDetailContent {
                    description: row.get(1)?,
                    markdown: row.get(2)?,
                },
            ))
        })
        .context("query ClawHub details")?
        .collect::<rusqlite::Result<std::collections::HashMap<_, _>>>()
        .context("map ClawHub details")?;
    if details.len() != entries.len()
        || entries.iter().any(|entry| !details.contains_key(&entry.id))
    {
        return validation("catalog", "Every ClawHub entry requires detail content");
    }
    Ok(CatalogState {
        revision,
        entries,
        details,
    })
}

/// One bounded browse page: the catalog revision, at most `MAX_BROWSE_ENTRIES`
/// entries, and whether the catalog holds further rows.
pub(crate) struct CatalogPage {
    pub(crate) revision: i64,
    pub(crate) entries: Vec<ClawHubCatalogEntryDto>,
    pub(crate) has_more: bool,
}

/// Reads the bounded browse page. It fetches `MAX_BROWSE_ENTRIES + 1` rows so the
/// truncation flag is known without a second read of the entry table, and it never
/// materializes the whole catalog. `load_detail`/`mutate` keep using the unbounded
/// `read_catalog`, because they resolve one entry by ID (including entries that
/// fall outside the browse page) and own the detail-content integrity check.
pub(crate) fn read_catalog_page(connection: &Connection) -> Result<CatalogPage> {
    let revision: i64 = connection
        .query_row(
            "SELECT catalog_revision FROM clawhub_catalog_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .context("read ClawHub catalog revision")?;
    let mut statement = connection
        .prepare(
            "SELECT id, sort_order, slug, name, publisher, summary, tags_json,
                    versions_json, latest_version, updated_at, downloads
             FROM clawhub_catalog_entry ORDER BY sort_order ASC LIMIT ?1",
        )
        .context("prepare ClawHub entry page query")?;
    let mut entries = statement
        .query_map([MAX_BROWSE_ENTRIES as i64 + 1], map_catalog_entry)
        .context("query ClawHub entry page")?
        .collect::<rusqlite::Result<Vec<_>>>()
        .context("map ClawHub entry page")?;
    let has_more = entries.len() > MAX_BROWSE_ENTRIES;
    if has_more {
        entries.truncate(MAX_BROWSE_ENTRIES);
    }
    for entry in &entries {
        validate_catalog_entry(entry)?;
    }
    Ok(CatalogPage {
        revision,
        entries,
        has_more,
    })
}

/// Maps one `clawhub_catalog_entry` row. Shared by the full read and the bounded
/// browse page so both project exactly the same DTO.
fn map_catalog_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<ClawHubCatalogEntryDto> {
    let tags_json: String = row.get(6)?;
    let versions_json: String = row.get(7)?;
    Ok(ClawHubCatalogEntryDto {
        id: row.get(0)?,
        sort_order: row.get(1)?,
        slug: row.get(2)?,
        name: row.get(3)?,
        publisher: row.get(4)?,
        summary: row.get(5)?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        versions: serde_json::from_str(&versions_json).unwrap_or_default(),
        latest_version: row.get(8)?,
        updated_at: row.get(9)?,
        downloads: row.get(10)?,
    })
}

// ===========================================================================
// Fixture data (mirrors src/mocks/fixtures/clawHubFixtures.ts exactly)
// ===========================================================================

pub(crate) struct FixtureEntry {
    pub(crate) id: &'static str,
    pub(crate) sort_order: i64,
    pub(crate) slug: &'static str,
    pub(crate) name: &'static str,
    pub(crate) publisher: &'static str,
    pub(crate) summary: &'static str,
    pub(crate) tags: &'static [&'static str],
    pub(crate) versions: &'static [&'static str],
    pub(crate) latest_version: &'static str,
    pub(crate) updated_at: &'static str,
    pub(crate) downloads: i64,
    pub(crate) description: &'static str,
    pub(crate) markdown: &'static str,
}

pub(crate) fn fixture_entries() -> Vec<FixtureEntry> {
    vec![
        FixtureEntry {
            id: "clawhub.change-review",
            sort_order: 10,
            slug: "change-review",
            name: "Change Review",
            publisher: "Northstar Labs",
            summary: "Reviews bounded changes against local contracts and records evidence for actionable findings.",
            tags: &["review", "contracts", "evidence"],
            versions: &["2.3.0", "2.1.0", "1.9.0"],
            latest_version: "2.3.0",
            updated_at: "2026-07-20T09:30:00.000Z",
            downloads: 18_420,
            description: "Change Review walks a bounded change set through contracts, race handling, accessibility, and verification evidence. This Mock listing provides metadata and source preview only; it does not execute a review or access repository files.",
            markdown: "# Change Review\n\nInspect behavior, type safety, deterministic state, accessibility, and task-specific gates.\n\n## Boundaries\n\n- No repository read or write is performed by this Mock installation.\n- No package is downloaded or executed.\n- Installed metadata remains in the session-only Skill library.",
        },
        FixtureEntry {
            id: "clawhub.dependency-ledger",
            sort_order: 20,
            slug: "dependency-ledger",
            name: "Dependency Ledger",
            publisher: "Frame Works",
            summary: "Tracks dependency choices, compatibility notes, and verification evidence without package execution.",
            tags: &["dependencies", "compatibility", "evidence"],
            versions: &["1.3.0", "1.2.0", "1.0.0"],
            latest_version: "1.3.0",
            updated_at: "2026-07-19T14:10:00.000Z",
            downloads: 9_860,
            description: "Dependency Ledger keeps a concise record of dependency ownership, supported versions, compatibility decisions, and verification evidence without invoking a package manager.",
            markdown: "# Dependency Ledger\n\nFor each dependency, record the owner, supported range, replacement boundary, and current evidence.\n\nThis fixture never contacts a registry and never modifies a lockfile.",
        },
        FixtureEntry {
            id: "clawhub.planning-compass",
            sort_order: 30,
            slug: "planning-compass",
            name: "Planning Compass",
            publisher: "Northstar Labs",
            summary: "Aligns requirement evidence, constraints, and acceptance checks before implementation begins.",
            tags: &["planning", "requirements", "acceptance"],
            versions: &["1.6.0", "1.4.0"],
            latest_version: "1.6.0",
            updated_at: "2026-07-18T16:00:00.000Z",
            downloads: 25_100,
            description: "Planning Compass demonstrates an update to an installed ClawHub Skill. The canonical Skill remains always-on while its version and read-only preview advance in place.",
            markdown: "# Planning Compass\n\nCollect evidence, constraints, and acceptance criteria before editing product code.\n\nThe installed Skill keeps its stable identity and always-on policy during this simulated update.",
        },
        FixtureEntry {
            id: "clawhub.release-notes",
            sort_order: 40,
            slug: "release-notes",
            name: "Release Notes",
            publisher: "Signal Craft",
            summary: "Produces compact release summaries while keeping incomplete validation visible for reviewers.",
            tags: &["release", "summary", "checks"],
            versions: &["1.2.0", "1.0.0", "0.9.2"],
            latest_version: "1.2.0",
            updated_at: "2026-07-17T11:45:00.000Z",
            downloads: 12_640,
            description: "Release Notes demonstrates explicit conflict handling against an existing non-ClawHub Skill. Backup is a simulated path-free outcome, and overwrite requires confirmation before mutation.",
            markdown: "# Release Notes\n\nSummarize user-visible changes, verification evidence, compatibility notes, and unresolved checks.\n\nNo release artifact or backup archive is created.",
        },
        FixtureEntry {
            id: "clawhub.context-lens",
            sort_order: 50,
            slug: "context-lens",
            name: "Context Lens",
            publisher: "Frame Works",
            summary: "Summarizes bounded repository context and highlights ownership boundaries for implementation work.",
            tags: &["context", "architecture", "ownership"],
            versions: &["1.4.0", "1.2.0", "1.0.0"],
            latest_version: "1.4.0",
            updated_at: "2026-07-16T08:15:00.000Z",
            downloads: 7_210,
            description: "Context Lens demonstrates a clean first install. Users may choose any published version, after which the canonical Skill library owns the disabled ready Skill and its read-only preview.",
            markdown: "# Context Lens\n\nBuild a bounded context map from explicit inputs.\n\n## Output\n\n- Domain owners\n- Replaceable service boundaries\n- Validation gates\n\nInstallation is simulated and session-only.",
        },
        FixtureEntry {
            id: "clawhub.long-context-atlas",
            sort_order: 60,
            slug: "long-context-atlas",
            name: "Long Context Atlas",
            publisher: "Boundary Studio",
            summary: "Exercises locally contained catalog and detail rendering with deliberately long but bounded operational content.",
            tags: &["long-content", "boundaries", "verification"],
            versions: &["3.0.0", "2.5.0", "2.0.0"],
            latest_version: "3.0.0",
            updated_at: "2026-07-15T06:20:00.000Z",
            downloads: 4_320,
            description: "Long Context Atlas contains intentionally extended operational prose so narrow desktop layouts can prove that names, identifiers, descriptions, tags, version controls, timestamps, outcomes, errors, and Markdown remain wrapped or locally scrollable without increasing the application root width.",
            markdown: "# Long Context Atlas\n\nThis source preview is intentionally long but bounded.\n\n## Ownership map\n\n1. Catalog fixtures own discoverable metadata and published versions.\n2. The ClawHub store owns detached browse and detail projections.\n3. The canonical Skill library owns installed membership, revisions, enablement, health, and previews.\n4. Controllers reject obsolete or non-corresponding results.\n5. Hooks retain only safe stable retry intent.\n6. Views wrap or scroll dynamic values inside bounded panes.\n\n## Verification\n\nCheck search, sorting, detail replacement, version selection, conflict policies, confirmation cancellation, injected failure, retry, navigation completion, service replacement, and root overflow at both supported desktop viewports.\n\nNo network request, filesystem backup, package download, package execution, subprocess, IPC command, Rust handler, database write, or durable persistence occurs.",
        },
    ]
}

// ===========================================================================
// Projection (mirrors projectClawHubEntry in src/domain/clawHub.ts)
// ===========================================================================

pub(crate) fn project_entry(
    entry: &ClawHubCatalogEntryDto,
    library: &SkillLibrarySnapshot,
) -> ClawHubEntryProjectionDto {
    let installed = library
        .skills
        .iter()
        .find(|skill| normalize_query(&skill.name) == normalize_query(&entry.name));
    let Some(installed) = installed else {
        return projection(entry, "not-installed", None, None, None, None);
    };
    if installed.source != "clawhub" {
        if installed.enablement_policy == "always-on" {
            return projection(
                entry,
                "protected-conflict",
                Some(installed.id.clone()),
                Some(installed.revision),
                Some(installed.version.clone()),
                Some(PROTECTED_CONFLICT_REASON.to_owned()),
            );
        }
        return projection(
            entry,
            "conflict",
            Some(installed.id.clone()),
            Some(installed.revision),
            Some(installed.version.clone()),
            Some(CONFLICT_REASON.to_owned()),
        );
    }
    let status = if compare_versions(&entry.latest_version, &installed.version).is_gt() {
        "update-available"
    } else {
        "installed"
    };
    projection(
        entry,
        status,
        Some(installed.id.clone()),
        Some(installed.revision),
        Some(installed.version.clone()),
        None,
    )
}

pub(crate) fn project_entry_from_skill(
    entry: &ClawHubCatalogEntryDto,
    skill: &SkillLibraryItem,
) -> ClawHubEntryProjectionDto {
    let status = if compare_versions(&entry.latest_version, &skill.version).is_gt() {
        "update-available"
    } else {
        "installed"
    };
    projection(
        entry,
        status,
        Some(skill.id.clone()),
        Some(skill.revision),
        Some(skill.version.clone()),
        None,
    )
}

pub(crate) fn projection(
    entry: &ClawHubCatalogEntryDto,
    install_status: &str,
    installed_skill_id: Option<String>,
    installed_skill_revision: Option<i64>,
    installed_version: Option<String>,
    conflict_reason: Option<String>,
) -> ClawHubEntryProjectionDto {
    ClawHubEntryProjectionDto {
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
        install_status: install_status.to_owned(),
        installed_skill_id,
        installed_skill_revision,
        installed_version,
        conflict_reason,
    }
}

// ===========================================================================
// Mutation plan (mirrors resolveMutationPlan in src/mocks/MockClawHubStore.ts)
// ===========================================================================

pub(crate) struct MutationPlan {
    pub(crate) registry_action: Option<String>,
    pub(crate) blocked_resolution: Option<String>,
}

pub(crate) fn resolve_mutation_plan(
    projection: &ClawHubEntryProjectionDto,
    input: &ClawHubMutationInputDto,
) -> Result<MutationPlan> {
    match projection.install_status.as_str() {
        "protected-conflict" => {
            if input.action != "install" {
                return validation(
                    "action",
                    "Protected conflict must use the install conflict flow",
                );
            }
            Ok(MutationPlan {
                registry_action: None,
                blocked_resolution: Some("protected-blocked".to_owned()),
            })
        }
        "conflict" => {
            if input.action != "install" {
                return validation(
                    "action",
                    "ClawHub conflict must use the install conflict flow",
                );
            }
            match input.conflict_policy.as_str() {
                "fail" => Ok(MutationPlan {
                    registry_action: None,
                    blocked_resolution: Some("conflict-blocked".to_owned()),
                }),
                _ => Ok(MutationPlan {
                    registry_action: Some("replace".to_owned()),
                    blocked_resolution: None,
                }),
            }
        }
        "not-installed" => {
            if input.action != "install" {
                return validation("action", "Uninstalled ClawHub entry requires install");
            }
            Ok(MutationPlan {
                registry_action: Some("install".to_owned()),
                blocked_resolution: None,
            })
        }
        _ => {
            if input.action != "update" {
                return validation("action", "Installed ClawHub entry requires update");
            }
            let installed_version = projection.installed_version.as_ref().ok_or_else(|| {
                ServiceError::validation("action", "Installed ClawHub entry requires update")
            })?;
            if compare_versions(&input.target_version, installed_version).is_le() {
                return validation(
                    "targetVersion",
                    "ClawHub update target must be newer than the installed version",
                );
            }
            Ok(MutationPlan {
                registry_action: Some("update".to_owned()),
                blocked_resolution: None,
            })
        }
    }
}

pub(crate) fn assert_expected_installed_target(
    projection: &ClawHubEntryProjectionDto,
    input: &ClawHubMutationInputDto,
) -> Result<()> {
    if projection.installed_skill_id != input.expected_installed_skill_id
        || projection.installed_skill_revision != input.expected_installed_skill_revision
    {
        return validation(
            "expectedInstalledSkillId",
            "Installed Skill target changed before the ClawHub operation",
        );
    }
    Ok(())
}

// ===========================================================================
// Input validation (mirrors src/domain/clawHub.ts validators)
// ===========================================================================

pub(crate) fn validate_browse_input(input: &ClawHubBrowseInputDto) -> Result<()> {
    if utf16_len(&input.query) > MAX_QUERY_LENGTH || input.query != input.query.trim() {
        return validation("query", "ClawHub query must be trimmed and bounded");
    }
    if !SORTS.contains(&input.sort.as_str()) {
        return validation("sort", "ClawHub sort is invalid");
    }
    Ok(())
}

pub(crate) fn validate_detail_input(input: &ClawHubDetailInputDto) -> Result<()> {
    if valid_id(&input.entry_id).is_err() {
        return validation("entryId", "ClawHub entry ID is invalid");
    }
    if input.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Expected ClawHub catalog revision must be positive",
        );
    }
    Ok(())
}

pub(crate) fn validate_mutation_input(input: &ClawHubMutationInputDto) -> Result<()> {
    if !MUTATION_ACTIONS.contains(&input.action.as_str()) {
        return validation("action", "ClawHub mutation action is invalid");
    }
    if valid_id(&input.entry_id).is_err() {
        return validation("entryId", "ClawHub entry ID is invalid");
    }
    if !is_semantic_version(&input.target_version) {
        return validation("targetVersion", "ClawHub target version is invalid");
    }
    if !CONFLICT_POLICIES.contains(&input.conflict_policy.as_str()) {
        return validation("conflictPolicy", "ClawHub conflict policy is invalid");
    }
    if input.expected_catalog_revision < 1 {
        return validation(
            "expectedCatalogRevision",
            "Expected ClawHub catalog revision must be positive",
        );
    }
    if input.expected_library_catalog_revision < 1 {
        return validation(
            "expectedLibraryCatalogRevision",
            "Expected Skill catalog revision must be positive",
        );
    }
    if let Some(id) = &input.expected_installed_skill_id {
        if valid_id(id).is_err() {
            return validation(
                "expectedInstalledSkillId",
                "Expected installed Skill ID is invalid",
            );
        }
    }
    if let Some(revision) = input.expected_installed_skill_revision {
        if revision < 1 {
            return validation(
                "expectedInstalledSkillRevision",
                "Expected installed Skill revision must be positive",
            );
        }
    }
    if (input.expected_installed_skill_id.is_none())
        != (input.expected_installed_skill_revision.is_none())
    {
        return validation(
            "expectedInstalledSkillId",
            "Expected installed Skill identity and revision must be supplied together",
        );
    }
    if input.action == "update" && input.expected_installed_skill_id.is_none() {
        return validation(
            "expectedInstalledSkillId",
            "ClawHub update requires an installed Skill target",
        );
    }
    Ok(())
}




