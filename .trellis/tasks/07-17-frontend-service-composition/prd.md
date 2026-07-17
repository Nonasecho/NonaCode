# 前端服务契约与运行时装配

## Goal

建立 Mock/Tauri 双实现所需的最小契约核心和装配入口，页面效果与现有真实功能保持不变。

## Scope

- `DataSource` 与按 feature 的运行时配置。
- `AppError`、分页、取消订阅等共享类型。
- 稳定的 `createAppServices()` 装配入口。
- 从 `App.tsx` 提取 Health、Workspace、Pipeline 类型。
- 浏览器/Tauri 环境的显式能力判断；禁止组件静默 fallback。

## Acceptance Criteria

- [ ] 页面组件不直接读取环境变量决定 Mock/Tauri。
- [ ] service 实例在应用装配层创建且引用稳定。
- [ ] 现有 UI、Workspace 和 Pipeline 行为不变。
- [ ] 运行时配置选择有单元测试。
- [ ] `pnpm test --run` 与 `pnpm build` 通过。

## Final Main Commit

`refactor(frontend): add service contracts and runtime composition`
