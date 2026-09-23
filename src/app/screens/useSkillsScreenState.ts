import { useCallback, useState } from 'react';
import type { ComponentProps } from 'react';
import { useClawHubState } from '../../features/clawhub/useClawHubState';
import { useSkillLibraryState } from '../../features/skills/useSkillLibraryState';
import {
  SkillsWorkspaceView,
  type SkillsWorkspaceSection,
} from '../../features/skills/SkillsWorkspaceView';
import type { AppServices } from '../createAppServices';

/**
 * State for the Skills screen, lifted out of `AppShell`.
 *
 * Same reasoning as `useFilesScreenState` and `useGitScreenState`: the shell calls the
 * hook rather than rendering a self-contained component, because the screen is always
 * mounted behind CSS (`hidden` + `aria-hidden`) and because the shell's stage-workflow
 * activation effect still needs to know which Skills section is on screen.
 *
 * The stage binding stays an input from the shell for now: `StageWorkflowController` is
 * shared with the settings/stages surface, so it can only move when that surface does.
 * It travels as one typed input instead of three loose props so that, when it does
 * move, this signature changes in one place.
 */
export interface SkillsScreenStateInput {
  services: AppServices;
  /** Whether the Skills view is the active view; gates both section hooks. */
  active: boolean;
  stageBinding: ComponentProps<typeof SkillsWorkspaceView>['stageBinding'];
}

export interface SkillsScreenState {
  viewProps: ComponentProps<typeof SkillsWorkspaceView>;
  activeSection: SkillsWorkspaceSection;
  /** Read by the shell's stage-workflow activation effect (stages + skills/library). */
  libraryMutationVersion: number;
}

export function useSkillsScreenState({
  services,
  active,
  stageBinding,
}: SkillsScreenStateInput): SkillsScreenState {
  const [activeSection, setActiveSection] = useState<SkillsWorkspaceSection>('library');
  const clawHubState = useClawHubState(
    services.clawHub,
    services.platform.confirm,
    active && activeSection === 'clawhub',
  );
  const libraryState = useSkillLibraryState(
    services.skillLibrary,
    services.platform.directory,
    active && activeSection === 'library',
    clawHubState.libraryMutationVersion,
    services.platform.confirm,
  );
  const changeSection = useCallback((section: SkillsWorkspaceSection) => {
    setActiveSection(section);
  }, []);

  return {
    viewProps: {
      activeSection,
      onSectionChange: changeSection,
      libraryState,
      clawHubState,
      stageBinding,
    },
    activeSection,
    libraryMutationVersion: libraryState.libraryMutationVersion,
  };
}
