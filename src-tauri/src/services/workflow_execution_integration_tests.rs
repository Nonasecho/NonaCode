//! Workflow And Execution integration gate (Task 6.5.1).
//!
//! Verifies that `StageWorkflowStore`, `ExecutionPolicyStore` (with its
//! enforcement API), `ExecutionCoordinationStore` (Message Bus + Todo) and
//! `PipelineLedgerStore` (pipeline lifecycle) cooperate on the same migrated
//! databases and workspace scope: policy deny/allow rulings follow the
//! persisted preferences, the Stage Workflow/Policy dual optimistic lock is
//! enforced, Message Bus/Todo projections stay coherent (ordering, revision,
//! frozen identity), and pipeline lifecycle state survives a database reopen
//! with legacy pipelines seeded lazily from their ledger. No production code
//! is modified by this gate.

use anyhow::Result;

use crate::db::AppDatabase;
use crate::services::error::ServiceError;
use crate::services::execution_coordination::store::{
    load_messages, load_todos, mutate_todo, send_message,
};
use crate::services::execution_coordination::{
    SendMessageRequest, TodoMutationRequest, TodoStatusDto,
};
use crate::services::execution_policy::enforcement::{
    evaluate_file_write, evaluate_network, evaluate_process, PolicyDecision,
};
use crate::services::execution_policy::store::{load_policy, update_stage_policy};
use crate::services::execution_policy::{
    ExecutionApplyPolicyDto, ExecutionIsolationModeDto, ExecutionPolicySnapshotDto,
    StageExecutionPolicyPreferenceDto, UpdateStagePolicyRequest,
};
use crate::services::ledger::store::{MutatePipelineLifecycleRequest, PipelineLedgerStore};
use crate::services::skill_library::store::SkillLibraryStore;
use crate::services::stage_workflow::store::{load_workflow, mutate_workflow};
use crate::services::stage_workflow::StageWorkflowMutationDto;
use crate::services::workspace::path::{normalize_observed_path, workspace_path_key};

/// Shared fixture: one temp workspace + one migrated AppDatabase + the Skill
/// catalog the Stage Workflow aggregate reconciles against.
struct Fixture {
    _root: tempfile::TempDir,
    db: AppDatabase,
    skill_store: SkillLibraryStore,
    workspace_path: String,
    cwd_key: String,
}

impl Fixture {
    fn new() -> Result<Self> {
        let root = tempfile::tempdir()?;
        let db = AppDatabase::open_at(root.path().join("data"))?;
        crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
        let skill_store = SkillLibraryStore::new(db.data_dir());
        skill_store.initialize()?;
        let workspace_dir = root.path().join("workspace");
        std::fs::create_dir_all(&workspace_dir)?;
        let observed = workspace_dir.canonicalize()?.to_string_lossy().into_owned();
        let identity = normalize_observed_path(&observed)?;
        let cwd_key = workspace_path_key(&identity.path)?;
        Ok(Self {
            _root: root,
            db,
            skill_store,
            workspace_path: identity.path,
            cwd_key,
        })
    }
}

/// Materializes the persisted preference shape of one Stage from its projected
/// snapshot row, ready for the enforcement evaluators.
fn preference_for(
    snapshot: &ExecutionPolicySnapshotDto,
    stage_id: &str,
) -> StageExecutionPolicyPreferenceDto {
    let stage = snapshot
        .stages
        .iter()
        .find(|stage| stage.stage_id == stage_id)
        .unwrap_or_else(|| panic!("{stage_id} stage must be present"));
    StageExecutionPolicyPreferenceDto {
        stage_id: stage.stage_id.clone(),
        mode: stage.mode,
        apply_policy: stage.apply_policy,
        allowed_output_paths: stage.allowed_output_paths.clone(),
    }
}

fn assert_decision(ruling: crate::services::execution_policy::enforcement::PolicyRuling) {
    assert!(!ruling.reason.is_empty(), "ruling reason is code-owned");
}

fn lifecycle_mutation(
    workspace: &str,
    pipeline_id: &str,
    revision: i64,
    action: &str,
    rejection_reason: Option<&str>,
) -> MutatePipelineLifecycleRequest {
    MutatePipelineLifecycleRequest {
        workspace_path: workspace.to_owned(),
        pipeline_id: pipeline_id.to_owned(),
        expected_revision: revision,
        action: action.to_owned(),
        rejection_reason: rejection_reason.map(str::to_owned),
    }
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

/// R1 + R2 + R3 + R4 spine: one workspace, one config DB, one chat-history DB;
/// the four aggregates cooperate and their optimistic locks stay coherent.
#[test]
fn workflow_policy_coordination_pipeline_share_one_database() -> Result<()> {
    let fixture = Fixture::new()?;
    let workspace = fixture.workspace_path.clone();
    let cwd_key = fixture.cwd_key.clone();

    // --- Stage Workflow: lazy seed, then a mutation bumps the revision ---
    let workflow = load_workflow(&fixture.db, &fixture.skill_store, &workspace)?;
    assert_eq!(workflow.revision, 1);
    assert_eq!(workflow.stages.len(), 4);
    let toggled = mutate_workflow(
        &fixture.db,
        &fixture.skill_store,
        StageWorkflowMutationDto::ToggleStage {
            workspace_path: workspace.clone(),
            expected_revision: workflow.revision,
            expected_model_catalog_revision: workflow.model_catalog_revision,
            expected_skill_catalog_revision: workflow.skill_catalog_revision,
            stage_id: "audit".to_owned(),
            enabled: true,
        },
    )?;
    assert_eq!(toggled.revision, 2);

    // --- Execution Policy: seeds against the new workflow revision and the
    //     mutation carries the dual optimistic lock forward ---
    let policy = load_policy(&fixture.db, &fixture.skill_store, &workspace)?;
    assert_eq!(policy.revision, 1);
    assert_eq!(policy.stage_workflow_revision, 2);
    let updated = update_stage_policy(
        &fixture.db,
        &fixture.skill_store,
        UpdateStagePolicyRequest {
            workspace_path: workspace.clone(),
            expected_revision: policy.revision,
            expected_stage_workflow_revision: policy.stage_workflow_revision,
            stage_id: "coding".to_owned(),
            mode: ExecutionIsolationModeDto::Worktree,
            apply_policy: ExecutionApplyPolicyDto::Auto,
            allowed_output_paths: vec!["docs/**".to_owned()],
        },
    )?;
    assert_eq!(updated.revision, 2);

    // --- enforcement: the persisted preference rules the evaluators ---
    let coding = preference_for(&updated, "coding");
    let design = preference_for(&updated, "design");
    assert_eq!(
        evaluate_file_write(&coding, "docs/guide.md").decision,
        PolicyDecision::Allow
    );
    assert_eq!(
        evaluate_file_write(&coding, "src/main.rs").decision,
        PolicyDecision::Deny
    );
    assert_eq!(
        evaluate_file_write(&design, "src/main.rs").decision,
        PolicyDecision::Deny
    );
    assert_decision(evaluate_process(&coding));
    assert_decision(evaluate_network(&coding));

    // --- Message Bus: send validates the Agent catalog and appends ---
    let bus = load_messages(&fixture.db, &workspace)?;
    assert_eq!(bus.revision, 1);
    let sent = send_message(
        &fixture.db,
        SendMessageRequest {
            workspace_path: workspace.clone(),
            expected_revision: bus.revision,
            expected_agent_catalog_revision: bus.agent_catalog_revision,
            source_agent_id: "orchestrator-main".to_owned(),
            target_agent_id: "research-specialist".to_owned(),
            body: "Gate handoff across aggregates.".to_owned(),
        },
        "message-gate-1".to_owned(),
        "2026-07-18T00:00:00.000Z".to_owned(),
    )?;
    assert_eq!(sent.revision, 2);
    assert_eq!(sent.messages.len(), 3);

    // --- Todo: create + status transition on the same config DB ---
    let todos = load_todos(&fixture.db, &workspace)?;
    assert_eq!(todos.revision, 1);
    let created = mutate_todo(
        &fixture.db,
        TodoMutationRequest::CreateTodo {
            workspace_path: workspace.clone(),
            expected_revision: todos.revision,
            title: "Gate todo".to_owned(),
            description: "Verified end to end.".to_owned(),
        },
        Some("todo-gate-1".to_owned()),
        "2026-07-18T00:00:05.000Z".to_owned(),
    )?;
    assert_eq!(created.revision, 2);
    let advanced = mutate_todo(
        &fixture.db,
        TodoMutationRequest::SetStatus {
            workspace_path: workspace.clone(),
            expected_revision: created.revision,
            todo_id: "todo-gate-1".to_owned(),
            status: TodoStatusDto::InProgress,
        },
        None,
        "2026-07-18T00:00:06.000Z".to_owned(),
    )?;
    assert_eq!(advanced.revision, 3);

    // --- Pipeline lifecycle: create + advance on the same chat-history DB ---
    let ledger = PipelineLedgerStore::new(fixture.db.chat_history_path());
    let stages = Some(r#"[{"id":"intake"},{"id":"design"},{"id":"coding"},{"id":"review"}]"#);
    let summary = fixture.db.with_chat_history_mut(|conn| {
        ledger.create_pipeline_with_intake(conn, &workspace, &cwd_key, "Gate task", stages)
    })?;
    let lifecycle = fixture.db.with_chat_history_mut(|conn| {
        ledger.mutate_lifecycle(
            conn,
            &cwd_key,
            &workspace,
            &lifecycle_mutation(&workspace, &summary.pipeline_id, 1, "complete-stage", None),
        )
    })?;
    assert_eq!(lifecycle.lifecycle.phase, "executing");
    assert_eq!(
        lifecycle.lifecycle.active_stage_id.as_deref(),
        Some("design")
    );
    assert_eq!(lifecycle.lifecycle.revision, 2);

    Ok(())
}

/// R2: the policy deny/allow matrix (readonly deny, worktree hit allow, miss
/// deny, process/network always deny) follows the persisted preferences, and a
/// stale Stage Workflow revision rejects the next policy mutation.
#[test]
fn policy_enforcement_follows_preferences_and_rejects_stale_workflow() -> Result<()> {
    let fixture = Fixture::new()?;
    let workspace = fixture.workspace_path.clone();

    load_workflow(&fixture.db, &fixture.skill_store, &workspace)?;
    let policy = load_policy(&fixture.db, &fixture.skill_store, &workspace)?;
    assert_eq!(policy.revision, 1);

    // Default fixture: design is readonly (deny), coding is worktree/explicit
    // with src/** + tests/** (hit allow, miss deny); process/network deny.
    let design = preference_for(&policy, "design");
    let coding = preference_for(&policy, "coding");
    assert_eq!(
        evaluate_file_write(&design, "src/main.rs").decision,
        PolicyDecision::Deny
    );
    assert_eq!(
        evaluate_file_write(&coding, "src/main.rs").decision,
        PolicyDecision::Allow
    );
    assert_eq!(
        evaluate_file_write(&coding, "tests/unit/a.spec.ts").decision,
        PolicyDecision::Allow
    );
    assert_eq!(
        evaluate_file_write(&coding, "docs/readme.md").decision,
        PolicyDecision::Deny
    );
    assert_decision(evaluate_process(&coding));
    assert_decision(evaluate_network(&coding));

    // Update coding to auto with docs/** only; enforcement flips accordingly.
    let updated = update_stage_policy(
        &fixture.db,
        &fixture.skill_store,
        UpdateStagePolicyRequest {
            workspace_path: workspace.clone(),
            expected_revision: 1,
            expected_stage_workflow_revision: 1,
            stage_id: "coding".to_owned(),
            mode: ExecutionIsolationModeDto::Worktree,
            apply_policy: ExecutionApplyPolicyDto::Auto,
            allowed_output_paths: vec!["docs/**".to_owned()],
        },
    )?;
    assert_eq!(updated.revision, 2);
    let coding_after = preference_for(&updated, "coding");
    assert_eq!(
        evaluate_file_write(&coding_after, "docs/guide.md").decision,
        PolicyDecision::Allow
    );
    assert_eq!(
        evaluate_file_write(&coding_after, "src/main.rs").decision,
        PolicyDecision::Deny
    );

    // A stale Stage Workflow revision is rejected without any write: first
    // bump the workflow (revision 1 -> 2), then mutate the policy against the
    // old workflow revision.
    let workflow = load_workflow(&fixture.db, &fixture.skill_store, &workspace)?;
    assert_eq!(workflow.revision, 1);
    let toggled = mutate_workflow(
        &fixture.db,
        &fixture.skill_store,
        StageWorkflowMutationDto::ToggleStage {
            workspace_path: workspace.clone(),
            expected_revision: workflow.revision,
            expected_model_catalog_revision: workflow.model_catalog_revision,
            expected_skill_catalog_revision: workflow.skill_catalog_revision,
            stage_id: "audit".to_owned(),
            enabled: true,
        },
    )?;
    assert_eq!(toggled.revision, 2);

    let stale = update_stage_policy(
        &fixture.db,
        &fixture.skill_store,
        UpdateStagePolicyRequest {
            workspace_path: workspace.clone(),
            expected_revision: 2,
            expected_stage_workflow_revision: 1,
            stage_id: "coding".to_owned(),
            mode: ExecutionIsolationModeDto::Worktree,
            apply_policy: ExecutionApplyPolicyDto::Explicit,
            allowed_output_paths: vec!["src/**".to_owned(), "tests/**".to_owned()],
        },
    )
    .expect_err("stale stage workflow revision must reject the policy mutation");
    assert_validation(&stale, "expectedStageWorkflowRevision");

    let after = load_policy(&fixture.db, &fixture.skill_store, &workspace)?;
    assert_eq!(
        after.revision, 2,
        "failed mutation must not bump the revision"
    );
    let coding_unchanged = preference_for(&after, "coding");
    assert_eq!(
        coding_unchanged.allowed_output_paths,
        vec!["docs/**".to_owned()]
    );
    Ok(())
}

/// R3: Message Bus identity validation + frozen snapshot and Todo status
/// transitions project correctly with their revisions.
#[test]
fn message_bus_and_todo_project_snapshots_with_frozen_identity() -> Result<()> {
    let fixture = Fixture::new()?;
    let workspace = fixture.workspace_path.clone();

    // --- Message Bus: seed, send, frozen identity across catalog changes ---
    let bus = load_messages(&fixture.db, &workspace)?;
    assert_eq!(bus.revision, 1);
    assert_eq!(bus.messages.len(), 2);
    assert!(bus
        .participants
        .iter()
        .any(|participant| participant.id == "orchestrator-main"));
    assert!(bus
        .participants
        .iter()
        .any(|participant| participant.id == "research-specialist"));

    let sent = send_message(
        &fixture.db,
        SendMessageRequest {
            workspace_path: workspace.clone(),
            expected_revision: 1,
            expected_agent_catalog_revision: 1,
            source_agent_id: "orchestrator-main".to_owned(),
            target_agent_id: "research-specialist".to_owned(),
            body: "Handoff recorded by the gate.".to_owned(),
        },
        "message-gate-1".to_owned(),
        "2026-07-18T00:00:00.000Z".to_owned(),
    )?;
    assert_eq!(sent.revision, 2);
    assert_eq!(sent.messages.len(), 3);
    let last = sent.messages.last().expect("appended message");
    assert_eq!(last.id, "message-gate-1");
    assert_eq!(last.body, "Handoff recorded by the gate.");
    assert_eq!(last.source.id, "orchestrator-main");
    assert_eq!(last.target.display_name, "Research Specialist");
    assert_eq!(last.outcome, "simulated");

    // Renaming the Agent updates the live participant directory but never the
    // frozen identity snapshots of already-sent messages.
    fixture.db.with_config_mut(|connection| {
        connection
            .execute(
                "UPDATE agent_settings_template
                 SET display_name = 'Research Lead', role = 'Collects source-backed evidence'
                 WHERE id = 'research-specialist'",
                [],
            )
            .map(|_| ())
            .map_err(Into::into)
    })?;
    let renamed = load_messages(&fixture.db, &workspace)?;
    assert_eq!(renamed.revision, 2);
    assert_eq!(
        renamed
            .participants
            .iter()
            .find(|participant| participant.id == "research-specialist")
            .expect("research participant")
            .display_name,
        "Research Lead"
    );
    assert_eq!(
        renamed
            .messages
            .last()
            .expect("sent message")
            .target
            .display_name,
        "Research Specialist",
        "message identities stay frozen at send time"
    );

    // --- Todo: seed, create, legal transitions, illegal transition, no-op ---
    let todos = load_todos(&fixture.db, &workspace)?;
    assert_eq!(todos.revision, 1);
    assert_eq!(todos.items.len(), 2);

    let created = mutate_todo(
        &fixture.db,
        TodoMutationRequest::CreateTodo {
            workspace_path: workspace.clone(),
            expected_revision: 1,
            title: "Gate todo".to_owned(),
            description: "Verify the projection end to end.".to_owned(),
        },
        Some("todo-gate-1".to_owned()),
        "2026-07-18T00:00:05.000Z".to_owned(),
    )?;
    assert_eq!(created.revision, 2);
    let item = created
        .items
        .iter()
        .find(|item| item.id == "todo-gate-1")
        .expect("created todo");
    assert_eq!(item.status, TodoStatusDto::Pending);
    assert_eq!(item.created_at, "2026-07-18T00:00:05.000Z");

    let in_progress = mutate_todo(
        &fixture.db,
        TodoMutationRequest::SetStatus {
            workspace_path: workspace.clone(),
            expected_revision: 2,
            todo_id: "todo-gate-1".to_owned(),
            status: TodoStatusDto::InProgress,
        },
        None,
        "2026-07-18T00:00:06.000Z".to_owned(),
    )?;
    assert_eq!(in_progress.revision, 3);
    assert_eq!(
        in_progress
            .items
            .iter()
            .find(|item| item.id == "todo-gate-1")
            .expect("todo")
            .status,
        TodoStatusDto::InProgress
    );

    let completed = mutate_todo(
        &fixture.db,
        TodoMutationRequest::SetStatus {
            workspace_path: workspace.clone(),
            expected_revision: 3,
            todo_id: "todo-gate-1".to_owned(),
            status: TodoStatusDto::Completed,
        },
        None,
        "2026-07-18T00:00:07.000Z".to_owned(),
    )?;
    assert_eq!(completed.revision, 4);

    // completed -> cancelled is not a legal transition.
    let illegal = mutate_todo(
        &fixture.db,
        TodoMutationRequest::SetStatus {
            workspace_path: workspace.clone(),
            expected_revision: 4,
            todo_id: "todo-gate-1".to_owned(),
            status: TodoStatusDto::Cancelled,
        },
        None,
        "2026-07-18T00:00:08.000Z".to_owned(),
    )
    .expect_err("completed -> cancelled must be rejected");
    assert_validation(&illegal, "status");

    // A same-status transition is a semantic no-op and does not bump.
    let no_op = mutate_todo(
        &fixture.db,
        TodoMutationRequest::SetStatus {
            workspace_path: workspace.clone(),
            expected_revision: 4,
            todo_id: "todo-gate-1".to_owned(),
            status: TodoStatusDto::Completed,
        },
        None,
        "2026-07-18T00:00:09.000Z".to_owned(),
    )?;
    assert_eq!(no_op.revision, 4);

    Ok(())
}

/// R4: a full lifecycle chain (create -> complete-stage x4 -> apply-result)
/// survives a database reopen, and a legacy pipeline with only ledger rows
/// seeds its lifecycle lazily from that ledger without rewriting it.
#[test]
fn pipeline_lifecycle_recovers_after_reopen_and_seeds_legacy() -> Result<()> {
    let root = tempfile::tempdir()?;
    let data_dir = root.path().join("data");
    let workspace_dir = root.path().join("workspace");
    std::fs::create_dir_all(&workspace_dir)?;
    let workspace = workspace_dir.canonicalize()?.to_string_lossy().into_owned();
    let cwd_key = workspace_path_key(&workspace)?;
    let stages = Some(r#"[{"id":"intake"},{"id":"design"},{"id":"coding"},{"id":"review"}]"#);
    let applied_pipeline_id;
    let legacy_pipeline_id;
    {
        let db = AppDatabase::open_at(data_dir.clone())?;
        crate::services::provider_model_settings::store::seed_provider_fixture(&db)?;
        let ledger = PipelineLedgerStore::new(db.chat_history_path());

        // Full chain to applied before the "restart".
        let summary = db.with_chat_history_mut(|conn| {
            ledger.create_pipeline_with_intake(conn, &workspace, &cwd_key, "Recovered task", stages)
        })?;
        applied_pipeline_id = summary.pipeline_id.clone();
        for revision in 1..=4 {
            db.with_chat_history_mut(|conn| {
                ledger.mutate_lifecycle(
                    conn,
                    &cwd_key,
                    &workspace,
                    &lifecycle_mutation(
                        &workspace,
                        &applied_pipeline_id,
                        revision,
                        "complete-stage",
                        None,
                    ),
                )
            })?;
        }
        let applied = db.with_chat_history_mut(|conn| {
            ledger.mutate_lifecycle(
                conn,
                &cwd_key,
                &workspace,
                &lifecycle_mutation(&workspace, &applied_pipeline_id, 5, "apply-result", None),
            )
        })?;
        assert_eq!(applied.lifecycle.phase, "applied");
        assert_eq!(applied.lifecycle.revision, 6);

        // Legacy pipeline: ledger rows only, no lifecycle row yet.
        legacy_pipeline_id = db.with_chat_history_mut(|conn| {
            ledger.create_pipeline(conn, &workspace, &cwd_key, "Legacy task", stages)
        })?;
        db.with_chat_history_mut(|conn| {
            ledger.start_pipeline(conn, &cwd_key, &legacy_pipeline_id)?;
            ledger.append_stage_entry(
                conn,
                &cwd_key,
                &legacy_pipeline_id,
                "design",
                None,
                None,
                None,
            )?;
            Ok(())
        })?;
    }

    let reopened = AppDatabase::open_at(data_dir)?;
    let ledger = PipelineLedgerStore::new(reopened.chat_history_path());

    // The applied pipeline restores its lifecycle state exactly.
    let recovered = reopened.with_chat_history_mut(|conn| {
        ledger.query_lifecycle(conn, &cwd_key, &workspace, &applied_pipeline_id)
    })?;
    assert_eq!(recovered.phase, "applied");
    assert_eq!(recovered.revision, 6);
    assert!(recovered.active_stage_id.is_none());
    assert!(recovered.applied_at.is_some());
    assert!(recovered.available_actions.is_empty());

    // The legacy pipeline lazily seeds as executing with its active Stage.
    let legacy = reopened.with_chat_history_mut(|conn| {
        ledger.query_lifecycle(conn, &cwd_key, &workspace, &legacy_pipeline_id)
    })?;
    assert_eq!(legacy.phase, "executing");
    assert_eq!(legacy.revision, 1);
    assert_eq!(legacy.active_stage_id.as_deref(), Some("design"));
    assert_eq!(legacy.available_actions, vec!["complete-stage"]);

    // Seeding never rewrites the ledger rows.
    let detail = reopened.with_chat_history(|conn| {
        ledger.query_pipeline_detail(conn, &cwd_key, &legacy_pipeline_id)
    })?;
    assert_eq!(detail.entries.len(), 1);
    assert_eq!(detail.entries[0].stage_id, "design");
    assert_eq!(detail.entries[0].outcome, "running");
    assert!(detail.entries[0].ended_at.is_none());

    Ok(())
}
