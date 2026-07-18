# Implement: Mock Chat Streaming and Thinking States

## Branch and Dependencies

- Branch: `feat/mock-chat-streaming-ui`
- Base: latest `master` containing C03 and C04
- Roadmap ID: C05
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define assistant response metadata, usage, status, update/result/input DTOs and `ChatStreamingService` contract.
- [x] Add typed default/failure/retry streaming fixture plans with thinking/content chunks and progressive usage snapshots.
- [x] Extend `MockChatMessageStore` with detached lookup/replace and immutable message identity/assistant association validation.
- [x] Implement `MockChatStreamingService` start lifecycle, active-run guards, runtime events/errors, stop preservation, same-slot retry and reset.
- [x] Implement `ChatStreamingController` active-scope/update/result epochs and validation for start/stop/retry.
- [x] Extend transcript rendering with live message upsert, thinking disclosure, streaming cursor, status/usage/error metadata and retry action.
- [x] Extend C04 composer action state so active response disables editing and exposes stop without changing draft/context acceptance rules.
- [x] Compose streaming service/controller in AppShell; auto-start after C04 send, refresh terminal transcript, and isolate live/action state by scope.
- [x] Add integration regressions for completed flow, stop partial preservation, failed same-slot retry, duplicate-send lock, scope stale events and C02 user-only search.
- [x] Run focused C02-C04 regressions, hardcoding guard, full Vitest, TypeScript/Vite build, diff check and task validation; fix all failures.
- [x] Capture and inspect 1440x900 and 1024x768 browser states for thinking, streaming, stop/retry, completed usage, final-message clearance and root overflow.
- [x] Add a seven-section executable Chat streaming frontend contract and update affected transcript/composer/state specs; rerun the full gate.
- [x] Present one atomic commit plan, commit as `feat(frontend): add mock streaming and thinking states` with `Task-Id: C05`, archive/journal, ff-only merge to `master`, run master regression and delete the feature branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-18-mock-chat-streaming-ui
```

Visual gate:

```text
Mock Vite page at 1440x900 and 1024x768
Root overflow = 0; active thinking/content and terminal usage remain above composer; stop/retry controls are operable.
```

## Risk and Rollback Points

- Run C02/C03/C04 regressions immediately after changing `ChatMessage` and store clone/replace behavior.
- Keep callback updates as full detached snapshots; do not duplicate delta reducers in service, controller and React.
- Convert post-append runtime errors to visible failed terminal state so partial messages never remain permanently active.
- Do not add tool/system message variants, queue state or compaction counters to satisfy streaming UI.
- Keep retry on the same message identity; appending a second assistant row violates the approved C05 attempt rule.
- Keep all chunk/usage/error business plans in fixtures; no hardcoding baseline additions.
