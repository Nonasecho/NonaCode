# Database Guidelines

## Scenario: SQLite Foundation

### 1. Scope / Trigger

- Trigger: product persistence was introduced for chat history, Memory index, and Pipeline Ledger.
- Backend storage is local SQLite through `rusqlite`.
- Migrations use `rusqlite_migration` and SQLite `PRAGMA user_version`.

### 2. Signatures

- `AppDatabase::open() -> anyhow::Result<AppDatabase>`
- `AppDatabase::data_dir(&self) -> &Path`
- `AppDatabase::chat_history_path(&self) -> &Path`
- `AppDatabase::memory_index_path(&self) -> &Path`
- `AppDatabase::with_chat_history<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T>`
- `AppDatabase::with_chat_history_mut<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T>`
- `AppDatabase::with_memory_index<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T>`
- `AppDatabase::with_memory_index_mut<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T>) -> Result<T>`
- `chat_history_migrations() -> Migrations<'static>`
- `memory_migrations() -> Migrations<'static>`

### 3. Contracts

- Data root: `~/.nonacode/`.
- Chat history database: `~/.nonacode/chat-history.sqlite3`.
- Memory index database: `~/.nonacode/memory/memory-index.sqlite3`.
- Connections must enable:
  - `PRAGMA foreign_keys = ON`
  - `PRAGMA journal_mode = WAL`
  - `PRAGMA synchronous = NORMAL`
  - 5 second busy timeout
- Content vs index rule: message bodies and Memory Markdown bodies are the truth source; FTS tables are derived and rebuildable.
- Chat migrations currently advance `user_version` to `11`; memory migrations advance it to `3`.

### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Home directory cannot be resolved | `AppDatabase::open()` returns an `anyhow` error |
| Data directory cannot be created | `AppDatabase::open()` returns an error with the target path |
| SQLite file cannot be opened | `AppDatabase::open()` returns an error with the database path |
| Migration fails | Startup returns a migration-context error; the app currently panics during startup |
| Mutex is poisoned | `with_*` returns an error naming the poisoned database lock |

### 5. Good/Base/Bad Cases

- Good: add `012_new_table.sql`, append it in `chat_history_migrations()`, and add a migration test assertion.
- Base: add a read-only query in a service using `AppDatabase::with_chat_history`.
- Bad: open `Connection::open("some-file.sqlite3")` inside a command or service, bypassing `AppDatabase` PRAGMAs and migrations.

### 6. Tests Required

- Migration tests must run against `Connection::open_in_memory()`.
- Assert expected `PRAGMA user_version`.
- Assert key tables or virtual tables exist through `sqlite_master`.
- For history schema, assert `role = 'user'` works with `chatHistoryMessageFts`.
- For Record-layer contracts, assert `chatHistorySegment` cascades on conversation deletion and `subagentRun` allows orphan `parent_conversation_id`.

### 7. Wrong vs Correct

#### Wrong

```rust
let conn = rusqlite::Connection::open("chat-history.sqlite3")?;
```

This skips the project data directory, WAL/foreign key PRAGMAs, and migrations.

#### Correct

```rust
state.db.with_chat_history(|conn| {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    Ok(version)
})
```

Use the managed connection and keep query ownership inside commands/services.

## Scenario: Pipeline Ledger CRUD and IPC

### 1. Scope / Trigger

- Trigger: Pipeline Ledger is now writable from the UI through Tauri IPC and persisted in `chat-history.sqlite3`.
- The ledger groups staged workflow events by `pipeline_id` and references `subagentRun` by pointer only.

### 2. Signatures

- Store:
  - `PipelineLedgerStore::create_pipeline(&self, &mut Connection, cwd, task_summary, stages_snapshot_json) -> Result<String>`
  - `PipelineLedgerStore::start_pipeline(&self, &mut Connection, pipeline_id) -> Result<()>`
  - `PipelineLedgerStore::append_stage_entry(&self, &mut Connection, pipeline_id, stage_id, subagent_run_id, provider_id, model) -> Result<i64>`
  - `PipelineLedgerStore::finish_stage_entry(&self, &mut Connection, entry_id, outcome, summary) -> Result<()>`
  - `PipelineLedgerStore::finish_pipeline(&self, &mut Connection, pipeline_id, final_status) -> Result<()>`
  - `PipelineLedgerStore::increment_retry(&self, &mut Connection, pipeline_id, stage_id) -> Result<i64>`
  - `PipelineLedgerStore::query_active_pipelines(&self, &Connection, cwd: Option<&str>) -> Result<Vec<PipelineSummary>>`
  - `PipelineLedgerStore::query_pipeline_detail(&self, &Connection, pipeline_id) -> Result<PipelineDetail>`
- IPC command names:
  - `create_pipeline`
  - `start_pipeline`
  - `append_stage_entry`
  - `finish_stage_entry`
  - `finish_pipeline`
  - `increment_retry`
  - `query_active_pipelines`
  - `query_pipeline_detail`

### 3. Contracts

- `create_pipeline` request:
  - `cwd: String` non-empty
  - `taskSummary: String` non-empty
  - `stagesSnapshotJson?: String` optional, but if present must parse as JSON
- `create_pipeline` response: `String` UUID v4 `pipeline_id`; row starts with `pipeline_status = "created"`.
- `append_stage_entry` request:
  - `pipelineId: String` existing non-terminal pipeline
  - `stageId: String` non-empty
  - `subagentRunId?: String`, `providerId?: String`, `model?: String`
- `append_stage_entry` response: integer entry id; stage starts with `outcome = "running"` and pipeline becomes `running`.
- `query_active_pipelines` accepts optional `cwd`; a non-empty value scopes results to that exact workspace path, while omitted/blank keeps the global active view.
- Its response fields mirror `PipelineSummary` and include only `created`, `dispatched`, or `running` rows, ordered newest first.
- Frontend command arguments use Tauri's camelCase argument names for Rust snake_case parameters.

### 4. Validation & Error Matrix

| Condition | Behavior |
|---|---|
| Empty `cwd`, `task_summary`, `pipeline_id`, or `stage_id` | Command returns `Err(String)` naming the invalid field |
| Invalid `stages_snapshot_json` | Command returns `Err(String)` explaining JSON is required |
| Missing pipeline | Command returns `Err(String)` with the missing `pipeline_id` |
| Appending to completed/failed/cancelled pipeline | Command returns `Err(String)` saying the pipeline is terminal |
| Invalid final pipeline status | Command returns `Err(String)` listing `completed`, `failed`, `cancelled` |
| Invalid finished stage outcome | Command returns `Err(String)` listing `completed`, `failed`, `rejected` |

### 5. Good/Base/Bad Cases

- Good: UI creates a pipeline, starts it, appends an `intake` stage, then refreshes `query_active_pipelines`.
- Base: query active pipelines on an empty database and return `[]`.
- Bad: open a second SQLite connection inside the command; this bypasses `AppDatabase` locking and PRAGMAs.

### 6. Tests Required

- Store lifecycle test: create -> start -> append -> increment retry -> finish stage -> detail query -> finish pipeline.
- Active query test: completed pipelines disappear from `query_active_pipelines`.
- Workspace filter test: two active pipelines with different `cwd` values remain isolated when a workspace filter is provided.
- Validation test: empty summary and invalid final status return actionable errors.

### 7. Wrong vs Correct

#### Wrong

```rust
let conn = rusqlite::Connection::open(store.database_path())?;
store.append_stage_entry(&mut conn, id, stage, None, None, None)?;
```

This bypasses the app-managed connection and can drift from startup migration/PRAGMA behavior.

#### Correct

```rust
state.db.with_chat_history_mut(|conn| {
    state
        .ledger_store
        .append_stage_entry(conn, id, stage, None, None, None)
})
```

Commands and services use the managed connection; multi-statement writes stay inside store-level transactions.
