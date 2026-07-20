import type { BackgroundJobService } from '../contracts/BackgroundJobService';
import type { TerminalService } from '../contracts/TerminalService';
import type {
  BackgroundJobCapabilities,
  BackgroundJobMutationInput,
  BackgroundJobWorkspaceSnapshot,
  CloseTerminalSessionInput,
  CreateTerminalSessionInput,
  LoadBackgroundJobsInput,
  LoadTerminalSessionsInput,
  ResizeTerminalSessionInput,
  StartBackgroundJobInput,
  StopBackgroundJobInput,
  StopTerminalSessionInput,
  SubmitTerminalInputInput,
  TerminalCapabilities,
  TerminalMutationInput,
  TerminalWorkspaceSnapshot,
} from '../domain/terminalJobs';
import {
  backgroundJobCapabilities,
  backgroundJobLoadInputValidationError,
  backgroundJobMutationValidationError,
  cloneBackgroundJobMutationInput,
  cloneTerminalMutationInput,
  terminalCapabilities,
  terminalLoadInputValidationError,
  terminalMutationValidationError,
} from '../domain/terminalJobs';
import { MockTerminalJobsStore } from '../mocks/MockTerminalJobsStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockTerminalJobsService implements TerminalService, BackgroundJobService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockTerminalJobsStore,
  ) {}

  getCapabilities(): TerminalCapabilities & BackgroundJobCapabilities {
    return { ...terminalCapabilities, ...backgroundJobCapabilities };
  }

  async loadSessions(input: LoadTerminalSessionsInput): Promise<TerminalWorkspaceSnapshot> {
    const inputError = terminalLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    await this.prepare('terminal.load', 45);
    this.store.assertGeneration(generation);
    return this.store.readTerminal(detachedInput.workspacePath);
  }

  async createSession(input: CreateTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    const detachedInput = this.terminalMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('terminal.create-session', 70);
    this.store.assertGeneration(generation);
    return this.store.createSession(
      detachedInput,
      this.runtime.nextId('terminal-session'),
      this.runtime.isoNow(),
    );
  }

  async submitInput(input: SubmitTerminalInputInput): Promise<TerminalWorkspaceSnapshot> {
    const detachedInput = this.terminalMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('terminal.submit-input', 70);
    this.store.assertGeneration(generation);
    return this.store.submitInput(detachedInput, this.runtime.isoNow());
  }

  async resizeSession(input: ResizeTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    const detachedInput = this.terminalMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('terminal.resize-session', 55);
    this.store.assertGeneration(generation);
    return this.store.resizeSession(detachedInput, this.runtime.isoNow());
  }

  async stopSession(input: StopTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    const detachedInput = this.terminalMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('terminal.stop-session', 70);
    this.store.assertGeneration(generation);
    return this.store.stopSession(detachedInput, this.runtime.isoNow());
  }

  async closeSession(input: CloseTerminalSessionInput): Promise<TerminalWorkspaceSnapshot> {
    const detachedInput = this.terminalMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('terminal.close-session', 55);
    this.store.assertGeneration(generation);
    return this.store.closeSession(detachedInput);
  }

  async loadJobs(input: LoadBackgroundJobsInput): Promise<BackgroundJobWorkspaceSnapshot> {
    const inputError = backgroundJobLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    await this.prepare('background-jobs.load', 45);
    this.store.assertGeneration(generation);
    return this.store.readJobs(detachedInput.workspacePath);
  }

  async startJob(input: StartBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot> {
    const detachedInput = this.jobMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('background-jobs.start-job', 70);
    this.store.assertGeneration(generation);
    return this.store.startJob(
      detachedInput,
      this.runtime.nextId('background-job'),
      this.runtime.isoNow(),
    );
  }

  async stopJob(input: StopBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot> {
    const detachedInput = this.jobMutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('background-jobs.stop-job', 70);
    this.store.assertGeneration(generation);
    return this.store.stopJob(detachedInput, this.runtime.isoNow());
  }

  reset(): void {
    this.store.reset();
  }

  private terminalMutation<T extends TerminalMutationInput>(input: T): T {
    const inputError = terminalMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return cloneTerminalMutationInput(input);
  }

  private jobMutation<T extends BackgroundJobMutationInput>(input: T): T {
    const inputError = backgroundJobMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return cloneBackgroundJobMutationInput(input);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
