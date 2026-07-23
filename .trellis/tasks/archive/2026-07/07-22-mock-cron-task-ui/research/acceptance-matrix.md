# N01 Acceptance Matrix

Date: 2026-07-23

All ten acceptance criteria pass. Evidence combines executable domain/store/
service/controller/hook/view/AppShell coverage with fresh Chrome verification.
Browser-only failure injection, reset, service replacement, stale completion, and
delete-cancellation controls are intentionally absent from the product and are
covered by focused deterministic tests.

## AC1 - Dedicated Boundary

**Pass.** Cron domain validation/cloning, the typed service port, fresh Mock store
per composition, paused UTC projection, and capability literals are covered by
domain, fixture, service, composition, and controller tests.

## AC2 - Three Action Kinds And Privacy

**Pass.** Focused form/view tests author Bash, HTTP, and Prompt fields with finite
and unlimited runs. Domain/service tests reject malformed action data and prove
detached values, operation-only events, content-free errors, and no authored-value
leakage.

## AC3 - Schedule Semantics

**Pass.** Domain tests pin five-field parser acceptance/rejection, deterministic
UTC next occurrences, paused parser behavior, and no next run for disabled or
exhausted tasks. No timer or execution path exists in N01.

## AC4 - Revisioned CRUD

**Pass.** Store/service/controller tests prove one-shot create/update/delete,
catalog versus target revisions, stale/conflict handling, rollback, reset, and
late completion suppression. Chrome created, edited, and confirmed-deleted tasks.

## AC5 - Enablement

**Pass.** Target operation tests cover independent pending/error/retry, rollback,
same-target locks, unrelated concurrency, and exhausted enable rejection. Chrome
completed an enable/disable round trip and observed the exhausted guard.

## AC6 - Settings Surface

**Pass.** Settings/AppShell and view tests cover loading, empty, retained error,
CRUD controls, all forms, accessible labels, long values, and bounded layout.
Chrome entered Cron by keyboard and exercised all three task kinds.

## AC7 - Navigation And Replacement

**Pass.** AppShell/hook tests cover lazy load, section navigation, service
replacement, draft reset, and late-result suppression without changing other
services or Tool Dock catalogs. Chrome left for Workbench and returned with Cron
state retained.

## AC8 - Focused And Integration Coverage

**Pass.** The final focused gate passed 13 files / 155 tests; full integration
coverage passed 172 files / 1115 tests. N02 logs/results/failures/handoff are absent.

## AC9 - Quality Gates

**Pass.** `research/quality-gates.md` records hardcoding, both TypeScript projects,
full Vitest, production build, Tauri debug no-bundle, task validation, and diff
hygiene passing.

## AC10 - Fresh Chrome

**Pass.** Fresh Chrome 151 passed at exact `1440x900` and `1024x768`, covering
keyboard entry, create/edit/delete, finite/unlimited runs, enable/disable,
exhausted protection, navigation retention, root geometry, named controls, and
zero application errors. Screenshots, hashes, and machine-readable evidence are
listed in `research/browser-verification.md` and `.json`.

## Evidence

- `research/quality-gates.md`
- `research/browser-verification.md`
- `research/browser-verification.json`
- `research/cron-task-1440x900.png`
- `research/cron-task-1024x768.png`
