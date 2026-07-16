# Database Guidelines

## Current State

The project does not currently have a product database, ORM, migration tool, schema files, or database tests.

Current durable project state is file-based Trellis metadata:

- `.trellis/tasks/*/task.json` stores task metadata.
- `.trellis/config.yaml` stores Trellis configuration.
- `.trellis/workspace/Master/journal-1.md` stores the active developer journal.

These files are workflow state, not product persistence.

## Current File Persistence Pattern

For Trellis JSON metadata, `.trellis/scripts/common/io.py` is the shared helper:

- `read_json(path: Path) -> dict | None` returns `None` for missing, invalid, or unreadable JSON.
- `write_json(path: Path, data: dict) -> bool` writes UTF-8 JSON with indentation.

For Trellis config, `.trellis/scripts/common/config.py` parses `.trellis/config.yaml` with an internal lightweight YAML reader instead of adding a runtime dependency.

## Rules For Introducing A Database

If a future task adds product persistence:

- Choose and document the database, ORM/query layer, migration tool, and transaction pattern in that task.
- Add real schema, migration, and query examples to this file after the first implementation exists.
- Keep workflow metadata persistence separate from product data persistence.
- Do not reuse Trellis task JSON files as product storage.
- Add verification commands for migrations or schema checks once they exist.

## Anti-Patterns

- Do not claim a database standard before a database exists.
- Do not introduce ad hoc JSON files as hidden product persistence without documenting ownership and schema.
- Do not write one-off JSON read/write logic when changing Trellis metadata; use `.trellis/scripts/common/io.py`.
- Do not add migrations without recording where they live and how they are run.
