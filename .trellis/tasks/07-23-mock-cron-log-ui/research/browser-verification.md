# Browser Verification

## Environment

- Current-worktree Vite server: `http://127.0.0.1:4173/`
- Fresh system Chrome: `151.0.7922.48`
- Chrome binary: `C:/Program Files/Google/Chrome/Application/chrome.exe`
- Exact viewports: `1440x900` and `1024x768`
- Current-worktree marker: `data-testid="cron-task-view"`
- Coverage is Mock-only. No scheduler, timer, shell process, network request,
  model call, persistence, Tauri Cron command, assistant streaming, or durable
  handoff boundary was invoked.

## Exercised Workflow

Both fresh page contexts completed the same workflow:

1. Open Settings and use the `End` key from the Provider tab to enter Cron;
   focus moved from `settings-tab-providers` to `settings-tab-cron` and the
   Cron tab became selected.
2. Verify the seeded Bash, disabled HTTP, and exhausted Prompt tasks plus the
   seeded run history and status filter.
3. Simulate the enabled Bash task; its deterministic success result appeared and
   finite remaining runs decreased from six to five (the visible projection
   recorded the expected single consumption).
4. Enable the seeded HTTP task, retry its failed run, and verify the new
   `失败重试` attempt and `SIMULATED_HTTP_FAILURE` detail. The configured endpoint
   was not rendered in the run-history section.
5. Hand off the successful Prompt run to Workbench, verify navigation away from
   Cron, return to Settings/Cron, and verify the detached handoff receipt remains
   visible.

## Geometry And Quality

| Viewport | Sidebar | Cron panel | Root overflow | Overlap | Unnamed controls | Horizontally overflowing buttons |
|---|---|---|---:|---:|---:|---:|
| `1440x900` | expanded `272x900` | `1168x768` | `0` | `0` | `0` | `0` |
| `1024x768` | expanded `272x768` | `752x636` | `0` | `0` | `0` | `0` |

Document, body, and root client/scroll dimensions matched the exact viewport in
both contexts. The narrow Cron detail action group wraps onto a second row;
the delete control remains fully visible and no local horizontal scrollbar is
introduced. Console errors, page errors, failed requests, and non-favicon HTTP
errors were all `0`.

## Artifacts

- `browser-verification.json`: machine-readable interactions, focus transitions,
  geometry, control checks, error channels, and hashes.
- `cron-runs-1440x900.png`
  - SHA-256: `b1dd25a38d4078b4098ac927dd07c8667ad9df4b51d612e67b377dc328564a7d`
- `cron-handoff-1024x768.png`
  - SHA-256: `827113ec052150d5704aa41c7b794432c724dd7d7c2966c9d94c6b6c0e7fddb2`
