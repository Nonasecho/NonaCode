import { expect } from 'vitest';
import { AppError } from '../shared/types';

export interface ExpectedIpcMapperError {
  context?: Record<string, unknown>;
  message?: string | RegExp;
}

export function expectIpcMapperError(
  action: () => unknown,
  expected: ExpectedIpcMapperError = {},
): AppError {
  let caught: unknown;

  try {
    action();
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(AppError);
  const appError = caught as AppError;
  expect(appError.code).toBe('IPC_ERROR');

  if (expected.context) {
    expect(appError.context).toMatchObject(expected.context);
  }
  if (typeof expected.message === 'string') {
    expect(appError.message).toContain(expected.message);
  } else if (expected.message) {
    expect(appError.message).toMatch(expected.message);
  }

  return appError;
}
