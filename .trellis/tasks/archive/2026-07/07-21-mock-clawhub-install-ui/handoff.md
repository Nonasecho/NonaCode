# K02 Remote Handoff

## Resume Target

- Task: `.trellis/tasks/07-21-mock-clawhub-install-ui`
- Status: `in_progress`
- Remote branch target: `origin/feat/mock-clawhub-install-ui`
- Base: `master@08b24a1`
- Roadmap ID: `K02`
- Next task after K02 is fully finished: `K03`
- Do not start K03 as part of this handoff.

`get_context.py` may incorrectly resolve
`.trellis/tasks/07-17-workspace-catalog-management` from a stale Codex session
pointer. Treat this K02 task directory, branch metadata, and `task.json` as
authoritative.

## Implemented

- Added the typed ClawHub domain, service port, deterministic fixtures, Mock
  store/service, controller, hook, view, and Skills workspace integration.
- Kept `MockSkillLibraryStore` as the only canonical installed-Skill owner and
  shared it between K01 and K02 in Mock, Tauri, and mixed compositions.
- Added version-aware install/update plus fail, backup, overwrite, and protected
  conflict behavior without network, filesystem, package, IPC, Rust, or durable
  persistence work.
- Added focused domain/store/service/controller/hook/view/workspace/composition
  tests and K01 shared-boundary regression coverage.
- Added `clawhub-contract.md` and synchronized directly affected frontend specs.

Key fixture projections are Planning Compass `update-available`, Dependency
Ledger `installed`, Change Review and Release Notes `conflict`, Context Lens
`not-installed`, and Long Context Atlas `protected-conflict`. Updating Planning
Compass preserves its always-on policy and enabled state; replacing a conflict
converts the stable target to user-controlled and disabled.

## Verified Before Push

- `pnpm exec tsc --noEmit --pretty false` passed.
- The complete K02/K01 focused gate passed: 12 files, 146 tests.
- `src/app/AppShell.test.tsx` passed independently: 87 tests.
- Both previously load-sensitive Chat/AppShell tests passed independently.
- `pnpm check:hardcoding` passed with 1 baselined, 0 new, and 0 stale findings.

The full repository test suite, production build, Tauri debug build, and final
browser matrix were intentionally left for the resumed goal run. Do not infer a
fully green final gate from the focused results above.

## Resume Commands

```bash
git fetch origin
git switch --track origin/feat/mock-clawhub-install-ui

pnpm install
pnpm check:hardcoding
pnpm test --run
pnpm build
git diff --check
python ./.trellis/scripts/task.py validate 07-21-mock-clawhub-install-ui
pnpm tauri build --debug --no-bundle
```

If the local branch already exists, use `git switch feat/mock-clawhub-install-ui`
and `git pull --ff-only` instead of creating the tracking branch.

Start a fresh Vite process and complete the task's browser verification matrix at
1440x900 and 1024x768. Verify the current K02 DOM marker before recording evidence
so a stale HMR process cannot be mistaken for this worktree.

## Finish Sequence

1. Fix any final-gate or browser findings and rerun affected plus full gates.
2. Finish the remaining unchecked items in `implement.md`.
3. Keep K02 as one final feature change with message
   `feat(frontend): add mock clawhub install flows` and trailer `Task-Id: K02`.
4. Fast-forward the completed branch into `master` and run post-merge regression.
5. Archive K02, then update the parent continuation handoff to `34/43` complete,
   `9` remaining, and K03 as the next child.
6. Record the journal with the K02 feature commit, push `master`, and remove the
   local feature branch. Do not start K03 in the same run.

The user has pre-authorized routine goal-mode lifecycle actions for this handoff,
including commit, archive, and push. Do not pause only to repeat those workflow
authorization questions; still stop for an actual conflict, destructive ambiguity,
or a material scope change.

## Goal Resume Prompt

```text
Continue K02 from .trellis/tasks/07-21-mock-clawhub-install-ui/handoff.md on
origin/feat/mock-clawhub-install-ui. Treat K02 as the authoritative active task
despite the stale workspace-catalog-management session fallback. Complete the
remaining full gates, Tauri/browser verification, fixes, Trellis finish flow,
parent continuation update, journal, and push. Pause after K02; do not start K03.
Routine goal-mode commit/archive/push authorization is already granted.
```
