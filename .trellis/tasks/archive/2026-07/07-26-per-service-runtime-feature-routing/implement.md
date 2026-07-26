# 实施计划：Per-Service Runtime Feature Routing

## Steps

- [x] 1. `src/app/runtimeConfig.ts`：新增 `RUNTIME_FEATURE_KEYS`/`RuntimeFeatureKey`/`RuntimeConfigOverrides`/`resolveEffectiveDataSource`；`createDefaultRuntimeConfig` 由 key 列表驱动并支持 per-key partial override；interface inline literal 与 `DEV_SERVER_*` 常量保持不变。
- [x] 2. `src/app/createAppServices.ts`：`isMock` 经 `resolveEffectiveDataSource` 解析；三个 feature 与 platform 的三元式形态保持；gated 槽的直接 `new Mock*` 声明不动。
- [x] 3. `src/app/runtimeConfig.test.ts`：keys 一致性、per-key partial override、`resolveEffectiveDataSource` 各分支。
- [x] 4. `src/app/createAppServices.test.ts`：逐 key 独立切换用例 + 浏览器（无 `__TAURI__`）全 `'tauri'` 回退全 Mock 用例。
- [x] 5. backend spec：新增 `.trellis/spec/backend/feature-routing.md`（机制、默认策略、新增 key 步骤、policy 同步要求），并在 `index.md` guides 表加入链接。
- [x] 6. `BACKEND_ROADMAP.md`：Task 0.6.1 增加 `**状态**：已完成（2026-07-26）`；§8 下一任务改为 Task 0.7.1。
- [x] 7. 运行全部验证命令并修复问题；如 contract-methods.md 仅剩生成器 EOF 空行差异则 `git checkout` 恢复。

## Validation Commands

```powershell
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-per-service-runtime-feature-routing
git diff --check
```

Rust 未改动，按影响范围不需要 cargo 门禁。

## Review Gates

- `pnpm check:security` 在 policy 零变更下通过；gated 槽构造形态未变。
- 现有测试无语义回归；回退行为有正反向断言。
- spec/roadmap 只描述已实现事实；不声称未存在的机制。
- 无 `as` 强制断言绕过类型检查（遵循 frontend type-safety 规范）。

## Rollback Points

- 单一提交整体回滚；无数据、wire、policy 影响。
