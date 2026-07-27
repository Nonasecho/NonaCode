import { confirm as confirmDialog, open } from '@tauri-apps/plugin-dialog';
import type { ConfirmPort, DirectoryPort, PlatformPort } from '../contracts/PlatformPort';

class TauriDirectoryPort implements DirectoryPort {
  async pickDirectory(title: string): Promise<string | null> {
    const selected = await open({ directory: true, multiple: false, title });
    if (Array.isArray(selected)) {
      return selected[0] ?? null;
    }
    return selected ?? null;
  }
}

class TauriConfirmPort implements ConfirmPort {
  async confirm(message: string): Promise<boolean> {
    return confirmDialog(message);
  }
}

export class TauriPlatformPort implements PlatformPort {
  directory = new TauriDirectoryPort();
  confirm = new TauriConfirmPort();
}
