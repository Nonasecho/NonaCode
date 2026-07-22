# Y01 Browser Verification

## Result

Fresh system Chrome passed the real AppShell Memory workflow at exact
`1440x900` and `1024x768` viewports. The machine-readable interaction log and
geometry are in `browser-verification.json`.

## Product Workflow

- Opened Memory from both the expanded and collapsed Sidebar.
- Exercised deterministic search, intersecting scope/type filters, and clear.
- Verified same-workspace query and selection persistence across navigation.
- Switched from Mock Project to the POSIX workspace and verified immediate
  projection/query replacement with no prior-workspace result retained.
- Read full body, confidence, timestamps, evidence, reasoning, and aliases.
- Opened an available supersedes relation and rendered an unavailable conflict
  target without exposing a false action.
- Verified roving keyboard selection and a visible `2px` focus treatment.
- Observed no application console errors, page errors, or failed requests.

Injected failure, stale-completion, and service-identity replacement cases have
no product UI trigger. They remain covered by the focused Hook and AppShell
tests rather than by a browser-only backdoor.

## Geometry

| Viewport | HTML/body width | Sidebar | Header | Memory surface | Horizontal overflow |
| --- | --- | --- | --- | --- | --- |
| `1440x900` | `1440 / 1440` | `272x900` | `1168x84` | `1168x816` | none |
| `1024x768` | `1024 / 1024` | `272x768` | `752x84` | `752x684` | none |

Sidebar-to-Memory and Header-to-Memory intersection areas were both zero.
List and detail panes used `overflow-x: hidden` and `overflow-y: auto`; their
scroll widths equaled their client widths at both viewports. The 1024px detail
pane correctly owned its vertical overflow (`878px` content in `554px`).

## Artifacts

- `memory-1440x900.png`
- `memory-1024x768.png`
- `browser-verification.json`

Chrome requested the repository's absent `/favicon.ico` once at 1440px. It is
recorded in the raw report as a known static-resource 404 and was excluded from
application-error assertions; the application emitted no console/page error.
