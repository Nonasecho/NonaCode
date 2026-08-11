# Design — Workspace Document Save Atomicity (Task 4.1.1 P0)

## Decision summary

**Approach B: bump-first (CAS) → atomic_write → compensate on write failure.**

预 CAS 自增 revision 在前(成功 = 锁定新 revision 号),原始 `atomic_write` 在后;`atomic_write` 失败时执行 best-effort 补偿(CAS decrement 把 revision 拉回 base)。这是用户在 design 评审中明确选择的方案("先B后A":B 的 bump 在前,A 的 atomic_write 在后),优于原 design.md 中我推荐的 staging + 事务内 rename(原方案 D)。

| Open question | Decision | Rationale |
|---|---|---|
| 实现方案 | **B (bump-first + 补偿)**,放弃 D (staging + tx-internal rename)。 | B 的残余失败模式下乐观锁完整性更好(revision 只会"超前"文件,绝不会"落后",过期 save 必然 stale-check 失败而非静默覆盖);实现复杂度更低(仅 store.rs 改动,fs_util 零变更);atomic_write 原子语义保留不拆。 |
| Conflict vs Validation 错误码 | 保持双错误码:precheck 阶段保持 `validation("baseRevision", ...)`(读到的 revision 已超前 → 提交前 stale);CAS miss 使用 `conflict("workspace_document", ...)`(提交时被并发抢占)。 | 与当前 post-hoc Conflict 语义一致;前端 `WorkspaceDocumentController` 不显式 catch Conflict,异常向上传播(controller 仅校验响应 shape)。 |
| 事务行为 | 默认 `Deferred`。复用现有连接的 `busy_timeout(5s)`(`db/connection.rs:228`)让并发 CAS UPDATE 自然串行。 | 5 秒 busy handler 远超任何单次 UPDATE + atomic_write 耗时;`Immediate` 仅在"提前失败"语义上有意义,本任务目标是"串行化",Deferred + busy_timeout 已达成。 |
| 补偿策略 | Best-effort CAS decrement。`UPDATE workspace_file_state SET revision = ? WHERE key = ? AND revision = ?`(target=base, expected=new_revision)。affected_rows == 0 时仅 warn 日志,不报错。 | 补偿本身失败的概率远低于 atomic_write 失败的概率(单 UPDATE in tx vs 文件系统多 syscall)。两者同时失败 = 残余窗口,接受 + 文档化。 |
| 补偿失败(残余风险) | 接受 + 文档化。不引入 startup reconciliation。 | 严格的双层原子性需要文件系统协作的 WAL/journal,超出 P0 范围。B 的残余是"revision 超前 + 文件未变",乐观锁完整性保留(下次 save 因 stale 失败,用户 re-read 后自然恢复)。 |
| `atomic_write` 保留 | 完全不动。B 不需要拆分 atomic_write。 | B 复用 atomic_write 原子语义(temp + sync + rename),零改动。 |
| Mock parity | N/A。`MockWorkspaceFilesStore` 不存在(grep 无命中)。 | 本任务不引入新 contract,Mock 层不感知内部原子性。 |

## Why B over D (re-evaluation)

原 design.md 推荐方案 D(staging file + 事务内 rename + commit),主要理由是"残余窗口更短(微秒级)"。重新评估后,B 的优势更显著:

| 维度 | B (bump-first + 补偿) | D (staging + tx-internal rename) |
|---|---|---|
| 残余失败模式 | atomic_write 失败 **AND** 补偿失败 → 文件 OLD + revision NEW | rename 成功 **AND** commit 失败 → 文件 NEW + revision OLD |
| 残余状态下乐观锁 | **完整**(revision 已超前 → 下次 save(base=旧) precheck 失败,强制 re-read) | **可被绕过**(revision 落后 → 下次 save(base=旧) precheck 通过,可能覆盖中间内容) |
| 正常操作可观察窗口 | bump-commit 到 atomic_write-complete(毫秒级,但 revision "超前"是合法状态) | rename 到 commit(微秒级) |
| 实现复杂度 | **低** — store.rs 加 `bump_revision_cas` + `compensate_revision_lower`,save_document 重构,fs_util 零变更 | 中 — fs_util 加 3 个公共 helper + 单元测试,store.rs 加 publish_save,save_document 重构 |
| 代码改动面 | **小**(store.rs only) | 大(fs_util.rs + store.rs) |
| `atomic_write` 影响 | 无 | save_document 不再直接调用(由 publish_staging 替代) |
| 测试基础设施 | 复用现有 atomic_write 测试 + 现有 unix 0o555 failpoint 模式 | 需新增 publish_staging_with_failpoint test-only helper |
| 自愈性 | 下次 save(base=NEW) 成功,revision 推进 + 文件更新 | 下次 save(base=OLD) 成功(因 revision 未变),覆盖中间内容 |

**关键洞察**:D 的残余状态下 revision 落后于文件,意味着 stale base 仍能通过 precheck,乐观锁在该窗口被绕过。B 的残余状态下 revision 超前于文件,stale base 必然被 precheck 拒绝,乐观锁完整性保留。**B 在最坏情况下更安全**,即使其正常操作窗口略宽。

对于本地优先单用户应用,正常操作的毫秒级"revision 超前"窗口基本不可观察(UI 等 save 响应才 re-read)。B 的实现简单性 + 残余状态安全性使其成为更优选择。

## Architecture: CAS bump → atomic_write → compensate on failure

### 当前(缺陷)数据流

```
save_document
├── read_revision(db)  → current
├── if current != base_revision → ValidationError("baseRevision")
├── build_snapshot(current)
├── require_file_node / editable check
├── resolve_existing(target)
├── atomic_write(target, content)         ← 副作用 A:文件系统
├── bump_revision(db)                     ← 副作用 B:独立 DB 事务
│       (无条件 INSERT ... ON CONFLICT DO UPDATE revision = revision + 1)
├── if revision != base + 1 → ConflictError  ← post-hoc,文件已脏
└── build_snapshot(revision) / project / validate / return
```

缺陷:A 与 B 之间任何失败 → 文件已变 + revision 不变 → 下一次 save(base=旧) 仍通过 stale 校验 → 乐观锁被绕过。并发 save 互相覆盖,冲突检测 post-hoc 无效。

### 目标数据流(Approach B)

```
save_document
├── read_revision(db)  → current
├── if current != base_revision → ValidationError("baseRevision")
├── build_snapshot(current)
├── require_file_node / editable check
├── resolve_existing(target)
├── new_revision = match bump_revision_cas(db, key, base_revision)
│       │   ┌─ with_config_mut(conn) →
│       │   │     tx = conn.transaction()              ← 默认 Deferred
│       │   │     row = tx.query_row(                   ← CAS 单语句
│       │   │         "INSERT INTO workspace_file_state
│       │   │          (workspace_path_key, revision)
│       │   │          VALUES (?1, ?2)
│       │   │          ON CONFLICT(workspace_path_key) DO UPDATE SET
│       │   │              revision = workspace_file_state.revision + 1
│       │   │          WHERE workspace_file_state.revision = ?3
│       │   │          RETURNING revision",
│       │   │         [key, INITIAL+1, base], ...).optional()?
│       │   │     new_revision = match row:
│       │   │         Some(r) if r == base + 1 => r,
│       │   │         _ => return Conflict,             ← CAS miss
│       │   │     tx.commit()                           ← 副作用 B1:revision 已 bump
│       │   └─ returns Some(new_revision) | None
│       Ok(r) => r
│       None  => return ConflictError
├── match atomic_write(target, content)                ← 副作用 A:文件系统
│       Ok(()) => ()
│       Err(e) =>
│           compensate_revision_lower(db, key, new_revision, base_revision)
│               ↑ 副作用 B2:best-effort CAS decrement
│               ┌─ with_config_mut(conn) →
│               │     affected = conn.execute(
│               │         "UPDATE workspace_file_state SET revision = ?1
│               │          WHERE workspace_path_key = ?2 AND revision = ?3",
│               │         [base, key, new_revision])?
│               │     if affected == 0: tracing::warn!(...)  ← 并发已推进,无法回退
│               └─ returns ()  ← 永远 Ok(best-effort)
│           return Err(e)
└── build_snapshot(new_revision) / project / validate / return
```

**关键不变量**:
- CAS bump 成功前,文件**完全未触碰**。
- CAS bump 成功后到 atomic_write 完成,revision 为 NEW,文件为 OLD(revision 超前 — 可接受,乐观锁完整)。
- atomic_write 成功 → 文件为 NEW,revision 为 NEW — 一致状态。
- atomic_write 失败 → 触发补偿 → 文件为 OLD,revision 为 base(理想)或 NEW(补偿失败,残余风险)。

### CAS SQL 行为矩阵

`INSERT ... VALUES (?1=key, ?2=INITIAL+1=2) ON CONFLICT(key) DO UPDATE SET revision = revision + 1 WHERE revision = ?3=expected RETURNING revision`

| 现状 | expected | 行为 | 返回 |
|---|---|---|---|
| 无行(新 workspace) | `INITIAL_REVISION`(1) | INSERT 插入 revision=2 | `Some(2)` ✓ |
| 无行 | 5(用户传了错误 base) | INSERT 插入 revision=2(INSERT 路径不检查 expected) | **`Some(2)` ❌** |
| 行 revision=2 | 2 | CONFLICT → UPDATE WHERE revision=2 → revision=3 | `Some(3)` ✓ |
| 行 revision=3 | 2(并发抢先) | CONFLICT → UPDATE WHERE revision=2 不匹配 → no-op | `None` → Conflict ✓ |
| 行 revision=1 | 1 | CONFLICT → UPDATE WHERE revision=1 → revision=2 | `Some(2)` ✓ |

**矩阵暴露的缺陷**:第 2 行(无行 + expected > INITIAL)INSERT 路径不检查 expected。但前置 precheck `read_revision` 已经保证:无行时 `current = INITIAL = 1`,若 `base != 1` 则在 read_revision 后立即 ValidationError,根本进不到 CAS。因此 CAS 收到的 `(无行, expected > INITIAL)` 组合在正常调用路径下不可能发生。

防御性:在 SQL 之外加一行 Rust 守卫:`if new_revision != expected + 1 { rollback + Conflict }`。这样即使未来有新调用方(或 precheck 被改),CAS 路径仍然安全。

## 决策矩阵(为何选 B 而非其他方案)

| 方案 | 优点 | 缺点 | 选择 |
|---|---|---|---|
| **A. 现状 + post-hoc 检查** | 实现简单 | 乐观锁可被绕过;并发 save 互相覆盖;冲突检测 post-hoc 无效 | ❌ 当前缺陷 |
| **B. bump-first,失败补偿 revision** ✅ | 实现简单(仅 store.rs);残余状态下乐观锁完整(revision 只超前不落后);atomic_write 零改动;复用现有 unix 0o555 failpoint 测试模式 | 正常操作有毫秒级"revision 超前文件"窗口(本地单用户场景不可观察);补偿失败留下永久超前 revision(自愈于下次 save) | ✅ 选择 |
| **C. write-first + CAS bump(post-hoc)** | 文件已变可观察 | CAS 失败时文件已脏 → 无法回滚到旧内容 | ❌ |
| **D. write-staging → tx(CAS + rename)→ commit** | 正常操作可观察窗口最短(微秒);staging 失败零状态污染 | 残余状态(rename 后 commit 失败)revision 落后文件 → 乐观锁可被绕过;实现复杂(fs_util 改动 + 新 publish_save + save_document 重构) | ❌(用户评审否决) |
| **E. 双阶段 commit(intent log + completion log)** | 严格原子,可 startup 重放 | 引入 schema + 启动 reconciliation,远超 P0 范围 | ❌(后续 P1) |
| **F. 把文件存进 DB** | 严格 ACID | 文件是用户数据,不能存 config DB;违背"workspace 是真实文件源"契约 | ❌ |

## 失败模式与残余风险

| 失败点 | target 状态 | revision 状态 | 调用方观察 | 自愈 |
|---|---|---|---|---|
| precheck stale(read_revision != base) | 原文未动 | 未变 | ValidationError("baseRevision") | 用户 re-read |
| `bump_revision_cas` CAS miss | 原文未动 | 未变 | ConflictError | 用户 re-read |
| `bump_revision_cas` tx commit 失败 | 原文未动 | 未变(回滚) | io/UnknownError | 用户 retry |
| `atomic_write` staging 失败(磁盘满/权限) | 原文未动 | NEW(已 bump) | (补偿↓)→ io/PermissionDenied | 补偿成功则 revision 回 base;否则 revision 超前 |
| `atomic_write` rename 失败 | 原文未动 | NEW(已 bump) | (补偿↓)→ ValidationError/io | 同上 |
| 补偿成功 | 原文未动 | base(回退) | (原错误) | 一致,用户可 retry |
| 补偿失败(残余窗口) | 原文未动 | NEW(超前) | (原错误 + warn 日志) | 下次 save(base=NEW) precheck 失败 → 用户 re-read → retry with new base → 成功 |
| 全成功 | 新内容 | NEW | OK | 一致 |

**残余窗口处理**:
- 接受。触发条件:`atomic_write 失败 AND 补偿 UPDATE 失败`(两个独立罕见事件的合取)。
- 补偿失败时 revision 永久超前文件,但**乐观锁完整性保留**:任何携带旧 base 的 save 都会被 precheck 或 CAS 拒绝。
- 自愈:下次成功 save 推进 revision,文件更新,一致。
- 不在本任务引入 startup reconciliation。后续 P1 任务可考虑启动时扫描 staging 残留(已存在 `is_staging_name` 工具)。

**与当前缺陷的对比**:
- 当前缺陷:从 `atomic_write` 成功到 `bump_revision` 成功之间(毫秒级),且 bump_revision 失败后窗口**永久存在**直到下一次成功 save,**乐观锁被绕过**。
- 修复后(B):补偿失败时 revision 超前文件,**乐观锁完整**,自愈于下次成功 save。

净改进:残余状态下乐观锁从"可被绕过"变为"完整保留";触发条件从"bump_revision 单点失败"变为"atomic_write 失败 AND 补偿失败"。

## 兼容性

- **schema**:无变更。CAS 通过 `INSERT ... ON CONFLICT DO UPDATE ... WHERE ... RETURNING` 在现有 `workspace_file_state` 表上实现。SQLite 3.24+(ON CONFLICT)+ 3.35+(RETURNING)均支持,`src-tauri/Cargo.toml` 锁定的 rusqlite-bundled SQLite 版本远超此基线。
- **contract**:`SaveWorkspaceDocumentRequest` / `SaveWorkspaceDocumentResult` shape 不变。
- **IPC**:`workspace_document_save` command 签名不变。
- **错误码**:
  - stale base precheck:保持 `ValidationError("baseRevision")`(语义未变)。
  - CAS miss(并发抢占):新出现 `Conflict("workspace_document")`。前端 controller 不显式 catch,异常向上传播 — 与当前 post-hoc Conflict 行为完全一致(只是触发时机从 post-write 提前到 pre-write)。
- **Mock**:`MockWorkspaceFilesStore` 不存在,无需 parity 更新。
- **测试**:`preserves_original_on_atomic_write_failure`(unix 0o555 路径)继续通过 — atomic_write 在 read-only 目录下创建 staging 失败(PermissionDenied from `OpenOptions::create_new`),触发补偿路径,B 的 save_document 在补偿成功后返回原错误,文件未动,revision 回退到 base。

## 测试策略

### 新增 store.rs 集成测试

- `document_save_cas_handles_first_save_on_fresh_workspace`(新):无 `workspace_file_state` 行 + base=1 → 成功 revision=2 + 文件更新 + 行已创建。
- `document_save_rejects_concurrent_overwrite_via_cas`(新):手动 INSERT 一行 revision=2,然后 save_document(base=1) → CAS miss → Conflict,文件**未变**。
- `document_save_compensates_revision_when_atomic_write_fails`(新,unix-only,0o555 目录权限):save_document 触发 atomic_write 失败 → 验证 revision 已回退到 base,文件未动。**核心新测试,证明补偿路径正确**。
- `document_save_cas_handles_missing_row_with_high_base_via_precheck`(新):无行 + base=5 → precheck(读到 INITIAL=1)直接 ValidationError,不进入 CAS。
- `document_save_rejects_stale_base_revision`(已存在,继续通过)。
- `document_save_replaces_content_atomically_and_bumps_revision`(已存在,继续通过)。

### fs_util.rs 单元测试

**无新增**(B 不改动 fs_util)。

### 现有测试(必须保持绿色)

- `document_save_replaces_content_atomically_and_bumps_revision`:正常路径。
- `document_save_rejects_stale_base_revision`:precheck 拒绝。
- `document_save_enforces_the_size_bound`:不变。
- `document_save_rejects_read_only_documents`:不变。
- `preserves_original_on_atomic_write_failure`(unix / non-unix 双版本):**新增 assertion** revision 已回退到 base(原测试只断言文件未动)。

### 验证代理关注点(预期)

预期验证代理会重点检查:
1. CAS SQL 的 expected 行为是否被 precheck 完整覆盖(即"无行 + high base"路径是否真的不可达)— 防御性 Rust 守卫已覆盖。
2. 补偿路径在所有 atomic_write 失败模式下都被调用(staging 创建失败 / rename 失败)。
3. 补偿失败(affected_rows == 0)是否仅 warn 不报错(best-effort 语义)。
4. 残余 commit-after-bump 窗口的文档化(✓ 已记录)。
5. `atomic_write` 未被修改(✓ B 不触碰 fs_util)。

## 实现路径(高层)

详细步骤见 `implement.md`。本节仅列高层里程碑:

1. **store.rs 新增 `bump_revision_cas`**(CAS-guarded bump + Rust 守卫)。编译通过。
2. **store.rs 新增 `compensate_revision_lower`**(best-effort CAS decrement)。编译通过。
3. **store.rs 重构 `save_document`**:CAS bump → atomic_write → 失败时补偿。保留 `bump_revision` 给 `publish_mutation` 继续使用。
4. **store.rs 新增集成测试**(见上节)+ 更新 `preserves_original_on_atomic_write_failure` 的 assertion。
5. **BACKEND_ROADMAP.md** 更新 Task 4.1.1 状态备注。
6. **质量门禁 + 验证代理**。
