# S02 Browser Verification

## Environment

- Application URL: `http://127.0.0.1:4420/`
- Browser: Chrome `151.0.7922.48`
- Browser process: fresh headless profile per viewport through CDP
- Worktree marker: `data-testid="system-tools-view" data-system-tools-version="s02"`
- Viewports: exact `1440x900` and `1024x768` device metrics
- Reproduction: start Vite on port `4420`, then run `node .trellis/tasks/07-24-mock-system-tools-hooks-ui/research/browser-verification.mjs`
- Machine-readable evidence: `browser-verification.json`

## Interaction Coverage

Each fresh browser profile performed the following workflow:

1. Opened Settings and used `End` from the Provider tab to focus/select `工具与 Hooks`.
2. Asserted the S02 marker, both independent snapshots, and the visible Mock/session-only/no-execution boundary.
3. Changed `文件读取` from `ask` to `allow-always`, observed revision `2`, restored defaults, and observed `ask` at revision `3`.
4. Used local-tab `End` and `Home` keyboard navigation between `工具权限` and `Hooks`, including focus movement.
5. Enabled `助手响应后`, observed Hook revision `2`, restored defaults, and observed disabled state at revision `3`.
6. Applied one final mutation for the screenshot, navigated to Application Settings, returned, and verified the accepted canonical state and local-tab selection were retained.

The final `1440x900` state is the Permissions panel with `文件读取=allow-always`, tool revision `4`, and Hook revision `3`. The final `1024x768` state is the Hooks panel with `助手响应后=true`, tool revision `3`, and Hook revision `4`.

## Geometry And Error Results

| Check | 1440x900 | 1024x768 |
| --- | ---: | ---: |
| Exact viewport | pass | pass |
| Document/body/root horizontal overflow | 0 | 0 |
| Workspace/settings/panel/surface horizontal overflow | 0 | 0 |
| Panel and surface inside workspace | pass | pass |
| Evidence control inside local content scroller | pass | pass |
| Visible control overlaps | 0 | 0 |
| Visible unnamed controls | 0 | 0 |
| Overflowing button labels | 0 | 0 |
| Console errors | 0 | 0 |
| Page exceptions | 0 | 0 |
| Failed requests / HTTP errors | 0 | 0 |

The `1024x768` Settings category rail scrolls horizontally by design to reveal the selected final tab; that local rail does not increase workspace or root width. Hook cards scroll only inside the S02 content region.

## Screenshots

- `system-tools-permissions-1440x900.png`
  - SHA-256: `05836429150dc920a3df29f2504b1ca3d30fff61e72fbc54658c869d2d6835ce`
  - Bytes: `134353`
- `system-tools-hooks-1024x768.png`
  - SHA-256: `60240dfa6c290fce726ec9bdb6d9f6aa531f095996ceec1ba4e817fee64de23a`
  - Bytes: `85315`

Both screenshots were inspected at original resolution. They are nonblank, the S02 view is correctly framed, labels remain inside their controls, and no incoherent overlap or clipping is visible.

## Boundary

The browser workflow exercised only application-scoped Mock session state. It did not run shell, filesystem, network, MCP, Hook, persistence, installer, Tauri command, C06 approval, Composer, or queue operations.
