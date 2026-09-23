import { useState } from 'react';
import type { AppServices } from '../createAppServices';
import {
  McpWorkspaceView,
  type McpWorkspaceSection,
} from '../../features/mcp/McpWorkspaceView';
import { useMcpHubState } from '../../features/mcp-hub/useMcpHubState';
import { useMcpServerState } from '../../features/mcp-management/useMcpServerState';

/**
 * MCP screen. Its section selection and both history-bearing hooks belong to
 * this screen alone, so nothing about MCP needs to live in the shell.
 *
 * The screen stays mounted while another view is active — the shell hides it
 * with CSS — so the selected section and loaded data survive navigation.
 */
export function McpScreen({ services, active }: { services: AppServices; active: boolean }) {
  const [activeSection, setActiveSection] = useState<McpWorkspaceSection>('hub');
  const hubState = useMcpHubState(services.mcpHub, active && activeSection === 'hub');
  const serverState = useMcpServerState(
    services.mcpServer,
    services.platform.confirm,
    active && activeSection === 'servers',
  );

  return (
    <div
      className={active ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
      hidden={!active}
      aria-hidden={!active}
    >
      <McpWorkspaceView
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        hubState={hubState}
        serverState={serverState}
      />
    </div>
  );
}
