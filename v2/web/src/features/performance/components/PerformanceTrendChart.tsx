import { useId, useMemo, useState, type ReactNode } from 'react';
import type { TrendPoint } from '../../../core/api/performance.api';
import { PageModule } from '../../../ui';

export interface PerformanceTrendChartProps {
  title: string;
  subtitle?: string;
  points: TrendPoint[];
  valueSuffix?: string;
  primaryLabel: string;
  secondaryLabel?: string;
  primaryUnit?: string;
  secondaryUnit?: string;
  mode?: 'line' | 'bar-line';
  rtlTimeAxis?: boolean;
  inlineLegend?: boolean;
  headerAction?: ReactNode;
}

const SVG_W = 620;
const SVG_H = 190;
const PAD_LEFT = 46;
const PAD_RIGHT = 46;
const PAD_TOP = 16;
const PAD_BOTTOM = 16;
const PLOT_W = SVG_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_H - PAD_TOP - PAD_BOTTOM;

interface MappedPoint {
  label: string;
  value: number;
  secondaryValue?: number;
  x: number;
  y: number;
  ySecondary?: number;
  barH?: number;
}

function niceCeil(maxVal: number, stepCount = 4): number {
  if (maxVal <= 0) return stepCount;
  const rawStep = maxVal / stepCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return niceNorm * mag * stepCount;
}

export function PerformanceTrendChart({
  title,
  subtitle,
  points,
  valueSuffix = '%',
  primaryLabel,
  secondaryLabel,
  primaryUnit = '%',
  secondaryUnit = 'طلب',
  mode = 'line',
  rtlTimeAxis = false,
  inlineLegend = false,
  headerAction,
}: PerformanceTrendChartProps) {
  const uid = useId().replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const orderedPoints = useMemo(() => {
    if (!points || points.length === 0) return [];
    // In RTL time axis, Week 1 appears on the right (higher SVG X) and latest week on the left (lower SVG X)
    return rtlTimeAxis ? [...points].reverse() : points;
  }, [points, rtlTimeAxis]);

  const {
    mapped,
    primaryPath,
    primaryArea,
    secondaryPath,
    leftTicks,
    rightTicks,
    barWidth,
  } = useMemo(() => {
    if (orderedPoints.length === 0) {
      return {
        mapped: [] as MappedPoint[],
        primaryPath: '',
        primaryArea: '',
        secondaryPath: '',
        leftTicks: [] as number[],
        rightTicks: [] as number[],
        barWidth: 28,
      };
    }

    const maxPrimary = mode === 'bar-line' ? 100 : Math.max(...orderedPoints.map((p) => p.value), 10);
    const hasSecondary = orderedPoints.some((p) => p.secondaryValue !== undefined);
    const maxSecRaw = hasSecondary
      ? Math.max(...orderedPoints.map((p) => p.secondaryValue ?? 0), 4)
      : 4;
    const maxSecondary = niceCeil(maxSecRaw, 4);

    const n = orderedPoints.length;
    const slotW = PLOT_W / Math.max(n, 1);
    const calcBarW = Math.min(44, Math.max(18, slotW * 0.34));

    const list: MappedPoint[] = orderedPoints.map((pt, i) => {
      const x =
        mode === 'bar-line'
          ? PAD_LEFT + slotW * (i + 0.5)
          : n === 1
            ? PAD_LEFT + PLOT_W / 2
            : PAD_LEFT + (PLOT_W * i) / (n - 1);

      const ratio = Math.max(0, Math.min(1, pt.value / maxPrimary));
      const y = PAD_TOP + PLOT_H - ratio * PLOT_H;

      let ySecondary: number | undefined;
      let barH: number | undefined;
      if (hasSecondary && pt.secondaryValue !== undefined) {
        const secRatio = Math.max(0, Math.min(1, pt.secondaryValue / maxSecondary));
        barH = secRatio * PLOT_H;
        ySecondary = PAD_TOP + PLOT_H - barH;
      }

      return {
        label: pt.label,
        value: pt.value,
        secondaryValue: pt.secondaryValue,
        x,
        y,
        ySecondary,
        barH,
      };
    });

    const pPath = list
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const baseLine = PAD_TOP + PLOT_H;
    const pArea =
      mode === 'line' && list.length > 1
        ? `${pPath} L ${list[list.length - 1].x.toFixed(1)} ${baseLine} L ${list[0].x.toFixed(1)} ${baseLine} Z`
        : '';

    const secPts = list.filter((p) => p.ySecondary !== undefined);
    const sPath =
      mode === 'line' && secPts.length > 0
        ? secPts
            .map(
              (p, i) =>
                `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${(p.ySecondary ?? baseLine).toFixed(1)}`,
            )
            .join(' ')
        : '';

    const rTicks = [0, 25, 50, 75, 100];
    const lTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxSecondary * f));

    return {
      mapped: list,
      primaryPath: pPath,
      primaryArea: pArea,
      secondaryPath: sPath,
      leftTicks: lTicks,
      rightTicks: rTicks,
      barWidth: calcBarW,
    };
  }, [orderedPoints, mode]);

  const activePoint = hoverIdx !== null ? mapped[hoverIdx] ?? null : null;

  const legendBlock = (
    <div className="perf-chart-legend">
      <span className="perf-legend-item">
        <span
          className={`perf-legend-dot ${
            mode === 'bar-line' ? 'perf-legend-dot-line' : 'perf-legend-dot-primary'
          }`}
        />
        <span>{primaryLabel}</span>
      </span>
      {secondaryLabel && (mode === 'bar-line' || secondaryPath) && (
        <span className="perf-legend-item">
          <span
            className={`perf-legend-dot ${
              mode === 'bar-line' ? 'perf-legend-bar-swatch' : 'perf-legend-dot-secondary'
            }`}
          />
          <span>{secondaryLabel}</span>
        </span>
      )}
    </div>
  );

  return (
    <PageModule
      title={title}
      subtitle={subtitle}
      headerAction={inlineLegend ? headerAction : <div className="perf-chart-legend-wrap">{headerAction}{legendBlock}</div>}
    >
      {inlineLegend && <div className="perf-inline-legend-row">{legendBlock}</div>}

      {mapped.length === 0 ? (
        <div className="stripe-empty" style={{ paddingBlock: 28 }}>
          لا توجد بيانات زمنية متاحة لهذه الفترة
        </div>
      ) : (
        <div className="perf-trend-container" onMouseLeave={() => setHoverIdx(null)}>
          <div
            className={`perf-trend-svg-wrap ${mode === 'bar-line' ? 'is-compact' : ''}`}
            dir="ltr"
          >
            <svg
              viewBox={`0 0 ${SVG_W} ${SVG_H}`}
              className="perf-trend-svg"
              preserveAspectRatio="none"
              role="img"
              aria-label={title}
            >
              {mode === 'line' && (
                <defs>
                  <linearGradient id={`posGrad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--stripe-positive-dot)" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="var(--stripe-positive-dot)" stopOpacity="0" />
                  </linearGradient>
                </defs>
              )}

              {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
                const yPos = PAD_TOP + PLOT_H * (1 - frac);
                return (
                  <g key={idx}>
                    <line
                      x1={PAD_LEFT}
                      y1={yPos}
                      x2={SVG_W - PAD_RIGHT}
                      y2={yPos}
                      stroke="var(--stripe-keyline)"
                      strokeDasharray={idx === 0 ? undefined : '4 4'}
                    />
                    {mode === 'bar-line' && (
                      <>
                        <text
                          x={PAD_LEFT - 8}
                          y={yPos + 3.5}
                          textAnchor="end"
                          className="perf-axis-tick"
                        >
                          {leftTicks[idx]}
                        </text>
                        <text
                          x={SVG_W - PAD_RIGHT + 8}
                          y={yPos + 3.5}
                          textAnchor="start"
                          className="perf-axis-tick"
                        >
                          {rightTicks[idx]}%
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {mode === 'bar-line' && (
                <>
                  <text x={PAD_LEFT - 8} y={10} textAnchor="end" className="perf-axis-unit">
                    {secondaryUnit}
                  </text>
                  <text x={SVG_W - PAD_RIGHT + 8} y={10} textAnchor="start" className="perf-axis-unit">
                    {primaryUnit}
                  </text>
                </>
              )}

              {mode === 'bar-line' &&
                mapped.map((pt, i) => {
                  if (pt.ySecondary === undefined || pt.barH === undefined) return null;
                  const isActive = hoverIdx === i;
                  const barX = pt.x - barWidth / 2;
                  return (
                    <g key={`bar-${pt.label}-${i}`}>
                      <rect
                        x={barX}
                        y={pt.ySecondary}
                        width={barWidth}
                        height={Math.max(2, pt.barH)}
                        rx={4}
                        fill={isActive ? 'var(--stripe-brand)' : 'rgba(99, 91, 255, 0.24)'}
                      />
                      <text
                        x={pt.x}
                        y={Math.max(12, pt.ySecondary - 5)}
                        textAnchor="middle"
                        className="perf-bar-value-label"
                      >
                        {pt.secondaryValue}
                      </text>
                    </g>
                  );
                })}

              {primaryArea && <path d={primaryArea} fill={`url(#posGrad-${uid})`} />}

              {secondaryPath && (
                <path
                  d={secondaryPath}
                  fill="none"
                  stroke="var(--stripe-brand)"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {primaryPath && (
                <path
                  d={primaryPath}
                  fill="none"
                  stroke={mode === 'bar-line' ? 'var(--brand-navy)' : 'var(--stripe-positive-dot)'}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {activePoint && (
                <line
                  x1={activePoint.x}
                  y1={PAD_TOP}
                  x2={activePoint.x}
                  y2={PAD_TOP + PLOT_H}
                  stroke="var(--stripe-keyline-strong)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}

              {mapped.map((pt, i) => {
                const isActive = hoverIdx === i;
                return (
                  <g key={`hit-${pt.label}-${i}`}>
                    {mode === 'line' ? (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 5 : 3}
                        fill="var(--stripe-surface)"
                        stroke="var(--stripe-positive-dot)"
                        strokeWidth="2"
                      />
                    ) : (
                      isActive && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={4}
                          fill="var(--brand-navy)"
                        />
                      )
                    )}
                    <rect
                      x={pt.x - 32}
                      y={0}
                      width={64}
                      height={SVG_H}
                      fill="transparent"
                      style={{ cursor: 'pointer' }}
                      onMouseEnter={() => setHoverIdx(i)}
                    />
                  </g>
                );
              })}
            </svg>

            {activePoint && (
              <div
                className="perf-trend-tooltip"
                dir="rtl"
                style={{
                  left: `${Math.min(82, Math.max(18, (activePoint.x / SVG_W) * 100))}%`,
                }}
              >
                <div className="perf-trend-tooltip-title">{activePoint.label}</div>
                <div className="perf-trend-tooltip-row">
                  <span
                    className={`perf-legend-dot ${
                      mode === 'bar-line' ? 'perf-legend-dot-line' : 'perf-legend-dot-primary'
                    }`}
                  />
                  <span>{primaryLabel}:</span>
                  <strong className="tabular-nums" dir="ltr">
                    {activePoint.value}
                    {valueSuffix}
                  </strong>
                </div>
                {secondaryLabel && activePoint.secondaryValue !== undefined && (
                  <div className="perf-trend-tooltip-row">
                    <span
                      className={`perf-legend-dot ${
                        mode === 'bar-line' ? 'perf-legend-bar-swatch' : 'perf-legend-dot-secondary'
                      }`}
                    />
                    <span>{secondaryLabel}:</span>
                    <strong className="tabular-nums" dir="ltr">
                      {activePoint.secondaryValue}
                    </strong>
                  </div>
                )}
              </div>
            )}
          </div>

          <div
            className="perf-trend-xaxis"
            dir="ltr"
            style={{ paddingInlineStart: PAD_LEFT / 6, paddingInlineEnd: PAD_RIGHT / 6 }}
          >
            {mapped.map((pt, i) => (
              <button
                key={`${pt.label}-axis-${i}`}
                type="button"
                className={`perf-trend-xlabel ${hoverIdx === i ? 'active' : ''}`}
                onMouseEnter={() => setHoverIdx(i)}
                onFocus={() => setHoverIdx(i)}
              >
                {pt.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </PageModule>
  );
}
