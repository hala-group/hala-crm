import { inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type FollowUpDailySummaryView, type FollowUpNotificationView, type FollowUpView } from '@hala/shared';
import { cairoLocalToUtc } from './follow-up-time';

export type FollowUpBucket = 'today' | 'overdue' | 'upcoming' | 'completed';

export const FollowUpsStore = signalStore(
  { providedIn: 'root' },
  withState<{ bucket: FollowUpBucket; items: FollowUpView[]; summary: FollowUpDailySummaryView | null;
    notifications: FollowUpNotificationView[]; loading: boolean; error: string | null }>({
    bucket: 'today', items: [], summary: null, notifications: [], loading: false, error: null
  }),
  withMethods((store, http = inject(HttpClient)) => {
    let latestRequestId = 0;
    const load = async (): Promise<void> => {
      const requestId = ++latestRequestId;
      const bucket = store.bucket();
      patchState(store, { loading: true, error: null });
      try {
        const params = new HttpParams().set('bucket', bucket);
        const [items, summary, notifications] = await Promise.all([
          firstValueFrom(http.get<FollowUpView[]>('/api/v1/follow-ups', { params })),
          firstValueFrom(http.get<FollowUpDailySummaryView>('/api/v1/follow-ups/summary')),
          firstValueFrom(http.get<FollowUpNotificationView[]>('/api/v1/follow-ups/notifications'))
        ]);
        if (requestId === latestRequestId) patchState(store, { items, summary, notifications });
      } catch {
        if (requestId === latestRequestId) patchState(store, { error: 'تعذر تحميل المتابعات. تحقق من الاتصال ثم أعد المحاولة.' });
      } finally { if (requestId === latestRequestId) patchState(store, { loading: false }); }
    };
    return { load, async selectBucket(bucket: FollowUpBucket): Promise<void> {
      patchState(store, { bucket, items: [] });
      await load();
    },
    async close(id: string, outcome: 'contacted' | 'no_answer' | 'closed'): Promise<void> {
      await firstValueFrom(http.post(`/api/v1/follow-ups/${id}/close`, { outcome }));
      await load();
    },
    async reschedule(id: string, localValue: string): Promise<void> {
      const dueAt = cairoLocalToUtc(localValue);
      if (!localValue || Number.isNaN(dueAt.getTime())) throw new Error('موعد المتابعة غير صالح');
      await firstValueFrom(http.patch(`/api/v1/follow-ups/${id}`, { dueAt: dueAt.toISOString() }));
      await load();
    },
    async updateNote(id: string, note: string): Promise<void> {
      await firstValueFrom(http.patch(`/api/v1/follow-ups/${id}`, { note }));
      await load();
    },
    async assignOwner(id: string, ownerUserId: string): Promise<void> {
      await firstValueFrom(http.patch(`/api/v1/follow-ups/${id}`, { ownerUserId }));
      await load();
    },
    async markRead(id: string): Promise<void> {
      await firstValueFrom(http.patch(`/api/v1/follow-ups/notifications/${id}/read`, {}));
      patchState(store, { notifications: store.notifications().map(item => item._id === id ? { ...item, readAt: new Date().toISOString() } : item) });
    }
    };
  })
);
