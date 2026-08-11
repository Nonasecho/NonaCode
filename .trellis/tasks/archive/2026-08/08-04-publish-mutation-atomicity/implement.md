# Implement — `publish_mutation` Atomicity (P1 follow-up to P0 #2)

执行顺序 Step 1 → Step 6。每步独立 commit。

## Step 1 — 新增 `bump_then_mutate` helper

**文件**:`src-tauri/src/services/workspace_files/store.rs`

**位置**:紧邻 `bump_revision` 之后(line 678 之后,`bump_revision_cas` 之前)。

**插入**:照搬 design.md 中 helper 实现代码。

**注意**:
- 引用 `compensate_revision_lower`(line 732,同文件)、`bump_revision`(同文件)、`tracing`(crate-level dep,codebase 已用)。
- 泛型 `F: FnOnce() -> Result<()>` —— `Result` 是 `anyhow::Result`(文件顶部已 import)。
- 不需要 `&self`,所以是自由函数,非 method。

**验收**:`cargo check --tests` 通过。此时 helper 暂未被调用,clippy 可能有 warning(dead_code) —— Step 2-4 消除。

**不单独 commit**,与 Step 2-4 合并。

## Step 2 — 改造 `create_node`

**文件**:`src-tauri/src/services/workspace_files/store.rs:211-242`

按 design.md "create_node" 改造模板替换:
- 删除 `match kind { ... }` 直接 fs-op 调用,改用闭包。
- 删除 `self.publish_mutation(db, &scope, selected_path)` 调用。
- 新增 `build_snapshot(&scope, new_revision)?` + 手动构造 `FileTreeMutationResult`。

**验收**:`cargo check --tests` 通过。原 `create_node` 测试(8 个)运行后,`create_adds_a_file_and_bumps_revision` 等仍应通过 —— 如果失败,通常是 closure 形态或参数捕获错位。

**不单独 commit**。

## Step 3 — 改造 `rename_node`

**文件**:`src-tauri/src/services/workspace_files/store.rs:244-271`

按 design.md "rename_node" 改造模板替换。

**注意**:`fs::rename(...).context("rename workspace entry")` 现在在闭包内执行,`?` 由闭包返回语义接管。

**验收**:`cargo check --tests` 通过。

**不单独 commit**。

## Step 4 — 改造 `delete_node`

**文件**:`src-tauri/src/services/workspace_files/store.rs:273-307`

按 design.md "delete_node" 改造模板替换。

**注意**:`no_follow_kind(&target, "workspace_entry")?` 在闭包内,`?` 传播 closure 错误。Link 分支从 `return Err(...)` 改为 `Err(...)`(表达式形式)。

**验收**:`cargo check --tests` 通过,且 `cargo test --lib workspace_files` 全绿(28 个原测试)。

**Commit**(Step 1+2+3+4 合并):`refactor(workspace_files): apply Approach B atomicity to publish_mutation paths`

## Step 5 — 删除 `publish_mutation`

**文件**:`src-tauri/src/services/workspace_files/store.rs:420-433`

整段删除 `publish_mutation` 方法。三个 caller 都已改造,这是死代码。

**验收**:`cargo check --tests` 通过(`publish_mutation` 不再被引用)。

**Commit**:`refactor(workspace_files): remove dead publish_mutation after Approach B refactor`

## Step 6 — 新增 3 个 unix-only 补偿测试

**文件**:`src-tauri/src/services/workspace_files/store.rs`,在 `delete_rejects_root_mutation` 测试之后(line 1625 附近)追加。

照搬 P0 #2 的 `document_save_compensates_revision_when_atomic_write_fails` 模式。

### 测试 1: `create_compensates_revision_when_fs_op_fails`

```rust
#[cfg(unix)]
#[test]
fn create_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    let harness = empty_harness()?;
    let snapshot = harness.load()?;
    assert_eq!(snapshot.revision, INITIAL_REVISION);

    // Read-only workspace prevents create_new_file from opening the target.
    let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
    let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

    let result = harness.store.create_node(
        &harness.db,
        &harness.workspace_path,
        &create_request(&harness, &harness.workspace_path, "file", "blocked.txt"),
    );
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

    let _error = result.expect_err("a blocked create must fail");
    // Compensation must roll the bump back to its pre-create value.
    assert_eq!(
        super::read_revision(&harness.db, &workspace_key(&harness)?)?,
        snapshot.revision,
        "compensation must roll the revision back when create fs-op fails",
    );
    assert!(
        !std::path::Path::new(&harness.workspace_path).join("blocked.txt").exists(),
        "no file should have been created",
    );
    Ok(())
}
```

### 测试 2: `rename_compensates_revision_when_fs_op_fails`

```rust
#[cfg(unix)]
#[test]
fn rename_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    let harness = empty_harness()?;
    write_file(&harness, "old.txt", "content")?;
    let snapshot = harness.load()?;
    let old_path = harness.child_path("old.txt");

    let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
    let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

    let result = harness.store.rename_node(
        &harness.db,
        &harness.workspace_path,
        &rename_request(&harness, &old_path, "renamed.txt"),
    );
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

    let _error = result.expect_err("a blocked rename must fail");
    assert_eq!(
        super::read_revision(&harness.db, &workspace_key(&harness)?)?,
        snapshot.revision,
        "compensation must roll the revision back when rename fs-op fails",
    );
    // Original file must still exist (rename did not happen).
    assert!(
        std::path::Path::new(&harness.workspace_path).join("old.txt").is_file(),
        "original file must survive a failed rename",
    );
    Ok(())
}
```

### 测试 3: `delete_compensates_revision_when_fs_op_fails`

```rust
#[cfg(unix)]
#[test]
fn delete_compensates_revision_when_fs_op_fails() -> anyhow::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    let harness = empty_harness()?;
    write_file(&harness, "victim.txt", "going nowhere")?;
    let snapshot = harness.load()?;
    let victim_path = harness.child_path("victim.txt");

    let workspace_dir = std::path::Path::new(&harness.workspace_path).to_path_buf();
    let original_mode = fs::metadata(&workspace_dir)?.permissions().mode();
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(0o555))?;

    let result = harness.store.delete_node(
        &harness.db,
        &harness.workspace_path,
        &delete_request(&harness, &victim_path),
    );
    fs::set_permissions(&workspace_dir, fs::Permissions::from_mode(original_mode))?;

    let _error = result.expect_err("a blocked delete must fail");
    assert_eq!(
        super::read_revision(&harness.db, &workspace_key(&harness)?)?,
        snapshot.revision,
        "compensation must roll the revision back when delete fs-op fails",
    );
    assert!(
        std::path::Path::new(&harness.workspace_path).join("victim.txt").is_file(),
        "victim file must survive a failed delete",
    );
    Ok(())
}
```

**注意**:
- 每个 test 在 `result` 拿到后**立即**恢复 `0o755` 权限,无论 result 成功还是失败。原 TempDir 的 cleanup 需要写权限。
- `workspace_key(&harness)?` 是测试 helper(已存在,见 P0 #2 测试用法)。
- `delete_request` helper 已存在(line 1407)。

**验收**:
- `cargo test --lib workspace_files` —— 28 个原测试 + 3 个新测试 = 31 个。
- 在 Windows 主机上,`#[cfg(unix)]` 让 3 个新测试被跳过,实际跑 28。

**Commit**:`test(workspace_files): cover publish_mutation compensation paths`

## Step 7 — BACKEND_ROADMAP.md Task 4.1.1 备注

**文件**:`BACKEND_ROADMAP.md`

**改动**:在 Task 4.1.1 已有的 P0 fix 备注(line ~302,见 P0 #2 提交 `75edd50`)之后,追加 P1 follow-up 备注:
```
- **P1 follow-up (2026-08-04)**: Applied Approach B atomicity to `publish_mutation` callers (`create_node`, `rename_node`, `delete_node`). New `bump_then_mutate` helper bumps first, runs the fs-op in a closure, and best-effort compensates via `compensate_revision_lower` on fs-op failure. Removed now-dead `publish_mutation`. 3 unix-only compensation tests added (skipped on Windows, same limitation as P0 #2). Trellis task: `.trellis/tasks/08-04-publish-mutation-atomicity/`.
```

**Commit**:`docs(backend-roadmap): annotate Task 4.1.1 with P1 publish_mutation atomicity`

## Step 8 — 质量门禁 + 验证代理

**本地门禁**(顺序):
1. `cargo fmt --check` — 若失败先 `cargo fmt`。
2. `cargo clippy --all-targets -- -D warnings`。
3. `cargo test --lib workspace_files` — 28/28(Windows)或 31/31(unix)。
4. `cargo test --lib` — 244/244(Windows)或 247/247(unix)。

**验证代理**:`subagent_type="verification"`,传:
- 原始请求("继续修复 P1",目标是 `publish_mutation` atomicity)。
- 改动文件列表。
- 验证点:
  1. `bump_then_mutate` 存在,签名匹配 `F: FnOnce() -> Result<()>`。
  2. 三处 caller 都用闭包包装 fs-op,先 bump 后 mutate。
  3. `publish_mutation` 已删除(grep 应返回 0)。
  4. 现有 28 测试全绿。
  5. 3 个新 unix-only 测试存在(在 Windows 上跳过是预期的)。
  6. BACKEND_ROADMAP.md Task 4.1.1 加了 P1 备注。
- Windows 主机上的预期 verdict 是 PARTIAL(unix-only 测试无法跑),与 P0 #2 同样的接受度。

## Step 9 — 归档

`python .trellis/scripts/task.py archive 08-04-publish-mutation-atomicity --no-commit` → commit 归档移动 → 更新 memory(将 `publish_mutation` 从 P1 follow-up 列表中移除)。

## 风险与回滚

| 风险 | 缓解 |
|---|---|
| Closure 捕获 `&target` 时 borrow checker 报错 | 闭包按 `FnOnce` 捕获,`target` 是 stack-local `&Path`,生命周期覆盖闭包调用 |
| `delete_node` 闭包内 `?` 与 `match ... { ... Err(...) }` 混用导致类型不一致 | 全部以 `Result<()>` 统一,每个 arm 都返回 `Result<()>` |
| `publish_mutation` 删除后某处仍引用 | grep `publish_mutation` 在 Step 5 前后对比;clippy 也会报 dead-code |
| `rename` 在 read-only dir 上**可能成功**(Unix rename 不需要目标目录写权限,但需要**源父目录**写权限) | 测试用 read-only workspace dir = 源父目录,rename 应失败;若不失败,改用更细粒度的 failpoint |
| `delete` 在 read-only dir 上 `fs::remove_file` 同样依赖父目录写权限 | 同上;预期失败 |

**回滚策略**:Step 1-4 合并 commit 是最大改动单元;若发现回归,先 `git revert` 该 commit,三个 caller 回到原 publish_mutation 模式(功能仍工作,只是有 P1 bug)。
