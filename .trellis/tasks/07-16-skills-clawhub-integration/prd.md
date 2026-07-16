# Skills + ClawHub 生态与阶段绑定

## Parent

`07-16-multi-model-agent-app`（多模型协作式 Agent 应用）

## Related

`07-16-staged-multi-model-workflow`（阶段绑定部分需等该任务定义好阶段模型/阶段标识后再对接，可先并行完成生态保留部分）

## Background（源码核实后修正）

Skills+ClawHub 生态是 LiveAgent 区别于纯 Claude Code 的差异化能力，改造中需要保留，并进一步支持"将 Skill 绑定到具体工作阶段"。核实源码后确认现有实现（`docs/features/skills-and-mcp.md`）：

- Skill 有两级存储：builtin 源文件在 `crates/agent-gui/src-tauri/prompt/skills/<skill-name>`，运行时根目录在 `~/.liveagent/skills`；`skills-creator`、`skills-installer` 是 always-on 的 builtin skill。
- Skill 的启用状态由 `settings.skills.selected` 维护，`discoverSkills()` 扫描 runtime root 后与该选择集合并，构成"当前对话可见 Skills"；写路径受进程级 `skills_write_guard()` 串行化，安装走 stage-then-swap（先在 `.staging/` 构建完整内容，再原子 rename 入位，读者不会看到半成品）。
- `SkillsManager` 工具已提供 read/list/install/create/validate/package/clawhub_search/clawhub_install 全部 action，UI 侧另有 `install_start`/`install_status`/`install_cancel` 支撑带进度、可取消的后台安装。

**这意味着"阶段绑定"本质上是在现有 `settings.skills.selected`（全局/当前对话可见 Skill 集合）之上，新增一层"按阶段的可见性过滤"，而不是重新设计 Skill 的存储或加载机制**——具体挂载点（是扩展 `settings.skills.selected` 的数据结构，还是新增一张独立的"阶段→Skill 绑定表"）留给 design 阶段判断。

**与 `staged-multi-model-workflow` 的关键耦合**：如果该任务的 design 阶段选定"方案 B"（阶段=委派子代理执行），那么"阶段绑定 Skill"很可能可以直接落地为"发起该阶段的 `Agent` 工具调用时，只为这次子代理传入绑定的 Skill 子集"，而不需要额外的运行时可见性过滤逻辑；需要先核实 Agent 工具当前是否已支持"为单次子代理指定不同于父对话的 Skill 可见范围"，如果没有，这会成为本任务与 `staged-multi-model-workflow` 都要涉及的一个小接口扩展点，需两边 design.md 协调，避免各自重复实现。

## Goal

1. 保留 LiveAgent 现有 Skills 管理能力（本地增删查、校验、打包）与 ClawHub 检索/安装能力，UI 层维持可用。
2. 新增"阶段绑定"能力：Skill 可被标记为"仅在某个阶段生效"，绑定关系随 workspace 配置持久化，优先复用现有 `settings.skills.selected` 机制而非另起存储。

## Requirements

### R1 Skills 管理面板保留
- 保留对本地已装 Skill 的查看（list）、读取详情（read）、创建（create）、校验（validate）、打包（package）、删除（delete）能力，UI 化呈现，交互沿用 LiveAgent 现有观感。
- 保留 Skill 的渐进式加载特性说明在 UI 上可见（例如展示每个 Skill 的 description，用户能理解"为什么模型会/不会用到某个 Skill"）。

### R2 ClawHub 生态保留
- 保留 ClawHub 搜索（按关键词/按排序方式浏览）与安装能力（按 slug 安装，可指定版本）。
- 保留安装冲突处理三档策略：`fail`（严格检查不覆盖）、`backup`（默认，覆盖前备份）、`overwrite`（用户明确同意后直接覆盖），UI 上需要让用户清楚当前选择的是哪一档，避免误覆盖。

### R3 阶段绑定
- Skill 详情/管理界面新增"绑定阶段"配置项：可将某个 Skill 标记为仅在指定阶段（对接 `staged-multi-model-workflow` 定义的阶段标识）生效，不绑定则视为全局可用（所有阶段均可能被路由到）。
- 阶段绑定关系随 workspace 配置持久化，workspace 间不共享绑定关系（同一个 Skill 在不同 workspace 可以有不同的阶段绑定）。
- 某阶段的 Agent 在执行时，只应看到全局 Skill + 绑定到当前阶段的 Skill，不应看到绑定到其他阶段的 Skill（避免上下文污染，例如编码阶段不该看到只与审计相关的安全检查 Skill 从而分心，除非用户希望全局可见）。

### R4 一致性要求
- 阶段绑定不改变 Skill 本身的存储格式和 `SKILL.md` 规范（`name`+`description` frontmatter、one-hop references 等现有规则不变），绑定关系是一层独立的 workspace 级元数据，不写入 Skill 目录本身。

## Acceptance Criteria

- [ ] Skills 管理面板可完成本地 Skill 的增删查、校验、打包全流程操作。
- [ ] ClawHub 搜索可返回结果并可按 slug 安装，安装冲突时三档策略行为符合预期（fail 阻止、backup 先备份、overwrite 需用户明确确认）。
- [ ] 可将某个已装 Skill 标记为仅在指定阶段（如审计）生效；切换到该阶段时该 Skill 可用，切换到其他未绑定阶段时该 Skill 不出现在可用列表中。
- [ ] 不同 workspace 对同一 Skill 的阶段绑定互不影响。
- [ ] 未做阶段绑定的 Skill 保持原有的全局可用行为，不因本次改造产生回归。

## Out of Scope

- 修改 Skill 本身的 SKILL.md 格式规范或渐进式加载机制。
- 阶段标识体系的定义（由 `staged-multi-model-workflow` 负责，本任务只消费其产出的阶段标识）。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- 生态保留部分（R1/R2）相对独立，可先行推进；阶段绑定部分（R3/R4）需等待 `staged-multi-model-workflow` 的"方案 A/B"选型与阶段配置数据结构定稿后对接，避免返工——尤其是若对方选定方案 B，本任务的实现方式会显著变简单（复用子代理的独立 Skill 传参，而非新增运行时可见性过滤层）。
- 是否需要 `design.md`：若阶段绑定的存储与查询涉及新的数据结构设计，建议规划阶段补充 `design.md`；若能以简单元数据字段扩展现有 `settings.skills.selected` 实现，PRD-only 也可接受，视规划阶段判断。
- 遵守 parent PRD 的「Ground Rules」：源码仅供可行性验证，禁止直接复制代码。
- **源码参考**：本仓库 `LiveAgent-main/`（对应 https://github.com/Stack-Cairn/LiveAgent ）。关键文档：`docs/features/skills-and-mcp.md`、`docs/features/tools.md`（Subagent 一节）。关键源码：`crates/agent-gui/src-tauri/src/services/skills/*`（`skills_write_guard()`、stage-then-swap 安装）、`crates/agent-gui/src/lib/skills/*`（`discoverSkills()`）、`crates/agent-gui/src/lib/tools/skillTools.ts`（`SkillsManager` 工具）、`crates/agent-gui/src/pages/skills-hub/SkillsHubPage.tsx`（Hub UI）。
