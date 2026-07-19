import {
  workspaceDocumentUtf8Size,
  type WorkspaceDocumentImage,
} from '../../domain/workspaceDocument';

export type WorkspaceDocumentFixturePayload =
  | {
      workspacePath: string;
      nodeId: string;
      storageKind: 'text';
      content: string;
      revision: number;
      modifiedAt: string;
    }
  | {
      workspacePath: string;
      nodeId: string;
      storageKind: 'image';
      mimeType: string;
      image: WorkspaceDocumentImage;
      sizeBytes: number;
      revision: number;
      modifiedAt: string;
    }
  | {
      workspacePath: string;
      nodeId: string;
      storageKind: 'unsupported';
      mimeType: string;
      sizeBytes: number;
      revision: number;
      modifiedAt: string;
    };

const FIXTURE_TIME = '2026-07-18T00:00:00.000Z';
const DEFAULT_WORKSPACE = '/mock/workspace';
const POSIX_WORKSPACE = '/home/user/projects/posix-project';
const WINDOWS_WORKSPACE = 'D:\\code\\WindowsProject';

export const mockWorkspaceDocumentCapabilities = {
  source: 'mock-scenario',
  persistence: 'memory',
  save: 'explicit',
} as const;

export const initialWorkspaceDocumentFixtures: readonly WorkspaceDocumentFixturePayload[] = [
  image(
    DEFAULT_WORKSPACE,
    'file-asset-overview',
    'image/png',
    '/mock/history-search.png',
    'NonaCode history search workspace',
    1440,
    900,
    113_198,
  ),
  text(DEFAULT_WORKSPACE, 'file-config-agents', [
    '{',
    '  "defaultModel": "gpt-5",',
    '  "reviewMode": "strict",',
    '  "maxParallelAgents": 3',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-config-workspace', [
    'name = "NonaCode Mock Workspace"',
    'default_view = "chat"',
    'mock_first = true',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-app-shell', [
    "import { useMemo, useState } from 'react';",
    '',
    'export function AppShell() {',
    "  const [view, setView] = useState<'chat' | 'files'>('chat');",
    "  const workspaceLabel = useMemo(() => 'NonaCode', []);",
    '  return <main data-view={view}>{workspaceLabel}</main>;',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-app-services', [
    "import { ScenarioRuntime } from '../../mocks/scenarioRuntime';",
    '',
    'export function createAppServices() {',
    '  const runtime = new ScenarioRuntime();',
    '  return { runtime };',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-domain-pipeline', [
    "export type PipelineStatus = 'queued' | 'running' | 'completed' | 'failed';",
    '',
    'export interface PipelineSummary {',
    '  id: string;',
    '  status: PipelineStatus;',
    '  cwd: string;',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-domain-workspace', [
    "export type WorkspaceStatus = 'available' | 'missing';",
    '',
    'export interface Workspace {',
    '  path: string;',
    '  name: string;',
    '  status: WorkspaceStatus;',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-src-main', [
    "import { createRoot } from 'react-dom/client';",
    "import { App } from './App';",
    '',
    "createRoot(document.getElementById('root')!).render(<App />);",
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-root-readme', [
    '# NonaCode Mock Workspace',
    '',
    'This document demonstrates the shared **strict Markdown** preview.',
    '',
    '- [x] Workspace-scoped file tree',
    '- [ ] Explicit document save',
    '',
    '| Surface | Owner |',
    '| --- | --- |',
    '| Files | W03 |',
    '| Git review | W04 |',
    '',
    'Inline math: $E = mc^2$',
    '',
    '~~~mermaid',
    'flowchart LR',
    '  Tree --> Editor',
    '  Editor --> Save',
    '~~~',
    '',
    '![History search](/mock/history-search.png)',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-root-package', [
    '{',
    '  "name": "nonacode",',
    '  "private": true,',
    '  "scripts": {',
    '    "test": "vitest run",',
    '    "build": "tsc -b && vite build"',
    '  }',
    '}',
    '',
  ].join('\n')),
  text(DEFAULT_WORKSPACE, 'file-root-notes', ''),
  unsupported(DEFAULT_WORKSPACE, 'file-root-archive', 'application/octet-stream', 512),
  text(POSIX_WORKSPACE, 'file-posix-index', [
    'export function greet(name: string): string {',
    '  return "Hello, " + name;',
    '}',
    '',
  ].join('\n')),
  text(POSIX_WORKSPACE, 'file-posix-test', [
    "import { expect, it } from 'vitest';",
    "import { greet } from '../src/index';",
    '',
    "it('greets a workspace', () => expect(greet('NonaCode')).toBe('Hello, NonaCode'));",
    '',
  ].join('\n')),
  text(POSIX_WORKSPACE, 'file-posix-readme', [
    '# POSIX Project',
    '',
    'A deterministic project used to verify slash path behavior.',
    '',
  ].join('\n')),
  text(WINDOWS_WORKSPACE, 'file-windows-long', [
    "export const workspaceRecoveryDescription = 'This deliberately long source line verifies that the code editor keeps horizontal overflow local instead of widening the root application viewport while Windows paths remain readable and stable.';",
    '',
    'export function recoverWorkspace(path: string) {',
    '  return { path, recovered: true };',
    '}',
    '',
  ].join('\n')),
  text(WINDOWS_WORKSPACE, 'file-windows-readme', [
    '# Windows Project',
    '',
    'This fixture verifies case-insensitive sibling names and Windows paths.',
    '',
  ].join('\n')),
];

export function cloneInitialWorkspaceDocumentFixtures(): WorkspaceDocumentFixturePayload[] {
  return initialWorkspaceDocumentFixtures.map(cloneWorkspaceDocumentFixturePayload);
}

export function cloneWorkspaceDocumentFixturePayload(
  fixture: WorkspaceDocumentFixturePayload,
): WorkspaceDocumentFixturePayload {
  return fixture.storageKind === 'image'
    ? { ...fixture, image: { ...fixture.image } }
    : { ...fixture };
}

export function workspaceDocumentFixtureSizeBytes(nodeId: string): number {
  const fixture = initialWorkspaceDocumentFixtures.find((candidate) => candidate.nodeId === nodeId);
  if (!fixture) throw new Error('Missing workspace document fixture for node: ' + nodeId);
  return fixture.storageKind === 'text'
    ? workspaceDocumentUtf8Size(fixture.content)
    : fixture.sizeBytes;
}

function text(
  workspacePath: string,
  nodeId: string,
  content: string,
): WorkspaceDocumentFixturePayload {
  return {
    workspacePath,
    nodeId,
    storageKind: 'text',
    content,
    revision: 1,
    modifiedAt: FIXTURE_TIME,
  };
}

function image(
  workspacePath: string,
  nodeId: string,
  mimeType: string,
  src: string,
  alt: string,
  width: number,
  height: number,
  sizeBytes: number,
): WorkspaceDocumentFixturePayload {
  return {
    workspacePath,
    nodeId,
    storageKind: 'image',
    mimeType,
    image: { src, alt, width, height },
    sizeBytes,
    revision: 1,
    modifiedAt: FIXTURE_TIME,
  };
}

function unsupported(
  workspacePath: string,
  nodeId: string,
  mimeType: string,
  sizeBytes: number,
): WorkspaceDocumentFixturePayload {
  return {
    workspacePath,
    nodeId,
    storageKind: 'unsupported',
    mimeType,
    sizeBytes,
    revision: 1,
    modifiedAt: FIXTURE_TIME,
  };
}
