# Implement: Mock Chat Tool Approval and Queue Flows

## Branch and Dependencies

- Branch: `feat/mock-chat-tool-approval-ui`
- Base: latest `master` containing C05 commit `95ed38e`
- Roadmap ID: C06
- Dependencies: C05 and F03 are ff-only merged.
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define tool call/decision/result and turn queue DTOs, clone/status/transition helpers and domain constants without arbitrary JSON payloads.
- [x] Extend assistant snapshots/status/update validation for ordered tool calls while keeping legacy/C05 fixtures source-compatible.
- [x] Add exact tool-success/tool-failure fixture plans with approved, rejected, cancelled and result branches driven by `ScenarioRuntime`.
- [x] Extend `MockChatStreamingService` with one-shot approval gates, canonical scope-state lookup, stop cancellation, runtime failure handling and retry call reset/new identity.
- [x] Implement `ChatToolApprovalService` and controller with scope/message/run/attempt/call validation plus stale action/result isolation.
- [x] Extract reusable C04 submission canonicalization and implement `MockChatTurnQueueService` FIFO enqueue/list/remove/pause/resume/claim/complete/block/reset behavior.
- [x] Implement `ChatTurnQueueController` list/action epochs and canonical queue -> composer send -> streaming orchestration that survives UI scope changes without duplicate append.
- [x] Compose the shared streaming/approval instance and queue service in `createAppServices`; keep platform/provider/Tauri boundaries unchanged.
- [x] Add `ChatToolCallPanel` and integrate it between thinking and assistant content with accessible decision/result states and bounded long values.
- [x] Add a bounded `ChatTurnQueuePanel`; change active-response composer behavior to editable queue mode with separate stop, immutable FIFO items, remove and resume.
- [x] Extend AppShell with approval/queue scope rehydration, one-drain guard, automatic non-stop drain, explicit stop-pause and stale UI isolation.
- [x] Add service/controller/component/AppShell regressions for approve, reject, tool failure, stop while waiting/running, retry call identity, queue send failure, auto-drain and workspace/conversation switching.
- [x] Run focused C02-C06 regressions, hardcoding guard, full Vitest, build, diff check and task validation; fix all failures.
- [x] Capture and inspect 1440x900 and 1024x768 states for pending approval, tool result, queued/paused/blocked tray, final-message clearance and root overflow.
- [x] Add a seven-section executable Chat tool/queue frontend contract and update streaming/composer/transcript/state specs; rerun the full gate.
- [ ] Present one atomic commit plan, commit as `feat(frontend): add mock tool approval and queue flows` with `Task-Id: C06`, archive/journal, ff-only merge to `master`, run master regression and delete the feature branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-18-mock-chat-tool-approval-ui
```

Focused regression should include C02 search, C03 transcript, C04 composer, C05 streaming and all new C06 tests. Browser validation uses the Mock Vite page at 1440x900 and 1024x768 with root overflow zero and the final message fully clear of the maximum queue/composer footprint.

## Risk and Rollback Points

- Preserve C05 default/failure fixture event order before adding tool-aware branches; exact C06 prompts must be the only baseline behavior change.
- Keep tool state on the owning assistant snapshot and validate the legal transition graph; do not add unrelated standalone tool/system transcript rows.
- Resolve approval gates on stop/reset so no promise or active run remains permanently pending.
- Complete/remove a queue item only after C04 acceptance; never requeue an already-appended user message after a stale UI result.
- Reuse C04 canonical validation for queued context; do not create a second model/mode/cwd/attachment rule set.
- Keep FIFO drain single-flight per scope and message-local across scopes; avoid one global generation that cancels unrelated work.
- Tool result failure is typed business output followed by assistant completion; runtime/service failure remains the C05 failed-assistant path.
- Do not add persistent permissions, terminal/MCP/network execution, context budget, queue editing/reordering or new backend capability.
