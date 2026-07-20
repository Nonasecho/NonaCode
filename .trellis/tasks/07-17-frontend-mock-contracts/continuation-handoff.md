# Frontend Mock Roadmap Continuation Handoff

> Prepared: 2026-07-20
> Resume point: after T03 completion; no next child task is active
> Canonical roadmap: `mock-first-task-roadmap.md`

## Current State

- T01 `Mock Tool Dock interactions`, T02 `Mock Terminal sessions and Background
  Jobs`, and T03 `Mock Local Tunnel create/status/stop` are complete and
  ff-only merged to `master`.
- T03 feature commit:
  `238fbb48c5c9c9612f033a421c447363b13b480a`.
- T03 archive commit:
  `e953842aa8183fb54d9dc2cdb24cfc671b14f04a`.
- T03 archive:
  `.trellis/tasks/archive/2026-07/07-20-mock-local-tunnel-ui/`.
- T03 final gates passed: focused 12 files / 144 tests, supplemental 9 files /
  126 tests, hardcoding 4 baseline / 0 new / 0 stale, TypeScript, production
  build, Mock-backed Tauri debug no-bundle, task validation, and Chrome at
  1440x900 and 1024x768 with both `t03` markers and zero root overflow/overlap.
- The post-merge stable full regression passed 113 files / 740 tests and
  `pnpm build`. A default-worker run completed with 738 / 740 passing because
  two hardcoding-guard tests exceeded their 5-second timeout under load; both
  passed in the stable full run.
- The previous handoff stopped at T01 and was stale by two tasks. This document
  is now the authoritative persisted continuation count.
- Trellis parent child progress such as `32/32` is internal artifact progress;
  it is not the approved 43-task roadmap denominator.
- The T01-T03 history has been published and pulled across machines. Remote
  publication is no longer a prerequisite for selecting the next task.

## Canonical Progress

The approved scope is 43 atomic tasks. After T03, 30 are complete and 13 remain.

| Group | Completed IDs | Count |
|---|---|---:|
| Governance | G01-G03 | 3 |
| Foundations | F01-F06 | 6 |
| Workspace | W01-W04 | 4 |
| Chat | C01-C07 | 7 |
| Pipeline/Agent | A01-A07 | 7 |
| Dock/local tools | T01-T03 | 3 |
| Total |  | 30 |

`T04`, `R01`, and `R02` remain permanently excluded by the user. They are not
part of the 43-task denominator and must not be recreated as SSH/SFTP, Gateway,
Remote WebUI, remote workspace, or reconnect placeholders.

## Remaining 13 Tasks

| ID | Deliverable | Branch | Depends |
|---|---|---|---|
| M01 | Mock MCP Hub browse/search/category/install entry | `feat/mock-mcp-hub-ui` | F03, F06 |
| M02 | Mock MCP Server CRUD/enable/test/diagnostics/tools-list | `feat/mock-mcp-management-ui` | M01, C06 |
| K01 | Mock Skills library/enable/preview/import/status | `feat/mock-skills-library-ui` | F03, F06 |
| K02 | Mock ClawHub search/detail/install/update/conflict | `feat/mock-clawhub-install-ui` | K01 |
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
M01 -> M02
K01 -> K02 -> K03
Y01 -> Y02 -> Y03
N01 -> N02
S01 -> S02
I01
```

The dependency-ready roots are M01, K01, Y01, N01, S01, and S02. The persisted
recommendation is M01, but no task should be created or activated until the user
selects the next item.

For every remaining child, retain the roadmap discipline: one independently
testable task, latest clean `master`, one final feature commit, `git merge
--ff-only`, post-merge regression, archive commit, continuation update, and
separate journal commit.
