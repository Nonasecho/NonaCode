# ClawHub Vertical Slice (Task 8.3.1)

## Goal

实现 ClawHub 浏览、详情和 mutation,并与 SkillLibrary 同步,把 `clawHub` 槽从 Mock-only 换成真实 Tauri 后端。契约 `getCapabilities` / `browse` / `loadDetail` / `mutate`。

## Requirements

- **R1**: catalog cache 持久化(config DB,新 migration 017): entries(含 detail content)+ catalog revision;惰性 seed 与 Mock fixture 逐一致;offline/cache 语义(无真实网络,networkAccess disabled 如实投影)。
- **R2**: browse: query 归一 + sort(relevance/recent/downloads/name)语义与 domain `src/domain/clawHub.ts` 逐一致(排序、total、hasMore=false、nextCursor=null、bounds 全部,UTF-16 计数);loadDetail: description/markdown 内容与 fixture 一致。
- **R3**: mutate(install/update)与 Mock 逐一致: 冲突检测(not-installed/installed/update-available/conflict/protected-conflict)、冲突策略 fail/backup/overwrite、outcome installed/updated/replaced/blocked、conflict resolution 记录。
- **R4**: librarySync 为 canonical-skill-library: mutate 成功时把 skill 写入真实 skillLibrary 后端(2.3.x 已 IPC complete 的 config DB store),install/update/uninstall parity 与 Mock 一致;失败补偿(跨 store 写入顺序 + 幂等,参照 7.2.2 的跨库协调规则与 migration-recovery)。
- **R5**: package validation(entry/version/完整性校验)与失败补偿有测试锁定。
- **R6**: 命令(claw_hub_capabilities 静态 + browse/load_detail/mutate 3 命令)+ IPC DTO + mapper(runtime 校验)+ TauriClawHubService;feature key `clawHub` 路由;Mock fallback 保留;capabilities 域扩宽(adapter/catalog/detail/installation/update/conflictResolution/persistence 真实变体;networkAccess/filesystemAccess/packageExecution 保持 disabled)。
- **R7**: 升级 fixture;文档与 Roadmap 更新(8.3.1 已完成;矩阵 clawHub → IPC complete;"下一步" → 8.4.1)。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 8.3.1 标记完成,服务矩阵 `clawHub` → IPC complete

## 不在范围

- 真实网络拉取/包执行、MCP 集成门禁(8.4.1)
