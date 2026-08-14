# MCP Hub Vertical Slice (Task 8.1.1)

## Goal

实现 MCP catalog 浏览和安全安装,把 `mcpHub` 槽从 Mock-only 换成真实 Tauri 后端。契约 `getCapabilities` / `browse` / `install`。

## Requirements

- **R1**: catalog cache 持久化(config DB,新 migration): categories + entries + catalog revision;首次访问惰性 seed 与 Mock fixture 完全一致;offline 可用(cache 即唯一来源,无运行时网络拉取)。
- **R2**: browse: query(trim + toLocaleLowerCase('en-US') 归一)与 categoryId 过滤语义与 domain `src/domain/mcpHub.ts` 逐条一致(排序、total、hasMore=false、nextCursor=null、bounds: query ≤200、id ≤96、name/publisher ≤120、summary ≤500、tag ≤60、categories ≤24、entries ≤100、tags/entry ≤12、categories/entry ≤8)。
- **R3**: install: expectedRevision 乐观锁;状态机 available → installing → installed(与 Mock 一致);package integrity(entry 行完整性校验)+ path safety(安装 staging 路径规范,以既有 workspace_path/目录规范为准;不产生真实文件副作用或明确记录 staging 边界)+ 冲突(重复 install/非法 entry typed error)与清理语义。
- **R4**: network policy: capabilities 投影 networkAccess 按真实后端如实(disabled,与 execution policy 一致,不新增网络面)。
- **R5**: 3 个命令(mcp_hub_get_capabilities/browse/install 或按既有命令命名风格)+ IPC DTO + mapper(runtime 校验)+ TauriMcpHubService;feature key `mcpHub` 路由;Mock fallback 保留。
- **R6**: capabilities 域扩宽(adapter/catalog/installation/persistence 等真实变体,按 7.1.1/7.2.1 模式,domain 校验与 mapper 同步);升级 fixture;文档与 Roadmap 更新。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 8.1.1 标记完成,服务矩阵 `mcpHub` → IPC complete

## 不在范围

- MCP server 配置/生命周期(8.2.1/8.2.2)、真实网络拉取、真实安装执行
