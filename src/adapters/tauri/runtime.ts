import { isTauri } from '@tauri-apps/api/core';

export function isTauriRuntimeAvailable(): boolean {
  return isTauri();
}
