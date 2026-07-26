import { describe, expect, it } from 'vitest';

import { DEFAULT_DISPLAYABLE_ERROR_CODES, safeErrorMessage } from './safeErrorMessage';
import { AppError } from './types';

describe('safeErrorMessage', () => {
  it('shows an allowlisted stable AppError message without exposing context', () => {
    const cause = new AppError('NOT_FOUND', 'Requested resource was not found', {
      payload: 'private context',
    });

    expect(safeErrorMessage(cause, 'Operation failed')).toBe('Requested resource was not found');
  });

  it.each([
    new Error('private native error'),
    'private string error',
    { message: 'private object payload' },
    null,
  ])('uses the fixed fallback for arbitrary failures', (cause) => {
    expect(safeErrorMessage(cause, 'Operation failed')).toBe('Operation failed');
  });

  it('uses the fallback when a hostile Proxy throws during prototype inspection', () => {
    const cause = new Proxy({}, {
      getPrototypeOf() {
        throw new Error('private proxy trap');
      },
    });

    expect(safeErrorMessage(cause, 'Operation failed')).toBe('Operation failed');
  });

  it.each([
    'Authorization: Bearer private-token',
    'credential=private-value',
    'github_token=short-private-value',
    'db_password=hunter2',
    'OPENAI_API_KEY=sk-test',
    'payload: authored private content',
    'Failed at C:\\Users\\private\\file.txt',
    'Failed at E:/NonaCode/src/main.ts',
    'Failed at \\\\server\\share\\private.txt',
    'Failed at /tmp/private.txt',
    'Token ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890',
  ])('rejects sensitive-looking AppError text', (message) => {
    const cause = new AppError('VALIDATION_ERROR', message);
    expect(safeErrorMessage(cause, 'Operation failed')).toBe('Operation failed');
  });

  it('uses the fallback for non-displayable structured codes', () => {
    const cause = new AppError('IO_ERROR', 'Low-level I/O failed');
    expect(safeErrorMessage(cause, 'Operation failed')).toBe('Operation failed');
  });

  it('pins the default displayable code policy', () => {
    expect(DEFAULT_DISPLAYABLE_ERROR_CODES).toEqual([
      'VALIDATION_ERROR',
      'NOT_FOUND',
      'PERMISSION_DENIED',
      'UNSUPPORTED_OPERATION',
    ]);
    for (const code of DEFAULT_DISPLAYABLE_ERROR_CODES) {
      expect(safeErrorMessage(new AppError(code, 'Stable safe message'), 'Operation failed'))
        .toBe('Stable safe message');
    }
    expect(safeErrorMessage(new AppError('CONFLICT', 'State changed'), 'Operation failed'))
      .toBe('Operation failed');
  });
});
