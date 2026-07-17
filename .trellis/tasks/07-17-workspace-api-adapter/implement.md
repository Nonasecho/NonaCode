# Implement：Workspace API Adapter 化

## Branch

`refactor/workspace-api-adapter`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 Workspace contract 和领域 DTO。
- [ ] 实现 Tauri Workspace Adapter。
- [ ] 提取 Workspace hook，迁移 epoch/ref/mutation 控制。
- [ ] 提取 Workspace 侧栏组件。
- [ ] 增加 Mock Adapter，仅用于显式 Mock 配置。
- [ ] 删除 Workspace 展示组件中的直接 IPC。

## Test Gate

```text
pnpm test --run
pnpm build
Tauri: 添加、切换、刷新、移除、快速连续切换冒烟
```

## Merge Gate

分支内完成所有修复；压缩为一个提交后 fast-forward 合入 master。
