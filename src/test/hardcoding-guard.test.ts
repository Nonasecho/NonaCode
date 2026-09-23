import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const scriptPath = path.resolve(process.cwd(), 'scripts/frontend-hardcoding-guard.mjs');
const temporaryRoots: string[] = [];

function createRepo(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'nonacode-hardcoding-'));
  temporaryRoots.push(root);
  for (const [file, content] of Object.entries(files)) {
    const absolutePath = path.join(root, file);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, 'utf8');
  }
  return root;
}

function runGuard(root: string, extraArgs: string[] = []) {
  return spawnSync(process.execPath, [scriptPath, '--root', root, '--report', 'json', ...extraArgs], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Every test here spawns one or more real `node` processes, so a single assertion
// costs a process start rather than a millisecond. The default 5 s budget holds when
// the file runs alone and blows out under load — a full-suite run on a busy machine
// failed four of these with "Test timed out in 5000ms" while the same four passed in
// isolation. The assertions are deterministic; only the budget was wrong.
vi.setConfig({ testTimeout: 20_000 });

describe('frontend hardcoding guard', () => {
  it('allows design tokens, display copy and typed status constants', () => {
    const root = createRepo({
      'src/components/Allowed.tsx': `
        type Status = 'idle' | 'running';
        export function Allowed() {
          return <button className="rounded-lg text-slate-700" aria-label="Open settings">Settings</button>;
        }
      `,
    });

    const result = runGuard(root);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).findings).toEqual([]);
  });

  it('rejects a Tauri import outside an approved platform boundary', () => {
    const root = createRepo({
      'src/components/Bad.tsx': `import { open } from '@tauri-apps/plugin-dialog';\nexport const Bad = () => null;`,
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).newFindings[0].rule).toBe('tauri-import-outside-platform-boundary');
  });

  it('rejects nondeterministic Mock time and delays', () => {
    const root = createRepo({
      'src/services/MockThingService.ts': `export const now = Date.now();\nsetTimeout(() => {}, 10);`,
    });

    const result = runGuard(root);
    const rules = JSON.parse(result.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(result.status).toBe(1);
    expect(rules).toContain('nondeterministic-mock-runtime');
  });

  it('accepts an exact baseline and rejects a new entry in the same business array', () => {
    const root = createRepo({
      'src/App.tsx': `const quickActions = [\n  { title: 'Explain' },\n];`,
    });
    const initial = runGuard(root);
    const report = JSON.parse(initial.stdout);
    const entries = report.findings.map((finding: { rule: string; file: string; fingerprint: string; occurrence: number }) => ({
      rule: finding.rule,
      file: finding.file,
      fingerprint: finding.fingerprint,
      occurrence: finding.occurrence,
      ownerTask: 'F03',
      removalCondition: 'Move the array to a typed catalog.',
      reviewBy: '2999-01-01',
    }));
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    writeFileSync(path.join(root, 'scripts/frontend-hardcoding-baseline.json'), JSON.stringify({ version: 1, entries }), 'utf8');

    expect(runGuard(root).status).toBe(0);

    writeFileSync(
      path.join(root, 'src/App.tsx'),
      `const quickActions = [\n  { title: 'Explain' },\n  { title: 'Review' },\n];`,
      'utf8',
    );
    const changed = runGuard(root);
    expect(changed.status).toBe(1);
    expect(JSON.parse(changed.stdout).newFindings.length).toBeGreaterThan(0);
  });

  it('fails when a baseline entry becomes stale', () => {
    const root = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
    });
    const baseline = execFileSync(process.execPath, [scriptPath, '--root', root, '--print-baseline'], { encoding: 'utf8' });
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    writeFileSync(path.join(root, 'scripts/frontend-hardcoding-baseline.json'), baseline, 'utf8');
    expect(runGuard(root).status).toBe(0);

    writeFileSync(path.join(root, 'src/App.tsx'), 'export const App = () => null;', 'utf8');
    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).staleEntries.length).toBeGreaterThan(0);
  });

  it('requires baseline ownership and removal metadata', () => {
    const root = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
      'scripts/frontend-hardcoding-baseline.json': JSON.stringify({
        version: 1,
        entries: [{ rule: 'business-array-in-ui', file: 'src/App.tsx', fingerprint: 'bad', occurrence: 1 }],
      }),
    });

    const result = runGuard(root);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Baseline entry missing ownerTask');
    expect(readFileSync(path.join(root, 'src/App.tsx'), 'utf8')).toContain('recentThreads');
  });

  it('requires every exemption to carry a review deadline', () => {
    const documented = {
      rule: 'business-collection-in-ui',
      file: 'src/App.tsx',
      fingerprint: 'bad',
      occurrence: 1,
      ownerTask: 'F03',
      removalCondition: 'Move the array to a typed catalog.',
    };
    const missing = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
      'scripts/frontend-hardcoding-baseline.json': JSON.stringify({ version: 1, entries: [documented] }),
    });
    const malformed = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
      'scripts/frontend-hardcoding-baseline.json': JSON.stringify({
        version: 1,
        entries: [{ ...documented, reviewBy: '31/03/2027' }],
      }),
    });
    const impossible = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
      'scripts/frontend-hardcoding-baseline.json': JSON.stringify({
        version: 1,
        entries: [{ ...documented, reviewBy: '2027-02-31' }],
      }),
    });

    expect(runGuard(missing).stderr).toContain('Baseline entry missing reviewBy');
    expect(runGuard(missing).status).toBe(2);
    expect(runGuard(malformed).stderr).toContain('reviewBy must be an ISO date');
    expect(runGuard(impossible).stderr).toContain('reviewBy must be an ISO date');
  });

  it('fails once an exemption passes its review deadline', () => {
    const root = createRepo({
      'src/App.tsx': `const recentThreads = ['Old thread'];`,
    });
    const suggested = JSON.parse(execFileSync(process.execPath, [scriptPath, '--root', root, '--print-baseline'], { encoding: 'utf8' }));
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    const baselinePath = path.join(root, 'scripts/frontend-hardcoding-baseline.json');

    // A freshly suggested exemption is valid and carries a future deadline.
    expect(suggested.entries[0].reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Date.parse(`${suggested.entries[0].reviewBy}T00:00:00Z`)).toBeGreaterThan(Date.now());
    writeFileSync(baselinePath, JSON.stringify(suggested), 'utf8');
    expect(runGuard(root).status).toBe(0);

    // Past that date the guard refuses to pass, even though the code did not change.
    writeFileSync(baselinePath, JSON.stringify({
      version: 1,
      entries: [{ ...suggested.entries[0], reviewBy: '2000-01-01' }],
    }), 'utf8');
    const expired = runGuard(root);
    expect(expired.status).toBe(1);
    expect(JSON.parse(expired.stdout).expiredEntries).toHaveLength(1);

    const text = spawnSync(process.execPath, [scriptPath, '--root', root], { encoding: 'utf8' });
    expect(text.stderr).toContain('EXPIRED');
    expect(text.stderr).toContain('expired');
  });

  it('detects business collections by object shape in feature ts files', () => {
    const root = createRepo({
      'src/features/models/catalog.ts': `
        const items = [{ providerId: 'openai', modelId: 'gpt-x' }];
        const models = { default: { providerId: 'local', modelId: 'mock' } };
        export { items, models };
      `,
    });

    const result = runGuard(root);
    const rules = JSON.parse(result.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(result.status).toBe(1);
    expect(rules).toContain('business-collection-in-ui');
  });

  it('detects IPC property access, destructuring, inline DTOs and invoke calls', () => {
    const root = createRepo({
      'src/features/pipeline/view.ts': `
        type Row = { pipeline_id: string; task_summary: string };
        export function read(row: Row) {
          const { task_summary } = row;
          invoke('command', { stage_id: row.pipeline_id });
          return row.pipeline_status + task_summary;
        }
      `,
    });

    const result = runGuard(root);
    const rules = JSON.parse(result.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(result.status).toBe(1);
    expect(rules).toContain('ipc-shaped-field-in-ui');
    expect(rules).toContain('invoke-call-in-ui');
  });

  it('detects branch, workspace path and network literals by context', () => {
    const root = createRepo({
      'src/components/Context.tsx': `
        const context = { branch: 'main', workspacePath: 'D:\\\\repo', url: 'http://localhost:3000' };
        export const Context = () => <div>{context.branch}</div>;
      `,
    });

    const result = runGuard(root);
    const rules = JSON.parse(result.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(result.status).toBe(1);
    expect(rules).toContain('fixed-branch-in-ui');
    expect(rules).toContain('absolute-path-in-ui');
    expect(rules).toContain('network-literal-in-ui');
  });

  it('allows approved Tauri adapters and co-located deterministic test fixtures', () => {
    const root = createRepo({
      'src/services/TauriHealthService.ts': `import { invoke } from '@tauri-apps/api/core'; export const check = () => invoke('health_check');`,
      'src/features/chat/MockChatApi.test.ts': `const fixed = new Date('2026-07-18T00:00:00Z'); export { fixed };`,
    });

    const result = runGuard(root);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).findings).toEqual([]);
  });

  it('rejects Tauri imports in arbitrary services components', () => {
    const root = createRepo({
      'src/services/Foo.tsx': `import { invoke } from '@tauri-apps/api/core'; export const Foo = () => null;`,
    });

    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).newFindings[0].rule).toBe('tauri-import-outside-platform-boundary');
  });

  it('allows typed static Mock scenarios but rejects inline business objects in Mock adapters', () => {
    const allowedRoot = createRepo({
      'src/mocks/scenarios/chat.ts': `
        type Message = { id: string; role: 'user'; content: string };
        export const chatScenario = [{ id: 'm-1', role: 'user', content: 'Hello' }] satisfies Message[];
      `,
    });
    const rejectedRoot = createRepo({
      'src/services/MockChatApi.ts': `
        export class MockChatApi {
          private readonly messages = [{ id: 'm-1', role: 'user', content: 'Hello' }];
        }
      `,
    });

    const allowed = runGuard(allowedRoot);
    expect(allowed.status).toBe(0);
    expect(JSON.parse(allowed.stdout).findings).toEqual([]);

    const rejected = runGuard(rejectedRoot);
    const rules = JSON.parse(rejected.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(rejected.status).toBe(1);
    expect(rules).toContain('business-object-in-mock');
  });

  it('scans TypeScript configuration and rejects a numeric Vite port', () => {
    const root = createRepo({
      'vite.config.ts': `export default { server: { host: process.env.HOST, port: 5173 } };`,
    });

    const result = runGuard(root);
    const report = JSON.parse(result.stdout);
    expect(result.status).toBe(1);
    expect(report.newFindings.some((finding: { rule: string; file: string }) => finding.rule === 'network-config-literal' && finding.file === 'vite.config.ts')).toBe(true);
  });

  it('detects wrapped and call-returned business collections', () => {
    const root = createRepo({
      'src/features/catalog/useCatalog.ts': `
        declare function useMemo<T>(factory: () => T, deps: unknown[]): T;
        const first = ([{ providerId: 'openai', modelId: 'gpt-x' }] as const);
        const second = [{ providerId: 'local', modelId: 'mock' }] satisfies ReadonlyArray<object>;
        export const useCatalog = () => useMemo(() => [{ id: 'open', label: 'Open' }], []);
        export { first, second };
      `,
    });

    const result = runGuard(root);
    const findings = JSON.parse(result.stdout).newFindings.filter((finding: { rule: string }) => finding.rule === 'business-collection-in-ui');
    expect(result.status).toBe(1);
    expect(findings.length).toBeGreaterThanOrEqual(3);
  });

  it('detects common menu and message object signatures without domain variable names', () => {
    const root = createRepo({
      'src/features/catalog/entities.ts': `
        export const first = [{ id: 'open', label: 'Open' }];
        export const second = [{ id: 'm-1', role: 'user', content: 'Hello' }];
      `,
    });

    const result = runGuard(root);
    const findings = JSON.parse(result.stdout).newFindings.filter((finding: { rule: string }) => finding.rule === 'business-collection-in-ui');
    expect(result.status).toBe(1);
    expect(findings.length).toBeGreaterThanOrEqual(2);
  });

  it('allows visual-only design-token maps even when their name mentions a domain tool', () => {
    const root = createRepo({
      'src/components/ToolIcon.tsx': `
        const toolStyles = {
          icon: 'h-4 w-4 text-slate-500',
          active: 'bg-accent text-white',
        } as const;
        export const ToolIcon = () => <span className={toolStyles.icon} />;
      `,
    });

    const result = runGuard(root);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).findings).toEqual([]);
  });

  it('rejects Tauri imports from TSX boundary files and dynamic imports', () => {
    const root = createRepo({
      'src/platform/tauri/Dialog.tsx': `import { open } from '@tauri-apps/plugin-dialog'; export const Dialog = () => null;`,
      'src/features/files/picker.ts': `export const load = () => import('@tauri-apps/plugin-dialog');`,
    });

    const result = runGuard(root);
    const findings = JSON.parse(result.stdout).newFindings.filter((finding: { rule: string }) => finding.rule === 'tauri-import-outside-platform-boundary');
    expect(result.status).toBe(1);
    expect(findings.length).toBe(2);
  });

  it('detects renamed snake_case destructuring and numeric UI ports', () => {
    const root = createRepo({
      'src/features/pipeline/usePipeline.ts': `
        export function read(row: { task_summary: string }) {
          const { task_summary: taskSummary } = row;
          const endpoint = { host: process.env.HOST, port: 3000 };
          return taskSummary + endpoint.port;
        }
      `,
    });

    const result = runGuard(root);
    const rules = JSON.parse(result.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(result.status).toBe(1);
    expect(rules).toContain('ipc-shaped-field-in-ui');
    expect(rules).toContain('network-context-literal-in-ui');
  });

  it('rejects business menus assembled only from constant references', () => {
    const root = createRepo({
      'src/features/tools/menu.ts': `
        declare const terminalTool: object;
        declare const sshTool: object;
        declare const TOOL_ID: string;
        declare const TOOL_LABEL: string;
        const toolMenu = [terminalTool, sshTool];
        const items = [terminalTool, sshTool];
        const toolAction = { id: TOOL_ID, label: TOOL_LABEL };
        export { toolMenu, items, toolAction };
      `,
    });

    const result = runGuard(root);
    const findings = JSON.parse(result.stdout).newFindings.filter((finding: { rule: string }) => finding.rule === 'business-collection-in-ui');
    expect(result.status).toBe(1);
    expect(findings.length).toBeGreaterThanOrEqual(3);
  });

  it('only exempts dependency arrays at known React hook positions', () => {
    const allowedRoot = createRepo({
      'src/features/pipeline/usePipeline.ts': `
        declare const pipelineService: object;
        declare function useMemo<T>(factory: () => T, dependencies: object[]): T;
        export const service = useMemo(() => pipelineService, [pipelineService]);
      `,
    });
    const rejectedRoot = createRepo({
      'src/features/tools/useTools.ts': `
        declare const terminalTool: object;
        declare const sshTool: object;
        declare function useToolCatalog(scope: string, tools: object[]): void;
        useToolCatalog('workspace', [terminalTool, sshTool]);
      `,
    });

    const allowed = runGuard(allowedRoot);
    expect(allowed.status).toBe(0);
    expect(JSON.parse(allowed.stdout).findings).toEqual([]);

    const rejected = runGuard(rejectedRoot);
    const rules = JSON.parse(rejected.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(rejected.status).toBe(1);
    expect(rules).toContain('business-collection-in-ui');
  });

  it('rejects global and object-form invoke calls in UI code', () => {
    const root = createRepo({
      'src/features/pipeline/run.ts': `
        declare const payload: object;
        window.__TAURI__.core.invoke('start_pipeline', payload);
        globalThis.__TAURI__['invoke']('health_check');
      `,
    });

    const result = runGuard(root);
    const findings = JSON.parse(result.stdout).newFindings.filter((finding: { rule: string }) => finding.rule === 'invoke-call-in-ui');
    expect(result.status).toBe(1);
    expect(findings.length).toBe(2);
  });

  it('allows a React-free presentation catalog but not a React-coupled one', () => {
    const catalogRoot = createRepo({
      'src/features/pipeline/pipelineStatusPresentation.ts': `
        type PipelineStatus = 'running' | 'failed';
        const PIPELINE_STATUS_CATALOG: Record<PipelineStatus, { labelKey: string; tone: string }> = {
          running: { labelKey: 'pipeline.status.running', tone: 'sky' },
          failed: { labelKey: 'pipeline.status.failed', tone: 'rose' },
        };
        export function pipelineStatusPresentation(status: PipelineStatus) {
          return PIPELINE_STATUS_CATALOG[status];
        }
        export function pipelineDidFail(run: { status: PipelineStatus }) {
          return run.status === 'failed';
        }
      `,
    });
    const reactCoupledRoot = createRepo({
      'src/features/pipeline/pipelineStatusPresentation.ts': `
        import { useMemo } from 'react';
        type PipelineStatus = 'running' | 'failed';
        const PIPELINE_STATUS_CATALOG: Record<PipelineStatus, { labelKey: string; tone: string }> = {
          running: { labelKey: 'pipeline.status.running', tone: 'sky' },
          failed: { labelKey: 'pipeline.status.failed', tone: 'rose' },
        };
        export const usePipelineStatusPresentation = (status: PipelineStatus) =>
          useMemo(() => PIPELINE_STATUS_CATALOG[status], [status]);
      `,
    });

    const catalog = runGuard(catalogRoot);
    expect(catalog.status).toBe(0);
    expect(JSON.parse(catalog.stdout).findings).toEqual([]);

    const reactCoupled = runGuard(reactCoupledRoot);
    const rules = JSON.parse(reactCoupled.stdout).newFindings.map((finding: { rule: string }) => finding.rule);
    expect(reactCoupled.status).toBe(1);
    expect(rules).toContain('business-collection-in-ui');
  });

  it('rejects duplicate exact baseline entries', () => {
    const root = createRepo({
      'src/App.tsx': `const quickActions = [{ id: 'open', label: 'Open' }];`,
    });
    const baseline = JSON.parse(execFileSync(process.execPath, [scriptPath, '--root', root, '--print-baseline'], { encoding: 'utf8' }));
    baseline.entries.push(structuredClone(baseline.entries[0]));
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    writeFileSync(path.join(root, 'scripts/frontend-hardcoding-baseline.json'), JSON.stringify(baseline), 'utf8');

    const result = runGuard(root);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Duplicate baseline entry');
  });
});
