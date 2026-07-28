import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { projectStageWorkflowSnapshot } from '../../domain/stageWorkflow';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../../mocks/fixtures/stageWorkflowFixtures';
import { skillLibraryCapabilities, skillLibrarySurfaceCapabilities } from '../../domain/skillLibrary';
import type { ClawHubState } from '../../shared/clawHubState';
import {
  createClawHubTestBrowseResult,
  createClawHubTestStores,
  findClawHubTestEntry,
} from '../../test/clawHubTestUtils';
import type { SkillLibraryState } from './useSkillLibraryState';
import { SkillsWorkspaceView, type SkillsWorkspaceSection } from './SkillsWorkspaceView';

describe('SkillsWorkspaceView', () => {
  it('keeps Library and ClawHub mounted across local tab switches', () => {
    render(<Harness />);
    const libraryPanel = document.getElementById('skills-library-panel');
    const clawHubPanel = document.getElementById('skills-clawhub-panel');
    expect(libraryPanel).toHaveClass('flex', 'min-h-0', 'flex-1');
    expect(libraryPanel).not.toHaveClass('hidden');
    expect(clawHubPanel).toHaveClass('hidden', 'min-h-0', 'flex-1');
    expect(clawHubPanel).not.toHaveClass('flex');
    expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('skills-library-view')).toBeVisible();
    expect(screen.getByTestId('clawhub-view')).not.toBeVisible();
    expect(screen.getByTestId('clawhub-view')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'ClawHub' }));
    expect(libraryPanel).toHaveClass('hidden');
    expect(libraryPanel).not.toHaveClass('flex');
    expect(clawHubPanel).toHaveClass('flex');
    expect(clawHubPanel).not.toHaveClass('hidden');
    expect(screen.getByTestId('skills-library-view')).not.toBeVisible();
    expect(screen.getByTestId('clawhub-view')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Library' }));
    expect(screen.getByTestId('skills-library-view')).toBeVisible();
  });

  it('moves focus and selection with arrows, Home, and End', () => {
    render(<Harness />);
    const library = screen.getByRole('tab', { name: 'Library' });
    library.focus();
    fireEvent.keyDown(library, { key: 'ArrowRight' });
    const clawHub = screen.getByRole('tab', { name: 'ClawHub' });
    expect(clawHub).toHaveFocus();
    expect(clawHub).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(clawHub, { key: 'Home' });
    expect(library).toHaveFocus();
    expect(library).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(library, { key: 'End' });
    expect(clawHub).toHaveFocus();
    expect(clawHub).toHaveAttribute('aria-selected', 'true');
  });

  it('passes the active workspace Stage binding projection into the mounted Library panel', () => {
    render(<Harness withStageBinding />);
    const binding = screen.getByRole('region', { name: '当前工作空间 Stage 绑定' });
    expect(binding).toBeVisible();
    expect(within(binding).getByRole('checkbox', { name: /Research/ })).toBeChecked();

    fireEvent.click(screen.getByRole('tab', { name: 'ClawHub' }));
    expect(binding).not.toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Library' }));
    expect(binding).toBeVisible();
  });
});

function Harness({ withStageBinding = false }: { withStageBinding?: boolean }) {
  const [section, setSection] = useState<SkillsWorkspaceSection>('library');
  const skills = createSkillLibraryFixture();
  return (
    <SkillsWorkspaceView
      activeSection={section}
      onSectionChange={setSection}
      libraryState={libraryState()}
      clawHubState={clawHubState()}
      stageBinding={withStageBinding ? {
        snapshot: projectStageWorkflowSnapshot(
          '/mock/workspace',
          createStageWorkflowFixture(),
          createProviderModelSettingsFixture(),
          skills.snapshot,
        ),
        loading: false,
        mutationPending: false,
        error: null,
        onRefresh: vi.fn(),
        onMutate: vi.fn().mockResolvedValue(true),
      } : undefined}
    />
  );
}

function libraryState(): SkillLibraryState {
  const fixture = createSkillLibraryFixture();
  const selected = fixture.snapshot.skills[0]!;
  return {
    snapshot: fixture.snapshot,
    capabilities: skillLibraryCapabilities,
    surfaces: skillLibrarySurfaceCapabilities(skillLibraryCapabilities),
    visibleSkills: fixture.snapshot.skills,
    selectedSkillId: selected.id,
    selectedSkill: selected,
    query: '',
    sourceFilter: 'all',
    enablementFilter: 'all',
    healthFilter: 'all',
    loading: false,
    loadError: null,
    showingRetainedData: false,
    targetOperations: {},
    preview: { data: fixture.previews[0]!, loading: false, error: null, showingRetainedData: false },
    directorySelecting: false,
    importPending: false,
    importError: null,
    importRetryAvailable: false,
    createPending: false,
    createError: null,
    createRetryAvailable: false,
    validationReports: {},
    packageArtifacts: {},
    selectedValidationReport: null,
    selectedPackageArtifact: null,
    libraryMutationVersion: 0,
    successMessage: null,
    setQuery: vi.fn(),
    setSourceFilter: vi.fn(),
    setEnablementFilter: vi.fn(),
    setHealthFilter: vi.fn(),
    clearFilters: vi.fn(),
    selectSkill: vi.fn(),
    refresh: vi.fn().mockResolvedValue(true),
    setEnablement: vi.fn().mockResolvedValue(true),
    retryEnablement: vi.fn().mockResolvedValue(true),
    retryPreview: vi.fn().mockResolvedValue(true),
    importFromDirectory: vi.fn().mockResolvedValue(true),
    retryImport: vi.fn().mockResolvedValue(true),
    clearImportError: vi.fn(),
    createSkill: vi.fn().mockResolvedValue(true),
    retryCreate: vi.fn().mockResolvedValue(true),
    clearCreateError: vi.fn(),
    validateSkill: vi.fn().mockResolvedValue(true),
    retryValidation: vi.fn().mockResolvedValue(true),
    packageSkill: vi.fn().mockResolvedValue(true),
    retryPackage: vi.fn().mockResolvedValue(true),
    deleteSkill: vi.fn().mockResolvedValue(true),
    retryDelete: vi.fn().mockResolvedValue(true),
  };
}

function clawHubState(): ClawHubState {
  const stores = createClawHubTestStores();
  const result = createClawHubTestBrowseResult(stores);
  const selected = findClawHubTestEntry(result, 'clawhub.change-review');
  const detail = stores.clawHub.loadDetail({
    entryId: selected.id,
    expectedCatalogRevision: result.catalogRevision,
  });
  return {
    result,
    draftQuery: '',
    committedQuery: '',
    sort: 'relevance',
    selectedEntryId: selected.id,
    selectedEntry: selected,
    detail: { data: detail, loading: false, error: null, showingRetainedData: false },
    targetVersion: selected.latestVersion,
    conflictPolicy: 'backup',
    loading: false,
    browseError: null,
    showingRetainedData: false,
    targetOperations: {},
    successMessage: null,
    libraryMutationVersion: 0,
    setDraftQuery: vi.fn(),
    submitSearch: vi.fn().mockResolvedValue(true),
    clearSearch: vi.fn().mockResolvedValue(true),
    setSort: vi.fn().mockResolvedValue(true),
    selectEntry: vi.fn(),
    setTargetVersion: vi.fn(),
    setConflictPolicy: vi.fn(),
    refresh: vi.fn().mockResolvedValue(true),
    retryDetail: vi.fn().mockResolvedValue(true),
    mutateSelected: vi.fn().mockResolvedValue(true),
    retryMutation: vi.fn().mockResolvedValue(true),
  };
}
