import { describe, expect, it } from 'vitest';
import { callHandlingReviewSchema } from './call-handling.js';

describe('call handling review input', () => {
  it('accepts only a review decision and bounds the optional note', () => {
    expect(callHandlingReviewSchema.parse({ status: 'approved', note: ' تمت المراجعة ' })).toEqual({
      status: 'approved', note: 'تمت المراجعة'
    });
    expect(() => callHandlingReviewSchema.parse({ status: 'pending' })).toThrow();
    expect(() => callHandlingReviewSchema.parse({ status: 'rejected', extra: true })).toThrow();
    expect(() => callHandlingReviewSchema.parse({ status: 'rejected', note: 'م'.repeat(1001) })).toThrow();
  });
});
