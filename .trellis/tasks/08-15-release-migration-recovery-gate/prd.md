# Release, Migration And Recovery Gate (Task 10.5.1)

## Goal

执行最终 smoke、安全、升级、恢复和文档检查,覆盖全应用。路线图最后一个任务。

## Requirements

- **R1**: release checklist: 质量命令(cargo fmt/clippy/test、pnpm tsc/vitest/build 含 check:security)、主要 workflow smoke(核心服务链路的端到端可用性)、无严重安全缺陷审计,落盘为 checklist 文档 + 执行结果。
- **R2**: 旧 DB 升级结果: 全部旧版本 fixture(config v1→21、chat-history v11→18、memory 相关)升级到当前版本的程序化验证(核对/补齐既有 upgrade fixture,参照 migration-recovery 约定),结果记录。
- **R3**: restore drill: WAL-safe Online Backup/fresh-target restore 与跨库部分失败 repair checklist(核对/补齐既有 drill 测试,参照 Task 0.5.1 基座)。
- **R4**: capability audit + known limitations: 全应用 capability 面审计(security gate 全绿、40 槽状态终核)+ known limitations 汇总文档。
- **R5**: feature rollback 全绿(逐键回退已在 10.4.1 覆盖,核对)+ 安装包 smoke(可行的等价验证: 全量 build 产物检查/主要命令回归,无真实安装环境时记录等价证据)。
- **R6**: 文档: BACKEND_ROADMAP Task 10.5.1 标记完成 + 实际交付;"## 8. 下一步"更新为"全部任务完成"或等价表述;写 design.md/implement.md;路线图 §2 基线如需要终核。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 10.5.1 标记完成

## 不在范围

- 新功能、新契约、真实签名分发基础设施
