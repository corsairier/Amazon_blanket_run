import type { OpResult } from './domain';

export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONFLICT' // someone else got the stock / need first
  | 'VERSION_CONFLICT' // optimistic-concurrency failure on a human edit
  | 'INVALID_STATE' // e.g. delivering a claim that was never picked up
  | 'LEASE_EXPIRED'
  | 'LIMIT_REACHED'
  | 'IN_PROGRESS'; // same idempotency key is being processed right now

export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message);
  }
}

export const ok = <T>(data: T, message?: string): OpResult<T> => ({ ok: true, code: 'OK', message, data });

export const fail = (e: DomainError): OpResult => ({ ok: false, code: e.code, message: e.message, data: e.data ?? null });

export function assert(cond: unknown, code: ErrorCode, message: string, data?: unknown): asserts cond {
  if (!cond) throw new DomainError(code, message, data);
}
