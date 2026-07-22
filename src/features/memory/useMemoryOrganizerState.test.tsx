import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryOrganizerService } from '../../contracts/MemoryOrganizerService';
import type { ConfirmPort } from '../../contracts/PlatformPort';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { createEmptyMemoryFixtures } from '../../mocks/fixtures/memoryFixtures';
import { MockProviderModelStore } from '../../mocks/MockProviderModelStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockMemoryOrganizerService } from '../../services/MockMemoryOrganizerService';
import { useMemoryOrganizerState } from './useMemoryOrganizerState';

const WORKSPACE = '/mock/workspace';

describe('useMemoryOrganizerState', () => {
  it('loads models, settings, quota, filtered history, and selected report', async () => {
    const { service } = createService();
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    expect(await screen.findByTestId('model-count')).toHaveTextContent('3');
    expect(screen.getByTestId('settings-mode')).toHaveTextContent('standard');
    expect(screen.getByTestId('quota-used')).toHaveTextContent('6');
    expect(screen.getByTestId('history-count')).toHaveTextContent('2');
    await waitFor(() => expect(screen.getByTestId('run-status')).not.toHaveTextContent('none'));
    fireEvent.click(screen.getByRole('button', { name: 'filter-failed' }));
    await waitFor(() => expect(screen.getByTestId('history-count')).toHaveTextContent('1'));
    expect(screen.getByTestId('status-filter')).toHaveTextContent('failed');
    expect(screen.getByTestId('run-status')).toHaveTextContent('failed');
  });

  it('retains authored settings on recoverable failure and retries the exact input', async () => {
    const { runtime, service } = createService();
    render(<Harness service={service} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('settings-mode');
    fireEvent.click(screen.getByRole('button', { name: 'draft-aggressive' }));
    expect(screen.getByTestId('draft-mode')).toHaveTextContent('aggressive');
    runtime.injectError('memory.organizer.settings.update', new Error('temporary settings failure'));
    fireEvent.click(screen.getByRole('button', { name: 'save-settings' }));
    expect(await screen.findByTestId('mutation-error')).toHaveTextContent('temporary settings failure');
    expect(screen.getByTestId('retry-available')).toHaveTextContent('yes');
    expect(screen.getByTestId('draft-mode')).toHaveTextContent('aggressive');
    runtime.clearError('memory.organizer.settings.update');
    fireEvent.click(screen.getByRole('button', { name: 'retry-mutation' }));
    await waitFor(() => expect(screen.getByTestId('settings-mode')).toHaveTextContent('aggressive'));
    expect(screen.getByTestId('retry-available')).toHaveTextContent('no');
  });

  it('runs without mutation then confirms and applies default decisions', async () => {
    const { service } = createService();
    const confirm: ConfirmPort = { confirm: vi.fn().mockResolvedValue(true) };
    const onCanonicalMutation = vi.fn();
    render(
      <Harness
        service={service}
        workspacePath={WORKSPACE}
        active
        confirmPort={confirm}
        onCanonicalMutation={onCanonicalMutation}
      />,
    );
    await screen.findByTestId('settings-mode');
    fireEvent.click(screen.getByRole('button', { name: 'run-now' }));
    await waitFor(() => expect(screen.getByTestId('run-trigger')).toHaveTextContent('manual'));
    expect(screen.getByTestId('selected-count')).toHaveTextContent('2');
    expect(screen.getByTestId('quota-used')).toHaveTextContent('6');
    fireEvent.click(screen.getByRole('button', { name: 'apply-selected' }));
    await waitFor(() => expect(screen.getByTestId('applied-count')).toHaveTextContent('2'));
    expect(confirm.confirm).toHaveBeenCalledWith(expect.stringMatching(/合并或删除 Memory/));
    expect(onCanonicalMutation).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('quota-used')).toHaveTextContent('5'));
  });

  it('does not mutate when destructive confirmation is cancelled', async () => {
    const { service } = createService();
    const apply = vi.spyOn(service, 'apply');
    const confirm: ConfirmPort = { confirm: vi.fn().mockResolvedValue(false) };
    const onCanonicalMutation = vi.fn();
    render(
      <Harness
        service={service}
        workspacePath={WORKSPACE}
        active
        confirmPort={confirm}
        onCanonicalMutation={onCanonicalMutation}
      />,
    );
    await screen.findByTestId('settings-mode');
    fireEvent.click(screen.getByRole('button', { name: 'run-now' }));
    await waitFor(() => expect(screen.getByTestId('selected-count')).toHaveTextContent('2'));
    fireEvent.click(screen.getByRole('button', { name: 'apply-selected' }));
    await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent('none'));
    expect(screen.getByTestId('applied-count')).toHaveTextContent('0');
    expect(screen.getByTestId('quota-used')).toHaveTextContent('6');
    expect(apply).not.toHaveBeenCalled();
    expect(onCanonicalMutation).not.toHaveBeenCalled();
  });

  it('clears completed history and canonical Memory only after confirmation', async () => {
    const { service } = createService();
    const clearHistory = vi.spyOn(service, 'clearHistory');
    const clearMemory = vi.spyOn(service, 'clearMemory');
    const confirm = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    const onCanonicalMutation = vi.fn();
    render(
      <Harness
        service={service}
        workspacePath={WORKSPACE}
        active
        confirmPort={{ confirm }}
        onCanonicalMutation={onCanonicalMutation}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('history-count')).toHaveTextContent('2'));
    fireEvent.click(screen.getByRole('button', { name: 'clear-history' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('history-count')).toHaveTextContent('2');
    expect(clearHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'clear-memory' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('quota-used')).toHaveTextContent('6');
    expect(clearMemory).not.toHaveBeenCalled();
    expect(onCanonicalMutation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'clear-history' }));
    await waitFor(() => expect(clearHistory).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByTestId('history-count')).toHaveTextContent('0'));
    fireEvent.click(screen.getByRole('button', { name: 'clear-memory' }));
    await waitFor(() => expect(clearMemory).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByTestId('quota-used')).toHaveTextContent('0'));
    expect(onCanonicalMutation).toHaveBeenCalledTimes(1);
  });

  it('preserves dirty drafts and filters across temporary navigation', async () => {
    const { service } = createService();
    const view = render(<Harness service={service} workspacePath={WORKSPACE} active />);
    await screen.findByTestId('settings-mode');
    fireEvent.click(screen.getByRole('button', { name: 'draft-aggressive' }));
    fireEvent.click(screen.getByRole('button', { name: 'filter-failed' }));
    await waitFor(() => expect(screen.getByTestId('history-count')).toHaveTextContent('1'));
    view.rerender(<Harness service={service} workspacePath={WORKSPACE} active={false} />);
    expect(screen.getByTestId('draft-mode')).toHaveTextContent('aggressive');
    expect(screen.getByTestId('status-filter')).toHaveTextContent('failed');
    view.rerender(<Harness service={service} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(screen.getByTestId('settings-loading')).toHaveTextContent('idle'));
    expect(screen.getByTestId('draft-mode')).toHaveTextContent('aggressive');
    expect(screen.getByTestId('status-filter')).toHaveTextContent('failed');
    expect(screen.getByTestId('history-count')).toHaveTextContent('1');
  });

  it('resets projections on service replacement', async () => {
    const first = createService();
    const second = createService(new MockMemoryStore(createEmptyMemoryFixtures));
    const view = render(<Harness service={first.service} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(screen.getByTestId('quota-used')).toHaveTextContent('6'));
    view.rerender(<Harness service={second.service} workspacePath={WORKSPACE} active />);
    await waitFor(() => expect(screen.getByTestId('quota-used')).toHaveTextContent('0'));
    expect(screen.getByTestId('draft-mode')).toHaveTextContent('standard');
  });
});

function Harness({
  service,
  workspacePath,
  active,
  confirmPort = { confirm: vi.fn().mockResolvedValue(true) },
  onCanonicalMutation = () => {},
}: {
  service: MemoryOrganizerService;
  workspacePath: string | null;
  active: boolean;
  confirmPort?: ConfirmPort;
  onCanonicalMutation?: () => void;
}) {
  const state = useMemoryOrganizerState(
    service,
    workspacePath,
    active,
    confirmPort,
    onCanonicalMutation,
  );
  const currentProjectQuota = state.quota?.rows.find((row) => row.workspacePath === WORKSPACE);
  return (
    <div>
      <span data-testid="model-count">{state.models.length}</span>
      <span data-testid="settings-mode">{state.settings?.mode ?? 'none'}</span>
      <span data-testid="draft-mode">{state.settingsDraft?.mode ?? 'none'}</span>
      <span data-testid="quota-used">{currentProjectQuota?.used ?? 'none'}</span>
      <span data-testid="history-count">{state.history?.runs.length ?? 'none'}</span>
      <span data-testid="status-filter">{state.statusFilter}</span>
      <span data-testid="run-status">{state.run?.status ?? 'none'}</span>
      <span data-testid="run-trigger">{state.run?.trigger ?? 'none'}</span>
      <span data-testid="selected-count">{state.selectedDecisionIds.length}</span>
      <span data-testid="applied-count">{state.run?.appliedDecisionCount ?? 0}</span>
      <span data-testid="retry-available">{state.retryAvailable ? 'yes' : 'no'}</span>
      <span data-testid="pending">{state.pending ?? 'none'}</span>
      <span data-testid="settings-loading">{state.settingsLoading ? 'loading' : 'idle'}</span>
      <span data-testid="mutation-error">{state.mutationError ?? ''}</span>
      <button
        type="button"
        onClick={() => state.settingsDraft && state.setSettingsDraft({
          ...state.settingsDraft,
          mode: 'aggressive',
        })}
      >
        draft-aggressive
      </button>
      <button type="button" onClick={() => void state.saveSettings()}>save-settings</button>
      <button type="button" onClick={() => void state.retryMutation()}>retry-mutation</button>
      <button type="button" onClick={() => void state.runNow()}>run-now</button>
      <button type="button" onClick={() => void state.applySelected()}>apply-selected</button>
      <button type="button" onClick={() => void state.selectStatusFilter('failed')}>filter-failed</button>
      <button type="button" onClick={() => void state.clearHistory()}>clear-history</button>
      <button type="button" onClick={() => void state.clearMemory()}>clear-memory</button>
    </div>
  );
}

function createService(store = new MockMemoryStore()) {
  const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return {
    runtime,
    service: new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime)),
  };
}
