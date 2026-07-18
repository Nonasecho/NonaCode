# Implement：Mock 阶段与模型配置页面

> [!WARNING]
> **已于 2026-07-18 被 A04/A06/A07 替代。不得执行本计划或创建旧分支；以下内容仅作为历史记录保留。**

## Branch

`feat/mock-stage-config-ui`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 StageConfigApi 和 DTO。
- [ ] 实现固定默认配置和可变 Mock store。
- [ ] 实现阶段列表、编辑表单和排序。
- [ ] 实现 provider/model/mode/policy/path 联动。
- [ ] 实现保存、取消、失败和 reset。
- [ ] 覆盖 validation、保存失败和恢复测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：新增、编辑、排序、非法组合、保存失败、reset
```

## Merge Gate

配置契约和验证行为确认后压缩为一个提交并 fast-forward 合入 master。
