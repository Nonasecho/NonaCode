# Design — `publish_mutation` Atomicity (P1 follow-up to P0 #2)

## 决策表

| 决策 | 选项 | 选定 | 理由 |
|---|---|---|---|
| Bump 方式 | A. 仍用无条件 `bump_revision`;B. 改用 `bump_revision_cas` | **A** | mutation 不接受客户端 `base_revision`,无 CAS 语义 |
| Bump 顺序 | A. fs-op 之后 bump;B. fs-op 之前 bump | **B** | 当前 bug 的根因就是顺序;bump-first 才能在 fs-op 失败时回滚 |
| 回滚策略 | A. 不回滚;B. best-effort CAS decrement | **B** | 与 P0 #2 一致;保护"revision N → 真实磁盘状态"不变量 |
| Helper 形态 | A. 闭包 `bump_then_mutate<F>`;B. 三处直接 inlining bump + compensate | **A** | 三处逻辑完全同构,helper 避免重复;closure 让 fs-op 错误自然传播 |
| Helper 位置 | A. 自由函数 `fn bump_then_mutate`;B. `impl WorkspaceFileTreeStore` 方法 | **A** | 与 `bump_revision`/`compensate_revision_lower` 同级,无需 `&self` |
| 删除 `publish_mutation` | A. 保留;B. 删除 | **B** | 三个 caller 全改后是死代码;保留只增困惑 |
| 测试平台策略 | A. 跨平台模拟 fs-op 失败;B. unix-only `#[cfg(unix)]` | **B** | Windows 的 `set_permissions(0o555)` 不能可靠阻止 rename/remove;与 P0 #2 保持一致 |

## Helper 实现

紧邻 `bump_revision` 之后插入(约 line 678):

```rust
/// Bumps the workspace file revision, then runs `fs_op`. If `fs_op` fails,
/// rolls the bump back via `compensate_revision_lower` (best-effort, errors
/// logged + swallowed) so the revision counter stays aligned with on-disk
/// state. Returns the new revision on success, or the original `fs_op`
/// error on failure.
///
/// Mirrors the Approach B pattern from `save_document` (P0 #2), but without
/// CAS — mutations are not optimistic-lock ops; the bump is purely a cache
/// invalidation signal, so a stale expected value is impossible by
/// construction (we just bumped it).
fn bump_then_mutate<F>(db: &AppDatabase, workspace_key: &str, fs_op: F) -> Result<i64>
where
    F: FnOnce() -> Result<()>,
{
    let new_revision = bump_revision(db, workspace_key)?;
    if let Err(fs_err) = fs_op() {
        // Best-effort rollback; never masks `fs_err`.
        if let Err(compensate_err) =
            compensate_revision_lower(db, workspace_key, new_revision, new_revision - 1)
        {
            tracing::warn!(
                target: "workspace_files",
                workspace_key,
                new_revision,
                error = %compensate_err,
                "compensation failed after fs-op failure; revision may be ahead of disk",
            );
        }
        return Err(fs_err);
    }
    Ok(new_revision)
}
```

## 三处 caller 改造

### `create_node` (line 211-242)

**之前**:
```rust
let parent_path = parent.path.clone();
let target = scope.scope.resolve_new_child(&parent_path, &name)?;
match kind {
    FileTreeNodeKind::File => create_new_file(&target)?,
    FileTreeNodeKind::Directory => create_new_dir(&target)?,
}

let selected_path = join_display_path(&parent_path, &name, scope.separator);
self.publish_mutation(db, &scope, selected_path)
```

**之后**:
```rust
let parent_path = parent.path.clone();
let target = scope.scope.resolve_new_child(&parent_path, &name)?;
let new_revision = bump_then_mutate(db, &scope.workspace_key, || match kind {
    FileTreeNodeKind::File => create_new_file(&target),
    FileTreeNodeKind::Directory => create_new_dir(&target),
})?;

let selected_path = join_display_path(&parent_path, &name, scope.separator);
let snapshot = build_snapshot(&scope, new_revision)?;
Ok(FileTreeMutationResult {
    workspace_path: scope.workspace_path.clone(),
    snapshot,
    selected_path,
})
```

### `rename_node` (line 244-271)

**之前**:
```rust
let source = scope.scope.resolve_mutation_target(&node_path, FsEntryKind::Any)?;
let target = scope.scope.resolve_new_child(&parent_path, &name)?;
fs::rename(&source, &target).context("rename workspace entry")?;

let selected_path = join_display_path(&parent_path, &name, scope.separator);
self.publish_mutation(db, &scope, selected_path)
```

**之后**:
```rust
let source = scope.scope.resolve_mutation_target(&node_path, FsEntryKind::Any)?;
let target = scope.scope.resolve_new_child(&parent_path, &name)?;
let new_revision = bump_then_mutate(db, &scope.workspace_key, || {
    fs::rename(&source, &target).context("rename workspace entry")
})?;

let selected_path = join_display_path(&parent_path, &name, scope.separator);
let snapshot = build_snapshot(&scope, new_revision)?;
Ok(FileTreeMutationResult {
    workspace_path: scope.workspace_path.clone(),
    snapshot,
    selected_path,
})
```

### `delete_node` (line 273-307)

**之前**:
```rust
let target = scope.scope.resolve_mutation_target(&node_path, FsEntryKind::Any)?;
match no_follow_kind(&target, "workspace_entry")? {
    NoFollowKind::Directory => {
        fs::remove_dir_all(&target).context("delete workspace directory")?
    }
    NoFollowKind::File => fs::remove_file(&target).context("delete workspace file")?,
    NoFollowKind::Link => {
        return Err(
            ServiceError::validation("path", "workspace links cannot be deleted").into(),
        )
    }
}

self.publish_mutation(db, &scope, selected_path)
```

**之后**:
```rust
let target = scope.scope.resolve_mutation_target(&node_path, FsEntryKind::Any)?;
let new_revision = bump_then_mutate(db, &scope.workspace_key, || match no_follow_kind(&target, "workspace_entry")? {
    NoFollowKind::Directory => {
        fs::remove_dir_all(&target).context("delete workspace directory")
    }
    NoFollowKind::File => fs::remove_file(&target).context("delete workspace file"),
    NoFollowKind::Link => Err(ServiceError::validation("path", "workspace links cannot be deleted").into()),
})?;

let snapshot = build_snapshot(&scope, new_revision)?;
Ok(FileTreeMutationResult {
    workspace_path: scope.workspace_path.clone(),
    snapshot,
    selected_path,
})
```

**注意**:`delete_node` 的 closure 内部用 `?` 传播 `no_follow_kind` 错误,这是允许的(closure 返回 `Result<()>`)。语义与原代码一致 —— Link 类型原本就 `return Err`,现在变成 `Err(...)` 从 closure 返回。

### `publish_mutation` 删除

**之前** (line 420-433):
```rust
fn publish_mutation(&self, db, scope, selected_path) -> Result<FileTreeMutationResult> {
    let revision = bump_revision(db, &scope.workspace_key)?;
    let snapshot = build_snapshot(scope, revision)?;
    Ok(FileTreeMutationResult { ... })
}
```

**之后**:整段删除。三个 caller 已直接构造 `FileTreeMutationResult`。

## 失败模式矩阵

| 场景 | 当前行为 | 修复后 |
|---|---|---|
| fs-op 成功 + bump 成功 | revision +1,磁盘已变 | 同(reorder 不改变结果) |
| fs-op 成功 + bump 失败 | **磁盘变但 revision 不变**(bug) | bump 已先成功,此场景不可能 |
| fs-op 失败 + bump 未调用 | revision 不变,磁盘未变 | 同(现在 bump 已发生但被补偿回滚) |
| fs-op 失败 + 补偿失败 | N/A | revision 永久领先磁盘 1,**不影响正确性**(下次 op 又会 +1);log warn |

## 残余窗口分析

**修复前**:fs-op 成功后到 bump 返回前,存在"磁盘变 revision 不变"窗口(毫秒级)。
**修复后**:bump 成功后到 fs-op 完成前,存在"revision 已 +1 磁盘未变"窗口(毫秒级)。若此窗口内客户端读 file tree:
- 客户端拿到 new revision → 触发重读 → 看到旧磁盘状态 → 缓存"new revision 对应旧磁盘"。
- 等 fs-op 完成后,磁盘已变,但客户端 revision 仍是 new,不会重读 → **缓存脱节**。

**残余风险**:与 P0 #2 完全对称,接受度相同。彻底消除需要分布式事务或文件系统 revision 内嵌,超出本任务范围。

## 兼容性

- API 签名不变 → 对 Tauri command 层、前端契约零影响。
- revision 数字序列语义不变(每次 op +1)→ 客户端缓存逻辑不变。
- 错误返回值不变 → 调用方错误处理不变。

## 测试策略

- **保留现有 28 个测试**:断言不变,新实现应原样通过。
- **新增 3 个 unix-only 测试**:模仿 P0 #2 的 `document_save_compensates_revision_when_atomic_write_fails` 模式:
  - 用 `fs::set_permissions(workspace_dir, 0o555)` 让 fs-op 失败。
  - 断言 `read_revision(...) == snapshot.revision`(补偿回滚)。
  - `#[cfg(unix)]` gate;在 Windows 上跳过。
- 不增加 Windows-only 测试(Windows 权限模型不可靠)。

## 详细步骤

见 `implement.md`。
