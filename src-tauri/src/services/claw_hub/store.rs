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
// Upper bound for one browse page.
//
// It deliberately equals `MAX_ENTRIES` rather than the 50 every other paged
// surface uses, because browse is not a plain page: the query filter and the
// relevance/downloads ordering are applied *after* the rows are read
// (`entry_matches_query`/`sort_entries` in `store_tail_ops.rs`), and the
// relevance rank is a 0-5 cascade that cannot be expressed as a SQL ORDER BY. So
// the bound necessarily precedes filtering and sorting, and any catalog that
// fits in a page is searched and sorted in full.
//
// Sizing it at `MAX_ENTRIES` keeps that property for every catalog that worked
// before this bound existed (`read_catalog` rejects a catalog larger than
// `MAX_ENTRIES` for detail/mutate): a catalog of up to 100 entries behaves
// exactly as it always did, and only a larger one is truncated - where it used to
// fail outright. A smaller bound would silently restrict search to a prefix of
// the catalog, which is a regression, not a bound.
const MAX_BROWSE_ENTRIES: usize = 100;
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
            read_catalog_page(connection)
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
            // `total` counts the entries in this bounded page, not the catalog, so
            // `has_more` is the only signal that the catalog was truncated.
            has_more: catalog.has_more,
            // The browse input has no cursor and no consumer can continue a page,
            // so the field stays null: `has_more` alone reports the truncation.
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

#[path = "store_tail.rs"]
mod tail;
pub(crate) use self::tail::*;

#[cfg(test)]
#[path = "store_tests.rs"] mod tests; 

