import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const scriptPath = path.resolve(process.cwd(), 'scripts/security-capability-gate.mjs');
const policyText = readFileSync(path.resolve(process.cwd(), 'scripts/security-capability-policy.json'), 'utf8');
const temporaryRoots: string[] = [];

function writeFixture(root: string, file: string, value: string | object) {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
}

function createRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'nonacode-security-gate-'));
  temporaryRoots.push(root);
  writeFixture(root, 'scripts/security-capability-policy.json', policyText);
  writeFixture(root, 'src-tauri/tauri.conf.json', { app: { security: { csp: null } } });
  writeFixture(root, 'src-tauri/capabilities/default.json', {
    identifier: 'default',
    windows: ['main'],
    permissions: ['core:default', 'dialog:allow-message', 'dialog:allow-open'],
  });
  writeFixture(root, 'package.json', {
    dependencies: { '@tauri-apps/api': '2', '@tauri-apps/plugin-dialog': '2' },
    devDependencies: { '@tauri-apps/cli': '2' },
  });
  writeFixture(root, 'src/app/runtimeConfig.ts', `
    type DataSource = 'mock' | 'tauri';
    interface RuntimeConfig {
      features: { workspace: DataSource; pipeline: DataSource; health: DataSource; conversationCatalog: DataSource; chatTranscript: DataSource; historySearch: DataSource; providerModelSettings: DataSource; agentCatalog: DataSource; delegation: DataSource; skillLibrary: DataSource; memoryBrowser: DataSource; memoryMutation: DataSource; memoryOrganizer: DataSource };
    }
  `);
  writeFixture(root, 'src/app/createAppServices.ts', `
    import { TauriHealthService } from '../services/TauriHealthService';
    import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
    import { TauriPipelineService } from '../services/TauriPipelineService';
    import { TauriPlatformPort } from '../services/TauriPlatformPort';
    import { TauriConversationCatalogService } from '../services/TauriConversationCatalogService';
    import { TauriChatTranscriptService } from '../services/TauriChatTranscriptService';
    import { TauriHistorySearchService } from '../services/TauriHistorySearchService';
    import { TauriProviderModelSettingsService } from '../services/TauriProviderModelSettingsService';
    import { TauriAgentCatalogService } from '../services/TauriAgentCatalogService';
    import { TauriDelegationService } from '../services/TauriDelegationService';
    import { TauriSkillLibraryService } from '../services/TauriSkillLibraryService';
    import { TauriMemoryBrowserService } from '../services/TauriMemoryBrowserService';
    import { TauriMemoryMutationService } from '../services/TauriMemoryMutationService';
    import { TauriMemoryOrganizerService } from '../services/TauriMemoryOrganizerService';
    import { MockFileTreeService } from '../services/MockFileTreeService';
    import { MockWorkspaceDocumentService } from '../services/MockWorkspaceDocumentService';
    import { MockScmService } from '../services/MockScmService';
    import { MockGitReviewService } from '../services/MockGitReviewService';
    import { MockTerminalJobsService } from '../services/MockTerminalJobsService';
    import { MockTunnelService } from '../services/MockTunnelService';
    import { MockMcpHubService } from '../services/MockMcpHubService';
    import { MockMcpServerService } from '../services/MockMcpServerService';
    import { MockHookService } from '../services/MockHookService';
    import { MockSystemToolSettingsService } from '../services/MockSystemToolSettingsService';
    export function createAppServices() {
      const fileTreeService = new MockFileTreeService();
      const workspaceDocumentService = new MockWorkspaceDocumentService();
      const scmService = new MockScmService();
      const gitReviewService = new MockGitReviewService();
      const terminalJobsService = new MockTerminalJobsService();
      const tunnelService = new MockTunnelService();
      const mcpHubService = new MockMcpHubService();
      const mcpServerService = new MockMcpServerService();
      const hookService = new MockHookService();
      const systemToolSettingsService = new MockSystemToolSettingsService();
      return {
        fileTree: fileTreeService,
        workspaceDocument: workspaceDocumentService,
        scm: scmService,
        gitReview: gitReviewService,
        terminal: terminalJobsService,
        backgroundJobs: terminalJobsService,
        tunnel: tunnelService,
        mcpHub: mcpHubService,
        mcpServer: mcpServerService,
        hooks: hookService,
        systemToolSettings: systemToolSettingsService,
      };
    }
  `);
  const metadataFile = path.join(root, 'cargo-metadata.json');
  writeFixture(root, 'cargo-metadata.json', {
    packages: [{
      manifest_path: path.join(root, 'src-tauri/Cargo.toml'),
      dependencies: [
        { name: 'tauri' },
        { name: 'tauri-build' },
        { name: 'tauri-plugin-dialog' },
      ],
    }],
  });
  return { root, metadataFile };
}

function runGate(root: string, metadataFile: string) {
  const result = spawnSync(process.execPath, [
    scriptPath,
    '--root',
    root,
    '--cargo-metadata-file',
    metadataFile,
    '--report',
    'json',
  ], { cwd: process.cwd(), encoding: 'utf8' });
  return {
    status: result.status,
    findings: result.stdout ? JSON.parse(result.stdout).findings as Array<{ rule: string }> : [],
    stderr: result.stderr,
  };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('security capability gate', () => {
  it('accepts the reviewed minimal capability inventory', () => {
    const fixture = createRepo();
    const result = runGate(fixture.root, fixture.metadataFile);

    expect(result.status, result.stderr).toBe(0);
    expect(result.findings).toEqual([]);
  });

  it.each([
    ['wildcard permission', 'shell:*', 'wildcard-permission'],
    ['filesystem permission', 'fs:allow-read', 'forbidden-permission'],
    ['shell permission', 'shell:allow-execute', 'forbidden-permission'],
    ['HTTP permission', 'http:default', 'forbidden-permission'],
    ['unreviewed permission', 'dialog:allow-save', 'capability-permission-set'],
  ])('rejects %s', (_label, permission, expectedRule) => {
    const fixture = createRepo();
    const capability = {
      identifier: 'default',
      windows: ['main'],
      permissions: ['core:default', 'dialog:allow-message', 'dialog:allow-open', permission],
    };
    writeFixture(fixture.root, 'src-tauri/capabilities/default.json', capability);

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain(expectedRule);
  });

  it('rejects scoped object permissions instead of silently dropping them', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'src-tauri/capabilities/default.json', {
      identifier: 'default',
      windows: ['main'],
      permissions: [
        'core:default',
        'dialog:allow-message',
        'dialog:allow-open',
        { identifier: 'fs:allow-write-text-file', allow: [{ path: '$HOME/private.txt' }] },
      ],
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('unsupported-permission-entry');
  });

  it('rejects unreviewed capability attachment fields', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'src-tauri/capabilities/default.json', {
      identifier: 'default',
      windows: ['main'],
      webviews: ['*'],
      permissions: ['core:default', 'dialog:allow-message', 'dialog:allow-open'],
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('unreviewed-capability-field');
  });

  it.each([
    ['filesystem', '@tauri-apps/plugin-fs'],
    ['shell', '@tauri-apps/plugin-shell'],
    ['HTTP', '@tauri-apps/plugin-http'],
  ])('rejects a direct JavaScript %s plugin', (_label, plugin) => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'package.json', {
      dependencies: {
        '@tauri-apps/api': '2',
        '@tauri-apps/plugin-dialog': '2',
        [plugin]: '2',
      },
      devDependencies: { '@tauri-apps/cli': '2' },
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('forbidden-tauri-plugin');
  });

  it('rejects a direct Rust shell plugin', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'cargo-metadata.json', {
      packages: [{
        manifest_path: path.join(fixture.root, 'src-tauri/Cargo.toml'),
        dependencies: [
          { name: 'tauri' },
          { name: 'tauri-build' },
          { name: 'tauri-plugin-dialog' },
          { name: 'tauri-plugin-shell' },
        ],
      }],
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('forbidden-tauri-plugin');
  });

  it('rejects an npm alias for a forbidden plugin', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'package.json', {
      dependencies: {
        '@tauri-apps/api': '2',
        '@tauri-apps/plugin-dialog': '2',
        transport: 'npm:@tauri-apps/plugin-shell@2',
      },
      devDependencies: { '@tauri-apps/cli': '2' },
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('forbidden-tauri-plugin');
  });

  it('fails closed when Cargo metadata does not match the target manifest', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'cargo-metadata.json', {
      packages: [{ manifest_path: path.join(fixture.root, 'other/Cargo.toml'), dependencies: [] }],
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('target package dependencies');
  });

  it('rejects remote capability URLs', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'src-tauri/capabilities/default.json', {
      identifier: 'default',
      windows: ['main'],
      permissions: ['core:default', 'dialog:allow-message', 'dialog:allow-open'],
      remote: { urls: ['https://example.invalid'] },
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('remote-capability-url');
  });

  it('rejects an unreviewed CSP state change', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'src-tauri/tauri.conf.json', {
      app: { security: { csp: "default-src 'self'" } },
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('csp-policy-drift');
  });

  it('rejects missing accepted-risk ownership or an enabled high-risk service gate', () => {
    const fixture = createRepo();
    const policy = JSON.parse(policyText) as {
      acceptedRisks: Record<string, { ownerTask: string }>;
      serviceGates: Record<string, { enabled: boolean }>;
      tauri: { permissionRisks: Record<string, string> };
    };
    policy.acceptedRisks['SEC-CSP-NULL'].ownerTask = '';
    policy.serviceGates.terminal.enabled = true;
    delete policy.tauri.permissionRisks['core:default'];
    writeFixture(fixture.root, 'scripts/security-capability-policy.json', policy);

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toEqual(expect.arrayContaining([
      'invalid-risk-record',
      'invalid-service-gate',
      'missing-risk-record',
    ]));
  });

  it('rejects a high-risk runtime route or Tauri composition import', () => {
    const fixture = createRepo();
    writeFixture(fixture.root, 'src/app/runtimeConfig.ts', `
      type DataSource = 'mock' | 'tauri';
      interface RuntimeConfig {
        features: { workspace: DataSource; pipeline: DataSource; health: DataSource; terminal: DataSource };
      }
    `);
    const compositionFile = path.join(fixture.root, 'src/app/createAppServices.ts');
    const currentComposition = readFileSync(compositionFile, 'utf8');
    writeFixture(fixture.root, 'src/app/createAppServices.ts', currentComposition.replace(
      "import { TauriHealthService } from '../services/TauriHealthService';",
      "import { TauriHealthService } from '../services/TauriHealthService';\nimport { TauriTerminalService } from '../services/TauriTerminalService';",
    ));

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toEqual(expect.arrayContaining([
      'runtime-feature-set',
      'tauri-composition-import-set',
    ]));
  });

  it('rejects a non-Mock implementation even when it uses a neutral module name', () => {
    const fixture = createRepo();
    const compositionFile = path.join(fixture.root, 'src/app/createAppServices.ts');
    const currentComposition = readFileSync(compositionFile, 'utf8');
    writeFixture(fixture.root, 'src/app/createAppServices.ts', currentComposition
      .replace(
        "import { MockTerminalJobsService } from '../services/MockTerminalJobsService';",
        "import { HostTerminalService } from '../services/terminalAdapter';",
      )
      .replace('new MockTerminalJobsService()', 'new HostTerminalService()'));

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings.map((finding) => finding.rule)).toContain('high-risk-composition-implementation');
  });
});
