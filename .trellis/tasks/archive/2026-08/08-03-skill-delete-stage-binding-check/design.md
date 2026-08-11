# Design — Skill Delete Stage Binding Check (Task 2.3.3 P0)

## Decision summary

| Open question | Decision | Rationale |
|---|---|---|
| JSON shape permissiveness | 用 `serde_json::Value` 走树,不定义强类型 struct;接受 `{stages:[...]}` 与裸 `[...]` 两种 shape,其他视为 corrupt | 前端 shape 由 TS 接口约束但 Rust 端无强保证;defensive 解析避免历史 corrupt 数据阻塞删除 |
| Active vs all pipelines | 仅 `pipeline_status IN ('created', 'dispatched', 'running')` | 匹配 audit "running Stage" 语义;终态 pipeline 是历史记录,Skill 删除不影响其可读性;避免"曾经引用过"永久阻塞删除 |
| workspace 标识 | `pipeline_ledger.cwd`(原始 cwd 字符串) | 与 Mock 的 `workspacePath`(也是绝对路径字符串)语义一致;`cwd_key` 是规范化 key,用户不可读 |
| 错误 field 名 | `"skill"` | Mock 抛 VALIDATION_ERROR 时未显式传 field;Rust `ServiceError::Validation` 必须有 field,选 `"skill"` 最自然且与 `dependency`/`source` 同级 |
| `ACTIVE_PIPELINE_STATUSES` 复用 | 从 `services::ledger::store` import(若非 pub,改 pub(crate)) | 避免常量漂移;ledger 是 source of truth |
| bindings 查询位置 | 新建 `services/skill_library/bindings.rs`,公开 `find_active_skill_bindings(&AppDatabase, &str) -> Result<Vec<StageSkillBindingReference>>` | 关注点分离;未来 import/create/disable 路径可复用;`skill_library/mod.rs` 重新导出 |
| StageSkillBindingReference 字段 | `{ workspace_path: String, stage_id: String, stage_label: String }` + `Display` impl 产生 Mock 同格式 | 单一来源,format 与 Mock `formatBindingReferences` 完全对齐 |
| Corrupt JSON 处理 | `serde_json::Error` 或 shape 不匹配 → `tracing::warn!` + 跳过该 pipeline(继续下一个) | 防御性;不阻塞删除;不返回错误(避免历史 corrupt 数据永久阻塞) |

## Architecture

### 当前(缺陷)数据流

```
SkillLibraryStore::delete_skill
├── validate_delete_input(&input)?
├── lock_catalog() / scan() / reconcile (preflight)         ← config DB tx 1
├── if catalog_revision != expected_catalog_revision → Validation("expectedCatalogRevision")
├── find_projected / not_found check
├── if skill_revision != expected_skill_revision → Validation("expectedSkillRevision")
├── source policy check → Validation("source")
├── dependency check (other skills' manifest deps) → Validation("dependency")
│
├── ❌ 缺失:活跃 pipeline 引用检查
│
├── fs::rename(&source, &deletion_staging)                  ← 文件系统副作用
├── validate_existing_direct_child / rollback on failure
└── reconcile (post-rename) / commit / cleanup              ← config DB tx 2
```

缺陷:在 dependency 检查通过后、文件系统 rename 之前,没有任何检查防止删除仍被活跃 pipeline 引用的 skill。

### 目标数据流

```
SkillLibraryStore::delete_skill
├── ... (前置校验不变)
├── source policy check → Validation("source")
├── dependency check → Validation("dependency")
│
├── ✅ 新增:活跃 pipeline 引用检查
│       find_active_skill_bindings(db, &input.skill_id)?
│       if !bindings.is_empty() → Validation("skill") with formatted message
│
├── fs::rename(&source, &deletion_staging)
├── ... (后续不变)
```

### 引用查询实现(`services/skill_library/bindings.rs`)

```rust
use anyhow::{Context, Result};
use rusqlite::params;
use serde_json::Value;

use crate::{
    db::AppDatabase,
    services::ledger::store::ACTIVE_PIPELINE_STATUSES,
};

/// One Stage→Skill binding reference, used to format the validation error
/// message returned by `SkillLibraryStore::delete_skill` when the skill is
/// still bound to an active pipeline's stage. Format matches Mock
/// `formatBindingReferences` exactly:
///   `<workspace_path> / <stage_id> (<stage_label>)`
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StageSkillBindingReference {
    pub workspace_path: String,
    pub stage_id: String,
    pub stage_label: String,
}

impl std::fmt::Display for StageSkillBindingReference {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} / {} ({})", self.workspace_path, self.stage_id, self.stage_label)
    }
}

/// Queries `pipeline_ledger` for active pipelines (status in
/// `ACTIVE_PIPELINE_STATUSES`) and returns every Stage→Skill binding that
/// references `skill_id`. Pipelines whose `stages_snapshot_json` is missing
/// or unparseable are skipped with a `tracing::warn!` (defensive — historical
/// corrupt data must not block skill deletion).
pub fn find_active_skill_bindings(
    db: &AppDatabase,
    skill_id: &str,
) -> Result<Vec<StageSkillBindingReference>> {
    db.with_chat_history(|conn| {
        let placeholders = std::iter::repeat("?")
            .take(ACTIVE_PIPELINE_STATUSES.len())
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT cwd, stages_snapshot_json
             FROM pipeline_ledger
             WHERE pipeline_status IN ({placeholders})"
        );
        let mut stmt = conn.prepare(&sql).context("prepare active pipeline query")?;
        let status_params = ACTIVE_PIPELINE_STATUSES
            .iter()
            .map(|s| *s as &dyn rusqlite::ToSql)
            .collect::<Vec<_>>();
        let rows = stmt
            .query_map(status_params.as_slice(), |row| {
                let cwd: String = row.get(0)?;
                let snapshot_json: Option<String> = row.get(1)?;
                Ok((cwd, snapshot_json))
            })
            .context("query active pipelines")?;

        let mut bindings = Vec::new();
        for row in rows {
            let (cwd, snapshot_json) = row?;
            let Some(json) = snapshot_json else { continue };
            match extract_skill_bindings(&json, skill_id) {
                Ok(stage_refs) => {
                    for stage_ref in stage_refs {
                        bindings.push(StageSkillBindingReference {
                            workspace_path: cwd.clone(),
                            stage_id: stage_ref.0,
                            stage_label: stage_ref.1,
                        });
                    }
                }
                Err(e) => {
                    tracing::warn!(
                        target: "skill_library",
                        skill_id,
                        cwd = %cwd,
                        error = %e,
                        "skipping pipeline with corrupt stages_snapshot_json during skill binding check",
                    );
                }
            }
        }
        Ok(bindings)
    })
}

/// Walks the JSON shape permissively. Accepts either:
///   - `{ "stages": [ { "id": ..., "label": ..., "skillIds": ["..."] }, ... ] }`
///   - `[ { "id": ..., "label": ..., "skillIds": ["..."] }, ... ]`
/// Returns `(stage_id, stage_label)` for every stage whose `skillIds`
/// contains `skill_id`.
fn extract_skill_bindings(
    json: &str,
    skill_id: &str,
) -> Result<Vec<(String, String)>> {
    let value: Value = serde_json::from_str(json).context("parse stages_snapshot_json")?;
    let stages = value
        .get("stages")
        .and_then(Value::as_array)
        .or_else(|| value.as_array())
        .ok_or_else(|| anyhow::anyhow!("stages_snapshot_json has no `stages` array and is not a bare array"))?;

    let mut out = Vec::new();
    for stage in stages {
        let stage_id = stage.get("id").and_then(Value::as_str);
        let stage_label = stage.get("label").and_then(Value::as_str);
        let Some(stage_id) = stage_id else { continue };
        let stage_label = stage_label.unwrap_or("");
        let Some(skill_ids) = stage.get("skillIds").and_then(Value::as_array) else { continue };
        if skill_ids.iter().any(|s| s.as_str() == Some(skill_id)) {
            out.push((stage_id.to_string(), stage_label.to_string()));
        }
    }
    Ok(out)
}

/// Formats the bindings list using the Mock's exact message format:
///   `Skill is bound to Stage records: <ref1>, <ref2>, ...`
/// Returns `None` if `bindings` is empty (caller should not emit an error).
pub fn format_skill_binding_error(bindings: &[StageSkillBindingReference]) -> Option<String> {
    if bindings.is_empty() {
        return None;
    }
    let records = bindings
        .iter()
        .map(|b| b.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!("Skill is bound to Stage records: {records}"))
}
```

### `delete_skill` 集成

在 `dependency` 检查后、`fs::rename` 前插入:

```rust
// Active-pipeline binding check (Task 2.3.3 P0): refuse to delete a skill
// still referenced by a running Stage. Matches Mock `MockSkillLibraryService.deleteSkill`.
let bindings = crate::services::skill_library::bindings::find_active_skill_bindings(
    db,
    &input.skill_id,
)?;
if let Some(detail) = crate::services::skill_library::bindings::format_skill_binding_error(&bindings) {
    return Err(ServiceError::validation("skill", detail).into());
}
```

### 模块组织

```
src-tauri/src/services/
├── skill_library/
│   ├── mod.rs                # re-export bindings::{find_active_skill_bindings, format_skill_binding_error}
│   ├── store.rs              # delete_skill 调用新 helper
│   └── bindings.rs           # 新增,本任务的核心
└── ledger/
    └── store.rs              # ACTIVE_PIPELINE_STATUSES 改 pub(crate)(若需要)
```

`mod.rs` 加 `pub(crate) mod bindings;` 或 `pub mod bindings;` 取决于 visibility 需求(测试在 store.rs 内部 mod tests,需要 super::path 访问,故 `pub(crate)` + `pub use` 即可)。

## 决策矩阵

| 方案 | 优点 | 缺点 | 选择 |
|---|---|---|---|
| **A. Rust 反序列化 + permissive Value 走树** ✅ | defensive;无 schema 依赖;匹配现有"Rust 做 JSON 解析"约定;corrupt 数据降级处理 | O(N) 解析所有活跃 pipeline;手工走树稍冗长 | ✅ 选择 |
| **B. SQLite JSON1 (`json_each` + `json_extract`)** | SQL 单语句,可能更快;无需 Rust 类型 | 与现有"opaque TEXT"约定冲突;JSON1 嵌套查询语法复杂;codebase 无先例 | ❌ |
| **C. 加 `pipeline_ledger_entry.skill_id` 列 + FK + 索引** | O(1) 查询;schema-level 保证 | schema 迁移;写入路径要改(每个 entry 都要带 skill_id);Stage→Skill 是多对多,实际需要中间表 | ❌(后续 P1) |
| **D. 复制 `ACTIVE_PIPELINE_STATUSES` 到 skill_library 模块** | 无跨模块依赖 | 常量漂移风险 | ❌(用 import) |

## 失败模式与残余风险

| 失败点 | 行为 | 调用方观察 |
|---|---|---|
| 活跃 pipeline 引用存在 | 返回 Validation("skill", "...") | 删除被拒,文件系统未触碰,catalog 不变 |
| 活跃 pipeline 引用不存在 | bindings 为空,继续删除流程 | 正常路径 |
| `stages_snapshot_json` 缺失(NULL) | 跳过该 pipeline | 不阻塞 |
| `stages_snapshot_json` 非法 JSON | `tracing::warn!` + 跳过 | 不阻塞;不返回错误 |
| `stages_snapshot_json` 合法 JSON 但 shape 不匹配 | 同上(warn + 跳过) | 不阻塞 |
| `pipeline_ledger` 查询失败(DB IO) | 返回底层错误 | io/UnknownError(与现有 DB 失败一致) |
| **残余:binding 检查与 rename 之间的并发窗口** | 另一个 client 在检查通过后、rename 前为活跃 pipeline 添加该 skill 的引用 → 删除仍会进行 | 罕见(单用户本地优先);下一个 binding resolution 会发现 skill 缺失并报告 |

**残余窗口分析**:
- 单用户本地优先场景下,前端不会在用户点击"删除"到后端实际执行之间同时启动新 pipeline 并绑定该 skill。
- Mock 通过 `delay(90)` + `assertSkillBindingCaptureCurrent` 防御此场景,因为 Mock 模拟网络延迟。
- Rust 端无 delay,检查到 rename 是连续同步执行,窗口在微秒级。
- 不在本任务引入乐观并发再校验(可在 catalog transaction 内重复检查,但增加复杂度且收益小)。**P1 任务跟踪**。

## 兼容性

- **schema**:无变更。`pipeline_ledger.stages_snapshot_json` 保持 opaque TEXT。
- **contract**:`SkillLibraryDeleteInput` / `SkillLibraryDeleteResult` shape 不变。
- **IPC**:`skill_library_delete_skill` command 签名不变。
- **错误码**:`ServiceError::Validation { field: "skill", detail: "Skill is bound to Stage records: ..." }` → `CommandError::validation("skill_library_delete_skill", "skill")` → 前端收到 `{ code: "VALIDATION_ERROR", context: { operation, field: "skill" }, message: "..." }`。与 Mock 行为一致。
- **Mock**:无改动。前端测试 `MockSkillLibraryService.test.ts:200-229` 继续通过,作为 parity reference。
- **测试**:现有 Rust 测试不变。新增 4 个测试覆盖活跃/终态/多引用/corrupt 路径。

## 测试策略

### 新增 Rust 测试(在 `skill_library/store.rs::tests` 内)

1. **`delete_skill_rejects_when_active_pipeline_references_skill`**:
   - 创建一个 user-controlled skill(`local` 或 `imported` source)。
   - 直接 INSERT 一行 `pipeline_ledger`,`pipeline_status='running'`,`stages_snapshot_json` 包含该 skill。
   - 调用 `delete_skill`。
   - 断言:错误为 `Validation("skill")`;错误 message 包含期望的 `<cwd> / <stage_id> (<stage_label>)`;catalog 中 skill 仍存在;源目录文件未动。

2. **`delete_skill_succeeds_when_only_terminal_pipeline_references_skill`**:
   - 创建 skill。
   - INSERT 终态 pipeline(`completed`)引用该 skill。
   - 调用 `delete_skill`。
   - 断言:成功;catalog 中 skill 已删;源目录已清理。

3. **`delete_skill_lists_all_referencing_stages_across_pipelines`**:
   - 创建 skill。
   - INSERT 两个活跃 pipeline,各有一个 stage 引用该 skill。
   - 调用 `delete_skill`。
   - 断言:错误 message 同时包含两个 `<cwd> / <stage_id> (<stage_label>)` 片段(顺序按 SQL 返回,测试用 `contains` 而非精确顺序)。

4. **`delete_skill_skips_pipeline_with_corrupt_stages_snapshot`**:
   - 创建 skill。
   - INSERT 一个活跃 pipeline,`stages_snapshot_json='{not valid json'`。
   - 调用 `delete_skill`。
   - 断言:成功(corrupt pipeline 被跳过);catalog 中 skill 已删。
   - 可选:用 `tracing::subscriber::with_default` 捕获 warn 日志(若 codebase 有先例;否则跳过此断言)。

### 测试 harness 扩展

现有 skill_library 测试 harness 主要用 config DB + 临时目录。本任务需要 chat-history DB 的访问 — harness 已经持有 `AppDatabase`(via `AppDatabase::open_at`),它同时管理所有三个 DB。所以测试可以直接用 `harness.db.with_chat_history_mut` 插入 pipeline_ledger 行。

需要的新 helper:
```rust
fn seed_active_pipeline_with_skill(
    harness: &Harness,
    pipeline_id: &str,
    cwd: &str,
    status: &str,
    stages_json: &str,
) -> anyhow::Result<()>;
```

### 现有测试(必须保持绿色)

- `delete_checks_stale_revisions_real_dependencies_and_protected_source`:其 setup 不插入任何 pipeline,故 `find_active_skill_bindings` 返回空,删除流程不受影响。
- `package_artifact_survives_delete_and_can_be_reimported`:同理。
- 所有其他 skill_library 测试:同理(无 pipeline_ledger 行 → bindings 为空)。

## 实现路径(高层)

详细步骤见 `implement.md`。

1. **`bindings.rs` 新模块**:`StageSkillBindingReference` + `Display` + `find_active_skill_bindings` + `format_skill_binding_error` + `extract_skill_bindings`(private)。单元测试覆盖 JSON 走树(两种 shape + corrupt)。
2. **`ACTIVE_PIPELINE_STATUSES` 可见性**:若 `services::ledger::store::ACTIVE_PIPELINE_STATUSES` 不是 `pub(crate)`,改为 `pub(crate)`。
3. **`skill_library/mod.rs` 重新导出**:`pub(crate) mod bindings;` 或类似。
4. **`delete_skill` 集成**:在 dependency 检查后、rename 前调用新 helper。
5. **测试 harness 扩展**:`seed_active_pipeline_with_skill` helper。
6. **新增 4 个集成测试**。
7. **BACKEND_ROADMAP.md 更新**。
8. **质量门禁 + 验证代理**。
