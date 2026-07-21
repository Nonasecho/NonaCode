# K02 Verification Evidence

Verified from the current `feat/mock-clawhub-install-ui` worktree on
2026-07-21.

## Automated Gates

- Focused K02/K01 suite: 12 files, 146 tests passed.
- Hardcoding guard: 1 existing baselined finding, 0 new findings, and 0 stale
  baseline entries.
- Full Vitest suite: 143 files, 920 tests passed with `pnpm test --run`.
- Production build: passed; only the existing large-chunk warning remained.
- `git diff --check`: passed; Git reported line-ending conversion warnings only.
- K02 task validation: passed.
- Mock-backed `pnpm tauri build --debug --no-bundle`: passed and produced
  `src-tauri/target/debug/nonacode.exe`.

## Browser Verification

A temporary Playwright Core 1.55 driver and temporary current-worktree harness
drove system Chrome against a fresh Vite server on `127.0.0.1:4179`. The harness
used the real AppShell, K01/K02 services, stores, controllers, hooks, views, and
fixtures; it only exposed deterministic runtime controls needed to exercise
failure, retry, empty, confirmation-cancel, and reset paths that have no product
debug UI. The temporary harness and driver were removed after verification.

At both 1440x900 and 1024x768, the matrix verified:

- the K02 DOM marker, expanded/collapsed Sidebar navigation, pointer and arrow-key
  `Library | ClawHub` tabs, navigation restoration, focus movement, and live status;
- initial/background loading, every typed sort, search, no-match, valid empty,
  retained browse/detail error and retry, selection replacement, and long detail;
- selected-version install after injected failure/retry, canonical K01 membership,
  disabled ClawHub source and read-only preview;
- Planning Compass stable identity, registration timestamp, always-on intent,
  one Skill revision advance, unchanged membership revision, and refreshed preview;
- conflict fail, simulated backup, canceled and confirmed overwrite, protected
  conflict, duplicate-action locking, injected failure/retry, and reset suppression;
- zero root horizontal overflow, zero Header/Sidebar/Skills overlap, `scrollTop = 0`
  for the Skills workspace, and locally contained catalog/detail/Markdown scrolling.

The final geometry was:

| Viewport | Document/body width | Skills scroll | Overlap areas | Catalog pane | Detail pane |
|---|---|---|---|---|---|
| 1440x900 | `1440 / 1440` | `0`, `816 / 816` | `0 / 0 / 0` | `545 / 708` high, `414 / 414` wide | `581 / 882` high, `753 / 753` wide |
| 1024x768 | `1024 / 1024` | `0`, `684 / 684` | `0 / 0 / 0` | `413 / 708` high, `270 / 270` wide | `449 / 922` high, `481 / 481` wide |

Application console errors, page errors, and HTTP error responses were empty. At
1440x900, Chrome requested the repository-wide absent `/favicon.ico`; the exact
browser resource message is isolated under `ignoredBrowserResourceErrors`.

- `clawhub-1440x900.png`: authoritative 1440x900 screenshot, visually inspected.
- `clawhub-1024x768.png`: authoritative 1024x768 screenshot, visually inspected.
- `browser-verification.json`: interaction flags, geometry, errors, filenames, and
  screenshot SHA-256 values.

## Finding and Regression

The first browser pass found that both Skills tabpanels declared `flex-col` without
being flex containers. Their children expanded past the workspace, and focusing a
lower catalog entry programmatically scrolled the `overflow-hidden` ancestor so the
tabs, ClawHub heading, and search controls were clipped. Applying `flex`
unconditionally then demonstrated the complementary `[hidden]` override hazard.

The final implementation switches each mounted panel between active `flex` and
inactive `hidden`, keeps `min-h-0` and `flex-1`, and has a component regression that
asserts both display states. The reusable contract is recorded in
`.trellis/spec/frontend/component-guidelines.md`.

## Trellis Check

- Changed product behavior is limited to the mounted Skills panel display/layout
  boundary; no domain, service, store, runtime, or transport contract changed.
- The conditional display pattern matches the established AppShell mounted-view
  pattern.
- No debug logging, warning suppression, type-safety bypass, new dependency, or
  duplicate business constant was introduced.
- The bug fix has component regression coverage plus current-worktree browser
  geometry and screenshot evidence.
