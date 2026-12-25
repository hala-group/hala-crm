import { inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type CompanyAssigneeView, type CompanyImportCommitInput, type CompanyImportPreviewView,
  type CompanyListView, type CompanyView } from '@hala/shared';
import { ApiError } from '../../core/api-error';

export interface CompanyHeaderPreview { headers: string[]; sampleRows: Array<{ rowNumber: number; cells: string[] }> }
export interface CompanyFilters { q: string; country: string; owner: '' | 'me' | 'unassigned' }
export interface CompanyCapabilities { enabled: boolean }

export const CompaniesStore = signalStore(
  { providedIn: 'root' },
  withState<{ companies: CompanyView[]; total: number; page: number; pageSize: number; countries: string[]; filters: CompanyFilters; assignees: CompanyAssigneeView[]; accountId: string | null;
    headerPreview: CompanyHeaderPreview | null; importPreview: CompanyImportPreviewView | null;
    featureEnabled: boolean; conflictRowNumber: number | null; loading: boolean; error: string | null }>(
    { companies: [], total: 0, page: 1, pageSize: 50, countries: [], filters: { q: '', country: '', owner: '' }, assignees: [], accountId: null, headerPreview: null, importPreview: null,
      featureEnabled: false, conflictRowNumber: null, loading: false, error: null }
  ),
  withMethods((store, http = inject(HttpClient)) => {
    let latestList = 0;
    const loadList = async (page = 1): Promise<void> => {
      const accountId = store.accountId();
      if (!accountId) return;
      const requestId = ++latestList;
      const { q, country, owner } = store.filters();
      let params = new HttpParams().set('accountId', accountId).set('page', page);
      if (q) params = params.set('q', q);
      if (country) params = params.set('country', country);
      if (owner) params = params.set('owner', owner);
      const result = await firstValueFrom(http.get<CompanyListView>('/api/v1/companies', { params }));
      if (requestId === latestList) patchState(store, { companies: result.items, total: result.total, page: result.page,
        pageSize: result.pageSize, countries: result.countries });
    };
    const activeFilter = () => {
      const { q, country, owner } = store.filters();
      return { ...(q ? { q } : {}), ...(country ? { country } : {}), ...(owner ? { owner } : {}) };
    };
    return {
    async loadCapabilities(): Promise<void> {
      const capabilities = await firstValueFrom(http.get<CompanyCapabilities>('/api/v1/companies/capabilities'));
      patchState(store, { featureEnabled: capabilities.enabled });
    },
    async load(accountId: string): Promise<void> {
      patchState(store, { accountId, loading: true, error: null, companies: [], total: 0, countries: [],
        filters: { q: '', country: '', owner: '' }, importPreview: null, headerPreview: null });
      try { await loadList(); } catch { patchState(store, { error: 'تعذر تحميل الشركات؛ تحقق من صلاحية رقم واتساب ثم أعد المحاولة.' }); }
      finally { patchState(store, { loading: false }); }
    },
    async browse(filters: Partial<CompanyFilters>, page = 1): Promise<void> {
      patchState(store, { filters: { ...store.filters(), ...filters }, loading: true, error: null });
      try { await loadList(page); }
      catch { patchState(store, { error: 'تعذر تحميل الشركات. تحقق من الاتصال ثم أعد المحاولة.' }); }
      finally { patchState(store, { loading: false }); }
    },
    async assign(companyIds: string[] | null, ownerUserIds: string[]): Promise<number | null> {
      patchState(store, { loading: true, error: null });
      try {
        const result = await firstValueFrom(http.post<{ assigned: number }>('/api/v1/companies/assign', {
          accountId: store.accountId(), ownerUserIds, ...(companyIds ? { companyIds } : { filter: activeFilter() })
        }));
        await loadList();
        return result.assigned;
      } catch { patchState(store, { error: 'تعذر الإسناد. تأكد أن الموظف نشط وله وصول إلى رقم واتساب المحدد.' }); return null; }
      finally { patchState(store, { loading: false }); }
    },
    async remove(companyIds: string[] | null, expectedCount: number): Promise<number | null> {
      patchState(store, { loading: true, error: null });
      let deleted: number | null = null;
      try {
        deleted = (await firstValueFrom(http.post<{ deleted: number }>('/api/v1/companies/delete', {
          accountId: store.accountId(), expectedCount, ...(companyIds ? { companyIds } : { filter: activeFilter() })
        }))).deleted;
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        patchState(store, { error: status === 409 ? 'تغيّرت قائمة الشركات، ولم يُحذف شيء. راجع القائمة ثم حدد من جديد.'
          : status === 403 ? 'ليس لديك صلاحية حذف الشركات على هذا الرقم.' : 'تعذر تأكيد الحذف. راجع القائمة ثم أعد المحاولة.' });
      }
      try { await loadList(); }
      catch { patchState(store, { error: store.error() ?? 'حُذفت الشركات، لكن تعذر تحديث القائمة. اضغط تحديث.' }); }
      finally { patchState(store, { loading: false }); }
      return deleted;
    },
    async loadAssignees(accountId: string): Promise<void> {
      const params = new HttpParams().set('accountId', accountId);
      patchState(store, { assignees: await firstValueFrom(http.get<CompanyAssigneeView[]>('/api/v1/companies/assignees', { params })) });
    },
    async inspectFile(accountId: string, file: File): Promise<void> {
      const form = new FormData(); form.append('accountId', accountId); form.append('file', file, file.name);
      patchState(store, { loading: true, error: null, headerPreview: null, importPreview: null });
      try {
        patchState(store, { headerPreview: await firstValueFrom(http.post<CompanyHeaderPreview>('/api/v1/companies/imports/preview', form)) });
      } catch { patchState(store, { error: 'تعذرت قراءة الملف. استخدم CSV بترميز UTF-8 أو XLSX بحد أقصى 500 صف.' }); }
      finally { patchState(store, { loading: false }); }
    },
    async previewFile(accountId: string, file: File, mapping: Record<string, number>): Promise<void> {
      const form = new FormData(); form.append('accountId', accountId); form.append('mapping', JSON.stringify(mapping));
      form.append('file', file, file.name);
      patchState(store, { loading: true, error: null, importPreview: null });
      try {
        patchState(store, { importPreview: await firstValueFrom(http.post<CompanyImportPreviewView>('/api/v1/companies/imports/preview', form)) });
      } catch { patchState(store, { error: 'تعذرت معاينة الملف. تأكد من تعيين عمود اسم الشركة والدولة وعدم تكرار الأعمدة.' }); }
      finally { patchState(store, { loading: false }); }
    },
    async commit(batchId: string, input: CompanyImportCommitInput): Promise<void> {
      patchState(store, { loading: true, error: null });
      try {
        const preview = await firstValueFrom(http.post<CompanyImportPreviewView>(`/api/v1/companies/imports/${batchId}/commit`, input));
        patchState(store, { importPreview: preview, conflictRowNumber: null });
        await loadList();
      } catch (error) {
        const body = error instanceof ApiError && typeof error.body === 'object' && error.body !== null
          ? error.body as { message?: string | string[]; batchStatus?: string; rowNumber?: number } : undefined;
        const message = Array.isArray(body?.message) ? body.message.join('، ') : body?.message;
        const importPreview = body?.batchStatus === 'processing' && store.importPreview()
          ? { ...store.importPreview()!, status: 'processing' as const } : store.importPreview();
        patchState(store, { importPreview, conflictRowNumber: body?.rowNumber ?? null,
          error: message || 'تعذر اعتماد الدفعة. راجع قرارات الصفوف ثم أعد المحاولة؛ الدفعات المنفذة لا تُكرر.' });
      }
      finally { patchState(store, { loading: false }); }
    },
    clearImport(): void { patchState(store, { headerPreview: null, importPreview: null, conflictRowNumber: null, error: null }); }
    };
  })
);
