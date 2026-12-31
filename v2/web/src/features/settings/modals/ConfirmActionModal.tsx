import { Button, Modal } from '../../../ui';

export interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

export function ConfirmActionModal({
  open,
  title,
  message,
  confirmText = 'تأكيد',
  destructive = true,
  loading = false,
  onConfirm,
  onClose,
}: ConfirmActionModalProps) {
  return (
    <Modal
      open={open}
      onClose={loading ? () => {} : onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            إلغاء
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            loading={loading}
            disabled={loading}
            onClick={() => void onConfirm()}
          >
            {confirmText}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, color: 'var(--stripe-ink-secondary)', lineHeight: 1.7 }}>{message}</p>
    </Modal>
  );
}
