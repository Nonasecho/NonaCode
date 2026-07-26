import { describe, it, expect } from 'vitest';
import { APP_ERROR_CODES, AppError, isAppErrorCode } from '../shared/types';

describe('AppError', () => {
  it('should create error with code and message', () => {
    const error = new AppError('VALIDATION_ERROR', 'Invalid input');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toBe('Invalid input');
    expect(error.name).toBe('AppError');
    expect(error.context).toBeUndefined();
  });

  it('should include context when provided', () => {
    const error = new AppError('NOT_FOUND', 'Resource not found', { id: '123' });

    expect(error.context).toEqual({ id: '123' });
  });

  it('should convert existing AppError unchanged', () => {
    const original = new AppError('PERMISSION_DENIED', 'Access denied');
    const converted = AppError.fromUnknown(original);

    expect(converted).toBe(original);
  });

  it('should convert standard Error to AppError', () => {
    const original = new TypeError('Type mismatch');
    const converted = AppError.fromUnknown(original);

    expect(converted).toBeInstanceOf(AppError);
    expect(converted.code).toBe('UNKNOWN_ERROR');
    expect(converted.message).toBe('Type mismatch');
    expect(converted.context?.originalError).toBe('TypeError');
  });

  it('should convert string to AppError', () => {
    const converted = AppError.fromUnknown('Something went wrong');

    expect(converted).toBeInstanceOf(AppError);
    expect(converted.code).toBe('UNKNOWN_ERROR');
    expect(converted.message).toBe('Something went wrong');
  });

  it('should use custom default code when converting', () => {
    const converted = AppError.fromUnknown('Network failure', 'NETWORK_ERROR');

    expect(converted.code).toBe('NETWORK_ERROR');
  });

  it('should preserve valid structured command errors', () => {
    const converted = AppError.fromUnknown({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    }, 'IPC_ERROR');

    expect(converted).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    });
  });

  it('should use the default code for an unknown structured error code', () => {
    const converted = AppError.fromUnknown({
      code: 'ARBITRARY_ERROR',
      message: 'Rejected by a newer backend',
      context: { operation: 'future_command' },
    }, 'IPC_ERROR');

    expect(converted).toMatchObject({
      code: 'IPC_ERROR',
      message: 'Rejected by a newer backend',
      context: { operation: 'future_command' },
    });
  });

  it.each([
    [{ code: 'NOT_FOUND', message: 123 }],
    [{ code: 'NOT_FOUND' }],
    [{}],
  ])('should safely normalize malformed structured errors', (value) => {
    expect(AppError.fromUnknown(value, 'IPC_ERROR')).toMatchObject({
      code: 'IPC_ERROR',
      message: 'Unknown error',
    });
  });

  it('should ignore non-record structured context', () => {
    const converted = AppError.fromUnknown({
      code: 'CONFLICT',
      message: 'State changed',
      context: ['private', 'payload'],
    }, 'IPC_ERROR');

    expect(converted.code).toBe('CONFLICT');
    expect(converted.context).toBeUndefined();
  });

  it('should expose a complete error-code allowlist', () => {
    expect(APP_ERROR_CODES).toContain('CONFLICT');
    expect(APP_ERROR_CODES).toContain('IO_ERROR');
    expect(isAppErrorCode('PERMISSION_DENIED')).toBe(true);
    expect(isAppErrorCode('ARBITRARY_ERROR')).toBe(false);
  });

  it('should create unsupported operation error', () => {
    const error = AppError.unsupported('delete_workspace');

    expect(error.code).toBe('UNSUPPORTED_OPERATION');
    expect(error.message).toContain('delete_workspace');
    expect(error.message).toContain('not supported');
  });
});
