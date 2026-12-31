import { useEffect, useMemo, useState } from 'react';
import { MessageSquarePlus, Users, X } from 'lucide-react';
import type { TeamMember } from '../../../core/api/team-chat.api';
import { formatLastSeenArabic } from '../../../core/utils/format';
import { getTeamRoleLabel } from '../../../core/utils/team-chat';
import { Avatar, Button, Checkbox, Modal, SearchField, TextField } from '../../../ui';

export function NewTeamChatModal({
  open,
  initialMode = 'direct',
  members,
  submittingGroup,
  onClose,
  onSelectDirectMember,
  onCreateGroup,
}: {
  open: boolean;
  initialMode?: 'direct' | 'group';
  members: TeamMember[];
  submittingGroup: boolean;
  onClose: () => void;
  onSelectDirectMember: (member: TeamMember) => void;
  onCreateGroup: (title: string, memberIds: string[]) => Promise<void>;
}) {
  const [mode, setMode] = useState<'direct' | 'group'>(initialMode);
  const [query, setQuery] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setQuery('');
      setGroupTitle('');
      setSelectedIds([]);
    }
  }, [open, initialMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        getTeamRoleLabel(m.role).toLowerCase().includes(q),
    );
  }, [members, query]);

  const toggleMember = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleSubmitGroup = async () => {
    const cleanTitle = groupTitle.trim();
    if (!cleanTitle || selectedIds.length === 0 || submittingGroup) return;
    await onCreateGroup(cleanTitle, selectedIds);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="محادثة جديدة"
      subtitle="ابدأ محادثة فردية أو أنشئ مجموعة عمل جديدة"
      footer={
        mode === 'group' ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              إلغاء
            </Button>
            <Button
              variant="primary"
              loading={submittingGroup}
              disabled={!groupTitle.trim() || selectedIds.length === 0}
              onClick={handleSubmitGroup}
            >
              <Users size={15} />
              <span>إنشاء المجموعة</span>
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="team-modal-stack">
        <div className="segmented-tabs" role="tablist" aria-label="نوع المحادثة الجديدة">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'direct'}
            className={`segmented-tab ${mode === 'direct' ? 'active' : ''}`}
            onClick={() => setMode('direct')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <MessageSquarePlus size={13} />
              <span>محادثة فردية</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'group'}
            className={`segmented-tab ${mode === 'group' ? 'active' : ''}`}
            onClick={() => setMode('group')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Users size={13} />
              <span>مجموعة جديدة</span>
            </span>
          </button>
        </div>

        {mode === 'group' && (
          <TextField
            label="اسم المجموعة"
            placeholder="مثال: فريق الدعم الفني أو مبيعات كاليفورنيا..."
            value={groupTitle}
            onChange={(e) => setGroupTitle(e.target.value)}
          />
        )}

        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="ابحث بالاسم أو الدور..."
          ariaLabel="بحث في أعضاء الفريق"
          className="team-modal-search"
        />

        {mode === 'group' && (
          <div className="team-group-members-head">
            <span className="stripe-field-label">اختر الأعضاء</span>
            <span className="team-group-count tabular-nums">
              تم تحديد {selectedIds.length} من {members.length}
            </span>
          </div>
        )}

        <div className="team-members-list">
          {filtered.length === 0 ? (
            <div className="empty-box">لا يوجد أعضاء مطابقون</div>
          ) : (
            filtered.map((member) => {
              const checked = selectedIds.includes(member.id);
              const presenceText = member.isOnline
                ? 'متصل الآن'
                : member.lastSeenAt
                  ? formatLastSeenArabic(member.lastSeenAt)
                  : '';

              if (mode === 'direct') {
                return (
                  <button
                    key={member.id}
                    type="button"
                    className="team-member-row"
                    onClick={() => onSelectDirectMember(member)}
                  >
                    <div className="team-member-info">
                      <span className="inbox-avatar-wrap is-md">
                        <Avatar name={member.name} size="md" colorful />
                        <span
                          className={`team-presence-dot ${member.isOnline ? 'is-online' : ''}`}
                          aria-hidden="true"
                        />
                      </span>
                      <div className="team-member-meta">
                        <div className="team-member-name" dir="auto">
                          {member.name}
                        </div>
                        <div className="team-member-sub">
                          <span className="team-role-pill">{getTeamRoleLabel(member.role)}</span>
                          {presenceText && (
                            <span
                              className={`team-presence-text ${member.isOnline ? 'is-online' : ''}`}
                            >
                              {presenceText}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              }

              return (
                <div
                  key={member.id}
                  className={`team-member-row ${checked ? 'is-selected' : ''}`}
                  onClick={() => toggleMember(member.id)}
                >
                  <div className="team-member-info">
                    <Checkbox
                      checked={checked}
                      onChange={() => toggleMember(member.id)}
                      ariaLabel={`تحديد ${member.name}`}
                    />
                    <span className="inbox-avatar-wrap is-sm">
                      <Avatar name={member.name} size="sm" colorful />
                      <span
                        className={`team-presence-dot is-sm ${member.isOnline ? 'is-online' : ''}`}
                        aria-hidden="true"
                      />
                    </span>
                    <div className="team-member-meta">
                      <div className="team-member-name" dir="auto">
                        {member.name}
                      </div>
                      <div className="team-member-sub">
                        <span className="team-role-pill">{getTeamRoleLabel(member.role)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}

export function ImagePreviewModal({
  imageUrl,
  onClose,
}: {
  imageUrl: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!imageUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [imageUrl, onClose]);

  if (!imageUrl) return null;

  return (
    <div
      className="team-lightbox-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="معاينة الصورة المرفقة"
    >
      <div className="team-lightbox-inner" onClick={(e) => e.stopPropagation()}>
        <div className="team-lightbox-bar">
          <span>معاينة الصورة المرفقة</span>
          <button
            type="button"
            className="team-lightbox-close"
            onClick={onClose}
            aria-label="إغلاق المعاينة"
            title="إغلاق"
          >
            <X size={20} />
          </button>
        </div>
        <img src={imageUrl} alt="صورة مكبرة" className="team-lightbox-img" />
      </div>
    </div>
  );
}
