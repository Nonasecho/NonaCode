/**
 * 应用统一错误类型
 * 
 * 用于标准化前端错误处理，支持 Mock 和 Tauri 双实现
 */

export const APP_ERROR_CODES = [
  'NETWORK_ERROR',
  'IPC_ERROR',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT',
  'PERMISSION_DENIED',
  'IO_ERROR',
  'UNSUPPORTED_OPERATION',
  'UNKNOWN_ERROR',
] as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && APP_ERROR_CODES.includes(value as AppErrorCode);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function readDataProperty(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function copyContext(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined;

  try {
    return Object.fromEntries(
      Object.entries(Object.getOwnPropertyDescriptors(value))
        .filter(([, descriptor]) => 'value' in descriptor)
        .map(([key, descriptor]) => [key, descriptor.value]),
    );
  } catch {
    return undefined;
  }
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly context?: Record<string, unknown>;

  constructor(code: AppErrorCode, message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.context = context;

    // 保持正确的原型链（用于 instanceof 检查）
    Object.setPrototypeOf(this, AppError.prototype);
  }

  /**
   * 从未知错误创建 AppError
   */
  static fromUnknown(error: unknown, defaultCode: AppErrorCode = 'UNKNOWN_ERROR'): AppError {
    if (error instanceof AppError) {
      return error;
    }

    if (isPlainRecord(error)) {
      const message = readDataProperty(error, 'message');
      if (typeof message === 'string') {
        const code = readDataProperty(error, 'code');
        const context = copyContext(readDataProperty(error, 'context'));
        return new AppError(isAppErrorCode(code) ? code : defaultCode, message, context);
      }

      return new AppError(defaultCode, 'Unknown error');
    }

    if (error instanceof Error) {
      return new AppError(defaultCode, error.message, { originalError: error.name });
    }

    return new AppError(defaultCode, String(error));
  }

  /**
   * 创建不支持的操作错误（用于 Mock 环境）
   */
  static unsupported(operation: string): AppError {
    return new AppError('UNSUPPORTED_OPERATION', `Operation not supported in current environment: ${operation}`);
  }
}

/**
 * 分页请求参数
 */
export interface PaginationParams {
  offset?: number;
  limit?: number;
}

/**
 * 分页响应
 */
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

/**
 * 可取消的订阅句柄
 */
export interface Subscription {
  unsubscribe(): void;
}

/**
 * 事件监听器类型
 */
export type EventListener<T> = (event: T) => void;
