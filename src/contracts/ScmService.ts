import type {
  DiscardGitChangeInput,
  GitHistoryInput,
  GitHistorySnapshot,
  GitRemoteOpInput,
  GitRemoteOpResult,
  ScmCapabilities,
  ScmScopeInput,
  ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';

export interface ScmService {
  readonly capabilities: ScmCapabilities;
  load(input: ScmScopeInput): Promise<ScmWorkspaceSnapshot>;
  history(input: GitHistoryInput): Promise<GitHistorySnapshot>;
  discardChange(input: DiscardGitChangeInput): Promise<void>;
  pullRemote(input: GitRemoteOpInput): Promise<GitRemoteOpResult>;
  pushRemote(input: GitRemoteOpInput): Promise<GitRemoteOpResult>;
}
