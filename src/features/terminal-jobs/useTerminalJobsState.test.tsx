import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MockTerminalJobsStore } from '../../mocks/MockTerminalJobsStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockTerminalJobsService } from '../../services/MockTerminalJobsService';
import { useTerminalJobsState } from './useTerminalJobsState';

describe('useTerminalJobsState', () => {
  it('clears replaced scope and restores each workspace session-memory state independently', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockTerminalJobsService(runtime, new MockTerminalJobsStore());
    const view = render(<Harness service={service} workspacePath="/mock/workspace" />);
    await screen.findByTestId('terminal-count-2');

    fireEvent.click(screen.getByTestId('create-terminal'));
    expect(await screen.findByTestId('terminal-count-3')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('start-job'));
    expect(await screen.findByTestId('job-count-4')).toBeInTheDocument();

    view.rerender(<Harness service={service} workspacePath="/workspace/empty" />);
    expect(await screen.findByTestId('terminal-count-0')).toBeInTheDocument();
    expect(screen.getByTestId('job-count-0')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('create-terminal'));
    expect(await screen.findByTestId('terminal-count-1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('start-job'));
    expect(await screen.findByTestId('job-count-1')).toBeInTheDocument();

    view.rerender(<Harness service={service} workspacePath="/mock/workspace" />);
    expect(await screen.findByTestId('terminal-count-3')).toBeInTheDocument();
    expect(screen.getByTestId('job-count-4')).toBeInTheDocument();
    view.rerender(<Harness service={service} workspacePath="/workspace/empty" />);
    expect(await screen.findByTestId('terminal-count-1')).toBeInTheDocument();
    expect(screen.getByTestId('job-count-1')).toBeInTheDocument();
  });

  it('drops old service results after replacement while preserving the new scope', async () => {
    const oldRuntime = new DeferredRuntime();
    const oldService = new MockTerminalJobsService(oldRuntime, new MockTerminalJobsStore());
    const newRuntime = new ScenarioRuntime();
    vi.spyOn(newRuntime, 'delay').mockResolvedValue();
    const newService = new MockTerminalJobsService(newRuntime, new MockTerminalJobsStore());
    const view = render(<Harness service={oldService} workspacePath="/workspace/empty" />);
    view.rerender(<Harness service={newService} workspacePath="/mock/workspace" />);
    expect(await screen.findByTestId('terminal-count-2')).toBeInTheDocument();
    expect(screen.getByTestId('job-count-3')).toBeInTheDocument();
    oldRuntime.resolveAll();
    await waitFor(() => expect(screen.getByTestId('terminal-count-2')).toBeInTheDocument());
    expect(screen.getByTestId('job-count-3')).toBeInTheDocument();
  });
});

function Harness({
  service,
  workspacePath,
}: {
  service: MockTerminalJobsService;
  workspacePath: string;
}) {
  const state = useTerminalJobsState(service, service, workspacePath);
  return (
    <div>
      <span data-testid={`terminal-count-${state.terminalSnapshot?.sessions.length ?? 'loading'}`} />
      <span data-testid={`job-count-${state.jobsSnapshot?.jobs.length ?? 'loading'}`} />
      <button type="button" data-testid="create-terminal" onClick={() => void state.createTerminalSession()} />
      <button type="button" data-testid="start-job" onClick={() => void state.startBackgroundJob('status')} />
    </div>
  );
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private id = 0;
  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> {
    return new Promise((resolve) => this.resolvers.push(resolve));
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(): void {}
  getEvents(): readonly string[] { return []; }
  resolveAll(): void {
    const pending = this.resolvers.splice(0);
    pending.forEach((resolve) => resolve());
  }
}
