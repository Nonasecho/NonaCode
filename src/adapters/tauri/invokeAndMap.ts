import { invoke } from '@tauri-apps/api/core';
import { AppError } from '../../shared/types';

/**
 * Runs a Tauri command and maps its raw payload through an adapter's mapper, funnelling
 * every failure through `AppError.fromUnknown(error, 'IPC_ERROR')`.
 *
 * `#15` counted ~40 adapter methods that hand-rolled this same try/catch. The shape is
 * easy to get subtly wrong, so it lives in one place:
 *
 * - `args === undefined` calls `invoke(command)` with a single argument, matching the
 *   hand-written no-argument sites exactly (some tests assert the arity).
 * - The mapper runs *inside* the try, so a mapper validation failure is re-labelled as
 *   an IPC error — that is what every hand-written site did, and changing it here would
 *   silently change observable error codes.
 */
/**
 * The single place that turns an unknown transport failure into the adapter error the
 * services expose. `#15` counted this same AppError.fromUnknown(error, 'IPC_ERROR')
 * line in ~43 hand-written catch blocks; one definition stops them drifting apart
 * (e.g. someone "improving" a single catch into a different code).
 */
export function toIpcError(error: unknown): AppError {
  return AppError.fromUnknown(error, 'IPC_ERROR');
}

export async function invokeAndMap<TDto, TDomain>(
  command: string,
  map: (value: unknown) => TDomain,
  args?: Record<string, unknown>,
): Promise<TDomain> {
  try {
    const response = args === undefined
      ? await invoke<TDto>(command)
      : await invoke<TDto>(command, args);
    return map(response);
  } catch (error) {
    throw toIpcError(error);
  }
}