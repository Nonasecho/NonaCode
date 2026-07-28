# Design: Skill Library Read And Enablement

## Boundary

```text
~/.nonacode/skills/<id>/SKILL.md
              |
      safe bounded scanner/parser
              |
      dependency projection + config v4 reconciliation
              |
     SkillLibraryStore -> Rust commands -> Tauri mapper/service
              |                                  |
       persisted enablement                 runtime feature key
                                                 |
                                      capability-driven Skills UI
```

Only catalog metadata and enablement cross IPC. Markdown content remains on disk and is not previewed in this task.

## 1. Filesystem Ownership And Read Boundary

`SkillLibraryStore` owns `db.data_dir().join("skills")`, which resolves to `~/.nonacode/skills` in production and an isolated temporary directory in tests. Initialization creates this root and verifies it is a real directory, not a link/reparse point.

The scanner uses `read_dir` only on the root and examines direct children with `symlink_metadata`. It rejects any child directory or `SKILL.md` whose link metadata indicates a symlink. On Windows it also rejects reparse points before reading. It canonicalizes the accepted directory and file, verifies both remain beneath the canonical root, opens the file, re-checks metadata, enforces the byte limit, then decodes strict UTF-8. This is a read-only boundary; no Tauri filesystem plugin or browser permission is introduced.

Invalid directory IDs are skipped. Valid IDs with bad files/manifests become invalid items so one broken Skill is observable without exposing private path/parser details.

## 2. Manifest Subset

The parser accepts a deliberately small, documented frontmatter profile:

```markdown
---
name: Example Skill
description: A bounded description
version: 1.0.0
tags: [example, local]
dependencies:
  - base-skill
enabled-by-default: false
---
# Body is ignored by Task 2.3.1
```

Required strings are `name` and `description`; `version` defaults to `1.0.0`; `tags` defaults to `local`; `dependencies` defaults empty; `enabled-by-default` defaults false. String/list values pass the same bounds and canonicalization as the TypeScript domain. Unsupported YAML constructs classify the entry invalid rather than invoking a general-purpose deserializer.

The content fingerprint is a deterministic code-owned hash over the complete file bytes. It is stored only to detect change; no raw content or path enters SQLite, errors, or tracing.

## 3. Config v4 State

Add:

- `skill_library_state(singleton_id=1, catalog_revision, updated_at)`
- `skill_library_entry_state(skill_id PK, revision, content_fingerprint, enabled, installed_at, updated_at)`

Constraints enforce positive revisions, bounded/non-empty identifiers and fingerprints, booleans, and singleton identity. No filesystem path or manifest payload is stored.

Load performs one scan outside the config lock, then one short config transaction:

1. read state and rows;
2. compare scanned valid-ID membership and fingerprints;
3. delete missing rows, insert new rows at revision 1, and bump changed content revisions;
4. force invalid/cyclic entries disabled;
5. bump `catalog_revision` once only when membership changed;
6. persist only changed rows/state and commit;
7. project dependency health and deterministic `sortOrder` from the reconciled snapshot.

Filesystem metadata change increments the Skill revision even if the visible metadata happens to remain equal, invalidating stale UI actions safely. Enablement changes do not bump catalog revision.

## 4. Dependency Semantics

The parser validates dependency IDs and removes duplicates. Projection runs after all candidates are known.

- missing dependency: `needs-attention`, disabled if currently enabled;
- invalid dependency: `needs-attention`, disabled if currently enabled;
- disabled dependency: `needs-attention`, but a currently disabled dependent remains representable;
- cycle: every member `invalid` and disabled;
- duplicate display name: later deterministic item invalid with safe display name `<name> (<id>)`.

`setEnablement(enable)` re-scans/reconciles under the same store call, then requires all dependencies present, non-invalid, and enabled. `disable` rejects a target referenced by another enabled Skill. Stale revisions fail `VALIDATION_ERROR`; missing IDs fail `NOT_FOUND`; successful real changes increment the target revision once.

## 5. Capabilities And Partial Contract

`SkillLibraryCapabilities` becomes a union that accepts both snapshots:

- Mock: `mock-scenario`, `session-only`, simulated enablement and full Mock authoring/preview surfaces.
- Tauri 2.3.1: `tauri`, `config`, `persisted`, `app-owned-read`, while preview/import/authoring/validation/packaging/stageBinding are `unavailable`.

The snapshot validator validates supported combinations, not one global singleton. The Tauri service's future methods reject locally with fixed `UNSUPPORTED` errors; this makes absence of commands intentional and testable.

The hook reads capabilities before scheduling preview. The view gates every Mock-only surface. Stage binding is shown only when both the capability and the prop are available, preventing a real Skill item from mutating the unrelated Mock Stage store.

## 6. IPC And Routing

Commands:

- `skill_library_load()` -> snapshot DTO
- `skill_library_set_enablement(input)` -> enablement result DTO

Rust serializes camelCase. TypeScript mappers start from `unknown`, validate nested items/capabilities, and return detached domain objects. Transport projection is field-by-field. Error messages are fixed/code-owned because even Skill IDs can reveal user-authored directory names.

Add one independent `skillLibrary` runtime feature key. Desktop defaults to Tauri; browser fallback returns the existing shared Mock service. Mock Stage Workflow and ClawHub keep their private shared Mock store regardless of the Skill route.

## 7. Upgrade, Recovery, Security, And Rollback

The config migration is additive with no down path. Focused tests upgrade a populated v3 database to v4. The global v1 fixture continues to prove all intermediate migrations and the backup/fresh-target restore flow; latest expected config version becomes 4.

No Tauri permissions/plugins or network/process capability are added. Security policy changes only add the reviewed runtime feature key and Tauri composition import. The filesystem root is backend-owned and cannot be supplied by IPC.

Rollback switches `skillLibrary` to Mock. The additive v4 tables remain untouched and can be reused when the real route is re-enabled. Data restoration uses the existing WAL-safe fresh-target procedure; no down migration or in-place restore is claimed.

