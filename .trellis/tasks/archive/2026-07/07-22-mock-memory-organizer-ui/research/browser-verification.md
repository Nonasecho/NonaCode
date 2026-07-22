# Browser Verification

## Environment

- Current-worktree Vite server: `http://127.0.0.1:4201/`
- Fresh system Chrome contexts: `151.0.7922.34`
- Chrome binary: `C:/Program Files/Google/Chrome/Application/chrome.exe`
- Exact viewports: `1440x900` and `1024x768`
- Marker: `data-testid="memory-organizer-view"`
- Coverage is Mock-only. `MockPlatformPort` auto-accepts destructive confirmations;
  Organizer cancellation is covered by Hook service-spy tests, while AppShell
  covers accepted canonical reconciliation. No LLM, timer, persistence, filesystem,
  database, Tauri Organizer command, or recovery behavior was claimed.

## Exercised Workflow

Both fresh contexts completed the same workflow:

1. Open Memory and enter Organizer by keyboard.
2. Read dynamic Model options and quota rows, change frequency/mode, and save.
3. Run a deterministic manual report and filter history to completed runs.
4. Verify safe default selection and apply two decisions through the shared store.
5. Switch to Browse by keyboard, search, return to Organizer, and retain both trees.
6. Leave for Workbench, return to Memory, and retain the Organizer tab/report.
7. Clear all canonical Memory through the accepted Mock confirmation and verify
   quota becomes zero while settings and history remain.
8. Verify Browse is empty, return to Organizer, then explicitly clear history.

Each viewport recorded five real `document.activeElement` transitions. Every
ArrowLeft/ArrowRight transition moved focus to the expected tab and changed that
tab's `aria-selected` value to `true`.

## Geometry And Quality

- `1440x900`: collapsed Sidebar `72x900`, App Header `1368x84`, Memory workspace
  `1368x816`, Organizer `1368x772`.
- `1024x768`: expanded Sidebar `272x768`, App Header `752x84`, Memory workspace
  `752x684`, Organizer `752x640`; the report title is visible at `y=683` after
  scrolling only the Organizer's local content region.
- Document, body, and root client/scroll dimensions equal each target viewport.
- Root horizontal overflow: `0` at both viewports.
- Visible-control overlap after ancestor clipping: `0` at both viewports.
- Unnamed visible controls: `0`; overflowing visible buttons: `0`.
- Application console errors, page errors, request failures, and HTTP errors: `0`.
- Chrome's automatic missing-favicon 404 appeared once per fresh context and is the
  only explicitly excluded browser noise, matching prior task policy.

## Artifacts

- `browser-verification.json`: machine-readable interactions, geometry, errors,
  confirmation boundary, and artifact hashes.
- `memory-organizer-1440x900.png`
  - SHA-256: `4289f1675caa2377d384867ee1d5abac85bafb0f1182785f232092a6865736f3`
- `memory-organizer-1024x768.png`
  - SHA-256: `1be2320f2537accf8f75542833f9c384770c8f7cac02dfb978ac8c04603e45b2`

Both screenshots were visually inspected after the geometry assertions. The wide
layout keeps settings/quota/history/report decisions scannable in columns; the
narrow layout stacks content in local scrolling while keeping the Memory tabs and
App Header visible. Its evidence frame shows quota, Memory clear, history, and the
selected report title together, with no incoherent overlap or clipping.
