# Frontend Mock Roadmap Continuation Handoff

> Prepared: 2026-07-21
> Resume point: after K02 completion, fast-forward merge, and archive; K03 is the next child
> Canonical roadmap: `mock-first-task-roadmap.md`

## Current State

- T01 `Mock Tool Dock interactions`, T02 `Mock Terminal sessions and Background
  Jobs`, T03 `Mock Local Tunnel create/status/stop`, and M01 `Mock MCP Hub
  browse/search/category/install` are complete and ff-only merged to `master`.
- M01 feature commit:
  `c59edb49734509bd3a3f87b44b49a538ef8fff3a`.
- M01 archive commit:
  `e644d6cd0a8bb46f32529dd48e9691ced823b4d5`.
- M01 archive:
  `.trellis/tasks/archive/2026-07/07-20-mock-mcp-hub-ui/`.
- M01 final gates passed: focused 9 files / 129 tests, hardcoding 1 baseline /
  0 new / 0 stale, TypeScript production build, Mock-backed Tauri debug
  no-bundle, task validation, `git diff --check`, and Chrome at 1440x900 and
  1024x768 across browse/search/category, empty/error/retry, install pending,
  navigation restoration, expanded/collapsed navigation, and zero root
  overflow/Header-Sidebar overlap.
- M02 `Mock MCP Server management` is complete and fast-forward merged to
  `master`.
- M02 feature commit:
  `0279bbbf0922eeb41234bbd1ea35d3b28af62b34`.
- M02 archive commit:
  `a4bd1ffe1fccad49439e2e0bf02c893d2a3f0499`.
- M02 final gates passed: focused 11 files / 176 tests, full 128 files /
  853 tests, hardcoding 1 baseline / 0 new / 0 stale, production build,
  Mock-backed Tauri debug no-bundle, task validation, `git diff --check`, and
  fresh Chrome at 1440x900 and 1024x768. Browser metrics reported zero root
  and workspace horizontal overflow and zero Sidebar/content and
  Header/workspace overlap at both sizes.
- The post-merge low-concurrency full regression passed 120 files / 777 tests.
  A default-worker run completed with 776 / 777 passing because the Terminal
  `140x40` asynchronous timing assertion flaked under load; the test passed on
  focused rerun and in the stable low-concurrency full run.
- K01 `Mock Skills library management` is complete and fast-forward merged to
  `master`.
- K01 feature commit:
  `e3b1da80afbe4bc266cef55aa62ecc6de920f028`.
- K01 archive commit:
  `12db452a23dc992acbfa31ba8bb9d4a3bd7e4d3b`.
- K01 archive:
  `.trellis/tasks/archive/2026-07/07-21-mock-skills-library-ui/`.
- K01 final gates passed: focused 9 files / 133 tests, full 135 files / 888
  tests, hardcoding 1 baseline / 0 new / 0 stale, production build,
  Mock-backed Tauri debug no-bundle, task validation, `git diff --check`, and
  fresh Chrome at 1440x900 and 1024x768. Browser metrics reported zero root
  horizontal overflow and zero Sidebar/Header/content overlap at both sizes.
- The post-merge full regression passed 135 files / 888 tests with the
  repository-wide two-worker ceiling.
- K02 `Mock ClawHub search/detail/install/update/conflict` is complete and
  fast-forward merged to `master`.
- K02 feature commit:
  `797bd80bb376d825fe532e44dbad5f30f343a99f`.
- K02 archive commit:
  `50d9c1d2d71afbd2e663ebf0f8cfe3f716632c6c`.
- K02 archive:
  `.trellis/tasks/archive/2026-07/07-21-mock-clawhub-install-ui/`.
- K02 final gates passed: focused 12 files / 146 tests, full 143 files / 920
  tests, hardcoding 1 baseline / 0 new / 0 stale, production build,
  Mock-backed Tauri debug no-bundle, task validation, `git diff --check`, and
  fresh Chrome at 1440x900 and 1024x768. Browser metrics reported zero root
  horizontal overflow and zero Header/Sidebar/Skills overlap at both sizes.
- The post-merge full regression passed 143 files / 920 tests, and the
  production build passed.
- This document is now the authoritative persisted continuation count after
  K02.
- Trellis parent child progress is internal artifact progress; it is not the
  approved 43-task roadmap denominator.
- The session-end push publishes the K02 feature, archive, continuation, and
  journal commits together. A continuation machine should verify that
  `origin/master` contains the K02 hashes above before starting K03.

## Canonical Progress

The approved scope is 43 atomic tasks. After K02, 34 are complete and 9 remain.

| Group | Completed IDs | Count |
|---|---|---:|
| Governance | G01-G03 | 3 |
| Foundations | F01-F06 | 6 |
| Workspace | W01-W04 | 4 |
| Chat | C01-C07 | 7 |
| Pipeline/Agent | A01-A07 | 7 |
| Dock/local tools | T01-T03 | 3 |
| MCP | M01-M02 | 2 |
| Skills | K01-K02 | 2 |
| Total |  | 34 |

`T04`, `R01`, and `R02` remain permanently excluded by the user. They are not
part of the 43-task denominator and must not be recreated as SSH/SFTP, Gateway,
Remote WebUI, remote workspace, or reconnect placeholders.

## Remaining 9 Tasks

| ID | Deliverable | Branch | Depends |
|---|---|---|---|
| K03 | Mock Skill authoring/validation/package/Stage binding | `feat/mock-skill-authoring-ui` | K01, A06 |
| Y01 | Mock Memory list/filter/read/search | `feat/mock-memory-browser-ui` | F02, F06 |
| Y02 | Mock Memory write/update/delete/accept/conflict | `feat/mock-memory-mutation-ui` | Y01 |
| Y03 | Mock Memory Organizer settings/history/apply/quota/clear | `feat/mock-memory-organizer-ui` | Y02 |
| N01 | Mock Cron bash/http/prompt CRUD/enable/remaining runs | `feat/mock-cron-task-ui` | F02, F06 |
| N02 | Mock Cron logs/results/failures/prompt handoff | `feat/mock-cron-log-ui` | N01, C01 |
| S01 | Mock theme/language/general/about/app update settings | `feat/mock-app-settings-ui` | F05, F06 |
| S02 | Mock System Tools and Hooks settings | `feat/mock-system-tools-hooks-ui` | F03, F06, C06 |
| I01 | Final public-surface coverage/hardcoding/desktop acceptance | `test/frontend-mock-surface-acceptance` | All included feature tasks |

## Recommended Order

Use this conservative sequence to minimize shared AppShell/Settings churn:

```text
K03
Y01 -> Y02 -> Y03
N01 -> N02
S01 -> S02
I01
```

The dependency-ready roots are K03, Y01, N01, S01, and S02. The persisted
recommendation and next `/goal` child is K03. Create and activate it through the
normal Trellis lifecycle before implementation.

For every remaining child, retain the roadmap discipline: one independently
testable task, latest clean `master`, one final feature commit, `git merge
--ff-only`, post-merge regression, archive commit, continuation update, and
separate journal commit.
