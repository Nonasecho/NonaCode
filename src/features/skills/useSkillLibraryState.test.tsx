import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ConfirmPort, DirectoryPort } from '../../contracts/PlatformPort';
import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import { MockSkillLibraryStore } from '../../mocks/MockSkillLibraryStore';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockSkillLibraryService } from '../../services/MockSkillLibraryService';
import {
  completeClawHubTestStoreMutation,
  createClawHubTestMutationInput,
  createClawHubTestStores,
} from '../../test/clawHubTestUtils';
import { useSkillLibraryState } from './useSkillLibraryState';

describe('useSkillLibraryState', () => {
  it('loads only while active, filters typed data, selects a Skill, and loads each preview once', async () => {
    const service = new MockSkillLibraryService(immediateRuntime());
    const loadPreview = vi.spyOn(service, 'loadPreview');
    render(<Harness service={service} directory={directory(null)} active />);
    expect(await screen.findByTestId('snapshot-count')).toHaveTextContent('7');
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Planning Compass');
    await Promise.resolve();
    expect(loadPreview).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('query'), { target: { value: 'release' } });
    expect(screen.getByTestId('visible-ids')).toHaveTextContent('release-notes');
    fireEvent.click(screen.getByTestId('select-release-notes'));
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Release Notes');
    expect(loadPreview).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('clear-filters'));
    expect(screen.getByTestId('visible-ids')).toHaveTextContent('planning-compass');
  });

  it('retains successful load data and retries a failed target operation', async () => {
    const runtime = immediateRuntime();
    const service = new MockSkillLibraryService(runtime);
    render(<Harness service={service} directory={directory(null)} active />);
    await screen.findByTestId('snapshot-count');

    runtime.injectError('skillLibrary.load', new Error('refresh failed'));
    fireEvent.click(screen.getByTestId('refresh'));
    expect(await screen.findByTestId('load-error')).toHaveTextContent('refresh failed');
    expect(screen.getByTestId('retained-load')).toHaveTextContent('true');
    expect(screen.getByTestId('snapshot-count')).toHaveTextContent('7');
    runtime.clearError('skillLibrary.load');

    fireEvent.click(screen.getByTestId('select-release-notes'));
    await screen.findByText('Release Notes');
    runtime.injectError('skillLibrary.enable', new Error('enable failed'));
    fireEvent.click(screen.getByTestId('enable-release-notes'));
    expect(await screen.findByTestId('target-error')).toHaveTextContent('enable failed');
    runtime.clearError('skillLibrary.enable');
    fireEvent.click(screen.getByTestId('retry-release-notes'));
    await waitFor(() => expect(screen.getByTestId('selected-enabled')).toHaveTextContent('true'));
    expect(screen.queryByTestId('target-error')).not.toBeInTheDocument();
  });

  it('treats directory cancellation as a no-op', async () => {
    const service = new MockSkillLibraryService(immediateRuntime());
    const importSkill = vi.spyOn(service, 'importSkill');
    const picker = directory(null);
    render(<Harness service={service} directory={picker} active />);
    await screen.findByTestId('snapshot-count');
    fireEvent.click(screen.getByTestId('import'));
    await waitFor(() => expect(picker.pickDirectory).toHaveBeenCalledWith('导入 Skill 目录'));
    expect(importSkill).not.toHaveBeenCalled();
    expect(screen.queryByTestId('import-error')).not.toBeInTheDocument();
  });

  it('keeps a failed import path private and retries it only within the current service', async () => {
    const privatePath = 'C:/private/team/dependency-notes';
    const runtime = immediateRuntime();
    runtime.injectError('skillLibrary.import', new Error(`failure at ${privatePath}`));
    const service = new MockSkillLibraryService(runtime);
    render(<Harness service={service} directory={directory(privatePath)} active />);
    await screen.findByTestId('snapshot-count');
    fireEvent.click(screen.getByTestId('import'));
    expect(await screen.findByTestId('import-error')).toHaveTextContent('Skill import did not complete');
    expect(document.body.textContent).not.toContain(privatePath);
    expect(screen.getByTestId('import-retry')).toHaveTextContent('true');

    runtime.clearError('skillLibrary.import');
    fireEvent.click(screen.getByTestId('retry-import'));
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('8'));
    expect(screen.getByTestId('selected-name')).toHaveTextContent('Dependency Notes');
    expect(screen.getByTestId('success')).toHaveTextContent('Dependency Notes');
    expect(document.body.textContent).not.toContain(privatePath);
  });

  it('does not restore the mutated Skill selection after delayed enablement completes', async () => {
    const runtime = new DeferredRuntime();
    render(<Harness
      service={new MockSkillLibraryService(runtime)}
      directory={directory(null)}
      active
    />);
    await resolveNext(runtime);
    await screen.findByTestId('snapshot-count');
    await resolveNext(runtime);
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Planning Compass');

    fireEvent.click(screen.getByTestId('select-release-notes'));
    await resolveNext(runtime);
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Release Notes');
    fireEvent.click(screen.getByTestId('enable-release-notes'));
    fireEvent.click(screen.getByTestId('select-change-review'));
    await waitFor(() => expect(runtime.pendingCount()).toBe(2));

    await act(async () => runtime.resolveNext());
    await waitFor(() => expect(screen.getByTestId('selected-id')).toHaveTextContent('change-review'));
    expect(screen.getByTestId('release-enabled')).toHaveTextContent('true');
    await resolveNext(runtime);
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Change Review');
  });

  it('does not select an imported Skill after selection changes away and back while import is pending', async () => {
    const runtime = new DeferredRuntime();
    render(<Harness
      service={new MockSkillLibraryService(runtime)}
      directory={directory('C:/mock/dependency-notes')}
      active
    />);
    await resolveNext(runtime);
    await screen.findByTestId('snapshot-count');
    await resolveNext(runtime);
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Planning Compass');

    fireEvent.click(screen.getByTestId('import'));
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    fireEvent.click(screen.getByTestId('select-change-review'));
    fireEvent.click(screen.getByTestId('select-planning-compass'));
    await waitFor(() => expect(runtime.pendingCount()).toBe(3));

    await act(async () => runtime.resolveNext());
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('8'));
    expect(screen.getByTestId('selected-id')).toHaveTextContent('planning-compass');
    await resolveNext(runtime);
    await resolveNext(runtime);
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Planning Compass');
  });

  it('does not retain a preview from an older revision after enablement', async () => {
    const runtime = immediateRuntime();
    render(<Harness
      service={new MockSkillLibraryService(runtime)}
      directory={directory(null)}
      active
    />);
    await screen.findByTestId('snapshot-count');
    fireEvent.click(screen.getByTestId('select-release-notes'));
    expect(await screen.findByTestId('preview-name')).toHaveTextContent('Release Notes');

    runtime.injectError('skillLibrary.preview', new Error('new revision preview failed'));
    fireEvent.click(screen.getByTestId('enable-release-notes'));
    expect(await screen.findByTestId('preview-error')).toHaveTextContent('new revision preview failed');
    expect(screen.queryByTestId('preview-name')).not.toBeInTheDocument();
  });

  it('reloads the canonical library when an active external mutation version advances', async () => {
    const runtime = immediateRuntime();
    const stores = createClawHubTestStores();
    const service = new MockSkillLibraryService(runtime, stores.skillLibrary);
    const view = render(
      <Harness service={service} directory={directory(null)} active externalRefreshVersion={0} />,
    );
    expect(await screen.findByTestId('snapshot-count')).toHaveTextContent('7');
    completeClawHubTestStoreMutation(
      stores,
      createClawHubTestMutationInput(stores, 'clawhub.context-lens'),
      'external-refresh',
    );
    view.rerender(
      <Harness service={service} directory={directory(null)} active externalRefreshVersion={1} />,
    );
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('8'));
    expect(screen.getByTestId('visible-ids')).toHaveTextContent('skill-clawhub-test-external-refresh');
  });

  it('clears projection, filters, pending intent, and late callbacks on service replacement', async () => {
    const privatePath = 'C:/private/team/dependency-notes';
    const oldRuntime = immediateRuntime();
    oldRuntime.injectError('skillLibrary.import', new Error('old import failure'));
    const oldService = new MockSkillLibraryService(oldRuntime);
    const emptyStore = new MockSkillLibraryStore(() => {
      const fixture = createSkillLibraryFixture();
      return {
        snapshot: { ...fixture.snapshot, skills: [] },
        previews: [],
        importCandidates: fixture.importCandidates,
      };
    });
    const replacement = new MockSkillLibraryService(immediateRuntime(), emptyStore);
    const view = render(
      <Harness service={oldService} directory={directory(privatePath)} active />,
    );
    await screen.findByTestId('snapshot-count');
    fireEvent.change(screen.getByTestId('query'), { target: { value: 'release' } });
    fireEvent.click(screen.getByTestId('import'));
    await screen.findByTestId('import-error');

    view.rerender(<Harness service={replacement} directory={directory(null)} active />);
    expect(screen.getByTestId('snapshot-count')).toHaveTextContent('none');
    expect(screen.getByTestId('query')).toHaveValue('');
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('0'));
    expect(screen.queryByTestId('import-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-retry')).toHaveTextContent('false');
    expect(screen.getByTestId('selected-id')).toHaveTextContent('none');
  });

  it('creates, validates, packages, and confirms deletion through independent K03 state', async () => {
    const runtime = immediateRuntime();
    const service = new MockSkillLibraryService(runtime);
    const confirmation = confirm(true);
    render(<Harness
      service={service}
      directory={directory(null)}
      confirm={confirmation}
      active
    />);
    await screen.findByTestId('snapshot-count');

    fireEvent.click(screen.getByTestId('create-review-guide'));
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('8'));
    expect(screen.getByTestId('selected-id')).toHaveTextContent('review-guide');
    expect(screen.getByTestId('preview-name')).toHaveTextContent('Review Guide');
    expect(screen.getByTestId('library-mutation-version')).toHaveTextContent('1');

    fireEvent.click(screen.getByTestId('validate-selected'));
    await waitFor(() => expect(screen.getByTestId('validation-status')).toHaveTextContent('valid'));
    expect(screen.getByTestId('library-mutation-version')).toHaveTextContent('2');

    fireEvent.click(screen.getByTestId('package-selected'));
    await waitFor(() => expect(screen.getByTestId('artifact-name')).toHaveTextContent('review-guide-1.0.0'));

    fireEvent.click(screen.getByTestId('delete-selected'));
    await waitFor(() => expect(screen.getByTestId('snapshot-count')).toHaveTextContent('7'));
    expect(confirmation.confirm).toHaveBeenCalledOnce();
    expect(screen.getByTestId('selected-id')).not.toHaveTextContent('review-guide');
    expect(runtime.getEvents()).toEqual(expect.arrayContaining([
      'skillLibrary.create',
      'skillLibrary.validate',
      'skillLibrary.package',
      'skillLibrary.delete',
    ]));
  });

  it('treats deletion confirmation cancellation as a no-op', async () => {
    const service = new MockSkillLibraryService(immediateRuntime());
    const deleteSkill = vi.spyOn(service, 'deleteSkill');
    render(<Harness
      service={service}
      directory={directory(null)}
      confirm={confirm(false)}
      active
    />);
    await screen.findByTestId('snapshot-count');
    fireEvent.click(screen.getByTestId('select-release-notes'));
    fireEvent.click(screen.getByTestId('delete-selected'));
    await Promise.resolve();
    expect(deleteSkill).not.toHaveBeenCalled();
  });
});

function Harness({
  service,
  directory: directoryPort,
  confirm: confirmPort,
  active,
  externalRefreshVersion = 0,
}: {
  service: SkillLibraryService;
  directory: DirectoryPort;
  confirm?: ConfirmPort;
  active: boolean;
  externalRefreshVersion?: number;
}) {
  const state = useSkillLibraryState(service, directoryPort, active, externalRefreshVersion, confirmPort);
  const releaseOperation = state.targetOperations['release-notes'];
  return (
    <div>
      <span data-testid="snapshot-count">{state.snapshot?.skills.length ?? 'none'}</span>
      <span data-testid="visible-ids">{state.visibleSkills.map((skill) => skill.id).join(',')}</span>
      <span data-testid="selected-id">{state.selectedSkillId ?? 'none'}</span>
      <span data-testid="selected-name">{state.selectedSkill?.name ?? 'none'}</span>
      <span data-testid="selected-enabled">{String(state.selectedSkill?.enabled ?? false)}</span>
      <span data-testid="release-enabled">
        {String(state.snapshot?.skills.find((skill) => skill.id === 'release-notes')?.enabled ?? false)}
      </span>
      <span data-testid="library-mutation-version">{state.libraryMutationVersion}</span>
      <input data-testid="query" value={state.query} onChange={(event) => state.setQuery(event.target.value)} />
      <button type="button" data-testid="clear-filters" onClick={state.clearFilters} />
      <button type="button" data-testid="refresh" onClick={() => void state.refresh()} />
      <button type="button" data-testid="select-planning-compass" onClick={() => state.selectSkill('planning-compass')} />
      <button type="button" data-testid="select-release-notes" onClick={() => state.selectSkill('release-notes')} />
      <button type="button" data-testid="select-change-review" onClick={() => state.selectSkill('change-review')} />
      <button
        type="button"
        data-testid="enable-release-notes"
        onClick={() => void state.setEnablement('release-notes', 'enable')}
      />
      <button
        type="button"
        data-testid="retry-release-notes"
        onClick={() => void state.retryEnablement('release-notes')}
      />
      <button type="button" data-testid="import" onClick={() => void state.importFromDirectory()} />
      <button type="button" data-testid="retry-import" onClick={() => void state.retryImport()} />
      <button
        type="button"
        data-testid="create-review-guide"
        onClick={() => void state.createSkill({
          id: 'review-guide',
          name: 'Review Guide',
          description: 'Reviews a focused change against current project contracts.',
          version: '1.0.0',
          tags: ['review', 'evidence'],
          markdown: '# Review Guide\n\nReview the focused change against current project contracts.',
        })}
      />
      <button type="button" data-testid="validate-selected" onClick={() => state.selectedSkillId && void state.validateSkill(state.selectedSkillId)} />
      <button type="button" data-testid="package-selected" onClick={() => state.selectedSkillId && void state.packageSkill(state.selectedSkillId)} />
      <button type="button" data-testid="delete-selected" onClick={() => state.selectedSkillId && void state.deleteSkill(state.selectedSkillId)} />
      <span data-testid="import-retry">{String(state.importRetryAvailable)}</span>
      {state.loadError ? <span data-testid="load-error">{state.loadError}</span> : null}
      {state.showingRetainedData ? <span data-testid="retained-load">true</span> : null}
      {releaseOperation?.error ? <span data-testid="target-error">{releaseOperation.error}</span> : null}
      {state.preview.data ? <span data-testid="preview-name">{state.preview.data.name}</span> : null}
      {state.preview.error ? <span data-testid="preview-error">{state.preview.error}</span> : null}
      {state.importError ? <span data-testid="import-error">{state.importError}</span> : null}
      {state.successMessage ? <span data-testid="success">{state.successMessage}</span> : null}
      {state.selectedValidationReport ? <span data-testid="validation-status">{state.selectedValidationReport.status}</span> : null}
      {state.selectedPackageArtifact ? <span data-testid="artifact-name">{state.selectedPackageArtifact.name}</span> : null}
    </div>
  );
}

function directory(path: string | null): DirectoryPort & { pickDirectory: ReturnType<typeof vi.fn> } {
  return { pickDirectory: vi.fn().mockResolvedValue(path) };
}

function confirm(result: boolean): ConfirmPort & { confirm: ReturnType<typeof vi.fn> } {
  return { confirm: vi.fn().mockResolvedValue(result) };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

async function resolveNext(runtime: DeferredRuntime): Promise<void> {
  await waitFor(() => expect(runtime.pendingCount()).toBeGreaterThan(0));
  await act(async () => runtime.resolveNext());
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-21T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-21T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(_milliseconds: number): Promise<void> {
    return new Promise((resolve) => this.resolvers.push(resolve));
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  pendingCount(): number { return this.resolvers.length; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
