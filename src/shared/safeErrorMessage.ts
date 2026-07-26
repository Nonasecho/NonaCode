import { AppError, type AppErrorCode, isAppErrorCode } from './types';

export const DEFAULT_DISPLAYABLE_ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'PERMISSION_DENIED',
  'UNSUPPORTED_OPERATION',
] as const satisfies readonly AppErrorCode[];

const SENSITIVE_TEXT_PATTERNS = [
  /\b(?:authorization|bearer|credential|password|secret|token)\b/i,
  /(?:^|[^A-Za-z0-9])[\w.-]*(?:authorization|credential|password|secret|token|api[-_]?key)\s*[:=]/i,
  /\bapi[-_ ]?key\b/i,
  /\b(?:env|header|payload|body|content|command|input)\s*[:=]/i,
  /https?:\/\/[^\s/:@]+:[^\s/@]+@/i,
  /\b[A-Za-z]:[\\/]/,
  /\\\\[^\\]+\\[^\\]+/,
  /\/(?:home|Users|root|tmp|var|etc|mnt|opt)\//,
  /\b[A-Za-z0-9_-]{32,}\b/,
];

export function isAppErrorInstance(value: unknown): value is AppError {
  try {
    return value instanceof AppError;
  } catch {
    return false;
  }
}

export function safeErrorMessage(
  cause: unknown,
  fallback: string,
  displayableCodes: readonly AppErrorCode[] = DEFAULT_DISPLAYABLE_ERROR_CODES,
): string {
  try {
    if (!isAppErrorInstance(cause)) return fallback;
    if (!isAppErrorCode(cause.code) || !displayableCodes.includes(cause.code)) return fallback;
    const message = cause.message.trim();
    if (!message || SENSITIVE_TEXT_PATTERNS.some((pattern) => pattern.test(message))) return fallback;
    return message;
  } catch {
    return fallback;
  }
}
