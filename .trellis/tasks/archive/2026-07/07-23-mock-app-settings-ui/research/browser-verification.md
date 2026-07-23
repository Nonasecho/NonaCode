# Browser Verification

## Environment

- Current-worktree Vite server: `http://127.0.0.1:1420/`
- Fresh system Chrome: `151.0.7922.48`
- Chrome binary: `C:/Program Files/Google/Chrome/Application/chrome.exe`
- Exact viewports: `1440x900` and `1024x768`
- Current-worktree marker: `data-testid="app-settings-view"` plus
  `data-app-settings-version="s01"`
- Coverage is Mock-only. No OS setting, notification, network, filesystem,
  persistence, installer, restart, Tauri command, or background timer ran.

## Exercised Workflow

Both fresh browser profiles completed the same workflow:

1. Open Settings, focus the Provider tab, and press `End`; focus and selection
   move to `settings-tab-app`.
2. Wait for independent settings and update snapshots and verify the S01 marker.
3. Select dark theme, choose `en-US`, enable quit confirmation, and verify the
   document root theme, color scheme, language, and revision projections.
4. Check for the deterministic Mock update, download it, and verify the `ready`
   state plus completion timestamp without an install/restart action.
5. Navigate to Cron and back, verifying that dark theme, language, and canonical
   settings/update state survive temporary Settings navigation.

Loading, retained-data errors, safe retries, pending locks, and service/late-result
replacement are covered by focused Hook/View/AppShell tests. Browser interaction
does not expose a test-only runtime-error injection surface.

## Geometry And Quality

| Viewport | Sidebar | App panel | Root overflow | Overlap | Unnamed controls | Overflowing buttons | App errors |
|---|---|---|---:|---:|---:|---:|---:|
| `1440x900` | `272x900` | `1168x768` | `0` | `0` | `0` | `0` | `0` |
| `1024x768` | `272x768` | `752x636` | `0` | `0` | `0` | `0` | `0` |

Document, body, and root client/scroll dimensions match the exact viewport in
both profiles. The narrow app surface scrolls vertically inside its panel; the
root does not grow horizontally. Dark computed backgrounds for root, main,
sidebar, and the Cron surface are all `rgb(15, 23, 42)`.

## Artifacts

- `browser-verification.mjs`: reproducible local Chrome DevTools Protocol check.
- `browser-verification.json`: interactions, computed palette, geometry, errors,
  screenshot sizes, and hashes.
- `app-settings-dark-1440x900.png`
  - SHA-256: `50b75023678093c4f746030b175bd4c1b4b7801641105ad73b04939cb3e7fb73`
- `app-update-ready-1024x768.png`
  - SHA-256: `62454141988707f5e7f14e9941e741ecda839b2a382557077a4e1ead3c47658f`
