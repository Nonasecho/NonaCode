# Skill Delete Stage Binding Check (Task 2.3.3 P0)

## Goal

让 Rust `SkillLibraryStore::delete_skill` 在删除一个仍被活跃 Pipeline 的 Stage 引用的 Skill 时,返回 `VALIDATION_ERROR` 并列出引用记录,与 Mock 端 `MockSkillLibraryService.deleteSkill` 行为对齐。Phase 3 审计 P0 #3(2026-08-03,独立验证代理确认 verdict PASS)指出:当前 Rust 实现完全没有 Stage/Workflow 引用检查,真实后端会静默删除仍被运行中 Stage 绑定的 Skill,从而破坏下一次 binding resolution(`projectStageWorkflow` 在 `src/domain/stageWorkflow.ts:244-250` 会抛 `Bound Skill is unavailable: <id>`)。

## Background

- **当前 Rust 实现**:`src-tauri/src/services/skill_library/store.rs:698-778`。前置校验只有 `expectedCatalogRevision`、`expectedSkillRevision`、`source`(必须是 `local|imported` + `user-controlled`)、`dependency`(其他 skill 的 manifest 依赖)。**没有任何 Stage/Workflow/Pipeline 引用检查**。
- **Mock 实现的检查路径**:`src/services/MockSkillLibraryService.ts:171-191`。流程:
  1. `bindingInspector.captureSkillBindings(skillId)` 收集引用(defined at `src/mocks/MockStageWorkflowStore.ts:295-319`)。
  2. 若 `references.length > 0` 抛 `new AppError('VALIDATION_ERROR', formatBindingReferences(references))`,message 格式:`Skill is bound to Stage records: <workspacePath> / <stageId> (<stageLabel>), ...`。
  3. 否则进入 `beginDelete` → `delay(90)` → `assertSkillBindingCaptureCurrent`(乐观并发再校验)→ `completeDelete`。
- **Stage→Skill 引用关系**:Stage 通过 `StoredStageDefinition.skillIds: string[]`(`src/domain/stageWorkflow.ts:42-50`)引用 Skill。Rust 侧没有专门的列存储这个关系 — 它嵌在 `pipeline_ledger.stages_snapshot_json`(JSON blob,定义于 `src-tauri/src/db/migrations/chat_history/010_pipeline_ledger.sql:6`)。
- **活跃 pipeline 定义**:`ACTIVE_PIPELINE_STATUSES = ["created", "dispatched", "running"]`(`src-tauri/src/services/ledger/store.rs:11`)。终态 pipeline(`completed|failed|cancelled`)不应阻塞 Skill 删除 — 它们已经是历史记录,不再"运行中"。
- **JSON shape**:`stages_snapshot_json` 是前端透传的 opaque string。`StageWorkflowState` 的 TS shape 是 `{ revision: number, stages: StoredStageDefinition[] }`(`src/domain/stageWorkflow.ts:58-61`)。**但没有任何 Rust 类型或代码保证它一定是这个 shape** — 它由 frontend 序列化,Rust 端只校验是 valid JSON(`src-tauri/src/services/ledger/store.rs:461-466`)。
- **现有测试**:
  - Rust:`delete_checks_stale_revisions_real_dependencies_and_protected_source`(`store.rs:3757-3801`)覆盖 stale revision / dependency / source 三种拒绝。**无 Stage binding 拒绝测试**。
  - Mock:`rejects a bound user-controlled Skill without mutating the canonical library`(`MockSkillLibraryService.test.ts:200-229`)断言 bound skill 被拒绝 + message 包含 `/workspace/review / design (Design)` + skill 仍在 store 中。

## Confirmed Boundary

### In-scope

- `delete_skill` 增加活跃 pipeline Stage 引用检查:查询 `pipeline_ledger` 中 `pipeline_status IN ('created', 'dispatched', 'running')` 的行,解析 `stages_snapshot_json`,提取每 stage 的 `skillIds`,若包含目标 `skill_id` 则返回 `ServiceError::Validation { field: "skill", detail: "Skill is bound to Stage records: ..." }`。
- 新增 `services/skill_library/bindings.rs` 模块(或等价位置)封装查询逻辑,从 `skill_library/store.rs::delete_skill` 调用。
- 错误消息格式与 Mock 完全一致:`Skill is bound to Stage records: <cwd_or_workspacePath> / <stage_id> (<stage_label>), ...`。design.md 决定使用 `pipeline_ledger.cwd`(可读路径)还是 `cwd_key`(规范化 key)— 倾向 `cwd`(用户可读,与 Mock 的 `workspacePath` 对应)。
- 新增 Rust 测试:活跃 pipeline 引用 skill → 删除被拒绝 + skill 仍在;终态 pipeline 引用 skill → 删除成功;多 pipeline 多 stage 引用 → 全部列出;corrupt JSON → 跳过该 pipeline(不阻塞删除,日志 warn)。
- `BACKEND_ROADMAP.md` Task 2.3.3 状态字段追加备注。
- Mock parity:错误码 `VALIDATION_ERROR`、错误字段 `skill`、错误消息格式。

### Out-of-scope

- **schema 变更** — 不修改 `pipeline_ledger`、`pipeline_ledger_entry` 或 `skill_library_*` 表。`stages_snapshot_json` 保持 opaque TEXT,不加 `skill_id` 列、不加 FK、不加索引。这是性能上的妥协(O(N) 解析活跃 pipeline 的 JSON),但活跃 pipeline 集合通常很小。
- **乐观并发再校验** — Mock 在 `delay(90)` 后 `assertSkillBindingCaptureCurrent` 防止 delay 期间 binding 变化。Rust 侧无 delay 机制,检查在同一事务外的只读查询里完成;若担心并发,可在 catalog transaction 内重复检查,但本任务不引入(见 design.md 风险表)。
- **跨 workspace 检查的细化** — 检查所有 workspace 的活跃 pipeline(Mock 行为),不按 workspace 过滤。Skill 是全局的(config DB),任何 workspace 的活跃 pipeline 引用都应阻塞删除。
- **frontend 契约变更** — `SkillLibraryService` contract 不变。错误码与 Mock 一致。
- **历史/终态 pipeline 引用** — 终态 pipeline(`completed|failed|cancelled`)不阻塞删除(它们是历史记录,Skill 已不存在不会影响历史可读性)。
- **`import_skill` / `create_skill` / 其他 mutation 路径** — 仅 `delete_skill` 受影响。
- **`enable_skill` / `disable_skill`** — 不在本任务范围(Mock 端 binding 检查仅在 delete 路径)。

## Requirements

### R1. delete_skill 在 mutation 前检查活跃 pipeline 引用

- 在 `delete_skill` 函数内,所有现有前置校验(`expectedCatalogRevision`、`expectedSkillRevision`、`source`、`dependency`)通过后,目录 rename(`fs::rename(&source, &deletion_staging)`,line 742)**之前**,新增活跃 pipeline 引用检查。
- 检查失败 → 立即返回 `ServiceError::Validation { field: "skill", detail: <formatted message> }.into()`,不触碰文件系统。
- 检查成功(无引用)→ 继续现有 rename + reconcile 流程。

### R2. 引用查询语义

- 查询所有 `pipeline_status IN ('created', 'dispatched', 'running')` 的 `pipeline_ledger` 行。
- 对每行的 `stages_snapshot_json` 进行 permissive 反序列化:
  - 优先解析为 `{ revision: number, stages: StoredStageDefinition[] }` shape。
  - 回退到直接解析为 `StoredStageDefinition[]` shape。
  - Corrupt JSON( neither shape )→ 跳过该 pipeline,`tracing::warn!` 记录,不阻塞删除。
- 对每 stage,若 `skillIds` 数组包含目标 `skill_id`,记录 `{ workspace_path: pipeline.cwd, stage_id, stage_label }` 三元组。
- 返回所有匹配的三元组列表(可能跨多个 pipeline、多个 stage)。

### R3. 错误消息格式(Mock parity)

- Mock 格式(`src/services/MockSkillLibraryService.ts:209-216`):
  ```
  Skill is bound to Stage records: <workspacePath> / <stageId> (<stageLabel>), <workspacePath2> / <stageId2> (<stageLabel2>), ...
  ```
- Rust 端必须产生**完全相同**的格式:
  - 前缀:`"Skill is bound to Stage records: "`。
  - 每条引用:`"<cwd> / <stage_id> (<stage_label>)"`(用 `pipeline.cwd` 作为 workspace 标识,与 Mock 的 `workspacePath` 对应)。
  - 多条引用用 `", "` 连接。
- field 名:`"skill"`(与 Mock 抛 `VALIDATION_ERROR` 时未显式传 field 一致,Rust 必须选一个 field,`"skill"` 最自然)。
- 错误码:经 `CommandError::classify` 映射后为 `VALIDATION_ERROR`(由 `ServiceError::Validation` 自动产生,前端 contract 期望)。

### R4. 失败模式可观察、可测试

- 引用存在 → `ServiceError::Validation { field: "skill", detail: "Skill is bound to Stage records: ..." }`,文件系统未触碰,catalog revision 不变。
- 引用不存在(无活跃 pipeline 或活跃 pipeline 都未引用该 skill)→ 正常进入 rename + reconcile 流程,与现有行为一致。
- `stages_snapshot_json` corrupt → 跳过该 pipeline,warn 日志,不阻塞删除(防御性,避免历史 corrupt 数据阻塞所有 skill 删除)。
- `pipeline_ledger` 查询失败(DB 错误)→ 返回 io/UnknownError,与现有任何 DB 失败一致。

### R5. 测试覆盖

- 新增 Rust 测试(命名草案):
  - `delete_skill_rejects_when_active_pipeline_references_skill`:创建 skill,插入活跃 pipeline(`created`/`dispatched`/`running`)且其 stages 包含该 skill 的 id → 删除被拒绝 + message 包含期望片段 + skill 仍在 catalog + 文件未动。
  - `delete_skill_succeeds_when_only_terminal_pipeline_references_skill`:插入终态 pipeline(`completed`)引用 skill → 删除成功。
  - `delete_skill_lists_all_referencing_stages_across_pipelines`:多个活跃 pipeline 引用同一 skill → message 列出全部 stage。
  - `delete_skill_skips_pipeline_with_corrupt_stages_snapshot`:活跃 pipeline + corrupt JSON → warn 日志,删除继续(若没有其他引用)。
- 现有 `delete_checks_stale_revisions_real_dependencies_and_protected_source` 必须继续通过。
- Mock 端测试不变(`MockSkillLibraryService.test.ts:200-229`),作为 parity reference。

### R6. 质量门禁

- `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test --lib` 全绿。
- `pnpm test --run`、`pnpm build` 全绿(预期前端无新失败,因 contract 不变)。
- `BACKEND_ROADMAP.md` Task 2.3.3 状态字段更新。
- 验证代理(`subagent_type="verification"`)verdict PASS/PARTIAL(若 PARTIAL 必须明确哪些项未独立验证)。

## Acceptance Criteria

- [ ] `delete_skill` 函数体内,在 `fs::rename(&source, &deletion_staging)` 之前存在活跃 pipeline 引用检查(grep `find_active_skill_bindings` 或等价函数名在 `delete_skill` 块内命中)。
- [ ] 检查失败返回 `ServiceError::Validation { field: "skill", detail: "Skill is bound to Stage records: ..." }`(grep `"Skill is bound to Stage records"` 在 store.rs 或 bindings.rs 命中)。
- [ ] 错误消息格式与 Mock 完全一致(前缀 + 三元组格式 + 分隔符),通过新增的 Rust 测试断言。
- [ ] 新增测试 `delete_skill_rejects_when_active_pipeline_references_skill` 通过。
- [ ] 新增测试 `delete_skill_succeeds_when_only_terminal_pipeline_references_skill` 通过。
- [ ] 新增测试 `delete_skill_lists_all_referencing_stages_across_pipelines` 通过。
- [ ] 新增测试 `delete_skill_skips_pipeline_with_corrupt_stages_snapshot` 通过。
- [ ] 现有 `delete_checks_stale_revisions_real_dependencies_and_protected_source` 等测试全绿。
- [ ] BACKEND_ROADMAP.md Task 2.3.3 状态字段追加备注。
- [ ] 验证代理 verdict PASS 或 PARTIAL(可解释的 PARTIAL,如平台限制)。

## Out of Scope

- 乐观并发再校验(Mock 在 delay 后 re-check;Rust 无 delay,可后续 P1 任务跟踪)。
- schema 变更(加 `skill_id` 列、FK、索引 — 性能优化,后续 P1)。
- 跨 workspace 过滤选项。
- 历史终态 pipeline 阻塞(故意排除)。
- import/create/disable 路径的引用检查。
- frontend contract 变更。

## Dependencies

- 无前置任务依赖。Task 2.3.3 已完成 baseline 实现,本任务补齐 P0 缺陷。
- 不影响 Memory store、WorkspaceFiles、Conversation History 等 Phase 1/3/4 模块。
- 与 `services/ledger/store.rs` 共享 `ACTIVE_PIPELINE_STATUSES` 常量(可考虑提到 shared 位置,但本任务直接 import 或复制以减少 churn — design.md 决策)。

## Open Questions (resolved in design.md)

1. **JSON shape permissiveness**:严格 `{revision, stages:[]}` 还是兼容裸 `[]`? → 兼容(defensive)。
2. **Active vs all pipelines**:仅活跃(`created|dispatched|running`)还是所有? → 仅活跃,匹配 audit "running Stage" 语义,避免终态 pipeline 永久阻塞删除。
3. **workspace 标识用 `cwd` 还是 `cwd_key`**:用户可读的 `cwd` 还是规范化的 `cwd_key`? → `cwd`,与 Mock 的 `workspacePath` 对应(虽然 cwd 是绝对路径而 workspacePath 也是,二者可读性一致)。
4. **错误 field 名**:`"skill"` 还是 `"binding"`? → `"skill"`,与 Mock 抛 VALIDATION_ERROR 时未传 field 的行为最贴近,Rust 必须选一个 field。
5. **`ACTIVE_PIPELINE_STATUSES` 复用**:从 `services::ledger::store::ACTIVE_PIPELINE_STATUSES` import,还是本地复制? → import,避免常量漂移(若 ledger 模块无 `pub(crate)` 暴露,本任务加)。
6. **bindings 查询函数位置**:新建 `services/skill_library/bindings.rs`,还是 inline 在 store.rs,还是放到 `services/ledger/store.rs`? → 新建 `bindings.rs`,关注点分离,且未来 import/create 路径可复用。
