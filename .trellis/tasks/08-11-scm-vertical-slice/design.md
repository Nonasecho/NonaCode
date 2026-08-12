# SCM Vertical Slice — Technical Design

## Decision summary

| 决策点 | 选择 | 理由 |
|---|---|---|
| Git 库 | `gix`（纯 Rust） | 无 C 依赖，编译/链接简单，安全审查门槛低 |
| load 深度 | 完整四区（staged/unstaged/untracked/conflicted） | 对齐 Mock 可见行为，通过 domain validator |
| 取消 | 不实现 | Mock 不支持；spawn_blocking 不卡 UI；独立增强 |
| fixture 造法 | 系统 `git` 命令造临时 repo | CI 环境普遍有 git；纯 Rust 造 repo 复杂度高 |
| 持久化 | 无 DB migration | SCM 是只读投影，不持久化状态 |

## 架构：数据流

```
TS adapter (TauriScmService)
  └─ invoke('scm_load', { input })
       └─ Rust command (scm_load, async)
            └─ spawn_blocking ──────────────┐
                                             │ (blocking pool)
             ScmStore::load(authorized, input)
               └─ WorkspacePathScope 校验路径
               └─ git_ops::open_repo(path)
                    └─ gix::discover(path) → Option<Repo>
                         │
               ┌─────────┴──────────┐
               │ None               │ Some(repo)
               ↓                    ↓
          no-repository        git_ops::read_status(repo)
          哨兵返回              + read_branches(repo)
                                → 组装 ScmWorkspaceSnapshot
                                   (排序 + counts + validator 兼容)
```

## 关键设计：gix status 四区映射

gix 的 `repo.status(UntrackedFiles::Standard)` 单次调用产出 `Item` 列表，每个 Item 可能同时携带多个通道的状态。映射规则：

| gix 信号 | GitChangeArea | GitChangeStatus |
|---|---|---|
| head→index 有差异 | `staged` | added/modified/deleted/renamed（按变更类型） |
| index→worktree 有差异 | `unstaged` | modified/deleted/renamed |
| index→worktree conflict | `conflicted` | conflicted |
| 文件不在 index（untracked） | `untracked` | untracked |

**注意一个文件可能同时在 staged 和 unstaged**（部分暂存）：Mock 用 `working:staged:<nodeId>` 和 `working:unstaged:<nodeId>` 两个不同 id 区分；真实后端用 `staged:<path>` / `unstaged:<path>` 类似格式保证 id 唯一。

**additions/deletions 计算**：
- binary 文件 → 归零（与 Mock 一致）
- 文本文件 → 读 HEAD 版本与工作区版本，简单行差分（`+`/`-` 计数）
- 超过 `MAX_GIT_DIFF_RENDER_BYTES`/`LINES` → 归零（与 Mock 一致，避免大文件 OOM）
- staged 的增删 = HEAD vs index；unstaged 的增删 = index vs worktree

## 关键设计：domain validator 兼容

Rust 产出的 snapshot 必须通过 TS 端 mapper 调的 `scmWorkspaceSnapshotValidationError`。硬性要求：

1. **排序**：`compareGitChanges` —— area 顺序 `staged < unstaged < untracked < conflicted < commit`，再按 `path` 字典序，再按 `id` 字典序。Rust 侧组装后必须 `sort_by` 同样的 key。
2. **counts 自洽**：`counts = gitChangeCounts(changes)` 逐字段相等。Rust 侧不自己算 counts，而是让 TS mapper 重算（或 Rust 侧用同样公式算后 TS 校验通过即可）。
3. **id 唯一**：用 `<area>:<path>` 格式，保证四区之间不撞。
4. **state↔changes**：`clean` → 0 changes；`ready` → ≥1 change；`no-repository` → 不含 branch/commit/changes。
5. **history 降序**：commit 按 `authoredAt` 降序排列。

## 关键设计：history 的 commit 差异统计

每个 commit 的 `additions`/`deletions`/`changes` 需要 diff 该 commit 与其第一个 parent。
- root commit（无 parent）→ 与空树 diff
- 多 parent（merge）→ 与第一个 parent diff（与 git 默认行为一致）
- binary → 归零
- 超大 diff → 归零

`changes` 字段是 `GitChange[]`（commit-area），包含该 commit 修改的每个文件的 area='commit' 变更记录。

## 关键设计：路径安全

复用 `services/security/path_scope.rs::WorkspacePathScope`：
1. command 层先 `active_workspace_path(&state)` 拿到授权 workspace 路径。
2. store 层用 `WorkspacePathScope::new(&authorized.path)` 建 scope。
3. `gix::discover(&workspace_path)` 在 scope 根目录发现仓库。
4. 若 discover 找到的 repo 根在 workspace 之外（`.git` 在上层目录）→ 拒绝（返回 validation error），避免读取 workspace 外的数据。

## 关键设计：错误模型

| 场景 | Rust ServiceError | → CommandError code | TS AppErrorCode |
|---|---|---|---|
| 非 git 仓库 | （不是错误，返回哨兵 snapshot） | — | — |
| 分支不存在 | `NotFound { resource: "branch" }` | NotFound | NOT_FOUND |
| 路径越界 | `Validation { field: "workspacePath" }` | ValidationError | VALIDATION_ERROR |
| gix 内部错误 | `anyhow` 透传 | UnknownError | UNKNOWN_ERROR |

后端 detail 一律不透传到前端（沿用 `CommandError::classify` 的全局安全策略）。

## 大仓库保护

| 资源 | 上限 | 超限行为 |
|---|---|---|
| changes 数量 | 5000 | 截断 + `tracing::warn!` |
| history commit 数量 | 500 | 截断 + `tracing::warn!` |
| 单文件 diff bytes | 262144 | additions/deletions 归零 |
| 单文件 diff lines | 10000 | additions/deletions 归零 |

## rollout / rollback

- **rollout**：`createDefaultRuntimeConfig` 里 `scm: 'tauri'`，默认启用真实后端。
- **rollback**：把 `scm` 改回 `'mock'`（或通过 RuntimeConfig feature override），`createAppServices` 三元回退到 `MockScmService`。Mock 完整保留，不删除。

## 不涉及

- migration（SCM 无持久化）
- GitReview（Task 4.3.1）
- 写操作
- 取消（AbortSignal）
