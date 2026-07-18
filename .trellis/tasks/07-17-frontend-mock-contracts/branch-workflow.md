# 功能分支、测试与单提交合并规范

Task: `07-17-frontend-mock-contracts`

## 1. 一项子任务对应一个本地功能分支

每个子任务必须从**依赖任务已经合入后的最新 `master`** 创建自己的分支：

```powershell
git switch master
git status --short
git switch -c <task.branch>
```

创建分支前工作区必须干净。不得在一个功能分支混入另一个子任务的文件和需求。

## 2. 分支内允许多次提交

开发、试验、测试和修复都在功能分支完成。分支内允许：

- 小步实现提交；
- 测试提交；
- 评审修复提交；
- WIP 提交。

主分支不接收这些中间提交。已知 bug 必须在功能分支内修复并重跑该任务的完整 Test Gate。

## 3. 合入前完整验证

每个子任务至少执行：

```powershell
pnpm test --run
pnpm build
```

涉及真实 Tauri Workspace/Pipeline 的任务还必须执行任务文档中的桌面冒烟。涉及交互场景的任务必须逐项验证自己的 scenario，不得只跑 happy path。

如果 `master` 在开发期间前进：

```powershell
git fetch --all --prune
git rebase master
```

解决冲突后必须重新跑完整 Test Gate。若仓库没有远程，仅以本地最新 master 为准。

## 4. 压缩为一个功能提交

验证通过后，将功能分支相对 master 的所有实现/测试/文档提交压缩为一个提交。推荐：

```powershell
git rebase -i master
```

保留第一条为 `pick`，其余改为 `fixup`/`squash`。压缩后的最终提交信息必须使用子任务 PRD 中的 `Final Main Commit`。

禁止把多个子任务一起压缩成一个提交；也禁止一个子任务最终向 master 留下多个实现提交。

## 5. Fast-forward 合入 master

压缩后再次执行 Test Gate，然后：

```powershell
git switch master
git merge --ff-only <task.branch>
```

这样 master 对该子任务只增加一个完整功能提交，不产生额外 merge commit。

合入后再次执行最小主分支验证，确认成功再删除本地功能分支：

```powershell
git branch -d <task.branch>
```

## 6. 失败与回滚

- 测试失败：留在功能分支修复，不合入 master。
- 需求未满足：留在功能分支继续开发，不以“后续补 bug”作为验收。
- 合入后立即发现严重问题：优先 `git revert <single-feature-commit>`，因为每个功能只有一个原子提交。
- 合入后未来才发现的新 bug：必须新建独立 bug task 和 bugfix 分支。任何流程都不能数学上保证永远没有后续 bug；禁止为了伪装“零 bug”重写已共享的主分支历史。

## 7. 子任务完成定义

一个子任务只有同时满足以下条件才算完成：

1. PRD Acceptance Criteria 全部满足；
2. 实现代码、测试和必要 spec 同分支完成；
3. 子任务 Test Gate 全部通过；
4. 无已知未处理缺陷或临时 TODO；
5. 分支提交已压缩为一个；
6. 已通过 `--ff-only` 合入 master；
7. master 最小回归验证通过。

## 8. task.json 最终提交哈希规则

`task.json` 如果与任务实现位于同一个最终提交中，就无法在该提交内可靠保存自身最终 commit hash：写入 hash 会改变文件内容并产生新的 hash，形成自引用循环。

因此：

- 当前任务的 `commit` 可以保持 `null`；
- 最终提交必须使用 PRD 约定的 commit message，并添加 `Task-Id: <roadmap-id>` trailer；
- Git history 是最终提交身份的事实源；
- 只有后续独立治理任务可以回填先前任务的完整 hash；
- 禁止 amend 已共享的 master 提交，只为补写 task.json hash；
- 回溯登记必须同时记录 planned/actual branch 与 commit message，不得伪造历史。
