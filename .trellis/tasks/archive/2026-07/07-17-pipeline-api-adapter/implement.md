# Implement：Pipeline Ledger API Adapter 化

## Branch

`refactor/pipeline-api-adapter`，从依赖任务合入后的最新 master 创建。

## Steps

- [x] 定义 Ledger IPC DTO 与前端领域 DTO。
- [x] 实现 Tauri Pipeline Adapter 和字段映射。
- [x] 提取 Pipeline controller。
- [x] 将 create/start/append 顺序封装为单个前端操作。
- [x] 保留 active path 和迟到响应保护。
- [x] 复用 F06 已提取的 Pipeline 卡片/列表边界（`src/components/RightSidebar.tsx`）。
- [x] 增加成功、分步失败、workspace 切换测试。

## Test Gate

```text
pnpm test --run
pnpm build
Tauri: `pnpm tauri build --debug --no-bundle` 已生成 `src-tauri/target/debug/nonacode.exe`；完整 bundle 仍受仓库缺失 `.ico` 资源阻塞。
```

## Merge Gate

所有已知失败在本分支修复；压缩为一个提交后 fast-forward 合入 master。
