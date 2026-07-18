import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CircleHelp, Code2, Sparkles, Zap } from 'lucide-react';
import type { AppServices } from './createAppServices';
import type { HealthStatus } from '../domain/health';
import type { PipelineSummary } from '../domain/pipeline';
import type { QuickAction, RecentThread, ToolAction } from '../domain/capability';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import { Sidebar } from '../components/Sidebar';
import { AppHeader } from '../components/AppHeader';
import { WorkspaceWelcome } from '../components/WorkspaceWelcome';
import { ChatComposer } from '../components/ChatComposer';
import { RightSidebar } from '../components/RightSidebar';
import { PipelineController } from '../features/pipeline/PipelineController';

export type AppView = 'workbench' | 'skills' | 'mcp';

export interface FeatureSlot {
  view: AppView;
  label: string;
  icon: LucideIcon;
  render: () => React.ReactNode;
}

export function AppShell({ services }: { services: AppServices }) {
  const [activeView, setActiveView] = useState<AppView>('workbench');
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
  const [quickActions, setQuickActions] = useState<QuickAction[]>([]);
  const [toolActions, setToolActions] = useState<ToolAction[]>([]);
  const [recentThreads, setRecentThreads] = useState<RecentThread[]>([]);
  const [pipelineQuickPrompt, setPipelineQuickPrompt] = useState('');
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const catalogRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const workspaceOperationRef = useRef(false);
  const pipelineCreationRef = useRef(false);
  const pipelineController = useMemo(() => new PipelineController(services.pipeline), [services.pipeline]);

  const activeWorkspace = useMemo(
    () =>
      workspaceCatalog?.projects.find((workspace) => workspace.path === workspaceCatalog.activePath) ?? null,
    [workspaceCatalog],
  );
  const workspaceReady = activeWorkspace?.status === 'available';
  const workspaceInteractionDisabled = workspaceLoading || workspaceMutation !== null || creatingPipeline;
  const pipelineCreationDisabled = workspaceLoading || !workspaceReady || workspaceMutation !== null;

  useEffect(() => {
    services.health
      .check()
      .then((status) => {
        setHealth(status);
        setError(null);
      })
      .catch((err) => setError(String(err)));
  }, [services.health]);

  useEffect(() => {
    services.capability.getQuickActions().then(setQuickActions).catch(() => {});
    services.capability.getToolActions().then(setToolActions).catch(() => {});
    services.capability.getRecentThreads().then(setRecentThreads).catch(() => {});
    services.capability.getPipelineQuickPrompt().then((p) => setPipelineQuickPrompt(p.prompt)).catch(() => {});
  }, [services.capability]);

  const applyWorkspaceCatalog = useCallback((catalog: WorkspaceCatalog, epoch: number) => {
    if (epoch !== catalogRequestEpoch.current) {
      return false;
    }

    const nextActive = catalog.projects.find((workspace) => workspace.path === catalog.activePath) ?? null;
    pipelineController.setActiveWorkspacePath(nextActive?.path ?? null);
    activeWorkspacePathRef.current = nextActive?.path ?? null;
    setPipelines([]);
    setPipelineError(null);
    setPipelinesLoading(nextActive?.status === 'available');
    setWorkspaceCatalog(catalog);
    setWorkspaceError(null);
    return true;
  }, [pipelineController]);

  useEffect(() => {
    const epoch = ++catalogRequestEpoch.current;
    services.workspace
      .list()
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
  }, [applyWorkspaceCatalog, services.workspace]);

  useEffect(() => {
    activeWorkspacePathRef.current = activeWorkspace?.path ?? null;
  }, [activeWorkspace?.path]);

  const refreshPipelines = useCallback(async (cwd: string) => {
    let completedCurrentRequest = false;
    setPipelinesLoading(true);
    try {
      const result = await pipelineController.refresh(cwd);
      if (result === null) {
        return;
      }
      completedCurrentRequest = true;
      setPipelines(result);
      setPipelineError(null);
    } catch (err) {
      completedCurrentRequest = true;
      setPipelines([]);
      setPipelineError(String(err));
    } finally {
      if (completedCurrentRequest && activeWorkspacePathRef.current === cwd) {
        setPipelinesLoading(false);
      }
    }
  }, [pipelineController]);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      pipelineController.setActiveWorkspacePath(null);
      setPipelines([]);
      setPipelineError(null);
      setPipelinesLoading(false);
      return;
    }
    void refreshPipelines(activeWorkspace.path);
  }, [activeWorkspace, pipelineController, refreshPipelines]);

  const addWorkspace = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__add__');
    setWorkspaceError(null);
    try {
      const selectedPath = await services.platform.directory.pickDirectory('添加工作空间');
      if (!selectedPath) {
        return;
      }
      const catalog = await services.workspace.add(selectedPath);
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
  }, [applyWorkspaceCatalog, services.workspace, workspaceLoading]);

  const refreshWorkspaces = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__refresh__');
    setWorkspaceError(null);
    try {
      const catalog = await services.workspace.refresh();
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
  }, [applyWorkspaceCatalog, services.workspace, workspaceLoading]);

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
        const catalog = await services.workspace.setActive(workspace.path);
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
    [applyWorkspaceCatalog, services.workspace, workspaceCatalog?.activePath, workspaceLoading],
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
      const confirmed = await services.platform.confirm.confirm(
        `从列表移除"${workspace.name}"？\n\n不会删除磁盘目录、历史对话或任务记录。`,
      );
      if (!confirmed) {
        return;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await services.workspace.remove(workspace.path);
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
    [applyWorkspaceCatalog, services.workspace, workspaceLoading],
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
        await pipelineController.create({ cwd: workspacePath, taskSummary });
        setDraft((current) => (current === summary ? '' : current));
        setRightCollapsed(false);
        if (activeWorkspacePathRef.current === workspacePath) {
          await refreshPipelines(workspacePath);
        }
      } catch (err) {
        const failure = String(err);
        const epoch = ++catalogRequestEpoch.current;
        try {
          const catalog = await services.workspace.refresh();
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
    [
      activeWorkspace?.path,
      applyWorkspaceCatalog,
      pipelineCreationDisabled,
      pipelineController,
      refreshPipelines,
      services.workspace,
    ],
  );

  const statusText = useMemo(() => {
    if (error) {
      return '本地服务异常';
    }
    if (!health) {
      return '正在连接本地服务';
    }
    return `Record v${health.chatHistoryUserVersion} · Config v${health.configUserVersion} · Memory v${health.memoryIndexUserVersion}`;
  }, [error, health]);

  const notification = workspaceError ?? pipelineError ?? error;
  const onDismissNotification = useCallback(() => {
    if (workspaceError) setWorkspaceError(null);
    if (pipelineError) setPipelineError(null);
    if (error) setError(null);
  }, [workspaceError, pipelineError, error]);

  return (
    <main className="h-screen overflow-hidden bg-[#f7f8fb] text-slate-900">
      <div className="flex h-full">
        <Sidebar
          collapsed={leftCollapsed}
          onToggle={() => setLeftCollapsed((value) => !value)}
          activeView={activeView}
          onNavigate={setActiveView}
          health={health}
          recentThreads={recentThreads}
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

          {notification ? (
            <div className="mx-7 mt-1 flex items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
              <span className="flex-1">{notification}</span>
              <button
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-rose-100"
                onClick={onDismissNotification}
                aria-label="关闭通知"
              >
                ✕
              </button>
            </div>
          ) : null}

          {activeView === 'workbench' ? (
            <>
              <WorkspaceWelcome rightCollapsed={rightCollapsed} quickActions={quickActions} onQuickAction={(prompt) => setDraft(prompt)} />
              <ChatComposer
                rightCollapsed={rightCollapsed}
                draft={draft}
                creatingPipeline={creatingPipeline}
                disabled={pipelineCreationDisabled}
                onDraftChange={setDraft}
                onSubmit={() => void createPipelineFromPrompt(draft)}
              />
            </>
          ) : (
            <PlaceholderView view={activeView} />
          )}
        </section>

        {activeView === 'workbench' ? (
          <RightSidebar
            collapsed={rightCollapsed}
            onToggle={() => setRightCollapsed((value) => !value)}
            pipelines={pipelines}
            loading={pipelinesLoading}
            error={pipelineError}
            creatingPipeline={creatingPipeline}
            creationDisabled={pipelineCreationDisabled}
            activeWorkspace={activeWorkspace}
            toolActions={toolActions}
            onRefresh={() => activeWorkspace && void refreshPipelines(activeWorkspace.path)}
            onCreatePipeline={() => void createPipelineFromPrompt(pipelineQuickPrompt)}
          />
        ) : null}
      </div>
    </main>
  );
}

function PlaceholderView({ view }: { view: Exclude<AppView, 'workbench'> }) {
  const config = {
    skills: { icon: Sparkles, label: 'Skills' },
    mcp: { icon: Zap, label: 'MCP' },
  }[view];
  const Icon = config.icon;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-40">
      <div className="flex flex-col items-center">
        <div className="hero-mark">
          <Icon size={34} strokeWidth={2.2} />
        </div>
        <h1 className="mt-7 text-[20px] font-semibold text-slate-900">{config.label}</h1>
        <p className="mt-3 flex items-center gap-2 text-[14px] text-slate-500">
          <CircleHelp size={16} className="text-amber-500" />
          即将上线
        </p>
      </div>
    </div>
  );
}
