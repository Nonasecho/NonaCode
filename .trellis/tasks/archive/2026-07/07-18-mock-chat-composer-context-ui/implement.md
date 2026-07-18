# Implement: Mock Chat Composer and Context Controls

## Branch and Dependencies

- Branch: `feat/mock-chat-composer-context-ui`
- Base: latest `master` containing C03 and W01
- Roadmap ID: C04
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define composer domain DTOs/constants/input factories and `ChatComposerService` contract.
- [x] Add typed model/mode/cwd/attachment fixtures with known-workspace and root-only fallback configuration factories.
- [x] Extract `MockChatMessageStore`; refactor C02/C03 Mock services and app composition to read a shared store while preserving existing tests/fixtures.
- [x] Implement `MockChatComposerService` configuration/send validation, deterministic user message append, errors/events/reset, and focused tests.
- [x] Implement `ChatComposerController` active-scope/epoch/output guards and tests.
- [x] Replace the placeholder composer with the typed C04 component: scoped context cache, menus, segmented modes, attachment chips/limits, keyboard behavior, loading/error/retry/sending states, and component tests.
- [x] Refactor AppShell draft state to workspace/conversation scope, compose the service/controller, refresh C03 after send, and remove only the main-composer Pipeline wiring.
- [x] Add AppShell regressions proving sent message transcript/search/locator integration, scope isolation, and retained Right Sidebar Pipeline creation.
- [x] Run focused C01-C03 regressions, hardcoding guard, full Vitest, TypeScript/Vite build, diff check and task validation; fix all failures.
- [x] Capture/inspect Playwright states at 1440x900 and 1024x768 for menus, attachments, sent transcript and error-free overlap/root overflow measurements.
- [x] Add a seven-section executable Chat composer frontend contract and update affected transcript/history specs; rerun the full gate.
- [x] Present one atomic commit plan, commit as `feat(frontend): add mock chat composer and context controls` with `Task-Id: C04`, archive/journal, ff-only merge to `master`, run master regression and delete the feature branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-18-mock-chat-composer-context-ui
```

Visual gate:

```text
Mock Vite page at 1440x900 and 1024x768
Root overflow = 0; composer/menu/chips fit; final message clears the composer
```

## Risk and Rollback Points

- Run all C02 search and C03 transcript tests immediately after store extraction; shared mutability must not change fixture order/count or leak between service tests.
- Keep message append atomic after validation/runtime failure so rejected sends cannot appear in transcript/search.
- Do not implement assistant placeholders or tool/system messages in C04; those would create C05/C06 contract debt.
- Do not add a browser/Tauri file call to satisfy attachment UI; candidates are a Mock adapter concern until a typed file-picker/content contract exists.
- Keep model/mode/path business collections in fixtures, not JSX or Mock service bodies; no hardcoding baseline additions.
- Preserve Right Sidebar Pipeline creation tests while removing composer-to-Pipeline coupling.
