# NonaCode 开发规范

本文档汇总 NonaCode 项目的核心开发约定，适用于所有贡献者和 AI 辅助开发会话。

---

## 1. 任务拆分原则

### 1.1 按可独立测试的功能拆分

每个子任务必须：

- **功能完整**：可独立编译、测试、验证
- **单一职责**：只解决一个明确的技术问题
- **可回滚**：合入后可通过单次 `git revert` 安全撤销

### 1.2 拆分粒度

**好的拆分**：
- 添加测试基座（Vitest + jsdom + Testing Library）
- 实现服务接口抽象层
- 添加 AppError 统一错误类型

**不好的拆分**：
- "完成前端所有 Mock"（太大）
- "修复测试"（不是功能）
- "优化代码"（太模糊）

### 1.3 依赖顺序

子任务之间必须有清晰的依赖关系，后续任务从**依赖任务已合入的最新 master** 创建分支。

---

## 2. Git 分支与提交规范

完整文档：`.trellis/tasks/07-17-frontend-mock-contracts/branch-workflow.md`

### 2.1 一任务一分支

```powershell
git switch master
git status --short  # 确保工作区干净
git switch -c <task.branch>
```

分支命名：
- 新功能：`feat/<scope>-<feature>`
- 测试：`test/<scope>`
- 重构：`refactor/<scope>`
- Bug 修复：`fix/<scope>-<issue>`

### 2.2 分支内允许多次提交

功能分支内允许：
- 小步实现提交
- 试验性提交
- 测试补充提交
- 评审修复提交
- WIP 提交

**重要**：已知 bug 必须在功能分支内修复，不得带 bug 合入主分支。

### 2.3 提交信息格式

```
type(scope): description

[可选的详细说明]
```

**Type 类型**：
- `feat`: 新功能
- `fix`: Bug 修复
- `test`: 测试相关
- `docs`: 文档
- `refactor`: 重构
- `chore`: 构建/工具/配置

**Scope 范围**（可选）：
- `frontend`: 前端
- `backend`: Rust 后端
- `db`: 数据库
- `workspace`: 工作空间
- `pipeline`: Pipeline

**示例**：
```
test(frontend): add deterministic test harness
feat(backend): implement Memory CRUD service
refactor(frontend): extract service composition layer
```

### 2.4 合入前验证

每个子任务合入前必须执行：

```powershell
pnpm test --run
pnpm build
```

涉及真实 Tauri 功能的任务还需执行桌面冒烟测试。

### 2.5 压缩为单一提交

验证通过后，将功能分支的所有提交压缩为一个：

```powershell
git rebase -i master
```

- 保留第一条为 `pick`
- 其余改为 `fixup` 或 `squash`
- 最终提交信息使用任务 PRD 中的 `Final Main Commit`

### 2.6 Fast-forward 合入主分支

```powershell
git switch master
git merge --ff-only <task.branch>
```

合入后再次验证：

```powershell
pnpm test --run
pnpm build
```

确认通过后删除功能分支：

```powershell
git branch -d <task.branch>
```

### 2.7 主分支保护

**禁止**：
- 直接在 `master` 提交
- 一个功能分支包含多个不相关任务
- 一个任务拆成多个提交合入主分支
- 带已知缺陷合入主分支
- 合入后立即修 bug（应在分支内完成）

**允许**：
- 功能分支内多次提交
- 压缩后的单一功能提交 fast-forward 合入

---

## 3. 质量门要求

### 3.1 前端质量门

详见：`.trellis/spec/frontend/quality-guidelines.md`

**最低标准**：
- `pnpm test --run` 全部通过
- `pnpm build` 编译成功
- 无 TypeScript 类型错误
- 无 ESLint 警告（如已启用）

**测试要求**：
- 单元测试覆盖核心逻辑
- 组件测试验证 UI 行为
- Mock 必须在模块边界声明，不得泄漏到生产代码
- 禁止无断言的伪测试

### 3.2 后端质量门

**最低标准**：
- `cargo build` 编译成功
- `cargo test` 全部通过
- `cargo clippy` 无警告
- 数据库迁移可前滚后滚

### 3.3 集成验证

涉及 Tauri IPC、数据库、文件系统的功能必须执行端到端冒烟测试。

---

## 4. 子任务完成定义

一个子任务只有同时满足以下条件才算完成：

1. ✅ PRD Acceptance Criteria 全部满足
2. ✅ 实现代码、测试和必要文档同分支完成
3. ✅ 子任务质量门全部通过
4. ✅ 无已知未处理缺陷或临时 TODO
5. ✅ 分支提交已压缩为一个
6. ✅ 已通过 `--ff-only` 合入 master
7. ✅ master 最小回归验证通过

---

## 5. 失败与回滚

### 5.1 合入前发现问题

- 留在功能分支修复
- 重新跑完整质量门
- 不以"后续补 bug"作为验收

### 5.2 合入后立即发现问题

优先使用：

```powershell
git revert <single-feature-commit>
```

因为每个功能只有一个原子提交，回滚干净且安全。

### 5.3 合入后未来才发现的 bug

必须：
- 新建独立 bug task
- 创建独立 bugfix 分支
- 遵循相同的分支工作流

**禁止**：
- 重写已共享的主分支历史
- 为了伪装"零 bug"篡改提交记录

---

## 6. AI 辅助开发约定

### 6.1 会话开始时

AI 应主动读取：
1. 本文档（`development-guidelines.md`）
2. 相关任务的 `task.json` 和 `implement.md`
3. 质量规范文档（`frontend/quality-guidelines.md` 等）

### 6.2 执行任务时

AI 必须：
- 创建功能分支后才开始编码
- 在分支内完成所有开发和测试
- 合入前完整验证质量门
- 压缩提交并 fast-forward 合入
- 更新 `task.json` 状态；若任务 artifact 与实现处于同一最终提交，`commit` 可保持 `null`，以 Git history + `Task-Id` trailer 为事实源，禁止为自引用 hash 改写共享历史

### 6.3 切换会话时

规范文档的权威性高于会话记忆，新会话应：
1. 重新读取本文档
2. 检查 `task.json` 的当前状态
3. 遵循统一的分支工作流

---

## 7. 参考文档

- [Git 分支工作流详细说明](.trellis/tasks/07-17-frontend-mock-contracts/branch-workflow.md)
- [前端质量规范](.trellis/spec/frontend/quality-guidelines.md)
- [Trellis 任务系统说明](.trellis/spec/README.md)

---

**最后更新**：2026-07-18  
**维护者**：wintjet (nonasecho@gmail.com)
