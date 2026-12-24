import { inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type CallHandlingAttributionView, type CallView } from '@hala/shared';

export const CallHistoryStore = signalStore(
  { providedIn: 'root' },
  withState<{ items: CallView[]; loading: boolean; error: string | null; handlingBusyIds: string[] }>({
    items: [],
    loading: false,
    error: null,
    handlingBusyIds: []
  }),
  withMethods((store, http = inject(HttpClient)) => {
    let requestId = 0;
    return {
      async load(): Promise<void> {
        const current = ++requestId;
        patchState(store, { loading: true, error: null });
        try {
          const items = await firstValueFrom(http.get<CallView[]>('/api/v1/calls'));
          if (current === requestId) patchState(store, { items, loading: false });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'تعذر تحميل المكالمات';
          if (current === requestId) patchState(store, { items: [], loading: false, error: message });
        }
      },
      async claimHandling(callId: string): Promise<void> {
        if (store.handlingBusyIds().includes(callId)) return;
        patchState(store, { handlingBusyIds: [...store.handlingBusyIds(), callId], error: null });
        try {
          const claim = await firstValueFrom(http.post<CallHandlingAttributionView>(
            `/api/v1/calls/${callId}/handling-attributions`, {}
          ));
          patchState(store, { items: store.items().map(call => call._id === callId
            ? { ...call, handlingAttributions: [...(call.handlingAttributions ?? []), claim] } : call) });
        } catch (err: unknown) {
          patchState(store, { error: err instanceof Error ? err.message : 'تعذر تسجيل إفادة المكالمة' });
        } finally {
          patchState(store, { handlingBusyIds: store.handlingBusyIds().filter(id => id !== callId) });
        }
      },
      async reviewHandling(callId: string, claimId: string, status: 'approved' | 'rejected'): Promise<void> {
        if (store.handlingBusyIds().includes(callId)) return;
        patchState(store, { handlingBusyIds: [...store.handlingBusyIds(), callId], error: null });
        try {
          const updated = await firstValueFrom(http.patch<CallHandlingAttributionView>(
            `/api/v1/calls/${callId}/handling-attributions/${claimId}`, { status }
          ));
          patchState(store, { items: store.items().map(call => call._id === callId
            ? { ...call, handlingAttributions: (call.handlingAttributions ?? []).map(claim =>
              claim.claimId === updated.claimId ? updated : claim) } : call) });
        } catch (err: unknown) {
          patchState(store, { error: err instanceof Error ? err.message : 'تعذرت مراجعة إفادة المكالمة' });
        } finally {
          patchState(store, { handlingBusyIds: store.handlingBusyIds().filter(id => id !== callId) });
        }
      },
      clear(): void { requestId++; patchState(store, { items: [], loading: false, error: null, handlingBusyIds: [] }); }
    };
  })
);
