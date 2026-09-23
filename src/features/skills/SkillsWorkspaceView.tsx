import type { KeyboardEvent } from 'react';
import { LibraryBig, Store } from 'lucide-react';
import { ClawHubView } from '../clawhub/ClawHubView';
import type { ClawHubState } from '../clawhub/useClawHubState';
import type { SkillLibraryState } from './useSkillLibraryState';
import {
  SkillsLibraryView,
  type SkillLibraryStageBindingProps,
} from './SkillsLibraryView';
import { useI18n } from '../../i18n';

export type SkillsWorkspaceSection = 'library' | 'clawhub';

export function SkillsWorkspaceView({
  activeSection,
  onSectionChange,
  libraryState,
  clawHubState,
  stageBinding,
}: {
  activeSection: SkillsWorkspaceSection;
  onSectionChange: (section: SkillsWorkspaceSection) => void;
  libraryState: SkillLibraryState;
  clawHubState: ClawHubState;
  stageBinding?: SkillLibraryStageBindingProps;
}) {
  const { t } = useI18n();
  const handleTabKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    section: SkillsWorkspaceSection,
  ) => {
    let next: SkillsWorkspaceSection;
    if (event.key === 'Home') next = 'library';
    else if (event.key === 'End') next = 'clawhub';
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      next = section === 'library' ? 'clawhub' : 'library';
    } else return;
    event.preventDefault();
    onSectionChange(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-skills-section="${next}"]`)
      ?.focus();
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-label={t('skills.workspace.aria')} data-testid="skills-workspace">
      <div className="shrink-0 border-b border-line-200 bg-surface px-5 py-2.5" role="tablist" aria-label={t('skills.workspace.sections')}>
        <div className="inline-flex max-w-full rounded-lg border border-line-200 bg-surface-base p-0.5 shadow-xs">
          <WorkspaceTab
            section="library"
            active={activeSection === 'library'}
            onSelect={onSectionChange}
            onKeyDown={handleTabKey}
            icon={<LibraryBig size={14} aria-hidden="true" />}
          >
            {t('skills.workspace.library')}
          </WorkspaceTab>
          <WorkspaceTab
            section="clawhub"
            active={activeSection === 'clawhub'}
            onSelect={onSectionChange}
            onKeyDown={handleTabKey}
            icon={<Store size={14} aria-hidden="true" />}
          >
            {t('skills.workspace.clawhub')}
          </WorkspaceTab>
        </div>
      </div>

      <div id="skills-library-panel" role="tabpanel" aria-labelledby="skills-library-tab" className={`${activeSection === 'library' ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col`} hidden={activeSection !== 'library'}>
        <SkillsLibraryView state={libraryState} stageBinding={stageBinding} />
      </div>
      <div id="skills-clawhub-panel" role="tabpanel" aria-labelledby="skills-clawhub-tab" className={`${activeSection === 'clawhub' ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col`} hidden={activeSection !== 'clawhub'}>
        <ClawHubView state={clawHubState} />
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
  section: SkillsWorkspaceSection;
  active: boolean;
  onSelect: (section: SkillsWorkspaceSection) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, section: SkillsWorkspaceSection) => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      id={`skills-${section}-tab`}
      type="button"
      role="tab"
      data-skills-section={section}
      aria-controls={`skills-${section}-panel`}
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
