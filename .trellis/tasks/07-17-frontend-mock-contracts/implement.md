# Implement：前端 Mock 契约层与页面原型

> [!IMPORTANT]
> **Approved Execution Override（2026-07-18）**
>
> 下方旧线性清单不再作为执行队列。只允许执行 `mock-first-task-roadmap.md` 中依赖已满足、且已经创建正式 Trellis 目录的单个原子任务。父任务 children 采用增量登记，禁止预先登记尚不存在的未来任务目录，也禁止继续执行标记为 `superseded` 或已从批准范围排除的任务。T04、R01、R02 已退役，不得创建任务目录。

Task: `07-17-frontend-mock-contracts`

## 0. 父任务定位

本任务改为集成父任务，不直接承载大块代码实现。每个可独立测试的能力拆为一个 child task：

- 一个 child task 对应一个本地功能分支；
- 分支内允许多次开发/测试/修复提交；
- 验收通过后压缩为一个功能提交；
- 使用 `git merge --ff-only` 合入 master；
- master 对每个 child 最终只保留一个完整功能提交。

完整 Git 流程见 `branch-workflow.md`。

## 1. 子任务执行顺序

| 顺序 | 子任务 | 分支 | 独立验收能力 | 最终主分支提交 |
|---:|---|---|---|---|
| 1 | `07-17-frontend-test-harness` | `test/frontend-test-harness` | 测试运行器、DOM setup、smoke test | `test(frontend): add deterministic test harness` |
| 2 | `07-17-frontend-service-composition` | `refactor/frontend-service-composition` | 数据源配置、共享契约、服务装配 | `refactor(frontend): add service contracts and runtime composition` |
| 3 | `07-17-workspace-api-adapter` | `refactor/workspace-api-adapter` | Workspace Tauri/Mock Adapter 与竞态保护 | `refactor(frontend): move workspace behind typed adapter` |
| 4 | `07-17-pipeline-api-adapter` | `refactor/pipeline-api-adapter` | Pipeline Ledger Adapter 与创建流程封装 | `refactor(frontend): move pipeline ledger behind typed adapter` |
| 5 | `07-17-mock-scenario-runtime` | `feat/mock-scenario-runtime` | 确定性 fixture、时钟、事件、reset | `feat(frontend): add deterministic mock scenario runtime` |
| 6 | `07-17-mock-chat-thread-ui` | `feat/mock-chat-thread-ui` | 单工作空间 Mock 对话、发送、streaming | `feat(frontend): add mock persistent chat thread` |
| 7 | `07-17-mock-history-search-ui` | `feat/mock-history-search-ui` | 仅 user 搜索、分页、定位和高亮 | `feat(frontend): add mock user-history search and navigation` |
| 8 | `07-17-mock-pipeline-detail-ui` | `feat/mock-pipeline-detail-ui` | 多 Pipeline、时间线、审计打回和重试 | `feat(frontend): add mock pipeline detail and stage timeline` |
| 9 | `07-17-mock-stage-config-ui` | `feat/mock-stage-config-ui` | 阶段/模型/mode/policy/path 设置 | `feat(frontend): add mock stage and model configuration` |
| 10 | `07-17-mock-memory-ui` | `feat/mock-memory-ui` | Memory 列表、搜索、冲突和 quota | `feat(frontend): add mock memory management surface` |
| 11 | `07-17-mock-skills-ui` | `feat/mock-skills-ui` | Skills、ClawHub、冲突和阶段绑定 | `feat(frontend): add mock skills and ClawHub surface` |

顺序是默认集成顺序。存在明确 depends_on 的任务必须等待依赖合入 master；无直接依赖的 UI 任务也应从最新 master 建分支，避免最后堆积大规模冲突。

## 2. 每个子任务统一生命周期

### 2.1 开始前

- [ ] 依赖任务已通过验收并合入 master。
- [ ] master 工作区干净。
- [ ] 从最新 master 创建 `task.json.branch` 指定的本地分支。
- [ ] 将该 child task 切换为 `in_progress`，父任务保持 planning/in_progress 集成状态。

### 2.2 分支内开发

- [ ] 只实现当前 child PRD 范围。
- [ ] 测试与实现同分支完成。
- [ ] 分支内允许多个 WIP/修复提交。
- [ ] 已知缺陷在本分支解决，不以“后续 bugfix”替代验收。
- [ ] 必要规范更新与该功能一起完成。

### 2.3 合入前

- [ ] Child Acceptance Criteria 全部满足。
- [ ] `pnpm test --run` 通过。
- [ ] `pnpm build` 通过。
- [ ] 子任务指定的浏览器/Tauri 冒烟通过。
- [ ] 无未解释 TODO、临时 fixture 和跨任务文件。
- [ ] 如果 master 已前进，rebase master 后重新执行完整测试。

### 2.4 合入

- [ ] 将 child 分支相对 master 的提交压缩为 PRD 指定的一个最终提交。
- [ ] 压缩后重新跑完整 Test Gate。
- [ ] 使用 `git merge --ff-only <branch>` 合入 master。
- [ ] 在 master 跑最小回归。
- [ ] 记录最终 commit hash，归档 child task，删除本地功能分支。

## 3. 父任务最终验收

全部 children 合入后，父任务只执行集成验收，不新增未规划功能：

- [ ] `App.tsx` 不再承载所有领域 DTO、Mock 和直接 IPC。
- [ ] 展示组件不直接调用 `invoke()`。
- [ ] Workspace/Pipeline 真实 Tauri 模式可用。
- [ ] Chat/Search/Pipeline Runtime/Stage/Memory/Skills Mock 场景可重置且稳定。
- [ ] 各 feature 可在装配层独立选择 Mock/Tauri。
- [ ] `pnpm test --run`、`pnpm build` 全量通过。
- [ ] Tauri Workspace/Pipeline 回归通过。
- [ ] 浏览器全 Mock 页面逐项验收通过。
- [ ] 更新 frontend spec 和最终契约清单。

## 4. 质量原则

流程可以大幅降低“功能合入后立刻补已知 bug”的概率，但不能承诺软件永远没有后续缺陷。合入后新发现的问题必须建立独立 bug task 和 bugfix branch；禁止改写已经进入共享 master 的历史来伪装零缺陷。
