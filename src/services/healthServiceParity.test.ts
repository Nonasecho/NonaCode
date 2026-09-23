import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthStatus } from '../domain/health';
import type { HealthStatusIpcDto } from '../adapters/tauri/ipc/health';
import { mapHealthStatusIpc } from '../adapters/tauri/mappers/healthMapper';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { healthFixture } from '../mocks/fixtures/healthFixture';
import { MockHealthService } from './MockHealthService';
import { TauriHealthService } from './TauriHealthService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

type RuntimeStub = ScenarioRuntimeLike & {
  logEvent: ReturnType<typeof vi.fn>;
  maybeThrow: ReturnType<typeof vi.fn>;
  delay: ReturnType<typeof vi.fn>;
};

function createRuntime(): RuntimeStub {
  const stub = {
    logEvent: vi.fn(),
    maybeThrow: vi.fn(),
    delay: vi.fn(async () => undefined),
  };
  return stub as unknown as RuntimeStub;
}

/**
 * The raw IPC shape the Rust `health_check` command returns, derived from a domain
 * value. Kept local on purpose: if the domain type or the mapper gains a field, the
 * production mapper rejects this payload and the parity test fails — that drift is
 * exactly what this guard exists to catch.
 */
function toHealthStatusIpcDto(status: HealthStatus): HealthStatusIpcDto {
  return {
    app: status.app,
    data_dir: status.dataDir,
    chat_history_db: status.chatHistoryDb,
    config_db: status.configDb,
    memory_index_db: status.memoryIndexDb,
    memory_root: status.memoryRoot,
    memory_global_dir: status.memoryGlobalDir,
    memory_projects_dir: status.memoryProjectsDir,
    ledger_db: status.ledgerDb,
    chat_history_user_version: status.chatHistoryUserVersion,
    config_user_version: status.configUserVersion,
    memory_index_user_version: status.memoryIndexUserVersion,
    chat_history_table_count: status.chatHistoryTableCount,
    memory_entry_count: status.memoryEntryCount,
    memory_limits: {
      max_body_bytes: status.memoryLimits.maxBodyBytes,
      max_daily_body_bytes: status.memoryLimits.maxDailyBodyBytes,
      daily_near_limit_bytes: status.memoryLimits.dailyNearLimitBytes,
      max_scope_entries: status.memoryLimits.maxScopeEntries,
      default_daily_retention_days: status.memoryLimits.defaultDailyRetentionDays,
      recent_days_limit: status.memoryLimits.recentDaysLimit,
    },
  };
}

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

describe('HealthService: the mock and the Tauri adapter agree on the contract', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('the mock returns the fixture and reports its scenario event', async () => {
    const runtime = createRuntime();
    const status = await new MockHealthService(runtime).check();

    expect(status).toEqual(healthFixture);
    expect(runtime.logEvent).toHaveBeenCalledWith('health.check');
    expect(runtime.maybeThrow).toHaveBeenCalledWith('health.check');
  });

  it('the mock fixture is a valid input for the real mapping contract (round trip)', () => {
    // Turning the mock's own value into the raw IPC shape and running it through the
    // production mapper proves the fixture still satisfies every field expectation the
    // adapter enforces. A renamed or added field on either side breaks this.
    expect(mapHealthStatusIpc(toHealthStatusIpcDto(healthFixture))).toEqual(healthFixture);
  });

  it('both implementations expose exactly the same shape', async () => {
    const fromMock = await new MockHealthService(createRuntime()).check();
    invokeMock.mockResolvedValue(toHealthStatusIpcDto(healthFixture));
    const fromTauri = await new TauriHealthService().check();

    expect(sortedKeys(fromTauri)).toEqual(sortedKeys(fromMock));
    expect(sortedKeys(fromTauri.memoryLimits)).toEqual(sortedKeys(fromMock.memoryLimits));
    expect(Object.keys(fromTauri.memoryLimits)).toHaveLength(6);
  });

  it('the Tauri adapter maps the raw payload onto the domain shape', async () => {
    invokeMock.mockResolvedValue(toHealthStatusIpcDto(healthFixture));

    await expect(new TauriHealthService().check()).resolves.toEqual(healthFixture);
    expect(invokeMock).toHaveBeenCalledWith('health_check');
  });

  it('a failed IPC call surfaces as an error from the adapter', async () => {
    invokeMock.mockRejectedValue(new Error('ipc down'));

    await expect(new TauriHealthService().check()).rejects.toThrow();
  });

  it('a failing mock scenario surfaces its authored error', async () => {
    const runtime = createRuntime();
    runtime.maybeThrow.mockImplementation(() => {
      throw new Error('authored scenario failure');
    });

    await expect(new MockHealthService(runtime).check()).rejects.toThrow('authored scenario failure');
  });
});
