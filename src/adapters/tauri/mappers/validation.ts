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
  return value as WireRecord;
}

function readField(record: WireRecord, key: string, context: string): unknown {
  if (!(key in record)) return invalid(context, key, 'present');
  return record[key];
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

export function expectNullableString(record: WireRecord, key: string, context: string): string | null {
  const value = readField(record, key, context);
  if (value === null) return null;
  if (typeof value !== 'string') return invalid(context, key, 'a string or null');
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
