# PRD — `publish_mutation` Atomicity (P1 follow-up to P0 #2)

## 来源

P0 #2(`save_document` atomicity)的姊妹项。审计备注:"`publish_mutation`(create/delete/rename/move)has the same fs-op + unconditional bump pattern and is a P1 task"。P0 #2 已用 Approach B 修复 `save_document`,本任务对 `workspace_files` 模块的另外三个变更路径应用同一模式。

## 背景与发现

`src-tauri/src/services/workspace_files/store.rs` 的三个公开方法都遵循"先 fs-op、后 bump"的非原子模式:

| 方法 | fs-op | 调用 bump 的位置 |
|---|---|---|
| `create_node` (line 211) | `create_new_file` / `create_new_dir` | `publish_mutation` 内的 `bump_revision`(无条件) |
| `rename_node` (line 244) | `fs::rename` | 同上 |
| `delete_node` (line 273) | `fs::remove_file` / `fs::remove_dir_all` | 同上 |

`publish_mutation` (line 420-433) 实现为:
```rust
fn publish_mutation(&self, db, scope, selected_path) -> Result<FileTreeMutationResult> {
    let revision = bump_revision(db, &scope.workspace_key)?;  // 无条件 +1
    let snapshot = build_snapshot(scope, revision)?;
    Ok(FileTreeMutationResult { ... })
}
```

## 缺陷

**顺序错位**:文件系统变更已经发生,然后才尝试 bump revision。如果 bump 失败(DB 锁、磁盘满、连接中断等),磁盘状态与 revision 计数器**不一致**:
- 客户端 cache 的 revision 旧 → 不会重新拉取 file tree → 用户看不到刚发生的 create/rename/delete。
- 但磁盘已经变了 → 客户端的 file tree 缓存与现实**事实脱节**。

这是**乐观锁不变量的违反**:revision 的语义是"file tree 可能变了的单调递增信号",bump 失败 = 信号丢失。

P0 #2 修复 `save_document` 时已经把同样的 bug 模式修掉,采用 Approach B(bump-first → atomic_write → 失败时 best-effort CAS decrement 补偿)。本任务对三个 mutation 应用同一模式。

## 目标

把三个 mutation 的执行顺序从 "fs-op → bump" 改为 "bump → fs-op → 失败回滚"。具体:
1. 在 fs-op **之前**完成 `bump_revision`,获得 `new_revision`。
2. 执行 fs-op。
3. 若 fs-op 失败:best-effort `compensate_revision_lower` 把 revision 回滚到 `new_revision - 1`,并返回原始 fs-op 错误。
4. 若 fs-op 成功:用 `new_revision` 构造 snapshot。

## 范围

**仅修改** `src-tauri/src/services/workspace_files/store.rs`。**不改动**:
- `save_document`(P0 #2 已修)。
- `bump_revision_cas` / `compensate_revision_lower`(P0 #2 已建立,直接复用)。
- 其他 services。

## 与 P0 #2 的差异

P0 #2 的 `save_document` 接受客户端 `base_revision` 参数 → 用 `bump_revision_cas`(CAS guard)确保客户端视图是当前的。

本任务的三个 mutation **不接受** `base_revision` —— 它们不是乐观锁操作,bump 只是"通知客户端重读"。因此:
- **不使用 CAS**,仍用无条件 `bump_revision`。
- 但仍需要补偿:fs-op 失败时,刚 bump 出的 revision 必须回滚(否则 revision 永远领先于磁盘,虽然不影响正确性,但破坏不变量"revision N → 磁盘状态 N 是某个时刻的真实状态")。

## 需求

- **R1**:新增私有 helper `bump_then_mutate<F>(db, workspace_key, fs_op: F) -> Result<i64>`,其中 `F: FnOnce() -> Result<()>`。语义:
  1. 调 `bump_revision(db, workspace_key)?` 得到 `new_revision`。
  2. 调 `fs_op()`;若返回 `Err(fs_err)`,调 `compensate_revision_lower(db, workspace_key, new_revision, new_revision - 1)`(忽略补偿错误,只 log),返回 `Err(fs_err)`。
  3. 否则返回 `Ok(new_revision)`。
- **R2**:`create_node` 改为先调 `bump_then_mutate` 再 `build_snapshot`,删除内部的 `match kind { ... }` 直接 fs-op 调用,改为闭包。
- **R3**:`rename_node` 同理改造。
- **R4**:`delete_node` 同理改造。
- **R5**:删除已不再使用的 `publish_mutation` 方法(3 个 caller 都改完后,它是死代码)。
- **R6**:现有 28 个 workspace_files 测试全部继续通过(测试断言不变,只是底层执行顺序变)。
- **R7**:新增 3 个 unix-only 回归测试,覆盖三个 mutation 的补偿路径:
  - `create_compensates_revision_when_fs_op_fails`
  - `rename_compensates_revision_when_fs_op_fails`
  - `delete_compensates_revision_when_fs_op_fails`
  
  模式与 P0 #2 的 `document_save_compensates_revision_when_atomic_write_fails` 对齐 —— 用 `fs::set_permissions(dir, 0o555)` 让 fs-op 失败,然后断言 `read_revision(...) == snapshot.revision`(补偿回滚成功)。
- **R8**:在 Windows 主机下,unix-only 测试会被 `#[cfg(unix)]` 跳过,这是预期的(与 P0 #2 同样的局限)。
- **R9**:`BACKEND_ROADMAP.md` Task 4.1.1 加 P1 follow-up 备注。

## 验收

- `cargo test --lib workspace_files` 全绿(28 个原测试 + 3 个 unix-only 新测试;Windows 主机下 3 个被跳过,实际跑 28)。
- `cargo fmt --check` 与 `cargo clippy --all-targets -- -D warnings` 无 warning。
- `cargo test --lib` 全套(244 + 3 = 247 个,Windows 跑 244 + 0 = 244)无回归。
- 验证代理 (`subagent_type="verification"`) 独立确认 R1-R9,verdict PASS 或 PARTIAL(因 unix-only 限制,与 P0 #2 同)。

## 风险

- **风险 A:closure 捕获 `target: &Path` 的生命周期**:`target` 在 caller 栈上,闭包按引用捕获即可,无需 `move`。
- **风险 B:删除 `publish_mutation` 破坏外部调用**:`publish_mutation` 是 `fn`(私有方法,无 `pub`),只能在 crate 内被调用。grep 确认只有 3 个 caller,全部改造后可安全删除。
- **风险 C:补偿自身失败**:`compensate_revision_lower` 已在 P0 #2 实现为 best-effort + log,永远返回 `Ok(())`,不会掩盖原始错误。
- **风险 D:Windows 上 `fs::set_permissions(0o555)` 不能阻止 `fs::rename`/`fs::remove_file`**(权限模型不同)→ 这就是为何测试用 `#[cfg(unix)]` gate。

## 不在范围

- 把 mutation 改成乐观锁 API(接受 `base_revision`)—— 这是更大的契约变更,与 P0 #2 的 `save_document` API 对齐,需要前端配合,留作 P0 级别的后续任务。
- `move_node`(代码中似乎不存在,grep 没找到)。
- 为 `bump_revision` 本身添加 CAS(只有 `save_document` 需要,mutation 不需要)。
