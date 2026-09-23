import type { KeyboardEvent } from 'react';
import { Brain, BrainCircuit } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { MemoryBrowserState } from './useMemoryBrowserState';
import type { MemoryOrganizerState } from './useMemoryOrganizerState';
import { MemoryBrowserView } from './MemoryBrowserView';
import { MemoryOrganizerView } from './MemoryOrganizerView';

export type MemoryWorkspaceSection = 'browse' | 'organizer';

export function MemoryWorkspaceView({
  activeSection,
  active = true,
  onSectionChange,
  browserState,
  organizerState,
}: {
  activeSection: MemoryWorkspaceSection;
  active?: boolean;
  onSectionChange: (section: MemoryWorkspaceSection) => void;
  browserState: MemoryBrowserState;
  organizerState: MemoryOrganizerState;
}) {
  const { t } = useI18n();
  const handleTabKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    section: MemoryWorkspaceSection,
  ) => {
    let next: MemoryWorkspaceSection;
    if (event.key === 'Home') next = 'browse';
    else if (event.key === 'End') next = 'organizer';
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      next = section === 'browse' ? 'organizer' : 'browse';
    } else return;
    event.preventDefault();
    onSectionChange(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-memory-section="${next}"]`)
      ?.focus();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-testid="memory-workspace-view">
      <nav
        className="flex h-11 shrink-0 items-end gap-1 border-b border-line-200 bg-surface px-5"
        role="tablist"
        aria-label={t('memory.workspace.aria')}
      >
        <WorkspaceTab
          section="browse"
          active={activeSection === 'browse'}
          icon={<Brain size={14} aria-hidden="true" />}
          label={t('memory.workspace.browse')}
          onSelect={onSectionChange}
          onKeyDown={handleTabKey}
        />
        <WorkspaceTab
          section="organizer"
          active={activeSection === 'organizer'}
          icon={<BrainCircuit size={14} aria-hidden="true" />}
          label={t('memory.workspace.organizer')}
          onSelect={onSectionChange}
          onKeyDown={handleTabKey}
        />
      </nav>
      <div
        id="memory-browse-panel"
        role="tabpanel"
        aria-labelledby="memory-browse-tab"
        className={active && activeSection === 'browse' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
        hidden={!active || activeSection !== 'browse'}
        aria-hidden={!active || activeSection !== 'browse'}
      >
        <MemoryBrowserView state={browserState} />
      </div>
      <div
        id="memory-organizer-panel"
        role="tabpanel"
        aria-labelledby="memory-organizer-tab"
        className={active && activeSection === 'organizer' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
        hidden={!active || activeSection !== 'organizer'}
        aria-hidden={!active || activeSection !== 'organizer'}
      >
        <MemoryOrganizerView state={organizerState} />
      </div>
    </div>
  );
}

function WorkspaceTab({
  section,
  active,
  icon,
  label,
  onSelect,
  onKeyDown,
}: {
  section: MemoryWorkspaceSection;
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onSelect: (section: MemoryWorkspaceSection) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, section: MemoryWorkspaceSection) => void;
}) {
  return (
    <button
      id={`memory-${section}-tab`}
      type="button"
      role="tab"
      data-memory-section={section}
      aria-controls={`memory-${section}-panel`}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className={`inline-flex h-9 items-center gap-1.5 border-b-2 px-3 text-[12px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${active
        ? 'border-blue-600 text-blue-600 font-semibold'
        : 'border-transparent text-ink-muted-500 hover:border-line-300 hover:text-ink-800'}`}
      onClick={() => onSelect(section)}
      onKeyDown={(event) => onKeyDown(event, section)}
    >
      {icon}
      {label}
    </button>
  );
}
