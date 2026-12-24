import { inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type ReportAccountOption, type ReportMetricsView, type ReportSettingsView, type ReportUserOption } from '@hala/shared';
import { cairoLocalToUtc, toCairoLocalInput } from '../follow-ups/follow-up-time';

interface ReportsState {
  featureEnabled: boolean;
  accounts: ReportAccountOption[];
  users: ReportUserOption[];
  selectedAccountId: string;
  selectedUserId: string;
  fromDate: string;
  toDate: string;
  report: ReportMetricsView | null;
  settings: ReportSettingsView | null;
  loading: boolean;
  error: string | null;
}

function nextDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function initialRange(): { fromDate: string; toDate: string } {
  const today = toCairoLocalInput(new Date().toISOString()).slice(0, 10);
  const [year, month, day] = today.split('-').map(Number);
  const start = new Date(Date.UTC(year!, month! - 1, day! - 29));
  return { fromDate: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`,
    toDate: today };
}

export const ReportsStore = signalStore(
  { providedIn: 'root' },
  withState<ReportsState>({ featureEnabled: false, accounts: [], users: [], selectedAccountId: '', selectedUserId: '',
    ...initialRange(), report: null, settings: null, loading: false, error: null }),
  withMethods((store, http = inject(HttpClient)) => {
    let latestReportRequest = 0;
    const queryParams = (): HttpParams | null => {
      const from = cairoLocalToUtc(`${store.fromDate()}T00:00`);
      const to = cairoLocalToUtc(`${nextDate(store.toDate())}T00:00`);
      if (!store.fromDate() || !store.toDate() || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return null;
      let params = new HttpParams().set('from', from.toISOString()).set('to', to.toISOString());
      if (store.selectedAccountId()) params = params.set('accountId', store.selectedAccountId());
      if (store.selectedUserId()) params = params.set('userId', store.selectedUserId());
      return params;
    };
    return {
      async init(): Promise<void> {
        patchState(store, { loading: true, error: null });
        try {
          const capability = await firstValueFrom(http.get<{ enabled: boolean }>('/api/v1/reports/capabilities'));
          patchState(store, { featureEnabled: capability.enabled });
          if (!capability.enabled) return;
          const [accounts, settings, users] = await Promise.all([
            firstValueFrom(http.get<ReportAccountOption[]>('/api/v1/reports/accounts')),
            firstValueFrom(http.get<ReportSettingsView>('/api/v1/reports/settings')),
            firstValueFrom(http.get<ReportUserOption[]>('/api/v1/reports/users'))
          ]);
          patchState(store, { accounts, settings, users });
          await this.loadReport();
        } catch { patchState(store, { error: 'تعذر تحميل التقارير. تحقق من صلاحيتك واتصال الخدمة.' }); }
        finally { patchState(store, { loading: false }); }
      },
      async setAccount(accountId: string): Promise<void> {
        patchState(store, { selectedAccountId: accountId, report: null });
        try {
          const params = accountId ? new HttpParams().set('accountId', accountId) : new HttpParams();
          const users = await firstValueFrom(http.get<ReportUserOption[]>('/api/v1/reports/users', { params }));
          patchState(store, { users, selectedUserId: users.some(user => user._id === store.selectedUserId()) ? store.selectedUserId() : '' });
        } catch { patchState(store, { users: [], selectedUserId: '', error: 'تعذر تحميل موظفي رقم واتساب المحدد.' }); }
        await this.loadReport();
      },
      async setEmployee(userId: string): Promise<void> { patchState(store, { selectedUserId: userId }); await this.loadReport(); },
      async setDates(fromDate: string, toDate: string): Promise<void> { patchState(store, { fromDate, toDate }); await this.loadReport(); },
      async loadReport(): Promise<void> {
        const params = queryParams();
        if (!params) { patchState(store, { report: null, error: 'حدد فترة صحيحة؛ تاريخ النهاية يجب ألا يسبق البداية.' }); return; }
        const from = new Date(params.get('from')!); const to = new Date(params.get('to')!);
        if (to.getTime() - from.getTime() > 90 * 86_400_000 + 2 * 3_600_000) { patchState(store, { report: null, error: 'لا يمكن أن تتجاوز فترة التقرير 90 يومًا.' }); return; }
        const requestId = ++latestReportRequest;
        patchState(store, { loading: true, error: null });
        try {
          const report = await firstValueFrom(http.get<ReportMetricsView>('/api/v1/reports', { params }));
          if (requestId === latestReportRequest) patchState(store, { report });
        } catch { if (requestId === latestReportRequest) patchState(store, { error: 'تعذر احتساب المؤشرات؛ جرّب نطاقًا أقصر أو رقمًا واحدًا.' }); }
        finally { if (requestId === latestReportRequest) patchState(store, { loading: false }); }
      },
      async saveSettings(input: Pick<ReportSettingsView, 'weeklyHours' | 'holidays'>): Promise<void> {
        patchState(store, { loading: true, error: null });
        try { patchState(store, { settings: await firstValueFrom(http.patch<ReportSettingsView>('/api/v1/reports/settings', input)) });
          await this.loadReport();
        } catch { patchState(store, { error: 'تعذر حفظ ساعات العمل أو العطلات. تحقق من الأيام والأوقات المدخلة.' }); }
        finally { patchState(store, { loading: false }); }
      },
      async exportCsv(): Promise<void> {
        const params = queryParams();
        if (!params) { patchState(store, { error: 'حدد فترة صحيحة قبل التصدير.' }); return; }
        try {
          const blob = await firstValueFrom(http.get('/api/v1/reports/export', { params, responseType: 'blob' }));
          const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
          anchor.href = url; anchor.download = 'hala-management-report.csv'; anchor.click(); URL.revokeObjectURL(url);
        } catch { patchState(store, { error: 'تعذر تصدير التقرير؛ تأكد من صلاحية التصدير.' }); }
      }
    };
  })
);
