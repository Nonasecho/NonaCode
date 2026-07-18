# Implement: Mock Rich Chat Transcript

## Branch and Dependencies

- Branch: `feat/mock-chat-transcript-ui`
- Base: latest `master` containing C01 and F03 (also includes C02)
- Roadmap ID: C03
- Codex dispatch mode: inline; load `trellis-before-dev` before product edits and `trellis-check` after implementation.

## Steps

- [x] Define Chat transcript domain DTOs/input factory and read-only service contract.
- [x] Create the canonical typed Chat fixture, copy a deterministic bitmap into `public/mock/`, and refactor C02 history fixtures to project from Chat messages without changing published locator/search behavior.
- [x] Implement `MockChatTranscriptService` with latest/older pagination, validation, cloning, scope isolation, runtime events/delay/errors, plus focused tests.
- [x] Implement `ChatTranscriptController` with active-scope and replacement-request epoch guards, output validation and tests.
- [x] Add proven Markdown/GFM/math/Mermaid dependencies and implement the safe shared `ChatMessageContent`/diagram renderer with component tests.
- [x] Implement `ChatTranscriptPanel` loading/empty/error/retry/load-older states, prepend scroll preservation, responsive layout and component tests.
- [x] Compose the service/controller in `createAppServices` and `AppShell`; reuse the rich renderer in C02 locator while preserving exact target scroll/highlight/live feedback.
- [x] Add AppShell regressions for initial transcript, conversation switching/empty creation and C02 locator compatibility.
- [x] Run focused tests, hardcoding guard, full Vitest, TypeScript/Vite build, diff check and task validation; fix all failures on this branch.
- [x] Start/inspect the dev server and capture Playwright screenshots at 1440x900 and 1024x768; verify image, KaTeX and Mermaid pixels plus no overlap/page overflow.
- [x] Add a seven-section executable Chat transcript contract spec and index it under `.trellis/spec/frontend/`; rerun the full gate.
- [ ] Present the exact atomic commit content, commit as `feat(frontend): add mock rich chat transcript` with `Task-Id: C03`, archive/journal, ff-only merge to `master`, run master regression and delete the feature branch.

## Test Gate

```text
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-18-mock-chat-transcript-ui
```

Visual gate:

```text
Mock Vite page at 1440x900 and 1024x768
No page-level horizontal overflow, overlap, blank Mermaid SVG or missing bitmap
```

## Risk and Rollback Points

- Preserve every existing C02 message ID, sequence and six-result `/mock/workspace` `adapter` query before expanding fixtures; run C02 service/controller/AppShell regressions immediately after projection.
- Keep Mermaid initialization/rendering isolated so browser-only behavior does not destabilize jsdom tests; test the component through a mocked renderer and verify the real renderer in Playwright.
- Do not enable raw HTML or broaden URL protocols to make a fixture render.
- Do not add clipboard calls or copy buttons without a typed platform port; that scope belongs to a later task.
- After dependency installation, verify lockfile changes contain only the selected rendering packages and their transitives.
- If AppShell integration regresses C01/C02, revert only the transcript composition before changing existing catalog/search contracts.
