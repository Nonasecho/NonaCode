# I01 Browser Verification — Complete Mock Product Surface

## Environment

- Application URL: `http://127.0.0.1:4420/`
- Browser: Chrome `151.0.7922.48`
- Browser process: fresh headless profile per viewport through CDP
- Viewports: exact `1440x900` and `1024x768` device metrics
- Reproduction: start Vite on port `4420`, then run
  `node .trellis/tasks/07-24-frontend-mock-surface-acceptance/research/browser-verification.mjs`
- Machine-readable evidence: `browser-verification.json`

## Coverage

Each fresh browser profile performed a full-surface sweep:

1. Navigated the six primary Sidebar rail views (`工作台`, `文件`, `Git`,
   `Memory`, `Skills`, `MCP`) by visible label.
2. Opened Settings via the `设置` header button and selected all seven
   settings sections in `settingsNavigation.ts` order (`providers`, `agents`,
   `stages`, `execution`, `cron`, `app`, `tools`).
3. Exercised Settings tablist roving keyboard navigation: `End` reached
   `settings-tab-tools` and `Home` returned to `settings-tab-providers`.
4. Left Settings to the Workbench and returned, confirming navigation
   retention and that re-entering `settings/tools` produced no errors.

## Geometry And Error Results

For every primary view and every settings section, at each viewport, the
script asserted:

- exact viewport dimensions (`innerWidth`/`innerHeight` match the override);
- zero horizontal overflow on `document`, `body`, `#root`, and the workspace
  `section.relative`.

| Check | 1440x900 | 1024x768 |
| --- |:---:|:---:|
| Exact viewport | pass | pass |
| Primary views swept (6) | pass | pass |
| Settings sections swept (7) | pass | pass |
| Settings tablist `End`/`Home` roving | pass | pass |
| Navigation retention | pass | pass |
| Document/body/root/workspace horizontal overflow | 0 | 0 |
| Console errors | 0 | 0 |
| Page exceptions | 0 | 0 |
| Failed requests / HTTP errors | 0 | 0 |

## Screenshots

- `surface-1440x900.png` — final state after returning to `settings/tools`.
- `surface-1024x768.png` — final state after returning to `settings/tools`.

SHA-256 digests and byte sizes are recorded in `browser-verification.json`.

## Boundary

The sweep exercised only application-scoped Mock session state. It did not
run shell, filesystem, network, MCP, Hook, persistence, installer, Tauri
command, C06 approval, Composer, or queue operations.
