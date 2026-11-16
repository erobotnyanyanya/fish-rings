// Canonical JSON, hashing and small value helpers shared by the kernel.
// Canonical form: object keys sorted (code-unit order), no whitespace, undefined properties omitted,
// arrays kept in order. Used for identity keys, semantic hashes and envelope hashes.
import { createHash } from 'node:crypto';

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !Buffer.isBuffer(v);
}

export function canonicalJson(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('canonicalJson: non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (Array.isArray(value)) return '[' + value.map((x) => canonicalJson(x === undefined ? null : x)).join(',') + ']';
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  throw new Error('canonicalJson: unsupported value type ' + typeof value);
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Json(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export function decimalString(n: number | bigint): string {
  return typeof n === 'bigint' ? n.toString(10) : String(Math.trunc(n));
}

/** Parse a decimal string (or safe integer) into a number; null when not a non-negative integer. */
export function parseDecimal(s: unknown): number | null {
  if (typeof s === 'number') return Number.isSafeInteger(s) && s >= 0 ? s : null;
  if (typeof s !== 'string' || !/^\d{1,15}$/.test(s)) return null;
  return Number.parseInt(s, 10);
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

export function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

export function asStringArray(v: unknown): string[] {
  return isStringArray(v) ? v : [];
}

export function jsonOrNull(v: unknown): string | null {
  return v === undefined || v === null ? null : canonicalJson(v);
}

export function parseJsonColumn(v: string | null): unknown {
  if (v === null) return null;
  return JSON.parse(v) as unknown;
}
