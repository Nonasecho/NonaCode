import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriPlatformPort } from './TauriPlatformPort';

const dialogMocks = vi.hoisted(() => ({
  open: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => dialogMocks);

describe('TauriPlatformPort', () => {
  beforeEach(() => {
    dialogMocks.open.mockReset();
    dialogMocks.confirm.mockReset();
  });

  it('opens a native single-directory picker and normalizes its result', async () => {
    dialogMocks.open.mockResolvedValueOnce('C:\\workspace');
    const port = new TauriPlatformPort();

    await expect(port.directory.pickDirectory('添加工作空间')).resolves.toBe('C:\\workspace');
    expect(dialogMocks.open).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: '添加工作空间',
    });

    dialogMocks.open.mockResolvedValueOnce(null);
    await expect(port.directory.pickDirectory('添加工作空间')).resolves.toBeNull();
  });

  it('normalizes an array picker result to its first entry', async () => {
    dialogMocks.open.mockResolvedValueOnce(['C:\\workspace']);
    const port = new TauriPlatformPort();

    await expect(port.directory.pickDirectory('添加工作空间')).resolves.toBe('C:\\workspace');
    expect(dialogMocks.open).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: '添加工作空间',
    });
  });

  it('treats an empty picker result as a cancelled selection', async () => {
    dialogMocks.open.mockResolvedValueOnce([]);
    const port = new TauriPlatformPort();

    await expect(port.directory.pickDirectory('添加工作空间')).resolves.toBeNull();
  });

  it('uses the native dialog confirmation boundary', async () => {
    dialogMocks.confirm.mockResolvedValue(true);
    const port = new TauriPlatformPort();

    await expect(port.confirm.confirm('确认移除？')).resolves.toBe(true);
    expect(dialogMocks.confirm).toHaveBeenCalledWith('确认移除？');
  });

  it('propagates a rejected native confirmation', async () => {
    dialogMocks.confirm.mockResolvedValue(false);
    const port = new TauriPlatformPort();

    await expect(port.confirm.confirm('确认移除？')).resolves.toBe(false);
    expect(dialogMocks.confirm).toHaveBeenCalledWith('确认移除？');
  });
});
