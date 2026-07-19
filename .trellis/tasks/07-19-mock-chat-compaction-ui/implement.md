# Implement: Mock Chat Context Compaction Flows

## Branch and Dependencies

- Branch: `feat/mock-chat-compaction-ui`
- Base: latest `master` containing C05 `95ed38e` and current C06 integration `41ef77c`
- Roadmap ID: C07
- Dependency: C05 is ff-only merged; C06 is present on the current base and must remain compatible.
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define context budget/source/injection/checkpoint/action DTOs plus clone, arithmetic, status and transition helpers.
- [x] Add `ChatContextService` and deterministic fixture catalog for seeded/runtime message contributions, queue estimates, thresholds, summaries and memory/skills injection states.
- [x] Implement `MockChatContextService` scope state, generation, automatic/manual compact, success/failure/retry, single-flight, reset and detached snapshots using shared message/queue sources.
- [x] Implement `ChatContextController` state/action epochs and validation for scope, arithmetic, source order, generation, checkpoint identity/boundary and stale output.
- [x] Extend queue item/snapshot fixtures with fixture-owned estimated tokens without counting pending turns as used context.
- [x] Compose one shared context service with the existing message store/runtime and expose it through `AppServices`.
- [x] Add AppShell context scope hydration plus `compactIfNeeded` orchestration after non-stop terminal and before queue drain/composer unlock.
- [x] Preserve explicit stop-pause semantics; make resume compact first when automatic pending, then continue strict FIFO exactly once.
- [x] Add accessible `ChatContextBudget` control/detail UI for status, budget bar, source breakdown, queued projection, memory/skills states, manual/retry and recent checkpoint.
- [x] Add non-message checkpoint marker projection to transcript at `compactedThroughSequence`; preserve C02/C03 canonical message/search/locator identity.
- [x] Add exact automatic-compaction fixture prompt while preserving C05/C06 default/failure/retry/tool approve/reject/failure event order.
- [x] Add domain/service/controller/component/AppShell tests for budget states, manual/automatic success/failure/retry, queue ordering, stop/resume, tool compatibility, scope races and reset.
- [x] Run focused C02-C07 regressions, hardcoding, full Vitest, build, diff check and task validation; fix all failures.
- [x] Capture/inspect 1440x900 and 1024x768 healthy/critical/compacting/failed/completed context states with queue/tool surfaces, final clearance and root overflow.
- [x] Add a seven-section executable Chat context/compaction frontend contract and update streaming/composer/transcript/tool-queue/state specs; rerun the full gate.
- [ ] Present one atomic commit plan, commit as `feat(frontend): add mock chat context compaction flows` with `Task-Id: C07`, archive/journal, ff-only merge to `master`, run master regression and delete the feature branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-19-mock-chat-compaction-ui
```

Focused regression includes C02 search, C03 transcript/locator, C04 composer context, C05 streaming/retry, C06 tool approval/queue and all C07 tests. Browser validation uses the Mock Vite page at 1440x900 and 1024x768 with zero root horizontal overflow and non-negative final message/checkpoint clearance above the maximum queue/composer footprint.

## Risk and Rollback Points

- Never delete or rewrite canonical Chat messages to simulate compaction; only context projection/checkpoint state changes.
- Keep token values fixture-owned and typed. Do not introduce a fake tokenizer or JSX character counting.
- Interpose automatic compaction only at idle lifecycle boundaries; never interrupt active thinking/tool work or let queue claim race compaction.
- Preserve stop as a queue pause boundary. Resume must compact-before-claim when pending and must not send an item twice.
- A failed compaction retains the previous generation and all messages/queue items; do not publish after-token savings on failure.
- Memory/skills rows are injection-status projections only; do not implement their future services or catalogs in C07.
- Keep checkpoint marker outside `ChatMessage[]` and C02 search/locator identity.
- Do not add provider SDK/tokenizer, Rust/IPC, database persistence, remote sync, global state libraries or checkpoint restore.
