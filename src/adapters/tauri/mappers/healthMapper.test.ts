import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import { createHealthPayload } from '../../../test/tauriPayloadFixtures';
import { mapHealthStatusIpc } from './healthMapper';

describe('mapHealthStatusIpc', () => {
  it('maps the complete snake_case payload to a camelCase domain model', () => {
    expect(mapHealthStatusIpc(createHealthPayload())).toEqual({
      app: 'NonaCode',
      dataDir: 'C:/data',
      chatHistoryDb: 'ok',
      configDb: 'ok',
      memoryIndexDb: 'ok',
      memoryRoot: 'C:/memory',
      memoryGlobalDir: 'C:/memory/global',
      memoryProjectsDir: 'C:/memory/projects',
      ledgerDb: 'ok',
      chatHistoryUserVersion: 1,
      configUserVersion: 2,
      memoryIndexUserVersion: 3,
      chatHistoryTableCount: 4,
      memoryEntryCount: 5,
      memoryLimits: {
        maxBodyBytes: 10,
        maxDailyBodyBytes: 20,
        dailyNearLimitBytes: 18,
        maxScopeEntries: 30,
        defaultDailyRetentionDays: 40,
        recentDaysLimit: 7,
      },
    });
  });

  it('rejects invalid nested fields as IPC errors', () => {
    const validHealthPayload = createHealthPayload();
    const invalidPayload = {
      ...validHealthPayload,
      memory_limits: { ...validHealthPayload.memory_limits, max_body_bytes: '10' },
    };

    expectIpcMapperError(() => mapHealthStatusIpc(invalidPayload), {
      context: { context: 'health_check.memory_limits', field: 'max_body_bytes' },
    });
  });

  it.each([
    [null, { context: 'health_check', field: 'payload' }],
    [{ ...createHealthPayload(), memory_limits: [] }, { context: 'health_check.memory_limits', field: 'payload' }],
    [{ ...createHealthPayload(), app: 42 }, { context: 'health_check', field: 'app' }],
  ])('rejects malformed object and scalar shapes', (payload, context) => {
    expectIpcMapperError(() => mapHealthStatusIpc(payload), { context });
  });

  it('rejects accessors and proxy traps as safe IPC errors', () => {
    const accessorPayload = createHealthPayload();
    Object.defineProperty(accessorPayload, 'app', {
      get: () => {
        throw new Error('getter must not run');
      },
    });
    expectIpcMapperError(() => mapHealthStatusIpc(accessorPayload), {
      context: { context: 'health_check', field: 'app', expected: 'a data property' },
    });

    const proxyPayload = new Proxy(createHealthPayload(), {
      getPrototypeOf: () => {
        throw new Error('proxy trap');
      },
    });
    expectIpcMapperError(() => mapHealthStatusIpc(proxyPayload), {
      context: { context: 'health_check', field: 'payload', expected: 'a readable plain object' },
    });
  });
});
