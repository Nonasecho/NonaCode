import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SkillLibraryPreview, SkillLibrarySnapshot } from '../../domain/skillLibrary';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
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
    expect(screen.getByText('5 / 5 项')).toBeInTheDocument();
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
    expect(screen.queryByRole('button', { name: /验证/ })).not.toBeInTheDocument();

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

    const noMatch = state({ query: 'missing', visibleSkills: [] });
    view.rerender(<SkillsLibraryView state={noMatch} />);
    expect(screen.getByText('没有匹配的 Skill')).toBeInTheDocument();
    const noMatchPanel = screen.getByText('没有匹配的 Skill').parentElement;
    if (!noMatchPanel) throw new Error('Expected no-match panel');
    fireEvent.click(within(noMatchPanel).getByRole('button', { name: '清除筛选' }));
    expect(noMatch.clearFilters).toHaveBeenCalledOnce();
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
  return {
    snapshot: fixture.snapshot,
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
