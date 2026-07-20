# Frontend Mock Roadmap Continuation Handoff

> Prepared: 2026-07-20
> Resume point: after T01 completion; no next child task is active
> Canonical roadmap: `mock-first-task-roadmap.md`

## Current State

- T01 `Mock Tool Dock interactions` is complete and ff-only merged to `master`.
- Feature commit: `9eb50fa9513af6faab774d592209dc1298bc8fe9`.
- Archive commit: `2505c6f`.
- T01 archive: `.trellis/tasks/archive/2026-07/07-20-mock-tool-dock-ui/`.
- Final T01 gates passed: focused 7 files / 120 tests, full 100 files / 667 tests, hardcoding 4 baseline / 0 new / 0 stale, TypeScript, production build, Mock-backed Tauri debug no-bundle, task validation, and Chromium at 1440x900 and 1024x768.
- Post-merge `master` regression passed 100 files / 667 tests and `pnpm build`.
- Two intermediate default-worker full runs hit different pre-existing AppShell timing assertions under load. Both tests passed in isolation; the full single-worker suite and a later default-worker suite passed all 667 tests.
- Stop here. Do not create or activate T02 in this session.

## Canonical Progress

The approved scope is 43 atomic tasks. After T01, 28 are complete and 15 remain.

| Group | Completed IDs | Count |
|---|---|---:|
| Governance | G01-G03 | 3 |
| Foundations | F01-F06 | 6 |
| Workspace | W01-W04 | 4 |
| Chat | C01-C07 | 7 |
| Pipeline/Agent | A01-A07 | 7 |
| Dock/local tools | T01 | 1 |
| Total |  | 28 |

`T04`, `R01`, and `R02` are permanently excluded by the user. Do not create tasks, placeholders, dependencies, or acceptance gaps for SSH/SFTP, Gateway, or Remote WebUI. They are not part of the 43-task denominator.

The former 50 RPM / 10 concurrent-agent limit was removed by the user. No project-specific replacement limit was added; follow the current runtime and `AGENTS.md` limits.

## Remaining 15 Tasks

| ID | Deliverable | Branch | Depends |
|---|---|---|---|
| T02 | Mock Terminal sessions and Background Jobs | `feat/mock-terminal-jobs-ui` | T01, W01 |
| T03 | Mock Local Tunnel create/status/stop | `feat/mock-local-tunnel-ui` | T01 |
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

## Recommended Resume

Resume with T02 on `feat/mock-terminal-jobs-ui`. T01 and W01 are complete, so its dependencies are satisfied, and it is the next item in roadmap Wave 2. Keep T02 limited to deterministic Mock Terminal sessions and Background Jobs; do not absorb T03 or any excluded remote behavior.

On the other computer:

```powershell
git switch master
git pull --ff-only
python ./.trellis/scripts/get_context.py
```

Then start a new Codex goal using this handoff as the persisted resume context. Follow Trellis from task creation/planning through activation; do not reuse the archived T01 task as the active task.

For every remaining child, retain the roadmap discipline: one independently testable task, latest clean `master`, one final feature commit, `git merge --ff-only`, post-merge regression, archive commit, and separate journal commit.
