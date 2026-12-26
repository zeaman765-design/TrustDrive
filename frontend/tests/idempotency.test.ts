import { describe, expect, it } from 'vitest';
import {
  resolveOperationIdempotencyKey,
  type IdempotencyKeySlot,
} from '../src/api/client.js';

describe('resolveOperationIdempotencyKey', () => {
  it('reuses the same key for the same operation and identical inputs', () => {
    const slot: { current: IdempotencyKeySlot | null } = { current: null };

    const first = resolveOperationIdempotencyKey(slot, 'issue', 'cycle-1|2028-12-31|');
    const second = resolveOperationIdempotencyKey(slot, 'issue', 'cycle-1|2028-12-31|');

    expect(first).toMatch(/^issue-/);
    expect(second).toBe(first);
  });

  it('generates a new key when inputs change', () => {
    const slot: { current: IdempotencyKeySlot | null } = { current: null };

    const first = resolveOperationIdempotencyKey(slot, 'exam', 'cycle-1|PASSED');
    const second = resolveOperationIdempotencyKey(slot, 'exam', 'cycle-1|FAILED');

    expect(second).not.toBe(first);
    expect(second).toMatch(/^exam-/);
  });

  it('keeps different operation slots isolated', () => {
    const startSlot: { current: IdempotencyKeySlot | null } = { current: null };
    const trainSlot: { current: IdempotencyKeySlot | null } = { current: null };

    const startKey = resolveOperationIdempotencyKey(startSlot, 'cycle-start', 'app-1|2|INITIAL');
    const trainKey = resolveOperationIdempotencyKey(trainSlot, 'training', 'cycle-1');

    expect(startKey).not.toBe(trainKey);
    expect(startKey).toMatch(/^cycle-start-/);
    expect(trainKey).toMatch(/^training-/);
  });

  it('generates a fresh key after clearing the slot on success', () => {
    const slot: { current: IdempotencyKeySlot | null } = { current: null };

    const first = resolveOperationIdempotencyKey(slot, 'suspend', 'SUSPEND|lic-1|Violation');
    slot.current = null;
    const next = resolveOperationIdempotencyKey(slot, 'suspend', 'SUSPEND|lic-1|Violation');

    expect(next).not.toBe(first);
  });
});
