# Y02 Browser Verification

## Result

Fresh system Chrome `151.0.7922.34` passed the current-worktree AppShell Memory
mutation workflow at exact `1440x900` and `1024x768` viewports. Vite ran on
`http://127.0.0.1:4193/`. Machine-readable interactions, geometry, console/page/
request results, and artifact paths are in `browser-verification.json`.

## Product Workflow

At both viewports the real product controls completed:

- Open Memory from the Sidebar and verify the Y02 create/edit/delete surface.
- Open create, verify initial focus, Tab loop, Escape close, and opener focus
  restoration; reopen and create reviewed project/reference Memory with evidence,
  aliases, and a conflict relation.
- Edit fixed identity metadata, add then remove `conflicts-with`, and preserve the
  existing `supersedes` relation.
- Navigate an available relation to `untyped-memory-draft` and accept exactly that
  unreviewed entry.
- Intersect project/reference filters with slug search, navigate to Workbench and
  back, and verify retained query/result before clearing.
- Confirm delete and verify the created entry disappears from canonical browse/read.
- At 1440px, collapse the Sidebar and reopen Memory after the mutation workflow.

Delete cancellation, injected mutation failure/retry, reset, stale completion, and
service replacement have no product UI trigger. They remain covered by focused
Hook/AppShell tests; no browser-only configuration backdoor was added.

## Geometry

| Viewport | Sidebar | Header | Memory surface | Create dialog | Root horizontal overflow |
|---|---:|---:|---:|---:|---|
| `1440x900` | `72x900` collapsed | `1368x84` | `1368x816` | `860x868`, inside viewport | none |
| `1024x768` | `272x768` expanded | `752x84` | `752x684` | `860x736`, inside viewport | none |

- HTML/body client and scroll widths exactly matched each target viewport.
- Sidebar-to-Memory and Header-to-Memory intersection areas were zero.
- List, detail, and dialog scroll panes used local vertical scrolling with no
  horizontal overflow; their scroll widths equaled client widths.
- No visible button exceeded its client width.
- Manual screenshot inspection found no incoherent overlap, clipping, blank
  content, or broken wrapping at either viewport.
- Application console errors, page errors, request failures, and HTTP errors were
  zero. Chrome's single missing `/favicon.ico` console message is recorded and
  excluded from application-error assertions.

## Artifacts

- `memory-mutation-1440x900.png`
  - SHA-256: `cb642bb67a0786439f1dead2b103e59a5e1deb6014979f1c68165082e1c4f9ef`
- `memory-mutation-1024x768.png`
  - SHA-256: `da2f963fbc831d895202530575fa633c19fe8132feadeb13db5b411f95811a5d`
- `browser-verification.json`

