import { Download } from 'lucide-react';
import type { OrderItem } from '../../../core/api/orders.api';
import { useCompany } from '../../../core/context/CompanyContext';
import { formatMoney } from '../../../core/utils/format';
import { needsRenewal, salesByService } from '../../../core/utils/orders-display';
import { Button, Modal } from '../../../ui';

export interface SalesReportModalProps {
  open: boolean;
  orders: OrderItem[];
  onClose: () => void;
  onExportCsv: () => void;
}

/** Cancelled orders are no sales, so they are left out. */
export function SalesReportModal({ open, orders, onClose, onExportCsv }: SalesReportModalProps) {
  const { currency } = useCompany();
  const sold = orders.filter(({ status }) => status !== 'cancelled');
  const sum = (amountOf: (order: OrderItem) => number) => sold.reduce((total, order) => total + amountOf(order), 0);
  const total = sum(({ totalAmount }) => totalAmount);
  const money = (amount: number) => formatMoney(amount, false, currency);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="ملخص تقرير المبيعات"
      subtitle={`بناءً على ${sold.length} طلباً غير ملغي في العرض الحالي`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إغلاق
          </Button>
          <Button variant="primary" onClick={onExportCsv}>
            <Download size={14} />
            <span>تصدير CSV</span>
          </Button>
        </>
      }
    >
      <div className="stripe-form-grid-2">
        {[
          ['إجمالي المبيعات', money(total)],
          ['المتبقي على العملاء', money(sum(({ dueAmount }) => dueAmount))],
          ['متوسط قيمة الطلب', money(sold.length ? total / sold.length : 0)],
          ['تحتاج إلى تجديد', sold.filter(needsRenewal).length],
        ].map(([label, value]) => (
          <div key={label} className="kpi-card">
            <div className="kpi-label">{label}</div>
            <div className="kpi-value tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      {sold.length > 0 && (
        <ul className="order-services" style={{ marginTop: 14 }}>
          {salesByService(sold).map(({ serviceId, name, quantity, revenue }) => (
            <li key={serviceId}>
              <div className="order-service-name" dir="auto">
                {name}
                {quantity > 1 && ` × ${quantity}`}
              </div>
              <div className="order-service-price tabular-nums" dir="ltr">
                {money(revenue)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
