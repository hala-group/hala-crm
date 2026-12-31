import { useMemo, useState } from 'react';
import type { TeamUser } from '../../../core/api/users.api';
import { Alert, Button, DateTimeField, Modal, Select } from '../../../ui';

export type BulkActionMode = 'reassign' | 'followup' | 'close' | null;

export interface LeadsBulkModalsProps {
  mode: BulkActionMode;
  selectedCount: number;
  users: TeamUser[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirmReassign: (assignedToId: string | null) => void;
  onConfirmFollowUp: (isoDate: string) => void;
  onConfirmCloseLeads: () => void;
}

export function LeadsBulkModals({
  mode,
  selectedCount,
  users,
  busy,
  error,
  onClose,
  onConfirmReassign,
  onConfirmFollowUp,
  onConfirmCloseLeads,
}: LeadsBulkModalsProps) {
  const [assigneeId, setAssigneeId] = useState('unassigned');
  const [followUpAt, setFollowUpAt] = useState('');

  const repOptions = useMemo(
    () => [
      { value: 'unassigned', label: 'غير معيّن (حوض العملاء)' },
      ...users.map((u) => ({ value: u.id, label: u.name })),
    ],
    [users]
  );

  return (
    <>
      <Modal
        open={mode === 'reassign'}
        onClose={onClose}
        title="إعادة توزيع العملاء المحددين"
        subtitle={`سيتم تطبيق التغيير على ${selectedCount} عميل`}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={onClose}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => onConfirmReassign(assigneeId === 'unassigned' ? null : assigneeId)}
            >
              تأكيد التوزيع
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && <Alert tone="critical">{error}</Alert>}
          <Select
            label="الموظف المسؤول الجديد"
            value={assigneeId}
            onChange={setAssigneeId}
            options={repOptions}
          />
        </div>
      </Modal>

      <Modal
        open={mode === 'followup'}
        onClose={onClose}
        title="تحديد موعد متابعة جماعي"
        subtitle={`سيتم تطبيق الموعد على ${selectedCount} عميل`}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={onClose}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              disabled={!followUpAt || busy}
              onClick={() => onConfirmFollowUp(new Date(followUpAt).toISOString())}
            >
              حفظ الموعد
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && <Alert tone="critical">{error}</Alert>}
          <DateTimeField
            label="موعد المتابعة الجديد"
            value={followUpAt}
            onChange={setFollowUpAt}
            placeholder="اختر التاريخ والوقت..."
          />
        </div>
      </Modal>

      <Modal
        open={mode === 'close'}
        onClose={onClose}
        title="تأكيد الإغلاق الجماعي"
        subtitle={`سيتم نقل ${selectedCount} عميل إلى مرحلة "مغلق"`}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={onClose}>
              إلغاء
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={busy}
              onClick={onConfirmCloseLeads}
            >
              تأكيد الإغلاق ({selectedCount})
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && <Alert tone="critical">{error}</Alert>}
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--stripe-ink-secondary)' }}>
            هل أنت متأكد من إغلاق العملاء المحددين؟ يمكنك إعادة فتح أي عميل لاحقاً بتغيير مرحلته.
          </p>
        </div>
      </Modal>
    </>
  );
}
