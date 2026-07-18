export interface ScenarioRuntimeOptions {
  epoch: number;
  idSeed: number;
  delayMs: number;
}

export interface ScenarioRuntimeLike {
  now(): number;
  isoNow(): string;
  nextId(prefix: string): string;
  delay(ms?: number): Promise<void>;
  reset(): void;
  step(ms: number): void;
  injectError(operation: string, error: Error): void;
  clearError(operation: string): void;
  maybeThrow(operation: string): void;
  logEvent(event: string): void;
  getEvents(): readonly string[];
}

const DEFAULT_OPTIONS: ScenarioRuntimeOptions = {
  epoch: new Date('2026-07-18T00:00:00.000Z').getTime(),
  idSeed: 0,
  delayMs: 50,
};

export class ScenarioRuntime implements ScenarioRuntimeLike {
  private clock: number;
  private idCounter: number;
  private readonly defaultDelayMs: number;
  private readonly errorMap = new Map<string, Error>();
  private readonly events: string[] = [];

  constructor(options: Partial<ScenarioRuntimeOptions> = {}) {
    const merged = { ...DEFAULT_OPTIONS, ...options };
    this.clock = merged.epoch;
    this.idCounter = merged.idSeed;
    this.defaultDelayMs = merged.delayMs;
  }

  now(): number {
    return this.clock;
  }

  isoNow(): string {
    return new Date(this.clock).toISOString();
  }

  nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}-${this.idCounter}`;
  }

  async delay(ms: number = this.defaultDelayMs): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  reset(): void {
    const defaults = { ...DEFAULT_OPTIONS };
    this.clock = defaults.epoch;
    this.idCounter = defaults.idSeed;
    this.errorMap.clear();
    this.events.length = 0;
  }

  step(ms: number): void {
    this.clock += ms;
  }

  injectError(operation: string, error: Error): void {
    this.errorMap.set(operation, error);
  }

  clearError(operation: string): void {
    this.errorMap.delete(operation);
  }

  maybeThrow(operation: string): void {
    const error = this.errorMap.get(operation);
    if (error) throw error;
  }

  logEvent(event: string): void {
    this.events.push(event);
  }

  getEvents(): readonly string[] {
    return [...this.events];
  }
}
