//! MCP And Hubs integration gate (Task 8.4.1).
//!
//! Verifies the Phase 8 chain end to end on one migrated config database: an
//! MCP Hub install (8.1.1) projects live into the MCP Server catalog (8.2.1)
//! whose simulated lifecycle/test/diagnose/tools (8.2.2) stay revision- and
//! state-consistent, and a ClawHub mutation (8.3.1) synchronizes the canonical
//! Skill library (install/update/replace) while the ClawHub projection follows
//! it, including the delete rollback back to `not-installed`. The offline
//! cache is the only source (no network), failed installs never leave partial
//! state, no transient status survives a database reopen, and every
//! capability surface keeps host/network/tool/package execution disabled with
//! the enforcement evaluators still denying process and network access. No
//! production behavior is modified by this gate (tests only).

use anyhow::{Context, Result};
use chrono::{DateTime, NaiveDateTime, Utc};

use crate::db::AppDatabase;
use crate::services::claw_hub::store::{
    ClawHubBrowseInputDto, ClawHubBrowseResultDto, ClawHubEntryProjectionDto,
    ClawHubMutationInputDto, ClawHubStore,
};
use crate::services::error::ServiceError;
use crate::services::execution_policy::enforcement::{
    evaluate_network, evaluate_process, PolicyDecision,
};
use crate::services::execution_policy::{
    ExecutionApplyPolicyDto, ExecutionIsolationModeDto, StageExecutionPolicyPreferenceDto,
};
use crate::services::mcp_hub::store::{
    McpHubBrowseInputDto, McpHubBrowseResultDto, McpHubCatalogEntryDto, McpHubInstallInputDto,
    McpHubStore,
};
use crate::services::mcp_server::store::{
    McpServerConfiguredValueChangeDto, McpServerCreateInputDto, McpServerDraftDto, McpServerDto,
    McpServerSnapshotDto, McpServerStore, McpServerTargetInputDto, McpServerTransportDraftDto,
};
use crate::services::skill_library::store::{
    SkillLibraryCreateInput, SkillLibraryItem, SkillLibraryStore,
};

/// Fixed clock injected into both MCP stores so every install and lifecycle
/// timestamp is deterministic across the whole gate.
fn fixed_now() -> DateTime<Utc> {
    NaiveDateTime::parse_from_str("2026-08-16T09:30:00.000Z", "%Y-%m-%dT%H:%M:%S%.fZ")
        .expect("valid fixed now")
        .and_utc()
}

/// Shared fixture: one temp data dir + one migrated AppDatabase + the Phase 8
/// stores (MCP Hub, MCP Server, ClawHub) plus the canonical Skill library the
/// ClawHub mutation syncs into.
struct Fixture {
    _root: tempfile::TempDir,
    db: AppDatabase,
    hub: McpHubStore,
    servers: McpServerStore,
    claw: ClawHubStore,
    skills: SkillLibraryStore,
}

impl Fixture {
    fn new() -> Result<Self> {
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        let skills = SkillLibraryStore::new(db.data_dir());
        skills.initialize()?;
        Ok(Self {
            _root: root,
            db,
            hub: McpHubStore::with_now(fixed_now),
            servers: McpServerStore::with_now(fixed_now),
            claw: ClawHubStore::new(),
            skills,
        })
    }
}

fn hub_browse_input(query: &str) -> McpHubBrowseInputDto {
    McpHubBrowseInputDto {
        query: query.to_owned(),
        category_id: None,
    }
}

fn hub_install_input(entry_id: &str, expected_revision: i64) -> McpHubInstallInputDto {
    McpHubInstallInputDto {
        action: "install".to_owned(),
        entry_id: entry_id.to_owned(),
        expected_revision,
    }
}

fn hub_entry<'a>(result: &'a McpHubBrowseResultDto, id: &str) -> &'a McpHubCatalogEntryDto {
    result
        .entries
        .iter()
        .find(|entry| entry.id == id)
        .expect("MCP Hub entry exists in browse result")
}

fn server_target(action: &str, server_id: &str, revision: i64) -> McpServerTargetInputDto {
    McpServerTargetInputDto {
        action: action.to_owned(),
        server_id: server_id.to_owned(),
        expected_server_revision: revision,
    }
}

fn server_create_input(
    catalog_revision: i64,
    name: &str,
    source_entry_id: Option<&str>,
) -> McpServerCreateInputDto {
    McpServerCreateInputDto {
        action: "create".to_owned(),
        expected_catalog_revision: catalog_revision,
        draft: McpServerDraftDto {
            name: name.to_owned(),
            description: Some("Created by the MCP and Hubs integration gate.".to_owned()),
            source_entry_id: source_entry_id.map(str::to_owned),
            transport: McpServerTransportDraftDto {
                kind: "stdio".to_owned(),
                command: Some("nona-mcp-fixture".to_owned()),
                arguments: Some(vec!["serve".to_owned(), "--gate".to_owned()]),
                working_directory: None,
                environment: Some(vec![McpServerConfiguredValueChangeDto {
                    name: "NONA_GATE".to_owned(),
                    action: "set".to_owned(),
                    value: Some("1".to_owned()),
                }]),
                url: None,
                headers: None,
            },
        },
    }
}

fn find_server<'a>(snapshot: &'a McpServerSnapshotDto, id: &str) -> &'a McpServerDto {
    snapshot
        .servers
        .iter()
        .find(|server| server.id == id)
        .expect("server exists in snapshot")
}

fn claw_browse_input(query: &str) -> ClawHubBrowseInputDto {
    ClawHubBrowseInputDto {
        query: query.to_owned(),
        sort: "relevance".to_owned(),
    }
}

fn claw_mutate_input(
    action: &str,
    entry_id: &str,
    target_version: &str,
    catalog_revision: i64,
    library_catalog_revision: i64,
    installed: Option<(&str, i64)>,
) -> ClawHubMutationInputDto {
    ClawHubMutationInputDto {
        action: action.to_owned(),
        entry_id: entry_id.to_owned(),
        target_version: target_version.to_owned(),
        conflict_policy: "backup".to_owned(),
        expected_catalog_revision: catalog_revision,
        expected_library_catalog_revision: library_catalog_revision,
        expected_installed_skill_id: installed.map(|(id, _)| id.to_owned()),
        expected_installed_skill_revision: installed.map(|(_, revision)| revision),
    }
}

fn claw_entry<'a>(result: &'a ClawHubBrowseResultDto, id: &str) -> &'a ClawHubEntryProjectionDto {
    result
        .entries
        .iter()
        .find(|entry| entry.id == id)
        .expect("ClawHub entry exists in browse result")
}

fn create_local_skill(
    skills: &SkillLibraryStore,
    db: &AppDatabase,
    catalog_revision: i64,
    id: &str,
    name: &str,
) -> Result<SkillLibraryItem> {
    let created = skills.create_skill(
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

fn assert_validation(error: &anyhow::Error, expected_field: &str) {
    assert!(
        matches!(
            error.downcast_ref::<ServiceError>(),
            Some(ServiceError::Validation { field, .. }) if *field == expected_field
        ),
        "expected validation error on {expected_field}, got {error:?}"
    );
}

/// R1 (hub -> config -> lifecycle/tools spine): an installed hub entry projects
/// into the server catalog, a created server referencing it walks the whole
/// simulated lifecycle with exact revision advancement, and the final load is
/// consistent end to end.
#[test]
fn mcp_hub_install_projects_into_server_lifecycle_and_stays_consistent() -> Result<()> {
    let fixture = Fixture::new()?;

    // Seeded hub catalog: schema-lens is already installed, repo-navigator is
    // available (offline cache is the only source).
    let seeded = fixture.hub.browse(&fixture.db, hub_browse_input(""))?;
    assert_eq!(seeded.revision, 1);
    assert_eq!(seeded.entries.len(), 6);
    assert_eq!(
        hub_entry(&seeded, "schema-lens").installation_status,
        "installed"
    );
    assert_eq!(
        hub_entry(&seeded, "repo-navigator").installation_status,
        "available"
    );

    // The server catalog projects installed hub sources live.
    let initial = fixture.servers.load(&fixture.db)?;
    assert_eq!(initial.catalog_revision, 1);
    assert!(initial
        .installed_sources
        .iter()
        .any(|source| source.id == "schema-lens"));
    assert!(!initial
        .installed_sources
        .iter()
        .any(|source| source.id == "repo-navigator"));

    // Install repo-navigator (hub revision 1 -> 2) and verify the new source
    // appears in the server catalog without touching the server revision.
    let installed = fixture
        .hub
        .install(&fixture.db, hub_install_input("repo-navigator", 1))?;
    assert_eq!(installed.revision, 2);
    assert_eq!(installed.entry.installation_status, "installed");
    assert_eq!(
        installed.entry.installed_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    let projected = fixture.servers.load(&fixture.db)?;
    assert_eq!(
        projected.catalog_revision, 1,
        "hub install is a different aggregate"
    );
    let source = projected
        .installed_sources
        .iter()
        .find(|source| source.id == "repo-navigator")
        .expect("repo-navigator source projects into the server catalog");
    assert_eq!(source.name, "Repo Navigator");
    assert_eq!(source.installed_at, "2026-08-16T09:30:00.000Z");

    // Create a server referencing the installed source (server catalog 1 -> 2).
    let created = fixture.servers.create(
        &fixture.db,
        server_create_input(1, "Gate server", Some("repo-navigator")),
    )?;
    assert_eq!(created.catalog_revision, 2);
    let server_id = created.server.id.clone();
    assert_eq!(created.server.revision, 1);
    assert_eq!(
        created.server.source_entry_id.as_deref(),
        Some("repo-navigator")
    );
    assert_eq!(created.server.lifecycle_status, "disabled");
    assert_eq!(created.server.health_status, "untested");

    // Lifecycle chain with exact revision advancement.
    let enabled = fixture
        .servers
        .enable(&fixture.db, server_target("enable", &server_id, 1))?;
    assert_eq!(enabled.server.revision, 2);
    assert_eq!(enabled.server.lifecycle_status, "running");
    assert_eq!(enabled.server.health_status, "untested");
    assert_eq!(
        enabled.server.last_started_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    let restarted = fixture
        .servers
        .restart(&fixture.db, server_target("restart", &server_id, 2))?;
    assert_eq!(restarted.server.revision, 3);
    assert_eq!(restarted.server.lifecycle_status, "running");
    assert_eq!(
        restarted.server.last_restarted_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    let tested = fixture
        .servers
        .test_connection(&fixture.db, server_target("test-connection", &server_id, 3))?;
    assert_eq!(tested.server.revision, 4);
    assert_eq!(tested.server.health_status, "healthy");
    let receipt = tested
        .server
        .last_test
        .as_ref()
        .expect("connection receipt");
    assert_eq!(receipt.outcome, "healthy");
    assert!(!receipt.summary.is_empty(), "receipt copy is code-owned");

    let diagnosed = fixture
        .servers
        .run_diagnostics(&fixture.db, server_target("run-diagnostics", &server_id, 4))?;
    assert_eq!(diagnosed.server.revision, 5);
    let report = diagnosed
        .server
        .last_diagnostics
        .as_ref()
        .expect("diagnostic report");
    assert_eq!(report.overall_severity, "pass");
    assert!(!report.checks.is_empty());

    let tools = fixture
        .servers
        .list_tools(&fixture.db, server_target("list-tools", &server_id, 5))?;
    assert_eq!(
        tools.server_revision, 5,
        "list-tools is a read-only projection"
    );
    assert_eq!(tools.tools_revision, 1);
    assert!(
        tools.tools.is_empty(),
        "default fixture template has no tools"
    );
    assert_eq!(tools.total, 0);
    assert!(!tools.has_more);

    let disabled = fixture
        .servers
        .disable(&fixture.db, server_target("disable", &server_id, 5))?;
    assert_eq!(disabled.server.revision, 6);
    assert_eq!(disabled.server.lifecycle_status, "disabled");
    assert_eq!(disabled.server.health_status, "untested");
    assert!(
        disabled.server.last_test.is_none(),
        "disable clears stale receipts"
    );
    assert!(disabled.server.last_diagnostics.is_none());
    assert_eq!(
        disabled.server.last_started_at.as_deref(),
        Some("2026-08-16T09:30:00.000Z")
    );

    // Final load: both aggregates stay revision-consistent.
    let final_snapshot = fixture.servers.load(&fixture.db)?;
    assert_eq!(final_snapshot.catalog_revision, 2);
    let final_server = find_server(&final_snapshot, &server_id);
    assert_eq!(final_server.revision, 6);
    assert_eq!(
        final_server.source_entry_id.as_deref(),
        Some("repo-navigator")
    );

    Ok(())
}

/// R2: the offline catalog cache is the only source, unknown/uninstalled hub
/// sources are rejected by server create, and a failed install rolls back the
/// whole transaction so no partial `installing` state is observable.
#[test]
fn offline_failed_install_leaves_no_partial_state_and_rejects_unknown_sources() -> Result<()> {
    let fixture = Fixture::new()?;

    // Unknown and uninstalled sources are rejected by the server catalog.
    let unknown = fixture
        .servers
        .create(
            &fixture.db,
            server_create_input(1, "Unknown source", Some("not-a-real-entry")),
        )
        .expect_err("unknown source must be rejected");
    assert_validation(&unknown, "sourceEntryId");

    let uninstalled = fixture
        .servers
        .create(
            &fixture.db,
            server_create_input(1, "Uninstalled source", Some("task-weaver")),
        )
        .expect_err("available-but-not-installed source must be rejected");
    assert_validation(&uninstalled, "sourceEntryId");

    // A failed install (unknown entry) rolls back atomically: the catalog
    // revision stays 1 and no entry ever shows `installing`.
    let missing = fixture
        .hub
        .install(&fixture.db, hub_install_input("missing-entry", 1))
        .expect_err("unknown entry must be classified");
    assert!(matches!(
        missing.downcast_ref::<ServiceError>(),
        Some(ServiceError::NotFound { resource, .. }) if *resource == "entry"
    ));
    let after_failure = fixture.hub.browse(&fixture.db, hub_browse_input(""))?;
    assert_eq!(
        after_failure.revision, 1,
        "failed install must not bump the revision"
    );
    assert!(after_failure
        .entries
        .iter()
        .all(|entry| entry.installation_status != "installing"));

    // A stale-revision install fails and leaves the previously installed entry
    // (and only it) as the committed state.
    fixture
        .hub
        .install(&fixture.db, hub_install_input("repo-navigator", 1))?;
    let stale = fixture
        .hub
        .install(&fixture.db, hub_install_input("task-weaver", 1))
        .expect_err("stale revision must fail");
    assert_validation(&stale, "expectedRevision");
    let after_stale = fixture.hub.browse(&fixture.db, hub_browse_input(""))?;
    assert_eq!(after_stale.revision, 2);
    assert_eq!(
        hub_entry(&after_stale, "repo-navigator").installation_status,
        "installed"
    );
    assert_eq!(
        hub_entry(&after_stale, "task-weaver").installation_status,
        "available"
    );

    // The server catalog sees exactly the committed installed sources.
    let snapshot = fixture.servers.load(&fixture.db)?;
    let installed_ids: Vec<&str> = snapshot
        .installed_sources
        .iter()
        .map(|source| source.id.as_str())
        .collect();
    assert!(installed_ids.contains(&"schema-lens"));
    assert!(installed_ids.contains(&"repo-navigator"));
    assert!(!installed_ids.contains(&"task-weaver"));

    Ok(())
}

/// R3: transient statuses are never persisted — after a reopen the MCP Hub
/// entries and MCP Server rows are all stable and the chain stays operable
/// without re-executing any lifecycle step.
#[test]
fn transient_states_are_never_persisted_and_reopen_stays_consistent() -> Result<()> {
    let root = tempfile::tempdir()?;
    let data_dir = root.path().join("data");
    let server_id;

    {
        let db = AppDatabase::open_at(data_dir.clone())?;
        let hub = McpHubStore::with_now(fixed_now);
        let servers = McpServerStore::with_now(fixed_now);

        hub.install(&db, hub_install_input("repo-navigator", 1))?;
        let created = servers.create(
            &db,
            server_create_input(1, "Reopened gate server", Some("repo-navigator")),
        )?;
        server_id = created.server.id.clone();
        servers.enable(&db, server_target("enable", &server_id, 1))?;
    }

    // Reopen with fresh stores: everything is a stable status and no
    // transaction left a transient row behind.
    let reopened = AppDatabase::open_at(data_dir)?;
    let hub = McpHubStore::with_now(fixed_now);
    let servers = McpServerStore::with_now(fixed_now);

    let browse = hub.browse(&reopened, hub_browse_input(""))?;
    assert_eq!(browse.revision, 2, "install state survives the reopen");
    assert!(browse
        .entries
        .iter()
        .all(|entry| entry.installation_status != "installing"));

    let snapshot = servers.load(&reopened)?;
    assert_eq!(snapshot.catalog_revision, 2);
    let server = find_server(&snapshot, &server_id);
    assert_eq!(server.revision, 2, "the enable commit survives the reopen");
    assert_eq!(server.lifecycle_status, "running");
    assert!(!matches!(
        server.lifecycle_status.as_str(),
        "enabling" | "disabling" | "restarting"
    ));

    // Direct SQL check: no transient status row exists in either table.
    let transient_hub: i64 = reopened.with_config(|connection| {
        connection
            .query_row(
                "SELECT COUNT(*) FROM mcp_hub_entry WHERE installation_status = 'installing'",
                [],
                |row| row.get(0),
            )
            .map_err(anyhow::Error::from)
    })?;
    assert_eq!(transient_hub, 0, "no installing hub row may persist");
    let transient_server: i64 = reopened.with_config(|connection| {
        connection
            .query_row(
                "SELECT COUNT(*) FROM mcp_server
                 WHERE lifecycle_status IN ('enabling', 'disabling', 'restarting')",
                [],
                |row| row.get(0),
            )
            .map_err(anyhow::Error::from)
    })?;
    assert_eq!(
        transient_server, 0,
        "no transient lifecycle row may persist"
    );

    // The reopened chain is fully operable from the restored revision.
    let tested =
        servers.test_connection(&reopened, server_target("test-connection", &server_id, 2))?;
    assert_eq!(tested.server.revision, 3);
    let tools = servers.list_tools(&reopened, server_target("list-tools", &server_id, 3))?;
    assert_eq!(tools.server_revision, 3);
    let disabled = servers.disable(&reopened, server_target("disable", &server_id, 3))?;
    assert_eq!(disabled.server.lifecycle_status, "disabled");

    Ok(())
}

/// R1 (ClawHub -> SkillLibrary half): install/update/replace sync the canonical
/// Skill library with the same optimistic-lock and revision semantics, and a
/// deleted Skill rolls the ClawHub projection back to `not-installed`.
#[test]
fn clawhub_mutation_syncs_skill_library_and_projection_rolls_back_on_delete() -> Result<()> {
    let fixture = Fixture::new()?;

    // Fresh library: every entry projects not-installed.
    let initial = fixture
        .claw
        .browse(&fixture.db, &fixture.skills, claw_browse_input(""))?;
    assert_eq!(initial.catalog_revision, 1);
    assert_eq!(initial.library_catalog_revision, 1);
    assert!(initial
        .entries
        .iter()
        .all(|entry| entry.install_status == "not-installed"));

    // Install context-lens 1.4.0: library membership 0 -> 1, catalog 1 -> 2.
    let installed = fixture.claw.mutate(
        &fixture.db,
        &fixture.skills,
        claw_mutate_input("install", "clawhub.context-lens", "1.4.0", 1, 1, None),
    )?;
    assert_eq!(installed.outcome, "installed");
    assert_eq!(installed.catalog_revision, 1);
    assert_eq!(installed.library_catalog_revision, 2);
    let context_lens_skill = installed.skill.expect("install carries a Skill");
    assert_eq!(context_lens_skill.source, "clawhub");
    assert_eq!(context_lens_skill.name, "Context Lens");
    assert_eq!(context_lens_skill.version, "1.4.0");
    assert_eq!(context_lens_skill.enablement_policy, "user-controlled");
    assert!(!context_lens_skill.enabled);

    // Install planning-compass 1.4.0: library membership 1 -> 2, catalog 2 -> 3.
    let compass = fixture.claw.mutate(
        &fixture.db,
        &fixture.skills,
        claw_mutate_input("install", "clawhub.planning-compass", "1.4.0", 1, 2, None),
    )?;
    assert_eq!(compass.outcome, "installed");
    assert_eq!(compass.library_catalog_revision, 3);
    let compass_skill = compass.skill.expect("install carries a Skill");

    // Browse projects both as installed / update-available.
    let browse = fixture
        .claw
        .browse(&fixture.db, &fixture.skills, claw_browse_input(""))?;
    assert_eq!(browse.library_catalog_revision, 3);
    let context = claw_entry(&browse, "clawhub.context-lens");
    assert_eq!(context.install_status, "installed");
    assert_eq!(
        context.installed_skill_id.as_deref(),
        Some(context_lens_skill.id.as_str())
    );
    let compass_entry = claw_entry(&browse, "clawhub.planning-compass");
    assert_eq!(compass_entry.install_status, "update-available");

    // Update planning-compass to 1.6.0: catalog stays 3, skill revision bumps.
    let updated = fixture.claw.mutate(
        &fixture.db,
        &fixture.skills,
        claw_mutate_input(
            "update",
            "clawhub.planning-compass",
            "1.6.0",
            1,
            3,
            Some((&compass_skill.id, 1)),
        ),
    )?;
    assert_eq!(updated.outcome, "updated");
    assert_eq!(
        updated.library_catalog_revision, 3,
        "update must not bump the catalog"
    );
    let updated_skill = updated.skill.expect("update carries a Skill");
    assert_eq!(updated_skill.version, "1.6.0");
    assert_eq!(updated_skill.revision, 2);

    // A same-named local Skill turns the release-notes entry into a conflict;
    // the backup policy replaces it in place (catalog stays 4).
    create_local_skill(
        &fixture.skills,
        &fixture.db,
        3,
        "release-notes-local",
        "Release Notes",
    )?;
    let conflict_browse =
        fixture
            .claw
            .browse(&fixture.db, &fixture.skills, claw_browse_input(""))?;
    assert_eq!(conflict_browse.library_catalog_revision, 4);
    let conflict_entry = claw_entry(&conflict_browse, "clawhub.release-notes");
    assert_eq!(conflict_entry.install_status, "conflict");
    let replaced = fixture.claw.mutate(
        &fixture.db,
        &fixture.skills,
        claw_mutate_input(
            "install",
            "clawhub.release-notes",
            "1.2.0",
            1,
            4,
            Some(("release-notes-local", 1)),
        ),
    )?;
    assert_eq!(replaced.outcome, "replaced");
    assert_eq!(replaced.conflict_resolution, "backup-recorded");
    assert_eq!(
        replaced.library_catalog_revision, 4,
        "replace must not bump the catalog"
    );
    let replaced_skill = replaced.skill.expect("replace carries a Skill");
    assert_eq!(replaced_skill.source, "clawhub");
    assert_eq!(replaced_skill.revision, 2);

    // Delete rollback: removing the installed Skill directory reconciles it
    // out of the canonical library (catalog 4 -> 5) and the ClawHub projection
    // for that entry rolls back to not-installed.
    let skill_dir = fixture
        .db
        .data_dir()
        .join("skills")
        .join(&context_lens_skill.id);
    std::fs::remove_dir_all(&skill_dir).context("remove installed ClawHub Skill directory")?;
    let library = fixture.skills.load(&fixture.db)?;
    assert_eq!(library.catalog_revision, 5);
    assert!(!library
        .skills
        .iter()
        .any(|item| item.id == context_lens_skill.id));

    let rolled_back = fixture
        .claw
        .browse(&fixture.db, &fixture.skills, claw_browse_input(""))?;
    assert_eq!(rolled_back.library_catalog_revision, 5);
    let context = claw_entry(&rolled_back, "clawhub.context-lens");
    assert_eq!(context.install_status, "not-installed");
    assert!(context.installed_skill_id.is_none());
    assert!(context.installed_version.is_none());
    // The other ClawHub-backed Skills keep their projections.
    assert_eq!(
        claw_entry(&rolled_back, "clawhub.planning-compass").install_status,
        "installed"
    );
    assert_eq!(
        claw_entry(&rolled_back, "clawhub.release-notes").install_status,
        "installed"
    );

    Ok(())
}

/// R4: every Phase 8 capability surface keeps the high-risk execution domains
/// disabled and the enforcement evaluators still deny process/network access
/// for any stage preference.
#[test]
fn capabilities_stay_disabled_and_enforcement_denies_process_and_network() -> Result<()> {
    let fixture = Fixture::new()?;

    let hub = fixture.hub.get_capabilities();
    assert_eq!(hub.network_access, "disabled");
    assert_eq!(hub.installation, "simulated");
    assert_eq!(hub.server_management, "unavailable");
    assert_eq!(hub.tool_discovery, "unavailable");

    let servers = fixture.servers.get_capabilities();
    assert_eq!(servers.tool_execution, "disabled");
    assert_eq!(servers.host_execution, "disabled");
    assert_eq!(servers.network_access, "disabled");
    assert_eq!(servers.lifecycle, "simulated");
    assert_eq!(servers.connection_test, "simulated");
    assert_eq!(servers.diagnostics, "fixture");
    assert_eq!(servers.tool_discovery, "fixture");

    let claw = fixture.claw.get_capabilities();
    assert_eq!(claw.network_access, "disabled");
    assert_eq!(claw.filesystem_access, "disabled");
    assert_eq!(claw.package_execution, "disabled");
    assert_eq!(claw.library_sync, "canonical-skill-library");

    let skills = fixture.skills.load(&fixture.db)?.capabilities;
    assert_eq!(skills.package_execution, "disabled");
    assert_eq!(skills.network_access, "disabled");

    // Enforcement: no stage preference can unlock process or network access,
    // which is the semantic a real MCP host/tool execution would be denied by.
    let preference = StageExecutionPolicyPreferenceDto {
        stage_id: "coding".to_owned(),
        mode: ExecutionIsolationModeDto::Worktree,
        apply_policy: ExecutionApplyPolicyDto::Auto,
        allowed_output_paths: vec!["src/**".to_owned()],
    };
    let process = evaluate_process(&preference);
    assert_eq!(process.decision, PolicyDecision::Deny);
    assert!(!process.reason.is_empty(), "denial reason is code-owned");
    let network = evaluate_network(&preference);
    assert_eq!(network.decision, PolicyDecision::Deny);
    assert!(!network.reason.is_empty(), "denial reason is code-owned");

    Ok(())
}
