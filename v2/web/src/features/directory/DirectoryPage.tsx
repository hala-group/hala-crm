import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { MessageSquare, RotateCw, Upload } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  assignDirectory,
  deleteDirectory,
  searchDirectory,
  type DirectoryFilter,
  type DirectoryItem,
  type DirectoryPage as Page,
} from '../../core/api/directory.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { DIRECTORIES, type DirectoryKind } from '../../core/utils/directory';
import { isAdminRole, isSupervisorRole, isSupportRole } from '../../core/utils/permissions';
import {
  Alert,
  Button,
  Checkbox,
  PageModule,
  Pagination,
  SearchField,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../ui';
import { DomainChip } from '../domains/DomainChip';
import { ConfirmActionModal } from '../settings/modals/ConfirmActionModal';
import { DirectoryImport } from './DirectoryImport';
import { OwnerPicker } from './OwnerPicker';

/** Companies and individuals the team means to contact. Each tab starts afresh. */
export function DirectoryPage({ kind }: { kind: DirectoryKind }) {
  return (
    <div className="directory-page">
      <nav className="segmented-tabs" aria-label="الدليل">
        {Object.entries(DIRECTORIES).map(([key, { path, text }]) => (
          <NavLink key={key} to={`/directory/${path}`} className={({ isActive }) => `segmented-tab ${isActive ? 'active' : ''}`}>
            {text.title}
          </NavLink>
        ))}
      </nav>
      <DirectoryList key={kind} kind={kind} />
    </div>
  );
}

function DirectoryList({ kind }: { kind: DirectoryKind }) {
  const { text } = DIRECTORIES[kind];
  const { user } = useAuth();
  const { selectedId, version, canWork } = useDomains();
  const canManage = isAdminRole(user?.role) || isSupervisorRole(user?.role);

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');
  const [owner, setOwner] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [result, setResult] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  const [users, setUsers] = useState<TeamUser[]>([]);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Map<string, DirectoryItem>>(new Map());
  const [allMatching, setAllMatching] = useState(false);
  const [bulkOwners, setBulkOwners] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState('');

  const filter = useMemo<DirectoryFilter>(
    () => ({
      kind,
      ...(selectedId ? { domain_id: selectedId } : {}),
      ...(query ? { query } : {}),
      ...(country ? { country } : {}),
      ...(owner ? { owner } : {}),
    }),
    [kind, selectedId, query, country, owner],
  );

  const clearSelection = useCallback(() => {
    setSelected(new Map());
    setAllMatching(false);
    setBulkOwners([]);
  }, []);
  /** Any other filter starts at the first page with nothing selected. */
  const filterBy = useCallback((apply: () => void) => {
    apply();
    setPage(1);
    setDone('');
    clearSelection();
  }, [clearSelection]);
  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    const text = search.trim();
    if (text === query) return;
    const timer = window.setTimeout(() => filterBy(() => setQuery(text)), 300);
    return () => window.clearTimeout(timer);
  }, [search, query, filterBy]);

  // The countries of another domain are different ones.
  useEffect(() => filterBy(() => setCountry('')), [version, filterBy]);

  useEffect(() => {
    if (!canManage) return;
    getUsers().then(setUsers).catch(() => setUsers([]));
  }, [canManage, version]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    searchDirectory({ ...filter, page, pageSize })
      .then((next) => {
        if (cancelled) return;
        setResult(next);
        if (page > 1 && page > next.meta.totalPages) setPage(Math.max(1, next.meta.totalPages));
      })
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'تعذر تحميل الدليل. تحقق من الاتصال ثم حاول مرة أخرى.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, page, pageSize, version, attempt]);

  const items = result?.data ?? [];
  const total = result?.meta.total ?? 0;
  const count = allMatching ? total : selected.size;
  const isPageSelected = items.length > 0 && items.every(({ id }) => allMatching || selected.has(id));

  /** Whom the user may give records to. */
  const owners = useMemo(
    () =>
      users
        .filter(({ id, role, is_active, supervisor_id }) =>
          is_active && !isSupportRole(role) && (isAdminRole(user?.role) || id === user?.id || supervisor_id === user?.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [users, user],
  );
  const bulkCandidates = useMemo(() => {
    const domainIds = allMatching ? [selectedId] : [...new Set([...selected.values()].map(({ domain_id }) => domain_id))];
    return owners.filter((candidate) => domainIds.every((id) => canWork(candidate, id)));
  }, [owners, selected, allMatching, selectedId, canWork]);

  const toggle = (item: DirectoryItem) =>
    setSelected((current) => {
      const next = new Map(current);
      if (!next.delete(item.id)) next.set(item.id, item);
      return next;
    });
  const togglePage = () => {
    setAllMatching(false);
    setSelected((current) => {
      const next = new Map(isPageSelected && allMatching ? [] : current);
      for (const item of items) {
        if (isPageSelected) next.delete(item.id);
        else next.set(item.id, item);
      }
      return next;
    });
  };

  const change = async (work: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const message = await work();
      clearSelection();
      setDone(message);
      reload();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ الإجراء. تحقق من الاتصال ثم حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  const selection = { ...filter, expected_count: count, ...(allMatching ? {} : { ids: [...selected.keys()] }) };
  const assign = (owner_ids: string[]) =>
    change(async () => {
      const { assigned } = await assignDirectory({ ...selection, owner_ids });
      return owner_ids.length ? `أُسند ${assigned} ${text.unit}.` : `أصبح ${assigned} ${text.unit} بدون مسؤول.`;
    });
  const remove = () => change(async () => `حُذف ${(await deleteDirectory(selection)).deleted} ${text.unit}.`);

  if (importing)
    return <DirectoryImport kind={kind} owners={owners} onImported={reload} onClose={() => { setImporting(false); clearSelection(); }} />;

  const isFiltered = Boolean(query || country || owner);
  const ownerTabs = [
    { value: '', label: 'الكل' },
    { value: 'me', label: 'المسند لي' },
    { value: 'unassigned', label: 'غير المسند' },
  ];
  const countries = result?.countries ?? [];

  return (
    <>
      <PageModule
        headerAction={
          <div className="directory-toolbar">
            <SearchField value={search} onChange={setSearch} placeholder={text.searchPlaceholder} />
            {(countries.length > 1 || country) && (
              <div className="directory-country">
                <Select
                  ariaLabel="الدولة"
                  value={country}
                  onChange={(value) => filterBy(() => setCountry(value))}
                  searchable={countries.length > 8}
                  options={[{ value: '', label: 'كل الدول' }, ...countries.map((name) => ({ value: name, label: name }))]}
                />
              </div>
            )}
            {canManage && (
              <div className="segmented-tabs" role="group" aria-label="الإسناد">
                {ownerTabs.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={owner === value}
                    className={`segmented-tab ${owner === value ? 'active' : ''}`}
                    onClick={() => filterBy(() => setOwner(value))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="directory-actions">
              <Button icon={<RotateCw size={15} />} aria-label="تحديث" title="تحديث" loading={loading} onClick={reload} />
              {canManage && (
                <Button variant="primary" icon={<Upload size={15} />} onClick={() => { setDone(''); setImporting(true); }}>
                  استيراد ملف
                </Button>
              )}
            </div>
          </div>
        }
        noPadding
        footer={
          result && total > 0 ? (
            <Pagination
              page={result.meta.page}
              totalPages={result.meta.totalPages}
              totalItems={total}
              pageSize={pageSize}
              loading={loading}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            />
          ) : undefined
        }
      >
        {(error || done) && (
          <div className="directory-message">
            {error ? <Alert tone="critical">{error}</Alert> : <Alert tone="positive">{done}</Alert>}
          </div>
        )}
        {items.length > 0 ? (
          <Table className="directory-table">
            <TableHead>
              <TableRow>
                {canManage && (
                  <TableHeaderCell style={{ width: 44 }}>
                    <Checkbox
                      checked={isPageSelected}
                      indeterminate={!isPageSelected && items.some(({ id }) => selected.has(id))}
                      onChange={togglePage}
                      ariaLabel="تحديد كل الصفحة"
                    />
                  </TableHeaderCell>
                )}
                <TableHeaderCell>الاسم</TableHeaderCell>
                <TableHeaderCell>{text.detail}</TableHeaderCell>
                <TableHeaderCell>التواصل</TableHeaderCell>
                <TableHeaderCell>المسؤول</TableHeaderCell>
                <TableHeaderCell><span className="sr-only">إجراءات</span></TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  {canManage && (
                    <TableCell>
                      <Checkbox
                        checked={allMatching || selected.has(item.id)}
                        disabled={allMatching}
                        onChange={() => toggle(item)}
                        ariaLabel={`تحديد ${item.name}`}
                      />
                    </TableCell>
                  )}
                  <TableCell>
                    <strong className="directory-name">{item.name}</strong> <DomainChip domainId={item.domain_id} />
                    {item.country && <div className="directory-hint">{item.country}</div>}
                    {item.notes && <div className="directory-hint directory-notes" title={item.notes}>{item.notes}</div>}
                  </TableCell>
                  <TableCell>{item.detail || <span className="directory-hint">—</span>}</TableCell>
                  <TableCell>
                    {item.whatsapp && <div><bdi dir="ltr">{item.whatsapp}</bdi></div>}
                    {item.email && <div><bdi dir="ltr">{item.email}</bdi></div>}
                    {!item.whatsapp && !item.email && <span className="directory-hint">لا توجد بيانات تواصل</span>}
                  </TableCell>
                  <TableCell>{item.owner_name || <span className="directory-hint">{text.noOwner}</span>}</TableCell>
                  <TableCell align="end">
                    {item.whatsapp && (
                      <Link
                        className="stripe-btn stripe-btn-secondary directory-chat"
                        to={`/inbox?phone=${encodeURIComponent(item.whatsapp)}`}
                        aria-label={`محادثة ${item.name}`}
                      >
                        <MessageSquare size={14} aria-hidden="true" /> محادثة
                      </Link>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : loading ? (
          <div className="empty-box">جاري التحميل...</div>
        ) : !error ? (
          <div className="empty-box">
            <p>{isFiltered ? text.noneFiltered : text.none}</p>
            {isFiltered ? (
              <Button onClick={() => { setSearch(''); filterBy(() => { setQuery(''); setCountry(''); setOwner(''); }); }}>مسح التصفية</Button>
            ) : (
              <p className="directory-hint">
                {canManage ? 'ابدأ باستيراد ملف Excel أو CSV. لن تُرسل أي رسالة تلقائيًا.' : 'سيظهر هنا ما يُسند إليك.'}
              </p>
            )}
          </div>
        ) : null}
      </PageModule>

      {canManage && count > 0 && (
        <section className="directory-bulk" aria-label="إجراءات السجلات المحددة">
          <div className="directory-actions">
            <strong>{count} {text.unit}</strong>
            {!allMatching && isPageSelected && total > count && (
              <Button variant="ghost" size="sm" onClick={() => setAllMatching(true)}>تحديد كل النتائج ({total})</Button>
            )}
            <Button variant="ghost" size="sm" onClick={clearSelection}>إلغاء التحديد</Button>
          </div>
          <OwnerPicker label="إسناد إلى" owners={bulkCandidates} selected={bulkOwners} onChange={setBulkOwners} />
          <div className="directory-actions">
            <Button variant="primary" size="sm" disabled={busy || !bulkOwners.length} onClick={() => void assign(bulkOwners)}>
              {bulkOwners.length > 1 ? 'توزيع بالتناوب' : 'إسناد'}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void assign([])}>إزالة المسؤول</Button>
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirming(true)}>حذف</Button>
          </div>
        </section>
      )}
      <ConfirmActionModal
        open={confirming}
        title="حذف من الدليل"
        message={`سيُحذف ${count} ${text.unit} من الدليل نهائيًا. العملاء والمحادثات لا تتأثر.`}
        confirmText="حذف"
        loading={busy}
        onConfirm={remove}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
