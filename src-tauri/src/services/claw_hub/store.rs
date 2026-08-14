//! Persisted ClawHub catalog cache (Task 8.3.1).
//!
//! Global singleton aggregate in the config database (migration 017): one
//! catalog state row (revision) plus one row per catalog entry and one
//! detail-content row per entry. The catalog is read-only after the store
//! lazily seeds the fixture (mirroring src/mocks/fixtures/clawHubFixtures.ts),
//! so the catalog revision stays stable and mutations only project through the
//! canonical Skill library aggregate (R4: `librarySync = canonical-skill-library`).
//!
//! Install status projections read the real Skill library snapshot
//! (`SkillLibraryStore::load`); successful mutations delegate the Skill write
//! to `SkillLibraryStore::registry_mutation`, so the same persisted catalog
//! that `skill_library_load` serves is updated (install/update/replace parity
//! with `MockClawHubService`). There is no network pull, package execution, or
//! filesystem access: `networkAccess` / `filesystemAccess` / `packageExecution`
//! stay disabled and the capabilities report the fixture/simulated domains
//! exactly like the Mock.

use std::collections::HashSet;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, Transaction};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    db::AppDatabase,
    services::{
        error::ServiceError,
        skill_library::store::{
            SkillLibraryItem, SkillLibraryPreview, SkillLibraryRegistryCandidate,
            SkillLibraryRegistryMutationRequest, SkillLibrarySnapshot, SkillLibraryStore,
        },
    },
};

// Bounds mirroring src/domain/clawHub.ts. JS string bounds are UTF-16
// code-unit counts, so Rust parity uses encode_utf16().count().
const MAX_ID_LENGTH: usize = 96;
const MAX_SLUG_LENGTH: usize = 96;
const MAX_QUERY_LENGTH: usize = 200;
const MAX_NAME_LENGTH: usize = 120;
const MAX_PUBLISHER_LENGTH: usize = 120;
const MAX_SUMMARY_LENGTH: usize = 500;
const MAX_DESCRIPTION_LENGTH: usize = 4_000;
const MAX_MARKDOWN_LENGTH: usize = 24_000;
const MAX_TAG_LENGTH: usize = 60;
const MAX_VERSION_LENGTH: usize = 48;
const MAX_CONFLICT_REASON_LENGTH: usize = 500;
const MAX_ENTRIES: usize = 100;
const MAX_TAGS: usize = 12;
const MAX_VERSIONS: usize = 20;

const SORTS: [&str; 4] = ["relevance", "recent", "downloads", "name"];
const INSTALL_STATUSES: [&str; 5] = [
    "not-installed",
    "installed",
    "update-available",
    "conflict",
    "protected-conflict",
];
const CONFLICT_POLICIES: [&str; 3] = ["fail", "backup", "overwrite"];
const MUTATION_ACTIONS: [&str; 2] = ["install", "update"];
const MUTATION_OUTCOMES: [&str; 4] = ["installed", "updated", "replaced", "blocked"];
const CONFLICT_RESOLUTIONS: [&str; 5] = [
    "none",
    "backup-recorded",
    "overwrite-confirmed",
    "conflict-blocked",
    "protected-blocked",
];

const PROTECTED_CONFLICT_REASON: &str = "同名 Skill 始终启用，不能由 ClawHub 替换。";
const CONFLICT_REASON: &str = "已存在同名的非 ClawHub Skill。";

// ===========================================================================
// Wire DTOs (camelCase). Output DTOs Serialize; input DTOs Deserialize.
// ===========================================================================

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubCapabilitiesDto {
    pub adapter: &'static str,
    pub catalog: &'static str,
    pub detail: &'static str,
    pub installation: &'static str,
    pub update: &'static str,
    pub conflict_resolution: &'static str,
    pub library_sync: &'static str,
    pub persistence: &'static str,
    pub network_access: &'static str,
    pub filesystem_access: &'static str,
    pub package_execution: &'static str,
    pub pagination: &'static str,
    pub scope: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubCatalogEntryDto {
    pub id: String,
    pub sort_order: i64,
    pub slug: String,
    pub name: String,
    pub publisher: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub versions: Vec<String>,
    pub latest_version: String,
    pub updated_at: String,
    pub downloads: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubEntryProjectionDto {
    pub id: String,
    pub sort_order: i64,
    pub slug: String,
    pub name: String,
    pub publisher: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub versions: Vec<String>,
    pub latest_version: String,
    pub updated_at: String,
    pub downloads: i64,
    pub install_status: String,
    pub installed_skill_id: Option<String>,
    pub installed_skill_revision: Option<i64>,
    pub installed_version: Option<String>,
    pub conflict_reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubBrowseInputDto {
    pub query: String,
    pub sort: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubBrowseResultDto {
    pub catalog_revision: i64,
    pub library_catalog_revision: i64,
    pub capabilities: ClawHubCapabilitiesDto,
    pub normalized_query: String,
    pub sort: String,
    pub entries: Vec<ClawHubEntryProjectionDto>,
    pub total: i64,
    pub has_more: bool,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubDetailInputDto {
    pub entry_id: String,
    pub expected_catalog_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubDetailDto {
    pub catalog_revision: i64,
    pub library_catalog_revision: i64,
    pub entry: ClawHubEntryProjectionDto,
    pub description: String,
    pub markdown: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubMutationInputDto {
    pub action: String,
    pub entry_id: String,
    pub target_version: String,
    pub conflict_policy: String,
    pub expected_catalog_revision: i64,
    pub expected_library_catalog_revision: i64,
    pub expected_installed_skill_id: Option<String>,
    pub expected_installed_skill_revision: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClawHubMutationResultDto {
    pub action: String,
    pub outcome: String,
    pub conflict_policy: String,
    pub conflict_resolution: String,
    pub target_version: String,
    pub catalog_revision: i64,
    pub library_catalog_revision: i64,
    pub entry: ClawHubEntryProjectionDto,
    pub skill: Option<SkillLibraryItem>,
    pub preview: Option<SkillLibraryPreview>,
}

// ===========================================================================
// Store
// ===========================================================================

#[derive(Debug)]
pub struct ClawHubStore;

impl ClawHubStore {
    pub fn new() -> Self {
        Self
    }

    pub fn get_capabilities(&self) -> ClawHubCapabilitiesDto {
        capabilities()
    }

    pub fn browse(
        &self,
        db: &AppDatabase,
        skill_library: &SkillLibraryStore,
        input: ClawHubBrowseInputDto,
    ) -> Result<ClawHubBrowseResultDto> {
        validate_browse_input(&input)?;
        let catalog = db.with_config_mut(|connection| {
            ensure_seeded(connection)?;
            read_catalog(connection)
        })?;
        let normalized_query = normalize_query(&input.query);
        let library = skill_library.load(db)?;
        let mut entries = catalog
            .entries
            .iter()
            .filter(|entry| entry_matches_query(*entry, &normalized_query))
            .map(|entry| project_entry(entry, &library))
            .collect::<Vec<_>>();
        sort_entries(&mut entries, &input.sort, &normalized_query);
        let total = entries.len() as i64;
        let result = ClawHubBrowseResultDto {
            catalog_revision: catalog.revision,
            library_catalog_revision: library.catalog_revision,
            capabilities: capabilities(),
            normalized_query: normalized_query.clone(),
            sort: input.sort.clone(),
            entries,
            total,
            has_more: false,
            next_cursor: None,
        };
        validate_browse_result(&result)?;
        Ok(result)
    }

    pub fn load_detail(
        &self,
        db: &AppDatabase,
        skill_library: &SkillLibraryStore,
        input: ClawHubDetailInputDto,
    ) -> Result<ClawHubDetailDto> {
        validate_detail_input(&input)?;
        let catalog = db.with_config_mut(|connection| {
            ensure_seeded(connection)?;
            read_catalog(connection)
        })?;
        if input.expected_catalog_revision != catalog.revision {
            return validation(
                "expectedCatalogRevision",
                "ClawHub catalog revision is stale",
            );
        }
        let entry = catalog
            .entries
            .iter()
            .find(|entry| entry.id == input.entry_id)
            .ok_or_else(|| ServiceError::not_found("entry", "ClawHub entry was not found"))?;
        let content = catalog
            .details
            .get(&input.entry_id)
            .ok_or_else(|| ServiceError::not_found("detail", "ClawHub detail is unavailable"))?;
        let library = skill_library.load(db)?;
        let detail = ClawHubDetailDto {
            catalog_revision: catalog.revision,
            library_catalog_revision: library.catalog_revision,
            entry: project_entry(entry, &library),
            description: content.description.clone(),
            markdown: content.markdown.clone(),
        };
        validate_detail(&detail)?;
        Ok(detail)
    }

    pub fn mutate(
        &self,
        db: &AppDatabase,
        skill_library: &SkillLibraryStore,
        input: ClawHubMutationInputDto,
    ) -> Result<ClawHubMutationResultDto> {
        validate_mutation_input(&input)?;
        let catalog = db.with_config_mut(|connection| {
            ensure_seeded(connection)?;
            read_catalog(connection)
        })?;
        if input.expected_catalog_revision != catalog.revision {
            return validation(
                "expectedCatalogRevision",
                "ClawHub catalog revision is stale",
            );
        }
        let entry = catalog
            .entries
            .iter()
            .find(|entry| entry.id == input.entry_id)
            .ok_or_else(|| ServiceError::not_found("entry", "ClawHub entry was not found"))?;
        if !entry
            .versions
            .iter()
            .any(|version| version == &input.target_version)
        {
            return validation("targetVersion", "ClawHub target version is unavailable");
        }
        let content = catalog
            .details
            .get(&input.entry_id)
            .ok_or_else(|| ServiceError::not_found("detail", "ClawHub detail is unavailable"))?;
        let library = skill_library.load(db)?;
        if library.catalog_revision != input.expected_library_catalog_revision {
            return validation(
                "expectedLibraryCatalogRevision",
                "Skill library catalog revision is stale",
            );
        }
        let projection = project_entry(entry, &library);
        assert_expected_installed_target(&projection, &input)?;
        let plan = resolve_mutation_plan(&projection, &input)?;
        if plan.registry_action.is_none() {
            let result = ClawHubMutationResultDto {
                action: input.action.clone(),
                outcome: "blocked".to_owned(),
                conflict_policy: input.conflict_policy.clone(),
                conflict_resolution: plan.blocked_resolution.clone().ok_or_else(|| {
                    ServiceError::validation("action", "ClawHub blocked mutation has no resolution")
                })?,
                target_version: input.target_version.clone(),
                catalog_revision: catalog.revision,
                library_catalog_revision: library.catalog_revision,
                entry: projection,
                skill: None,
                preview: None,
            };
            validate_mutation_result(&result)?;
            return Ok(result);
        }

        let request = SkillLibraryRegistryMutationRequest {
            action: plan
                .registry_action
                .clone()
                .ok_or_else(|| ServiceError::validation("action", "ClawHub plan is invalid"))?,
            expected_catalog_revision: input.expected_library_catalog_revision,
            skill_id: if plan.registry_action.as_deref() == Some("install") {
                None
            } else {
                projection.installed_skill_id.clone()
            },
            expected_skill_revision: if plan.registry_action.as_deref() == Some("install") {
                None
            } else {
                projection.installed_skill_revision
            },
            generated_skill_id: if plan.registry_action.as_deref() == Some("install") {
                Some(format!("clawhub-skill-{}", Uuid::new_v4().simple()))
            } else {
                None
            },
            candidate: SkillLibraryRegistryCandidate {
                name: entry.name.clone(),
                description: entry.summary.clone(),
                version: input.target_version.clone(),
                tags: entry.tags.clone(),
                markdown: content.markdown.clone(),
            },
        };
        let registry = skill_library.registry_mutation(db, request)?;
        let skill = registry.skill;
        let outcome = match plan.registry_action.as_deref() {
            Some("install") => "installed",
            Some("update") => "updated",
            _ => "replaced",
        };
        let conflict_resolution = if plan.registry_action.as_deref() == Some("replace") {
            match input.conflict_policy.as_str() {
                "backup" => "backup-recorded",
                _ => "overwrite-confirmed",
            }
        } else {
            "none"
        };
        let result = ClawHubMutationResultDto {
            action: input.action.clone(),
            outcome: outcome.to_owned(),
            conflict_policy: input.conflict_policy.clone(),
            conflict_resolution: conflict_resolution.to_owned(),
            target_version: input.target_version.clone(),
            catalog_revision: catalog.revision,
            library_catalog_revision: registry.catalog_revision,
            entry: project_entry_from_skill(entry, &skill),
            skill: Some(skill),
            preview: Some(registry.preview),
        };
        validate_mutation_result(&result)?;
        Ok(result)
    }

    /// Restores the seeded fixture catalog. Idempotent: clearing and re-seeding
    /// produces the same state on every call, mirroring the Mock store's
    /// `reset()`. Test/fixture boundary, not an IPC command.
    pub fn reset(&self, db: &AppDatabase) -> Result<()> {
        db.with_config_mut(|connection| {
            let transaction = connection
                .transaction()
                .context("start ClawHub reset transaction")?;
            transaction
                .execute("DELETE FROM clawhub_detail_content", [])
                .context("clear ClawHub details for reset")?;
            transaction
                .execute("DELETE FROM clawhub_catalog_entry", [])
                .context("clear ClawHub entries for reset")?;
            transaction
                .execute("DELETE FROM clawhub_catalog_state", [])
                .context("clear ClawHub catalog state for reset")?;
            seed_catalog(&transaction)?;
            transaction
                .commit()
                .context("commit ClawHub reset transaction")?;
            Ok(())
        })
    }
}

impl Default for ClawHubStore {
    fn default() -> Self {
        Self::new()
    }
}

// ===========================================================================
// Capabilities
// ===========================================================================

fn capabilities() -> ClawHubCapabilitiesDto {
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
        pagination: "bounded-complete",
        scope: "application",
    }
}

// ===========================================================================
// Catalog seeding (lazy, mirrors src/mocks/fixtures/clawHubFixtures.ts)
// ===========================================================================

struct CatalogState {
    revision: i64,
    entries: Vec<ClawHubCatalogEntryDto>,
    details: std::collections::HashMap<String, ClawHubDetailContent>,
}

struct ClawHubDetailContent {
    description: String,
    markdown: String,
}

fn ensure_seeded(connection: &mut Connection) -> Result<()> {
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

fn seed_catalog(transaction: &Transaction<'_>) -> Result<()> {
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

fn read_catalog(connection: &Connection) -> Result<CatalogState> {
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
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let tags_json: String = row.get(6)?;
            let versions_json: String = row.get(7)?;
            Ok(ClawHubCatalogEntryDto {
                id,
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
        })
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

// ===========================================================================
// Fixture data (mirrors src/mocks/fixtures/clawHubFixtures.ts exactly)
// ===========================================================================

struct FixtureEntry {
    id: &'static str,
    sort_order: i64,
    slug: &'static str,
    name: &'static str,
    publisher: &'static str,
    summary: &'static str,
    tags: &'static [&'static str],
    versions: &'static [&'static str],
    latest_version: &'static str,
    updated_at: &'static str,
    downloads: i64,
    description: &'static str,
    markdown: &'static str,
}

fn fixture_entries() -> Vec<FixtureEntry> {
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

fn project_entry(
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

fn project_entry_from_skill(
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

fn projection(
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

struct MutationPlan {
    registry_action: Option<String>,
    blocked_resolution: Option<String>,
}

fn resolve_mutation_plan(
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

fn assert_expected_installed_target(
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

fn validate_browse_input(input: &ClawHubBrowseInputDto) -> Result<()> {
    if utf16_len(&input.query) > MAX_QUERY_LENGTH || input.query != input.query.trim() {
        return validation("query", "ClawHub query must be trimmed and bounded");
    }
    if !SORTS.contains(&input.sort.as_str()) {
        return validation("sort", "ClawHub sort is invalid");
    }
    Ok(())
}

fn validate_detail_input(input: &ClawHubDetailInputDto) -> Result<()> {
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

fn validate_mutation_input(input: &ClawHubMutationInputDto) -> Result<()> {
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

fn validate_catalog_entry(entry: &ClawHubCatalogEntryDto) -> Result<()> {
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

fn validate_browse_result(result: &ClawHubBrowseResultDto) -> Result<()> {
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
    if result.has_more || result.next_cursor.is_some() {
        return validation("pagination", "ClawHub bounded-result metadata is invalid");
    }
    Ok(())
}

fn validate_detail(detail: &ClawHubDetailDto) -> Result<()> {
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

fn validate_projection(entry: &ClawHubEntryProjectionDto) -> Result<()> {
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

fn validate_mutation_result(result: &ClawHubMutationResultDto) -> Result<()> {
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

trait EntryFields {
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

fn entry_matches_query<T: EntryFields>(entry: &T, normalized_query: &str) -> bool {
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

fn relevance_rank<T: EntryFields>(entry: &T, query: &str) -> i64 {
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

fn sort_entries<T: EntryFields>(entries: &mut [T], sort: &str, normalized_query: &str) {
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

fn normalize_query(value: &str) -> String {
    value.trim().to_lowercase()
}

// ===========================================================================
// Semantic version comparison (mirrors compareClawHubVersions)
// ===========================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum VersionOrdering {
    Less,
    Equal,
    Greater,
}

impl VersionOrdering {
    fn is_gt(self) -> bool {
        matches!(self, VersionOrdering::Greater)
    }

    fn is_le(self) -> bool {
        !matches!(self, VersionOrdering::Greater)
    }
}

fn compare_versions(left: &str, right: &str) -> VersionOrdering {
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

fn parse_semantic_version(value: &str) -> Option<[u64; 3]> {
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

fn is_semantic_version(value: &str) -> bool {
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

fn valid_id(value: &str) -> Result<()> {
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

fn valid_slug(value: &str) -> Result<()> {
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

fn canonical_text(value: &str, maximum_length: usize) -> bool {
    !value.is_empty() && utf16_len(value) <= maximum_length && value == value.trim()
}

fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

fn is_valid_timestamp(value: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(value).is_ok()
}

fn parse_timestamp_ms(value: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|date| date.timestamp_millis())
        .unwrap_or(0)
}

fn validation<T>(field: &'static str, detail: impl Into<String>) -> Result<T> {
    Err(ServiceError::validation(field, detail).into())
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use tempfile::TempDir;

    use super::*;
    use crate::{
        db::AppDatabase,
        services::skill_library::store::{SkillLibraryCreateInput, SkillLibraryStore},
    };

    fn fixture() -> (TempDir, AppDatabase, ClawHubStore, SkillLibraryStore) {
        let temp_dir = TempDir::new().expect("create temp dir");
        let db = AppDatabase::open_at(temp_dir.path().to_path_buf()).expect("open app database");
        let skill_library = SkillLibraryStore::new(db.data_dir());
        skill_library
            .initialize()
            .expect("initialize Skill catalog");
        (temp_dir, db, ClawHubStore::new(), skill_library)
    }

    fn browse_input(query: &str, sort: &str) -> ClawHubBrowseInputDto {
        ClawHubBrowseInputDto {
            query: query.to_owned(),
            sort: sort.to_owned(),
        }
    }

    fn detail_input(entry_id: &str, revision: i64) -> ClawHubDetailInputDto {
        ClawHubDetailInputDto {
            entry_id: entry_id.to_owned(),
            expected_catalog_revision: revision,
        }
    }

    fn mutate_input(
        action: &str,
        entry_id: &str,
        target_version: &str,
        conflict_policy: &str,
        catalog_revision: i64,
        library_catalog_revision: i64,
        installed: Option<(&str, i64)>,
    ) -> ClawHubMutationInputDto {
        ClawHubMutationInputDto {
            action: action.to_owned(),
            entry_id: entry_id.to_owned(),
            target_version: target_version.to_owned(),
            conflict_policy: conflict_policy.to_owned(),
            expected_catalog_revision: catalog_revision,
            expected_library_catalog_revision: library_catalog_revision,
            expected_installed_skill_id: installed.map(|(id, _)| id.to_owned()),
            expected_installed_skill_revision: installed.map(|(_, revision)| revision),
        }
    }

    fn create_local_skill(
        skill_library: &SkillLibraryStore,
        db: &AppDatabase,
        catalog_revision: i64,
        id: &str,
        name: &str,
    ) -> Result<SkillLibraryItem> {
        let created = skill_library.create_skill(
            db,
            SkillLibraryCreateInput {
                action: "create".to_owned(),
                expected_catalog_revision: catalog_revision,
                id: id.to_owned(),
                name: name.to_owned(),
                description: "A local Skill that collides with a ClawHub entry name.".to_owned(),
                version: "0.9.2".to_owned(),
                tags: vec!["local".to_owned()],
                markdown: "# Local Collision\n\nDeterministic local instructions that stay local."
                    .to_owned(),
            },
        )?;
        Ok(created.skill)
    }

    #[test]
    fn browse_seeds_the_fixture_and_projects_not_installed() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let result = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(result.catalog_revision, 1);
        assert_eq!(result.library_catalog_revision, 1);
        assert_eq!(result.capabilities.adapter, "tauri");
        assert_eq!(result.capabilities.catalog, "config");
        assert_eq!(result.capabilities.persistence, "config");
        assert_eq!(result.capabilities.library_sync, "canonical-skill-library");
        assert_eq!(result.capabilities.network_access, "disabled");
        assert_eq!(result.capabilities.filesystem_access, "disabled");
        assert_eq!(result.capabilities.package_execution, "disabled");
        assert_eq!(result.total, 6);
        assert!(!result.has_more);
        assert!(result.next_cursor.is_none());
        let ids = result
            .entries
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            ids,
            [
                "clawhub.change-review",
                "clawhub.dependency-ledger",
                "clawhub.planning-compass",
                "clawhub.release-notes",
                "clawhub.context-lens",
                "clawhub.long-context-atlas",
            ]
        );
        for entry in &result.entries {
            assert_eq!(entry.install_status, "not-installed");
            assert!(entry.installed_skill_id.is_none());
            assert!(entry.conflict_reason.is_none());
        }
        let change_review = &result.entries[0];
        assert_eq!(change_review.latest_version, "2.3.0");
        assert_eq!(change_review.versions, ["2.3.0", "2.1.0", "1.9.0"]);
        assert_eq!(change_review.tags, ["review", "contracts", "evidence"]);
        Ok(())
    }

    #[test]
    fn browse_filters_by_query_and_sorts_per_domain_semantics() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();

        let filtered = store.browse(&db, &skill_library, browse_input("review", "relevance"))?;
        let names = filtered
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect::<Vec<_>>();
        assert!(names.contains(&"Change Review"));
        assert!(!names.contains(&"Context Lens"));
        assert_eq!(filtered.normalized_query, "review");

        let downloads = store.browse(&db, &skill_library, browse_input("", "downloads"))?;
        assert_eq!(downloads.entries[0].name, "Planning Compass");
        assert_eq!(downloads.entries[0].downloads, 25_100);

        let recent = store.browse(&db, &skill_library, browse_input("", "recent"))?;
        assert_eq!(recent.entries[0].name, "Change Review");

        let name_sorted = store.browse(&db, &skill_library, browse_input("", "name"))?;
        assert_eq!(name_sorted.entries[0].name, "Change Review");
        assert_eq!(name_sorted.entries[1].name, "Context Lens");
        assert_eq!(name_sorted.entries[5].name, "Release Notes");
        Ok(())
    }

    #[test]
    fn browse_rejects_invalid_inputs() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        assert!(store
            .browse(
                &db,
                &skill_library,
                browse_input(&"q".repeat(201), "relevance")
            )
            .is_err());
        assert!(store
            .browse(&db, &skill_library, browse_input("  padded  ", "relevance"))
            .is_err());
        assert!(store
            .browse(&db, &skill_library, browse_input("review", "unknown-sort"))
            .is_err());
        Ok(())
    }

    #[test]
    fn load_detail_returns_fixture_content_and_rejects_stale_or_unknown_targets() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let detail =
            store.load_detail(&db, &skill_library, detail_input("clawhub.context-lens", 1))?;
        assert_eq!(detail.catalog_revision, 1);
        assert_eq!(detail.entry.name, "Context Lens");
        assert!(detail.description.starts_with("Context Lens demonstrates"));
        assert!(detail.markdown.starts_with("# Context Lens"));
        assert_eq!(detail.entry.install_status, "not-installed");

        assert!(store
            .load_detail(&db, &skill_library, detail_input("clawhub.context-lens", 2))
            .is_err());
        assert!(store
            .load_detail(&db, &skill_library, detail_input("clawhub.unknown", 1))
            .is_err());
        assert!(store
            .load_detail(&db, &skill_library, detail_input("Broken ID", 1))
            .is_err());
        Ok(())
    }

    #[test]
    fn mutate_installs_a_skill_into_the_canonical_library() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let result = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        assert_eq!(result.action, "install");
        assert_eq!(result.outcome, "installed");
        assert_eq!(result.conflict_resolution, "none");
        assert_eq!(result.catalog_revision, 1);
        assert_eq!(result.library_catalog_revision, 2);
        assert_eq!(result.entry.install_status, "installed");
        let skill = result.skill.expect("installed mutation carries a Skill");
        assert_eq!(skill.source, "clawhub");
        assert_eq!(skill.enablement_policy, "user-controlled");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.4.0");
        assert_eq!(skill.name, "Context Lens");
        let preview = result
            .preview
            .expect("installed mutation carries a preview");
        assert_eq!(preview.skill_id, skill.id);
        assert!(preview.markdown.is_some());

        let snapshot = skill_library.load(&db)?;
        assert_eq!(snapshot.catalog_revision, 2);
        assert!(snapshot
            .skills
            .iter()
            .any(|item| item.name == "Context Lens"));

        let browse = store.browse(
            &db,
            &skill_library,
            browse_input("context lens", "relevance"),
        )?;
        assert_eq!(browse.library_catalog_revision, 2);
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens remains in the catalog");
        assert_eq!(entry.install_status, "installed");
        assert_eq!(entry.installed_skill_id.as_deref(), Some(skill.id.as_str()));
        assert_eq!(entry.installed_version.as_deref(), Some("1.4.0"));
        Ok(())
    }

    #[test]
    fn mutate_updates_an_installed_clawhub_skill_and_projects_update_available() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        let installed = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.2.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        let skill_id = installed
            .skill
            .as_ref()
            .expect("installed Skill")
            .id
            .clone();

        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens entry");
        assert_eq!(entry.install_status, "update-available");

        let updated = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "update",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                browse.library_catalog_revision,
                Some((&skill_id, 1)),
            ),
        )?;
        assert_eq!(updated.outcome, "updated");
        assert_eq!(
            updated.library_catalog_revision, 2,
            "update must not bump the Skill catalog revision"
        );
        let skill = updated.skill.as_ref().expect("updated Skill");
        assert_eq!(skill.version, "1.4.0");
        assert_eq!(skill.revision, 2);
        assert_eq!(updated.entry.install_status, "installed");
        assert_eq!(updated.entry.installed_version.as_deref(), Some("1.4.0"));
        Ok(())
    }

    #[test]
    fn mutate_blocks_or_replaces_a_same_named_conflict_per_policy() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        create_local_skill(
            &skill_library,
            &db,
            1,
            "release-notes-local",
            "Release Notes",
        )?;

        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.release-notes")
            .expect("release notes entry");
        assert_eq!(entry.install_status, "conflict");
        assert_eq!(
            entry.conflict_reason.as_deref(),
            Some("已存在同名的非 ClawHub Skill。")
        );
        let conflict_skill_id = entry.installed_skill_id.clone().expect("conflict Skill id");

        // fail policy blocks without touching the library.
        let blocked = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.release-notes",
                "1.2.0",
                "fail",
                1,
                browse.library_catalog_revision,
                Some((&conflict_skill_id, 1)),
            ),
        )?;
        assert_eq!(blocked.outcome, "blocked");
        assert_eq!(blocked.conflict_resolution, "conflict-blocked");
        assert!(blocked.skill.is_none());
        assert!(blocked.preview.is_none());
        let snapshot = skill_library.load(&db)?;
        assert_eq!(
            snapshot
                .skills
                .iter()
                .find(|item| item.id == "release-notes-local")
                .map(|item| item.source),
            Some("local"),
            "blocked mutation must not change the library"
        );

        // backup policy replaces the local Skill with the ClawHub copy.
        let replaced = store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.release-notes",
                "1.2.0",
                "backup",
                1,
                snapshot.catalog_revision,
                Some((&conflict_skill_id, 1)),
            ),
        )?;
        assert_eq!(replaced.outcome, "replaced");
        assert_eq!(replaced.conflict_resolution, "backup-recorded");
        let skill = replaced.skill.as_ref().expect("replaced Skill");
        assert_eq!(skill.source, "clawhub");
        assert!(!skill.enabled);
        assert_eq!(skill.version, "1.2.0");
        assert_eq!(replaced.entry.install_status, "installed");
        Ok(())
    }

    #[test]
    fn mutate_rejects_stale_revisions_invalid_targets_and_unknown_entries() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();

        // Stale ClawHub catalog revision.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    2,
                    1,
                    None
                ),
            )
            .is_err());

        // Stale Skill library catalog revision.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    2,
                    None
                ),
            )
            .is_err());

        // Unknown entry.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input("install", "clawhub.unknown", "1.0.0", "backup", 1, 1, None),
            )
            .is_err());

        // Unavailable version.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "9.9.9",
                    "backup",
                    1,
                    1,
                    None
                ),
            )
            .is_err());

        // Update without an installed target.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    1,
                    None
                ),
            )
            .is_err());

        // Installed identity mismatch.
        let installed = store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "install",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    1,
                    None,
                ),
            )
            .expect("install succeeds");
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    installed.library_catalog_revision,
                    Some(("wrong-skill-id", 1)),
                ),
            )
            .is_err());

        // Update target not newer than installed.
        assert!(store
            .mutate(
                &db,
                &skill_library,
                mutate_input(
                    "update",
                    "clawhub.context-lens",
                    "1.4.0",
                    "backup",
                    1,
                    installed.library_catalog_revision,
                    installed.skill.as_ref().map(|skill| (skill.id.as_str(), 1)),
                ),
            )
            .is_err());
        Ok(())
    }

    #[test]
    fn reset_restores_the_fixture_idempotently() -> Result<()> {
        let (_root, db, store, skill_library) = fixture();
        store.mutate(
            &db,
            &skill_library,
            mutate_input(
                "install",
                "clawhub.context-lens",
                "1.4.0",
                "backup",
                1,
                1,
                None,
            ),
        )?;
        assert_eq!(skill_library.load(&db)?.catalog_revision, 2);

        store.reset(&db)?;
        let browse = store.browse(&db, &skill_library, browse_input("", "relevance"))?;
        assert_eq!(browse.catalog_revision, 1);
        assert_eq!(browse.total, 6);
        // Reset only restores the ClawHub catalog; the canonical Skill library
        // still owns the installed Skill, so projections keep reflecting it
        // (matching the Mock store's reset() boundary).
        let entry = browse
            .entries
            .iter()
            .find(|entry| entry.id == "clawhub.context-lens")
            .expect("context lens entry");
        assert_eq!(entry.install_status, "installed");
        store.reset(&db)?;
        assert_eq!(
            store
                .browse(&db, &skill_library, browse_input("", "relevance"))?
                .total,
            6
        );
        Ok(())
    }

    #[test]
    fn fixture_catalog_is_deterministic_and_unique() -> Result<()> {
        let entries = fixture_entries();
        assert_eq!(entries.len(), 6);
        let mut ids = HashSet::new();
        let mut orders = HashSet::new();
        let mut names = HashSet::new();
        for entry in &entries {
            validate_catalog_entry(&to_entry_dto(entry))?;
            assert!(ids.insert(entry.id), "duplicate fixture id {}", entry.id);
            assert!(orders.insert(entry.sort_order), "duplicate fixture order");
            assert!(
                names.insert(normalize_query(entry.name)),
                "duplicate fixture name {}",
                entry.name
            );
        }
        Ok(())
    }

    fn to_entry_dto(entry: &FixtureEntry) -> ClawHubCatalogEntryDto {
        ClawHubCatalogEntryDto {
            id: entry.id.to_owned(),
            sort_order: entry.sort_order,
            slug: entry.slug.to_owned(),
            name: entry.name.to_owned(),
            publisher: entry.publisher.to_owned(),
            summary: entry.summary.to_owned(),
            tags: entry.tags.iter().map(|tag| (*tag).to_owned()).collect(),
            versions: entry
                .versions
                .iter()
                .map(|version| (*version).to_owned())
                .collect(),
            latest_version: entry.latest_version.to_owned(),
            updated_at: entry.updated_at.to_owned(),
            downloads: entry.downloads,
        }
    }
}
