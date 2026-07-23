# Browser Verification

## Environment

- Current-worktree Vite server: `http://127.0.0.1:4201/`
- Fresh system Chrome: `151.0.7922.48`
- Chrome binary: `C:/Program Files/Google/Chrome/Application/chrome.exe`
- Exact viewports: `1440x900` and `1024x768`
- Current-worktree marker: `data-testid="cron-task-view"`
- Coverage is Mock-only. No scheduler, timer, shell process, network request,
  model call, persistence, Tauri Cron command, execution log/result/failure,
  remaining-run consumption, or prompt handoff was claimed.

## Exercised Workflow

Both fresh contexts completed the same workflow:

1. Open Settings and use the `End` key from the Provider tab to enter Cron;
   assert focus moves to `settings-tab-cron` and `aria-selected="true"`.
2. Verify the seeded enabled Bash, disabled unlimited HTTP, and exhausted Prompt
   tasks, including the disabled enable control for the exhausted task.
3. Open create, submit an invalid five-field expression, and verify the authored
   task name and Bash script remain in the form.
4. Correct the draft and create an enabled finite Bash task.
5. Create an unlimited HTTP task with method, URL, header, and body, then delete
   it through the Mock confirmation boundary.
6. Create a Prompt task, edit its name and remaining runs to unlimited, and verify
   the edited projection.
7. Disable and re-enable the Bash task, proving both target operations and
   feedback states.
8. Navigate to Workbench and back to Settings; verify the Cron tab and accepted
   task state remain selected.

The Mock platform auto-accepts confirmation. Cancellation, injected failure,
reset, service replacement, correspondence-safe retry, and late-result behavior
are covered by the focused hook/controller/AppShell tests because the browser
surface has no scenario-control affordance for those paths.

## Geometry And Quality

| Viewport | Sidebar | Cron panel | Root overflow | Overlap | Unnamed controls | Overflowing buttons |
|---|---|---|---:|---:|---:|---:|
| `1440x900` | collapsed `72x900` | `1368x768` | `0` | `0` | `0` | `0` |
| `1024x768` | expanded `272x768` | `752x636` | `0` | `0` | `0` | `0` |

Document, body, and root client/scroll dimensions matched the exact viewport in
both contexts. The App Header and Cron panel stayed inside the shell bounds;
long Prompt content remained inside its local content block. Console errors,
page errors, failed requests, and non-favicon HTTP errors were all `0`.

The screenshots were visually inspected after the geometry assertions. The wide
layout keeps the task rail and detail columns scannable. The narrow layout keeps
the expanded workspace sidebar, Settings tabs, task rail, and action detail
visible without clipping or incoherent overlap.

## Artifacts

- `browser-verification.json`: machine-readable interactions, focus transitions,
  geometry, control checks, error channels, and hashes.
- `cron-task-1440x900.png`
  - SHA-256: `f1c0609f41fa3b48d49574b8b408b5d691fb1cc403971e8d175451d00fbc2660`
- `cron-task-1024x768.png`
  - SHA-256: `621ff33eb564da6bf23fbdd3cd9e1f26fa9456b6f412245a9d7a94cffaa3cf3d`
