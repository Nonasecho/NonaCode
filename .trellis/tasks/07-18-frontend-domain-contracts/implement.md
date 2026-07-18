# Implement：领域 DTO 与 IPC Mapper 边界

## Branch

`refactor/frontend-domain-contracts`

## Steps

- [x] 从已包含 G03 的干净 `master` 创建功能分支，并运行基线质量门。
- [x] 新增 Health、Workspace、Pipeline domain DTO 与 service contracts。
- [x] 新增 Tauri wire DTO、runtime validators 与纯 mapper。
- [x] 修改 Tauri/Mock Service，使其只返回 domain DTO。
- [x] 删除 `App.tsx` 本地 DTO 并迁移所有 snake_case 访问。
- [x] 删除 F01-owned hardcoding baseline，更新 frontend 类型与目录规范。
- [x] 添加 mapper、Adapter 与 UI contract 回归测试。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [x] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不修改 `src-tauri/`。
- 不修复 `request_new_pipeline`，不新增命令。
- 不引入 F02 Mock runtime、F03 catalog、F04 platform ports 或 A01/W01 场景能力。
- 不通过重新生成整份 baseline 转移其他 owner 的技术债务。

## Verification

- `pnpm check:hardcoding`: 47 findings baselined, 0 new, 0 stale（从 91 降为 47，F01-owned 43 条 + A01 workflow 1 条已移除）。
- `pnpm test --run`: 11 files / 60 tests passed。
- `pnpm build`: passed。
- `git diff --check`: 无空白错误。
- App.tsx 已无 snake_case IPC 字段、无 `/ipc/` import。
- F02/A01/W01 baseline fingerprint 保持不变，无 new/stale。
