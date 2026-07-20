import { describe, expect, it } from 'vitest';
import type { TunnelWorkspaceState } from '../domain/tunnel';
import { MockTunnelStore } from './MockTunnelStore';

function emptyFixture(): TunnelWorkspaceState {
  return { revision: 1, tunnel: null };
}

describe('MockTunnelStore', () => {
  it('isolates workspaces, revisions, and detached values', () => {
    const store = new MockTunnelStore(emptyFixture);
    const first = store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 1, localPort: 8_080 },
      'local-tunnel-1',
      'https://local-tunnel.preview.invalid/local-tunnel-1',
      '2026-07-18T00:00:00.000Z',
    );
    expect(first).toMatchObject({ workspacePath: '/one', revision: 2, tunnel: { status: 'active' } });
    expect(store.read('/two')).toMatchObject({ workspacePath: '/two', revision: 1, tunnel: null });
    first.tunnel!.localPort = 9_999;
    expect(store.read('/one').tunnel!.localPort).toBe(8_080);
  });

  it('creates after empty/stopped state and stops only the matching active Tunnel', () => {
    const store = new MockTunnelStore(emptyFixture);
    const created = store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 1, localPort: 3_000 },
      'local-tunnel-1',
      'https://local-tunnel.preview.invalid/local-tunnel-1',
      '2026-07-18T00:00:00.000Z',
    );
    expect(() => store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 2, localPort: 4_000 },
      'local-tunnel-2',
      'https://local-tunnel.preview.invalid/local-tunnel-2',
      '2026-07-18T00:01:00.000Z',
    )).toThrow('already exists');
    expect(() => store.stop(
      { action: 'stop-tunnel', workspacePath: '/one', expectedRevision: 2, tunnelId: 'wrong-id' },
      '2026-07-18T00:01:00.000Z',
    )).toThrow('not found');
    const stopped = store.stop(
      { action: 'stop-tunnel', workspacePath: '/one', expectedRevision: created.revision, tunnelId: 'local-tunnel-1' },
      '2026-07-18T00:01:00.000Z',
    );
    expect(stopped).toMatchObject({
      revision: 3,
      tunnel: {
        status: 'stopped',
        stoppedAt: '2026-07-18T00:01:00.000Z',
        publicUrl: 'https://local-tunnel.preview.invalid/local-tunnel-1',
      },
    });
    expect(() => store.stop(
      { action: 'stop-tunnel', workspacePath: '/one', expectedRevision: 3, tunnelId: 'local-tunnel-1' },
      '2026-07-18T00:02:00.000Z',
    )).toThrow('not active');
    expect(store.read('/one')).toEqual(stopped);
    const replacement = store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 3, localPort: 4_000 },
      'local-tunnel-2',
      'https://local-tunnel.preview.invalid/local-tunnel-2',
      '2026-07-18T00:02:00.000Z',
    );
    expect(replacement).toMatchObject({ revision: 4, tunnel: { id: 'local-tunnel-2', status: 'active' } });
  });

  it('replaces a failed record and rejects missing Tunnel stops atomically', () => {
    const failedStore = new MockTunnelStore(() => ({
      revision: 4,
      tunnel: {
        id: 'local-tunnel-failed',
        localPort: 7_000,
        publicUrl: null,
        status: 'failed',
        createdAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:01:00.000Z',
        stoppedAt: null,
        failureMessage: 'Deterministic fixture failure',
      },
    }));
    expect(failedStore.create(
      { action: 'create-tunnel', workspacePath: '/failed', expectedRevision: 4, localPort: 7_001 },
      'local-tunnel-replacement',
      'https://local-tunnel.preview.invalid/local-tunnel-replacement',
      '2026-07-18T00:02:00.000Z',
    )).toMatchObject({ revision: 5, tunnel: { id: 'local-tunnel-replacement', status: 'active' } });

    const emptyStore = new MockTunnelStore(emptyFixture);
    const before = emptyStore.read('/empty');
    expect(() => emptyStore.stop(
      { action: 'stop-tunnel', workspacePath: '/empty', expectedRevision: 1, tunnelId: 'local-tunnel-missing' },
      '2026-07-18T00:00:00.000Z',
    )).toThrow('not found');
    expect(emptyStore.read('/empty')).toEqual(before);
  });

  it('validates generated identity, URL, and timestamps before commit', () => {
    const store = new MockTunnelStore(emptyFixture);
    const input = { action: 'create-tunnel', workspacePath: '/output', expectedRevision: 1, localPort: 8_080 } as const;
    const before = store.read('/output');

    expect(() => store.create(
      input,
      'bad id',
      'https://local-tunnel.preview.invalid/bad-id',
      '2026-07-18T00:00:00.000Z',
    )).toThrow('Tunnel ID');
    expect(() => store.create(
      input,
      'local-tunnel-1',
      'http://local-tunnel.preview.invalid/local-tunnel-1',
      '2026-07-18T00:00:00.000Z',
    )).toThrow('HTTPS');
    expect(() => store.create(
      input,
      'local-tunnel-1',
      'https://local-tunnel.preview.invalid/local-tunnel-1',
      'not-a-time',
    )).toThrow('createdAt');
    expect(store.read('/output')).toEqual(before);

    const created = store.create(
      input,
      'local-tunnel-1',
      'https://local-tunnel.preview.invalid/local-tunnel-1',
      '2026-07-18T00:00:00.000Z',
    );
    expect(() => store.stop(
      { action: 'stop-tunnel', workspacePath: '/output', expectedRevision: 2, tunnelId: 'local-tunnel-1' },
      '2026-07-17T23:59:59.000Z',
    )).toThrow('updatedAt');
    expect(store.read('/output')).toEqual(created);
  });

  it('keeps canonical state unchanged after stale, illegal, or invalid mutations', () => {
    const store = new MockTunnelStore(emptyFixture);
    const created = store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 1, localPort: 8_080 },
      'local-tunnel-1',
      'https://local-tunnel.preview.invalid/local-tunnel-1',
      '2026-07-18T00:00:00.000Z',
    );
    expect(() => store.stop(
      { action: 'stop-tunnel', workspacePath: '/one', expectedRevision: 1, tunnelId: 'local-tunnel-1' },
      '2026-07-18T00:01:00.000Z',
    )).toThrow('stale');
    expect(() => store.create(
      { action: 'create-tunnel', workspacePath: '/one', expectedRevision: 2, localPort: 0 },
      'local-tunnel-2',
      'https://local-tunnel.preview.invalid/local-tunnel-2',
      '2026-07-18T00:01:00.000Z',
    )).toThrow('integer');
    expect(store.read('/one')).toEqual(created);
  });

  it('loads fresh detached fixtures and resets generation', () => {
    const store = new MockTunnelStore();
    const first = store.read('/mock/workspace');
    first.tunnel!.status = 'stopped';
    expect(store.read('/mock/workspace').tunnel!.status).toBe('active');
    const generation = store.getGeneration();
    store.reset();
    expect(() => store.assertGeneration(generation)).toThrow('changed during the operation');
    expect(store.read('/mock/workspace').revision).toBe(1);
  });
});
