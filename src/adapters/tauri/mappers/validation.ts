import { AppError } from '../../../shared/types';

export type WireRecord = Record<string, unknown>;

function invalid(context: string, field: string, expected: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${field} must be ${expected}`, {
    context,
    field,
    expected,
  });
}

export function expectRecord(value: unknown, context: string): WireRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid(context, 'payload', 'an object');
  }

  let prototype: object | null;
  try {
    prototype = Object.getPrototypeOf(value);
  } catch {
    return invalid(context, 'payload', 'a readable plain object');
  }
  if (prototype !== Object.prototype && prototype !== null) {
    return invalid(context, 'payload', 'a plain object');
  }
  return value as WireRecord;
}

export function expectRecordField(
  record: WireRecord,
  key: string,
  context: string,
): WireRecord {
  return expectRecord(readField(record, key, context), `${context} ${key}`);
}

function readField(record: WireRecord, key: string, context: string): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    return invalid(context, key, 'a readable data property');
  }
  if (!descriptor) return invalid(context, key, 'present');
  if (!('value' in descriptor)) return invalid(context, key, 'a data property');
  return descriptor.value;
}

export function expectString(record: WireRecord, key: string, context: string): string {
  const value = readField(record, key, context);
  if (typeof value !== 'string') return invalid(context, key, 'a string');
  return value;
}

export function expectNumber(record: WireRecord, key: string, context: string): number {
  const value = readField(record, key, context);
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalid(context, key, 'a finite number');
  return value;
}

export function expectBoolean(record: WireRecord, key: string, context: string): boolean {
  const value = readField(record, key, context);
  if (typeof value !== 'boolean') return invalid(context, key, 'a boolean');
  return value;
}

/**
 * Reads a boolean field whose absence is legal (a wire field the backend declares
 * with a default). An absent key resolves to `undefined`; a present key must
 * still be a boolean.
 */
export function expectOptionalBoolean(
  record: WireRecord,
  key: string,
  context: string,
): boolean | undefined {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  return expectBoolean(record, key, context);
}

export function expectNullableString(record: WireRecord, key: string, context: string): string | null {
  const value = readField(record, key, context);
  if (value === null) return null;
  if (typeof value !== 'string') return invalid(context, key, 'a string or null');
  return value;
}

export function expectNullableNumber(record: WireRecord, key: string, context: string): number | null {
  const value = readField(record, key, context);
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalid(context, key, 'a finite number or null');
  return value;
}

export function expectArray(record: WireRecord, key: string, context: string): unknown[] {
  const value = readField(record, key, context);
  if (!Array.isArray(value)) return invalid(context, key, 'an array');
  return value;
}

export function expectValueArray(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) return invalid(context, 'payload', 'an array');
  return value;
}

export function invalidEnum(context: string, field: string, value: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload: unsupported ${field} value`, {
    context,
    field,
    value,
  });
}

export function expectEnum<T extends string>(
  record: WireRecord,
  key: string,
  values: readonly T[],
  context: string,
): T {
  const value = expectString(record, key, context);
  if (!values.includes(value as T)) return invalidEnum(context, key, value);
  return value as T;
}
