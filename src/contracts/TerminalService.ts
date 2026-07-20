import type {
  CloseTerminalSessionInput,
  CreateTerminalSessionInput,
  LoadTerminalSessionsInput,
  ResizeTerminalSessionInput,
  StopTerminalSessionInput,
  SubmitTerminalInputInput,
  TerminalCapabilities,
  TerminalWorkspaceSnapshot,
} from '../domain/terminalJobs';

export interface TerminalService {
  getCapabilities(): TerminalCapabilities;
  loadSessions(input: LoadTerminalSessionsInput): Promise<TerminalWorkspaceSnapshot>;
  createSession(input: CreateTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  submitInput(input: SubmitTerminalInputInput): Promise<TerminalWorkspaceSnapshot>;
  resizeSession(input: ResizeTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  stopSession(input: StopTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  closeSession(input: CloseTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
}
