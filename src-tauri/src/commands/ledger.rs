use std::sync::MutexGuard;

use tauri::State;

use super::error::{CommandError, CommandResult};
use crate::{
    services::{
        ledger::store::{
            MutatePipelineLifecycleRequest, PipelineDetail, PipelineLifecycleMutationResultDto,
            PipelineLifecycleSnapshotDto, PipelineSummary, QueryPipelineLifecycleRequest,
        },
        workspace::path::workspace_path_key,
    },
    AppState,
};

#[tauri::command]
pub fn create_pipeline(
    state: State<'_, AppState>,
    expected_workspace_path: String,
    task_summary: String,
    stages_snapshot_json: Option<String>,
) -> CommandResult<String> {
    let _workspace_guard = lock_workspace(&state, "create_pipeline")?;
    let workspace = resolve_active_workspace_scope(&state, "create_pipeline")?;
    validate_workspace_argument(
        "create_pipeline",
        "expected_workspace_path",
        Some(&expected_workspace_path),
        &workspace.cwd_key,
    )?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.create_pipeline(
            conn,
            &workspace.path,
            &workspace.cwd_key,
            &task_summary,
            stages_snapshot_json.as_deref(),
        )
    })
    .map_err(|error| CommandError::from_anyhow("create_pipeline", error))
}

#[tauri::command]
pub fn create_pipeline_with_intake(
    state: State<'_, AppState>,
    expected_workspace_path: String,
    task_summary: String,
    stages_snapshot_json: Option<String>,
) -> CommandResult<PipelineSummary> {
    let _workspace_guard = lock_workspace(&state, "create_pipeline_with_intake")?;
    let workspace = resolve_active_workspace_scope(&state, "create_pipeline_with_intake")?;
    validate_workspace_argument(
        "create_pipeline_with_intake",
        "expected_workspace_path",
        Some(&expected_workspace_path),
        &workspace.cwd_key,
    )?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state.ledger_store.create_pipeline_with_intake(
                conn,
                &workspace.path,
                &workspace.cwd_key,
                &task_summary,
                stages_snapshot_json.as_deref(),
            )
        })
        .map_err(|error| CommandError::from_anyhow("create_pipeline_with_intake", error))
}

#[tauri::command]
pub fn start_pipeline(state: State<'_, AppState>, pipeline_id: String) -> CommandResult<()> {
    let _workspace_guard = lock_workspace(&state, "start_pipeline")?;
    let workspace = resolve_active_workspace_scope(&state, "start_pipeline")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| store.start_pipeline(conn, &workspace.cwd_key, &pipeline_id))
        .map_err(|error| CommandError::from_anyhow("start_pipeline", error))
}

#[tauri::command]
pub fn append_stage_entry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
    subagent_run_id: Option<String>,
    provider_id: Option<String>,
    model: Option<String>,
) -> CommandResult<i64> {
    let _workspace_guard = lock_workspace(&state, "append_stage_entry")?;
    let workspace = resolve_active_workspace_scope(&state, "append_stage_entry")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.append_stage_entry(
            conn,
            &workspace.cwd_key,
            &pipeline_id,
            &stage_id,
            subagent_run_id.as_deref(),
            provider_id.as_deref(),
            model.as_deref(),
        )
    })
    .map_err(|error| CommandError::from_anyhow("append_stage_entry", error))
}

#[tauri::command]
pub fn finish_stage_entry(
    state: State<'_, AppState>,
    entry_id: i64,
    outcome: String,
    summary: Option<String>,
) -> CommandResult<()> {
    let _workspace_guard = lock_workspace(&state, "finish_stage_entry")?;
    let workspace = resolve_active_workspace_scope(&state, "finish_stage_entry")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.finish_stage_entry(
            conn,
            &workspace.cwd_key,
            entry_id,
            &outcome,
            summary.as_deref(),
        )
    })
    .map_err(|error| CommandError::from_anyhow("finish_stage_entry", error))
}

#[tauri::command]
pub fn finish_pipeline(
    state: State<'_, AppState>,
    pipeline_id: String,
    final_status: String,
) -> CommandResult<()> {
    let _workspace_guard = lock_workspace(&state, "finish_pipeline")?;
    let workspace = resolve_active_workspace_scope(&state, "finish_pipeline")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.finish_pipeline(conn, &workspace.cwd_key, &pipeline_id, &final_status)
    })
    .map_err(|error| CommandError::from_anyhow("finish_pipeline", error))
}

#[tauri::command]
pub fn increment_retry(
    state: State<'_, AppState>,
    pipeline_id: String,
    stage_id: String,
) -> CommandResult<i64> {
    let _workspace_guard = lock_workspace(&state, "increment_retry")?;
    let workspace = resolve_active_workspace_scope(&state, "increment_retry")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history_mut(|conn| {
        store.increment_retry(conn, &workspace.cwd_key, &pipeline_id, &stage_id)
    })
    .map_err(|error| CommandError::from_anyhow("increment_retry", error))
}

#[tauri::command]
pub fn query_active_pipelines(
    state: State<'_, AppState>,
    cwd: Option<String>,
) -> CommandResult<Vec<PipelineSummary>> {
    let _workspace_guard = lock_workspace(&state, "query_active_pipelines")?;
    let workspace = resolve_active_workspace_scope(&state, "query_active_pipelines")?;
    validate_workspace_argument(
        "query_active_pipelines",
        "cwd",
        cwd.as_deref(),
        &workspace.cwd_key,
    )?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_active_pipelines(conn, &workspace.cwd_key))
        .map_err(|error| CommandError::from_anyhow("query_active_pipelines", error))
}

#[tauri::command]
pub fn query_pipeline_detail(
    state: State<'_, AppState>,
    pipeline_id: String,
) -> CommandResult<PipelineDetail> {
    if pipeline_id.trim().is_empty() {
        return Err(CommandError::validation(
            "query_pipeline_detail",
            "pipeline_id",
        ));
    }
    let _workspace_guard = lock_workspace(&state, "query_pipeline_detail")?;
    let workspace = resolve_active_workspace_scope(&state, "query_pipeline_detail")?;
    let db = &state.db;
    let store = &state.ledger_store;
    db.with_chat_history(|conn| store.query_pipeline_detail(conn, &workspace.cwd_key, &pipeline_id))
        .map_err(|error| CommandError::from_anyhow("query_pipeline_detail", error))
}

/// Loads (lazily seeding the initial phase from the ledger on first access)
/// the lifecycle snapshot for one pipeline (Task 6.4.1).
#[tauri::command]
pub fn query_pipeline_lifecycle(
    input: QueryPipelineLifecycleRequest,
    state: State<'_, AppState>,
) -> CommandResult<PipelineLifecycleSnapshotDto> {
    let _workspace_guard = lock_workspace(&state, "query_pipeline_lifecycle")?;
    let workspace = resolve_active_workspace_scope(&state, "query_pipeline_lifecycle")?;
    validate_workspace_argument(
        "query_pipeline_lifecycle",
        "workspacePath",
        Some(&input.workspace_path),
        &workspace.cwd_key,
    )?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state.ledger_store.query_lifecycle(
                conn,
                &workspace.cwd_key,
                &input.workspace_path,
                &input.pipeline_id,
            )
        })
        .map_err(|error| CommandError::from_anyhow("query_pipeline_lifecycle", error))
}

/// Applies one lifecycle action (complete-stage / reject-review / retry-stage /
/// apply-result) atomically with its ledger mutations (Task 6.4.1).
#[tauri::command]
pub fn mutate_pipeline_lifecycle(
    input: MutatePipelineLifecycleRequest,
    state: State<'_, AppState>,
) -> CommandResult<PipelineLifecycleMutationResultDto> {
    let _workspace_guard = lock_workspace(&state, "mutate_pipeline_lifecycle")?;
    let workspace = resolve_active_workspace_scope(&state, "mutate_pipeline_lifecycle")?;
    validate_workspace_argument(
        "mutate_pipeline_lifecycle",
        "workspacePath",
        Some(&input.workspace_path),
        &workspace.cwd_key,
    )?;
    state
        .db
        .with_chat_history_mut(|conn| {
            state.ledger_store.mutate_lifecycle(
                conn,
                &workspace.cwd_key,
                &input.workspace_path,
                &input,
            )
        })
        .map_err(|error| CommandError::from_anyhow("mutate_pipeline_lifecycle", error))
}

struct ActiveWorkspaceScope {
    path: String,
    cwd_key: String,
}

fn lock_workspace<'a>(
    state: &'a State<'_, AppState>,
    operation: &'static str,
) -> CommandResult<MutexGuard<'a, ()>> {
    state
        .workspace_guard
        .lock()
        .map_err(|_| CommandError::conflict(operation, "workspace_lock"))
}

fn resolve_active_workspace_scope(
    state: &State<'_, AppState>,
    operation: &'static str,
) -> CommandResult<ActiveWorkspaceScope> {
    let workspace = state
        .workspace_store
        .resolve_active_workspace(&state.db)
        .map_err(|error| CommandError::from_anyhow(operation, error))?;
    let cwd_key =
        workspace_path_key(&workspace.path).map_err(|_| CommandError::internal(operation))?;
    Ok(ActiveWorkspaceScope {
        path: workspace.path,
        cwd_key,
    })
}

fn validate_workspace_argument(
    operation: &'static str,
    field: &'static str,
    requested_path: Option<&str>,
    active_cwd_key: &str,
) -> CommandResult<()> {
    let requested_path = requested_path
        .filter(|path| !path.trim().is_empty())
        .ok_or_else(|| CommandError::validation(operation, field))?;
    let requested_key = workspace_path_key(requested_path)
        .map_err(|_| CommandError::validation(operation, field))?;
    if requested_key != active_cwd_key {
        return Err(CommandError::conflict(operation, "active_workspace"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::to_value;

    use super::validate_workspace_argument;
    use crate::services::workspace::path::workspace_path_key;

    #[test]
    fn workspace_arguments_are_required_and_must_match_the_active_scope() -> anyhow::Result<()> {
        let active_path = std::env::temp_dir()
            .join("nonacode-ledger-command-tests")
            .join("active")
            .to_string_lossy()
            .into_owned();
        let other_path = std::env::temp_dir()
            .join("nonacode-ledger-command-tests")
            .join("other")
            .to_string_lossy()
            .into_owned();
        let active_key = workspace_path_key(&active_path)?;

        assert!(validate_workspace_argument(
            "query_active_pipelines",
            "cwd",
            Some(&active_path),
            &active_key,
        )
        .is_ok());

        let missing =
            validate_workspace_argument("query_active_pipelines", "cwd", None, &active_key)
                .expect_err("missing cwd must fail closed");
        assert_eq!(to_value(missing)?["code"], "VALIDATION_ERROR");

        let mismatched = validate_workspace_argument(
            "query_active_pipelines",
            "cwd",
            Some(&other_path),
            &active_key,
        )
        .expect_err("mismatched cwd must fail closed");
        assert_eq!(to_value(mismatched)?["code"], "CONFLICT");
        Ok(())
    }
}
