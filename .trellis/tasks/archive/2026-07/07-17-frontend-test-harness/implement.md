# Implement：前端确定性测试基座

## Branch

`test/frontend-test-harness`，从最新 `master` 创建。

## Steps

- [x] 选择并安装与 Vite/React 19 兼容的测试运行器、DOM 环境和组件测试依赖。
- [x] 配置测试 include/exclude、setup 和 cleanup。
- [x] 增加 `pnpm test --run` 脚本。
- [x] 增加根组件 smoke test，不依赖真实 Tauri IPC。
- [x] 更新 frontend quality spec，禁止无工具支撑的测试声明。

## Test Gate

```text
pnpm test --run
pnpm build
```

验证结果：2 个测试文件、2 个测试通过；应用与 Vite/Vitest 配置类型检查通过；生产构建通过。

## Merge Gate

- 分支内允许多次提交。
- 已知失败必须在本分支修复。
- 将分支提交压缩为最终单提交后，`git merge --ff-only test/frontend-test-harness` 合入 master。
