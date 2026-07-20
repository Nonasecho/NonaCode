# T01 Final Validation

## Automated Gates

Executed from the T01 feature worktree on 2026-07-20.

| Gate | Result |
|---|---|
| Focused Vitest command from `implement.md` | 7 files, 120 tests passed |
| `pnpm check:hardcoding` | 4 existing baseline findings, 0 new, 0 stale |
| `pnpm test --run` | 100 files, 667 tests passed |
| `pnpm test --run --maxWorkers=1` | 100 files, 667 tests passed |
| `pnpm build` | Passed; 4,279 modules transformed |
| `pnpm exec tsc --noEmit` | Passed |
| `git diff --check` | Passed; only Git line-ending notices |
| `python ./.trellis/scripts/task.py validate .trellis/tasks/07-20-mock-tool-dock-ui` | Passed |
| `pnpm tauri build --debug --no-bundle` | Passed; built `src-tauri/target/debug/nonacode.exe` |

The production and Tauri builds retained the existing large-chunk warning. Tauri also retained the existing `.app` bundle-identifier recommendation and Windows linker library notice. None were introduced by T01.

Two intermediate default-worker full runs hit different pre-existing AppShell timing assertions under load. Each affected test passed immediately in isolation, the complete single-worker suite passed, and a final default-worker `pnpm test --run` passed all 667 tests.

After feature commit `9eb50fa9513af6faab774d592209dc1298bc8fe9` was ff-only merged to `master`, `pnpm test --run` again passed 100 files / 667 tests and `pnpm build` passed.

## Real Chromium

A fresh Vite process from the current worktree was opened through Playwright 1.55.0 using the installed Microsoft Edge binary. Each viewport independently exercised:

- typed two-surface catalog load and tab activation;
- native pointer drag and explicit move command reorder;
- active close fallback, final close, empty Dock, opener focus, and both surface reopens;
- pointer resize, Home/End/Arrow bounds, 64 px collapse, rail activation, and width restore;
- Files and Git launch callbacks with workbench return and active-surface preservation;
- document overflow and center/Dock boundary metrics;
- full-page screenshot inspection for Header, Sidebar, Composer, tabs, controls, content, and text overlap.

| Viewport | Effective max | Pointer result | Final Dock | Center width | Document overflow | Center/Dock boundary |
|---|---:|---:|---:|---:|---:|---|
| 1440x900 | 560 px | 472 px | 344 px | 824 px | 0 px | 1096 px = 1096 px |
| 1024x768 | 464 px | 464 px clamp | 344 px | 408 px | 0 px | 680 px = 680 px |

Current-worktree screenshot SHA-256 values:

- 1440x900: `95E82D2CDAFC17E819249BEF353F015B5B9C06E8C70A9DB5DBCE40F1FF294291`
- 1024x768: `726986A69CD4520859D41BAEBD386C728102E769644A3E8BEE5D29691A9D8C5C`

Screenshots were inspected from the system temporary evidence directory and intentionally not added to the repository.

## Independent Review

Six read-only final reviews covered acceptance, reducer atomicity, UI/accessibility, scope, specs, and test credibility. Confirmed findings were resolved before the final gates:

- added validated `pipeline | launcher` surface kinds;
- initialized revision-zero snapshots before applying reducer actions and ignored lower stale catalog revisions;
- canceled obsolete AppShell capability responses;
- rejected a lower-revision catalog from a replacement capability adapter so catalog definitions and reducer state cannot diverge;
- focused the opener after closing the final tab;
- added an AppShell regression proving local Dock actions call no business mutation boundary.

The scope review found no dependency/lockfile, Tauri/Rust/IPC, persistence, process, network, filesystem, Git mutation, or excluded-surface additions. The reported empty-Dock opener issue was disproved by the always-mounted header opener, existing component coverage, and both real-browser reopen sequences.
