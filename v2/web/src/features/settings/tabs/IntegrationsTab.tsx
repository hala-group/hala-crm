import { MessageSquare, MoreHorizontal, Plus, QrCode, Star, Trash2, Unlink } from 'lucide-react';
import type { WhatsAppAccountItem } from '../../../core/api/settings.api';
import { useDomains } from '../../../core/context/DomainContext';
import { formatPhoneNumber } from '../../../core/utils/format';
import { connectionBadge, LINK_ERRORS } from '../../../core/utils/whatsapp';
import { ActionMenu, Alert, Badge, Button, PageModule } from '../../../ui';
import { MailboxesSection } from './MailboxesSection';

export interface IntegrationsTabProps {
  whatsappAccounts: WhatsAppAccountItem[];
  whatsappLoading: boolean;
  engineRunning: boolean;
  onAddWhatsApp: () => void;
  onEditWhatsApp: (account: WhatsAppAccountItem) => void;
  onLinkWhatsApp: (account: WhatsAppAccountItem) => void;
  onUnlinkWhatsApp: (account: WhatsAppAccountItem) => void;
  onSetDefaultWhatsApp: (account: WhatsAppAccountItem) => void;
  onDeleteWhatsApp: (account: WhatsAppAccountItem) => void;
}

export function IntegrationsTab({
  whatsappAccounts,
  whatsappLoading,
  engineRunning,
  onAddWhatsApp,
  onEditWhatsApp,
  onLinkWhatsApp,
  onUnlinkWhatsApp,
  onSetDefaultWhatsApp,
  onDeleteWhatsApp,
}: IntegrationsTabProps) {
  const { nameOf } = useDomains();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageModule
        title="أرقام واتساب"
        subtitle="أضف أي عدد من الأرقام، واربط كل رقم بمسح رمز من هاتفه"
        headerAction={
          <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={onAddWhatsApp}>
            إضافة رقم
          </Button>
        }
      >
        {whatsappAccounts.length > 0 && !engineRunning && (
          <div style={{ marginBottom: 12 }}>
            <Alert tone="critical" title="محرك واتساب لا يعمل">
              الرسائل لا تُرسل ولا تُستقبل الآن. شغّل برنامج المحرك على الخادم.
            </Alert>
          </div>
        )}
        {whatsappLoading && whatsappAccounts.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--stripe-ink-muted)' }}>
            جاري تحميل أرقام واتساب...
          </div>
        ) : whatsappAccounts.length === 0 ? (
          <div className="stripe-empty-state">
            <div className="stripe-empty-icon">
              <MessageSquare size={22} />
            </div>
            <div className="stripe-empty-title">لا توجد أرقام واتساب بعد</div>
            <div className="stripe-empty-desc">أضف رقماً ثم امسح الرمز من هاتفه لتبدأ المحادثات من هنا.</div>
            <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={onAddWhatsApp}>
              إضافة أول رقم
            </Button>
          </div>
        ) : (
          <div className="settings-integration-grid">
            {whatsappAccounts.map((acc) => {
              const badge = connectionBadge(acc);
              const canLink = acc.status === 'active' && ['unlinked', 'linking'].includes(acc.connection);
              return (
                <div key={acc.id} className="settings-integration-card">
                  <div className="settings-wa-card-top">
                    <div className="settings-wa-card-title-wrap">
                      <div className="settings-integration-icon wa">
                        <MessageSquare size={17} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="settings-wa-name-row">
                          <span className="settings-wa-name">{acc.name}</span>
                          {acc.is_default && (
                            <Badge tone="info" dot={false} icon={<Star size={11} />}>
                              الافتراضي
                            </Badge>
                          )}
                        </div>
                        {acc.phone_number ? (
                          <span className="settings-wa-phone ltr tabular-nums" dir="ltr">
                            {formatPhoneNumber(acc.phone_number)}
                          </span>
                        ) : (
                          <span className="settings-wa-phone">يظهر الرقم بعد الربط</span>
                        )}
                        <div className="domain-muted">المجال: {nameOf(acc.domain_id) || '—'}</div>
                      </div>
                    </div>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>

                  {acc.connection_error && acc.status === 'active' && (
                    <Alert tone="warning">{LINK_ERRORS[acc.connection_error]}</Alert>
                  )}

                  <div className="settings-integration-actions">
                    {canLink && (
                      <Button variant="primary" size="sm" icon={<QrCode size={14} />} onClick={() => onLinkWhatsApp(acc)}>
                        ربط بالهاتف
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => onEditWhatsApp(acc)}>
                      تعديل
                    </Button>
                    <ActionMenu
                      iconOnly
                      variant="ghost"
                      size="sm"
                      icon={<MoreHorizontal size={16} />}
                      ariaLabel="إجراءات"
                      items={[
                        ...(!acc.is_default
                          ? [
                              {
                                id: 'default',
                                label: 'تعيين كافتراضي',
                                icon: <Star size={14} />,
                                onSelect: () => onSetDefaultWhatsApp(acc),
                              },
                            ]
                          : []),
                        ...(['connected', 'reconnecting', 'linking'].includes(acc.connection)
                          ? [
                              {
                                id: 'unlink',
                                label: 'فصل عن الهاتف',
                                icon: <Unlink size={14} />,
                                danger: true,
                                onSelect: () => onUnlinkWhatsApp(acc),
                              },
                            ]
                          : []),
                        {
                          id: 'delete',
                          label: 'حذف',
                          icon: <Trash2 size={14} />,
                          danger: true,
                          onSelect: () => onDeleteWhatsApp(acc),
                        },
                      ]}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PageModule>
      <MailboxesSection />
    </div>
  );
}
