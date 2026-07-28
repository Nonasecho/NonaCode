# Technical Design: Skill Authoring And Packaging (Task 2.3.3)

## Ownership and Data Flow

The real route stays inside the existing SkillLibraryStore:

UI and controller
  -> TauriSkillLibraryService
  -> skill_library_create_skill / validate_skill / package_skill / delete_skill
  -> SkillLibraryStore
  -> app-owned filesystem plus config.sqlite3

No new RuntimeConfig key is needed because skillLibrary already has an independently tested Tauri/Mock route.

## Persisted Model

The source of content remains data_dir/skills/<skill-id>/SKILL.md. Config state continues to own revisions, enablement, source, timestamps, and catalog revision. The next contiguous config migration (currently expected to be 006 after re-reading migrations/mod.rs) adds only the explicit validation state needed to retain a manual validation outcome:

- validation fingerprint, so a file edit invalidates the old result;
- validation status;
- validation timestamp and bounded, code-owned detail/state if required by projection.

No raw Markdown, absolute path, package content, or user-authored diagnostics is stored in SQLite.

## Authoring Manifest Rule

The current create input has metadata fields plus a Markdown body. To keep the existing Mock-compatible create-result correspondence while producing a scanner-valid file:

1. The Rust boundary validates the input and rejects line breaks/NUL in frontmatter scalar fields that cannot be represented by the strict parser.
2. It generates canonical frontmatter from id-independent metadata: name, description, version, tags, and enabled-by-default false.
3. It appends the caller's bounded Markdown body as the content portion of SKILL.md.
4. createSkill returns the original authored body as its immediate preview, as required by the current domain result correspondence. A later loadPreview intentionally returns the canonical persisted SKILL.md.

The generated manifest is never executed or interpreted beyond the existing parser and structural validation.

## Atomic Filesystem Operations

All mutations use code-owned child names under canonical, non-link app-owned roots:

- Create stages a temporary directory under skills, writes SKILL.md with create-new semantics, then renames it to the validated Skill ID directory.
- Package stages a directory under a sibling app-owned package root. It contains a child directory named for the source Skill and one canonical SKILL.md, so it is consumable by the existing directory import path.
- Delete renames the Skill directory to a code-owned deletion staging directory, reconciles config membership, then removes the staging directory. Database failure triggers rename-back compensation.

Each operation rechecks expected revisions before irreversible publication and uses a process-local guard to avoid same-process races. Cross-filesystem/database atomicity is not claimed; each path has explicit compensation and tests.

## Validation Semantics

Validation uses the persisted current SKILL.md only after normal scan/reconcile establishes a valid target. It mirrors the contract's structural diagnostics:

- top-level heading;
- bounded instruction text after the heading;
- existing compatibility-only deterministic marker diagnostics.

The result is code-owned. The store updates target revision, timestamps, persisted validation fingerprint/status, health, and disabled state for invalid user-controlled Skills in one config transaction. Reconcile clears this state after any content fingerprint change. The result never changes catalog revision.

## Package Semantics

The contract returns metadata rather than a filesystem path. The real artifact is therefore an opaque application-owned directory package:

- format is a new real local directory-package literal; Mock retains mock-skill-package;
- entryCount reflects the physical SKILL.md entry;
- byteCount and a deterministic non-secret content identifier describe the stored file;
- no path is returned, no download occurs, and packageExecution remains disabled.

A store test proves the package directory can be previewed and re-imported after deleting the original member that would otherwise correctly trigger a collision.

## Deletion and References

Deletion protects local/imported catalog items using expected revisions, link-safe staging, and a scan of real Skill dependency references. It retains package artifacts for recovery by re-import.

There is no real StageWorkflow store in the current Tauri composition. The in-memory Mock StageWorkflow store must not be read or mirrored by this route. Consequently this task does not claim nonexistent persisted workflow-reference enforcement; Task 6.1.1 owns the future real cross-service reference source. The existing Mock delete safeguard remains unchanged for Mock-only workflow scenarios.

## IPC and TypeScript Boundary

New Rust request/response structs use explicit camelCase serde names. TypeScript adds matching transport-only DTOs and mappers that decode unknown data before returning detached domain objects. Each Tauri method projects a closed request DTO, owns its command name, and routes all failures through the existing redacting SkillLibrary error normalizer.

The Tauri capability combination changes only after all four commands work:

- authoring: filesystem
- validation: filesystem
- packaging: filesystem-artifact
- filesystemAccess: app-owned-read-write
- packageExecution and networkAccess: disabled
- stageBinding: unavailable

Mock capability values remain untouched. UI labels derive from capabilities rather than asserting that every artifact is simulated.

## Rollout and Recovery

Desktop continues selecting TauriSkillLibraryService; browser fallback and a skillLibrary-only Mock override remain. Rollback is the existing feature switch to Mock. The validation migration is additive; fallback leaves the newer schema in place but readable. The supported config v1 fixture upgrades through the new latest version and recovery tests remain fresh-target/WAL-safe.

## Key Risks and Tests

- Path safety: links/reparse points, traversal-shaped IDs, parent/root mutation, and write/rename failures.
- Consistency: stale catalog/Skill/preview revisions, duplicate/create races, config failure after filesystem staging, and delete compensation.
- Validation: invalid body, marker compatibility, invalid disables, warning/valid behavior, persisted state, and content-change reset.
- Packaging: only healthy current content packages; bounded output; package can be imported without path leakage.
- Boundary: malformed DTOs, poison extra fields, structured/native/mapper error redaction, command registration, desktop/browser/rollback composition, and UI wording.
