import { useMemo } from 'react';
import { useDomains } from '../../../core/context/DomainContext';
import { COUNTRIES } from '../../../core/utils/countries';
import type { TeamUser } from '../../../core/api/users.api';
import { Button, Modal, Select } from '../../../ui';

export interface LeadsFilterState {
  stage: string;
  rep: string;
  service: string;
  reminder: string;
  country: string;
  source: string;
  dateRange: string;
}

export const INITIAL_LEAD_FILTERS: LeadsFilterState = {
  stage: 'all',
  rep: 'all',
  service: 'all',
  reminder: 'all',
  country: 'all',
  source: 'all',
  dateRange: 'all',
};

export interface LeadsFilterModalProps {
  open: boolean;
  filters: LeadsFilterState;
  users: TeamUser[];
  onChange: (next: LeadsFilterState) => void;
  onClear: () => void;
  onClose: () => void;
}

export function LeadsFilterModal({
  open,
  filters,
  users,
  onChange,
  onClear,
  onClose,
}: LeadsFilterModalProps) {
  const update = (key: keyof LeadsFilterState, value: string) => {
    onChange({ ...filters, [key]: value });
  };

  const repOptions = useMemo(
    () => [
      { value: 'all', label: 'كل الموظفين' },
      { value: 'unassigned', label: 'غير معينين' },
      ...users.map((u) => ({ value: u.id, label: u.name })),
    ],
    [users]
  );

  const { domains, selectedId } = useDomains();
  const serviceOptions = useMemo(() => {
    const shown = domains.filter(({ id }) => !selectedId || id === selectedId);
    return [
      { value: 'all', label: 'كل الخدمات' },
      { value: 'none', label: 'بدون خدمة محددة' },
      ...shown.flatMap((domain) =>
        domain.services.map(({ id, name }) => ({
          value: id,
          label: shown.length > 1 ? `${name} — ${domain.name}` : name,
        })),
      ),
    ];
  }, [domains, selectedId]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="تصفية العملاء المحتملين"
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onClear();
              onClose();
            }}
          >
            مسح الفلاتر
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            تطبيق
          </Button>
        </>
      }
    >
      <div className="filter-modal-grid">
        <Select
          label="المرحلة"
          value={filters.stage}
          onChange={(v) => update('stage', v)}
          options={[
            { value: 'all', label: 'كل المراحل' },
            { value: 'new', label: 'جديد' },
            { value: 'interested', label: 'مهتم' },
            { value: 'negotiation', label: 'تفاوض' },
            { value: 'converted', label: 'تم التحويل' },
            { value: 'closed', label: 'مغلق' },
          ]}
        />

        <Select
          label="الموظف المسؤول"
          value={filters.rep}
          onChange={(v) => update('rep', v)}
          options={repOptions}
        />

        <Select
          label="الخدمة"
          value={filters.service}
          onChange={(v) => update('service', v)}
          searchable
          searchPlaceholder="ابحث عن خدمة..."
          options={serviceOptions}
        />

        <Select
          label="موعد المتابعة"
          value={filters.reminder}
          onChange={(v) => update('reminder', v)}
          options={[
            { value: 'all', label: 'كل المواعيد' },
            { value: 'due', label: 'مستحقة الآن أو متأخرة' },
            { value: 'stale', label: 'خامل (تأخر +14 يوماً)' },
            { value: 'today', label: 'مواعيد اليوم' },
            { value: 'week', label: 'خلال 7 أيام' },
            { value: 'no_reminder', label: 'بدون موعد' },
          ]}
        />

        <Select
          label="الدولة"
          value={filters.country}
          onChange={(v) => update('country', v)}
          searchable
          searchPlaceholder="ابحث عن الدولة..."
          options={[
            { value: 'all', label: 'كل الدول' },
            ...COUNTRIES.map(({ code, name }) => ({ value: code, label: name })),
          ]}
        />

        <Select
          label="المصدر"
          value={filters.source}
          onChange={(v) => update('source', v)}
          options={[
            { value: 'all', label: 'كل المصادر' },
            { value: 'facebook', label: 'فيسبوك' },
            { value: 'whatsapp', label: 'واتساب' },
            { value: 'direct', label: 'موقع إلكتروني' },
            { value: 'referral', label: 'توصية' },
            { value: 'telegram', label: 'تليجرام' },
          ]}
        />

        <Select
          label="تاريخ الإضافة"
          value={filters.dateRange}
          onChange={(v) => update('dateRange', v)}
          options={[
            { value: 'all', label: 'كل الفترات' },
            { value: 'today', label: 'اليوم' },
            { value: '7days', label: 'آخر 7 أيام' },
            { value: '30days', label: 'آخر 30 يوماً' },
            { value: 'this_month', label: 'هذا الشهر' },
          ]}
        />
      </div>
    </Modal>
  );
}
