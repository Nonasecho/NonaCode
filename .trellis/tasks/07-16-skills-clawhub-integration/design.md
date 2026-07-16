# Design：Skills + ClawHub 生态与阶段绑定

Task: `07-16-skills-clawhub-integration`

> **Ground Rules 提醒**：以下对 LiveAgent 源码的引用仅描述"路径 + 行为"，不含源代码片段。

## 1. 结论先行

| 交付物 | 性质 | 复杂度 |
|---|---|---|
| **Skills 管理面板保留（R1）** | 复用现有 `SkillsManager` 工具 + Hub UI，零重建 | 低 |
| **ClawHub 生态保留（R2）** | 复用现有搜索/安装/冲突处理，零重建 | 低 |
| **阶段绑定（R3-R4）** | 方案 B 确定后大幅简化：落地为 per-subagent skillIds 传参 + workspace 级绑定元数据 | 中 |

**关键简化**：PRD Background 曾担心阶段绑定需要"新增运行时可见性过滤层"。经核实 `staged-multi-model-workflow` design.md §7 的结论——方案 B 下，每个阶段是独立子代理运行，编排器在派发时可以为每个子代理指定不同的 Skill 子集。因此阶段绑定的实现变成了**配置层 + 一处接口扩展**，不需要运行时 filter 引擎。

## 2. 源码核实结论（Skills 系统现状）

以下事实从 `src/lib/skills/`、`src/lib/tools/skillTools.ts`、`docs/features/skills-and-mcp.md` 直接 Read/Grep 核实：

| 事实 | 来源 | 对设计的影响 |
|---|---|---|
| **Skill 启用由 `settings.skills.selected` 控制** | `skills-and-mcp.md` 第 43 行；`index.ts` 的 `discoverSkills()` 在扫描后与 selected 合并 | 阶段绑定是 selected 之上的一层过滤，不替换 selected |
| **always-on skills 不可关闭** | `builtin.ts` 第 17 行：`mergeAlwaysEnabledSkillNames()` 把 `skills-creator`/`skills-installer` 强制合入 | 阶段绑定过滤时必须保留 always-on，不能过滤掉 |
| **安装走 stage-then-swap** | `skills-and-mcp.md` 第 9 行：`.staging/` 完整构建 → 原子 rename | 无需改动安装流程 |
| **写路径受进程级 `skills_write_guard()` 串行化** | 同上 | 无需改动写保护 |
| **SkillsManager 工具已提供全套 action** | `skillTools.ts`：read/list/install/create/validate/package/clawhub_search/clawhub_install/delete | R1/R2 零重建，直接复用 |
| **子代理工具集从父对话 baseTools 派生** | `subagents/agentTool.ts` 第 215 行：`selectReadOnlyTools(baseTools)`；`run.ts` 第 453-457 行：worktree 时独立构建 | 当前子代理继承父对话的全部 skills，**无 per-agent 过滤**——这正是阶段绑定需要扩展的点 |
| **SubagentSpec 无 skillIds 字段** | `subagents/types.ts` 第 28-40 行：字段有 id/prompt/mode/applyPolicy/allowedOutputPaths/resume/retainWorktree | 需要新增可选字段 |

## 3. Skills 管理面板保留（R1）

### 3.1 保留范围（零改动）

| 能力 | 现有实现 | 保留方式 |
|---|---|---|
| 列表（list） | `SkillsManager list` | UI 直接调用 |
| 详情（read） | `SkillsManager read` | UI 直接调用 |
| 创建（create） | `SkillsManager create` | UI 直接调用 |
| 校验（validate） | `SkillsManager validate` | UI 直接调用 |
| 打包（package） | `SkillsManager package` | UI 直接调用 |
| 删除（delete） | `SkillsManager delete` | UI 直接调用 |
| 渐进式加载展示 | `discoverSkills()` 返回的 SkillSummary 含 description | UI 展示 description |

### 3.2 UI 层

维持 LiveAgent 现有 SkillsHubPage 的观感和交互（Installed/Store 两个视图），不做视觉风格变更。

## 4. ClawHub 生态保留（R2）

### 4.1 保留范围（零改动）

| 能力 | 现有实现 | 保留方式 |
|---|---|---|
| 搜索 | `SkillsManager clawhub_search` | UI 直接调用 |
| 浏览（按排序） | 同上（sort 参数） | UI 直接调用 |
| 安装 | `SkillsManager clawhub_install`（按 slug + version） | UI 直接调用 |
| 安装冲突三档 | install/create 的 `conflict` 参数：`fail`/`backup`（默认）/`overwrite` | UI 需明确展示当前选择档位 |

### 4.2 冲突处理 UI 要求

| 档位 | UI 展示要求 |
|---|---|
| `fail` | 标注"严格模式：遇到冲突直接失败，不覆盖" |
| `backup`（默认） | 标注"安全模式：覆盖前自动备份" |
| `overwrite` | 需用户二次确认："直接覆盖，不可恢复，确定？" |

## 5. 阶段绑定设计（R3-R4，本任务核心）

### 5.1 数据结构

阶段绑定关系是 **workspace 级独立元数据**，不写入 Skill 目录本身（R4 一致性要求）：

```
workspace 阶段-Skill 绑定（workspace 级持久化）
├── bindings: StageSkillBinding[]
│   每个 StageSkillBinding:
│   ├── stageId: string     ← 阶段标识（对接 staged-multi-model-workflow 的 StageConfig.id）
│   └── skillNames: string[] ← 绑定到该阶段的 Skill name 列表
└── unboundSkillsGlobal: boolean  ← 未绑定阶段的 Skill 是否全局可见（默认 true）
```

**设计要点**：

| 决策 | 理由 |
|---|---|
| 绑定关系存 workspace 级，不存 Skill 目录 | R4：不修改 SKILL.md 格式；workspace 间不共享绑定 |
| 绑定的是 Skill **name**，不是路径 | Skill 安装/卸载/迁移时 name 不变（除非删了），路径可能变 |
| 始终全局可见的 Skill | `skills-creator`/`skills-installer`（always-on）不受阶段过滤影响 |

### 5.2 与 settings.skills.selected 的关系

| 层级 | 控制范围 | 数据 |
|---|---|---|
| `settings.skills.selected`（全局/对话级） | **哪些 Skill 被安装并可选** | 用户在 SkillsHub 勾选的 Skill name 列表 |
| `workspace.bindings`（workspace 级，新增） | **已安装的 Skill 在哪个阶段可见** | stageId → skillNames 映射 |

两层是**串行过滤**关系：先经 `settings.skills.selected` 过滤出"已启用的 Skill"，再经 `workspace.bindings` 过滤出"当前阶段可见的 Skill"。

```
全部已安装 Skills
    ↓ settings.skills.selected 过滤
已启用的 Skills（含 always-on）
    ↓ workspace.bindings[当前stageId] 过滤
当前阶段可见的 Skills（= 全局未绑定 + 绑定到本阶段 + always-on）
    ↓ 注入子代理 prompt / 工具注册表
```

### 5.3 实现路径：per-subagent skillIds 扩展

**与 `staged-multi-model-workflow` design.md §7 对齐**，阶段绑定通过扩展 `SubagentSpec` 落地：

| 扩展点 | 位置 | 行为 |
|---|---|---|
| SubagentSpec 新增 `skillIds?: string[]` | `subagents/types.ts` 的 SubagentSpec 类型 | 可选字段；未指定时继承父对话全部 skills（向后兼容）；指定时仅暴露列出的 skills + always-on |
| 工具注册表构建时按 skillIds 过滤 | `subagents/run.ts` 的 provision 阶段（readonlyTools / createChildToolRegistry） | 按阶段配置过滤 skills prompt + skills 工具集 |

**编排器（`staged-multi-model-workflow`）的调用方式**：

编排器在派发某阶段的子代理时，从 `workspace.bindings` 查出该阶段的 skillNames，写入 Agent 工具调用的 `agents[].skillIds` 字段。如果没有绑定关系或 `skillIds` 为空数组，则不传该字段（等价于继承全部）。

### 5.4 Skill 详情/管理界面的阶段绑定 UI

| UI 元素 | 位置 | 交互 |
|---|---|---|
| "绑定阶段"标签 | Skill 详情面板（read 视图） | 展示该 Skill 当前绑定的阶段列表 |
| "绑定阶段"多选 | Skill 管理面板（编辑/配置） | 多选框，选项来自 workspace 阶段配置的 stageId 列表 |
| "全局可见"标记 | 未绑定任何阶段的 Skill | 标记为"全局"，表示所有阶段均可见 |

### 5.5 运行时过滤逻辑

某阶段的子代理启动时，其可见 Skills 计算如下：

| 条件 | 可见 |
|---|---|
| Skill 在 `settings.skills.selected` 中**未启用** | ❌ 不可见（第一层过滤） |
| Skill 是 always-on（`skills-creator`/`skills-installer`） | ✅ 始终可见（不受任何过滤） |
| Skill 绑定到当前阶段（在 `bindings[stageId].skillNames` 中） | ✅ 可见 |
| Skill 未绑定任何阶段，且 `unboundSkillsGlobal=true` | ✅ 可见（全局默认可见） |
| Skill 绑定到**其他**阶段，不在当前阶段的 bindings 中 | ❌ 不可见（避免上下文污染） |
| Skill 未绑定任何阶段，且 `unboundSkillsGlobal=false` | ❌ 不可见（严格模式：只有显式绑定的才可见） |

## 6. 与 staged-multi-model-workflow 的协调

| 耦合点 | 本任务负责 | 对方任务负责 |
|---|---|---|
| SubagentSpec.skillIds 字段定义 + 行为契约 | ✅ 定义 + 文档化 | — |
| 工具注册表构建时的 skills 过滤逻辑 | ✅ 设计约束 | — |
| 编排器在派发时传入 skillIds | — | ✅ 从 workspace.bindings 读取并传入 |
| workspace 阶段配置数据结构 | — | ✅ StageConfig 定义 |
| Skill 详情 UI 的阶段绑定交互 | ✅ | — |
| workspace.bindings 的持久化读写 | ✅ | — |

**接口契约**（两边 implement 阶段必须对齐）：

```
编排器侧调用伪代码：
  stageConfig = workspace.getStageConfig()
  bindings = workspace.getStageSkillBindings(stageId)
  agent spec = {
    ...,
    skillIds: bindings.skillNames  // 可能为空数组（等价于全局可见）
  }
```

## 7. 遗留验证项

1. **SubagentSpec.skillIds 过滤的精确实现位置**：是在 `selectReadOnlyTools`/`selectWorktreeTools` 调用前过滤 baseTools，还是在 `buildSubagentSystemPrompt` 中过滤 skills prompt 文本，或两者都需要？需 implement 阶段确认。
2. **workspace.bindings 的持久化介质**：是扩展现有 `settings.json`（或等价文件）增加 workspace 级字段，还是新建独立文件？取决于 `staged-multi-model-workflow` 的 workspace 配置持久化方案。
3. **阶段标识的稳定性**：如果用户修改了阶段配置（重命名 stageId 或删除某阶段），已有的 bindings 需要级联更新或标记失效。此一致性逻辑的 implement 细节留给实现阶段。

## 8. 验收对照

| PRD Acceptance Criteria | 本设计的回应 |
|---|---|
| Skills 管理面板可完成增删查/校验/打包 | §3 R1 全部复用现有 SkillsManager，零重建 |
| ClawHub 搜索+安装+冲突三档行为符合预期 | §4 R2 全部复用；§4.2 冲突处理 UI 要求 |
| Skill 可标记为仅在指定阶段生效，切换阶段时可用性正确变化 | §5.3 per-subagent skillIds 扩展；§5.5 运行时过滤逻辑 |
| 不同 workspace 对同一 Skill 的阶段绑定互不影响 | §5.1 绑定关系为 workspace 级独立元数据 |
| 未绑定阶段的 Skill 保持全局可用行为，不产生回归 | §5.5 `unboundSkillsGlobal=true`（默认）；skillIds 字段可选，不传时继承全部 |
