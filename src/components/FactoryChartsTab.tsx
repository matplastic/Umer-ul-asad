import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, RefreshCw, Search } from 'lucide-react';
import type { Pool, PlannedPool, ProjectSummary } from '../types';
import { STAGES } from '../data/mockData';
import {
  cellText, finishReport, gapText, onTimeReport, prettyDay, projectOptions, stageTimeReport, stockReport,
  STOCK_GROUPS, STOCK_STATUSES,
  type Cell, type DayRange, type DeliveryStatus, type FinishRow, type ReportDoc, type StockData, type StockStatus,
} from '../lib/factoryReports';
import { downloadReportExcel, downloadReportPdf, type LegendItem } from '../lib/reportDownload';
import {
  dbFetchIncomingMaterials, dbFetchMaterialRequests, dbFetchMaterialReturns, dbFetchMaterials, dbFetchPurchaseOrders, dbFetchSuppliers,
} from '../lib/firebaseService';
import { addDaysToDate, localDateStr } from '../lib/localDate';
import { PageTabs } from './ui/PageTabs';
import { usePager, Pager } from './ui/Pager';

interface FactoryChartsTabProps {
  pools: Pool[];
  plannedPools: PlannedPool[];
  projectsSummary: ProjectSummary[];
}

type ChartId = 'on_time' | 'finish' | 'stage_time' | 'stock';

const BLUE = '#257de0';
const ORANGE = '#f47230';
const GREEN = '#00b894';
const GREY = '#94a3b8';
const MARK = '#475569';

/** Four charts about the factory. Each has its filters, the records behind it, and an Excel and a PDF file. */
export const FactoryChartsTab: React.FC<FactoryChartsTabProps> = ({ pools, plannedPools, projectsSummary }) => {
  const [chart, setChart] = useState<ChartId>('on_time');
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 px-4 sm:px-5 pt-3 sm:pt-0">
        <PageTabs
          label="Charts"
          idPrefix="chart-tab"
          active={chart}
          onChange={id => setChart(id as ChartId)}
          tabs={[
            { id: 'on_time', label: 'Delivered on time' },
            { id: 'finish', label: 'Project finish dates' },
            { id: 'stage_time', label: 'Time in each stage' },
            { id: 'stock', label: 'Days of stock left' },
          ]}
        />
      </div>
      {chart === 'on_time' && <OnTimeChart pools={pools} />}
      {chart === 'finish' && <FinishChart pools={pools} plannedPools={plannedPools} projects={projectsSummary} />}
      {chart === 'stage_time' && <StageTimeChart pools={pools} />}
      {chart === 'stock' && <StockChart />}
    </div>
  );
};

// ── Shared pieces ────────────────────────────────────────────────────────────

const FIELD = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800';

const Choice: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }> =
  ({ label, value, onChange, options }) => (
    <label className="block min-w-0">
      <span className="block text-sm font-medium text-slate-600 mb-1">{label}</span>
      <select className={FIELD} value={value} onChange={e => onChange(e.target.value)}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );

const PERIODS = [
  { value: 'month', label: 'This month' }, { value: 'last_month', label: 'Last month' },
  { value: '3', label: 'Last 3 months' }, { value: '6', label: 'Last 6 months' }, { value: '12', label: 'Last 12 months' },
  { value: 'year', label: 'This year' }, { value: 'all', label: 'All dates' }, { value: 'custom', label: 'Choose dates' },
];

function presetRange(id: string): DayRange {
  const today = localDateStr();
  const now = new Date();
  const monthStart = (back: number) => localDateStr(new Date(now.getFullYear(), now.getMonth() - back, 1));
  if (id === 'month') return { from: monthStart(0), to: today };
  if (id === 'last_month') return { from: monthStart(1), to: addDaysToDate(monthStart(0), -1) };
  if (id === 'year') return { from: `${now.getFullYear()}-01-01`, to: today };
  if (id === 'all') return { from: '1900-01-01', to: today };
  return { from: monthStart(Number(id) - 1), to: today };
}

/** The period list, with two date boxes when "Choose dates" is picked. */
function usePeriod(initial: string) {
  const [period, setPeriod] = useState(initial);
  const [custom, setCustom] = useState<DayRange>(() => presetRange(initial));
  const range = useMemo(() => {
    if (period !== 'custom') return presetRange(period);
    return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
  }, [period, custom]);
  const pick = (id: string) => {
    if (id === 'custom') setCustom(range.from === '1900-01-01' ? presetRange('12') : range);
    setPeriod(id);
  };
  const dateBox = (label: string, key: keyof DayRange) => (
    <label className="block min-w-0">
      <span className="block text-sm font-medium text-slate-600 mb-1">{label}</span>
      <input type="date" className={FIELD} value={custom[key]} onChange={e => { const v = e.target.value; if (v) setCustom(c => ({ ...c, [key]: v })); }} />
    </label>
  );
  const fields = (
    <>
      <Choice label="Dates" value={period} onChange={pick} options={PERIODS} />
      {period === 'custom' && <>{dateBox('From', 'from')}{dateBox('To', 'to')}</>}
    </>
  );
  return { range, fields };
}

function useProject(items: { projectName: string }[]) {
  const [project, setProject] = useState('');
  const options = useMemo(() => projectOptions(items), [items]);
  const projectLabel = options.find(o => o.value === project)?.label || 'All projects';
  const field = <Choice label="Project" value={project} onChange={setProject} options={[{ value: '', label: 'All projects' }, ...options]} />;
  return { project, projectLabel, field };
}

interface PanelProps {
  report: ReportDoc;
  filters: React.ReactNode;
  legend: LegendItem[];
  /** Null when there is nothing to draw. */
  chart: ((svgRef: React.Ref<SVGSVGElement>) => React.ReactNode) | null;
  emptyText: string;
}

const ReportPanel: React.FC<PanelProps> = ({ report, filters, legend, chart, emptyText }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [tableIndex, setTableIndex] = useState(0);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The search box narrows every table, and the downloads follow it.
  const shown = useMemo<ReportDoc>(() => {
    const q = search.trim().toLowerCase();
    if (!q) return report;
    return {
      ...report,
      filters: [...report.filters, ['Tables show only', `"${search.trim()}"`]],
      tables: report.tables.map(t => ({ ...t, rows: t.rows.filter(r => r.some((v, i) => cellText(v, t.columns[i].kind).toLowerCase().includes(q))) })),
    };
  }, [report, search]);
  const table = shown.tables[Math.min(tableIndex, shown.tables.length - 1)];
  const { rows, pager } = usePager<Cell[]>(table.rows, `${table.title}|${JSON.stringify(shown.filters)}`);

  const download = async (make: () => void | Promise<void>) => {
    setBusy(true);
    setError('');
    try { await make(); } catch (err) {
      console.error('[FactoryChartsTab] Download failed:', err);
      setError('The file could not be made. Please try again.');
    } finally { setBusy(false); }
  };
  const button = 'flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-50';

  return (
    <div className="space-y-4">
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900">{report.title}</h3>
            <p className="text-sm text-slate-600 mt-0.5" data-testid="chart-headline">{report.headline}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={button} disabled={busy} data-testid="chart-excel" onClick={() => download(() => downloadReportExcel(shown))}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </button>
            <button type="button" className={button} disabled={busy} data-testid="chart-pdf" onClick={() => download(() => downloadReportPdf(shown, svgRef.current, legend))}>
              <FileText className="h-4 w-4" /> PDF
            </button>
          </div>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">{filters}</div>

        <dl className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {report.summary.map(s => (
            <div key={s.label} className="rounded-lg border border-slate-200 px-4 py-3 flex flex-col justify-between">
              <dt className="text-sm text-slate-600">{s.label}</dt>
              <dd className="text-2xl font-bold text-slate-900 mt-0.5">{s.value}</dd>
            </div>
          ))}
        </dl>

        {chart ? (
          <div className="mt-5">
            <div className="flex flex-wrap gap-x-5 gap-y-1 mb-2 text-sm text-slate-600">
              {legend.map(l => (
                <span key={l.label} className="flex items-center gap-2">
                  <span aria-hidden="true" style={{ background: l.color }} className={l.shape === 'line' ? 'h-4 w-[3px]' : `h-3 w-3 ${l.shape === 'dot' ? 'rounded-full' : 'rounded-[3px]'}`} />
                  {l.label}
                </span>
              ))}
            </div>
            {chart(svgRef)}
          </div>
        ) : (
          <p className="mt-5 rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-600">{emptyText}</p>
        )}

        <ul className="mt-4 space-y-1 border-t border-slate-200 pt-3 text-sm text-slate-600 list-disc pl-5">
          {report.notes.map(n => <li key={n}>{n}</li>)}
        </ul>
      </section>

      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {shown.tables.map((t, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={t === table}
                onClick={() => setTableIndex(i)}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold cursor-pointer ${t === table ? 'bg-primary-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {t.title} ({t.rows.length.toLocaleString('en-US')})
              </button>
            ))}
          </div>
          <label className="relative w-full sm:w-64">
            <span className="sr-only">Search the tables</span>
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search the tables" className={FIELD} style={{ paddingLeft: 36 }} />
          </label>
        </div>
        <div className="overflow-x-auto border-t border-slate-200">
          <table className="w-full text-sm" data-testid="chart-table">
            <thead>
              <tr>{table.columns.map(c => <th key={c.header} className={`px-4 whitespace-nowrap ${c.kind === 'number' ? 'text-right' : 'text-left'}`}>{c.header}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-slate-100">
                  {r.map((v, j) => (
                    <td key={j} className={`px-4 py-2.5 whitespace-nowrap ${table.columns[j].kind === 'number' ? 'text-right tabular-nums' : ''} ${j === 0 ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                      {cellText(v, table.columns[j].kind)}
                    </td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={table.columns.length} className="px-4 py-8 text-center text-slate-600">Nothing to show for these choices.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pager {...pager} />
      </section>
    </div>
  );
};

// ── Drawing ──────────────────────────────────────────────────────────────────
// Colours are written on the shapes themselves because the PDF copies this
// picture without the page's styles. The dark: classes only apply on screen.

const text = { fontSize: 13, fill: '#566272', className: 'dark:fill-slate-400' };
const strong = { fontSize: 13, fontWeight: 600, fill: '#1c2530', className: 'dark:fill-slate-100' };
const grid = { stroke: '#e2e8f0', className: 'dark:stroke-slate-700' };
const baseline = { stroke: '#b8c2ce', className: 'dark:stroke-slate-600' };

const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** Round steps for an axis from 0: 1, 2, 5, 10, 20, 50 … */
function axisSteps(max: number, parts: number): number[] {
  const raw = Math.max(max, 1) / parts;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map(n => n * base).find(n => n >= raw)!);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}

interface Hit { x: number; y: number; w: number; h: number; lines: string[] }

/** Measures its width, draws the chart, and shows the figures of the bar under the mouse, finger or keyboard focus. */
const Drawing: React.FC<{ height: number; label: string; svgRef: React.Ref<SVGSVGElement>; draw: (width: number) => { shapes: React.ReactNode; hits: Hit[] } }> =
  ({ height, label, svgRef, draw }) => {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    const [active, setActive] = useState<Hit | null>(null);
    useEffect(() => {
      const el = box.current;
      if (!el) return;
      const watch = new ResizeObserver(([entry]) => { setWidth(Math.floor(entry.contentRect.width)); setActive(null); });
      watch.observe(el);
      return () => watch.disconnect();
    }, []);
    const { shapes, hits } = width ? draw(width) : { shapes: null, hits: [] };
    const tipLeft = active ? Math.max(0, Math.min(width - 230, active.x + active.w / 2 - 115)) : 0;
    return (
      <div ref={box} className="relative" onMouseLeave={() => setActive(null)}>
        <svg ref={svgRef} width={width} height={height} role="group" aria-label={label} style={{ display: 'block' }}>
          {shapes}
          {hits.map((h, i) => (
            <rect
              key={i} x={h.x} y={h.y} width={Math.max(0, h.w)} height={h.h} fill="transparent" tabIndex={0} role="img" aria-label={h.lines.join(', ')}
              onMouseEnter={() => setActive(h)} onFocus={() => setActive(h)} onBlur={() => setActive(null)} onClick={() => setActive(h)}
              style={{ outlineOffset: -2 }}
            />
          ))}
        </svg>
        {active && (
          <div
            className="pointer-events-none absolute z-10 w-[230px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 shadow-lg"
            style={active.y > 120 ? { left: tipLeft, bottom: height - active.y + 6 } : { left: tipLeft, top: active.y + Math.min(active.h, 60) + 6 }}
          >
            {active.lines.map((l, i) => <div key={i} className={i === 0 ? 'font-semibold text-slate-900' : ''}>{l}</div>)}
          </div>
        )}
      </div>
    );
  };

const ROW = 42;

/** Names on the left and one row each: room for the label column, depending on the screen. */
const labelWidth = (width: number) => (width < 520 ? 122 : 170);

// ── 1. Delivered on time ─────────────────────────────────────────────────────

const DELIVERY_STATUSES: DeliveryStatus[] = ['Late', 'Late, not sent yet', 'On time', 'No planned date'];

const OnTimeChart: React.FC<{ pools: Pool[] }> = ({ pools }) => {
  const { range, fields } = usePeriod('6');
  const { project, projectLabel, field } = useProject(pools);
  const [by, setBy] = useState<'week' | 'month'>('month');
  const [status, setStatus] = useState<DeliveryStatus | 'all'>('all');
  const { doc, bars } = useMemo(
    () => onTimeReport({ pools, range, project, projectLabel, by, status }),
    [pools, range, project, projectLabel, by, status],
  );
  const hasNoDate = bars.some(b => b.noDate > 0);
  const legend: LegendItem[] = [
    { label: 'On time', color: BLUE }, { label: 'Late', color: ORANGE },
    ...(hasNoDate ? [{ label: 'No planned date', color: GREY }] : []),
  ];
  return (
    <ReportPanel
      report={doc}
      legend={legend}
      emptyText="No pools were delivered in these dates."
      filters={<>
        {fields}{field}
        <Choice label="Bars" value={by} onChange={v => setBy(v as 'week' | 'month')} options={[{ value: 'month', label: 'One per month' }, { value: 'week', label: 'One per week' }]} />
        <Choice label="Pools listed below" value={status} onChange={v => setStatus(v as DeliveryStatus | 'all')} options={[{ value: 'all', label: 'All' }, ...DELIVERY_STATUSES.map(s => ({ value: s, label: s }))]} />
      </>}
      chart={bars.length === 0 ? null : svgRef => (
        <Drawing
          height={270} svgRef={svgRef} label="Pools delivered on time and late"
          draw={width => {
            const left = 34, top = 22, base = 238;
            const totals = bars.map(b => b.onTime + b.late + b.noDate);
            const steps = axisSteps(Math.max(...totals), 4);
            const y = (v: number) => base - (v / steps[steps.length - 1]) * (base - top);
            const slot = (width - left) / bars.length;
            const barW = Math.max(2, Math.min(28, slot * 0.6));
            const every = Math.ceil(56 / slot);
            const hits: Hit[] = [];
            const shapes = <>
              {steps.map(s => <g key={s}><line x1={left} x2={width} y1={y(s)} y2={y(s)} {...(s === 0 ? baseline : grid)} /><text x={left - 8} y={y(s) + 4} textAnchor="end" {...text}>{s}</text></g>)}
              {bars.map((b, i) => {
                const x = left + slot * i + (slot - barW) / 2;
                hits.push({ x: left + slot * i, y: top, w: slot, h: base - top, lines: [doc.tables[1].rows[i][0] as string, `On time: ${b.onTime}`, `Late: ${b.late}`, ...(b.noDate ? [`No planned date: ${b.noDate}`] : [])] });
                let sum = 0;
                return <g key={i}>
                  {([[b.onTime, BLUE], [b.late, ORANGE], [b.noDate, GREY]] as [number, string][]).map(([v, color]) => {
                    if (!v) return null;
                    const from = y(sum), to = y(sum + v);
                    const gap = sum > 0 ? 2 : 0;
                    sum += v;
                    return <rect key={color} x={x} y={to} width={barW} height={Math.max(1, from - to - gap)} rx={2} fill={color} />;
                  })}
                  {b.late > 0 && slot >= 56 && <text x={x + barW / 2} y={y(totals[i]) - 6} textAnchor="middle" {...strong}>{b.late} late</text>}
                  {i % every === 0 && <text x={x + barW / 2} y={base + 20} textAnchor="middle" {...text}>{b.label}</text>}
                </g>;
              })}
            </>;
            return { shapes, hits };
          }}
        />
      )}
    />
  );
};

// ── 2. Project finish dates ──────────────────────────────────────────────────

const FinishChart: React.FC<{ pools: Pool[]; plannedPools: PlannedPool[]; projects: ProjectSummary[] }> = ({ pools, plannedPools, projects }) => {
  const everything = useMemo(() => [...pools, ...plannedPools], [pools, plannedPools]);
  const { project, projectLabel, field } = useProject(everything);
  const [weeks, setWeeks] = useState('8');
  const { doc, chart } = useMemo(
    () => finishReport({ pools, plannedPools, projects, project, projectLabel, weeks: Number(weeks) }),
    [pools, plannedPools, projects, project, projectLabel, weeks],
  );
  const shown = chart.slice(0, 15);
  return (
    <ReportPanel
      report={chart.length > shown.length ? { ...doc, notes: [`The chart shows the first ${shown.length} of ${chart.length} projects. The table has them all.`, ...doc.notes] } : doc}
      legend={[{ label: 'Expected finish', color: BLUE, shape: 'dot' }, { label: 'Planned date', color: MARK, shape: 'line' }]}
      emptyText={doc.tables[0].rows.length === 0 ? 'There are no pools left to make.' : 'No finish date can be estimated, because no pools were finished in these weeks.'}
      filters={<>
        {field}
        <Choice label="Measure speed over" value={weeks} onChange={setWeeks} options={['4', '8', '12', '26'].map(w => ({ value: w, label: `Last ${w} weeks` }))} />
      </>}
      chart={shown.length === 0 ? null : svgRef => <FinishDrawing rows={shown} svgRef={svgRef} />}
    />
  );
};

const FinishDrawing: React.FC<{ rows: FinishRow[]; svgRef: React.Ref<SVGSVGElement> }> = ({ rows, svgRef }) => {
  const base = rows.length * ROW + 8;
  return (
    <Drawing
      height={base + 28} svgRef={svgRef} label="Expected finish and planned date of each project"
      draw={width => {
        const left = labelWidth(width), right = width - 108;
        const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
        const days = [localDateStr(), ...rows.flatMap(r => [r.finish!, r.planned || r.finish!])].sort();
        const from = ms(`${days[0].slice(0, 7)}-01`);
        const to = Math.max(ms(days[days.length - 1]), from + 40 * 86400000);
        const x = (day: string) => left + ((ms(day) - from) / (to - from)) * (right - left);
        const months: string[] = [];
        for (let m = `${days[0].slice(0, 7)}-01`; ms(m) <= to; m = `${addDaysToDate(m, 32).slice(0, 7)}-01`) months.push(m);
        const every = Math.ceil(56 / ((right - left) / Math.max(1, months.length)));
        const hits: Hit[] = [];
        const shapes = <>
          {months.map((m, i) => i % every === 0 && <g key={m}>
            <line x1={x(m)} x2={x(m)} y1={0} y2={base} {...grid} />
            <text x={x(m)} y={base + 20} textAnchor="middle" {...text}>{prettyDay(m).replace(/ 20(\d\d)$/, ' $1').slice(2)}</text>
          </g>)}
          {rows.map((r, i) => {
            const y = i * ROW + ROW / 2;
            const a = x(r.finish!), b = r.planned ? x(r.planned) : a;
            hits.push({ x: 0, y: i * ROW, w: width, h: ROW, lines: [r.project, `Left to make: ${r.left}`, `Expected finish: ${prettyDay(r.finish!)}`, `Planned date: ${r.planned ? prettyDay(r.planned) : 'none'}`] });
            return <g key={r.project}>
              <text x={0} y={y + 4} {...text}>{short(r.project, left > 122 ? 23 : 16)}</text>
              <line x1={Math.min(a, b)} x2={Math.max(a, b)} y1={y} y2={y} strokeWidth={2} {...baseline} />
              {r.planned && <line x1={b} x2={b} y1={y - 10} y2={y + 10} stroke={MARK} strokeWidth={3} className="dark:stroke-slate-300" />}
              <circle cx={a} cy={y} r={7} fill={BLUE} stroke="#ffffff" strokeWidth={2} />
              <text x={Math.max(a, b) + 13} y={y + 4} {...strong}>{r.gap === null ? 'Dates missing' : r.gap === 0 ? 'On the day' : gapText(r.gap)}</text>
            </g>;
          })}
        </>;
        return { shapes, hits };
      }}
    />
  );
};

// ── 3. Time in each stage ────────────────────────────────────────────────────

const StageTimeChart: React.FC<{ pools: Pool[] }> = ({ pools }) => {
  const { range, fields } = usePeriod('3');
  const { project, projectLabel, field } = useProject(pools);
  const [stage, setStage] = useState('');
  const { doc, bars } = useMemo(
    () => stageTimeReport({ pools, range, project, projectLabel, stage }),
    [pools, range, project, projectLabel, stage],
  );
  const base = bars.length * ROW + 4;
  return (
    <ReportPanel
      report={doc}
      legend={[{ label: 'Being worked on', color: BLUE }, { label: 'Waiting for a team', color: ORANGE }, { label: 'Waiting for Quality', color: GREEN }]}
      emptyText="Quality passed no stages in these dates."
      filters={<>
        {fields}{field}
        <Choice label="Stage" value={stage} onChange={setStage} options={[{ value: '', label: 'All stages' }, ...STAGES.map(s => ({ value: s.id, label: s.name }))]} />
      </>}
      chart={bars.length === 0 ? null : svgRef => (
        <Drawing
          height={base + 28} svgRef={svgRef} label="Average hours in each stage"
          draw={width => {
            const left = labelWidth(width), right = width - 62;
            const steps = axisSteps(Math.max(...bars.map(b => b.work + b.team + b.quality)), width < 520 ? 3 : 6);
            const x = (v: number) => left + (v / steps[steps.length - 1]) * (right - left);
            const hits: Hit[] = [];
            const shapes = <>
              {steps.map(s => <g key={s}><line x1={x(s)} x2={x(s)} y1={0} y2={base} {...(s === 0 ? baseline : grid)} /><text x={x(s)} y={base + 20} textAnchor="middle" {...text}>{s} h</text></g>)}
              {bars.map((b, i) => {
                const y = i * ROW + ROW / 2;
                const total = Math.round((b.work + b.team + b.quality) * 10) / 10;
                hits.push({ x: 0, y: i * ROW, w: width, h: ROW, lines: [b.stage, `Being worked on: ${b.work} h`, `Waiting for a team: ${b.team} h`, `Waiting for Quality: ${b.quality} h`] });
                let sum = 0;
                return <g key={b.stage}>
                  <text x={0} y={y + 4} {...text}>{short(b.stage, left > 122 ? 23 : 17)}</text>
                  {([[b.work, BLUE], [b.team, ORANGE], [b.quality, GREEN]] as [number, string][]).map(([v, color]) => {
                    if (!v) return null;
                    const from = x(sum) + (sum > 0 ? 2 : 0);
                    sum += v;
                    return <rect key={color} x={from} y={y - 11} width={Math.max(1, x(sum) - from)} height={22} rx={2} fill={color} />;
                  })}
                  <text x={x(sum) + 8} y={y + 4} {...strong}>{total} h</text>
                </g>;
              })}
            </>;
            return { shapes, hits };
          }}
        />
      )}
    />
  );
};

// ── 4. Days of stock left ────────────────────────────────────────────────────

const StockChart: React.FC = () => {
  const [data, setData] = useState<StockData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [days, setDays] = useState('60');
  const [group, setGroup] = useState('');
  const [status, setStatus] = useState<StockStatus | 'all'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [materials, requests, returns, suppliers, orders, incoming] = await Promise.all([
        dbFetchMaterials(), dbFetchMaterialRequests(), dbFetchMaterialReturns(), dbFetchSuppliers(), dbFetchPurchaseOrders(), dbFetchIncomingMaterials(),
      ]);
      // The loaders give an empty list when the connection fails.
      if (materials.length === 0) setFailed(true);
      else setData({ materials, requests, returns, suppliers, orders, incoming });
    } catch (err) {
      console.error('[FactoryChartsTab] Could not load Store records:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const result = useMemo(() => data && stockReport({ ...data, days: Number(days), group, status }), [data, days, group, status]);
  const refresh = (
    <button type="button" onClick={load} disabled={loading} className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-50">
      <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> {loading ? 'Loading…' : 'Refresh'}
    </button>
  );
  if (!result) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-10 flex flex-col items-center gap-3 text-sm text-slate-600">
        <p>{failed ? 'No Store materials could be loaded. Check the internet connection and try again.' : 'Loading Store records…'}</p>
        {failed && refresh}
      </div>
    );
  }

  const { doc, bars } = result;
  const base = bars.length * ROW + 4;
  return (
    <ReportPanel
      report={doc}
      legend={[{ label: 'Days left', color: BLUE }, { label: 'Days left, order now', color: ORANGE }, { label: 'Days the supplier needs', color: MARK, shape: 'line' }]}
      emptyText="No material with recorded use matches these choices."
      filters={<>
        <Choice label="Measure use over" value={days} onChange={setDays} options={['30', '60', '90', '180'].map(d => ({ value: d, label: `Last ${d} days` }))} />
        <Choice label="Materials" value={group} onChange={setGroup} options={[{ value: '', label: 'All groups' }, ...Object.entries(STOCK_GROUPS).map(([value, label]) => ({ value, label }))]} />
        <Choice label="Status" value={status} onChange={v => setStatus(v as StockStatus | 'all')} options={[{ value: 'all', label: 'All' }, ...STOCK_STATUSES.map(s => ({ value: s, label: s }))]} />
        <div className="flex items-end">{refresh}</div>
        {failed && <p role="alert" className="text-sm text-rose-700 sm:col-span-2 lg:col-span-4">The latest Store records could not be loaded. These are the earlier ones.</p>}
      </>}
      chart={bars.length === 0 ? null : svgRef => (
        <Drawing
          height={base + 28} svgRef={svgRef} label="Days of stock left for the materials that run out first"
          draw={width => {
            const left = labelWidth(width), right = width - 76;
            const steps = axisSteps(Math.max(...bars.map(b => Math.max(b.days, b.supplierDays || 0))), width < 520 ? 3 : 6);
            const x = (v: number) => left + (v / steps[steps.length - 1]) * (right - left);
            const hits: Hit[] = [];
            const shapes = <>
              {steps.map(s => <g key={s}><line x1={x(s)} x2={x(s)} y1={0} y2={base} {...(s === 0 ? baseline : grid)} /><text x={x(s)} y={base + 20} textAnchor="middle" {...text}>{s}</text></g>)}
              {bars.map((b, i) => {
                const y = i * ROW + ROW / 2;
                const urgent = b.status === 'Order now' || b.status === 'Out of stock';
                hits.push({ x: 0, y: i * ROW, w: width, h: ROW, lines: [b.material, `Days left: ${b.days}`, `Supplier needs: ${b.supplierDays === null ? 'not filled in' : `${b.supplierDays} days`}`, b.status] });
                return <g key={i}>
                  <text x={0} y={y + 4} {...text}>{short(b.material, left > 122 ? 23 : 16)}</text>
                  {b.days > 0 && <rect x={left} y={y - 11} width={Math.max(1, x(b.days) - left)} height={22} rx={2} fill={urgent ? ORANGE : BLUE} />}
                  {b.supplierDays !== null && <>
                    <line x1={x(b.supplierDays)} x2={x(b.supplierDays)} y1={y - 15} y2={y + 15} stroke="#ffffff" strokeWidth={7} className="dark:stroke-slate-900" />
                    <line x1={x(b.supplierDays)} x2={x(b.supplierDays)} y1={y - 15} y2={y + 15} stroke={MARK} strokeWidth={3} className="dark:stroke-slate-300" />
                  </>}
                  <text x={x(Math.max(b.days, b.supplierDays || 0)) + 10} y={y + 4} {...strong}>{b.days} {b.days === 1 ? 'day' : 'days'}</text>
                </g>;
              })}
            </>;
            return { shapes, hits };
          }}
        />
      )}
    />
  );
};

export default FactoryChartsTab;
