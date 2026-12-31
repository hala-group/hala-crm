import type { SubscriberMapStatus } from '../../../core/utils/subscribers-map';
import { Button, Drawer, Select } from '../../../ui';

export interface MapFilterDrawerProps {
  open: boolean;
  onClose: () => void;
  status: SubscriberMapStatus | 'all';
  city: string;
  cityOptions: Array<{ value: string; label: string }>;
  onStatusChange: (status: SubscriberMapStatus | 'all') => void;
  onCityChange: (city: string) => void;
  onClear: () => void;
  onApply: () => void;
}

const STATUS_OPTIONS = [
  { value: 'all', label: 'الكل' },
  { value: 'active', label: 'طلب قائم' },
  { value: 'pending', label: 'تنتهي قريباً' },
  { value: 'expired', label: 'منتهي أو ملغي' },
];

export function MapFilterDrawer({
  open,
  onClose,
  status,
  city,
  cityOptions,
  onStatusChange,
  onCityChange,
  onClear,
  onApply,
}: MapFilterDrawerProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="تصفية نتائج الخريطة"
      subtitle="حصر العملاء الظاهرين حسب آخر طلب أو المدينة"
      footer={
        <>
          <Button variant="secondary" onClick={onClear}>
            مسح الفلاتر
          </Button>
          <Button variant="primary" onClick={onApply}>
            تطبيق التصفية
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Select
          label="آخر طلب"
          value={status}
          onChange={(val) => onStatusChange(val as SubscriberMapStatus | 'all')}
          options={STATUS_OPTIONS}
        />

        <Select
          label="المدينة"
          value={city}
          onChange={onCityChange}
          options={cityOptions}
          searchable
          searchPlaceholder="ابحث عن مدينة..."
        />
      </div>
    </Drawer>
  );
}
