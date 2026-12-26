import { inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { type CompanyAssigneeView } from '@hala/shared';
import { ApiError } from '../../core/api-error';
import { DIRECTORY, type DirectoryCommit, type DirectoryImportPreview, type DirectoryImportRow, type DirectoryItem } from './directory';

export interface DirectoryHeaderPreview { headers: string[]; sampleRows: Array<{ rowNumber: number; cells: string[] }> }
export interface DirectoryFilters { q: string; country: string; owner: '' | 'me' | 'unassigned' }
export interface DirectoryCapabilities { enabled: boolean }

type ApiRecord = Record<string, unknown>;
interface ApiList { items: ApiRecord[]; total: number; page: number; pageSize: number; countries: string[] }
type ApiPreview = Omit<DirectoryImportPreview, 'rows'> & { rows: Array<ApiRecord & { candidates: ApiRecord[] }> };

/** Provided by each directory page together with its DIRECTORY. */
export const DirectoryStore = signalStore(
  withState<{ items: DirectoryItem[]; total: number; page: number; pageSize: number; countries: string[]; filters: DirectoryFilters; assignees: CompanyAssigneeView[]; accountId: string | null;
    headerPreview: DirectoryHeaderPreview | null; importPreview: DirectoryImportPreview | null;
    featureEnabled: boolean; conflictRowNumber: number | null; loading: boolean; error: string | null }>(
    { items: [], total: 0, page: 1, pageSize: 50, countries: [], filters: { q: '', country: '', owner: '' }, assignees: [], accountId: null, headerPreview: null, importPreview: null,
      featureEnabled: false, conflictRowNumber: null, loading: false, error: null }
  ),
  withMethods((store, http = inject(HttpClient), directory = inject(DIRECTORY)) => {
    const { api, keys, text } = directory;
    const toItem = (record: ApiRecord): DirectoryItem =>
      ({ ...record, name: record[keys.name], detail: record[keys.detail] }) as unknown as DirectoryItem;
    const toPreview = (preview: ApiPreview): DirectoryImportPreview => ({ ...preview,
      rows: preview.rows.map(row => ({ ...row, name: row[keys.name],
        candidates: row.candidates.map(candidate => ({ ...candidate, record: toItem(candidate[keys.record] as ApiRecord) })) }) as unknown as DirectoryImportRow) });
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
      const result = await firstValueFrom(http.get<ApiList>(api, { params }));
      if (requestId === latestList) patchState(store, { items: result.items.map(toItem), total: result.total, page: result.page,
        pageSize: result.pageSize, countries: result.countries });
    };
    const activeFilter = () => {
      const { q, country, owner } = store.filters();
      return { ...(q ? { q } : {}), ...(country ? { country } : {}), ...(owner ? { owner } : {}) };
    };
    return {
    async loadCapabilities(): Promise<void> {
      const capabilities = await firstValueFrom(http.get<DirectoryCapabilities>(`${api}/capabilities`));
      patchState(store, { featureEnabled: capabilities.enabled });
    },
    async load(accountId: string): Promise<void> {
      patchState(store, { accountId, loading: true, error: null, items: [], total: 0, countries: [],
        filters: { q: '', country: '', owner: '' }, importPreview: null, headerPreview: null });
      try { await loadList(); } catch { patchState(store, { error: text.loadFailed }); }
      finally { patchState(store, { loading: false }); }
    },
    async browse(filters: Partial<DirectoryFilters>, page = 1): Promise<void> {
      patchState(store, { filters: { ...store.filters(), ...filters }, loading: true, error: null });
      try { await loadList(page); }
      catch { patchState(store, { error: text.listFailed }); }
      finally { patchState(store, { loading: false }); }
    },
    async assign(ids: string[] | null, ownerUserIds: string[]): Promise<number | null> {
      patchState(store, { loading: true, error: null });
      try {
        const result = await firstValueFrom(http.post<{ assigned: number }>(`${api}/assign`, {
          accountId: store.accountId(), ownerUserIds, ...(ids ? { [keys.ids]: ids } : { filter: activeFilter() })
        }));
        await loadList();
        return result.assigned;
      } catch { patchState(store, { error: 'تعذر الإسناد. تأكد أن الموظف نشط وله وصول إلى رقم واتساب المحدد.' }); return null; }
      finally { patchState(store, { loading: false }); }
    },
    async remove(ids: string[] | null, expectedCount: number): Promise<number | null> {
      patchState(store, { loading: true, error: null });
      let deleted: number | null = null;
      try {
        deleted = (await firstValueFrom(http.post<{ deleted: number }>(`${api}/delete`, {
          accountId: store.accountId(), expectedCount, ...(ids ? { [keys.ids]: ids } : { filter: activeFilter() })
        }))).deleted;
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        patchState(store, { error: status === 409 ? text.deleteChanged
          : status === 403 ? text.deleteDenied : 'تعذر تأكيد الحذف. راجع القائمة ثم أعد المحاولة.' });
      }
      try { await loadList(); }
      catch { patchState(store, { error: store.error() ?? text.deletedNotRefreshed }); }
      finally { patchState(store, { loading: false }); }
      return deleted;
    },
    async loadAssignees(accountId: string): Promise<void> {
      const params = new HttpParams().set('accountId', accountId);
      patchState(store, { assignees: await firstValueFrom(http.get<CompanyAssigneeView[]>(`${api}/assignees`, { params })) });
    },
    async inspectFile(accountId: string, file: File): Promise<void> {
      const form = new FormData(); form.append('accountId', accountId); form.append('file', file, file.name);
      patchState(store, { loading: true, error: null, headerPreview: null, importPreview: null });
      try {
        patchState(store, { headerPreview: await firstValueFrom(http.post<DirectoryHeaderPreview>(`${api}/imports/preview`, form)) });
      } catch { patchState(store, { error: 'تعذرت قراءة الملف. استخدم CSV بترميز UTF-8 أو XLSX بحد أقصى 500 صف.' }); }
      finally { patchState(store, { loading: false }); }
    },
    async previewFile(accountId: string, file: File, mapping: Record<string, number>): Promise<void> {
      const form = new FormData(); form.append('accountId', accountId); form.append('mapping', JSON.stringify(mapping));
      form.append('file', file, file.name);
      patchState(store, { loading: true, error: null, importPreview: null });
      try {
        patchState(store, { importPreview: toPreview(await firstValueFrom(http.post<ApiPreview>(`${api}/imports/preview`, form))) });
      } catch { patchState(store, { error: text.previewFailed }); }
      finally { patchState(store, { loading: false }); }
    },
    async commit(batchId: string, input: DirectoryCommit): Promise<void> {
      patchState(store, { loading: true, error: null });
      try {
        const preview = toPreview(await firstValueFrom(http.post<ApiPreview>(`${api}/imports/${batchId}/commit`, { assignment: input.assignment,
          decisions: input.decisions.map(({ matchId, ...decision }) => ({ ...decision, ...(matchId ? { [keys.matchId]: matchId } : {}) })) })));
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
