# Implement — Skill Delete Stage Binding Check (Task 2.3.3 P0)

执行顺序严格按下方 Step 1 → Step 8。每一步结束后提交一次(`task.py start` 后由我手动 commit,不依赖 hook)。所有改动须通过 `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` + `cargo test --lib`。

## Step 1 — `ACTIVE_PIPELINE_STATUSES` 改 `pub(crate)`

**文件**:`src-tauri/src/services/ledger/store.rs:11`

**改动**:
```rust
# 之前
const ACTIVE_PIPELINE_STATUSES: &[&str] = &["created", "dispatched", "running"];

# 之后
pub(crate) const ACTIVE_PIPELINE_STATUSES: &[&str] = &["created", "dispatched", "running"];
```

`TERMINAL_PIPELINE_STATUSES` 与 `ALL_PIPELINE_STATUSES` 暂不需要暴露,保持私有。

**验收**:`cargo check` 通过。

**Commit**:`refactor(ledger): expose ACTIVE_PIPELINE_STATUSES to sibling modules`

## Step 2 — 新建 `services/skill_library/bindings.rs`

**文件**(新):`src-tauri/src/services/skill_library/bindings.rs`

**内容**:照抄 design.md "引用查询实现" 节,即:

- `pub struct StageSkillBindingReference { workspace_path, stage_id, stage_label }` + `derive(Debug, Clone, PartialEq, Eq)` + `Display` impl(format `"{workspace_path} / {stage_id} ({stage_label})"`)。
- `pub fn find_active_skill_bindings(db: &AppDatabase, skill_id: &str) -> Result<Vec<StageSkillBindingReference>>`:
  - `db.with_chat_history(|conn| { ... })`。
  - SQL 动态拼接 `IN (?,?,?)` placeholder,数量 = `ACTIVE_PIPELINE_STATUSES.len()`。
  - `query_map` 拉 `(cwd, stages_snapshot_json: Option<String>)`。
  - `snapshot_json` 为 None → continue。
  - 调 `extract_skill_bindings(&json, skill_id)`:`Ok(stage_refs)` → push 进 `bindings`(每个 `{workspace_path: cwd.clone(), stage_id, stage_label}`);`Err(e)` → `tracing::warn!(target: "skill_library", skill_id, cwd = %cwd, error = %e, "skipping pipeline with corrupt stages_snapshot_json during skill binding check")`,继续。
- `pub fn format_skill_binding_error(bindings: &[StageSkillBindingReference]) -> Option<String>`:
  - 空 → `None`。
  - 否则 `Some("Skill is bound to Stage records: " + bindings.iter().map(|b| b.to_string()).collect::<Vec<_>>().join(", "))`。
- `fn extract_skill_bindings(json: &str, skill_id: &str) -> Result<Vec<(String, String)>>`:
  - `serde_json::from_str::<Value>(json)` 用 `anyhow::Context` 包错。
  - 取 `value.get("stages").and_then(Value::as_array).or_else(|| value.as_array())`;两者皆 None → `Err(anyhow!("stages_snapshot_json has no `stages` array and is not a bare array"))`。
  - 遍历 stages:`stage_id = stage.get("id").and_then(Value::as_str)`(None → continue),`stage_label = stage.get("label").and_then(Value::as_str).unwrap_or("")`,`skill_ids = stage.get("skillIds").and_then(Value::as_array)`(None → continue),若 `skill_ids.iter().any(|s| s.as_str() == Some(skill_id))` → push `(stage_id.to_string(), stage_label.to_string())`。

**imports**:`use anyhow::{Context, Result};`、`use rusqlite::types::Value as _;`(不需要)、`use serde_json::Value;`、`use crate::db::AppDatabase;`、`use crate::services::ledger::store::ACTIVE_PIPELINE_STATUSES;`。

**注意**:不要在文件顶端 `use rusqlite::params;`(本模块用 `query_map` + slice,不用 `params!`)。`status_params` 用 `.map(|s| *s as &dyn rusqlite::ToSql).collect::<Vec<_>>()`。

**验收**:`cargo check` 通过(此时 `bindings.rs` 还没被 `mod.rs` 注册,可能 warning → 用 Step 3 一起验收)。

**Commit**(与 Step 3 合并提交,避免中间态 broken):见 Step 3。

## Step 3 — `skill_library/mod.rs` 注册新模块

**文件**:`src-tauri/src/services/skill_library/mod.rs`

**改动**:
```rust
# 之前
pub mod store;

# 之后
pub(crate) mod bindings;
pub mod store;
```

`bindings` 选 `pub(crate)` 而非 `pub`,因为只供 `store.rs` 内部使用,不需对外暴露。

**验收**:`cargo check` + `cargo clippy --all-targets -- -D warnings`(此时新文件干净,未使用也算 warning,但 `find_active_skill_bindings` 等会在 Step 4 被使用,clippy 暂时通过 — 若报警则与 Step 4 一起提交)。

**Commit**(与 Step 2 合并):`feat(skill_library): add active-pipeline binding lookup for skill delete`

## Step 4 — `delete_skill` 集成

**文件**:`src-tauri/src/services/skill_library/store.rs:734-738`(即 `dependency` 检查之后,`fs::rename` 之前)

**改动**:在 `if catalog.projected.iter().any(... dependency ...) { return validation("dependency"); }` 之后,`let source = self.owned_skill_directory(...)` 之前,插入:

```rust
// Active-pipeline binding check (Task 2.3.3 P0): refuse to delete a
// Skill still referenced by a running Stage. Mirrors Mock
// `MockSkillLibraryService.deleteSkill` (src/services/MockSkillLibraryService.ts:171).
let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
    db,
    &input.skill_id,
)?;
if let Some(detail) =
    crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
{
    return Err(ServiceError::validation("skill", detail).into());
}
```

**注释决定**:此处加 2 行注释是因为 WHY 非显然(读者会问"为什么在 dependency 之后"——答:与 Mock 路径顺序一致,且 dependency 检查不需 DB IO 跨库,先做更便宜)。后续注释规约仍遵守"WHY only"。

**注意**:`ServiceError::validation` 的签名是 `validation(field: &'static str, detail: impl Into<String>)`,`"skill"` 是 `&'static str` literal 满足约束,`detail` 是 `String` 满足 `impl Into<String>`。

**验收**:`cargo check` + `cargo test --lib` — **现有测试必须全绿**(因为现有测试不 seed `pipeline_ledger` 行,`find_active_skill_bindings` 返回空,不阻塞)。重点跑 `delete_checks_stale_revisions_real_dependencies_and_protected_source` 与 `package_artifact_survives_delete_and_can_be_reimported`。

**Commit**:`feat(skill_library): block delete of skill bound to active pipeline stage`

## Step 5 — 测试 harness 扩展

**文件**:`src-tauri/src/services/skill_library/store.rs`(在 `impl Fixture` 内,位置紧邻 `delete_skill` helper,约 line 3144 之后)

**新增 helper**:
```rust
/// Inserts a `pipeline_ledger` row directly so tests can exercise the
/// active-pipeline Stage→Skill binding check without going through the
/// full PipelineLedger write path. Uses the chat-history DB.
fn seed_pipeline_ledger_row(
    &self,
    pipeline_id: &str,
    cwd: &str,
    status: &str,
    stages_snapshot_json: Option<&str>,
) -> Result<()> {
    self.db.with_chat_history_mut(|conn| {
        conn.execute(
            "INSERT INTO pipeline_ledger (pipeline_id, cwd, task_summary, pipeline_status, stages_snapshot_json, created_at, finished_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
            rusqlite::params![
                pipeline_id,
                cwd,
                "test pipeline",
                status,
                stages_snapshot_json,
                "2026-08-03T00:00:00Z",
            ],
        )?;
        Ok(())
    })
}
```

**说明**:
- 用 `with_chat_history_mut` 而非 `with_chat_history`,因为 INSERT 需要写。`AppDatabase::open_at` 已应用所有迁移(包括 `010_pipeline_ledger.sql`),表存在。
- `task_summary` 与 `created_at` 用占位值,本检查不读它们。
- `finished_at = NULL`,活跃 pipeline 也没设。
- 参数 `Option<&str>` 直接对应 schema 的 `stages_snapshot_json TEXT`(nullable)。

**验收**:`cargo check` + `cargo clippy`(未使用的 helper 会 warning → Step 6 立即用上)。

**Commit**(与 Step 6 合并):见 Step 6。

## Step 6 — 新增 4 个集成测试

**文件**:`src-tauri/src/services/skill_library/store.rs`,在 `delete_checks_stale_revisions_real_dependencies_and_protected_source` 测试之后(line 3801 之后)

**通用 setup snippet**(每个测试自己创建 fixture + skill):
```rust
let fixture = Fixture::new()?;
fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
let snapshot = fixture.load()?;
let target = skill(&snapshot, "deleteable-skill").clone();
```

### 测试 1: `delete_skill_rejects_when_active_pipeline_references_skill`

```rust
#[test]
fn delete_skill_rejects_when_active_pipeline_references_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-active-1",
        "/workspace/alpha",
        "running",
        Some(
            r#"{"revision":3,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let err = fixture
        .delete_skill(
            &target.id,
            snapshot.catalog_revision,
            target.revision,
        )
        .expect_err("active pipeline binding must block delete");
    assert_validation(err, "skill");

    // Skill still present in catalog + on disk.
    let after = fixture.load()?;
    assert!(
        after.skills.iter().any(|s| s.id == "deleteable-skill"),
        "skill must remain in catalog after blocked delete"
    );
    assert!(
        fixture.skills_dir().join("deleteable-skill/SKILL.md").is_file(),
        "skill source file must remain untouched"
    );

    // Bindings query returns the expected reference; verify directly too.
    let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
        &fixture.db,
        "deleteable-skill",
    )?;
    assert_eq!(bindings.len(), 1);
    let formatted = bindings[0].to_string();
    assert!(
        formatted.contains("/workspace/alpha"),
        "binding ref must mention workspace path: {formatted}"
    );
    assert!(
        formatted.contains("design"),
        "binding ref must mention stage id: {formatted}"
    );
    assert!(
        formatted.contains("Design"),
        "binding ref must mention stage label: {formatted}"
    );
    Ok(())
}
```

### 测试 2: `delete_skill_succeeds_when_only_terminal_pipeline_references_skill`

```rust
#[test]
fn delete_skill_succeeds_when_only_terminal_pipeline_references_skill() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-terminal-1",
        "/workspace/alpha",
        "completed",
        Some(
            r#"{"revision":1,"stages":[{"id":"design","enabled":true,"required":true,"label":"Design","description":"","preferredModelId":"","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let deleted = fixture.delete_skill(
        &target.id,
        snapshot.catalog_revision,
        target.revision,
    )?;
    assert_eq!(deleted.removed_skill_id, "deleteable-skill");
    assert!(!fixture.skills_dir().join("deleteable-skill").exists());
    Ok(())
}
```

### 测试 3: `delete_skill_lists_all_referencing_stages_across_pipelines`

```rust
#[test]
fn delete_skill_lists_all_referencing_stages_across_pipelines() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    fixture.seed_pipeline_ledger_row(
        "pipeline-active-A",
        "/workspace/alpha",
        "running",
        Some(
            r#"{"revision":1,"stages":[{"id":"design","label":"Design","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;
    fixture.seed_pipeline_ledger_row(
        "pipeline-active-B",
        "/workspace/beta",
        "dispatched",
        Some(
            r#"{"revision":1,"stages":[{"id":"review","label":"Review","skillIds":["deleteable-skill"]}]}"#,
        ),
    )?;

    let err = fixture
        .delete_skill(&target.id, snapshot.catalog_revision, target.revision)
        .expect_err("active bindings across pipelines must block delete");
    assert_validation(err, "skill");

    let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
        &fixture.db,
        "deleteable-skill",
    )?;
    assert_eq!(bindings.len(), 2);
    let detail = crate::services::skill_library::bindings::format_skill_binding_error(&bindings)
        .expect("non-empty bindings produce error detail");
    assert!(
        detail.starts_with("Skill is bound to Stage records: "),
        "prefix must match Mock parity: {detail}"
    );
    assert!(
        detail.contains("/workspace/alpha / design (Design)"),
        "alpha ref must appear: {detail}"
    );
    assert!(
        detail.contains("/workspace/beta / review (Review)"),
        "beta ref must appear: {detail}"
    );
    Ok(())
}
```

**注意**:SQL `IN (...)` 返回顺序无保证,因此用 `contains` 而非精确字符串比较。`format_skill_binding_error` 的输出顺序由 `bindings` vec 顺序决定,而 vec 顺序由 SQL 行顺序决定 — 不可预测。两个 `contains` 互相独立,顺序无关。

### 测试 4: `delete_skill_skips_pipeline_with_corrupt_stages_snapshot`

```rust
#[test]
fn delete_skill_skips_pipeline_with_corrupt_stages_snapshot() -> Result<()> {
    let fixture = Fixture::new()?;
    fixture.write_skill("deleteable-skill", BASE_MANIFEST)?;
    let snapshot = fixture.load()?;
    let target = skill(&snapshot, "deleteable-skill").clone();

    // Active pipeline, but corrupt JSON — must be skipped, not block delete.
    fixture.seed_pipeline_ledger_row(
        "pipeline-corrupt",
        "/workspace/alpha",
        "running",
        Some(r"{not valid json"),
    )?;

    let deleted = fixture.delete_skill(
        &target.id,
        snapshot.catalog_revision,
        target.revision,
    )?;
    assert_eq!(deleted.removed_skill_id, "deleteable-skill");
    assert!(!fixture.skills_dir().join("deleteable-skill").exists());
    Ok(())
}
```

**测试 4 备注**:不直接断言 `tracing::warn!` 输出 — codebase 无现成 tracing subscriber test helper,引入会扩大改动面。逻辑断言(删除成功)足以验证"corrupt 不阻塞"。

**验收**:`cargo test --lib skill_library::store::tests::delete_skill` — 4 个新测试全绿。再跑 `cargo test --lib skill_library::store::tests` 整组,确保现有测试不回归。

**Commit**:`test(skill_library): cover active-pipeline binding check in delete path`

## Step 7 — `BACKEND_ROADMAP.md` Task 2.3.3 备注更新

**文件**:`BACKEND_ROADMAP.md`

**改动**:在 Task 2.3.3 行(或区块)末尾追加备注字段,例如:
```
- **P0 fix (2026-08-03)**: Added active-pipeline Stage binding check in `delete_skill` before source rename. Returns `Validation("skill")` with Mock-parity message format `Skill is bound to Stage records: <cwd> / <stage_id> (<stage_label>), ...`. New module `services/skill_library/bindings.rs` houses `find_active_skill_bindings` + `format_skill_binding_error`. Terminal pipelines (`completed|failed|cancelled`) do not block delete; corrupt `stages_snapshot_json` is logged + skipped.
```

具体排版(行内 vs 段落)遵循文件现有风格 — 实际编辑前再 grep `Task 2.3.3` 看周围条目的写法。

**Commit**:`docs(backend-roadmap): annotate Task 2.3.3 with P0 binding check fix`

## Step 8 — 质量门禁 + 验证代理

**本地门禁**(顺序):
1. `cargo fmt --check` — 若失败先 `cargo fmt` 再检查。
2. `cargo clippy --all-targets -- -D warnings` — 必须 0 warning。
3. `cargo test --lib` — 全绿,包括 4 个新测试 + 现有所有 skill_library / ledger / 其他模块测试。
4. `pnpm test --run` + `pnpm build`(在仓库根)— 前端无新失败(contract 不变,Mock 测试也不变)。

**验证代理**:启动 `Agent` with `subagent_type="verification"`,传:
- 原始用户请求("继续修复 P0 #3")
- 改动文件列表(Step 1-7 涉及的全部文件)
- 实施摘要(本任务的 prd.md/design.md/implement.md 路径 + 关键决策)
- 期望验证点:
  1. `find_active_skill_bindings` 与 `format_skill_binding_error` 在 `delete_skill` 内被调用(grep `bindings::find_active_skill_bindings` 在 store.rs 命中)。
  2. 错误消息 prefix 完全等于 `"Skill is bound to Stage records: "`(无 typo)。
  3. 4 个新测试存在且通过(独立 `cargo test --lib <name>` 再跑一遍)。
  4. 现有 `delete_checks_stale_revisions_real_dependencies_and_protected_source` 仍通过。
  5. Mock parity 对照:错误码 `VALIDATION_ERROR`、field `skill`、消息格式与 `src/services/MockSkillLibraryService.ts:171-191` 一致。
  6. `BACKEND_ROADMAP.md` Task 2.3.3 备注已加。
  7. 终态 pipeline 不阻塞、corrupt JSON 不阻塞 — 通过对应两个测试间接验证。

按 P0 #2 同样的规则处理 verdict:
- **PASS**:接受,进入归档(Step 9)。
- **PARTIAL**:必须明确列出未独立验证的项,且这些项必须有合理理由(如平台限制),才能接受;否则视为 FAIL。
- **FAIL**:逐项修复,resume 验证代理,直到 PASS 或可解释的 PARTIAL。

**Commit**(若验证代理发现需要修复,此处产生修复 commits):无单独的"通过验证" commit(P0 #2 也是无单独 verification commit,直接进归档)。

## Step 9 — 归档

执行 `python .trellis/task.py archive 08-03-skill-delete-stage-binding-check --no-commit`,然后 commit 归档移动:
```
chore(task): archive 08-03-skill-delete-stage-binding-check
```

最后更新 memory `project_backend_audit_p0_backlog.md`:将 P0 #3 标记 DONE,记录验证 verdict 与关键 commits。

## 风险与回滚

| 风险 | 缓解 |
|---|---|
| `serde_json::Value` 走树比预期冗长,clippy 警告 `manual_map` 等 | 写完后跑 clippy,按建议改 |
| `tracing::warn!` 未启用 target 导致日志丢失 | codebase 已用 `tracing::subscriber`,默认捕获;不阻塞功能 |
| 测试 3 的 SQL 行顺序导致偶发失败 | 已用 `contains` 代替精确比较 |
| `pipeline_ledger` 表在测试 DB 中不存在 | `AppDatabase::open_at` 应用所有迁移,已验证(其他 ledger 测试也依赖此表) |
| Step 4 的 `db` 参数类型不匹配 | `delete_skill` 已接收 `db: &AppDatabase`,直接传 |

**回滚策略**:每一步独立 commit,任何 step 出错可 `git revert <sha>` 回滚该步而不影响前序步骤。Step 4(集成)是最关键 step,若发现引入回归,先 revert Step 4 的 commit,再分析。
