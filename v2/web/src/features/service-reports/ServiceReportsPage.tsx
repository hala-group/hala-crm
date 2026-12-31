import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, RotateCw } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  downloadServiceReport,
  getServiceReport,
  getServiceReportOptions,
  type LeadStageKey,
  type ReportListFilter,
  type ServiceFigures,
  type ServiceReport,
  type ServiceReportFilter,
  type ServiceReportOptions,
} from '../../core/api/service-reports.api';
import { useDomains } from '../../core/context/DomainContext';
import { formatMoney } from '../../core/utils/format';
import { getStageMeta, LEAD_STAGES } from '../../core/utils/leads';
import {
  listFromParam,
  listToParam,
  REPORT_RANGES,
  reportPeriod,
  type OpenList,
} from '../../core/utils/service-reports';
import {
  Alert,
  Badge,
  Button,
  DateRangePicker,
  PageModule,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../ui';
import { ReportListModal } from './ReportListModal';

const STAGES = LEAD_STAGES as LeadStageKey[];

interface NumberButtonProps {
  value: number;
  /** What the number means, for screen readers. */
  label: string;
  text?: string;
  onOpen: () => void;
}

/** A number that opens the list behind it. Nothing is behind a zero. */
function NumberButton({ value, label, text = value.toLocaleString('en-US'), onOpen }: NumberButtonProps) {
  if (!value) return <span className="service-report-zero tabular-nums">{text}</span>;
  return (
    <button type="button" className="service-report-number tabular-nums" aria-label={`${label}: ${text}`} title="عرض القائمة" onClick={onOpen}>
      {text}
    </button>
  );
}

function StageBar({ figures, name, onOpen }: { figures: ServiceFigures; name: string; onOpen: (stage: LeadStageKey) => void }) {
  if (!figures.leads) return <span className="service-report-zero">—</span>;
  return (
    <div className="service-report-stages">
      {STAGES.filter((stage) => figures.stages[stage]).map((stage) => {
        const { label, tone } = getStageMeta(stage);
        return (
          <button
            key={stage}
            type="button"
            className="service-report-stage"
            aria-label={`${name}، ${label}: ${figures.stages[stage]}`}
            title="عرض القائمة"
            onClick={() => onOpen(stage)}
          >
            <Badge tone={tone} dot={false}>
              {label} <span className="tabular-nums">{figures.stages[stage]}</span>
            </Badge>
          </button>
        );
      })}
    </div>
  );
}

export function ServiceReportsPage() {
  const { version, hasSeveral, selected } = useDomains();
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState<{ version: number; values: ServiceReportOptions } | null>(null);
  const [loaded, setLoaded] = useState<{ version: number; filter: ServiceReportFilter; report: ServiceReport } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);

  const range = REPORT_RANGES.find(({ value }) => value === params.get('range'))?.value ?? 'this_month';
  const [from, to] = [params.get('from') ?? '', params.get('to') ?? ''];
  const waitsForDates = range === 'custom' && !(from && to);

  const known = options?.version === version ? options.values : null;
  // A choice that no longer exists, for example after changing the domain, counts as "all".
  const choice = (name: string, values: string[] | undefined) => {
    const value = params.get(name) ?? '';
    return values?.includes(value) ? value : '';
  };
  const serviceId = choice('service', known?.services.map(({ id }) => id));
  const employeeId = choice('employee', known?.employees.map(({ id }) => id));
  const source = choice('source', known?.sources.map(({ value }) => value));

  const change = useCallback(
    (values: Record<string, string>, replace = true) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(values)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace },
      ),
    [setParams],
  );
  const filterBy = (values: Record<string, string>) => change({ ...values, list: '' });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getServiceReportOptions()
      .then((values) => {
        if (!cancelled) setOptions({ version, values });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(apiErrorMessage(err, 'تعذر تحميل التقرير. تحقق من الاتصال ثم حاول مرة أخرى.'));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version, attempt]);

  useEffect(() => {
    if (!known) return;
    if (waitsForDates) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const filter: ServiceReportFilter = {
      ...reportPeriod(range, from, to), service_id: serviceId, user_id: employeeId, source,
    };
    setLoading(true);
    setError(null);
    getServiceReport(filter)
      .then((report) => {
        if (!cancelled) setLoaded({ version, filter, report });
      })
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'تعذر تحميل التقرير. تحقق من الاتصال ثم حاول مرة أخرى.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [known, version, waitsForDates, range, from, to, serviceId, employeeId, source]);

  const current = loaded?.version === version && !waitsForDates && !error ? loaded : null;
  const report = current?.report;

  const listParam = params.get('list');
  const open = useMemo(() => {
    const list = listFromParam(listParam);
    if (!list || !current) return null;
    const { report, filter } = current;
    const row = list.serviceId ? report.services.find(({ id }) => id === list.serviceId) : report.total;
    if (!row) return null;
    const { metric, stage } = list;
    const service = list.serviceId ? report.services.find(({ id }) => id === list.serviceId)!.name : 'كل الخدمات';
    const names = {
      leads: stage ? `العملاء في مرحلة «${getStageMeta(stage).label}»` : 'العملاء المحتملون',
      ordered: 'من طلبوا الخدمة',
      orders: 'الطلبات',
      without_service: '',
    };
    const expected =
      metric === 'without_service' ? (report.withoutService ?? 0)
        : metric === 'leads' && stage ? (row.stages[stage as LeadStageKey] ?? 0)
          : row[metric];
    return {
      title: metric === 'without_service' ? 'تم التواصل معهم دون اختيار خدمة' : `${names[metric]} – ${service}`,
      expected,
      filter: { ...filter, metric, stage, service_id: list.serviceId ?? filter.service_id } as ReportListFilter,
    };
  }, [listParam, current]);

  const show = (list: OpenList) => change({ list: listToParam(list) }, false);
  const close = useCallback(() => change({ list: '' }), [change]);

  const download = async (filter: ServiceReportFilter | ReportListFilter) => {
    setExporting(true);
    try {
      const url = window.URL.createObjectURL(await downloadServiceReport(filter));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'تقرير الخدمات.xlsx';
      link.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      close();
      setError(apiErrorMessage(err, 'تعذر تصدير الملف. حاول مرة أخرى.'));
    } finally {
      setExporting(false);
    }
  };

  const showDomain = hasSeveral && !selected;
  const rowCells = (figures: ServiceFigures, name: string, id?: string) => (
    <>
      <TableCell align="center">
        <NumberButton value={figures.leads} label={`${name}، العملاء المحتملون`} onOpen={() => show({ metric: 'leads', serviceId: id })} />
      </TableCell>
      <TableCell>
        <StageBar figures={figures} name={name} onOpen={(stage) => show({ metric: 'leads', serviceId: id, stage })} />
      </TableCell>
      <TableCell align="center">
        <NumberButton value={figures.ordered} label={`${name}، طلبوا الخدمة`} onOpen={() => show({ metric: 'ordered', serviceId: id })} />
      </TableCell>
      <TableCell align="center">
        <NumberButton
          value={figures.ordered}
          text={figures.leads ? `${figures.conversionRate}%` : '—'}
          label={`${name}، نسبة التحويل`}
          onOpen={() => show({ metric: 'ordered', serviceId: id })}
        />
      </TableCell>
      <TableCell align="center">
        <NumberButton value={figures.orders} label={`${name}، الطلبات`} onOpen={() => show({ metric: 'orders', serviceId: id })} />
      </TableCell>
      <TableCell align="end">
        <NumberButton
          value={figures.orders}
          text={formatMoney(figures.sales, false, report?.currency)}
          label={`${name}، المبيعات`}
          onOpen={() => show({ metric: 'orders', serviceId: id })}
        />
      </TableCell>
    </>
  );

  return (
    <div className="stripe-stack">
      <header className="perf-header-top">
        <div>
          <h1 className="dash-title">تقارير الخدمات</h1>
          <p className="dash-subtitle">الاهتمام والتحويل والمبيعات لكل خدمة. اضغط على أي رقم لعرض القائمة.</p>
        </div>
        <div className="perf-header-controls">
          <Button variant="secondary" icon={<RotateCw size={15} />} loading={loading} onClick={() => setAttempt((count) => count + 1)}>
            تحديث
          </Button>
          <Button
            variant="secondary"
            icon={<Download size={15} />}
            loading={exporting}
            disabled={!current || loading}
            onClick={() => current && void download(current.filter)}
          >
            تصدير Excel
          </Button>
        </div>
      </header>

      <div className="service-report-filters">
        <Select
          label="الفترة"
          value={range}
          onChange={(value) => filterBy({ range: value, from: '', to: '' })}
          options={REPORT_RANGES}
        />
        {range === 'custom' && (
          <div className="service-report-dates">
            <span className="service-report-label">من – إلى</span>
            <DateRangePicker
              ariaLabel="الفترة المخصصة"
              value={{ preset: from || to ? 'custom' : 'all', fromDate: from, toDate: to }}
              onChange={(next) => filterBy({ from: next.fromDate, to: next.toDate })}
            />
          </div>
        )}
        <Select
          label="الخدمة"
          value={serviceId}
          onChange={(value) => filterBy({ service: value })}
          searchable
          searchPlaceholder="ابحث عن خدمة..."
          options={[
            { value: '', label: 'كل الخدمات' },
            ...(known?.services ?? []).map(({ id, name, domain_name, is_active }) => ({
              value: id,
              label: `${name}${showDomain ? ` – ${domain_name}` : ''}${is_active ? '' : ' (متوقفة)'}`,
            })),
          ]}
        />
        {(known?.employees.length ?? 0) > 0 && (
          <Select
            label="الموظف"
            value={employeeId}
            onChange={(value) => filterBy({ employee: value })}
            searchable={known!.employees.length > 8}
            options={[
              { value: '', label: 'كل الموظفين' },
              ...known!.employees.map(({ id, name }) => ({ value: id, label: name })),
            ]}
          />
        )}
        <Select
          label="المصدر"
          value={source}
          onChange={(value) => filterBy({ source: value })}
          searchable={(known?.sources.length ?? 0) > 8}
          options={[{ value: '', label: 'كل المصادر' }, ...(known?.sources ?? [])]}
        />
      </div>

      {error && <Alert tone="critical" title="حدث خطأ">{error}</Alert>}
      {waitsForDates && <div className="stripe-empty">اختر بداية الفترة ونهايتها لعرض التقرير.</div>}
      {!report && loading && <div className="stripe-empty">جاري تحميل التقرير...</div>}

      {report && (
        <div className="stripe-stack" style={{ opacity: loading ? 0.6 : 1 }} aria-busy={loading}>
          {report.withoutService !== null && (
            <div className="service-report-without">
              <span>تم التواصل معهم دون اختيار خدمة</span>
              <NumberButton
                value={report.withoutService}
                label="تم التواصل معهم دون اختيار خدمة"
                onOpen={() => show({ metric: 'without_service' })}
              />
            </div>
          )}
          <PageModule noPadding>
            {report.services.length === 0 ? (
              <div className="stripe-empty">لا توجد خدمات في المجالات المتاحة لك.</div>
            ) : (
              <Table className="service-report-table">
                <TableHead>
                  <tr>
                    <TableHeaderCell>الخدمة</TableHeaderCell>
                    <TableHeaderCell align="center">العملاء المحتملون</TableHeaderCell>
                    <TableHeaderCell>المراحل</TableHeaderCell>
                    <TableHeaderCell align="center">طلبوا الخدمة</TableHeaderCell>
                    <TableHeaderCell align="center">نسبة التحويل</TableHeaderCell>
                    <TableHeaderCell align="center">الطلبات</TableHeaderCell>
                    <TableHeaderCell align="end">المبيعات</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {report.services.map((service) => (
                    <TableRow key={service.id}>
                      <TableCell>
                        <div className="service-report-name">{service.name}</div>
                        {(showDomain || !service.is_active) && (
                          <div className="service-report-note">
                            {[showDomain && service.domain_name, !service.is_active && 'متوقفة'].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </TableCell>
                      {rowCells(service, service.name, service.id)}
                    </TableRow>
                  ))}
                  <TableRow className="service-report-total">
                    <TableCell>
                      <div className="service-report-name">الإجمالي</div>
                      <div className="service-report-note">دون تكرار</div>
                    </TableCell>
                    {rowCells(report.total, 'الإجمالي')}
                  </TableRow>
                </TableBody>
              </Table>
            )}
          </PageModule>
          <div className="service-report-help">
            <p>العميل المهتم بخدمتين يُحسب في كل منهما، ويُحسب مرة واحدة في الإجمالي. وكذلك الطلب الذي فيه خدمتان.</p>
            <p>نسبة التحويل: من طلبوا الخدمة من بين العملاء الذين سُجلت لهم خلال الفترة.</p>
            <p>المبيعات من بنود الطلبات غير الملغاة، دون الرسوم الإضافية والخصومات العامة على الطلب.</p>
          </div>
        </div>
      )}

      {open && (
        <ReportListModal
          key={listParam}
          title={open.title}
          expected={open.expected}
          filter={open.filter}
          currency={report!.currency}
          exporting={exporting}
          onExport={() => void download(open.filter)}
          onClose={close}
        />
      )}
    </div>
  );
}
