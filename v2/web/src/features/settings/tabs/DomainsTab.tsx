import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Plus, Shapes } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import {
  addDomainService,
  createDomain,
  deleteDomain,
  deleteDomainService,
  getDomain,
  removeDomainMember,
  setDomainImage,
  setDomainMember,
  updateDomain,
  updateDomainService,
  type DomainAccount,
  type DomainDetails,
  type DomainMember,
  type DomainService,
  type NumberAccess,
  type ServiceInput,
} from '../../../core/api/domains.api';
import { moveConversations, type WhatsAppAccountItem } from '../../../core/api/settings.api';
import type { TeamUser } from '../../../core/api/users.api';
import { useDomains } from '../../../core/context/DomainContext';
import { formatArabicUnit, matchesSearch, SEARCH_FROM } from '../../../core/utils/format';
import { connectionBadge } from '../../../core/utils/whatsapp';
import { Alert, Badge, Button, PageModule, SearchField, Select } from '../../../ui';
import { AccountAccess } from '../../domains/AccountAccess';
import { DomainImage } from '../../domains/DomainImage';
import { ConfirmActionModal } from '../modals/ConfirmActionModal';
import { DomainInvoiceModal } from '../modals/DomainInvoiceModal';
import { DomainFormModal, ServiceFormModal } from '../modals/DomainModals';
import { ROLE_LABELS } from '../settings.constants';

interface Confirmation {
  title: string;
  message: string;
  confirmText: string;
  destructive: boolean;
  onConfirm: () => Promise<void>;
}

function describeService(service: DomainService): string {
  const type = service.type === 'recurring' ? `متجددة كل ${service.duration_months} شهر` : 'مرة واحدة';
  return service.default_price == null ? type : `${type} · ${service.default_price} ${service.currency}`;
}

export function DomainsTab({
  users,
  accounts,
  onAddNumber,
  onEditNumber,
  onLinkNumber,
  onNotice,
}: {
  users: TeamUser[];
  /** Kept by the settings page, whose number form changes them. */
  accounts: WhatsAppAccountItem[];
  onAddNumber: (domainId: string) => void;
  onEditNumber: (accountId: string) => void;
  onLinkNumber: (accountId: string) => void;
  onNotice: (message: string) => void;
}) {
  const { domains, load } = useDomains();
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<DomainDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [domainDraft, setDomainDraft] = useState<{ id: string | null; name: string } | null>(null);
  const [serviceForm, setServiceForm] = useState<{ service: DomainService | null } | null>(null);
  const [isInvoiceOpen, setIsInvoiceOpen] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');
  const [newMemberId, setNewMemberId] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const latestLoad = useRef(0);

  const loadDetails = useCallback(async (id: string) => {
    latestLoad.current += 1;
    const current = latestLoad.current;
    try {
      const next = await getDomain(id);
      if (current === latestLoad.current) setDetails(next);
    } catch (err) {
      if (current === latestLoad.current) setError(apiErrorMessage(err, 'تعذر تحميل بيانات المجال.'));
    }
  }, []);

  useEffect(() => {
    if (openId) void loadDetails(openId);
  }, [openId, accounts, loadDetails]);

  const candidates = useMemo(() => {
    const members = new Set(details?.members.map(({ user_id }) => user_id));
    return users.filter(({ id, role, is_active }) => is_active && role !== 'admin' && !members.has(id));
  }, [details, users]);

  const show = (id: string | null) => {
    latestLoad.current += 1;
    setDetails(null);
    setServiceQuery('');
    setNewMemberId('');
    setError(null);
    setOpenId(id);
  };

  const refresh = (message: string) => {
    onNotice(message);
    void load();
    if (openId) void loadDetails(openId);
  };

  /** Runs the request and shows its error. Tells whether it succeeded. */
  const run = async (request: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await request();
      return true;
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ العملية، يرجى المحاولة مرة أخرى'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const newDomainOf = (accountId: string) => {
    const id = accounts.find((account) => account.id === accountId)?.domain_id;
    const name = domains.find((domain) => domain.id === id)?.name;
    return name ? `«${name}»` : 'مجال آخر';
  };

  const ask = (next: Omit<Confirmation, 'onConfirm'>, request: () => Promise<unknown>, done: () => void) =>
    setConfirmation({
      ...next,
      onConfirm: async () => {
        const ok = await run(request);
        setConfirmation(null);
        if (ok) done();
      },
    });

  // ---------------------------------------------------------------- Domain

  const saveDomain = async (name: string, image: File | null) => {
    if (!domainDraft) return;
    let id = domainDraft.id;
    const isNew = !id;
    const saved = await run(async () => {
      const domain = id ? await updateDomain(id, { name }) : await createDomain({ name });
      id = domain.id;
    });
    if (!saved || !id) return;
    // If the image fails, the form stays open on the saved domain, so it is not added twice.
    setDomainDraft({ id, name });
    const savedId = id;
    if (image && !(await run(() => setDomainImage(savedId, image)))) {
      void load();
      return;
    }
    setDomainDraft(null);
    refresh(isNew ? `تمت إضافة المجال "${name}"` : 'تم حفظ المجال');
  };

  const toggleDomain = async (domain: DomainDetails) => {
    if (domain.is_active) {
      ask(
        {
          title: 'إيقاف المجال',
          message: `لن تُضاف سجلات جديدة إلى "${domain.name}"، وتبقى بياناته الحالية كما هي. هل تريد إيقافه؟`,
          confirmText: 'إيقاف المجال',
          destructive: false,
        },
        () => updateDomain(domain.id, { is_active: false }),
        () => refresh('تم إيقاف المجال'),
      );
    } else if (await run(() => updateDomain(domain.id, { is_active: true }))) {
      refresh('تم تفعيل المجال');
    }
  };

  const removeDomain = (domain: DomainDetails) =>
    ask(
      {
        title: 'حذف المجال',
        message: `سيُحذف المجال "${domain.name}" وخدماته نهائياً. لا يمكن حذف مجال له أرقام أو عملاء أو طلبات.`,
        confirmText: 'حذف المجال',
        destructive: true,
      },
      () => deleteDomain(domain.id),
      () => {
        show(null);
        onNotice('تم حذف المجال');
        void load();
      },
    );

  // ---------------------------------------------------------------- Services

  const saveService = async (domainId: string, dto: ServiceInput) => {
    const service = serviceForm?.service;
    const ok = await run(() =>
      service ? updateDomainService(domainId, service.id, dto) : addDomainService(domainId, dto),
    );
    if (!ok) return;
    setServiceForm(null);
    refresh(service ? 'تم حفظ الخدمة' : `تمت إضافة الخدمة "${dto.name}"`);
  };

  const toggleService = async (service: DomainService) => {
    if (await run(() => updateDomainService(service.domain_id, service.id, { is_active: !service.is_active }))) {
      refresh(service.is_active ? 'تم إيقاف الخدمة' : 'تم تفعيل الخدمة');
    }
  };

  const removeService = (service: DomainService) =>
    ask(
      {
        title: 'حذف الخدمة',
        message: `هل تريد حذف الخدمة "${service.name}" نهائياً؟`,
        confirmText: 'حذف الخدمة',
        destructive: true,
      },
      () => deleteDomainService(service.domain_id, service.id),
      () => refresh('تم حذف الخدمة'),
    );

  // ---------------------------------------------------------------- Numbers

  const askToMove = (account: DomainAccount) =>
    ask(
      {
        title: 'نقل المحادثات',
        message: `ستُنقل ${formatArabicUnit('conversation', account.conversations)} للرقم "${account.name}" إلى ${newDomainOf(account.id)}. `
          + 'سيراها هناك الموظفون المسموح لهم بهذا الرقم، ولن يراها موظفو هذا المجال. العملاء المحتملون والطلبات يبقون هنا.',
        confirmText: 'نقل المحادثات',
        destructive: false,
      },
      () => moveConversations(account.id, openId ?? ''),
      () => refresh('نُقلت المحادثات'),
    );

  // ---------------------------------------------------------------- Members

  const setAccess = async (domainId: string, userId: string, access: NumberAccess, message: string) => {
    const ok = await run(() => setDomainMember(domainId, userId, access));
    if (ok) refresh(message);
    return ok;
  };

  const addMember = async (domainId: string) => {
    const access = { all_accounts: true, account_ids: [] };
    if (await setAccess(domainId, newMemberId, access, 'تمت إضافة المستخدم إلى المجال')) setNewMemberId('');
  };

  const removeMember = (domainId: string, member: DomainMember) =>
    ask(
      {
        title: 'إزالة المستخدم من المجال',
        message: `سيتوقف وصول "${member.name}" إلى بيانات هذا المجال فوراً. تبقى سجلاته كما هي.`,
        confirmText: 'إزالة',
        destructive: true,
      },
      () => removeDomainMember(domainId, member.user_id),
      () => refresh('تمت إزالة المستخدم من المجال'),
    );

  const editDomain = (domain?: { id: string; name: string }) => {
    setError(null);
    setDomainDraft({ id: domain?.id ?? null, name: domain?.name ?? '' });
  };

  const isFormOpen = Boolean(domainDraft || serviceForm);

  const services = details?.services ?? [];
  const foundServices = services.length > SEARCH_FROM ? services.filter(({ name }) => matchesSearch(name, serviceQuery)) : services;

  return (
    <div className="settings-stack-lg">
      {error && !isFormOpen && <Alert tone="critical">{error}</Alert>}

      {!openId && (
        <PageModule
          title="المجالات"
          subtitle="كل مجال له خدماته وأرقام واتساب ومستخدموه. لا يرى المستخدم إلا بيانات مجالاته."
          headerAction={
            <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => editDomain()}>
              إضافة مجال
            </Button>
          }
        >
          {domains.length === 0 ? (
            <div className="stripe-empty-state">
              <div className="stripe-empty-icon">
                <Shapes size={22} />
              </div>
              <div className="stripe-empty-title">لا توجد مجالات بعد</div>
              <div className="stripe-empty-desc">
                أضف المجال الأول، مثل التأشيرات أو الدراسة بالخارج، ثم أضف خدماته وأرقامه ومستخدميه.
              </div>
            </div>
          ) : (
            <div className="domain-cards">
              {domains.map((domain) => (
                <button key={domain.id} type="button" className="domain-card" onClick={() => show(domain.id)}>
                  <DomainImage domain={domain} size={44} />
                  <span>
                    <span className="domain-card-name">
                      {domain.name}
                      {!domain.is_active && <Badge tone="neutral">متوقف</Badge>}
                    </span>
                    <span className="domain-muted">
                      الخدمات: {domain.services.length} · المستخدمون: {domain.member_ids.length}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </PageModule>
      )}

      {openId && (
        <div>
          <Button variant="ghost" size="sm" icon={<ArrowRight size={14} />} onClick={() => show(null)}>
            كل المجالات
          </Button>
        </div>
      )}

      {openId && !details && !error && <div className="empty-box">جاري تحميل المجال...</div>}

      {openId && details && (
        <>
          <PageModule noPadding>
            <div className="domain-row">
              <div className="domain-card-name">
                <DomainImage domain={details} size={48} />
                <div>
                  <h2 className="stripe-module-title">{details.name}</h2>
                  <p className="stripe-module-subtitle">
                    {details.is_active ? 'يستقبل سجلات جديدة' : 'متوقف: لا يستقبل سجلات جديدة'}
                  </p>
                </div>
              </div>
              <div className="domain-row-actions">
                <Button variant="secondary" size="sm" onClick={() => editDomain(details)}>
                  تعديل الاسم والصورة
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setIsInvoiceOpen(true)}>
                  الفاتورة
                </Button>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void toggleDomain(details)}>
                  {details.is_active ? 'إيقاف' : 'تفعيل'}
                </Button>
                <Button variant="destructive" size="sm" disabled={busy} onClick={() => removeDomain(details)}>
                  حذف
                </Button>
              </div>
            </div>
          </PageModule>

          <PageModule
            title={`الخدمات (${details.services.length})`}
            noPadding
            headerAction={
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={14} />}
                onClick={() => {
                  setError(null);
                  setServiceForm({ service: null });
                }}
              >
                إضافة خدمة
              </Button>
            }
          >
            {details.services.length === 0 && <div className="empty-box">لا توجد خدمات في هذا المجال بعد</div>}
            {details.services.length > SEARCH_FROM && (
              <div className="domain-row">
                <SearchField value={serviceQuery} onChange={setServiceQuery} placeholder="ابحث عن خدمة..." />
                {foundServices.length === 0 && <span className="domain-muted">لا توجد خدمة بهذا الاسم</span>}
              </div>
            )}
            {foundServices.map((service) => (
              <div key={service.id} className="domain-row">
                <div className="domain-row-main">
                  <span className="domain-row-title">
                    {service.name} {!service.is_active && <Badge tone="neutral">متوقفة</Badge>}
                  </span>
                  <span className="domain-muted">{describeService(service)}</span>
                  {service.description && <span className="domain-muted service-info-preview" dir="auto">{service.description}</span>}
                  {service.link && <a className="domain-muted" href={service.link} target="_blank" rel="noopener noreferrer"><bdi dir="ltr">{service.link}</bdi></a>}
                </div>
                <div className="domain-row-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setServiceForm({ service });
                    }}
                  >
                    تعديل
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void toggleService(service)}>
                    {service.is_active ? 'إيقاف' : 'تفعيل'}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => removeService(service)}>
                    حذف
                  </Button>
                </div>
              </div>
            ))}
          </PageModule>

          <PageModule
            title={`أرقام واتساب (${details.accounts.length})`}
            noPadding
            headerAction={
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus size={14} />}
                disabled={!details.is_active}
                onClick={() => onAddNumber(details.id)}
              >
                إضافة رقم
              </Button>
            }
          >
            {details.accounts.length === 0 && <div className="empty-box">لا توجد أرقام في هذا المجال بعد</div>}
            {details.accounts.map((account) => (
              <div key={account.id} className="domain-row">
                <div className="domain-row-main">
                  <span className="domain-row-title">
                    {account.name} <span dir="ltr">{account.phone_number}</span>{' '}
                    {account.is_default && !account.moved && <span className="domain-muted">(الافتراضي)</span>}
                  </span>
                  <span className="domain-muted">
                    {account.moved
                      ? `نُقل إلى ${newDomainOf(account.id)}، وبقيت له هنا ${formatArabicUnit('conversation', account.conversations)}`
                      : connectionBadge(account).label}
                  </span>
                </div>
                {account.moved ? (
                  <div className="domain-row-actions">
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => askToMove(account)}>
                      نقل المحادثات
                    </Button>
                  </div>
                ) : (
                  <div className="domain-row-actions">
                    {account.status === 'active' && ['unlinked', 'linking'].includes(account.connection) && (
                      <Button variant="secondary" size="sm" onClick={() => onLinkNumber(account.id)}>
                        ربط بالهاتف
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => onEditNumber(account.id)}>
                      تعديل أو نقل
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </PageModule>

          <PageModule
            title={`المستخدمون (${details.members.length})`}
            subtitle="مدير النظام يصل إلى كل المجالات دون إضافته هنا."
            noPadding
            headerAction={
              <div className="domain-add-member">
                <Select
                  ariaLabel="المستخدم المراد إضافته"
                  value={newMemberId}
                  onChange={setNewMemberId}
                  placeholder="اختر مستخدماً..."
                  searchable={candidates.length > 8}
                  options={candidates.map(({ id, name }) => ({ value: id, label: name }))}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!newMemberId || busy}
                  onClick={() => void addMember(details.id)}
                >
                  إضافة
                </Button>
              </div>
            }
          >
            {details.members.length === 0 && <div className="empty-box">لا يوجد مستخدمون في هذا المجال بعد</div>}
            {details.members.map((member) => (
              <div key={member.user_id} className="domain-row">
                <div className="domain-row-main">
                  <span className="domain-row-title">
                    {member.name}{' '}
                    <span className="domain-muted">
                      {ROLE_LABELS[member.role] || member.role}
                      {!member.is_active && ' · موقوف'}
                    </span>
                  </span>
                  <AccountAccess
                    accounts={details.accounts}
                    access={member}
                    disabled={busy}
                    onChange={(access) =>
                      void setAccess(details.id, member.user_id, access, 'تم حفظ أرقام المستخدم')
                    }
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => removeMember(details.id, member)}
                >
                  إزالة
                </Button>
              </div>
            ))}
          </PageModule>

          <ServiceFormModal
            open={Boolean(serviceForm)}
            service={serviceForm?.service ?? null}
            saving={busy}
            error={error}
            onClose={() => {
              setError(null);
              setServiceForm(null);
            }}
            onSave={(dto) => void saveService(details.id, dto)}
          />
        </>
      )}

      <DomainFormModal
        domain={domainDraft}
        saving={busy}
        error={error}
        onClose={() => {
          setError(null);
          setDomainDraft(null);
        }}
        onSave={(name, image) => void saveDomain(name, image)}
      />

      {isInvoiceOpen && details && (
        <DomainInvoiceModal domain={details} onClose={() => setIsInvoiceOpen(false)}
          onSaved={() => { setIsInvoiceOpen(false); refresh('تم حفظ بيانات الفاتورة'); }} />
      )}

      <ConfirmActionModal
        open={Boolean(confirmation)}
        title={confirmation?.title || ''}
        message={confirmation?.message || ''}
        confirmText={confirmation?.confirmText}
        destructive={confirmation?.destructive}
        loading={busy}
        onConfirm={() => confirmation?.onConfirm()}
        onClose={() => setConfirmation(null)}
      />
    </div>
  );
}
