# Contract Parity And Default Data Source Switch (Task 10.4.1)

## Goal

逐槽审核真实 service 与 Mock 可见行为(40 个 AppServices slots),并按 feature 切换默认实现;产出 parity matrix、known differences、composition tests、rollout/rollback config。Mock 不被提前删除。

## Requirements

- **R1**: parity matrix: 40 槽逐一审计(owner/status/evidence: 真实实现、Mock 语义、契约方法覆盖、已知差异),落盘为文档(design.md 或独立 matrix 文档)+ BACKEND_ROADMAP 实际交付摘要。
- **R2**: 默认数据源切换: Tauri 默认仅启用已通过 gate 的服务(已 IPC complete 的槽默认 tauri;Retained/Mock-only/partial 按现状);runtimeConfig 默认值、createAppServices 路由、security policy 与 composition tests 保持一致。
- **R3**: 任一服务可独立回退: 逐键 rollback 断言覆盖全部可切换槽(核对/补齐 createAppServices.test.ts)。
- **R4**: known differences: 每个"真实 vs Mock"已知差异(语义、capabilities、seed、错误码)成文记录;Mock 不被提前删除(全部保留)。
- **R5**: 文档: BACKEND_ROADMAP Task 10.4.1 标记完成 + 实际交付;"下一步" → Task 10.5.1;服务矩阵按 parity 结果微调(如需);design.md/implement.md 补齐。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 10.4.1 标记完成

## 不在范围

- 10.5.1 release gate、新契约方法、删除 Mock
