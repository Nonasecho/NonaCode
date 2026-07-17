import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Activity,
  BookOpen,
  Box,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Code2,
  Cpu,
  FilePlus2,
  Folder,
  FolderPlus,
  GitBranch,
  Globe2,
  Hammer,
  KeyRound,
  Lightbulb,
  ListChecks,
  Loader2,
  MessageSquareText,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  TriangleAlert,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { AppServices } from './app/createAppServices';

type HealthStatus = {
  app: string;
  data_dir: string;
  chat_history_db: string;
  config_db: string;
  memory_index_db: string;
  memory_root: string;
  memory_global_dir: string;
  memory_projects_dir: string;
  ledger_db: string;
  chat_history_user_version: number;
  config_user_version: number;
  memory_index_user_version: number;
  chat_history_table_count: number;
  memory_entry_count: number;
  memory_limits: {
    max_body_bytes: number;
    max_daily_body_bytes: number;
    daily_near_limit_bytes: number;
    max_scope_entries: number;
    default_daily_retention_days: number;
    recent_days_limit: number;
  };
};

type Workspace = {
  id: string;
  name: string;
  path: string;
  kind: 'default' | 'managed' | 'history';
  status: 'available' | 'missing';
  lastOpenedAt: string | null;
};

type WorkspaceCatalog = {
  projects: Workspace[];
  activePath: string;
};

type QuickAction = {
  title: string;
  subtitle: string;
  prompt: string;
  tone: 'sky' | 'amber' | 'emerald';
  icon: LucideIcon;
};

type ToolAction = {
  title: string;
  subtitle: string;
  icon: LucideIcon;
};

type PipelineSummary = {
  pipeline_id: string;
  cwd: string;
  task_summary: string;
  pipeline_status: string;
  stages_snapshot_json: string | null;
  created_at: string;
  finished_at: string | null;
  last_stage_id: string | null;
  last_model: string | null;
  last_outcome: string | null;
  last_started_at: string | null;
  entry_count: number;
};

const recentThreads = ['为什么还有个未跟踪的文件', 'Project Architecture Overview'];

const quickActions: QuickAction[] = [
  {
    title: '解释项目',
    subtitle: '梳理架构与模块职责',
    prompt: '解释当前项目的架构、模块职责和下一步实现重点',
    tone: 'sky',
    icon: Box,
  },
  {
    title: '修复问题',
    subtitle: '描述问题，一起修复',
    prompt: '帮我定位并修复当前界面或后端功能里的问题',
    tone: 'amber',
    icon: Wrench,
  },
  {
    title: '头脑风暴',
    subtitle: '从想法到落地方案',
    prompt: '围绕当前功能继续头脑风暴，收敛到可实现的 MVP 步骤',
    tone: 'emerald',
    icon: Lightbulb,
  },
];

const toolActions: ToolAction[] = [
  { title: '新建终端', subtitle: '运行命令和脚本', icon: Terminal },
  { title: '新建文件树', subtitle: '浏览和管理项目文件', icon: FilePlus2 },
  { title: '新建审查', subtitle: '查看代码变更和提交历史', icon: GitBranch },
  { title: '新建内网穿透', subtitle: '通过 Gateway 暴露 HTTP 服务', icon: Globe2 },
  { title: '新建 SSH 连接', subtitle: '启动交互式 SSH 终端并关联项目主机', icon: KeyRound },
  { title: '后台任务', subtitle: '查看和管理后台进程', icon: Cpu },
];

const defaultStageSnapshot = JSON.stringify([
  { id: 'intake', label: '需求整理' },
  { id: 'design', label: '方案设计' },
  { id: 'coding', label: '编码实现' },
  { id: 'review', label: '质量检查' },
]);

export default function App({ services }: { services: AppServices }) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceCatalog, setWorkspaceCatalog] = useState<WorkspaceCatalog | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceMutation, setWorkspaceMutation] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(false);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const catalogRequestEpoch = useRef(0);
  const pipelineRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const workspaceOperationRef = useRef(false);
  const pipelineCreationRef = useRef(false);

  const activeWorkspace = useMemo(
    () =>
      workspaceCatalog?.projects.find((workspace) => workspace.path === workspaceCatalog.activePath) ?? null,
    [workspaceCatalog],
  );
  const workspaceReady = activeWorkspace?.status === 'available';
  const workspaceInteractionDisabled = workspaceLoading || workspaceMutation !== null || creatingPipeline;
  const pipelineCreationDisabled = workspaceLoading || !workspaceReady || workspaceMutation !== null;

  useEffect(() => {
    invoke<HealthStatus>('health_check')
      .then((status) => {
        setHealth(status);
        setError(null);
      })
      .catch((err) => setError(String(err)));
  }, []);

  const applyWorkspaceCatalog = useCallback((catalog: WorkspaceCatalog, epoch: number) => {
    if (epoch !== catalogRequestEpoch.current) {
      return false;
    }

    const nextActive = catalog.projects.find((workspace) => workspace.path === catalog.activePath) ?? null;
    pipelineRequestEpoch.current += 1;
    activeWorkspacePathRef.current = nextActive?.path ?? null;
    setPipelines([]);
    setPipelineError(null);
    setPipelinesLoading(nextActive?.status === 'available');
    setWorkspaceCatalog(catalog);
    setWorkspaceError(null);
    return true;
  }, []);

  useEffect(() => {
    const epoch = ++catalogRequestEpoch.current;
    invoke<WorkspaceCatalog>('list_workspace_projects')
      .then((catalog) => {
        applyWorkspaceCatalog(catalog, epoch);
      })
      .catch((err) => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(String(err));
        }
      })
      .finally(() => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceLoading(false);
        }
      });
  }, [applyWorkspaceCatalog]);

  useEffect(() => {
    activeWorkspacePathRef.current = activeWorkspace?.path ?? null;
  }, [activeWorkspace?.path]);

  const refreshPipelines = useCallback(async (cwd: string) => {
    const epoch = ++pipelineRequestEpoch.current;
    setPipelinesLoading(true);
    try {
      const items = await invoke<PipelineSummary[]>('query_active_pipelines', { cwd });
      if (epoch !== pipelineRequestEpoch.current || activeWorkspacePathRef.current !== cwd) {
        return;
      }
      setPipelines(items);
      setPipelineError(null);
    } catch (err) {
      if (epoch !== pipelineRequestEpoch.current || activeWorkspacePathRef.current !== cwd) {
        return;
      }
      setPipelines([]);
      setPipelineError(String(err));
    } finally {
      if (epoch === pipelineRequestEpoch.current && activeWorkspacePathRef.current === cwd) {
        setPipelinesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      pipelineRequestEpoch.current += 1;
      setPipelines([]);
      setPipelineError(null);
      setPipelinesLoading(false);
      return;
    }
    void refreshPipelines(activeWorkspace.path);
  }, [activeWorkspace, refreshPipelines]);

  const addWorkspace = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__add__');
    setWorkspaceError(null);
    try {
      const selected = await open({ directory: true, multiple: false, title: '添加工作空间' });
      const selectedPath = Array.isArray(selected) ? selected[0] : selected;
      if (!selectedPath) {
        return;
      }
      const catalog = await invoke<WorkspaceCatalog>('add_workspace_project', { path: selectedPath });
      applyWorkspaceCatalog(catalog, epoch);
    } catch (err) {
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceError(String(err));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, workspaceLoading]);

  const refreshWorkspaces = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__refresh__');
    setWorkspaceError(null);
    try {
      const catalog = await invoke<WorkspaceCatalog>('refresh_workspace_projects');
      applyWorkspaceCatalog(catalog, epoch);
    } catch (err) {
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceError(String(err));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, workspaceLoading]);

  const selectWorkspace = useCallback(
    async (workspace: Workspace) => {
      if (
        workspaceOperationRef.current ||
        pipelineCreationRef.current ||
        workspaceLoading ||
        workspace.status !== 'available' ||
        workspace.path === workspaceCatalog?.activePath
      ) {
        return;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await invoke<WorkspaceCatalog>('set_active_workspace_project', {
          path: workspace.path,
        });
        applyWorkspaceCatalog(catalog, epoch);
      } catch (err) {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(String(err));
        }
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, workspaceCatalog?.activePath, workspaceLoading],
  );

  const removeWorkspace = useCallback(
    async (workspace: Workspace) => {
      if (
        workspaceOperationRef.current ||
        pipelineCreationRef.current ||
        workspaceLoading ||
        workspace.kind === 'default'
      ) {
        return;
      }
      const confirmed = window.confirm(
        `从列表移除“${workspace.name}”？\n\n不会删除磁盘目录、历史对话或任务记录。`,
      );
      if (!confirmed) {
        return;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await invoke<WorkspaceCatalog>('remove_workspace_project', {
          path: workspace.path,
        });
        applyWorkspaceCatalog(catalog, epoch);
      } catch (err) {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(String(err));
        }
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, workspaceLoading],
  );

  const createPipelineFromPrompt = useCallback(
    async (summary: string) => {
      const taskSummary = summary.trim();
      const workspacePath = activeWorkspace?.path;
      if (!taskSummary || !workspacePath || pipelineCreationRef.current || pipelineCreationDisabled) {
        return;
      }

      pipelineCreationRef.current = true;
      setCreatingPipeline(true);
      setPipelineError(null);
      try {
        const pipelineId = await invoke<string>('create_pipeline', {
          expectedWorkspacePath: workspacePath,
          taskSummary,
          stagesSnapshotJson: defaultStageSnapshot,
        });
        await invoke<void>('start_pipeline', { pipelineId });
        await invoke<number>('append_stage_entry', {
          pipelineId,
          stageId: 'intake',
          subagentRunId: null,
          providerId: null,
          model: null,
        });
        setDraft((current) => (current === summary ? '' : current));
        setRightCollapsed(false);
        if (activeWorkspacePathRef.current === workspacePath) {
          await refreshPipelines(workspacePath);
        }
      } catch (err) {
        const failure = String(err);
        const epoch = ++catalogRequestEpoch.current;
        try {
          const catalog = await invoke<WorkspaceCatalog>('refresh_workspace_projects');
          const applied = applyWorkspaceCatalog(catalog, epoch);
          if (applied && catalog.activePath === workspacePath) {
            setPipelineError(failure);
          }
        } catch (catalogErr) {
          if (epoch === catalogRequestEpoch.current) {
            setWorkspaceError(String(catalogErr));
            if (activeWorkspacePathRef.current === workspacePath) {
              setPipelineError(failure);
            }
          }
        }
      } finally {
        pipelineCreationRef.current = false;
        setCreatingPipeline(false);
      }
    },
    [activeWorkspace?.path, applyWorkspaceCatalog, pipelineCreationDisabled, refreshPipelines],
  );

  const statusText = useMemo(() => {
    if (error) {
      return '本地服务异常';
    }
    if (!health) {
      return '正在连接本地服务';
    }
    return `Record v${health.chat_history_user_version} · Config v${health.config_user_version} · Memory v${health.memory_index_user_version}`;
  }, [error, health]);

  return (
    <main className="h-screen overflow-hidden bg-[#f7f8fb] text-slate-900">
      <div className="flex h-full">
        <Sidebar
          collapsed={leftCollapsed}
          onToggle={() => setLeftCollapsed((value) => !value)}
          health={health}
          workspaces={workspaceCatalog?.projects ?? []}
          activeWorkspace={activeWorkspace}
          loading={workspaceLoading}
          mutation={workspaceMutation}
          interactionDisabled={workspaceInteractionDisabled}
          error={workspaceError}
          onWorkspaceAdd={() => void addWorkspace()}
          onWorkspaceRefresh={() => void refreshWorkspaces()}
          onWorkspaceSelect={(workspace) => void selectWorkspace(workspace)}
          onWorkspaceRemove={(workspace) => void removeWorkspace(workspace)}
        />

        <section className="relative flex min-w-0 flex-1 flex-col bg-white">
          <AppHeader statusText={statusText} hasError={Boolean(error)} activeWorkspace={activeWorkspace} />
          <WorkspaceWelcome rightCollapsed={rightCollapsed} onQuickAction={(prompt) => setDraft(prompt)} />
          <ChatComposer
            rightCollapsed={rightCollapsed}
            draft={draft}
            creatingPipeline={creatingPipeline}
            disabled={pipelineCreationDisabled}
            onDraftChange={setDraft}
            onSubmit={() => void createPipelineFromPrompt(draft)}
          />
        </section>

        <RightSidebar
          collapsed={rightCollapsed}
          onToggle={() => setRightCollapsed((value) => !value)}
          pipelines={pipelines}
          loading={pipelinesLoading}
          error={pipelineError}
          creatingPipeline={creatingPipeline}
          creationDisabled={pipelineCreationDisabled}
          activeWorkspace={activeWorkspace}
          onRefresh={() => activeWorkspace && void refreshPipelines(activeWorkspace.path)}
          onCreatePipeline={() => void createPipelineFromPrompt('整理当前工作区状态，并形成下一步执行计划')}
        />
      </div>
    </main>
  );
}

function Sidebar({
  collapsed,
  onToggle,
  health,
  workspaces,
  activeWorkspace,
  loading,
  mutation,
  interactionDisabled,
  error,
  onWorkspaceAdd,
  onWorkspaceRefresh,
  onWorkspaceSelect,
  onWorkspaceRemove,
}: {
  collapsed: boolean;
  onToggle: () => void;
  health: HealthStatus | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  loading: boolean;
  mutation: string | null;
  interactionDisabled: boolean;
  error: string | null;
  onWorkspaceAdd: () => void;
  onWorkspaceRefresh: () => void;
  onWorkspaceSelect: (workspace: Workspace) => void;
  onWorkspaceRemove: (workspace: Workspace) => void;
}) {
  if (collapsed) {
    return (
      <aside className="flex h-full w-[72px] shrink-0 flex-col items-center border-r border-slate-200 bg-[#f2f4f8] py-4">
        <div className="brand-mark">
          <Code2 size={18} strokeWidth={2.4} />
        </div>
        <button className="panel-toggle mt-4" onClick={onToggle} aria-label="展开左侧栏">
          <PanelLeftOpen size={18} />
        </button>
        <nav className="mt-6 flex flex-col gap-2">
          <RailButton icon={Sparkles} label="Skills" />
          <RailButton icon={Zap} label="MCP" />
          <RailButton icon={MessageSquareText} label="工作台" active />
          <RailButton icon={Folder} label="工作空间" />
          <RailButton icon={BookOpen} label="最近会话" />
        </nav>
        <div className="mt-auto h-2 w-2 rounded-full bg-emerald-500" />
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[272px] shrink-0 flex-col border-r border-slate-200 bg-[#f2f4f8]">
      <div className="flex h-[74px] shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          <div className="brand-mark">
            <Code2 size={18} strokeWidth={2.4} />
          </div>
          <span className="text-[15px] font-semibold text-slate-950">NonaCode</span>
        </div>
        <button className="panel-toggle" onClick={onToggle} aria-label="收起左侧栏">
          <PanelLeftClose size={18} />
        </button>
      </div>

      <nav className="shrink-0 space-y-1 px-3 text-[14px] text-slate-700">
        <SidebarButton icon={Sparkles} label="Skills" />
        <SidebarButton icon={Zap} label="MCP" />
        <SidebarButton icon={MessageSquareText} label="工作台" active />
      </nav>

      <div className="mt-5 flex min-h-0 flex-1 flex-col border-t border-slate-200 pt-4">
        <SectionTitle
          label="工作空间"
          count={workspaces.length}
          busy={mutation !== null}
          disabled={interactionDisabled}
          onAdd={onWorkspaceAdd}
          onRefresh={onWorkspaceRefresh}
        />
        {error ? (
          <div className="mx-3 mt-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-4 text-rose-700">
            {error}
          </div>
        ) : null}
        <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
          {loading ? (
            <div className="flex h-20 items-center justify-center text-slate-400">
              <Loader2 className="animate-spin" size={17} />
            </div>
          ) : workspaces.length === 0 ? (
            <div className="px-3 py-4 text-[12px] text-slate-500">暂无工作空间</div>
          ) : (
            workspaces.map((workspace) => {
              const isActive = workspace.path === activeWorkspace?.path;
              const isMissing = workspace.status === 'missing';
              const isMutating = mutation === workspace.path;

              return (
                <div
                  key={workspace.id}
                  className={[
                    'group flex min-h-[54px] items-center rounded-[8px] pr-1 transition focus-within:bg-white/80',
                    isActive ? 'bg-slate-200/80' : 'hover:bg-white/80',
                  ].join(' ')}
                >
                  <button
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left disabled:cursor-not-allowed"
                    onClick={() => onWorkspaceSelect(workspace)}
                    disabled={isMissing || interactionDisabled}
                    aria-pressed={isActive}
                    aria-label={`${workspace.name}${isMissing ? '（缺失）' : ''}：${workspace.path}`}
                    title={isMissing ? `目录不可用：${workspace.path}` : workspace.path}
                  >
                    {isMutating ? (
                      <Loader2 className="shrink-0 animate-spin text-slate-500" size={17} />
                    ) : isMissing ? (
                      <TriangleAlert className="shrink-0 text-amber-500" size={17} />
                    ) : (
                      <Folder
                        size={17}
                        className={[
                          'shrink-0',
                          isActive ? 'text-orange-500' : 'text-slate-500 group-hover:text-slate-700',
                        ].join(' ')}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[14px] font-medium text-slate-800">{workspace.name}</span>
                        {workspace.kind === 'history' ? (
                          <span className="shrink-0 text-[10px] text-slate-400">历史</span>
                        ) : null}
                        {isMissing ? (
                          <span className="shrink-0 text-[10px] font-medium text-amber-600">缺失</span>
                        ) : null}
                      </span>
                      <span className="block truncate text-[12px] text-slate-500">{workspace.path}</span>
                    </span>
                  </button>
                  {workspace.kind !== 'default' ? (
                    <button
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 group-hover:opacity-100 group-focus-within:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => onWorkspaceRemove(workspace)}
                      disabled={interactionDisabled}
                      title="从列表移除"
                      aria-label={`从列表移除 ${workspace.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="max-h-[142px] shrink-0 overflow-y-auto border-t border-slate-200 pt-3">
        <SectionTitle label="最近会话" count={recentThreads.length} />
        <div className="mt-1 space-y-1 px-4 pb-3">
          {recentThreads.map((thread) => (
            <button
              key={thread}
              className="block w-full truncate rounded-[6px] px-1 py-1.5 text-left text-[13px] text-slate-700 hover:text-slate-950"
            >
              {thread}
            </button>
          ))}
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-200 px-4 py-4">
        <div className="rounded-[8px] border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2 text-[12px] font-medium text-slate-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            本地索引
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            {health ? `${health.chat_history_table_count} tables · ${health.memory_entry_count} memories` : 'pending'}
          </div>
        </div>
      </div>
    </aside>
  );
}

function SidebarButton({
  icon: Icon,
  label,
  active = false,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
}) {
  return (
    <button
      className={[
        'flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-left transition',
        active ? 'bg-white font-medium text-slate-950 shadow-sm' : 'hover:bg-white/75',
      ].join(' ')}
    >
      <Icon size={17} />
      <span>{label}</span>
    </button>
  );
}

function RailButton({ icon: Icon, label, active = false }: { icon: LucideIcon; label: string; active?: boolean }) {
  return (
    <button
      className={[
        'flex h-10 w-10 items-center justify-center rounded-[10px] transition',
        active ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-950',
      ].join(' ')}
      title={label}
      aria-label={label}
    >
      <Icon size={18} />
    </button>
  );
}

function SectionTitle({
  label,
  count,
  busy = false,
  disabled = false,
  onAdd,
  onRefresh,
}: {
  label: string;
  count: number;
  busy?: boolean;
  disabled?: boolean;
  onAdd?: () => void;
  onRefresh?: () => void;
}) {
  return (
    <div className="flex h-7 items-center justify-between px-4 text-[12px] font-medium text-slate-500">
      <div className="flex min-w-0 items-center gap-2">
        <ChevronDown size={14} />
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-center gap-1">
        {onRefresh ? (
          <button
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-slate-400 hover:bg-white hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onRefresh}
            disabled={disabled}
            title="刷新工作空间"
            aria-label="刷新工作空间"
          >
            {busy ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />}
          </button>
        ) : null}
        {onAdd ? (
          <button
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-slate-400 hover:bg-white hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={onAdd}
            disabled={disabled}
            title="添加工作空间"
            aria-label="添加工作空间"
          >
            <FolderPlus size={15} />
          </button>
        ) : null}
        <span className="min-w-6 rounded-full bg-white px-2 py-0.5 text-center text-[11px] text-slate-500">
          {count}
        </span>
      </div>
    </div>
  );
}

function AppHeader({
  statusText,
  hasError,
  activeWorkspace,
}: {
  statusText: string;
  hasError: boolean;
  activeWorkspace: Workspace | null;
}) {
  return (
    <header className="flex h-[84px] shrink-0 items-center justify-between border-b border-transparent px-7">
      <div className="min-w-0 text-[13px] text-slate-500">
        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-800">NonaCode</span>
          <span>/</span>
          <span className="truncate font-medium text-slate-700">{activeWorkspace?.name ?? '加载工作空间'}</span>
        </div>
        <div
          className="mt-1 max-w-[420px] truncate text-[11px] text-slate-400"
          title={activeWorkspace?.path}
        >
          {activeWorkspace?.path ?? '正在读取本地目录清单'}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div
          className={[
            'mr-2 flex h-8 items-center gap-2 rounded-full border px-3 text-[12px]',
            hasError
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700',
          ].join(' ')}
        >
          <span className={['h-2 w-2 rounded-full', hasError ? 'bg-rose-500' : 'bg-emerald-500'].join(' ')} />
          {statusText}
        </div>
        <button className="icon-button" aria-label="搜索">
          <Search size={18} />
        </button>
        <button className="icon-button" aria-label="主题">
          <Moon size={18} />
        </button>
        <button className="icon-button" aria-label="设置">
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
}

function WorkspaceWelcome({
  rightCollapsed,
  onQuickAction,
}: {
  rightCollapsed: boolean;
  onQuickAction: (prompt: string) => void;
}) {
  return (
    <section
      className={[
        'relative flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-40 transition-[padding]',
        rightCollapsed ? '' : 'xl:pr-10',
      ].join(' ')}
    >
      <div className="watermark left-[8%] top-[12%]">E0:BE:03:5D:8E:F7, WV23627</div>
      <div className="watermark right-[13%] top-[12%]">E0:BE:03:5D:8E:F7, WV23627</div>
      <div className="watermark bottom-[13%] left-[12%]">E0:BE:03:5D:8E:F7, WV23627</div>
      <div className="watermark bottom-[49%] right-[17%]">E0:BE:03:5D:8E:F7, WV23627</div>

      <div className="flex flex-col items-center">
        <div className="hero-mark">
          <Code2 size={34} strokeWidth={2.2} />
        </div>
        <h1 className="mt-7 text-[28px] font-semibold tracking-normal text-slate-900">早上好</h1>
        <p className="mt-3 flex items-center gap-2 text-[14px] text-slate-500">
          <CircleHelp size={16} className="text-amber-500" />
          今天想从哪里开始？
        </p>
      </div>

      <div className="mt-10 grid w-full max-w-[608px] grid-cols-3 gap-3">
        {quickActions.map((action) => (
          <QuickActionButton key={action.title} action={action} onClick={() => onQuickAction(action.prompt)} />
        ))}
      </div>
    </section>
  );
}

function QuickActionButton({ action, onClick }: { action: QuickAction; onClick: () => void }) {
  const Icon = action.icon;
  const toneClass = {
    sky: 'bg-sky-100 text-sky-600',
    amber: 'bg-amber-100 text-amber-600',
    emerald: 'bg-emerald-100 text-emerald-600',
  }[action.tone];

  return (
    <button
      className="flex h-[64px] items-center gap-3 rounded-[8px] border border-slate-200 bg-white px-4 text-left shadow-sm transition hover:border-slate-300 hover:shadow-md"
      onClick={onClick}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] ${toneClass}`}>
        <Icon size={18} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-slate-800">{action.title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-slate-500">{action.subtitle}</span>
      </span>
    </button>
  );
}

function RightSidebar({
  collapsed,
  onToggle,
  pipelines,
  loading,
  error,
  creatingPipeline,
  creationDisabled,
  activeWorkspace,
  onRefresh,
  onCreatePipeline,
}: {
  collapsed: boolean;
  onToggle: () => void;
  pipelines: PipelineSummary[];
  loading: boolean;
  error: string | null;
  creatingPipeline: boolean;
  creationDisabled: boolean;
  activeWorkspace: Workspace | null;
  onRefresh: () => void;
  onCreatePipeline: () => void;
}) {
  if (collapsed) {
    return (
      <aside className="flex h-full w-[64px] shrink-0 flex-col items-center border-l border-slate-200 bg-white py-4">
        <button className="panel-toggle" onClick={onToggle} aria-label="展开右侧栏">
          <PanelRightOpen size={18} />
        </button>
        <div className="mt-6 flex flex-col gap-2">
          <PipelineRailButton count={pipelines.length} />
          {toolActions.slice(0, 4).map((tool) => (
            <RailButton key={tool.title} icon={tool.icon} label={tool.title} />
          ))}
        </div>
        <button
          className="mt-auto flex h-10 w-10 items-center justify-center rounded-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          onClick={onCreatePipeline}
          disabled={creatingPipeline || creationDisabled}
          aria-label="创建任务流水线"
        >
          <Plus size={19} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-slate-200 bg-white">
      <div className="flex h-[84px] items-center justify-between px-6">
        <button className="panel-toggle" onClick={onToggle} aria-label="收起右侧栏">
          <PanelRightClose size={18} />
        </button>
        <div className="flex items-center gap-2">
          <button
            className="icon-button"
            onClick={onRefresh}
            disabled={!activeWorkspace || loading}
            aria-label="刷新任务流水线"
          >
            <RefreshCw size={18} />
          </button>
          <button
            className="icon-button"
            onClick={onCreatePipeline}
            disabled={creatingPipeline || creationDisabled}
            aria-label="创建任务流水线"
          >
            {creatingPipeline ? <Loader2 className="animate-spin" size={18} /> : <Plus size={20} />}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="mb-5">
          <div className="flex items-center gap-2">
            <ListChecks size={18} className="text-slate-700" />
            <h2 className="text-[15px] font-semibold text-slate-900">任务流水线</h2>
            <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
              {pipelines.length}
            </span>
          </div>
          <p className="mt-1 truncate text-[12px] text-slate-500" title={activeWorkspace?.path}>
            {activeWorkspace ? `${activeWorkspace.name} 的进行中任务` : '正在加载工作空间'}
          </p>
        </div>

        {error ? (
          <div className="mb-4 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
            {error}
          </div>
        ) : null}

        <div className="space-y-2">
          {loading ? (
            <div className="flex h-[112px] items-center justify-center rounded-[8px] border border-dashed border-slate-200 text-slate-400">
              <Loader2 className="animate-spin" size={18} />
            </div>
          ) : pipelines.length > 0 ? (
            pipelines.map((pipeline) => <PipelineCard key={pipeline.pipeline_id} pipeline={pipeline} />)
          ) : (
            <EmptyPipelineState
              onCreatePipeline={onCreatePipeline}
              creatingPipeline={creatingPipeline}
              creationDisabled={creationDisabled}
            />
          )}
        </div>

        <div className="mt-7 border-t border-slate-200 pt-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-slate-800">可用工具</h3>
            <span className="text-[11px] text-slate-400">{toolActions.length}</span>
          </div>
          <div className="space-y-2">
            {toolActions.slice(0, 4).map((tool) => (
              <ToolActionButton key={tool.title} tool={tool} />
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

function PipelineRailButton({ count }: { count: number }) {
  return (
    <button
      className="relative flex h-10 w-10 items-center justify-center rounded-[10px] bg-slate-900 text-white shadow-sm"
      title="任务流水线"
      aria-label="任务流水线"
    >
      <ListChecks size={18} />
      {count > 0 ? (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-semibold text-white">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </button>
  );
}

function EmptyPipelineState({
  onCreatePipeline,
  creatingPipeline,
  creationDisabled,
}: {
  onCreatePipeline: () => void;
  creatingPipeline: boolean;
  creationDisabled: boolean;
}) {
  return (
    <div className="rounded-[8px] border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] bg-white text-slate-500 shadow-sm">
        <Activity size={19} />
      </div>
      <div className="mt-3 text-[13px] font-medium text-slate-800">暂无进行中的任务</div>
      <button
        className="mt-3 inline-flex h-8 items-center gap-2 rounded-[8px] bg-slate-900 px-3 text-[12px] font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        onClick={onCreatePipeline}
        disabled={creatingPipeline || creationDisabled}
      >
        {creatingPipeline ? <Loader2 className="animate-spin" size={14} /> : <Plus size={14} />}
        创建任务
      </button>
    </div>
  );
}

function PipelineCard({ pipeline }: { pipeline: PipelineSummary }) {
  return (
    <div className="w-full rounded-[8px] border border-slate-200 bg-white px-4 py-3 text-left">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-emerald-50 text-emerald-600">
          {pipeline.pipeline_status === 'running' ? <Activity size={17} /> : <Clock3 size={17} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-slate-900">{pipeline.task_summary}</span>
          <span className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
            <PipelineStatusPill status={pipeline.pipeline_status} />
            <span className="truncate">{stageLabel(pipeline.last_stage_id)}</span>
          </span>
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-500">
        <div className="rounded-[6px] bg-slate-50 px-2 py-1.5">
          <span className="block text-slate-400">阶段数</span>
          <span className="font-medium text-slate-700">{pipeline.entry_count}</span>
        </div>
        <div className="rounded-[6px] bg-slate-50 px-2 py-1.5">
          <span className="block text-slate-400">开始时间</span>
          <span className="font-medium text-slate-700">{formatPipelineTime(pipeline.created_at)}</span>
        </div>
      </div>
      <div className="mt-2 truncate text-[11px] text-slate-400">{pipeline.cwd}</div>
    </div>
  );
}

function PipelineStatusPill({ status }: { status: string }) {
  const running = status === 'running';
  const dispatched = status === 'dispatched';
  const Icon = running ? Activity : dispatched ? Clock3 : CheckCircle2;

  return (
    <span
      className={[
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium',
        running
          ? 'bg-emerald-50 text-emerald-700'
          : dispatched
            ? 'bg-sky-50 text-sky-700'
            : 'bg-slate-100 text-slate-600',
      ].join(' ')}
    >
      <Icon size={12} />
      {statusLabel(status)}
    </span>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    created: '已创建',
    dispatched: '已派发',
    running: '运行中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
  };

  return labels[status] ?? status;
}

function stageLabel(stageId: string | null) {
  if (!stageId) {
    return '等待阶段';
  }

  const labels: Record<string, string> = {
    intake: '需求整理',
    design: '方案设计',
    coding: '编码实现',
    review: '质量检查',
  };

  return labels[stageId] ?? stageId;
}

function formatPipelineTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }

  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ToolActionButton({ tool }: { tool: ToolAction }) {
  const Icon = tool.icon;

  return (
    <button className="flex h-[62px] w-full items-center gap-4 rounded-[8px] border border-slate-200 bg-white px-4 text-left transition hover:border-slate-300 hover:bg-slate-50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-slate-100 text-slate-600">
        <Icon size={19} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-medium text-slate-800">{tool.title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-slate-500">{tool.subtitle}</span>
      </span>
    </button>
  );
}

function ChatComposer({
  rightCollapsed,
  draft,
  creatingPipeline,
  disabled,
  onDraftChange,
  onSubmit,
}: {
  rightCollapsed: boolean;
  draft: string;
  creatingPipeline: boolean;
  disabled: boolean;
  onDraftChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const canSubmit = draft.trim().length > 0 && !creatingPipeline && !disabled;

  return (
    <div
      className={[
        'pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-8 pb-7',
        rightCollapsed ? '' : 'xl:pr-10',
      ].join(' ')}
    >
      <div className="pointer-events-auto w-full max-w-[768px] rounded-[20px] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.12)]">
        <textarea
          className="h-[86px] w-full resize-none rounded-t-[20px] border-0 bg-transparent px-4 py-4 text-[14px] leading-6 text-slate-800 outline-none placeholder:text-slate-400"
          placeholder={disabled ? '请先选择可用的工作空间' : '输入任务，@ 引用文件，$ 引用 Skills'}
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          disabled={disabled || creatingPipeline}
        />
        <div className="flex h-12 items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <button className="composer-icon" aria-label="添加附件">
              <Paperclip size={17} />
            </button>
            <button className="composer-icon" aria-label="想法">
              <Lightbulb size={17} />
            </button>
            <button className="composer-icon" aria-label="联网">
              <Sparkles size={17} />
            </button>
            <button className="ml-1 flex h-8 items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-medium text-emerald-700">
              <Hammer size={14} />
              master
            </button>
          </div>
          <button
            className={[
              'flex h-8 w-8 items-center justify-center rounded-full transition',
              canSubmit
                ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                : 'cursor-not-allowed bg-slate-100 text-slate-400',
            ].join(' ')}
            onClick={onSubmit}
            disabled={!canSubmit}
            aria-label="创建任务流水线"
          >
            {creatingPipeline ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
