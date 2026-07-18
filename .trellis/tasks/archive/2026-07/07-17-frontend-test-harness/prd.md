# 前端确定性测试基座

## Goal

提供后续 Adapter、Mock 场景和组件交互可独立验证的测试能力，不改变产品行为和页面效果。

## Scope

- 配置前端单元/组件测试运行器和 DOM 环境。
- 增加统一 `test` 脚本、setup 文件和一个最小应用 smoke test。
- 固定时钟、异步计时器和 fixture 的测试约定。
- 依赖变化必须更新 lockfile。

## Acceptance Criteria

- [x] `pnpm test --run` 可在无 Tauri 后端环境稳定完成。
- [x] 至少一个 React smoke test 验证现有应用根节点可渲染。
- [x] fake timers、DOM cleanup 和断言扩展有统一 setup。
- [x] `pnpm build` 不回归。
- [x] 不修改 Workspace/Pipeline 产品行为。

## Final Main Commit

`test(frontend): add deterministic test harness`
