import type { ConfirmPort } from '../contracts/PlatformPort';
import type {
  HookId,
  HookSnapshot,
  SystemToolPermission,
  SystemToolSettingsSnapshot,
  SystemToolId,
} from '../domain/systemTools';

export type SystemToolsPanel = 'permissions' | 'hooks';

export interface SystemToolsState {
  viewResetVersion: number;
  systemToolsSnapshot: SystemToolSettingsSnapshot | null;
  hooksSnapshot: HookSnapshot | null;
  systemToolsLoading: boolean;
  systemToolsError: string | null;
  showingRetainedSystemTools: boolean;
  systemToolsMutationPending: boolean;
  systemToolsMutationError: string | null;
  systemToolsMutationRetryAvailable: boolean;
  hooksLoading: boolean;
  hooksError: string | null;
  showingRetainedHooks: boolean;
  hooksMutationPending: boolean;
  hooksMutationError: string | null;
  hooksMutationRetryAvailable: boolean;
  feedback: string | null;
  refreshSystemTools: () => Promise<boolean>;
  refreshHooks: () => Promise<boolean>;
  setPermission: (toolId: SystemToolId, permission: SystemToolPermission) => Promise<boolean>;
  setHookEnabled: (hookId: HookId, enabled: boolean) => Promise<boolean>;
  resetSystemTools: () => Promise<boolean>;
  resetHooks: () => Promise<boolean>;
  retrySystemToolsMutation: () => void;
  retryHooksMutation: () => void;
  clearFeedback: () => void;
  cancelVisibleWork: () => void;
}

export type { ConfirmPort };
