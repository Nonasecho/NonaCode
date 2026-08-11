# Workspace Document Save Atomicity (Task 4.1.1 P0)

## Goal

让 `WorkspaceFilesStore::save_document` 的"写文件 + bump revision"成为不可分割的临界区,使乐观锁不可被绕过,且并发 `save_document` 在同一 workspace 上天然串行化。

Phase 3 审计 P0 #2(2026-08-03,独立验证代理 verdict PASS)确认:`src-tauri/src/services/workspace_files/store.rs:366-368` 中 `atomic_write(&target, content)?` 和 `bump_revision(db, &scope.workspace_key)?` 是两个独立的副作用,中间任何失败都会留下"文件已变 + revision 未动"的不一致状态,从而允许下一次 `save_document(base=旧 revision)` 通过 stale 校验,乐观锁被静默绕过。同时 `bump_revision` 是无条件自增(`INSERT ... ON CONFLICT DO UPDATE revision = revision + 1`),并发 save 会让 revision 跳过 `base + 1`,使后到的 save 命中尾部 `revision != base + 1` Conflict 但文件内容已被覆盖。

## Background

- 当前实现:`src-tauri/src/services/workspace_files/store.rs:326-386`。
  - 348-356:先 `read_revision`,与 `base_revision` 比较(stale 校验)。
  - 358-365:snapshot + require_file_node + editable + resolve_existing。
  - 366:`atomic_write(&target, content)?`(文件系统副作用,已通过 temp + sync + rename 原子发布)。
  - 368:`bump_revision`(独立 config-DB 事务,无条件 `revision = revision + 1`)。
  - 369-375:post-hoc 检查 `revision == base + 1`,失败抛 Conflict — 但文件**已被覆盖**。
- `atomic_write` 是文件系统层原子(temp + sync + rename),`bump_revision` 是数据库层原子(单事务)。两层之间没有共同的事务边界。
- `workspace_file_state` 表(`src-tauri/src/db/migrations/config/008_workspace_file_state.sql`):`workspace_path_key` PK + `revision INTEGER DEFAULT 1`,新 workspace 无行视为 `INITIAL_REVISION = 1`。
- 唯一调用点:`save_document`。`atomic_write` 不在其他路径使用。
- 现有测试覆盖(`store.rs:1619-1717`):正常替换 + bump、stale base 拒绝、size 上限拒绝、只读文档拒绝。`preserves_original_on_atomic_write_failure`(1797-1858)覆盖文件层失败回滚,但**没有任何测试**覆盖"写成功 + bump 失败"或"并发 save"。

## Confirmed Boundary

### In-scope

- `save_document` 重构:写文件 + revision bump 通过一个共享临界区(DB 事务 + 事务内 rename)实现 all-or-nothing 可观察语义。
- `bump_revision` 替换为 CAS(Compare-And-Swap)语义:`WHERE revision = expected` 守护,失败抛 Conflict 而非无条件自增。
- `save_document` 重构为 **Approach B**:CAS bump revision 在前 → 原始 `atomic_write` 在后 → 写入失败时 best-effort CAS decrement 回滚 revision。`fs_util.rs` **零变更**(B 复用现有 `atomic_write` 原子语义)。
- store.rs 新增 `bump_revision_cas`(CAS-guarded bump)与 `compensate_revision_lower`(best-effort CAS decrement)私有 helper。保留 `bump_revision`(无条件)给 `publish_mutation` 继续使用。
- 单元测试:CAS 并发竞态(预先 bump revision,save(base=旧) 失败且文件不变);atomic_write 失败时补偿回退 revision(unix 0o555 目录权限复用现有 failpoint 模式);CAS fresh workspace 首次 save 行为。
- `BACKEND_ROADMAP.md` Task 4.1.1 状态字段追加"P0 atomicity fix (2026-08-03, Approach B)" 备注。
- Mock parity:N/A — `MockWorkspaceFilesStore` 不存在(grep 无命中)。

### Out-of-scope

- **`publish_mutation`(create/delete/rename/move)原子性** — 同样的"fs 操作 + bump_revision 独立副作用"模式,但本任务只覆盖审计明确指出的 `save_document`。publish_mutation 的修复需要逐操作分析(create_new_file 失败语义、delete 幂等性等),作为后续 P1 任务。
- **schema 变更** — 不修改 `workspace_file_state` 表结构、不加列、不加迁移。CAS 通过 SQL `WHERE` + `RETURNING` 在现有 schema 上实现。
- **新 contract 方法、新 IPC command、新 capability**。
- **跨 workspace 并发优化** — 不引入 workspace 级分段锁;全局 DB 写锁足够(本地优先单用户场景)。
- **残余窗口(commit-after-bump 或补偿失败)的彻底消除** — 需要文件系统与 SQLite 协作的 WAL/journal,本任务接受该窗口为残余风险(详见 design.md 风险表)。B 的残余状态下 revision 超前文件,乐观锁完整性保留,自愈于下次 save。
- **启动时 reconciliation** — 不增加"启动时扫描 staging 残留并清理"逻辑。

## Requirements

### R1. CAS bump 在 atomic_write 之前(Approach B)

- `save_document` 的顺序必须是:precheck → CAS bump revision(commit)→ `atomic_write`(原 filesystem 副作用)→ 失败时补偿 revision。
- CAS bump 必须是单语句 `INSERT ... ON CONFLICT DO UPDATE ... WHERE revision = expected RETURNING revision`,在单事务内提交。Rust 守卫 `new_revision == expected + 1` 作为防御性兜底。
- CAS miss(并发抢先或异常状态)→ 不触碰文件,返回 `Conflict("workspace_document")`。
- `atomic_write` 失败 → best-effort `compensate_revision_lower`(CAS decrement `WHERE revision = new_revision` SET `revision = base`);affected_rows == 0 时仅 warn,不报错;返回原 atomic_write 错误。
- 残余窗口(atomic_write 失败 AND 补偿失败):revision 超前文件,乐观锁完整性保留,自愈于下次 save。design.md 必须显式记录。

### R2. CAS 自增替代无条件自增

- 新增 `bump_revision_cas(db, workspace_key, expected_revision) -> Result<Option<i64>>`:仅当当前 revision == expected 时自增并返回 `Some(new)`,否则返回 `None`。
- SQL:`INSERT INTO workspace_file_state (workspace_path_key, revision) VALUES (?1, ?2) ON CONFLICT(workspace_path_key) DO UPDATE SET revision = workspace_file_state.revision + 1 WHERE workspace_file_state.revision = ?3 RETURNING revision`(`?1 = workspace_key, ?2 = INITIAL_REVISION + 1, ?3 = expected_revision`)。
  - 无行 + expected == INITIAL_REVISION → INSERT revision=2,RETURNING 2。
  - 有行且当前 == expected → UPDATE revision+1,RETURNING 新值。
  - 有行且当前 != expected → WHERE 过滤,RETURNING 空行 → 调用方识别为 Conflict。
- 调用点:`save_document` 内 CAS 失败(`None`)必须返回 `ServiceError::conflict("workspace_document", "workspace file revision advanced during the save")`。precheck 阶段 stale 仍返回 `validation("baseRevision", ...)`。
- `publish_mutation` 暂不改造,继续使用无条件 `bump_revision`(其原子性是单独 P1 任务)。

### R3. 失败模式可观察、可测试

- precheck stale(read != base) → ValidationError("baseRevision"),文件不变,revision 不变。
- CAS miss → Conflict("workspace_document"),文件不变,revision 不变。
- CAS bump 事务 commit 失败 → io/UnknownError,文件不变,revision 不变(SQLite 回滚)。
- atomic_write staging 创建失败 / rename 失败 → 触发补偿 → 文件不变,revision 回退到 base(补偿成功)或保持 new(补偿失败,残余)。
- 补偿失败(affected_rows == 0) → warn 日志,revision 超前,返回原 atomic_write 错误。
- 现有测试 `preserves_original_on_atomic_write_failure`(unix 0o555 目录权限)必须继续通过,且**新增 revision 已回退 assertion**(证明补偿路径生效)。

### R4. 现有测试不变,新增并发与失败测试

- 所有现有 `save_document` 测试必须保持绿色(observable 行为不变)。
- 新增测试(命名草案):
  - `document_save_replaces_content_and_bumps_revision`(已存在,继续通过)。
  - `document_save_rejects_stale_base_revision`(已存在,继续通过)。
  - `document_save_cas_handles_first_save_on_fresh_workspace`(新):无行 + base=1 → INSERT 成功 revision=2,文件更新。
  - `document_save_rejects_concurrent_overwrite_via_cas`(新):通过手动操作 DB 预先 bump 到 2,然后 save_document(base=1) 必须返回 Conflict 且文件不变。
  - `document_save_compensates_revision_when_atomic_write_fails`(新,unix-only,0o555 目录权限):atomic_write 失败 → revision 回退到 base,文件未动。**核心新测试,证明补偿路径**。
  - `document_save_cas_handles_missing_row_with_high_base_via_precheck`(新):无行 + base=5 → precheck 直接 ValidationError。
- 更新现有测试 `preserves_original_on_atomic_write_failure`(unix):新增 revision 已回退 assertion。

### R5. 质量门禁

- `cargo fmt --check`、`cargo clippy -D warnings`、`cargo test`(`-p nonacode-*` 或整个 workspace)全绿。
- 如有相关前端/Mock 测试,`pnpm test --run`、`pnpm build` 全绿。
- `BACKEND_ROADMAP.md` Task 4.1.1 状态字段更新。
- 验证代理(`subagent_type="verification"`)verdict PASS,所有 concern 修复或显式接受。

### R6. Mock parity

- 若 `MockWorkspaceFilesStore` 存在且实现了 `save_document`:必须同步引入 CAS 语义(在 Mock 内部跟踪 revision,base mismatch → 抛 Conflict)。
- 若 Mock 未实现 `save_document`:本任务不增加 Mock 实现(本任务不引入新 contract,Mock 层不应感知内部原子性细节)。
- design.md 决策点:审计 memory 提到的"Mock/Rust parity"在 save_document 层面是行为级(乐观锁可见性),不是实现级(Mock 不需要模拟 staging 文件)。

## Acceptance Criteria

- [ ] `save_document` 内不再出现"先 atomic_write 再 bump_revision 两步分离"序列(grep `bump_revision(` 在 `save_document` 函数体内无命中,改由 `bump_revision_cas` + `compensate_revision_lower` 替代)。
- [ ] CAS SQL 单语句使用 `WHERE workspace_file_state.revision = ?` + `RETURNING revision`(grep `ON CONFLICT(workspace_path_key) DO UPDATE SET.*WHERE` 命中)。
- [ ] `bump_revision`(无条件)不再被 `save_document` 调用(仅 `publish_mutation` 保留,P1 任务跟踪)。
- [ ] 新增测试 `document_save_compensates_revision_when_atomic_write_fails` 通过(atomic_write 失败后 revision 回退到 base)。
- [ ] 新增测试 `document_save_rejects_concurrent_overwrite_via_cas` 通过(预先 bump revision,save(base=旧) Conflict 且文件不变)。
- [ ] 现有 `preserves_original_on_atomic_write_failure`、`document_save_replaces_content_atomically_and_bumps_revision`、`document_save_rejects_stale_base_revision` 全绿,且 `preserves_original_on_atomic_write_failure` 新增 revision 已回退 assertion。
- [ ] `fs_util.rs` 无改动(B 复用现有 `atomic_write`,grep `atomic_write` 实现位置不变)。
- [ ] design.md 显式记录补偿失败残余窗口及其理由。
- [ ] BACKEND_ROADMAP.md Task 4.1.1 状态字段追加备注。
- [ ] 验证代理 verdict PASS。

## Out of Scope

- `publish_mutation`(create/delete/rename/move)原子性 — 后续 P1 任务。
- 启动时 staging 残留扫描 — 后续任务。
- schema 变更。
- 跨 workspace 分段锁。

## Dependencies

- 无前置任务依赖。Task 4.1.1 已完成本任务的 baseline 实现,本任务补齐其 P0 缺陷。
- 不影响 Memory store、MemoryOrganizer、Conversation History 等 Phase 1-3 模块。
- 后续若 `publish_mutation` 也采用 CAS + 事务内 fs 操作,会复用本任务引入的 `write_staging_file` / `publish_staging` / `discard_staging` helper。

## Open Questions (resolved in design.md)

1. **Approach B vs D**:用户评审明确选择 B(bump-first + 补偿)而非 D(staging + 事务内 rename)。B 实现更简单(仅 store.rs 改动,fs_util 零变更),残余状态下乐观锁完整性更好(revision 只超前不落后)。详见 design.md 决策矩阵。
2. **Conflict vs Validation 错误码**:CAS 失败抛 `ServiceError::conflict("workspace_document", ...)`;precheck stale 保持 `validation("baseRevision", ...)`,与现有 post-hoc Conflict 语义一致。
3. **事务行为**:`Deferred`(默认) + 5s busy_timeout(已在 `db/connection.rs:228` 配置)。不使用 `Immediate`,目标是串行化而非提前失败。
4. **补偿策略**:best-effort CAS decrement。affected_rows == 0 时仅 `tracing::warn!`,不报错(不能 mask 原 atomic_write 错误)。
5. **补偿失败(残余窗口)处理**:接受 + 文档化。B 的残余状态 revision 超前文件,乐观锁完整,自愈于下次 save。不引入 startup reconciliation(超出 scope)。
6. **`atomic_write` 保留**:完全不动。B 复用其原子语义,fs_util 零变更。
