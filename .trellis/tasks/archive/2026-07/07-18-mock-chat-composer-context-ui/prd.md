# Mock Chat Composer and Context Controls

## Goal

为当前 available workspace 与 active conversation 提供可替换的 typed Mock composer，使用户能够选择工作目录、模型、模式和确定性附件，提交一条 user message，并立即在 C03 transcript 与 C02 history search 中看到同一条 canonical message。

## Background

- C03 已提供只读 transcript、rich renderer 与 canonical Chat fixture；当前 `ChatComposer` 仍把输入提交为 Pipeline，附件/想法/联网按钮没有 composer 行为，并显示固定 `master` 文本。
- C04 负责 composer context 与非流式 user-message acceptance。Assistant streaming/thinking/usage/stop/retry 属于 C05；tool/system actions 与 queue 属于 C06。
- 当前 `PlatformPort` 只有 directory/confirm；本任务使用 typed Mock attachment candidates，不直接调用浏览器/Tauri file picker，也不扩展不存在的真实文件能力。

## Requirements

- 定义 camelCase composer scope、model/mode/cwd/attachment option、selected context、configuration、send input/result DTO，以及 `ChatComposerService.loadConfiguration()` / `sendMessage()`；UI 不接触 Mock fixture、Tauri 或 transport shape。
- 抽取 shared deterministic Mock message store，作为 C02 search、C03 transcript 与 C04 send 的运行时消息真源；初始值来自 canonical Chat fixture，读取返回 detached copies，reset 恢复 fixture。
- `createAppServices` 为 transcript/history/composer 注入同一个 message store；成功发送的 user message 必须在当前 transcript refresh 后可见，并能被 C02 user-only search/locator 找到。
- Composer configuration 由 typed fixture/factory 提供 Agent/Plan/Ask modes、Claude/Codex/Gemini read-only model options、workspace-scoped working directories 与 attachment candidates；A04 才拥有 provider/model CRUD、credentials、Base URL 或导入。
- Working directory 必须属于当前 workspace 的 configuration；未知/动态 workspace 至少提供 workspace root。Model、mode 和 attachment IDs 必须来自当前 configuration。
- 附件支持打开 candidate menu、添加、去重、移除，并在 UI/service 两层执行最多 4 个、总计不超过 25 MiB 的限制；发送成功清空 attachments，失败保留 attachments 以便重试。
- Draft 与已选 cwd/model/mode 在当前前端会话中按 `(workspacePath, conversationId)` 隔离并可切换回来恢复；workspace/conversation 之间不得串 draft、context 或 attachments。
- Send 对 message content 去除首尾空白，拒绝 blank 或超过 12,000 characters；通过共享 `ScenarioRuntime` 生成 ID/time/delay/error/event，并在 scope 内分配递增 sequence。
- 发送期间禁用重复 send；成功后清空该 scope draft、保留 cwd/model/mode、刷新 transcript；失败时保留 draft/context，显示可重试错误，不影响 catalog/Pipeline/workspace。
- `ChatComposerController` 对 load/send 使用独立 request epochs；scope 改变后迟到成功与失败均返回 `null`，不得清空或刷新新 scope。
- Composer 支持按钮发送以及 Enter 发送、Shift+Enter 换行和 IME composing 防误发；无 active conversation、配置加载中或配置错误时提供明确 disabled/loading/error-retry state。
- Context controls 使用 typed option labels：mode 使用 segmented control，cwd/model/attachment 使用可访问 menu，已选附件显示可移除 chip；所有动态文本在 1440x900 和 1024x768 中不得造成 root overflow 或遮挡 transcript/composer controls。
- 现有 Right Sidebar Pipeline quick action 继续创建 Pipeline；C04 只取消主 composer 对 Pipeline create 的错误接线，不修改 Pipeline service contract。

## Acceptance Criteria

- [x] Shared store 的 initial list/append/next-sequence/reset/detached-copy 测试通过；App composition 证明 history/transcript/composer 共享同一实例行为。
- [x] Mock composer service 对 configuration defaults、known/dynamic workspace、send result、runtime ID/time/events/error、invalid scope/content/context、attachment duplicate/count/size 和 reset 有测试。
- [x] Controller 对 active scope guard、load/send delegation、replacement request、workspace/conversation stale success/failure 和 invalid returned scope/message 有测试。
- [x] Composer component 覆盖 loading、load retry、cwd/model/mode menus、attachment add/dedupe/remove/limit、scope-isolated draft/context、Enter/Shift+Enter/IME、sending lock、send failure preservation 和 success clearing。
- [x] 发送 user message 后 active C03 transcript 显示 deterministic message；C02 搜索能返回并定位该 message；原有六条 `/mock/workspace` `adapter` fixture 结果在发送前保持不变。
- [x] 切换 conversation/workspace 时 draft/context/attachments 不串线，旧 load/send success 或 error 不改变新 scope；回到旧 scope 恢复未发送 draft/context。
- [x] 主 composer 的 send 不再创建 Pipeline，Right Sidebar 的创建 Pipeline 操作仍保持可用，C01/C02/C03/Workspace/Pipeline regressions 通过。
- [x] 1440x900 与 1024x768 浏览器验收无 root horizontal overflow、菜单/附件/controls 重叠或最后消息被 composer 遮挡；keyboard 与 accessible names 可操作。
- [x] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check`、task validation 和 master regression 全部通过。

## Out of Scope

- C05 assistant response、streaming chunks、thinking、usage、stop、regenerate/retry-response。
- C06 system/tool messages、tool approval/result、turn queue、system tools 或联网执行。
- C07 context budget、compaction、summary、checkpoint。
- A04 provider/model settings、credentials、custom Base URL、model import 或 persistent defaults。
- W02 file tree/browser、真实文件读取/upload、drag-and-drop、native file dialog 或 attachment content parsing。
- Rust Chat command/store、IPC mapper、database persistence、remote send 或 cross-session draft persistence。

## Final Main Commit

`feat(frontend): add mock chat composer and context controls`

Required trailer: `Task-Id: C04`
