import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SkillLibraryPreview, SkillLibrarySnapshot } from '../../domain/skillLibrary';
import {
  skillLibraryCapabilities,
  skillLibrarySurfaceCapabilities,
  skillLibraryTauriCapabilities,
} from '../../domain/skillLibrary';
import type { SkillPackageArtifact, SkillValidationReport } from '../../domain/skillAuthoring';
import { projectStageWorkflowSnapshot } from '../../domain/stageWorkflow';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../../mocks/fixtures/stageWorkflowFixtures';
import type { SkillLibraryState } from './useSkillLibraryState';
import { SkillsLibraryView } from './SkillsLibraryView';

const fixture = createSkillLibraryFixture();

describe('SkillsLibraryView', () => {
  it('renders the typed library, filters, selected metadata, policies, and preview source', () => {
    const current = state();
    const view = render(<SkillsLibraryView state={current} />);
    expect(screen.getByRole('heading', { name: 'Skills' })).toBeInTheDocument();
    expect(screen.getByText('Mock')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜索 Skill' })).toHaveAttribute('maxlength', '200');
    expect(screen.getByRole('combobox', { name: '按来源筛选 Skill' })).toHaveValue('all');
    expect(screen.getByRole('combobox', { name: '按启用状态筛选 Skill' })).toHaveValue('all');
    expect(screen.getByRole('combobox', { name: '按健康状态筛选 Skill' })).toHaveValue('all');
    expect(screen.getByText('7 / 7 项')).toBeInTheDocument();
    expect(screen.getAllByText('Planning Compass').length).toBeGreaterThan(1);
    expect(screen.getAllByText('始终启用').length).toBeGreaterThan(1);
    expect(screen.getByTestId('skill-preview-source')).toHaveTextContent('# Planning Compass');
    expect(screen.getByTestId('skills-list-scroll-pane')).toHaveClass('overflow-x-hidden');

    const release = skill('release-notes');
    view.rerender(<SkillsLibraryView state={state({
      selectedSkillId: release.id,
      selectedSkill: release,
      preview: previewState(preview('release-notes')),
    })} />);
    expect(screen.getByRole('button', { name: '启用' })).toBeEnabled();
    expect(screen.getByText('已存储健康状态')).toBeInTheDocument();
    expect(screen.getByText(/optional reference/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '主动验证' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '生成模拟包' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除 Skill' })).toBeEnabled();

    const invalid = skill('legacy-audit');
    view.rerender(<SkillsLibraryView state={state({
      selectedSkillId: invalid.id,
      selectedSkill: invalid,
      preview: previewState(preview('legacy-audit')),
    })} />);
    expect(screen.getByRole('button', { name: '不可启用' })).toBeDisabled();
    expect(screen.getByText('此 Skill 没有可预览的 Markdown 内容')).toBeInTheDocument();
  });

  it('routes search, typed filters, selection, refresh, import, enablement, and retries through state callbacks', () => {
    const release = skill('release-notes');
    const current = state({
      selectedSkillId: release.id,
      selectedSkill: release,
      preview: {
        data: preview('release-notes'),
        loading: false,
        error: 'preview failed',
        showingRetainedData: true,
      },
      targetOperations: {
        'release-notes': {
          pendingAction: null,
          failedAction: 'enable',
          error: 'enable failed',
          retryAvailable: true,
        },
      },
    });
    render(<SkillsLibraryView state={current} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索 Skill' }), { target: { value: 'release' } });
    expect(current.setQuery).toHaveBeenCalledWith('release');
    fireEvent.change(screen.getByRole('combobox', { name: '按来源筛选 Skill' }), { target: { value: 'local' } });
    expect(current.setSourceFilter).toHaveBeenCalledWith('local');
    fireEvent.change(screen.getByRole('combobox', { name: '按启用状态筛选 Skill' }), { target: { value: 'disabled' } });
    expect(current.setEnablementFilter).toHaveBeenCalledWith('disabled');
    fireEvent.change(screen.getByRole('combobox', { name: '按健康状态筛选 Skill' }), { target: { value: 'needs-attention' } });
    expect(current.setHealthFilter).toHaveBeenCalledWith('needs-attention');
    fireEvent.click(screen.getByRole('button', { name: /查看 Change Review/ }));
    expect(current.selectSkill).toHaveBeenCalledWith('change-review');
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    fireEvent.click(screen.getByRole('button', { name: '从目录导入' }));
    fireEvent.click(screen.getByRole('button', { name: '启用' }));
    expect(current.refresh).toHaveBeenCalledOnce();
    expect(current.importFromDirectory).toHaveBeenCalledOnce();
    expect(current.setEnablement).toHaveBeenCalledWith('release-notes', 'enable');
    const retryButtons = screen.getAllByRole('button', { name: '重试' });
    fireEvent.click(retryButtons[0]);
    fireEvent.click(retryButtons[1]);
    expect(current.retryEnablement).toHaveBeenCalledWith('release-notes');
    expect(current.retryPreview).toHaveBeenCalledOnce();
  });

  it('submits a detached authoring draft and cancels with buttons or Escape without another service call', async () => {
    const current = state();
    render(<SkillsLibraryView state={current} />);

    fireEvent.click(screen.getByRole('button', { name: '创建 Skill' }));
    let form = screen.getByRole('form', { name: '创建 Skill 表单' });
    fireEvent.change(within(form).getByLabelText('Canonical ID'), { target: { value: 'review-guide' } });
    fireEvent.change(within(form).getByLabelText('名称'), { target: { value: 'Review Guide' } });
    fireEvent.change(within(form).getByLabelText('描述'), {
      target: { value: 'Reviews a focused change against current project contracts.' },
    });
    fireEvent.change(within(form).getByLabelText('版本'), { target: { value: '1.2.0' } });
    fireEvent.change(within(form).getByLabelText('标签（逗号分隔）'), {
      target: { value: ' review, evidence , ' },
    });
    fireEvent.change(within(form).getByLabelText('SKILL.md Markdown'), {
      target: { value: '# Review Guide\n\nReview current evidence and report actionable findings.' },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(current.createSkill).toHaveBeenCalledWith({
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews a focused change against current project contracts.',
      version: '1.2.0',
      tags: ['review', 'evidence'],
      markdown: '# Review Guide\n\nReview current evidence and report actionable findings.',
    }));
    await waitFor(() => expect(screen.queryByRole('form', { name: '创建 Skill 表单' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '创建 Skill' }));
    form = screen.getByRole('form', { name: '创建 Skill 表单' });
    expect(within(form).getByLabelText('Canonical ID')).toHaveValue('');
    fireEvent.click(within(form).getByRole('button', { name: '取消创建 Skill' }));
    expect(screen.queryByRole('form', { name: '创建 Skill 表单' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '创建 Skill' }));
    form = screen.getByRole('form', { name: '创建 Skill 表单' });
    fireEvent.keyDown(form, { key: 'Escape' });
    expect(screen.queryByRole('form', { name: '创建 Skill 表单' })).not.toBeInTheDocument();
    expect(current.createSkill).toHaveBeenCalledTimes(1);
    expect(current.clearCreateError).toHaveBeenCalled();
  });

  it('renders active validation and package metadata and routes K03 actions and retries', () => {
    const workspace = skill('workspace-map');
    const report: SkillValidationReport = {
      skillId: workspace.id,
      skillRevision: workspace.revision,
      status: 'warning',
      checkedAt: '2026-07-21T08:30:00.000Z',
      diagnostics: [{
        severity: 'warning',
        code: 'fixture-warning',
        message: 'Review the optional workspace evidence before use.',
      }],
    };
    const artifact: SkillPackageArtifact = {
      artifactId: 'skill-artifact-7',
      skillId: workspace.id,
      skillRevision: workspace.revision,
      previewRevision: workspace.revision,
      name: 'workspace-map-1.0.3.mock-skill',
      format: 'mock-skill-package',
      entryCount: 2,
      byteCount: 864,
      checksum: 'mock-sha256:workspace-map-r1-p1',
      createdAt: '2026-07-21T08:31:00.000Z',
    };
    const current = state({
      selectedSkillId: workspace.id,
      selectedSkill: workspace,
      preview: previewState(preview(workspace.id)),
      selectedValidationReport: report,
      selectedPackageArtifact: artifact,
    });
    const view = render(<SkillsLibraryView state={current} />);

    expect(screen.getByTestId('skill-validation-report')).toHaveTextContent('主动验证：需要关注');
    expect(screen.getByTestId('skill-validation-report')).toHaveTextContent(report.diagnostics[0].message);
    expect(screen.getByTestId('skill-package-artifact')).toHaveTextContent(artifact.name);
    expect(screen.getByTestId('skill-package-artifact')).toHaveTextContent(artifact.checksum);
    fireEvent.click(screen.getByRole('button', { name: '主动验证' }));
    fireEvent.click(screen.getByRole('button', { name: '生成模拟包' }));
    fireEvent.click(screen.getByRole('button', { name: '删除 Skill' }));
    expect(current.validateSkill).toHaveBeenCalledWith(workspace.id);
    expect(current.packageSkill).toHaveBeenCalledWith(workspace.id);
    expect(current.deleteSkill).toHaveBeenCalledWith(workspace.id);

    const validationFailure = state({
      selectedSkillId: workspace.id,
      selectedSkill: workspace,
      preview: previewState(preview(workspace.id)),
      targetOperations: {
        [workspace.id]: operationFailure('validate', 'validation failed'),
      },
    });
    view.rerender(<SkillsLibraryView state={validationFailure} />);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '重试' }));
    expect(validationFailure.retryValidation).toHaveBeenCalledWith(workspace.id);

    const packageFailure = state({
      selectedSkillId: workspace.id,
      selectedSkill: workspace,
      preview: previewState(preview(workspace.id)),
      targetOperations: {
        [workspace.id]: operationFailure('package', 'package failed'),
      },
    });
    view.rerender(<SkillsLibraryView state={packageFailure} />);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '重试' }));
    expect(packageFailure.retryPackage).toHaveBeenCalledWith(workspace.id);

    const deleteFailure = state({
      selectedSkillId: workspace.id,
      selectedSkill: workspace,
      preview: previewState(preview(workspace.id)),
      targetOperations: {
        [workspace.id]: operationFailure('delete', 'delete failed'),
      },
    });
    view.rerender(<SkillsLibraryView state={deleteFailure} />);
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '重试' }));
    expect(deleteFailure.retryDelete).toHaveBeenCalledWith(workspace.id);

    view.rerender(<SkillsLibraryView state={state({
      selectedSkillId: workspace.id,
      selectedSkill: workspace,
      preview: previewState(preview(workspace.id)),
      targetOperations: {
        [workspace.id]: {
          pendingAction: 'validate',
          failedAction: null,
          error: null,
          retryAvailable: false,
        },
      },
    })} />);
    expect(screen.getByRole('button', { name: '停用' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '停用中' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '验证中' })).toBeDisabled();
  });

  it('distinguishes initial loading, no-data error, retained error, empty library, and no matches', () => {
    const view = render(<SkillsLibraryView state={state({
      snapshot: null,
      visibleSkills: [],
      selectedSkillId: null,
      selectedSkill: null,
      loading: true,
      preview: previewState(null),
    })} />);
    expect(screen.getByText('正在读取 Skill 库')).toBeInTheDocument();

    const failed = state({
      snapshot: null,
      visibleSkills: [],
      selectedSkillId: null,
      selectedSkill: null,
      loadError: 'load failed',
      preview: previewState(null),
    });
    view.rerender(<SkillsLibraryView state={failed} />);
    expect(screen.getByText('无法读取 Skill 库')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(failed.refresh).toHaveBeenCalledOnce();

    const retained = state({ loadError: 'refresh failed', showingRetainedData: true });
    view.rerender(<SkillsLibraryView state={retained} />);
    expect(screen.getByRole('alert')).toHaveTextContent('上次成功读取的数据');

    const emptySnapshot: SkillLibrarySnapshot = { ...fixture.snapshot, skills: [] };
    view.rerender(<SkillsLibraryView state={state({
      snapshot: emptySnapshot,
      visibleSkills: [],
      selectedSkillId: null,
      selectedSkill: null,
      preview: previewState(null),
    })} />);
    expect(screen.getByText('Skill 库为空')).toBeInTheDocument();
    const emptyPanel = screen.getByText('Skill 库为空').parentElement;
    if (!emptyPanel) throw new Error('Expected empty library panel');
    fireEvent.click(within(emptyPanel).getByRole('button', { name: '创建 Skill' }));
    expect(screen.getByRole('form', { name: '创建 Skill 表单' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消创建 Skill' }));

    const noMatch = state({ query: 'missing', visibleSkills: [] });
    view.rerender(<SkillsLibraryView state={noMatch} />);
    expect(screen.getByText('没有匹配的 Skill')).toBeInTheDocument();
    const noMatchPanel = screen.getByText('没有匹配的 Skill').parentElement;
    if (!noMatchPanel) throw new Error('Expected no-match panel');
    fireEvent.click(within(noMatchPanel).getByRole('button', { name: '清除筛选' }));
    expect(noMatch.clearFilters).toHaveBeenCalledOnce();
    fireEvent.click(within(noMatchPanel).getByRole('button', { name: '创建 Skill' }));
    expect(screen.getByRole('form', { name: '创建 Skill 表单' })).toBeInTheDocument();
    expect(noMatch.clearCreateError).toHaveBeenCalledOnce();
  });

  it('binds and unbinds the selected Skill through revisioned Stage mutations', async () => {
    const stageSnapshot = projectStageWorkflowSnapshot(
      '/mock/workspace',
      createStageWorkflowFixture(),
      createProviderModelSettingsFixture(),
      fixture.snapshot,
    );
    const onRefresh = vi.fn();
    const onMutate = vi.fn().mockResolvedValue(true);
    const release = skill('release-notes');
    const view = render(<SkillsLibraryView
      state={state({
        selectedSkillId: release.id,
        selectedSkill: release,
        preview: previewState(preview(release.id)),
      })}
      stageBinding={{
        snapshot: stageSnapshot,
        loading: false,
        mutationPending: false,
        error: null,
        onRefresh,
        onMutate,
      }}
    />);
    const section = screen.getByRole('region', { name: '当前工作空间 Stage 绑定' });
    fireEvent.click(within(section).getByRole('button', { name: '刷新 Stage 绑定' }));
    expect(onRefresh).toHaveBeenCalledOnce();
    fireEvent.click(within(section).getByRole('checkbox', { name: /Design/ }));
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      workspacePath: '/mock/workspace',
      stageId: 'design',
      expectedRevision: 1,
      expectedSkillCatalogRevision: fixture.snapshot.catalogRevision,
      skillIds: ['release-notes'],
    })));

    const planning = skill('planning-compass');
    view.rerender(<SkillsLibraryView
      state={state({
        selectedSkillId: planning.id,
        selectedSkill: planning,
        preview: previewState(preview(planning.id)),
      })}
      stageBinding={{
        snapshot: stageSnapshot,
        loading: false,
        mutationPending: false,
        error: null,
        onRefresh,
        onMutate,
      }}
    />);
    const reboundSection = screen.getByRole('region', { name: '当前工作空间 Stage 绑定' });
    const research = within(reboundSection).getByRole('checkbox', { name: /Research/ });
    expect(research).toBeChecked();
    fireEvent.click(research);
    await waitFor(() => expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update-stage',
      stageId: 'research',
      skillIds: [],
    })));
  });

  it('renders import pending/failure/success and per-target pending without duplicate actions', () => {
    const release = skill('release-notes');
    const pending = state({
      selectedSkillId: release.id,
      selectedSkill: release,
      directorySelecting: true,
      targetOperations: {
        'release-notes': {
          pendingAction: 'enable',
          failedAction: null,
          error: null,
          retryAvailable: false,
        },
      },
      preview: previewState(preview('release-notes')),
    });
    const view = render(<SkillsLibraryView state={pending} />);
    expect(screen.getByRole('button', { name: '选择目录中' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '启用中' })).toBeDisabled();

    const failed = state({
      importError: 'Skill import did not complete',
      importRetryAvailable: true,
    });
    view.rerender(<SkillsLibraryView state={failed} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Skill import did not complete');
    const alert = screen.getByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: '重试' }));
    fireEvent.click(within(alert).getByRole('button', { name: '关闭导入错误' }));
    expect(failed.retryImport).toHaveBeenCalledOnce();
    expect(failed.clearImportError).toHaveBeenCalledOnce();

    view.rerender(<SkillsLibraryView state={state({ successMessage: '已导入 Dependency Notes。' })} />);
    expect(screen.getAllByText('已导入 Dependency Notes。')).toHaveLength(1);
    expect(screen.getByText('已导入 Dependency Notes。').closest('[role="status"]')).not.toHaveClass('sr-only');
  });

  it('retains failed previews and contains long dynamic content in local overflow', () => {
    const workspace = skill('workspace-map');
    const longName = 'Long Skill Name '.repeat(12).trim();
    const longDescription = 'Long deterministic description '.repeat(30).trim();
    const longSkill = { ...workspace, name: longName, description: longDescription };
    const longPreview: SkillLibraryPreview = {
      ...preview('workspace-map'),
      name: longName,
      description: longDescription,
      markdown: '# Long\n\n' + 'bounded-content '.repeat(300),
    };
    render(<SkillsLibraryView state={state({
      snapshot: {
        ...fixture.snapshot,
        skills: fixture.snapshot.skills.map((item) => item.id === workspace.id ? longSkill : item),
      },
      visibleSkills: [longSkill],
      selectedSkillId: longSkill.id,
      selectedSkill: longSkill,
      preview: {
        data: longPreview,
        loading: false,
        error: 'preview refresh failed',
        showingRetainedData: true,
      },
    })} />);
    expect(screen.getAllByText(longName)[0]).toHaveClass('break-words');
    expect(screen.getByRole('alert')).toHaveTextContent('上次内容');
    expect(screen.getByTestId('skill-preview-source')).toHaveClass('overflow-auto', 'whitespace-pre-wrap');
    expect(screen.getByTestId('skills-library-view')).toHaveClass('min-w-0', 'overflow-hidden');
  });
});

function state(overrides: Partial<SkillLibraryState> = {}): SkillLibraryState {
  const selected = fixture.snapshot.skills[0];
  const capabilities = overrides.capabilities ?? skillLibraryCapabilities;
  return {
    snapshot: fixture.snapshot,
    capabilities,
    surfaces: skillLibrarySurfaceCapabilities(capabilities),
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
    preview: previewState(fixture.previews[0]),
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
    ...overrides,
  };
}

function skill(id: string) {
  const value = fixture.snapshot.skills.find((item) => item.id === id);
  if (!value) throw new Error(`Expected Skill fixture: ${id}`);
  return value;
}

function preview(id: string) {
  const value = fixture.previews.find((item) => item.skillId === id);
  if (!value) throw new Error(`Expected preview fixture: ${id}`);
  return value;
}

function previewState(data: SkillLibraryPreview | null) {
  return { data, loading: false, error: null, showingRetainedData: false };
}

function operationFailure(
  failedAction: 'validate' | 'package' | 'delete',
  error: string,
) {
  return {
    pendingAction: null,
    failedAction,
    error,
    retryAvailable: true,
  } as const;
}
