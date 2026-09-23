import { AppError, type AppErrorCode } from '../../shared/types';

/**
 * Turns an unknown transport failure into the adapter error a service exposes,
 * keeping the domain error code when the failure carries one.
 *
 * `#15`: 27 adapters each hand-rolled this exact let/try/catch/return dance, differing
 * only in their message table. The extraction logic now lives here; each service keeps
 * its own table and its own `normalize*Error` entry point, so behaviour is unchanged
 * (same code extraction, same message lookup).
 */
export function normalizeServiceError(
  error: unknown,
  messages: Record<AppErrorCode, string>,
): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, messages[code]);
}