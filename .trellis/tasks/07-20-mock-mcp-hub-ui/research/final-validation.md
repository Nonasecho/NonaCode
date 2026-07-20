# M01 Final Validation Evidence

## Real Chrome

Fresh Chrome 150 headless sessions loaded the current Vite worktree from
`http://127.0.0.1:4175/`. The task-specific marker
`data-testid="m01-mcp-hub"` was present before measurements or screenshots were
accepted.

Both 1440x900 and 1024x768 runs covered:

- expanded and collapsed Sidebar MCP navigation;
- the initial six-entry deterministic catalog and installed/available states;
- name, publisher, summary, and tag searches;
- no-result, clear, category filtering, composed category/search, and blank
  query restoration;
- current browse failure with retained data plus explicit retry;
- install failure rollback plus explicit retry;
- observable `available -> installing -> installed` state;
- navigation to Skills during installation, return to the retained query and
  installed record, and visible success feedback;
- keyboard focus on the labelled search input;
- root/body/main/feature overflow, Header/feature and Sidebar/feature overlap,
  viewport-right overflow, and off-viewport interactive controls.

Failures were injected through the live AppShell-composed
`MockMcpHubService`/`ScenarioRuntime`; no test-only production branch or global
debug API was added. Chrome reported no runtime or browser-log error.

| Viewport | Final query/state | Root/body/main overflow X | MCP scroll-pane overflow X | Header overlap | Sidebar overlap | Viewport-right overflow | Off-viewport controls |
|---|---|---:|---:|---:|---:|---:|---:|
| 1440x900 | `repo`, revision 2, Repo Navigator installed | 0 / 0 / 0 px | 0 px | 0 px | 0 px | 0 px | 0 |
| 1024x768 | `repo`, revision 2, Repo Navigator installed | 0 / 0 / 0 px | 0 px | 0 px | 0 px | 0 px | 0 |

The 1440x900 final scroll pane measured 540 px client/scroll height; the
1024x768 final scroll pane measured 408 px client/scroll height. The full
initial catalog used the feature-local vertical scroller at both sizes. All
four screenshots were visually inspected: cards, controls, badges, error/success
feedback, long copy, and the collapsed rail remained readable without clipping
or overlap.

Screenshots are retained outside the repository at
`C:\Users\16061\AppData\Local\Temp\nonacode-m01-browser-final`:

| Capture | SHA-256 |
|---|---|
| `m01-1440x900-initial.png` | `8578057132ED4A35CB06C73E6C259F1EFCF5EFCDF091D3A5BFFB5D2DED0F24D4` |
| `m01-1440x900-final.png` | `FE889DA89E5692C2B284B9F2DDE8CF58074B3CDBC1A77B399A555FE82A2DD099` |
| `m01-1024x768-initial.png` | `BCD6C045E7821EFDA45C527F1037818ABCA8B9FF66BAEAFEC439721CB038052D` |
| `m01-1024x768-final.png` | `3F166054101A705951220634D76C18E6364A2F3B64E6C6FD494D46E58D5DE74D` |

## Automated Gates

- Focused MCP/composition/AppShell suite: 9 files, 129 tests passed.
- Full Vitest suite: 120 files, 777 tests passed.
- Hardcoding guard: 1 retained baseline, 0 new, 0 stale.
- Production build and both TypeScript checks passed.
- Task validation passed; inline mode correctly has no `implement.jsonl` or
  `check.jsonl` manifests.
- `git diff --check` passed.
- Mock-backed Tauri debug build passed and produced
  `src-tauri/target/debug/nonacode.exe`.

An earlier full-suite attempt hit one existing Provider credential UI timing
failure under parallel load; the exact test passed immediately in isolation and
the final clean full-suite rerun passed all 777 tests.
