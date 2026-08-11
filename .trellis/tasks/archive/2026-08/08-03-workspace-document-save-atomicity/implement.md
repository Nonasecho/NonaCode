# Implement — Workspace Document Save Atomicity (Task 4.1.1 P0)

Approach B(bump-first + 补偿)。每步独立提交,粒度尽量小以便回滚。每个 step 完成后跑相关测试,绿后再进下一步。

## Step 1 — store.rs 新增 `bump_revision_cas`

**文件**:`src-tauri/src/services/workspace_files/store.rs`

**改动**:在现有 `bump_revision` 函数(line 629)之后新增 `bump_revision_cas`:

```rust
/// CAS-guarded revision bump used by `save_document`. Atomically increments
/// the revision only if the current value matches `expected_revision`. Returns
/// `Some(new_revision)` on success, or `None` if a concurrent save bumped
/// first (caller surfaces Conflict).
///
/// The Rust guard `r == expected_revision + 1` is defense-in-depth: the
/// precheck in `save_document` should have already rejected any state where
/// the CAS could succeed with a surprising revision (e.g. missing row with
/// high base). The guard ensures we still fail safely even if a future
/// caller bypasses the precheck.
fn bump_revision_cas(
    db: &AppDatabase,
    workspace_key: &str,
    expected_revision: i64,
) -> Result<Option<i64>> {
    db.with_config_mut(|conn| {
        let tx = conn
            .transaction()
            .context("start workspace save revision transaction")?;
        let row: Option<i64> = tx
            .query_row(
                "INSERT INTO workspace_file_state (workspace_path_key, revision)
                 VALUES (?1, ?2)
                 ON CONFLICT(workspace_path_key) DO UPDATE SET
                     revision = workspace_file_state.revision + 1
                 WHERE workspace_file_state.revision = ?3
                 RETURNING revision",
                params![workspace_key, INITIAL_REVISION + 1, expected_revision],
                |row| row.get::<_, i64>(0),
            )
            .optional()
            .context("bump workspace file revision (CAS)")?;
        let new_revision = match row {
            Some(r) if r == expected_revision + 1 => Some(r),
            _ => None,
        };
        tx.commit().context("commit workspace save revision transaction")?;
        Ok(new_revision)
    })
}
```

**保留** `bump_revision`(无条件)给 `publish_mutation` 继续使用 — 其原子性是后续 P1 任务。

**验证**:`cargo check -p nonacode-src-tauri`(编译通过即可,bump_revision_cas 此步尚未被调用)。

**提交信息**:`feat(workspace-files): add bump_revision_cas for save_document atomicity`

**回滚点**:本步仅新增私有函数,不改 save_document 行为,可独立回滚。

## Step 2 — store.rs 新增 `compensate_revision_lower`

**文件**:`src-tauri/src/services/workspace_files/store.rs`

**改动**:在 `bump_revision_cas` 之后新增:

```rust
/// Best-effort CAS decrement used to roll back a successful `bump_revision_cas`
/// when the subsequent `atomic_write` fails. The compensation targets
/// `expected_current` (the value we bumped to) and resets to `target` (the
/// original base). If a concurrent save has already advanced the revision
/// past `expected_current`, the WHERE clause filters out and the compensation
/// is a no-op (logged as a warning).
///
/// Always returns `Ok(())` — this is best-effort and must not mask the
/// original atomic_write error. See design.md "残余窗口" for the rare case
/// where compensation fails or is a no-op.
fn compensate_revision_lower(
    db: &AppDatabase,
    workspace_key: &str,
    expected_current: i64,
    target: i64,
) -> Result<()> {
    db.with_config_mut(|conn| {
        let affected = conn
            .execute(
                "UPDATE workspace_file_state
                 SET revision = ?1
                 WHERE workspace_path_key = ?2 AND revision = ?3",
                params![target, workspace_key, expected_current],
            )
            .context("compensate workspace file revision")?;
        if affected == 0 {
            tracing::warn!(
                target: "workspace_files",
                workspace_key,
                expected_current,
                target,
                "compensate_revision_lower was a no-op; a concurrent save likely advanced the revision. \
                 The revision is now ahead of the file content; see design.md residual-window analysis.",
            );
        }
        Ok(())
    })
}
```

**imports**:确认 `tracing` 已在 store.rs 或 crate 级别可用(其他模块如 `commands/error.rs` 用了 `tracing::warn!`,因此 crate 已依赖 tracing)。

**验证**:`cargo check -p nonacode-src-tauri`。

**提交信息**:`feat(workspace-files): add compensate_revision_lower for save_document rollback`

**回滚点**:本步仅新增私有函数,不改 save_document。

## Step 3 — 重构 `save_document`

**文件**:`src-tauri/src/services/workspace_files/store.rs:326-386`

**改动**:替换 366-375 的 `atomic_write + bump_revision + post-hoc 检查` 序列为 Approach B:

```rust
// 366-375 旧代码(删除):
// atomic_write(&target, content)?;
// let revision = bump_revision(db, &scope.workspace_key)?;
// if revision != input.base_revision + 1 {
//     return Err(ServiceError::conflict(
//         "workspace_document",
//         "workspace file revision advanced during the save",
//     )
//     .into());
// }

// 新代码:
// B: CAS bump first — locks in the new revision number; failures here never
// touch the file.
let new_revision = match bump_revision_cas(db, &scope.workspace_key, input.base_revision)? {
    Some(r) => r,
    None => {
        return Err(ServiceError::conflict(
            "workspace_document",
            "workspace file revision advanced during the save",
        )
        .into());
    }
};

// A: atomic_write — original filesystem op. On failure, best-effort
// compensate the revision back to base so the optimistic lock stays aligned
// with the unchanged file content.
if let Err(write_err) = atomic_write(&target, content) {
    let _ = compensate_revision_lower(
        db,
        &scope.workspace_key,
        new_revision,
        input.base_revision,
    );
    return Err(write_err);
}

let revision = new_revision;
```

后续 `let snapshot = build_snapshot(&scope, revision)?;` 等保持不变,`revision` 现在来自 CAS 而非无条件 bump。

**验证**:
- `cargo check -p nonacode-src-tauri`。
- `cargo test -p nonacode-src-tauri --lib services::workspace_files::store` 跑现有测试。预期:
  - `document_save_replaces_content_atomically_and_bumps_revision` ✓
  - `document_save_rejects_stale_base_revision` ✓
  - `document_save_enforces_the_size_bound` ✓
  - `document_save_rejects_read_only_documents` ✓
  - `preserves_original_on_atomic_write_failure`(unix) — 需确认:atomic_write 失败后,补偿将 revision 回退。如果原测试只检查文件未动 + 错误类型,继续通过(可能新增 revision 回退 assertion 在 Step 4)。

**提交信息**:`refactor(workspace-files): route save_document through CAS bump + compensation`

**回滚点**:本步是核心改动。如失败,可 revert 本提交回到 Step 2 状态(save_document 旧逻辑 + 新增未使用的 helpers)。

## Step 4 — 新增 + 更新 store.rs 集成测试

**文件**:`src-tauri/src/services/workspace_files/store.rs` 的 `#[cfg(test)] mod tests` 内

**新增测试**(均在现有 `mod tests` 内,复用 `empty_harness` / `save_request` / `node_id_at` / `write_file` 等 helper):

1. `document_save_cas_handles_first_save_on_fresh_workspace`:
   - 用空 harness(无任何 workspace_file_state 行)。
   - write_file 创建 draft.txt。
   - load → snapshot.revision = INITIAL = 1。
   - save_document(base=1, "new")。
   - 断言:result.document.revision == 2;result.snapshot.revision == 2;文件内容 == "new"。
   - 额外:直接 query `workspace_file_state` 确认行已创建且 revision=2。

2. `document_save_rejects_concurrent_overwrite_via_cas`:
   - write_file draft.txt "original"。
   - load → snapshot.revision = 1。
   - **手动**通过 harness.db 直接 INSERT 一行 revision=2(模拟并发抢先)。需要用 `harness.db.with_config_mut` 或类似 API。查看现有测试如何直接操作 DB(recovery.rs 或其他 store 测试)。
   - save_document(base=1, "new")。
   - 断言:`assert_conflict(error, "workspace_document")` 或等价 helper;文件内容 == "original";DB revision 仍 == 2。

3. `document_save_compensates_revision_when_atomic_write_fails`(unix-only,使用 0o555 目录权限方案):
   - write_file draft.txt "original"。
   - load → snapshot.revision = 1。
   - 第一次成功 save(base=1, "first") → revision=2(确保 `workspace_file_state` 行存在,便于验证补偿)。
   - load → snapshot.revision = 2。
   - chmod workspace dir 0o555(读-only)。
   - save_document(base=2, "second") → 失败(atomic_write staging 创建被拒)。
   - chmod 还原。
   - 断言:
     - 错误为 ServiceError(io error 或 PermissionDenied)。
     - 文件内容仍 == "first"(atomic_write 失败前未触碰 target)。
     - **DB revision 回退到 2**(补偿成功)。这是 B 的核心保证。
   - 非 unix 平台:沿用现有 `preserves_original_on_atomic_write_failure` 的 non-unix 跳过策略(注释说明 fs_util 层 failpoint 测试已覆盖)。

4. `document_save_cas_handles_missing_row_with_high_base_via_precheck`:
   - 空 harness(无 DB 行)。
   - write_file draft.txt。
   - load → snapshot.revision = 1。
   - save_document(base=5, "new")。
   - 断言:ValidationError("baseRevision")(precheck 直接拒绝,不进入 CAS);文件不变;DB 仍无行。

5. `document_save_replaces_content_atomically_and_bumps_revision`(已存在,无改动)。

**更新现有测试** `preserves_original_on_atomic_write_failure`(unix 版本,line 1799-1831):
- 在 `assert_eq!(fs::read_to_string(...)?, "original");` 之后,新增断言:`workspace_file_state` 行的 revision **未变化**(补偿成功回退)。
- 实现方式:测试开始前 query 当前 revision(可能无行,视为 INITIAL=1),测试后再 query 一次,断言相等。
- 注意:此测试当前不预先 INSERT 行(空 harness + write_file + load 不写 DB)。所以 base=1 + CAS bump 后 revision=2,然后 atomic_write 失败 → 补偿 UPDATE 应该把 revision 从 2 改回 1。验证 DB revision==1。
- 如果 `preserves_original_on_atomic_write_failure` 测试在调用 save_document 前没有 DB 行,那么 CAS bump 后会有 revision=2 的行,补偿后变成 revision=1 的行(不是删除)。这是 OK 的 — 行存在但 revision 回退到 INITIAL。

**验证**:`cargo test -p nonacode-src-tauri --lib services::workspace_files::store`,全部新测试 + 现有测试绿。

**提交信息**:`test(workspace-files): cover CAS atomicity, compensation, and precheck paths`

**回滚点**:本步仅新增/更新测试,可独立回滚(但若回滚则后续验证代理会 flag 测试覆盖不足)。

## Step 5 — BACKEND_ROADMAP.md 更新

**文件**:`BACKEND_ROADMAP.md`(Task 4.1.1 章节)

**改动**:在 Task 4.1.1 状态字段追加备注,参照 P0 #1 的格式(已完成日期 + 简短说明)。

草案:
```
- **Task 4.1.1**: ... 已完成(date);P0 atomicity fix (2026-08-03): save_document
  路由到 bump_revision_cas (CAS-guarded) → atomic_write → compensate on failure
  (Approach B),消除 atomic_write / bump_revision 两步分离导致的乐观锁绕过。
  残余窗口(atomic_write 失败 AND 补偿失败)下 revision 超前文件,乐观锁完整性保留,
  自愈于下次成功 save。详见
  .trellis/tasks/08-03-workspace-document-save-atomicity/design.md。
  publish_mutation (create/delete/rename/move) 同类原子性问题作为后续 P1 任务。
```

**验证**:文档 review,无 build 影响。

**提交信息**:`docs(backend): annotate Task 4.1.1 with P0 atomicity fix (Approach B)`

## Step 6 — 质量门禁 + 验证代理

**质量门禁**(逐项跑):
- `cargo fmt --check`(若失败,先 `cargo fmt` 再 review diff)。
- `cargo clippy -D warnings -p nonacode-src-tauri`(或 `--workspace`)。
- `cargo test -p nonacode-src-tauri`(全部)。
- `pnpm test --run`(若有相关前端测试;save_document 不触前端 contract,预期无新失败)。
- `pnpm build`。
- `pnpm check:security`(若 pipeline 提供)。

**验证代理**:
- 用 `subagent_type="verification"` 启动独立 agent。
- 传入:本任务的 prd.md / design.md / implement.md 路径,所有改动的文件清单,本任务的 approach 摘要。
- 等待 verdict:PASS / FAIL / PARTIAL。
- 修复所有 concern;PARTIAL 需明确说明哪些项未独立验证;FAIL 必须修复后重新跑。

**预期关注点**(已在 design.md "验证代理关注点" 节列出):
1. CAS SQL 的 expected 路径覆盖(防御性 Rust 守卫已覆盖)。
2. 补偿路径在所有 atomic_write 失败模式下都被调用。
3. 补偿失败(affected_rows == 0)仅 warn 不报错。
4. 残余 commit-after-bump 窗口的文档化。
5. `atomic_write` 未被修改(grep 应仅命中现有 fs_util 实现 + save_document 调用)。

**回滚点**:若验证代理 FAIL 且修复成本超出本任务范围,可:
- revert Step 3(save_document 回到两步分离)。
- 保留 Step 1/2/4/5(新增 helpers / 测试 / 文档),作为后续任务的资产。
- 在 task.json 标记本任务为 blocked,开 P1 follow-up 任务跟踪残余问题。

## Notes

- 每步完成后立即跑相关测试 + 提交,不要积累多步一次性提交。
- 单步失败时,优先修复而非回滚(除非该步是 Step 3 的核心重构且修复需要改 design)。
- 若 design.md 在实现过程中暴露未预见问题(如 CAS SQL 的边界行为),先更新 design.md 再改代码,保持文档与代码同步。
- 验证代理通过后,按 P0 #1 流程 archive:`task.py archive 08-03-workspace-document-save-atomicity --no-commit`,然后 commit archive 移动。
