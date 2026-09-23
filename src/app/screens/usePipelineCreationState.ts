import { useCallback } from 'react';
import type { MutableRefObject } from 'react';
import type { ToolDockAction } from '../../domain/toolDock';
import type { Workspace, WorkspaceCatalog } from '../../domain/workspace';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * Pipeline creation: the one flow that crosses the workbench, the workspace catalog and the
 * tool dock, plus the in-flight window it holds open across its own recovery.
 *
 * The cluster the plan calls P is a single handler, and it is not a leaf: the round-trip itself
 * belongs to `usePipelineState`, but this flow owns what happens around it. It takes the
 * creation window before it starts and releases it in a `finally`, it opens the tool dock on
 * success, it re-reads the pipeline list only if the workspace has not moved underneath it, and
 * on failure it refreshes the workspace catalog before reporting the failure - so the
 * notification the user sees is always about a catalog that is already up to date. That
 * sequencing is the module's contract, and it is why the flow could not simply live inside
 * `usePipelineState`: it drives the catalog applier of another module.
 *
 * The seam falls at the handler's own position in the shell, and it is cheap because P owns no
 * state, no ref and no effect. Everything it reads is injected: the two refs the shell holds
 * (`catalogRequestEpoch`, `activeWorkspacePathRef`), the derived disabled flag, the workspace
 * error setter, and the `applyWorkspaceCatalog` handle that cluster W returns. The hook is
 * called exactly where the `useCallback` used to be declared, so no effect registration moves -
 * P has no effect to move - and the hook sequence the fiber sees is unchanged: this module
 * contributes one `useCallback`, the same single hook the shell registered at that position.
 *
 * P's edge to W is the reason the plan forbids extracting P before W, and it is a one-way
 * dependency that the current shape keeps clean: P consumes `applyWorkspaceCatalog` and the
 * `catalogRequestEpoch` object from outside, and W never learns that P exists. P bumps the
 * shared epoch before its recovery refresh so that a catalog read already in flight cannot land
 * after this one, and it checks the epoch again in the inner catch - both are the same
 * supersede protocol W documents, applied from the other side.
 *
 * The injected handles are passed whole (`pipelineScreen`, `toolDock`, `services`) rather than
 * as the single member each one contributes, and the refs are injected rather than owned. That
 * is what keeps the dependency array below literally identical to the shell's, and therefore
 * keeps `createPipelineFromPrompt`'s identity profile unchanged: it still changes only when the
 * active workspace path, the applier, the disabled flag, the pipeline handle, the workspace
 * service, the translator or the dock dispatcher changes. `createPipelineFromPrompt` is itself a
 * dependency of the shell's `rightSidebarState` memo, so a callback with a wider identity would
 * rebuild the whole right-sidebar state on every render.
 */
export interface PipelineCreationStateInput {
  /** The workspace the flow creates in; only its path is read, and only at call time. */
  activeWorkspace: Workspace | null;
  /** W <-> P: the applier whose supersede epoch this flow shares. */
  applyWorkspaceCatalog: (catalog: WorkspaceCatalog, epoch: number) => boolean;
  /** The shell's derived guard: no creation while loading, mutating or without a usable workspace. */
  pipelineCreationDisabled: boolean;
  /** The pipeline handle, passed whole so the dependency array below stays identical. */
  pipelineScreen: {
    creation: {
      ref: MutableRefObject<boolean>;
      begin: () => void;
      end: () => void;
      request: (workspacePath: string, taskSummary: string) => Promise<unknown>;
    };
    refresh: (cwd: string) => Promise<void>;
    setError: (message: string | null) => void;
  };
  services: AppServices;
  t: Translate;
  /** The dock handle, passed whole for the same reason as `pipelineScreen`. */
  toolDock: { dispatch: (action: ToolDockAction) => void };
  /** The shell's supersede token for workspace catalog reads. */
  catalogRequestEpoch: MutableRefObject<number>;
  /** The shell's decoded workspace path; the refresh after a creation races against it. */
  activeWorkspacePathRef: MutableRefObject<string | null>;
  setWorkspaceError: (message: string | null) => void;
}

export interface PipelineCreationState {
  /** Creates a pipeline from a prompt, opening the dock on success and repairing the catalog on failure. */
  createPipelineFromPrompt: (summary: string) => Promise<void>;
}

export function usePipelineCreationState({
  activeWorkspace,
  applyWorkspaceCatalog,
  pipelineCreationDisabled,
  pipelineScreen,
  services,
  t,
  toolDock,
  catalogRequestEpoch,
  activeWorkspacePathRef,
  setWorkspaceError,
}: PipelineCreationStateInput): PipelineCreationState {
  const createPipelineFromPrompt = useCallback(
    async (summary: string) => {
      const taskSummary = summary.trim();
      const workspacePath = activeWorkspace?.path;
      if (!taskSummary || !workspacePath || pipelineScreen.creation.ref.current || pipelineCreationDisabled) {
        return;
      }

      pipelineScreen.creation.begin();
      try {
        await pipelineScreen.creation.request(workspacePath, taskSummary);
        toolDock.dispatch({ type: 'set-collapsed', collapsed: false });
        if (activeWorkspacePathRef.current === workspacePath) {
          await pipelineScreen.refresh(workspacePath);
        }
      } catch {
        const failure = t('shell.error.pipelineCreate');
        const epoch = ++catalogRequestEpoch.current;
        try {
          const catalog = await services.workspace.refresh();
          const applied = applyWorkspaceCatalog(catalog, epoch);
          if (applied && catalog.activePath === workspacePath) {
            pipelineScreen.setError(failure);
          }
        } catch {
          if (epoch === catalogRequestEpoch.current) {
            setWorkspaceError(t('shell.error.workspaceRefresh'));
            if (activeWorkspacePathRef.current === workspacePath) {
              pipelineScreen.setError(failure);
            }
          }
        }
      } finally {
        pipelineScreen.creation.end();
      }
    },
    [
      activeWorkspace?.path,
      applyWorkspaceCatalog,
      pipelineCreationDisabled,
      pipelineScreen.creation,
      pipelineScreen.refresh,
      pipelineScreen.setError,
      services.workspace,
      t,
      toolDock.dispatch,
    ],
  );

  return {
    createPipelineFromPrompt,
  };
}
