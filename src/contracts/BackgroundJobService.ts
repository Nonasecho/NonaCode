import type {
  BackgroundJobCapabilities,
  BackgroundJobWorkspaceSnapshot,
  LoadBackgroundJobsInput,
  StartBackgroundJobInput,
  StopBackgroundJobInput,
} from '../domain/terminalJobs';

export interface BackgroundJobService {
  getCapabilities(): BackgroundJobCapabilities;
  loadJobs(input: LoadBackgroundJobsInput): Promise<BackgroundJobWorkspaceSnapshot>;
  startJob(input: StartBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot>;
  stopJob(input: StopBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot>;
}
