# NonaCode 前端 UI 现代化重构与接口变更建议清单

本文档详细记录了本次前端 UI 现代化重构的交互逻辑优化点，以及为了进一步提升桌面工作台体验所建议修改或新增的后端 IPC / Tauri 接口契约，供后续后端迭代参考。

---

## 1. 前端 UI 与交互优化总结

### 1.1 全局视觉与设计令牌（Design Tokens）
- **统一色彩契约**：以微冷灰和纯净 Slate 为基调，配合纯正科技蓝（Brand `#2563eb`）、翠绿（Success `#16a34a`）、琥珀金（Warning `#d97706`）、珊瑚红（Danger `#dc2626`）精准表达应用运行与错误状态。
- **高密度微圆角体系**：由原先较大圆角（16px+）收敛至专业工程级圆角（`6px - 8px` / `--radius-sm`, `--radius-md`），提高信息密度与屏幕利用率。
- **暗黑模式（Dark Mode）**：全局统一了深色面板底色（`#090d16` / `#0f172a` / `#1e293b`），杜绝局部高反差白斑问题。

### 1.2 导航框架与外壳（AppShell, Sidebar & Header）
- **左侧功能区分类清晰**：
  - **核心工作区**：对话工作台（Workbench）、上下文记忆（Memory）
  - **代码与工程**：工作区文件（Files）、版本控制（Git）
  - **能力生态**：Agent Skills 库、MCP 协议中心
  - **系统管理**：集中系统设置（Settings）
- **顶部栏高度优化**：由 84px 压缩至 52px，展示紧凑型面包屑与工作区绝对路径提示，状态指示灯胶囊化。

### 1.3 核心对话工作台（Workbench & Tool Dock）
- **流式思考（Thinking Stream）**：支持优雅折叠/展开动画与毫秒级耗时呈现。
- **敏感工具审批（Tool Approval）**：高亮呈现操作差异 Diff、风险等级，提供拒绝、单次允许、记住偏好 3 级操作。
- **输入胶囊（Composer）**：上下文标签、模型选择、Token 预算监控紧凑排列，支持多附件与实时排队状态联动。
- **Tool Dock 扩展坞**：流水线（Pipeline）、终端（Terminal）、后台任务（Jobs）支持即时 Tab 切换与运行反馈。

### 1.4 Git 代码审查与 Diff 交互（Git Review & Diff Navigation）
- **全键盘快捷键极速审查**：
  - `j` / `↓`：快速跳到下一个改动块（Next Hunk）或下一个文件。
  - `k` / `↑`：快速跳到上一个改动块（Previous Hunk）或上一个文件。
  - `v`：一键将当前文件切换为「已审阅 / 待审阅（Mark Viewed / Unmark）」状态。
  - `e`：在文件编辑器中即时打开当前审查的文件。
  - *智能防冲突：用户在表单/输入框/下拉菜单中输入内容时，全局快捷键自动静默。*
- **Diff 细节升级**：等宽字体精细化对齐，行号与前缀着色更清晰易读。

### 1.5 子模块与设置（Memory, Skills, MCP, Settings）
- 统一使用 **Segmented Tabs（胶囊分段控制器）** 与 **Split-Pane（主从分栏布局）**，极大降低认知与操作路径成本。

---

## 2. 后端接口优化与新增需求建议（API / IPC Gap Analysis）

为了支撑更丝滑的交互体验，建议在后续版本中补充或增强以下 Tauri IPC 接口能力：

### 2.1 会话管理与历史检索（Conversations & History）
1. **`conversation_pin_toggle` / `conversation_share_toggle`**
   - **现状**：目前置顶与共享已由前端乐观更新。
   - **建议**：确保后端在持久化存储中支持 `pinned_at` 和 `shared` 字段的高效排序索引。
2. **`history_search_fulltext`**
   - **现状**：前端基于工作区上下文过滤。
   - **建议**：后端支持基于 SQLite FTS5 的全文分词检索（支持按关键词、工具调用类型 `tool_type`、时间范围精确过滤并返回命中高亮片段）。

### 2.2 模型供应商与动态发现（Provider & Discovery）
1. **`provider_model_test_connection`**
   - **现状**：添加或修改 API Key 后，需触发完整 discover 或等到首条消息报错。
   - **建议**：新增即时连通性测试接口 `provider_test_connection(provider_id: String, base_url: String, api_key: String) -> Result<LatencyMs, Error>`，在填写表单时即可即时给出绿色 Ping 延迟或具体鉴权失败原因。
2. **`provider_model_quota_query`**
   - **建议**：针对官方服务（如 Claude/OpenAI）支持查询并返回当前 Token 余额或当月用量。

### 2.3 终端与后台任务（Terminal & Background Jobs）
1. **`terminal_spawn_session` / `terminal_write_stdin`**
   - **现状**：目前主要依赖静态命令触发与日志读取。
   - **建议**：提供真正的 PTY 交互式会话支持（基于 `portable-pty`），以便前端 Tool Dock 终端可以实时运行交互式命令（如 `npm run dev`、`git rebase -i` 等）。
2. **`jobs_cancel` / `jobs_kill`**
   - **建议**：支持对后台卡住的任务（如长时间未退出的测试进程）进行精确 Process ID 强制终止。

### 2.4 上下文记忆自动整理（Memory Organizer）
1. **`memory_organize_dry_run`**
   - **建议**：在执行正式记忆合并前，返回预演结果（包括候选冲突项、相似度分值以及建议合并的内容预览），供前端在界面上展示对比 Diff。
2. **`memory_export_markdown`**
   - **建议**：一键将当前项目积累的记忆规则打包导出为标准 `CLAUDE.md` 或 `.cursorrules` 文件。

---

## 3. 当前工程运行与编译状态
- **TypeScript 编译**：`tsc --noEmit` 通过。
- **安全及硬编码门禁**：`pnpm check:hardcoding` 与 `pnpm check:security` 全部通过。
- **前端生产打包**：`pnpm build`（Vite 生产包打包）构建成功。
