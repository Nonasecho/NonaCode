# Y02 Acceptance Matrix

Date: 2026-07-22

All nine acceptance criteria pass. Evidence combines executable unit/integration
coverage with fresh-Chrome product verification. Browser-only failure injection,
reset, service replacement, stale completion, and delete-cancellation hooks were
not added to the product; those deterministic paths are covered by focused tests.

## AC1 - Create

**Pass.** The dedicated mutation port and shared canonical store support every
ordinary type and legal scope. Store/domain tests cover reviewed defaults, global
slug uniqueness, invalid evidence and relations, stale catalog/cursor state, and
atomic rejection. Fresh Chrome created project/reference entries with evidence,
aliases, and conflict relations and observed them through browse/read.

## AC2 - Update

**Pass.** Store and controller tests prove immutable identity, editable-field
whitelisting, one revision increment, detached results, and retained drafts after
failure. Fresh Chrome edited evidence and relations while fixed identity metadata
remained unchanged.

## AC3 - Accept

**Pass.** Store, controller, hook, and view tests restrict accept to unreviewed
entries, change only the selected entry to reviewed, increment its revision once,
and retain an exact content-free retry after recoverable failure. Fresh Chrome
accepted the fixture entry `untyped-memory-draft`.

## AC4 - Delete

**Pass.** Confirmation cancel/confirm and exact-retry behavior are covered by
hook/AppShell tests. Store tests prove atomic membership revision, complete target
removal, and inbound missing-reference traces. Fresh Chrome confirmed deletion
and observed the entry disappear from canonical browse/read.

## AC5 - Conflict Relations

**Pass.** Domain/store tests reject self-links, duplicates, unavailable targets,
and invalid cross-workspace targets. Fresh Chrome added and removed
`conflicts-with` while preserving `supersedes`; no winner or merge action exists.

## AC6 - Concurrency And Projection Safety

**Pass.** Store/service/controller/hook tests cover duplicate locks, stale entry
and catalog revisions, reset during delay, rollback, service/workspace replacement,
cancellation, unmount, and suppression of late projections.

## AC7 - Y01 Compatibility

**Pass.** Browser and mutation services are independently typed and share one
store in app composition. The focused and full suites retain browse/read/search,
filter, pagination, relation-navigation, reset, and retained-data behavior. Fresh
Chrome preserved a filtered query across navigation.

## AC8 - Quality Gates

**Pass.** `research/quality-gates.md` records 10 focused files / 86 tests, two
focused AppShell Memory tests, 154 full-suite files / 1021 tests, hardcoding with
zero new/stale findings, both TypeScript projects, production build, Tauri debug
build, task validation, and diff hygiene passing.

## AC9 - Browser And Accessibility

**Pass.** Fresh system Chrome 151 passed at exact 1440x900 and 1024x768 viewports.
Product workflows covered create, edit/conflict, accept, confirmed delete, filters,
relation navigation, focus entry/loop/restoration, Escape, and retained state.
Geometry checks found no root overflow, component overlap, clipping, or oversized
buttons, with zero application console/page/request/HTTP errors. Focused component
tests cover labelled dialogs, keyboard activation, delete cancellation, and
injected failure/retry paths that have no browser-only trigger.

## Evidence

- `research/quality-gates.md`
- `research/browser-verification.md`
- `research/browser-verification.json`
- `research/memory-mutation-1440x900.png`
- `research/memory-mutation-1024x768.png`
