# Implement：Typed Product Capability Catalogs

## Branch

`refactor/frontend-capability-catalog`

## Steps

- [x] 从最新干净 `master` 创建功能分支，运行基线质量门。
- [x] 新增 `src/domain/capability.ts` domain 类型。
- [x] 新增 `src/contracts/CapabilityService.ts` service 接口。
- [x] 新增 `src/mocks/fixtures/capabilityFixtures.ts` typed fixture。
- [x] 新增 `src/services/MockCapabilityService.ts` 实现。
- [x] 修改 `createAppServices` 注入 `CapabilityService`。
- [x] 修改 `App.tsx` 从 service 加载 catalog，删除 inline 定义。
- [x] 删除 F03-owned 13 条 hardcoding baseline。
- [x] 添加 catalog service 测试。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [x] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不修改 `src-tauri/`。
- 不实现 F04 platform ports、F05 runtime bootstrap、F06 App Shell。
- 不新增 IPC command。
- 不通过重新生成整份 baseline 转移其他 owner 的技术债务。

## Verification

- `pnpm check:hardcoding`: 12 findings baselined, 0 new, 0 stale（从 25 降为 12，F03-owned 13 条已移除）。
- `pnpm test --run`: 12 files / 71 tests passed。
- `pnpm build`: passed。
- `git diff --check`: 无空白错误。
- App.tsx 不再有 inline `quickActions`、`toolActions` 或 `recentThreads` 定义。
- App.tsx 的 action prompt 不再以字面值出现。
- 其他 owner baseline fingerprint 保持不变。
