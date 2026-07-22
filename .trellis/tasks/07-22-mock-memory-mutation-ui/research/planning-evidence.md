# Y02 Planning Evidence

## Scope Sources

| Evidence | Planning conclusion |
|---|---|
| `mock-first-task-roadmap.md:169-175` | Y01 owns browse, Y02 owns write/update/delete/accept/conflict, Y03 owns Organizer controls. |
| `liveagent-capability-inventory.md:84-90` | Memory and Memory Organizer are separate public capability rows; Y02 must not absorb Y03. |
| Y01 archived `task.json:23-43` | Existing canonical files, read-only boundary, Y02/Y03 split, branch/commit/trailer discipline. |
| `src/domain/memory.ts:12-16,68-96,386-443` | Current relation kinds/availability, summary/detail fields, relation consistency, and count invariants. |
| `src/contracts/MemoryBrowserService.ts:8-11` | Current service owns only browse/read; a separate mutation contract preserves compatibility. |
| `src/features/memory/MemoryBrowserView.tsx:74-85,415-476` | Current UI explicitly presents read-only state and already renders/navigates typed relations. |

## Public Semantic Research

Reference: `https://raw.githubusercontent.com/Stack-Cairn/LiveAgent/main/docs/features/memory.md` (observable capability research only).

| Public fact | Original Y02 decision |
|---|---|
| Lines 9-11 list write/update/delete/accept separately from Organizer commands. | Keep Y02 mutation-only and Mock-only. |
| Line 40 says daily is append-only and not exposed as a write type. | Exclude daily from create/update UI. |
| Lines 44-46 describe confidence/evidence/conflict fields as structured mutation input. | Use typed evidence/relation fields, not free-form frontmatter. |
| Lines 68-75 define reviewed/unreviewed and accept as unreviewed -> reviewed. | Accept is a review-state transition, never conflict resolution. |
| No documented dedicated winner-selection command exists. | Model conflict as add/remove `conflicts-with` evidence only. |

No external source code, DTO, component tree, CSS, or product wording is copied.

## Established Local Mutation Patterns

- `MockMcpServerStore.ts:159-335,594-635` demonstrates begin/complete/rollback transactions, catalog and target revisions, membership/target locks, generation reset, and stale validation.
- `MockMcpServerService.ts:57-212` demonstrates service-owned failure/delay with rollback on every catch path.
- `useMcpServerState.ts:260-423,528-539,676-698` demonstrates projection epochs, confirmation rechecks, and retry limited to content-free intents.
- `MockSkillLibraryStore.ts:400-488,631-691,842-916` demonstrates canonical create/delete cleanup, reset invalidation, and exact transaction assertions.
- `useSkillLibraryState.ts:259-320,479-575` demonstrates authored draft retention versus content-free delete retry.

Y02 reuses these project conventions, not their feature DTOs or UI structure.

## Resolved Decisions

1. UI-created entries are reviewed; fixture-only unreviewed entries exercise accept.
2. Slug/scope/workspace/type are immutable after creation.
3. Conflicts are directed typed relations; no winner, merge, or accept-conflict action.
4. Delete converts inbound available relations to missing trace records atomically.
5. Catalog revision protects membership, entry revision protects target mutation, and generation protects reset epochs.
6. Browser and mutation services are separate contracts sharing one canonical store.
7. No optimistic mutation; content drafts stay in the dialog on failure, while exact retry is limited to accept/delete.
8. Organizer, quota, history, apply, clear, persistence, daily append, and backend work remain out of scope.
9. Catalog revision is store-wide entry membership, pagination cursors carry it, and slugs are globally unique because relation identity resolves by slug.
10. Delete repairs all canonical inbound references atomically but returns no hidden-source metadata; active workspace visibility still governs reads.
11. UI cancellation suppresses projection only. Recoverable accept/delete retries preserve semantic intent with a fresh operation id; terminal/stale failures are not replayable.
