import { NavLink } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Download,
  GitBranch,
  LayoutDashboard,
  Trophy,
} from 'lucide-react';
import type { PerformanceRange } from '../../../core/api/performance.api';
import { Button, DateRangePicker } from '../../../ui';

export interface PerformanceHeaderProps {
  activeRange: PerformanceRange;
  onRangeChange: (range: PerformanceRange) => void;
  customStart: string;
  customEnd: string;
  onCustomStartChange: (val: string) => void;
  onCustomEndChange: (val: string) => void;
  onApplyCustomRange: () => void;
  onExport: () => void;
  isExporting?: boolean;
  exportDisabled?: boolean;
}

const RANGE_OPTIONS: Array<{ value: PerformanceRange; label: string }> = [
  { value: 'today', label: 'اليوم' },
  { value: 'this_week', label: 'هذا الأسبوع' },
  { value: 'this_month', label: 'هذا الشهر' },
  { value: 'all_time', label: 'الكل' },
  { value: 'custom', label: 'مخصص' },
];

const NAV_TABS = [
  { to: '/performance', label: 'نظرة عامة', icon: LayoutDashboard, end: true },
  { to: '/performance/leaderboard', label: 'لوحة الصدارة', icon: Trophy, end: false },
  { to: '/performance/sources', label: 'مقارنة المصادر', icon: GitBranch, end: false },
  { to: '/performance/attendance', label: 'الحضور والانضباط', icon: Clock, end: false },
];

export function PerformanceHeader({
  activeRange,
  onRangeChange,
  customStart,
  customEnd,
  onCustomStartChange,
  onCustomEndChange,
  onApplyCustomRange,
  onExport,
  isExporting = false,
  exportDisabled = false,
}: PerformanceHeaderProps) {
  return (
    <header className="perf-header-wrap">
      <div className="perf-header-top">
        <div>
          <h1 className="dash-title">أداء الفريق</h1>
          <p className="dash-subtitle">
            متابعة إنتاجية ومبيعات فريق المبيعات والتحويلات اللحظية
          </p>
        </div>

        <div className="perf-header-controls">
          <div className="segmented-tabs" role="group" aria-label="الفترة الزمنية">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`segmented-tab ${activeRange === opt.value ? 'active' : ''}`}
                onClick={() => onRangeChange(opt.value)}
              >
                {opt.value === 'custom' && (
                  <Calendar size={13} style={{ marginInlineEnd: 4, verticalAlign: '-2px' }} />
                )}
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="md"
            icon={<Download size={15} />}
            loading={isExporting}
            disabled={exportDisabled}
            onClick={onExport}
          >
            تصدير التقرير
          </Button>
        </div>
      </div>

      {activeRange === 'custom' && (
        <div className="perf-custom-range-bar">
          <div style={{ minWidth: 250 }}>
            <DateRangePicker
              ariaLabel="نطاق الفترة المخصصة"
              value={{
                preset: customStart || customEnd ? 'custom' : 'all',
                fromDate: customStart,
                toDate: customEnd,
              }}
              onChange={(next) => {
                onCustomStartChange(next.fromDate);
                onCustomEndChange(next.toDate);
              }}
            />
          </div>
          <Button
            variant="primary"
            size="md"
            disabled={!customStart || !customEnd}
            onClick={onApplyCustomRange}
          >
            تطبيق الفلتر
          </Button>
        </div>
      )}

      <nav className="perf-subnav" aria-label="أقسام الأداء">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `perf-subnav-link ${isActive ? 'active' : ''}`
              }
            >
              <Icon size={16} aria-hidden="true" />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </header>
  );
}
