import { useEffect, useState } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import { assignConversation, getAssignees, type Assignee, type ConversationItem } from '../../core/api/inbox.api';
import { Alert, Button, Modal, Select } from '../../ui';

const NOBODY = 'nobody';

/** Mounted anew for each conversation. */
export function AssigneeModal({
  conversation,
  onClose,
  onSaved,
}: {
  conversation: ConversationItem;
  onClose: () => void;
  onSaved: (assignee: Assignee | null) => void;
}) {
  const { id, assigneeId, assigneeName } = conversation;
  const [choices, setChoices] = useState<{ can_change: boolean; users: Assignee[] } | null>(null);
  const [chosen, setChosen] = useState(assigneeId || NOBODY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    getAssignees(id)
      .then((next) => isCurrent && setChoices(next))
      .catch((err) => isCurrent && setError(apiErrorMessage(err, 'تعذّر تحميل الموظفين، حاول مرة أخرى.')));
    return () => {
      isCurrent = false;
    };
  }, [id]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved((await assignConversation(id, chosen === NOBODY ? null : chosen)).assignee);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر تغيير المسؤول، حاول مرة أخرى.'));
      setSaving(false);
    }
  };

  const users = choices?.users ?? [];
  // The present one may no longer be among those who can be chosen.
  const isGone = assigneeId && !users.some((user) => user.id === assigneeId);
  return (
    <Modal
      open
      onClose={onClose}
      title="مسؤول المحادثة"
      subtitle="للتوضيح والتصفية فقط؛ تبقى المحادثة ظاهرة لكل من يمكنه فتحها"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!choices?.can_change || chosen === (assigneeId || NOBODY)}
            onClick={() => void save()}
          >
            حفظ
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {error && <Alert tone="critical">{error}</Alert>}
        {choices && !choices.can_change ? (
          <Alert tone="info">المسؤول الحالي هو {assigneeName || 'موظف آخر'}، ويغيّره هو أو مشرفه أو مدير النظام.</Alert>
        ) : (
          <Select
            label="الموظف المسؤول"
            value={chosen}
            onChange={setChosen}
            disabled={!choices}
            searchable={users.length > 8}
            options={[
              { value: NOBODY, label: 'بدون مسؤول' },
              ...(isGone ? [{ value: assigneeId, label: assigneeName || 'المسؤول الحالي' }] : []),
              ...users.map((user) => ({ value: user.id, label: user.name })),
            ]}
          />
        )}
      </div>
    </Modal>
  );
}
