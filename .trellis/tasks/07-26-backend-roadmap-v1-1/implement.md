# Implementation Plan

## Preconditions

- [ ] 用户批准最新规划摘要。
- [ ] `task.py start` 将任务切换为 `in_progress`。
- [ ] `implement.jsonl` 和 `check.jsonl` 均包含真实 spec/research 条目。

## Ordered Checklist

### 1. Build the v1.1 Skeleton

- [ ] 将 `BACKEND_ROADMAP.md` 元数据更新为 v1.1 / 2026-07-26 / baseline `b8f4143`。
- [ ] 用新结构替换 v1.0 的 10 阶段与泛化技术债章节。
- [ ] 写入成熟度定义、统计口径和当前真实状态。

### 2. Record Data and Service Baselines

- [ ] 写入三库所有权、migration 版本与已有 schema 能力。
- [ ] 按 `AppServices` 顺序写完整 40 行服务处置矩阵。
- [ ] 核对矩阵汇总为 2 complete + 1 partial + 1 platform + 36 Mock-only。

### 3. Add Global Gates

- [ ] 写入统一 task Definition of Done。
- [ ] 写入 IPC DTO/casing、结构化错误、验证和 mapper gate。
- [ ] 写入 CSP/capability、secret、path/command/network risk gate。
- [ ] 写入 migration backup/recovery、旧数据升级和跨库一致性 gate。
- [ ] 写入 cancellation/shutdown、tracing、feature rollout 和 Mock parity gate。
- [ ] 写入 frontend/Rust/IPC/Tauri smoke/CI 验证矩阵。

### 4. Write Executable Phases and Tasks

- [ ] Phase 0：Backend Readiness。
- [ ] Phase 1：Chat History Core。
- [ ] Phase 2：Provider, Agent and Skill Foundations。
- [ ] Phase 3：Memory Vertical。
- [ ] Phase 4：Workspace Files and Git。
- [ ] Phase 5：Chat Runtime。
- [ ] Phase 6：Workflow and Execution Coordination。
- [ ] Phase 7：Automation。
- [ ] Phase 8：MCP and Hubs。
- [ ] Phase 9：Terminal and System Tools。
- [ ] Phase 10：App Integration and Cleanup。
- [ ] 每个 task 使用统一 Goal/Contract scope/Deliverables/Dependencies/Acceptance/Estimate 模板。
- [ ] 检查每个依赖只指向同阶段更早 task 或更早阶段。

### 5. Estimates and Maintenance

- [ ] 为每个任务标 S/M/L/XL 与人日区间。
- [ ] 机械汇总阶段和基础总区间，单列 20%-30% 风险缓冲。
- [ ] 写入里程碑、deferred scope、Mock 清理条件和更新规则。
- [ ] 替换 Tauri v1 链接，移除误导性完成图标与“一任务一次提交”规则。

### 6. Verification

- [ ] 使用脚本比较服务矩阵 slot 与 `AppServices` property，确保恰好 40 个且集合相等。
- [ ] 使用脚本解析 task IDs/depends，确保无缺失 ID、重复 ID和未来阶段依赖。
- [ ] 使用脚本汇总 task estimates，确保阶段与总计一致。
- [ ] `rg` 确认原错误术语不再存在：`71个 Mock`、`Tauri v1`、不存在的 `TauriAgentSettingsService`、GitReview PR 承诺等。
- [ ] 运行 `git diff --check`。
- [ ] 人工核对 roadmap 与 `research/roadmap-audit.md` 的关键事实。

## Validation Commands

```powershell
git diff --check
rg -n "v1.1|b8f4143|Mock-only|IPC complete|IPC partial" BACKEND_ROADMAP.md
rg -n "71个|tauri.app/v1|TauriAgentSettingsService|Pull Request" BACKEND_ROADMAP.md
```

服务矩阵、依赖和估时使用临时只读 PowerShell 校验命令，不写入仓库。文档任务不改运行时代码，因此不重复执行耗时约 5 分钟的全量 Vitest；审查基线已验证 `1215/1215` 前端测试、`22/22` Rust 测试和 `pnpm build` 通过。

## Review Gates

- Gate A：事实与 40 槽矩阵一致。
- Gate B：contract scope 与依赖拓扑一致。
- Gate C：安全/数据/IPC/质量门禁完整。
- Gate D：估时算术、链接、格式和 diff 均通过。

## Rollback Point

若 Gate A-D 任一失败，只回退 `BACKEND_ROADMAP.md` 本次修改；保留任务 research 作为重新编写依据。
