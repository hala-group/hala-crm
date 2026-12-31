import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  Clock,
  FileSpreadsheet,
  ListChecks,
  Filter,
  Kanban,
  List,
  Plus,
  RefreshCw,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  createLead,
  getLeads,
  updateLead,
  updateLeadStage,
  type LeadItem,
  type LeadStage,
} from '../../core/api/leads.api';
import { getCurrentBatch, type CurrentBatch } from '../../core/api/lead-distributions.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useCompany } from '../../core/context/CompanyContext';
import { getStageMeta, withoutBatch } from '../../core/utils/leads';
import { countriesFrom, normalizePhoneForSubmit, validatePhoneField } from '../../core/utils/order-wizard';
import { WizardPhoneField } from '../orders/components/WizardPhoneField';
import { apiErrorMessage } from '../../core/api/client';
import { isAdminRole } from '../../core/utils/permissions';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains, useNewRecordDomain } from '../../core/context/DomainContext';
import {
  formatPhoneNumber,
  matchesPhone,
  normalizeSearchText,
} from '../../core/utils/format';
import {
  ActionMenu,
  Alert,
  Avatar,
  Badge,
  Button,
  Checkbox,
  DateTimeField,
  Modal,
  PageModule,
  SearchField,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextArea,
  TextField,
  type ActionMenuItem,
} from '../../ui';
import { KanbanView } from './components/KanbanView';
import { DomainChip } from '../domains/DomainChip';
import { DomainSelect } from '../domains/DomainSelect';
import { BulkImportLeadsModal } from './components/BulkImportLeadsModal';
import { CurrentBatchPanel } from './components/CurrentBatchPanel';
import { LeadDetailModal } from './components/LeadDetailModal';
import { ContactOutcomeModal } from './components/ContactOutcomeModal';
import { ServiceChips } from './components/ServiceChips';
import { ServicePicker } from './components/ServicePicker';
import { LeadsBulkModals, type BulkActionMode } from './components/LeadsBulkModals';
import {
  INITIAL_LEAD_FILTERS,
  LeadsFilterModal,
  type LeadsFilterState,
} from './components/LeadsFilterModal';

type ViewMode = 'kanban' | 'table';

export function LeadsPage() {
  const { user } = useAuth();
  const {
    version: domainVersion,
    selectedId: chosenDomainId,
    select: selectDomain,
    canWork,
  } = useDomains();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSalesRep = user?.role?.toLowerCase() === 'sales_rep';

  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [batch, setBatch] = useState<CurrentBatch | null>(null);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<LeadsFilterState>(INITIAL_LEAD_FILTERS);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Detail modal state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);

  // Table bulk selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMode, setBulkMode] = useState<BulkActionMode>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Add lead modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const { country: homeCountry } = useCompany();
  const [newCountry, setNewCountry] = useState(homeCountry);
  const [newCity, setNewCity] = useState('');
  const [newStage, setNewStage] = useState<LeadStage>('interested');
  const [newFollowUp, setNewFollowUp] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newServiceIds, setNewServiceIds] = useState<string[]>([]);
  const newDomain = useNewRecordDomain();
  const [domainTouched, setDomainTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const latestLoad = useRef(0);
  const loadLeads = useCallback(async () => {
    latestLoad.current += 1;
    const current = latestLoad.current;
    setIsLoading(true);
    setError(null);
    try {
      // Asking for the batch may open the next one, whose leads belong in the list below.
      const nextBatch = await getCurrentBatch().catch(() => null);
      const data = await getLeads();
      if (current !== latestLoad.current) return;
      setBatch(nextBatch);
      setLeads(data);
    } catch {
      if (current === latestLoad.current) setError('تعذّر تحميل قائمة العملاء المحتملين.');
    } finally {
      if (current === latestLoad.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    setSelectedIds([]);
    void loadLeads();
  }, [loadLeads, domainVersion]);

  useEffect(() => {
    getUsers()
      .then((u) => setTeamUsers(u.filter((x) => x.is_active !== false)))
      .catch(() => setTeamUsers([]));
  }, []);

  /** Users who can take every selected lead. */
  const bulkAssignees = useMemo(() => {
    const domainIds = new Set(leads.filter((l) => selectedIds.includes(l.id)).map((l) => l.domainId));
    return teamUsers.filter((u) => [...domainIds].every((id) => canWork(u, id)));
  }, [leads, selectedIds, teamUsers, canWork]);

  useEffect(() => {
    const q = searchParams.get('q');
    const leadId = searchParams.get('leadId');
    const action = searchParams.get('action');
    if (q) {
      setSearch(q);
    }
    if (leadId) {
      setSelectedId(leadId);
    }
    if (action === 'new') {
      setAddOpen(true);
      setSearchParams((prev) => {
        prev.delete('action');
        return prev;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // The link may lead to a lead of another domain than the chosen one.
  const linkedLeadId = searchParams.get('leadId');
  useEffect(() => {
    if (!linkedLeadId || isLoading || error || leads.some((l) => l.id === linkedLeadId)) return;
    if (chosenDomainId) selectDomain(null);
    else setError('العميل المحتمل المطلوب غير موجود أو غير متاح لك.');
  }, [linkedLeadId, isLoading, error, chosenDomainId, leads, selectDomain]);

  const activeFiltersCount = useMemo(() => {
    return Object.values(filters).filter((v) => v !== 'all').length;
  }, [filters]);

  const filteredLeads = useMemo(() => {
    const q = normalizeSearchText(search);

    const isNarrowed = Boolean(search.trim()) || activeFiltersCount > 0;
    return withoutBatch(leads, batch?.leads ?? [], isNarrowed).filter((lead) => {
      // 1. Search
      if (search.trim()) {
        const match =
          matchesPhone(lead.phone, search) ||
          normalizeSearchText(lead.name).includes(q) ||
          normalizeSearchText(lead.location).includes(q) ||
          normalizeSearchText(lead.repName).includes(q);
        if (!match) return false;
      }

      // 2. Stage
      if (filters.stage !== 'all' && lead.stage !== filters.stage) return false;

      // 4. Assigned Rep
      if (filters.rep !== 'all') {
        if (filters.rep === 'unassigned') {
          if (lead.assignedToId) return false;
        } else if (lead.assignedToId !== filters.rep) {
          return false;
        }
      }

      // Service
      if (filters.service !== 'all') {
        const wanted = lead.services.filter((s) => s.status !== 'not_interested');
        if (filters.service === 'none' ? wanted.length : !wanted.some((s) => s.id === filters.service)) return false;
      }

      // 5. Reminder status
      if (filters.reminder !== 'all') {
        if (filters.reminder === 'due' && !lead.isDueForReminder) return false;
        if (filters.reminder === 'stale' && !lead.isStale) return false;
        if (filters.reminder === 'today') {
          if (!lead.followUpDateRaw && !lead.isDueForReminder) return false;
          if (lead.followUpDateRaw) {
            const d = new Date(lead.followUpDateRaw);
            const now = new Date();
            const isToday =
              d.getDate() === now.getDate() &&
              d.getMonth() === now.getMonth() &&
              d.getFullYear() === now.getFullYear();
            if (!isToday && !lead.isDueForReminder) return false;
          }
        }
        if (filters.reminder === 'week') {
          if (!lead.followUpDateRaw) return false;
          const diffDays = (new Date(lead.followUpDateRaw).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
          if (diffDays < 0 || diffDays > 7) return false;
        }
        if (filters.reminder === 'no_reminder' && lead.followUpDateRaw) return false;
      }

      if (filters.country !== 'all' && lead.country !== filters.country) return false;

      // 8. Source
      if (filters.source !== 'all') {
        if (!lead.source || !lead.source.toLowerCase().includes(filters.source.toLowerCase())) {
          return false;
        }
      }

      // 9. Date Range
      if (filters.dateRange !== 'all') {
        if (!lead.createdAt) return false;
        const created = new Date(lead.createdAt).getTime();
        const now = Date.now();
        const dayMs = 24 * 60 * 60 * 1000;
        if (filters.dateRange === 'today') {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          if (created < todayStart.getTime()) return false;
        } else if (filters.dateRange === '7days' && now - created > 7 * dayMs) {
          return false;
        } else if (filters.dateRange === '30days' && now - created > 30 * dayMs) {
          return false;
        } else if (filters.dateRange === 'this_month') {
          const startOfMonth = new Date();
          startOfMonth.setDate(1);
          startOfMonth.setHours(0, 0, 0, 0);
          if (created < startOfMonth.getTime()) return false;
        }
      }

      return true;
    });
  }, [leads, batch, search, filters, activeFiltersCount]);

  const filteredIdSet = useMemo(() => new Set(filteredLeads.map((l) => l.id)), [filteredLeads]);
  const selectedVisibleCount = useMemo(
    () => selectedIds.filter((id) => filteredIdSet.has(id)).length,
    [selectedIds, filteredIdSet]
  );
  const allVisibleSelected =
    filteredLeads.length > 0 && selectedVisibleCount === filteredLeads.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < filteredLeads.length;

  const toggleSelectAllVisible = (checked: boolean) => {
    if (checked) {
      setSelectedIds(filteredLeads.map((l) => l.id));
    } else {
      setSelectedIds([]);
    }
  };

  const toggleSelectOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)
    );
  };

  const runBulkReassign = async (assignedToId: string | null) => {
    setBulkBusy(true);
    setBulkError(null);
    try {
      await Promise.all(selectedIds.map((id) => updateLead(id, { assigned_to: assignedToId })));
      setBulkMode(null);
      setSelectedIds([]);
      await loadLeads();
    } catch (err) {
      setBulkError(apiErrorMessage(err, 'تعذّر إعادة توزيع بعض العملاء.'));
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkFollowUp = async (isoDate: string) => {
    setBulkBusy(true);
    setBulkError(null);
    try {
      await Promise.all(selectedIds.map((id) => updateLead(id, { follow_up_at: isoDate })));
      setBulkMode(null);
      setSelectedIds([]);
      await loadLeads();
    } catch {
      setBulkError('تعذّر تحديث موعد المتابعة لبعض العملاء.');
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkClose = async () => {
    setBulkBusy(true);
    setBulkError(null);
    try {
      await Promise.all(selectedIds.map((id) => updateLeadStage(id, 'closed')));
      setBulkMode(null);
      setSelectedIds([]);
      await loadLeads();
    } catch {
      setBulkError('تعذّر إغلاق بعض العملاء.');
    } finally {
      setBulkBusy(false);
    }
  };

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedId) ?? null,
    [leads, selectedId]
  );
  const contactLead = useMemo(() => leads.find((l) => l.id === contactId) ?? null, [leads, contactId]);

  const handleMoveStage = async (leadId: string, nextStage: LeadStage) => {
    const previous = leads.find((l) => l.id === leadId)?.stage;
    if (!previous || previous === nextStage) return;

    setLeads((prev) =>
      prev.map((l) => (l.id === leadId ? { ...l, stage: nextStage } : l))
    );
    try {
      await updateLeadStage(leadId, nextStage);
    } catch {
      setLeads((prev) =>
        prev.map((l) => (l.id === leadId ? { ...l, stage: previous } : l))
      );
    }
  };

  const handleCreateLead = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPhone.trim()) return;
    const phoneError = validatePhoneField(newCountry, newPhone);
    if (phoneError) {
      setCreateError(phoneError);
      return;
    }
    setDomainTouched(true);
    if (newDomain.isMissing) return;

    setCreating(true);
    setCreateError(null);

    try {
      await createLead({
        domain_id: newDomain.domainId || undefined,
        customer: {
          name: newName.trim(),
          phone: normalizePhoneForSubmit(newCountry, newPhone),
          city: newCity.trim(),
          country: newCountry,
        },
        assigned_to: user?.id ?? null,
        stage: newStage,
        follow_up_at: newFollowUp ? new Date(newFollowUp).toISOString() : undefined,
        notes: newNotes.trim() || undefined,
        service_ids: newServiceIds,
      });

      setNewName('');
      setNewPhone('');
      setNewCountry(homeCountry);
      setNewCity('');
      setNewStage('interested');
      setNewFollowUp('');
      setNewNotes('');
      setNewServiceIds([]);
      newDomain.setDomainId('');
      setDomainTouched(false);
      setAddOpen(false);
      await loadLeads();
    } catch (err) {
      setCreateError(apiErrorMessage(err, 'تعذّر إضافة العميل، تأكد من صحة البيانات.'));
    } finally {
      setCreating(false);
    }
  };

  const actionMenuItems = useMemo<ActionMenuItem[]>(() => {
    const items: ActionMenuItem[] = [
      {
        id: 'toggle-view',
        label: viewMode === 'kanban' ? 'عرض كجدول' : 'عرض ككانبان',
        icon: viewMode === 'kanban' ? <List size={15} /> : <Kanban size={15} />,
        onSelect: () => {
          setSelectedIds([]);
          setViewMode((v) => (v === 'kanban' ? 'table' : 'kanban'));
        },
      },
      {
        id: 'filter',
        label: 'تصفية النتائج',
        icon: <Filter size={15} />,
        badge: activeFiltersCount > 0 ? activeFiltersCount : undefined,
        onSelect: () => setFilterModalOpen(true),
      },
    ];

    if (!isSalesRep) {
      items.push({
        id: 'import',
        label: 'استيراد إكسيل',
        icon: <FileSpreadsheet size={15} />,
        onSelect: () => setImportModalOpen(true),
      });
    }

    items.push({
      id: 'refresh',
      label: isLoading ? 'جاري التحديث...' : 'تحديث البيانات',
      icon: <RefreshCw size={15} />,
      disabled: isLoading,
      onSelect: () => {
        void loadLeads();
      },
    });

    return items;
  }, [viewMode, activeFiltersCount, isSalesRep, isLoading, loadLeads]);

  return (
    <div>
      {/* Header */}
      <div className="dash-header">
        <h2 className="dash-title">العملاء المحتملون</h2>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ActionMenu
            label="إجراءات"
            badge={activeFiltersCount}
            items={actionMenuItems}
          />
          {isAdminRole(user?.role) && (
            <Button size="sm" onClick={() => navigate('/leads/distributions')} icon={<ListChecks size={15} />}>
              توزيع الأرقام
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={() => setAddOpen(true)}
            icon={<Plus size={15} />}
          >
            عميل جديد
          </Button>
        </div>
      </div>

      {batch && (
        <CurrentBatchPanel
          batch={batch}
          onOpen={setSelectedId}
          onRecord={setContactId}
          onShowAllDomains={() => selectDomain(null)}
        />
      )}

      {/* Search Bar */}
      <div style={{ marginBottom: 16 }}>
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="بحث بالاسم، الهاتف، أو المنطقة..."
        />
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="critical">{error}</Alert>
        </div>
      )}

      {/* Main Content: Kanban or Table */}
      {isLoading && leads.length === 0 ? (
        <div className="empty-box" style={{ paddingBlock: 56 }}>
          جاري تحميل العملاء...
        </div>
      ) : viewMode === 'kanban' ? (
        <KanbanView
          leads={filteredLeads}
          onSelectLead={(lead) => setSelectedId(lead.id)}
          onMoveStage={handleMoveStage}
          onRecordContact={(lead) => setContactId(lead.id)}
        />
      ) : (
        <PageModule noPadding>
          {filteredLeads.length === 0 ? (
            <div className="empty-box" style={{ paddingBlock: 56 }}>
              لا توجد نتائج مطابقة
            </div>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell style={{ width: 40 }}>
                    <Checkbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      ariaLabel="تحديد جميع العملاء الظاهرين"
                    />
                  </TableHeaderCell>
                  <TableHeaderCell>العميل</TableHeaderCell>
                  <TableHeaderCell>المرحلة</TableHeaderCell>
                  <TableHeaderCell>الخدمات</TableHeaderCell>
                  <TableHeaderCell>الهاتف</TableHeaderCell>
                  <TableHeaderCell>آخر ملاحظة</TableHeaderCell>
                  <TableHeaderCell>المسؤول</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {filteredLeads.map((lead) => {
                  const meta = getStageMeta(lead.stage);
                  const isChecked = selectedIds.includes(lead.id);
                  return (
                    <TableRow
                      key={lead.id}
                      clickable
                      onClick={() => setSelectedId(lead.id)}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isChecked}
                          onChange={(checked) => toggleSelectOne(lead.id, checked)}
                          ariaLabel={`تحديد ${lead.name}`}
                        />
                      </TableCell>
                      <TableCell>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Avatar name={lead.name} size="sm" colorful />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                              <bdi>{lead.name}</bdi>
                              <DomainChip domainId={lead.domainId} />
                            </div>
                            {lead.location && (
                              <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                                {lead.location}
                              </div>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          {lead.isStale && (
                            <Badge
                              tone="critical-solid"
                              icon={<Clock size={11} />}
                              title={lead.followUpBadge?.tooltip}
                            >
                              خامل
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <ServiceChips services={lead.services} />
                      </TableCell>
                      <TableCell>
                        <span
                          className="ltr tabular-nums"
                          style={{ color: 'var(--stripe-ink-secondary)', fontSize: 13 }}
                        >
                          {formatPhoneNumber(lead.phone)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className="table-note-preview"
                          dir="auto"
                          title={lead.notesPreview || undefined}
                        >
                          {lead.notesPreview || '—'}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span style={{ color: 'var(--stripe-ink-secondary)', fontSize: 13 }}>
                          {lead.repName}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </PageModule>
      )}

      {/* Lead Detail Modal (Centered) */}
      <LeadDetailModal
        lead={selectedLead}
        currentUserName={user?.name || 'أنت'}
        onClose={() => setSelectedId(null)}
        onUpdated={loadLeads}
        onRecordContact={() => setContactId(selectedId)}
        canOrder={user?.role !== 'tech_support'}
      />

      <ContactOutcomeModal
        lead={contactLead}
        inBatch={batch?.leads.some(({ id }) => id === contactId)}
        onClose={() => setContactId(null)}
        onSaved={loadLeads}
      />

      {/* Add Lead Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="إضافة عميل محتمل"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setAddOpen(false)}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={creating}
              disabled={!newName.trim() || !newPhone.trim() || creating}
              onClick={handleCreateLead}
            >
              حفظ العميل
            </Button>
          </>
        }
      >
        <form
          onSubmit={handleCreateLead}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          {createError && <Alert tone="critical">{createError}</Alert>}

          <DomainSelect
            value={newDomain.domainId}
            onChange={(id) => {
              newDomain.setDomainId(id);
              setNewServiceIds([]);
            }}
            showError={domainTouched}
          />

          <TextField
            label="الاسم"
            placeholder="مثال: مروان القاضي"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
          />

          <WizardPhoneField
            label="رقم الهاتف"
            country={newCountry}
            value={newPhone}
            onCountryChange={setNewCountry}
            onValueChange={setNewPhone}
          />

          <div className="filter-modal-grid">
            <Select
              label="الدولة"
              value={newCountry}
              onChange={setNewCountry}
              searchable
              options={countriesFrom(homeCountry).map(({ code, name }) => ({ value: code, label: name }))}
            />
            <TextField label="المدينة (اختياري)" value={newCity} onChange={(e) => setNewCity(e.target.value)} />
            <Select
              label="المرحلة"
              value={newStage}
              onChange={setNewStage}
              options={[
                { value: 'interested', label: 'مهتم' },
                { value: 'negotiation', label: 'تفاوض' },
              ]}
            />
          </div>

          <ServicePicker domainId={newDomain.domainId} value={newServiceIds} onChange={setNewServiceIds} />

          <DateTimeField
            label="موعد التذكير (اختياري)"
            value={newFollowUp}
            onChange={setNewFollowUp}
            placeholder="اختر التاريخ والوقت..."
          />

          <TextArea
            label="ملاحظات (اختياري)"
            placeholder="ملاحظة أولية..."
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
          />
        </form>
      </Modal>

      {/* Filter Modal */}
      <LeadsFilterModal
        open={filterModalOpen}
        filters={filters}
        users={teamUsers}
        onChange={setFilters}
        onClear={() => setFilters(INITIAL_LEAD_FILTERS)}
        onClose={() => setFilterModalOpen(false)}
      />

      {/* Bulk Import Excel Modal */}
      <BulkImportLeadsModal
        open={importModalOpen}
        users={teamUsers}
        onClose={() => setImportModalOpen(false)}
        onSuccess={loadLeads}
      />

      {/* Bulk Action Modals */}
      <LeadsBulkModals
        mode={bulkMode}
        selectedCount={selectedIds.length}
        users={bulkAssignees}
        busy={bulkBusy}
        error={bulkError}
        onClose={() => {
          setBulkMode(null);
          setBulkError(null);
        }}
        onConfirmReassign={runBulkReassign}
        onConfirmFollowUp={runBulkFollowUp}
        onConfirmCloseLeads={runBulkClose}
      />

      {/* Floating Bulk Actions Bar (hidden until items selected) */}
      {viewMode === 'table' && selectedIds.length > 0 && (
        <div className="bulk-actions-bar" role="region" aria-label="إجراءات جماعية">
          <span className="bulk-actions-count tabular-nums">
            تم تحديد {selectedIds.length}
          </span>
          <span className="bulk-actions-divider" aria-hidden="true" />
          <button
            type="button"
            className="bulk-action-btn"
            onClick={() => {
              setBulkError(null);
              setBulkMode('reassign');
            }}
          >
            <UserCheck size={14} />
            <span>إعادة توزيع</span>
          </button>
          <button
            type="button"
            className="bulk-action-btn"
            onClick={() => {
              setBulkError(null);
              setBulkMode('followup');
            }}
          >
            <CalendarClock size={14} />
            <span>تحديد موعد</span>
          </button>
          <button
            type="button"
            className="bulk-action-btn danger"
            onClick={() => {
              setBulkError(null);
              setBulkMode('close');
            }}
          >
            <XCircle size={14} />
            <span>إغلاق</span>
          </button>
          <button
            type="button"
            className="bulk-action-clear"
            onClick={() => setSelectedIds([])}
          >
            إلغاء
          </button>
        </div>
      )}
    </div>
  );
}
