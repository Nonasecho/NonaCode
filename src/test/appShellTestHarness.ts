import { createElement } from 'react';
import { beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AppShell } from '../app/AppShell';
import { createAppServices } from '../app/createAppServices';
import { componentsMessages } from '../i18n/messages/components';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import type { ChatContextService } from '../contracts/ChatContextService';
import { CHAT_CONTEXT_SOURCE_ORDER, createChatContextBudget, type ChatContextCheckpoint, type ChatContextScopeState } from '../domain/chatContext';
import type { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import type { AgentSettingsSnapshot } from '../domain/agentSettings';
import { projectAgentSettingsSnapshot } from '../domain/agentSettings';
import { createAgentSettingsFixture } from '../mocks/fixtures/agentSettingsFixtures';
import type { StageWorkflowSnapshot } from '../domain/stageWorkflow';
import { projectStageWorkflowSnapshot } from '../domain/stageWorkflow';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../mocks/fixtures/stageWorkflowFixtures';

// Shared environment, render helper and fixtures for the `AppShell` suites.
//
// `AppShell.test.tsx` used to hold every screen at once (4 752 lines). The suites are
// split per screen; what they share — the DOM isolation, the `mermaid` mock reset, the
// render helpers and the fixture builders — lives here, in src/test beside the other
// shared test utilities, and without JSX so it stays a plain .ts module: the
// hardcoding guard audits src/**/*.tsx as UI source, and this is test scaffolding.

import { settingsMessages } from '../i18n/messages/settings';

/**
 * In the v4 3-pane workbench, the Right Inspector (Diff / Files + Terminal drawer)
 * starts closed by default and opens on demand from header pills or shortcuts.
 */
export interface RenderAppShellOptions {
  rightDrawerOpen?: boolean;
}

export function renderAppShell(options: RenderAppShellOptions = {}) {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    platform: 'mock',
  });
  return render(createElement(AppShell, { services, initialRightDrawerOpen: options.rightDrawerOpen ?? false }));
}

export function renderAppShellWithServices(options: RenderAppShellOptions = {}) {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    platform: 'mock',
  });
  return { services, ...render(createElement(AppShell, { services, initialRightDrawerOpen: options.rightDrawerOpen ?? false })) };
}

/** Navigates into Project Memory or MCP Servers (via sidebar footer or v4 Settings modal). */
export function openExtensionsSection(target: 'mcp' | 'memory'): void {
  const zhComponents = componentsMessages['zh-CN'];
  const zhSettings = settingsMessages['zh-CN'];
  const modalTabLabel = target === 'mcp'
    ? zhSettings['settings.v4.tabMcp']
    : zhSettings['settings.v4.tabMemory'];

  const existingDialog = screen.queryByRole('dialog', { name: zhSettings['settings.v4.dialogAria'] });
  if (existingDialog) {
    fireEvent.click(screen.getByRole('tab', { name: modalTabLabel }));
    return;
  }

  const sidebarLabel = target === 'mcp' ? 'MCP' : zhComponents['components.sidebar.memory'];
  const sidebarShortcut = screen.queryByRole('button', { name: sidebarLabel });
  if (sidebarShortcut) {
    fireEvent.click(sidebarShortcut);
    return;
  }

  fireEvent.click(screen.getByRole('button', { name: zhComponents['components.header.settings'] }));
  fireEvent.click(screen.getByRole('tab', { name: modalTabLabel }));
}

export type AppShellMermaidMocks = {
  initialize: ReturnType<typeof vi.fn>;
  render: ReturnType<typeof vi.fn>;
};

/**
 * Resets the DOM and the `mermaid` mock before every test in the calling suite.
 *
 * 每个测试文件自身的重负载真实计时测试在 maxWorkers:2 并行下常超过 vitest 默认 5s 超时
 * 上限（不同测试随机超时），文件级提高到 20s 保证全量运行稳定。
 */
export function installAppShellTestEnvironment(mermaidMocks: AppShellMermaidMocks): void {
  vi.setConfig({ testTimeout: 20_000 });

  beforeEach(() => {
    document.body.innerHTML = '';
    delete document.documentElement.dataset.appTheme;
    document.documentElement.style.colorScheme = '';
    document.documentElement.lang = 'en';
    const nativeGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
      // jsdom 29 does not expose inline style for MathML, while Testing Library
      // checks computed visibility for every role candidate rendered by KaTeX.
      if (element.namespaceURI === 'http://www.w3.org/1998/Math/MathML') {
        return nativeGetComputedStyle(element.ownerDocument.createElement('span'), pseudoElement);
      }
      return nativeGetComputedStyle(element, pseudoElement);
    });
    mermaidMocks.render.mockReset();
    mermaidMocks.render.mockResolvedValue({
      svg: '<svg data-diagram="ready"><rect width="40" height="20" /></svg>',
    });
  });
}

export function createAgentSettingsSnapshot(): AgentSettingsSnapshot {
  return projectAgentSettingsSnapshot(
    createAgentSettingsFixture(),
    createProviderModelSettingsFixture(),
  );
}

export function createStageWorkflowSnapshot(workspacePath: string): StageWorkflowSnapshot {
  return projectStageWorkflowSnapshot(
    workspacePath,
    createStageWorkflowFixture(),
    createProviderModelSettingsFixture(),
    createSkillLibraryFixture().snapshot,
  );
}

export function createPendingOnPauseContextService(queue: MockChatTurnQueueService): ChatContextService {
  let pending = false;
  let completed: ChatContextCheckpoint | null = null;

  const state = (input: { workspacePath: string; conversationId: string }): ChatContextScopeState => {
    const snapshot = queue.getSnapshot(input);
    if (snapshot.paused && snapshot.items.length > 0 && !completed) pending = true;
    const compacted = completed !== null;
    const sources = contextSources(compacted ? 0 : pending ? 5_780 : 280, compacted);
    const usedTokens = sources.reduce((total, source) => total + source.tokens, 0);
    return {
      ...input,
      generation: compacted ? 2 : 1,
      status: compacted ? 'healthy' : pending ? 'critical' : 'healthy',
      automaticCompactionPending: pending,
      budget: createChatContextBudget({
        maxTokens: 8_192,
        usedTokens,
        reservedTokens: 1_024,
        warningAtTokens: 5_200,
        criticalAtTokens: 6_400,
        projectedQueuedTokens: snapshot.items.reduce((total, item) => total + item.estimatedTokens, 0),
      }),
      sources,
      activeCheckpoint: completed,
      checkpoints: completed ? [completed] : [],
    };
  };

  return {
    getScopeState: vi.fn(async (input) => state(input)),
    followScope: vi.fn(async () => null),
    compact: vi.fn(async (input, onUpdate) => {
      const before = state(input);
      const compacting: ChatContextCheckpoint = {
        id: 'resume-checkpoint-2',
        generation: 2,
        trigger: input.trigger,
        status: 'compacting',
        compactedThroughSequence: 14,
        beforeTokens: before.budget.usedTokens,
        afterTokens: null,
        summary: '',
        retainedFacts: [],
        sources: before.sources,
        startedAt: '2026-07-19T00:00:00.000Z',
        endedAt: null,
        error: null,
      };
      onUpdate({ kind: 'started', state: { ...before, status: 'compacting', activeCheckpoint: compacting }, checkpoint: compacting });
      const completedSources = contextSources(0, true);
      completed = {
        ...compacting,
        status: 'completed',
        afterTokens: completedSources.reduce((total, source) => total + source.tokens, 0),
        summary: 'Resume compacted the pending context before FIFO claim.',
        retainedFacts: ['Queue order remains unchanged.'],
        sources: completedSources,
        endedAt: '2026-07-19T00:00:01.000Z',
      };
      pending = false;
      const next = state(input);
      onUpdate({ kind: 'completed', state: next, checkpoint: completed });
      return { ...input, state: next, checkpoint: completed };
    }),
  };
}

export class ScaledScenarioRuntime extends ScenarioRuntime {
  override delay(ms = 50): Promise<void> {
    return super.delay(ms * 4);
  }
}

export function contextSources(historyTokens: number, checkpointActive: boolean) {
  return CHAT_CONTEXT_SOURCE_ORDER.map((kind) => ({
    kind,
    label: kind,
    description: `${kind} source`,
    tokens: kind === 'system' ? 720 : kind === 'history' ? historyTokens : kind === 'checkpoint' && checkpointActive ? 760 : 0,
    injectionStatus: kind === 'system' || kind === 'history' || (kind === 'checkpoint' && checkpointActive)
      ? 'included' as const
      : 'excluded' as const,
  }));
}

export function mockToolDockTabRects(tablist: HTMLElement, widths: number[]) {
  let left = 0;
  Array.from(tablist.children).forEach((child, index) => {
    const width = widths[index] ?? 100;
    const currentLeft = left;
    left += width;
    vi.spyOn(child as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      left: currentLeft,
      right: currentLeft + width,
      width,
      top: 0,
      bottom: 32,
      height: 32,
      x: currentLeft,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });
}
