import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { MockPlatformPort } from './MockPlatformPort';

describe('MockPlatformPort', () => {
  let port: MockPlatformPort;

  beforeEach(() => {
    port = new MockPlatformPort();
  });

  it('returns null directory path by default', async () => {
    await expect(port.directory.pickDirectory('test')).resolves.toBe(null);
  });

  it('returns true for confirm by default', async () => {
    await expect(port.confirm.confirm('test')).resolves.toBe(true);
  });

  it('returns configured directory path', async () => {
    port.configure({ directoryPath: '/mock/path' });
    await expect(port.directory.pickDirectory('test')).resolves.toBe('/mock/path');
  });

  it('returns configured confirm result', async () => {
    port.configure({ confirmResult: false });
    await expect(port.confirm.confirm('test')).resolves.toBe(false);
  });

  it('resets to defaults', async () => {
    port.configure({ directoryPath: '/mock', confirmResult: false });
    port.reset();
    await expect(port.directory.pickDirectory('test')).resolves.toBe(null);
    await expect(port.confirm.confirm('test')).resolves.toBe(true);
  });

  it('ignores the title argument for mock directory', async () => {
    port.configure({ directoryPath: '/fixed' });
    await expect(port.directory.pickDirectory('any title')).resolves.toBe('/fixed');
  });

  it('ignores the message argument for mock confirm', async () => {
    port.configure({ confirmResult: false });
    await expect(port.confirm.confirm('any message')).resolves.toBe(false);
  });
});
