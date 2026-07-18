# Implement：Mock Skills 与 ClawHub 页面

> [!WARNING]
> **已于 2026-07-18 被 K01/K02/K03 替代。不得执行本计划或创建旧分支；以下内容仅作为历史记录保留。**

## Branch

`feat/mock-skills-ui`，从依赖任务合入后的最新 master 创建。

## Steps

- [ ] 定义 SkillsApi、InstalledSkill、ClawHubResult 和 binding DTO。
- [ ] 创建安装、冲突、无效、失败 fixture。
- [ ] 实现已安装列表和详情。
- [ ] 实现 ClawHub 搜索、分页和安装状态。
- [ ] 实现 conflict policy 交互。
- [ ] 接入 Stage ID 绑定和解绑。
- [ ] 覆盖重复安装、冲突、失败回滚、无效 Stage 和 reset 测试。

## Test Gate

```text
pnpm test --run
pnpm build
浏览器：搜索、安装、冲突、失败、阶段绑定和 reset
```

## Merge Gate

功能和契约验收后压缩为一个提交并 fast-forward 合入 master。
