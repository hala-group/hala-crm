import '@angular/compiler';
import { createEnvironmentInjector, Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CallHistoryStore } from './call-history.store';

const call = {
  _id: 'call-1', accountId: 'account-1', contactId: 'contact-1', direction: 'out' as const,
  isVideo: false, status: 'ended' as const, startedAt: '2026-12-15T10:00:00.000Z'
};

describe('CallHistoryStore', () => {
  it('records a self-attestation and applies supervisor review to the call history', async () => {
    const pending = {
      claimId: 'claim-1', handlerUserId: 'user-1', handlerName: 'موظف', claimedByUserId: 'user-1',
      claimedByName: 'موظف', claimedAt: '2026-12-15T10:05:00.000Z', reviewStatus: 'pending' as const
    };
    const approved = { ...pending, reviewStatus: 'approved' as const, reviewedByUserId: 'user-2', reviewedByName: 'مشرف' };
    const http = {
      get: vi.fn(() => of([call])),
      post: vi.fn(() => of(pending)),
      patch: vi.fn(() => of(approved))
    };
    const injector = createEnvironmentInjector([CallHistoryStore, { provide: HttpClient, useValue: http }], Injector.NULL);
    const store = injector.get(CallHistoryStore);
    await store.load();
    await store.claimHandling(call._id);
    expect(store.items()[0]?.handlingAttributions).toEqual([pending]);
    await store.reviewHandling(call._id, pending.claimId, 'approved');
    expect(store.items()[0]?.handlingAttributions).toEqual([approved]);
    expect(store.handlingBusyIds()).toEqual([]);
    expect(http.post).toHaveBeenCalledWith('/api/v1/calls/call-1/handling-attributions', {});
    expect(http.patch).toHaveBeenCalledWith('/api/v1/calls/call-1/handling-attributions/claim-1', { status: 'approved' });
    injector.destroy();
  });
});
