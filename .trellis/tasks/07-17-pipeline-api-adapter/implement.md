# Implement：Pipeline Ledger API Adapter 化

## Branch

`refactor/pipeline-api-adapter`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 Ledger IPC DTO 与前端领域 DTO。
- [ ] 实现 Tauri Pipeline Adapter 和字段映射。
- [ ] 提取 Pipeline hook/controller。
- [ ] 将 create/start/append 顺序封装为单个前端操作。
- [ ] 保留 active path 和迟到响应保护。
- [ ] 提取当前 Pipeline 卡片/列表组件。
- [ ] 增加成功、分步失败、workspace 切换测试。

## Test Gate

```text
pnpm test --run
pnpm build
Tauri: 当前 workspace 查询、创建、刷新和快速切换冒烟
```

## Merge Gate

所有已知失败在本分支修复；压缩为一个提交后 fast-forward 合入 master。
