import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';
import { Select } from './Select';

export interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  pageSizeOptions?: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  loading?: boolean;
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  pageSizeOptions = [10, 25, 50, 100],
  onPageChange,
  onPageSizeChange,
  loading = false,
}: PaginationProps) {
  if (totalItems <= 0) return null;

  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const rangeStart = (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(totalItems, safePage * pageSize);

  const sizeOptions = pageSizeOptions.map((n) => ({
    value: String(n),
    label: `${n} صف`,
  }));

  return (
    <div className="stripe-pagination-bar">
      <div className="stripe-pagination-info">
        {onPageSizeChange && (
          <div style={{ width: 108 }}>
            <Select
              ariaLabel="عدد الصفوف في الصفحة"
              value={String(pageSize)}
              onChange={(v) => onPageSizeChange(Number(v) || pageSize)}
              options={sizeOptions}
            />
          </div>
        )}
        <span className="tabular-nums">
          عرض {rangeStart}–{rangeEnd} من أصل {totalItems}
        </span>
      </div>

      <div className="stripe-pagination-controls">
        <Button
          variant="secondary"
          size="sm"
          disabled={safePage <= 1 || loading}
          aria-label="الصفحة السابقة"
          title="الصفحة السابقة"
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
        >
          <ChevronRight size={15} />
        </Button>
        <span className="stripe-pagination-indicator tabular-nums">
          {safePage} / {safeTotalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={safePage >= safeTotalPages || loading}
          aria-label="الصفحة التالية"
          title="الصفحة التالية"
          onClick={() => onPageChange(Math.min(safeTotalPages, safePage + 1))}
        >
          <ChevronLeft size={15} />
        </Button>
      </div>
    </div>
  );
}
