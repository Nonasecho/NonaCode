import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mcpHubCapabilities, type McpHubBrowseResult } from '../../domain/mcpHub';
import { createMcpHubFixture } from '../../mocks/fixtures/mcpHubFixtures';
import { createMcpServerFixture } from '../../mocks/fixtures/mcpServerFixtures';
import { I18nProvider } from '../../i18n';
import type { McpHubState } from '../mcp-hub/useMcpHubState';
import type { McpServerState } from '../mcp-management/useMcpServerState';
import { McpWorkspaceView, type McpWorkspaceSection } from './McpWorkspaceView';

describe('McpWorkspaceView', () => {
  it('switches installed Hub intent to Servers without auto-creating a Server', () => {
    const server = serverState();
    render(<Harness hubState={hubState()} serverState={server} />);
    expect(screen.getByRole('tab', { name: 'Hub' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: '配置 Schema Lens Server' }));
    expect(server.requestCreateForSource).toHaveBeenCalledWith('schema-lens');
    expect(server.createServer).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Servers' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('m02-mcp-server-management')).toBeVisible();
    expect(screen.getByTestId('m01-mcp-hub')).not.toBeVisible();
  });

  it('keeps both panels mounted and preserves a Server draft across local switches', () => {
    render(<Harness hubState={hubState()} serverState={serverState()} initialSection="servers" />);
    expect(screen.getByTestId('m01-mcp-hub')).toBeInTheDocument();
    expect(screen.getByTestId('m02-mcp-server-management')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '新建 Server' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^名称/ }), { target: { value: 'Mounted Draft' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Hub' }));
    expect(screen.getByDisplayValue('Mounted Draft')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Servers' }));
    expect(screen.getByRole('textbox', { name: /^名称/ })).toHaveValue('Mounted Draft');
  });

  it('moves tab focus and selection with arrow keys', () => {
    render(<Harness hubState={hubState()} serverState={serverState()} />);
    const hubTab = screen.getByRole('tab', { name: 'Hub' });
    hubTab.focus();
    fireEvent.keyDown(hubTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Servers' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Servers' })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders the MCP workspace shell in en-US', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <Harness hubState={hubState()} serverState={serverState()} />
      </I18nProvider>,
    );

    expect(screen.getByRole('region', { name: 'MCP Workspace' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'MCP sections' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Hub' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Servers' })).toBeInTheDocument();
  });
});

function Harness({
  hubState: hub,
  serverState: servers,
  initialSection = 'hub',
}: {
  hubState: McpHubState;
  serverState: McpServerState;
  initialSection?: McpWorkspaceSection;
}) {
  const [section, setSection] = useState<McpWorkspaceSection>(initialSection);
  return (
    <McpWorkspaceView
      activeSection={section}
      onSectionChange={setSection}
      hubState={hub}
      serverState={servers}
    />
  );
}

function hubState(): McpHubState {
  const result = browseResult();
  return {
    draftQuery: '',
    committedQuery: '',
    selectedCategoryId: null,
    result,
    loading: false,
    error: null,
    showingRetainedData: false,
    installingEntryId: null,
    installError: null,
    installRetryEntryId: null,
    successMessage: null,
    setDraftQuery: vi.fn(),
    submitSearch: vi.fn().mockResolvedValue(true),
    clearSearch: vi.fn().mockResolvedValue(true),
    selectCategory: vi.fn().mockResolvedValue(true),
    refresh: vi.fn().mockResolvedValue(true),
    install: vi.fn().mockResolvedValue(true),
    retryInstall: vi.fn().mockResolvedValue(true),
  };
}

function browseResult(): McpHubBrowseResult {
  const fixture = createMcpHubFixture();
  return {
    revision: fixture.revision,
    capabilities: { ...mcpHubCapabilities },
    categories: fixture.categories,
    entries: fixture.entries,
    normalizedQuery: '',
    categoryId: null,
    total: fixture.entries.length,
    hasMore: false,
    nextCursor: null,
  };
}

function serverState(): McpServerState {
  const hub = createMcpHubFixture();
  const installedSources = hub.entries
    .filter((entry) => entry.installationStatus === 'installed' && entry.installedAt !== null)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      publisher: entry.publisher,
      installedAt: entry.installedAt as string,
    }));
  const snapshot = createMcpServerFixture(installedSources).snapshot;
  return {
    snapshot,
    selectedServerId: snapshot.servers[0].id,
    selectedServer: snapshot.servers[0],
    loading: false,
    loadError: null,
    showingRetainedData: false,
    createPending: false,
    createError: null,
    confirmingDeleteServerId: null,
    targetOperations: {},
    tools: { result: null, loading: false, error: null, stale: false },
    successMessage: null,
    sourceIntent: null,
    draftResetVersion: 0,
    refresh: vi.fn().mockResolvedValue(true),
    selectServer: vi.fn().mockReturnValue(true),
    createServer: vi.fn().mockResolvedValue(true),
    updateServer: vi.fn().mockResolvedValue(true),
    deleteServer: vi.fn().mockResolvedValue(true),
    enableServer: vi.fn().mockResolvedValue(true),
    disableServer: vi.fn().mockResolvedValue(true),
    restartServer: vi.fn().mockResolvedValue(true),
    testConnection: vi.fn().mockResolvedValue(true),
    runDiagnostics: vi.fn().mockResolvedValue(true),
    listTools: vi.fn().mockResolvedValue(true),
    retryServerOperation: vi.fn().mockResolvedValue(true),
    retryTools: vi.fn().mockResolvedValue(true),
    requestCreateForSource: vi.fn().mockReturnValue(true),
    consumeSourceIntent: vi.fn(),
    clearCreateError: vi.fn(),
    clearServerError: vi.fn(),
    clearSuccessMessage: vi.fn(),
  };
}
