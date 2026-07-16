# Bootstrap Task: Fill Project Development Guidelines

**You (the AI) are running this task. The developer does not read this file.**

The developer just ran `trellis init` on this project for the first time.
`.trellis/` now exists with empty spec scaffolding, and this bootstrap task
exists under `.trellis/tasks/`. When they want to work on it, they should start
this task from a session that provides Trellis session identity.

**Your job**: help them populate `.trellis/spec/` with the team's real
coding conventions. Every future AI session - this project's
`trellis-implement` and `trellis-check` sub-agents - auto-loads spec files
listed in per-task jsonl manifests. Empty spec = sub-agents write generic
code. Real spec = sub-agents match the team's actual patterns.

Do not dump instructions. Open with a short greeting, figure out if the repo
has any existing convention docs (CLAUDE.md, .cursorrules, etc.), and drive
the rest conversationally.

---

## Status

- [x] Fill backend guidelines
- [x] Fill frontend guidelines
- [ ] Add code examples - blocked until product backend/frontend code exists. Current specs include real repository evidence paths from `AGENTS.md`, `.trellis/scripts/`, and `.codex/hooks/`, but this repository has no product code examples yet.

---

## Spec files to populate

### Backend guidelines

| File | What to document |
|------|------------------|
| `.trellis/spec/backend/directory-structure.md` | Where different file types go (routes, services, utils) |
| `.trellis/spec/backend/database-guidelines.md` | ORM, migrations, query patterns, naming conventions |
| `.trellis/spec/backend/error-handling.md` | How errors are caught, logged, and returned |
| `.trellis/spec/backend/logging-guidelines.md` | Log levels, format, what to log |
| `.trellis/spec/backend/quality-guidelines.md` | Code review standards, testing requirements |

### Frontend guidelines

| File | What to document |
|------|------------------|
| `.trellis/spec/frontend/directory-structure.md` | Component/page/hook organization |
| `.trellis/spec/frontend/component-guidelines.md` | Component patterns, props conventions |
| `.trellis/spec/frontend/hook-guidelines.md` | Custom hook naming, patterns |
| `.trellis/spec/frontend/state-management.md` | State library, patterns, what goes where |
| `.trellis/spec/frontend/type-safety.md` | TypeScript conventions, type organization |
| `.trellis/spec/frontend/quality-guidelines.md` | Linting, testing, accessibility |

### Thinking guides

`.trellis/spec/guides/` contains general thinking guides pre-filled with
best practices. Customize only if something clearly does not fit this project.

---

## Repository Findings

This repository currently contains only Trellis/Codex workflow infrastructure and `AGENTS.md`. There is no product backend or frontend code yet, so the generated specs document the current absence of application-layer conventions and name the existing infrastructure files that future agents may inspect.

Current evidence used:

- `AGENTS.md`
- `.trellis/config.yaml`
- `.trellis/scripts/common/paths.py`
- `.trellis/scripts/common/io.py`
- `.trellis/scripts/common/config.py`
- `.trellis/scripts/common/log.py`
- `.codex/hooks/session-start.py`
- `.codex/hooks/inject-workflow-state.py`

---

## Completion

Do not finish/archive this task until either:

- product backend/frontend code exists and the specs include real application code examples, or
- the developer explicitly accepts current-state specs as sufficient for this empty repository.

When the developer confirms the checklist items above are done with real
examples or accepts the documented current-state limitation, guide them to run:

```bash
python ./.trellis/scripts/task.py finish
python ./.trellis/scripts/task.py archive 00-bootstrap-guidelines
```

After archive, every new developer who joins this project will get a
`00-join-<slug>` onboarding task instead of this bootstrap task.
