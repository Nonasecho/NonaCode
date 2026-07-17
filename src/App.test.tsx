import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';

const { invokeMock, openMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  openMock: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: openMock,
}));

const workspacePath = 'C:\\NonaCode\\default-project';

beforeEach(() => {
  openMock.mockResolvedValue(null);
  invokeMock.mockImplementation(async (command: string) => {
    switch (command) {
      case 'health_check':
        return {
          app: 'NonaCode',
          data_dir: 'C:\\NonaCode',
          chat_history_db: 'C:\\NonaCode\\chat-history.sqlite3',
          config_db: 'C:\\NonaCode\\config.sqlite3',
          memory_index_db: 'C:\\NonaCode\\memory\\memory-index.sqlite3',
          memory_root: 'C:\\NonaCode\\memory',
          memory_global_dir: 'C:\\NonaCode\\memory\\global',
          memory_projects_dir: 'C:\\NonaCode\\memory\\projects',
          ledger_db: 'C:\\NonaCode\\chat-history.sqlite3',
          chat_history_user_version: 12,
          config_user_version: 1,
          memory_index_user_version: 3,
          chat_history_table_count: 12,
          memory_entry_count: 0,
          memory_limits: {
            max_body_bytes: 8192,
            max_daily_body_bytes: 32768,
            daily_near_limit_bytes: 28672,
            max_scope_entries: 500,
            default_daily_retention_days: 90,
            recent_days_limit: 3,
          },
        };
      case 'list_workspace_projects':
        return {
          projects: [
            {
              id: 'default-project',
              name: 'Default Project',
              path: workspacePath,
              kind: 'default',
              status: 'available',
              lastOpenedAt: null,
            },
          ],
          activePath: workspacePath,
        };
      case 'query_active_pipelines':
        return [];
      default:
        throw new Error(`Unexpected Tauri command: ${command}`);
    }
  });
});

describe('App smoke test', () => {
  it('renders the workspace shell with mocked Tauri boundaries', async () => {
    render(<App />);

    expect(screen.getAllByText('NonaCode').length).toBeGreaterThan(0);
    expect(await screen.findByRole('button', { name: /Default Project/ })).toBeInTheDocument();
    expect(screen.getByText('任务流水线')).toBeInTheDocument();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('health_check');
      expect(invokeMock).toHaveBeenCalledWith('list_workspace_projects');
      expect(invokeMock).toHaveBeenCalledWith('query_active_pipelines', { cwd: workspacePath });
    });
  });
});
