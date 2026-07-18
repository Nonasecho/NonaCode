import type { ConfirmPort, DirectoryPort, PlatformPort } from '../contracts/PlatformPort';

export interface MockPlatformPortOptions {
  directoryPath: string | null;
  confirmResult: boolean;
}

const DEFAULT_OPTIONS: MockPlatformPortOptions = {
  directoryPath: null,
  confirmResult: true,
};

class MockDirectoryPort implements DirectoryPort {
  constructor(private readonly getPath: () => string | null) {}

  async pickDirectory(_title: string): Promise<string | null> {
    return this.getPath();
  }
}

class MockConfirmPort implements ConfirmPort {
  constructor(private readonly getResult: () => boolean) {}

  async confirm(_message: string): Promise<boolean> {
    return this.getResult();
  }
}

export class MockPlatformPort implements PlatformPort {
  private options: MockPlatformPortOptions;

  constructor(options: Partial<MockPlatformPortOptions> = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  directory = new MockDirectoryPort(() => this.options.directoryPath);
  confirm = new MockConfirmPort(() => this.options.confirmResult);

  configure(patch: Partial<MockPlatformPortOptions>): void {
    this.options = { ...this.options, ...patch };
  }

  reset(): void {
    this.options = { ...DEFAULT_OPTIONS };
  }
}
