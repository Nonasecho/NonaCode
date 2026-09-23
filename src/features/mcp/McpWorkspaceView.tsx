import type { KeyboardEvent } from 'react';
import { ServerCog, Store } from 'lucide-react';
import { useI18n } from '../../i18n';
import { McpHubView } from '../mcp-hub/McpHubView';
import type { McpHubState } from '../mcp-hub/useMcpHubState';
import { McpServerManagementView } from '../mcp-management/McpServerManagementView';
import type { McpServerState } from '../mcp-management/useMcpServerState';

export type McpWorkspaceSection = 'hub' | 'servers';

export function McpWorkspaceView({
  activeSection,
  onSectionChange,
  hubState,
  serverState,
}: {
  activeSection: McpWorkspaceSection;
  onSectionChange: (section: McpWorkspaceSection) => void;
  hubState: McpHubState;
  serverState: McpServerState;
}) {
  const { t } = useI18n();
  const selectSection = (section: McpWorkspaceSection) => {
    onSectionChange(section);
  };
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, section: McpWorkspaceSection) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = section === 'hub' ? 'servers' : 'hub';
    selectSection(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-mcp-section="${next}"]`)
      ?.focus();
  };
  const configureServer = (entryId: string) => {
    if (serverState.requestCreateForSource(entryId)) selectSection('servers');
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label={t('mcp.workspace.aria')} data-testid="m02-mcp-workspace">
      <div className="shrink-0 px-5 pb-2.5 pt-3" role="tablist" aria-label={t('mcp.workspace.sections')}>
        <div className="inline-flex max-w-full rounded-lg border border-line-200 bg-surface p-0.5 shadow-xs">
          <WorkspaceTab
            section="hub"
            active={activeSection === 'hub'}
            onSelect={selectSection}
            onKeyDown={handleTabKey}
            icon={<Store size={14} aria-hidden="true" />}
          >
            {t('mcp.workspace.hub')}
          </WorkspaceTab>
          <WorkspaceTab
            section="servers"
            active={activeSection === 'servers'}
            onSelect={selectSection}
            onKeyDown={handleTabKey}
            icon={<ServerCog size={14} aria-hidden="true" />}
          >
            {t('mcp.workspace.servers')}
          </WorkspaceTab>
        </div>
      </div>

      <div
        id="mcp-hub-panel"
        role="tabpanel"
        aria-labelledby="mcp-hub-tab"
        className="min-h-0 min-w-0 flex-1"
        hidden={activeSection !== 'hub'}
      >
        <McpHubView state={hubState} onConfigureServer={configureServer} />
      </div>
      <div
        id="mcp-servers-panel"
        role="tabpanel"
        aria-labelledby="mcp-servers-tab"
        className="min-h-0 min-w-0 flex-1"
        hidden={activeSection !== 'servers'}
      >
        <McpServerManagementView state={serverState} />
      </div>
    </section>
  );
}

function WorkspaceTab({
  section,
  active,
  onSelect,
  onKeyDown,
  icon,
  children,
}: {
  section: McpWorkspaceSection;
  active: boolean;
  onSelect: (section: McpWorkspaceSection) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, section: McpWorkspaceSection) => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      id={`mcp-${section === 'hub' ? 'hub' : 'servers'}-tab`}
      type="button"
      role="tab"
      data-mcp-section={section}
      aria-controls={`mcp-${section === 'hub' ? 'hub' : 'servers'}-panel`}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className={`inline-flex h-8 min-w-24 items-center justify-center gap-1.5 rounded-[5px] px-3 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${active
        ? 'bg-accent text-white shadow-sm'
        : 'text-ink-muted-500 hover:bg-surface-base hover:text-ink-800'}`}
      onClick={() => onSelect(section)}
      onKeyDown={(event) => onKeyDown(event, section)}
    >
      {icon}{children}
    </button>
  );
}
