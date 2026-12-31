mod commands;
mod db;
mod model_protocol_catalog;
mod services;

use anyhow::{Context, Result};
use std::{sync::Mutex, time::Duration};

use commands::{
    agent_settings, app_settings, chat_composer, chat_context, chat_streaming, chat_turn_queue,
    claw_hub, conversation, cron_run, cron_task, execution_coordination, execution_policy,
    health_check, history_search, keystore, ledger, mcp_hub, mcp_server, memory, memory_organizer,
    provider_model_settings, scm, skill_library, stage_workflow, system_tools, terminal_jobs,
    transcript, tunnel, workspace, workspace_files,
};
use db::AppDatabase;
use services::{
    agent_settings::store::AgentSettingsStore,
    app_settings::store::AppSettingsStore,
    chat_composer::ChatComposerStore,
    chat_context::ChatContextStore,
    chat_streaming::ChatStreamingStore,
    chat_turn_queue::ChatTurnQueueStore,
    claw_hub::store::ClawHubStore,
    conversation::store::ConversationCatalogStore,
    cron_run::store::CronRunStore,
    cron_task::store::CronTaskStore,
    execution_coordination::store::ExecutionCoordinationStore,
    execution_policy::store::ExecutionPolicyStore,
    history_search::store::HistorySearchStore,
    ledger::store::PipelineLedgerStore,
    lifecycle::{LifecycleSupervisor, SupervisorConfig},
    mcp_hub::store::McpHubStore,
    mcp_server::store::McpServerStore,
    memory::store::MemoryStore,
    memory_organizer::store::MemoryOrganizerStore,
    provider_model_settings::store::ProviderModelSettingsStore,
    scm::GitReviewStore,
    scm::ScmStore,
    skill_library::store::SkillLibraryStore,
    stage_workflow::store::StageWorkflowStore,
    system_tools::store::SystemToolsStore,
    terminal_jobs::store::TerminalJobsStore,
    tool_catalog::ToolCatalogStore,
    transcript::store::ChatTranscriptStore,
    tunnel::store::TunnelStore,
    workspace::store::WorkspaceStore,
    workspace_files::store::WorkspaceFileStore,
};
use tauri::Manager;
use tracing_subscriber::EnvFilter;

/// Cooperative shutdown budget for supervised operations at app exit.
const SUPERVISOR_SHUTDOWN_DEADLINE: Duration = Duration::from_secs(5);

#[derive(Debug)]
pub struct AppState {
    pub db: AppDatabase,
    pub memory_store: MemoryStore,
    pub ledger_store: PipelineLedgerStore,
    pub conversation_store: ConversationCatalogStore,
    pub transcript_store: ChatTranscriptStore,
    pub history_search_store: HistorySearchStore,
    pub workspace_store: WorkspaceStore,
    pub workspace_file_store: WorkspaceFileStore,
    pub provider_model_settings_store: ProviderModelSettingsStore,
    pub agent_settings_store: AgentSettingsStore,
    pub app_settings_store: AppSettingsStore,
    pub memory_organizer_store: MemoryOrganizerStore,
    pub skill_library_store: SkillLibraryStore,
    pub stage_workflow_store: StageWorkflowStore,
    pub execution_policy_store: ExecutionPolicyStore,
    pub execution_coordination_store: ExecutionCoordinationStore,
    pub cron_task_store: CronTaskStore,
    pub cron_run_store: CronRunStore,
    pub mcp_hub_store: McpHubStore,
    pub mcp_server_store: McpServerStore,
    pub scm_store: ScmStore,
    pub git_review_store: GitReviewStore,
    pub chat_composer_store: ChatComposerStore,
    pub chat_turn_queue_store: ChatTurnQueueStore,
    pub chat_streaming_store: ChatStreamingStore,
    pub chat_context_store: ChatContextStore,
    pub claw_hub_store: ClawHubStore,
    pub terminal_jobs_store: TerminalJobsStore,
    pub tunnel_store: TunnelStore,
    pub system_tools_store: SystemToolsStore,
    pub workspace_guard: Mutex<()>,
    pub supervisor: LifecycleSupervisor,
}

impl AppState {
    /// Builds every store in dependency order.
    ///
    /// The order used to be enforced by comments inside `run()`: chat streaming
    /// needs the lifecycle supervisor and the tool catalog, the catalog needs the
    /// Skill, MCP Server and system-tools stores before it can be assembled, the
    /// system-tools store has to exist before both, and the recovery passes have to
    /// run before any command is served. Collecting them here keeps that ordering
    /// in one place and makes the whole wiring exercisable without a Tauri app
    /// handle.
    pub fn bootstrap(db: AppDatabase) -> Result<Self> {
        let memory_store = MemoryStore::new(db.data_dir());
        memory_store
            .initialize(&db)
            .context("failed to initialize the Memory store")?;

        let ledger_store = PipelineLedgerStore::new(db.chat_history_path());
        let conversation_store = ConversationCatalogStore::new(db.chat_history_path());
        let transcript_store = ChatTranscriptStore::new(db.chat_history_path());
        let history_search_store = HistorySearchStore::new(db.chat_history_read_handle());
        let workspace_store = WorkspaceStore::new(db.data_dir());
        let workspace_file_store = WorkspaceFileStore::new();
        let provider_model_settings_store = ProviderModelSettingsStore::new();
        let agent_settings_store = AgentSettingsStore::new();
        let app_settings_store = AppSettingsStore::new();
        let memory_organizer_store = MemoryOrganizerStore::new();
        let skill_library_store = SkillLibraryStore::new(db.data_dir());
        let stage_workflow_store = StageWorkflowStore::new();
        let execution_policy_store = ExecutionPolicyStore::new();
        let execution_coordination_store = ExecutionCoordinationStore::new();
        let cron_task_store = CronTaskStore::new();
        let cron_run_store = CronRunStore::new();
        let mcp_hub_store = McpHubStore::new();
        let mcp_server_store = McpServerStore::new();
        let scm_store = ScmStore::new();
        let git_review_store = GitReviewStore::new();
        let chat_composer_store = ChatComposerStore::new();
        let chat_turn_queue_store = ChatTurnQueueStore::new();

        // Recovery runs before anything can serve a request: in-flight queue and
        // context turns are re-armed, and orphaned tool approvals from a previous
        // process are downgraded (1.5) — the history survives, but no executor
        // exists to answer the gate after a restart, so those messages become
        // `stopped` instead of hanging forever.
        ChatTurnQueueStore::recover_in_flight(&db)
            .context("failed to recover the chat turn queue")?;
        ChatContextStore::recover_in_flight(&db).context("failed to recover chat context")?;
        ChatStreamingStore::recover_orphaned_approvals(&db)
            .context("failed to recover orphaned tool approvals")?;

        workspace_store
            .initialize(&db)
            .context("failed to initialize workspaces")?;
        skill_library_store
            .initialize()
            .context("failed to initialize the Skill catalog")?;

        let supervisor = LifecycleSupervisor::new(SupervisorConfig::default());
        let system_tools_store = SystemToolsStore::new();
        // The tool catalog aggregates the three source stores per workspace
        // (1.1b) and is shared with chat streaming by value: the source stores
        // are cheap handles and the catalog cache lives behind an Arc in the
        // inner store. The system-tools store is built here (before chat
        // streaming) so it can be shared with the aggregate.
        let tool_catalog_store = ToolCatalogStore::new(
            skill_library_store.clone(),
            mcp_server_store.clone(),
            system_tools_store.clone(),
        );
        let chat_streaming_store =
            ChatStreamingStore::new_with_tool_catalog(supervisor.clone(), tool_catalog_store);
        let chat_context_store = ChatContextStore::new(supervisor.clone());
        let claw_hub_store = ClawHubStore::new();
        let terminal_jobs_store = TerminalJobsStore::new();
        let tunnel_store = TunnelStore::new();

        Ok(Self {
            db,
            memory_store,
            ledger_store,
            conversation_store,
            transcript_store,
            history_search_store,
            workspace_store,
            workspace_file_store,
            provider_model_settings_store,
            agent_settings_store,
            app_settings_store,
            memory_organizer_store,
            skill_library_store,
            stage_workflow_store,
            execution_policy_store,
            execution_coordination_store,
            cron_task_store,
            cron_run_store,
            mcp_hub_store,
            mcp_server_store,
            scm_store,
            git_review_store,
            chat_composer_store,
            chat_turn_queue_store,
            chat_streaming_store,
            chat_context_store,
            claw_hub_store,
            terminal_jobs_store,
            tunnel_store,
            system_tools_store,
            workspace_guard: Mutex::new(()),
            supervisor,
        })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if services::cli_harness::collab_mcp::maybe_run_from_env() {
        return;
    }
    if services::cli_harness::remote_daemon::maybe_run_from_env() {
        return;
    }

    init_tracing();

    let db = AppDatabase::open().unwrap_or_else(|err| {
        panic!("failed to initialize NonaCode database: {err:#}");
    });
    let state = AppState::bootstrap(db).unwrap_or_else(|err| {
        panic!("failed to bootstrap NonaCode services: {err:#}");
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            health_check,
            ledger::create_pipeline,
            ledger::create_pipeline_with_intake,
            ledger::start_pipeline,
            ledger::append_stage_entry,
            ledger::finish_stage_entry,
            ledger::finish_pipeline,
            ledger::increment_retry,
            ledger::query_active_pipelines,
            ledger::query_pipeline_detail,
            ledger::query_pipeline_lifecycle,
            ledger::mutate_pipeline_lifecycle,
            workspace::list_workspace_projects,
            workspace::add_workspace_project,
            workspace::set_active_workspace_project,
            workspace::remove_workspace_project,
            workspace::refresh_workspace_projects,
            conversation::conversation_list,
            conversation::conversation_select,
            conversation::conversation_create,
            conversation::conversation_rename,
            conversation::conversation_delete,
            conversation::conversation_set_pinned,
            conversation::conversation_set_shared,
            conversation::conversation_git_binding_get,
            conversation::conversation_worktree_provision,
            conversation::conversation_worktree_release,
            conversation::conversation_worktree_merge,
            conversation::conversation_reset_cli_session,
            transcript::chat_transcript_list_messages,
            history_search::history_search_search,
            history_search::history_search_load_segment,
            keystore::provider_set_credential,
            keystore::provider_clear_credential,
            provider_model_settings::provider_model_settings_load,
            provider_model_settings::provider_model_settings_mutate,
            provider_model_settings::provider_model_settings_discover_models,
            provider_model_settings::provider_model_settings_suggest_model_protocol,
            provider_model_settings::provider_model_settings_preview_import,
            provider_model_settings::provider_model_settings_apply_import,
            provider_model_settings::provider_model_settings_detect_cli_agents,
            provider_model_settings::provider_model_settings_probe_remote_daemon,
            app_settings::app_settings_load,
            app_settings::mutate_settings,
            app_settings::app_update_load,
            app_settings::check_for_updates,
            app_settings::download_update,
            agent_settings::agent_catalog_load,
            agent_settings::agent_catalog_mutate,
            agent_settings::delegation_test,
            skill_library::skill_library_load,
            skill_library::skill_library_set_enablement,
            skill_library::skill_library_load_preview,
            skill_library::skill_library_import_skill,
            skill_library::skill_library_create_skill,
            skill_library::skill_library_validate_skill,
            skill_library::skill_library_package_skill,
            skill_library::skill_library_delete_skill,
            stage_workflow::stage_workflow_load,
            stage_workflow::stage_workflow_mutate,
            stage_workflow::stage_workflow_restore_defaults,
            execution_policy::execution_policy_load,
            execution_policy::execution_policy_update_stage,
            execution_policy::execution_policy_restore_defaults,
            execution_coordination::execution_coordination_message_load,
            execution_coordination::execution_coordination_message_send,
            execution_coordination::execution_coordination_todo_load,
            execution_coordination::execution_coordination_todo_mutate,
            cron_task::cron_task_load,
            cron_task::cron_task_create,
            cron_task::cron_task_update,
            cron_task::cron_task_delete,
            cron_task::cron_task_enable,
            cron_task::cron_task_disable,
            cron_run::cron_run_load,
            cron_run::cron_run_run,
            cron_run::cron_run_retry,
            cron_run::cron_run_handoff,
            mcp_hub::mcp_hub_get_capabilities,
            mcp_hub::mcp_hub_browse,
            mcp_hub::mcp_hub_install,
            mcp_server::mcp_server_get_capabilities,
            mcp_server::mcp_server_load,
            mcp_server::mcp_server_create,
            mcp_server::mcp_server_update,
            mcp_server::mcp_server_delete,
            mcp_server::mcp_server_enable,
            mcp_server::mcp_server_disable,
            mcp_server::mcp_server_restart,
            mcp_server::mcp_server_test_connection,
            mcp_server::mcp_server_diagnose,
            mcp_server::mcp_server_list_tools,
            memory::memory_browse,
            memory::memory_read,
            memory::memory_create,
            memory::memory_update,
            memory::memory_delete,
            memory::memory_accept,
            memory_organizer::memory_organizer_list_models,
            memory_organizer::memory_organizer_read_settings,
            memory_organizer::memory_organizer_update_settings,
            memory_organizer::memory_organizer_read_quota,
            memory_organizer::memory_organizer_list_history,
            memory_organizer::memory_organizer_read_run,
            memory_organizer::memory_organizer_run_now,
            memory_organizer::memory_organizer_apply,
            memory_organizer::memory_organizer_clear_history,
            memory_organizer::memory_organizer_clear_memory,
            workspace_files::file_tree_load,
            workspace_files::file_tree_refresh,
            workspace_files::file_tree_create,
            workspace_files::file_tree_rename,
            workspace_files::file_tree_delete,
            workspace_files::workspace_document_load,
            workspace_files::workspace_document_save,
            scm::scm_load,
            scm::scm_history,
            scm::scm_remote_pull,
            scm::scm_remote_push,
            scm::git_review_diff,
            scm::git_review_review,
            scm::git_review_set_viewed,
            scm::git_review_discard_change,
            chat_composer::chat_composer_load_configuration,
            chat_composer::chat_composer_send_message,
            chat_composer::chat_composer_create_and_send_message,
            chat_composer::chat_composer_stage_clipboard_image,
            chat_streaming::chat_streaming_start,
            chat_streaming::chat_streaming_stop,
            chat_streaming::chat_streaming_retry,
            chat_streaming::chat_tool_approval_get_scope_state,
            chat_streaming::chat_tool_approval_follow,
            chat_streaming::chat_tool_approval_decide,
            chat_turn_queue::chat_turn_queue_list,
            chat_turn_queue::chat_turn_queue_enqueue,
            chat_turn_queue::chat_turn_queue_remove,
            chat_turn_queue::chat_turn_queue_pause,
            chat_turn_queue::chat_turn_queue_resume,
            chat_turn_queue::chat_turn_queue_claim_next,
            chat_turn_queue::chat_turn_queue_complete,
            chat_turn_queue::chat_turn_queue_block,
            claw_hub::claw_hub_get_capabilities,
            claw_hub::claw_hub_browse,
            claw_hub::claw_hub_load_detail,
            claw_hub::claw_hub_mutate,
            terminal_jobs::terminal_get_capabilities,
            terminal_jobs::terminal_load_sessions,
            terminal_jobs::terminal_create_session,
            terminal_jobs::terminal_submit_input,
            terminal_jobs::terminal_resize_session,
            terminal_jobs::terminal_stop_session,
            terminal_jobs::terminal_close_session,
            terminal_jobs::background_job_get_capabilities,
            terminal_jobs::background_job_load_jobs,
            terminal_jobs::background_job_start_job,
            terminal_jobs::background_job_stop_job,
            tunnel::tunnel_get_capabilities,
            tunnel::tunnel_load,
            tunnel::tunnel_create,
            tunnel::tunnel_stop,
            system_tools::system_tool_settings_load,
            system_tools::system_tool_settings_set_permission,
            system_tools::system_tool_settings_reset,
            system_tools::hook_settings_load,
            system_tools::hook_settings_set_enabled,
            system_tools::hook_settings_reset,
            chat_context::chat_context_get_scope_state,
            chat_context::chat_context_compact,
            chat_context::chat_context_follow_scope
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|err| panic!("error while running NonaCode: {err}"))
        .run(|app_handle, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                // Shutdown is idempotent; running it on both events guarantees
                // no supervised operation outlives the app.
                let supervisor = app_handle.state::<AppState>().supervisor.clone();
                tauri::async_runtime::block_on(supervisor.shutdown(SUPERVISOR_SHUTDOWN_DEADLINE));
            }
        });
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The startup wiring used to be untestable: it only existed inside `run()`,
    /// which needs a Tauri context. Moving it into `bootstrap` means the whole
    /// sequence — migrations, the three recovery passes, the two catalog
    /// initializations and the shared-handle assembly — runs against a temporary
    /// data directory here.
    #[test]
    fn bootstrap_wires_every_store_against_a_fresh_data_directory() {
        let data_dir = tempfile::tempdir().expect("create the temporary data directory");
        let db = AppDatabase::open_at(data_dir.path().to_path_buf()).expect("open the database");

        let state = AppState::bootstrap(db).expect("bootstrap the application state");

        assert_eq!(state.db.data_dir(), data_dir.path());
    }

    /// A restart must not need a clean directory: `bootstrap` is what the second
    /// run of the app executes, and its recovery and `initialize` passes have to be
    /// safe to repeat on a database that already holds a previous session.
    #[test]
    fn bootstrap_is_repeatable_on_an_existing_data_directory() {
        let data_dir = tempfile::tempdir().expect("create the temporary data directory");

        for attempt in 1..=2 {
            let db =
                AppDatabase::open_at(data_dir.path().to_path_buf()).expect("open the database");
            AppState::bootstrap(db)
                .unwrap_or_else(|err| panic!("bootstrap attempt {attempt} failed: {err:#}"));
        }
    }
}
