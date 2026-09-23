import { useState } from 'react';
import type { AppServices } from '../createAppServices';
import {
  MemoryWorkspaceView,
  type MemoryWorkspaceSection,
} from '../../features/memory/MemoryWorkspaceView';
import { useMemoryBrowserState } from '../../features/memory/useMemoryBrowserState';
import { useMemoryOrganizerState } from '../../features/memory/useMemoryOrganizerState';

/**
 * Memory screen. Both the browser and the organizer are scoped to the active
 * workspace, which the shell passes down as a plain path.
 *
 * The screen stays mounted while another view is active — the shell hides it
 * with CSS — so the selected section and loaded data survive navigation.
 */
export function MemoryScreen({
  services,
  active,
  workspacePath,
}: {
  services: AppServices;
  active: boolean;
  workspacePath: string | null;
}) {
  const [activeSection, setActiveSection] = useState<MemoryWorkspaceSection>('browse');
  const browserState = useMemoryBrowserState(
    services.memoryBrowser,
    services.memoryMutation,
    workspacePath,
    active && activeSection === 'browse',
    services.platform.confirm,
  );
  const organizerState = useMemoryOrganizerState(
    services.memoryOrganizer,
    workspacePath,
    active && activeSection === 'organizer',
    services.platform.confirm,
    () => { void browserState.refresh(); },
  );

  return (
    <div
      className={active ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
      hidden={!active}
      aria-hidden={!active}
    >
      <MemoryWorkspaceView
        active={active}
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        browserState={browserState}
        organizerState={organizerState}
      />
    </div>
  );
}
