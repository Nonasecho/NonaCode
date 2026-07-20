# 公开产品能力清单与原创边界

## Goal

将用户批准的 LiveAgent 公开产品能力参考、NonaCode 原创实现边界、业务硬编码定义和全功能 Mock 覆盖标准登记为正式 G01 治理任务。

## Provenance

本任务是回溯登记。成果已随提交 `49069692a885d0e0edc13639a4b7aa0fe974a9d1` 完成并进入 `master`，没有单独创建过规划分支，不得伪造执行历史。

## Scope Revision

2026-07-20，用户从最初批准的 46 项中取消 T04、R01、R02。当前批准范围为 43 项；SSH/SFTP、Gateway 与 Remote WebUI 仅保留为公开能力参考，不进入执行队列、Wave 或 I01 缺口统计。该修订取代最初的 Remote WebUI Wave 4 决策，但不改写 G01 的历史完成时间。

## Scope

- 公开 UI/功能只用于能力与技术可行性验证。
- 禁止复制或结构等价改写 LiveAgent 源码、组件树、样式、资产和测试。
- 定义业务硬编码与合法常量的边界。
- 登记当前 43 个可独立测试的 Mock-first 原子任务，并保留最初 46 项基线的修订记录。
- 将 T04、R01、R02 明确标为用户排除；Remote WebUI 不再进入 Wave 4。
- 定义 typed contract、Mock adapter、场景测试和真实 Adapter 可替换的完成标准。

## Acceptance Criteria

- `liveagent-capability-inventory.md` 状态为 Approved。
- `mock-first-task-roadmap.md` 状态为 Approved。
- 路线图包含当前批准的 43 个原子任务，并记录 `46 - 3` 的范围修订。
- T04、R01、R02 不进入依赖 DAG、Wave 或 I01 缺口统计。
- 文档明确尊重原创与禁止复制代码。
- 文档明确业务硬编码必须迁移到 typed config/catalog/fixture/scenario/adapter/resource/design-token 边界。
