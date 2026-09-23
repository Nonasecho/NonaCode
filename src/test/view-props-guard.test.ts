import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const scriptPath = path.resolve(process.cwd(), 'scripts/view-props-guard.mjs');
const temporaryRoots: string[] = [];

function createRepo(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'nonacode-view-props-'));
  temporaryRoots.push(root);
  for (const [file, content] of Object.entries(files)) {
    const absolutePath = path.join(root, file);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, 'utf8');
  }
  return root;
}

function runGuard(root: string) {
  return spawnSync(process.execPath, [scriptPath, '--root', root], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

/** An exported view that destructures `count` flat props. */
function flatView(count: number, name = 'Wide') {
  const props = Array.from({ length: count }, (_, index) => `prop${index}`).join(',\n  ');
  return `export function ${name}({\n  ${props},\n}: Record<string, unknown>) {\n  return null;\n}\n`;
}

function baselineFile(entries: unknown[]) {
  return JSON.stringify({ entries }, null, 2);
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Each test spawns a real `node` process; the default 5 s budget is tight under a loaded
// full-suite run (see the hardcoding guard test for the same reasoning).
vi.setConfig({ testTimeout: 20_000 });

describe('view props guard', () => {
  it('accepts a view that takes the whole state object', () => {
    const root = createRepo({
      'src/components/StatefulView.tsx': 'export function StatefulView({ state }: { state: { a: number } }) {\n  return null;\n}\n',
    });

    const result = runGuard(root);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('guard passed');
  });

  it('accepts a view sitting exactly on the threshold', () => {
    const root = createRepo({ 'src/components/OnLimit.tsx': flatView(12, 'OnLimit') });

    expect(runGuard(root).status).toBe(0);
  });

  it('rejects a new view above the threshold', () => {
    const root = createRepo({ 'src/components/Wide.tsx': flatView(13) });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NEW');
    expect(result.stderr).toContain('Wide');
  });

  it('counts the fields of a param typed by a same-file type alias', () => {
    const fields = Array.from({ length: 13 }, (_, index) => `  prop${index}: number;`).join('\n');
    const root = createRepo({
      'src/features/x/TypedView.tsx': `type Props = {\n${fields}\n};\n\nexport function TypedView(props: Props) {\n  return null;\n}\n`,
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('TypedView');
  });

  it('rejects a baselined entry whose prop count grew', () => {
    const root = createRepo({
      'src/components/Wide.tsx': flatView(14),
      'scripts/view-props-baseline.json': baselineFile([
        { path: 'src/components/Wide.tsx', component: 'Wide', props: 13, owner: 'test', reason: 'legacy' },
      ]),
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('GROWN');
    expect(result.stderr).toContain('13 -> 14');
  });

  it('accepts a baselined entry that has not moved', () => {
    const root = createRepo({
      'src/components/Wide.tsx': flatView(13),
      'scripts/view-props-baseline.json': baselineFile([
        { path: 'src/components/Wide.tsx', component: 'Wide', props: 13, owner: 'test', reason: 'legacy' },
      ]),
    });

    const result = runGuard(root);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('1 above 12 props');
  });

  it('rejects a baseline entry that is now stale', () => {
    const root = createRepo({
      'src/components/Tiny.tsx': flatView(2, 'Tiny'),
      'scripts/view-props-baseline.json': baselineFile([
        { path: 'src/components/Tiny.tsx', component: 'Tiny', props: 13, owner: 'test', reason: 'legacy' },
      ]),
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('STALE');
  });

  it('rejects an exemption without a reason', () => {
    const root = createRepo({
      'src/components/Wide.tsx': flatView(13),
      'scripts/view-props-baseline.json': baselineFile([
        { path: 'src/components/Wide.tsx', component: 'Wide', props: 13, owner: 'test' },
      ]),
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('reason');
  });

  it('passes on this repository', () => {
    const result = spawnSync(process.execPath, [scriptPath], { cwd: process.cwd(), encoding: 'utf8' });
    expect(result.stdout).toContain('guard passed');
    expect(result.status).toBe(0);
  });
});
