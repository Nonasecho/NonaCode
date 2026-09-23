import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Same budget reasoning as hardcoding-guard.test.ts: every test here spawns real
// `node` processes (temp repo + gate script), so an assertion costs process starts
// rather than milliseconds. A full-suite run on a busy machine timed one case out
// at the default 5 s budget while the file passes in isolation.
vi.setConfig({ testTimeout: 20_000 });

const scriptPath = path.resolve(process.cwd(), 'scripts/security-capability-gate.mjs');
const policyText = readFileSync(path.resolve(process.cwd(), 'scripts/security-capability-policy.json'), 'utf8');
const temporaryRoots: string[] = [];
const mockFileTreePin = { constructor: 'MockFileTreeService', module: '../services/MockFileTreeService' };
const tauriFileTreePin = { constructor: 'TauriFileTreeService', module: '../services/TauriFileTreeService' };
const fileTreeCompositionFinding = {
  rule: 'high-risk-composition-implementation',
  file: 'src/app/createAppServices.ts',
  detail: 'fileTree',
};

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
      features: { workspace: DataSource; pipeline: DataSource; health: DataSource; conversationCatalog: DataSource; chatTranscript: DataSource; historySearch: DataSource; providerModelSettings: DataSource; agentCatalog: DataSource; delegation: DataSource; stageWorkflow: DataSource; executionPolicy: DataSource; messageBus: DataSource; todo: DataSource; skillLibrary: DataSource; memoryBrowser: DataSource; memoryMutation: DataSource; memoryOrganizer: DataSource; cronTasks: DataSource; cronRuns: DataSource; mcpHub: DataSource; mcpServer: DataSource; clawHub: DataSource; terminal: DataSource; backgroundJobs: DataSource; tunnel: DataSource; fileTree: DataSource; workspaceDocument: DataSource; scm: DataSource; chatComposer: DataSource; chatTurnQueue: DataSource; chatStreaming: DataSource; chatContext: DataSource; appSettings: DataSource; appUpdates: DataSource; systemToolSettings: DataSource; hooks: DataSource };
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
    import { TauriStageWorkflowService } from '../services/TauriStageWorkflowService';
    import { TauriExecutionPolicyService } from '../services/TauriExecutionPolicyService';
    import { TauriMessageBusService } from '../services/TauriMessageBusService';
    import { TauriTodoService } from '../services/TauriTodoService';
    import { TauriMemoryBrowserService } from '../services/TauriMemoryBrowserService';
    import { TauriMemoryMutationService } from '../services/TauriMemoryMutationService';
    import { TauriMemoryOrganizerService } from '../services/TauriMemoryOrganizerService';
    import { TauriCronTaskService } from '../services/TauriCronTaskService';
    import { TauriCronRunService } from '../services/TauriCronRunService';
    import { TauriFileTreeService } from '../services/TauriFileTreeService';
    import { TauriWorkspaceDocumentService } from '../services/TauriWorkspaceDocumentService';
    import { TauriScmService } from '../services/TauriScmService';
    import { TauriChatComposerService } from '../services/TauriChatComposerService';
    import { TauriChatTurnQueueService } from '../services/TauriChatTurnQueueService';
    import { TauriChatStreamingService } from '../services/TauriChatStreamingService';
    import { TauriChatToolApprovalService } from '../services/TauriChatToolApprovalService';
    import { TauriChatContextService } from '../services/TauriChatContextService';
    import { MockFileTreeService } from '../services/MockFileTreeService';
    import { MockWorkspaceDocumentService } from '../services/MockWorkspaceDocumentService';
    import { MockScmService } from '../services/MockScmService';
    import { MockGitReviewService } from '../services/MockGitReviewService';
    import { TauriGitReviewService } from '../services/TauriGitReviewService';
    import { MockTerminalJobsService } from '../services/MockTerminalJobsService';
    import { TauriTerminalService } from '../services/TauriTerminalService';
    import { TauriBackgroundJobService } from '../services/TauriBackgroundJobService';
    import { MockTunnelService } from '../services/MockTunnelService';
    import { TauriTunnelService } from '../services/TauriTunnelService';
    import { MockMcpHubService } from '../services/MockMcpHubService';
    import { TauriMcpHubService } from '../services/TauriMcpHubService';
    import { MockMcpServerService } from '../services/MockMcpServerService';
    import { TauriMcpServerService } from '../services/TauriMcpServerService';
    import { TauriClawHubService } from '../services/TauriClawHubService';
    import { MockHookService } from '../services/MockHookService';
    import { MockSystemToolSettingsService } from '../services/MockSystemToolSettingsService';
    import { TauriHookService } from '../services/TauriHookService';
    import { TauriSystemToolSettingsService } from '../services/TauriSystemToolSettingsService';
    import { TauriAppSettingsService } from '../services/TauriAppSettingsService';
    import { TauriAppUpdateService } from '../services/TauriAppUpdateService';
    export function createAppServices() {
      const fileTreeService = isMock(config.features.fileTree)
        ? new MockFileTreeService()
        : new TauriFileTreeService();
      const workspaceDocumentService = isMock(config.features.workspaceDocument)
        ? new MockWorkspaceDocumentService()
        : new TauriWorkspaceDocumentService();
      const scmService = isMock(config.features.scm)
        ? new MockScmService()
        : new TauriScmService();
      const gitReviewService = isMock(config.features.scm)
        ? new MockGitReviewService()
        : new TauriGitReviewService();
      const terminalService = isMock(config.features.terminal)
        ? new MockTerminalJobsService()
        : new TauriTerminalService();
      const backgroundJobsService = isMock(config.features.backgroundJobs)
        ? new MockTerminalJobsService()
        : new TauriBackgroundJobService();
      const tunnelService = isMock(config.features.tunnel)
        ? new MockTunnelService()
        : new TauriTunnelService();
      const mcpHubService = isMock(config.features.mcpHub)
        ? new MockMcpHubService()
        : new TauriMcpHubService();
      const mcpServerService = isMock(config.features.mcpServer)
        ? new MockMcpServerService()
        : new TauriMcpServerService();
      const hookService = isMock(config.features.hooks)
        ? new MockHookService()
        : new TauriHookService();
      const systemToolSettingsService = isMock(config.features.systemToolSettings)
        ? new MockSystemToolSettingsService()
        : new TauriSystemToolSettingsService();
      return {
        fileTree: fileTreeService,
        workspaceDocument: workspaceDocumentService,
        scm: scmService,
        gitReview: gitReviewService,
        terminal: terminalService,
        backgroundJobs: backgroundJobsService,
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

function pinFileTreeImplementation(
  root: string,
  implementation: Record<string, unknown>,
  compositionImports: string[] = [],
) {
  const policy = JSON.parse(policyText) as {
    tauri: { compositionImports: string[] };
    serviceGates: Record<string, { implementations: Record<string, Record<string, unknown>> }>;
  };
  policy.tauri.compositionImports.push(...compositionImports);
  policy.serviceGates.fileTree.implementations.fileTree = implementation;
  writeFixture(root, 'scripts/security-capability-policy.json', policy);
}

function writeFileTreeTernary(root: string, mockBranch: string, realBranch: string) {
  const composition = readFileSync(path.join(root, 'src/app/createAppServices.ts'), 'utf8');
  const branchImports = [mockBranch, realBranch]
    .filter((name) => name !== 'MockFileTreeService' && name !== 'TauriFileTreeService')
    .map((name) => `\nimport { ${name} } from '../services/${name}';`)
    .join('');
  writeFixture(root, 'src/app/createAppServices.ts', composition
    .replace(
      "import { MockFileTreeService } from '../services/MockFileTreeService';",
      `import { MockFileTreeService } from '../services/MockFileTreeService';${branchImports}`,
    )
    .replace('new MockFileTreeService()', `new ${mockBranch}()`)
    .replace('new TauriFileTreeService()', `new ${realBranch}()`));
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
    findings: result.stdout
      ? JSON.parse(result.stdout).findings as Array<{ rule: string; file: string; detail: string }>
      : [],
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
      "import { TauriHealthService } from '../services/TauriHealthService';\nimport { TauriUpgradeService } from '../services/TauriUpgradeService';",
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

  it('accepts a feature ternary whose real and mock branches match both pinned ends', () => {
    const fixture = createRepo();
    writeFileTreeTernary(fixture.root, 'MockFileTreeService', 'TauriFileTreeService');
    pinFileTreeImplementation(
      fixture.root,
      { ...tauriFileTreePin, mockFallback: mockFileTreePin },
      ['TauriFileTreeService'],
    );

    const result = runGate(fixture.root, fixture.metadataFile);

    expect(result.status, result.stderr).toBe(0);
    expect(result.findings).toEqual([]);
  });

  it('rejects a swapped real branch in a two-ended feature ternary', () => {
    const fixture = createRepo();
    writeFileTreeTernary(fixture.root, 'MockFileTreeService', 'HostFileTreeService');
    pinFileTreeImplementation(fixture.root, { ...tauriFileTreePin, mockFallback: mockFileTreePin });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([fileTreeCompositionFinding]);
  });

  it('rejects a swapped mock fallback branch in a two-ended feature ternary', () => {
    const fixture = createRepo();
    writeFileTreeTernary(fixture.root, 'HostFileTreeService', 'TauriFileTreeService');
    pinFileTreeImplementation(
      fixture.root,
      { ...tauriFileTreePin, mockFallback: mockFileTreePin },
      ['TauriFileTreeService'],
    );

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([fileTreeCompositionFinding]);
  });

  it('rejects direct construction when the policy pins a mock fallback', () => {
    const fixture = createRepo();
    pinFileTreeImplementation(fixture.root, { ...mockFileTreePin, mockFallback: mockFileTreePin });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([fileTreeCompositionFinding]);
  });

  it('rejects a feature ternary when the policy pins a single implementation', () => {
    const fixture = createRepo();
    writeFileTreeTernary(fixture.root, 'MockFileTreeService', 'TauriFileTreeService');
    pinFileTreeImplementation(fixture.root, tauriFileTreePin, ['TauriFileTreeService']);

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([fileTreeCompositionFinding]);
  });

  it('rejects a mock fallback pin without a module', () => {
    const fixture = createRepo();
    pinFileTreeImplementation(fixture.root, {
      ...mockFileTreePin,
      mockFallback: { constructor: 'MockFileTreeService' },
    });

    const result = runGate(fixture.root, fixture.metadataFile);
    expect(result.status).toBe(1);
    expect(result.findings).toEqual([{
      rule: 'invalid-service-gate',
      file: 'scripts/security-capability-policy.json',
      detail: 'fileTree',
    }]);
  });
});
