import React, { useMemo, useState } from 'react';
import { Boxes, Printer, Download, Filter, X, ClipboardList, CheckCircle2, ChevronRight } from 'lucide-react';
import { Pool, PlannedPool, StageId } from '../types';
import { STAGES, getDualGroupForIndex } from '../data/mockData';
import { DateRangeFilter, DateRange } from './DateRangeFilter';
import { localDateStr, localDayOf } from '../lib/localDate';
import { exportToExcel, exportTablePdf } from '../lib/exportUtils';

interface ProjectProgressReportProps {
  pools: Pool[];
  plannedPools?: PlannedPool[];
}

type ViewMode = 'wip' | 'completions' | 'summary';

interface DrillDownState {
  project: string;
  columnLabel: string;
  rows: { poolNo: string; date: string; extra?: string }[];
}

function inDateRange(dateStr: string | undefined | null, start: string, end: string): boolean {
  if (!dateStr) return false;
  const d = localDayOf(dateStr);
  return d >= start && d <= end;
}

function fmtDate(d?: string | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? '—' : dt.toLocaleString('en-GB');
}

// Date a pool was actually delivered: explicit deliveredAt, else fall back to
// completedAt (same rule PlanningDepartment uses for legacy records).
function deliveredDateOf(p: Pool): string | null {
  if (!p.isDelivered && !p.deliveredAt) return null;
  return p.deliveredAt || p.completedAt || null;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function monthRange(year: number, monthIdx: number): DateRange {
  const lastDay = new Date(year, monthIdx + 1, 0).getDate();
  return { startDate: `${year}-${pad2(monthIdx + 1)}-01`, endDate: `${year}-${pad2(monthIdx + 1)}-${pad2(lastDay)}` };
}

function yearRange(year: number): DateRange {
  return { startDate: `${year}-01-01`, endDate: `${year}-12-31` };
}

function getDefaultRange(): DateRange {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  return { startDate: localDateStr(start), endDate: localDateStr(today) };
}

/**
 * Project-wise progress matrix for Management Dashboard.
 *
 * Two views, both filterable by Project:
 *
 *  - "Current Status (WIP)" — a live SNAPSHOT, not affected by the date
 *    filter: how many pools are still in Planning (never released to
 *    production, regardless of when they were created), how many have been
 *    Released to production, how many currently sit at each production
 *    stage right now, and how many are fully completed. This answers
 *    "project X has 100+ pools planned but only 5 released" correctly,
 *    because Planning/Released/Total are always whole-project totals.
 *
 *  - "Stage Completions (Cumulative)" — DATE-FILTERED (Today/Week/Month/
 *    Year/Custom via the shared DateRangeFilter): how many pools had EACH
 *    stage APPROVED within the selected period (e.g. "how many Steel done,
 *    how many Primer done" for the period), plus how many pools were
 *    released from Planning and how many reached final completion in that
 *    same window.
 *
 * Every stage cell (in both views) is clickable and opens a drill-down list
 * of the exact pool numbers behind that count, each with its relevant date
 * (started/claimed for WIP, approved date for completions).
 *
 * Both views can be exported per-project as PDF or Excel.
 */
export const ProjectProgressReport: React.FC<ProjectProgressReportProps> = ({ pools, plannedPools = [] }) => {
  const [viewMode, setViewMode] = useState<ViewMode>('wip');  const [dateRange, setDateRange] = useState<DateRange>(getDefaultRange());
  const [projectFilter, setProjectFilter] = useState<string>('all');
  // 'all' or a specific section key ('planning' | 'released' | a stage id |
  // 'completed'/'finalCompleted') — lets someone pull e.g. "just the pools
  // released for Skyros" instead of the whole matrix every time.
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [pdfOrientation, setPdfOrientation] = useState<'portrait' | 'landscape'>('landscape');
  const [isExporting, setIsExporting] = useState(false);
  const [drillDown, setDrillDown] = useState<DrillDownState | null>(null);

  const projectOptions = useMemo(
    () => Array.from(new Set([...pools.map(p => p.projectName), ...plannedPools.map(p => p.projectName)].filter(Boolean))).sort(),
    [pools, plannedPools]
  );

  const activeProjects = useMemo(
    () => (projectFilter === 'all' ? projectOptions : [projectFilter]),
    [projectOptions, projectFilter]
  );

  // Returns whether a pool currently occupies this STAGES entry for WIP
  // counting, respecting dual-stage (parallel gate) groups the same way
  // BottleneckDashboard does.
  function poolIsAtStage(p: Pool, stage: typeof STAGES[number], idx: number): boolean {
    if (p.completedAt || p.currentStageIndex >= STAGES.length) return false;
    const gateGroup = getDualGroupForIndex(p.currentStageIndex);
    if (gateGroup && gateGroup.includes(stage.id)) {
      return p.stageHistory[stage.id]?.status !== 'APPROVED' && p.stageHistory[stage.id]?.status !== 'SKIPPED';
    }
    return p.currentStageIndex === idx;
  }

  // ── View: Current Status (WIP) — a live snapshot, NOT date-filtered.
  // "Planning" and "Released" are whole-project totals so a project with
  // 100+ planned pools and only 5 released shows both numbers correctly. ──
  const wipRows = useMemo(() => {
    return activeProjects.map(project => {
      const planningPools = plannedPools.filter(p => p.projectName === project && p.status === 'PLANNED');
      const projectPools = pools.filter(p => p.projectName === project);

      const stageCounts: Record<string, number> = {};
      const stagePools: Record<string, Pool[]> = {};
      STAGES.forEach((stage, idx) => {
        const matches = projectPools.filter(p => poolIsAtStage(p, stage, idx));
        stageCounts[stage.id] = matches.length;
        stagePools[stage.id] = matches;
      });

      const completedPools = projectPools.filter(p => !!p.completedAt || p.currentStageIndex >= STAGES.length);

      return {
        project,
        planning: planningPools.length,
        planningPools,
        released: projectPools.length,
        releasedPools: projectPools,
        stageCounts,
        stagePools,
        completed: completedPools.length,
        completedPools,
        total: planningPools.length + projectPools.length,
      };
    }).filter(row => row.total > 0 || projectFilter !== 'all');
  }, [activeProjects, plannedPools, pools, projectFilter]);

  // ── View: Stage Completions (Cumulative) — DATE-FILTERED event counts. ──
  const completionRows = useMemo(() => {
    const { startDate, endDate } = dateRange;
    return activeProjects.map(project => {
      const releasedInRange = plannedPools.filter(
        p => p.projectName === project && p.status !== 'PLANNED' && inDateRange(p.createdAt, startDate, endDate)
      );

      const projectPools = pools.filter(p => p.projectName === project);

      const stageCounts: Record<string, number> = {};
      const stagePools: Record<string, Pool[]> = {};
      STAGES.forEach(stage => {
        const matches = projectPools.filter(p => {
          const h = p.stageHistory[stage.id];
          if (!h || h.status !== 'APPROVED') return false;
          const relevantDate = h.inspectionTime || h.endTime || null;
          return inDateRange(relevantDate, startDate, endDate);
        });
        stageCounts[stage.id] = matches.length;
        stagePools[stage.id] = matches;
      });

      const finalCompletedPools = projectPools.filter(
        p => !!p.completedAt && inDateRange(p.completedAt, startDate, endDate)
      );

      const totalEvents = releasedInRange.length + Object.values(stageCounts).reduce((a, b) => a + b, 0) + finalCompletedPools.length;

      return {
        project,
        released: releasedInRange.length,
        releasedInRange,
        stageCounts,
        stagePools,
        finalCompleted: finalCompletedPools.length,
        finalCompletedPools,
        totalEvents,
      };
    }).filter(row => row.totalEvents > 0 || projectFilter !== 'all');
  }, [activeProjects, plannedPools, pools, dateRange, projectFilter]);

  // ── View: Project Summary — per project: Planned (waiting), Published and
  // Delivered. Published/Delivered are DATE-FILTERED event counts; the
  // "Live" columns and All-time columns are whole-project snapshots. ──
  const summaryRows = useMemo(() => {
    const { startDate, endDate } = dateRange;
    return activeProjects.map(project => {
      const projectPools = pools.filter(p => p.projectName === project);
      const plannedWaiting = plannedPools.filter(p => p.projectName === project && p.status === 'PLANNED');

      const publishedInRange = projectPools.filter(p => inDateRange(p.createdAt, startDate, endDate));
      const deliveredInRange = projectPools.filter(p => inDateRange(deliveredDateOf(p), startDate, endDate));

      const publishedAll = projectPools;
      const deliveredAll = projectPools.filter(p => !!p.isDelivered || !!p.deliveredAt);
      const livePools = projectPools.filter(p => !p.isDelivered && !p.deliveredAt);
      const inStockPools = livePools.filter(p => !!p.completedAt || p.currentStageIndex >= STAGES.length);
      const inProductionPools = livePools.filter(p => !p.completedAt && p.currentStageIndex < STAGES.length);

      return {
        project,
        plannedWaiting,
        publishedInRange,
        deliveredInRange,
        publishedAll,
        deliveredAll,
        livePools,
        inProductionPools,
        inStockPools,
        grandTotal: plannedWaiting.length + projectPools.length,
      };
    }).filter(r => r.grandTotal > 0 || projectFilter !== 'all');
  }, [activeProjects, plannedPools, pools, dateRange, projectFilter]);

  const summaryTotals = useMemo(() => {
    const t = { planned: 0, publishedInRange: 0, deliveredInRange: 0, publishedAll: 0, deliveredAll: 0, live: 0, inProduction: 0, inStock: 0, grandTotal: 0 };
    summaryRows.forEach(r => {
      t.planned += r.plannedWaiting.length;
      t.publishedInRange += r.publishedInRange.length;
      t.deliveredInRange += r.deliveredInRange.length;
      t.publishedAll += r.publishedAll.length;
      t.deliveredAll += r.deliveredAll.length;
      t.live += r.livePools.length;
      t.inProduction += r.inProductionPools.length;
      t.inStock += r.inStockPools.length;
      t.grandTotal += r.grandTotal;
    });
    return t;
  }, [summaryRows]);

  const grandTotals = useMemo(() => {
    if (viewMode === 'wip') {
      const totals: Record<string, number> = { planning: 0, released: 0, completed: 0, total: 0 };
      STAGES.forEach(s => { totals[s.id] = 0; });
      wipRows.forEach(r => {
        totals.planning += r.planning;
        totals.released += r.released;
        totals.completed += r.completed;
        totals.total += r.total;
        STAGES.forEach(s => { totals[s.id] += r.stageCounts[s.id] || 0; });
      });
      return totals;
    }
    const totals: Record<string, number> = { released: 0, finalCompleted: 0 };
    STAGES.forEach(s => { totals[s.id] = 0; });
    completionRows.forEach(r => {
      totals.released += r.released;
      totals.finalCompleted += r.finalCompleted;
      STAGES.forEach(s => { totals[s.id] += r.stageCounts[s.id] || 0; });
    });
    return totals;
  }, [viewMode, wipRows, completionRows]);

  // ── Drill-down helpers: open a modal listing pool numbers + dates behind a cell. ──
  const openPlanningDrillDown = (row: typeof wipRows[number]) => {
    setDrillDown({
      project: row.project,
      columnLabel: 'Planning (not yet released)',
      rows: row.planningPools.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.createdAt), extra: p.poolType || undefined })),
    });
  };

  const openWipReleasedDrillDown = (row: typeof wipRows[number]) => {
    const releasedPools = pools.filter(p => p.projectName === row.project);
    setDrillDown({
      project: row.project,
      columnLabel: 'Released to Production',
      rows: releasedPools.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.createdAt) })),
    });
  };

  const openWipStageDrillDown = (row: typeof wipRows[number], stageId: StageId, stageName: string) => {
    const stageIdx = STAGES.findIndex(s => s.id === stageId);
    const stage = STAGES[stageIdx];
    const projectPools = pools.filter(p => p.projectName === row.project);
    const matches = projectPools.filter(p => poolIsAtStage(p, stage, stageIdx));
    setDrillDown({
      project: row.project,
      columnLabel: `Currently at ${stageName}`,
      rows: matches.map(p => ({
        poolNo: p.poolNo,
        date: fmtDate(p.stageHistory[stageId]?.startTime),
        extra: (p.stageHistory[stageId]?.status || '').replace(/_/g, ' ') || undefined,
      })),
    });
  };

  const openWipCompletedDrillDown = (row: typeof wipRows[number]) => {
    setDrillDown({
      project: row.project,
      columnLabel: 'Fully Completed',
      rows: row.completedPools.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.completedAt) })),
    });
  };

  const openCompletionsStageDrillDown = (row: typeof completionRows[number], stageId: StageId, stageName: string) => {
    const matches = row.stagePools[stageId] || [];
    setDrillDown({
      project: row.project,
      columnLabel: `${stageName} — Approved in period`,
      rows: matches.map(p => ({
        poolNo: p.poolNo,
        date: fmtDate(p.stageHistory[stageId]?.inspectionTime || p.stageHistory[stageId]?.endTime),
        extra: p.stageHistory[stageId]?.teamName || undefined,
      })),
    });
  };

  const openCompletionsReleasedDrillDown = (row: typeof completionRows[number]) => {
    setDrillDown({
      project: row.project,
      columnLabel: 'Released from Planning — in period',
      rows: row.releasedInRange.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.createdAt) })),
    });
  };

  const openCompletionsFinalDrillDown = (row: typeof completionRows[number]) => {
    setDrillDown({
      project: row.project,
      columnLabel: 'Final Completed — in period',
      rows: row.finalCompletedPools.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.completedAt) })),
    });
  };

  const openSummaryDrillDown = (project: string, columnLabel: string, list: Pool[], dateGetter: (p: Pool) => string | null | undefined) => {
    setDrillDown({
      project,
      columnLabel,
      rows: list.map(p => ({ poolNo: p.poolNo, date: fmtDate(dateGetter(p)), extra: p.isDelivered ? 'Delivered' : (p.completedAt ? 'In stock' : 'In production') })),
    });
  };

  // The exportable "sections" for the active view — each is one column of
  // the on-screen matrix, but for export purposes each becomes its own
  // labeled group of real rows (Project / Section / Pool No / Date), so
  // Excel gets Pool No as an actual column people can sort/filter, not text
  // crammed into one cell. sectionFilter narrows this list to just one
  // (e.g. "Released") so someone can pull a single clean list per project.
  type Section = { key: string; label: string; getPools: (row: any) => Pool[]; getDate: (p: Pool) => string; getNote?: (p: Pool) => string | undefined };

  const wipSections: Section[] = useMemo(() => [
    { key: 'planning', label: 'Planning', getPools: (r) => r.planningPools, getDate: (p) => fmtDate(p.createdAt), getNote: (p) => p.poolType || undefined },
    { key: 'released', label: 'Released', getPools: (r) => r.releasedPools, getDate: (p) => fmtDate(p.createdAt) },
    ...STAGES.map((s): Section => ({
      key: s.id,
      label: `Currently at ${s.name}`,
      getPools: (r) => r.stagePools[s.id] || [],
      getDate: (p) => fmtDate(p.stageHistory[s.id]?.startTime),
      getNote: (p) => (p.stageHistory[s.id]?.status || '').replace(/_/g, ' ') || undefined,
    })),
    { key: 'completed', label: 'Fully Completed', getPools: (r) => r.completedPools, getDate: (p) => fmtDate(p.completedAt) },
  ], []);

  const completionSections: Section[] = useMemo(() => [
    { key: 'released', label: 'Released from Planning', getPools: (r) => r.releasedInRange, getDate: (p) => fmtDate(p.createdAt) },
    ...STAGES.map((s): Section => ({
      key: s.id,
      label: `${s.name} — Approved in period`,
      getPools: (r) => r.stagePools[s.id] || [],
      getDate: (p) => fmtDate(p.stageHistory[s.id]?.inspectionTime || p.stageHistory[s.id]?.endTime),
      getNote: (p) => p.stageHistory[s.id]?.teamName || undefined,
    })),
    { key: 'finalCompleted', label: 'Final Completed', getPools: (r) => r.finalCompletedPools, getDate: (p) => fmtDate(p.completedAt) },
  ], []);

  const summarySections: Section[] = useMemo(() => [
    { key: 'planned', label: 'Planned (not yet published)', getPools: (r) => r.plannedWaiting, getDate: (p) => fmtDate(p.createdAt), getNote: (p) => p.poolType || undefined },
    { key: 'publishedInRange', label: 'Published — in period', getPools: (r) => r.publishedInRange, getDate: (p) => fmtDate(p.createdAt) },
    { key: 'deliveredInRange', label: 'Delivered — in period', getPools: (r) => r.deliveredInRange, getDate: (p) => fmtDate(deliveredDateOf(p)) },
    { key: 'inProduction', label: 'Currently In Production', getPools: (r) => r.inProductionPools, getDate: (p) => fmtDate(p.createdAt) },
    { key: 'inStock', label: 'Completed — In Stock (not delivered)', getPools: (r) => r.inStockPools, getDate: (p) => fmtDate(p.completedAt) },
    { key: 'deliveredAll', label: 'Delivered — all time', getPools: (r) => r.deliveredAll, getDate: (p) => fmtDate(deliveredDateOf(p)) },
    { key: 'publishedAll', label: 'Published — all time', getPools: (r) => r.publishedAll, getDate: (p) => fmtDate(p.createdAt) },
  ], []);

  const activeSections = viewMode === 'wip' ? wipSections : viewMode === 'completions' ? completionSections : summarySections;

  const runExport = async (format: 'pdf' | 'excel') => {
    const isWip = viewMode === 'wip';
    const isSummary = viewMode === 'summary';
    const rows: any[] = isWip ? wipRows : isSummary ? summaryRows : completionRows;
    const sections = sectionFilter === 'all' ? activeSections : activeSections.filter(s => s.key === sectionFilter);

    if (rows.length === 0) {
      alert('No records found for the current filters.');
      return;
    }

    setIsExporting(true);
    try {
      // Long/detail format: one real row per pool, with Pool No as its own
      // column — this is what makes it usable in Excel (sort, filter,
      // pivot) instead of a wide matrix with pool numbers stuffed into cells.
      const detailRows: { project: string; section: string; poolNo: string; date: string; note: string }[] = [];
      rows.forEach((r: any) => {
        sections.forEach((sec) => {
          const pools = sec.getPools(r);
          pools.forEach((p: Pool) => {
            detailRows.push({
              project: r.project,
              section: sec.label,
              poolNo: p.poolNo,
              date: sec.getDate(p),
              note: sec.getNote?.(p) || '—',
            });
          });
        });
      });

      const columns = [
        { header: 'Project', dataKey: 'project' },
        { header: 'Section', dataKey: 'section' },
        { header: 'Pool No', dataKey: 'poolNo' },
        { header: 'Date', dataKey: 'date' },
        { header: 'Note', dataKey: 'note' },
      ];

      const sectionLabel = sectionFilter === 'all' ? null : activeSections.find(s => s.key === sectionFilter)?.label;
      const filenameBase = [
        isWip ? 'Project_Status_WIP' : isSummary ? 'Project_Summary_Published_Delivered' : 'Project_Stage_Completions',
        projectFilter !== 'all' ? projectFilter.replace(/[^a-zA-Z0-9]+/g, '_') : null,
        sectionLabel ? sectionLabel.replace(/[^a-zA-Z0-9]+/g, '_') : null,
      ].filter(Boolean).join('_');
      const title = [
        isWip ? 'Project Status Report' : isSummary ? 'Project Summary Report' : 'Project Stage Completions Report',
        sectionLabel ? `— ${sectionLabel}` : null,
      ].filter(Boolean).join(' ');
      const filterSummary = (isWip
        ? [projectFilter !== 'all' ? `Project: ${projectFilter}` : 'All Projects', sectionLabel ? `Section: ${sectionLabel}` : 'All Sections', 'Live snapshot — not date-filtered']
        : [`Period: ${dateRange.startDate} to ${dateRange.endDate}`, projectFilter !== 'all' ? `Project: ${projectFilter}` : 'All Projects', sectionLabel ? `Section: ${sectionLabel}` : 'All Sections']
      ).join('  •  ');

      // Summary view with all sections selected → export the count table
      // (one row per project + a TOTAL row) instead of the pool-level list.
      if (isSummary && sectionFilter === 'all') {
        const countRows = summaryRows.map(r => ({
          project: r.project,
          planned: r.plannedWaiting.length,
          published: r.publishedInRange.length,
          delivered: r.deliveredInRange.length,
          inProduction: r.inProductionPools.length,
          inStock: r.inStockPools.length,
          deliveredAll: r.deliveredAll.length,
          publishedAll: r.publishedAll.length,
          total: r.grandTotal,
        }));
        countRows.push({
          project: 'TOTAL',
          planned: summaryTotals.planned,
          published: summaryTotals.publishedInRange,
          delivered: summaryTotals.deliveredInRange,
          inProduction: summaryTotals.inProduction,
          inStock: summaryTotals.inStock,
          deliveredAll: summaryTotals.deliveredAll,
          publishedAll: summaryTotals.publishedAll,
          total: summaryTotals.grandTotal,
        });
        if (format === 'excel') {
          exportToExcel(
            countRows.map(r => ({
              Project: r.project,
              'Planned (Not Published)': r.planned,
              'Published (Period)': r.published,
              'Delivered (Period)': r.delivered,
              'Currently In Production': r.inProduction,
              'Completed In Stock': r.inStock,
              'Delivered (All Time)': r.deliveredAll,
              'Published (All Time)': r.publishedAll,
              'Total Pools': r.total,
            })),
            filenameBase,
            'Project Summary'
          );
        } else {
          await exportTablePdf({
            title,
            subtitle: filterSummary,
            columns: [
              { header: 'Project', dataKey: 'project' },
              { header: 'Planned', dataKey: 'planned' },
              { header: 'Published (Period)', dataKey: 'published' },
              { header: 'Delivered (Period)', dataKey: 'delivered' },
              { header: 'In Production', dataKey: 'inProduction' },
              { header: 'In Stock', dataKey: 'inStock' },
              { header: 'Delivered (All)', dataKey: 'deliveredAll' },
              { header: 'Published (All)', dataKey: 'publishedAll' },
              { header: 'Total', dataKey: 'total' },
            ],
            rows: countRows,
            filename: filenameBase,
            orientation: pdfOrientation,
            deptLine: 'Management Dashboard — Project Progress Report',
          });
        }
        return;
      }

      if (detailRows.length === 0) {
        alert('No pools found for the current filters.');
        return;
      }

      if (format === 'excel') {
        exportToExcel(
          detailRows.map(r => ({ Project: r.project, Section: r.section, 'Pool No': r.poolNo, Date: r.date, Note: r.note })),
          filenameBase,
          title.slice(0, 31)
        );
      } else {
        await exportTablePdf({
          title,
          subtitle: filterSummary,
          columns,
          rows: detailRows,
          filename: filenameBase,
          orientation: pdfOrientation,
          deptLine: 'Management Dashboard — Project Progress Report',
        });
      }
    } finally {
      setIsExporting(false);
    }
  };

  const rows: any[] = viewMode === 'wip' ? wipRows : viewMode === 'summary' ? summaryRows : completionRows;

  const yearOptions = useMemo(() => {
    const thisYear = new Date().getFullYear();
    const years = new Set<number>([thisYear]);
    pools.forEach(p => {
      [p.createdAt, p.completedAt, p.deliveredAt].forEach(d => {
        const y = d ? parseInt(String(d).slice(0, 4), 10) : NaN;
        if (!isNaN(y) && y > 2000) years.add(y);
      });
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [pools]);

  const [pickMonth, setPickMonth] = useState<string>('');
  const [pickYear, setPickYear] = useState<string>(String(new Date().getFullYear()));

  const applyMonthYear = (monthStr: string, yearStr: string) => {
    setPickMonth(monthStr);
    setPickYear(yearStr);
    const y = parseInt(yearStr, 10);
    if (isNaN(y)) return;
    if (monthStr === '') setDateRange(yearRange(y));
    else setDateRange(monthRange(y, parseInt(monthStr, 10)));
  };

  return (
    <div className="space-y-5 animate-fadeIn">
      {/* View mode picker */}
      <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-sm">
        <div className="flex items-center gap-1.5 text-slate-400 text-xs font-bold uppercase tracking-wider mb-2">
          <Boxes className="h-3.5 w-3.5" />
          Report View
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <button
            onClick={() => { setViewMode('wip'); setSectionFilter('all'); }}
            data-testid="project-report-view-wip"
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              viewMode === 'wip' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" /> Current Status (Live Snapshot)
          </button>
          <button
            onClick={() => { setViewMode('completions'); setSectionFilter('all'); }}
            data-testid="project-report-view-completions"
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              viewMode === 'completions' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> Stage Completions (Cumulative, by date)
          </button>
          <button
            onClick={() => { setViewMode('summary'); setSectionFilter('all'); }}
            data-testid="project-report-view-summary"
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              viewMode === 'summary' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Boxes className="h-3.5 w-3.5" /> Project Summary (Published / Delivered)
          </button>
        </div>
        <p className="text-[11px] text-slate-400 mt-2">
          {viewMode === 'summary'
            ? 'Per project: Planned (not yet published), Published and Delivered in the selected period, pools currently in production, and all-time totals. Pick Today / Week / Month / Year / Custom, or choose an exact month and year below.'
            : viewMode === 'wip'
            ? 'Whole-project totals right now — Planning (not yet released), Released to production, where those released pools currently sit stage-by-stage, and Completed. Not affected by the date filter below.'
            : 'How many pools had each stage approved within the selected period (e.g. how many Steel done, how many Primer done), plus releases from Planning and final completions in that window.'}
        </p>
        <p className="text-[11px] text-indigo-500 mt-1 font-semibold">Click any number in the table to see the exact pool numbers and dates.</p>
      </div>

      {/* Filters — both date range and project are visible here, before the
          Export buttons below, regardless of which view is active. */}
      <div className="flex flex-col md:flex-row gap-3">
        <DateRangeFilter value={dateRange} onChange={setDateRange} />
        <div className="bg-white border border-slate-100 rounded-2xl px-3 py-2 shadow-sm flex items-center gap-2 self-start">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Month / Year</span>
          <select
            value={pickMonth}
            onChange={(e) => applyMonthYear(e.target.value, pickYear)}
            data-testid="project-report-month-picker"
            className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
          >
            <option value="">Whole year</option>
            {MONTH_NAMES.map((m, i) => <option key={m} value={String(i)}>{m}</option>)}
          </select>
          <select
            value={pickYear}
            onChange={(e) => applyMonthYear(pickMonth, e.target.value)}
            data-testid="project-report-year-picker"
            className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
          >
            {yearOptions.map(y => <option key={y} value={String(y)}>{y}</option>)}
          </select>
        </div>
        {viewMode === 'wip' && (
          <p className="text-[11px] text-slate-400 self-center">
            This view is always a live snapshot — the date range above only applies to the Stage Completions view.
          </p>
        )}
      </div>

      <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-slate-400 text-xs font-bold uppercase tracking-wider shrink-0">
          <Filter className="h-3.5 w-3.5" />
          Filters
        </div>

        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          data-testid="project-report-project-filter"
          className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
        >
          <option value="all">All Projects</option>
          {projectOptions.map(p => <option key={p} value={p}>{p}</option>)}
        </select>

        <select
          value={sectionFilter}
          onChange={(e) => setSectionFilter(e.target.value)}
          data-testid="project-report-section-filter"
          className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
        >
          <option value="all">All Sections (full report)</option>
          {activeSections.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>

        <div className="flex items-center gap-1.5 ml-auto">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">PDF Layout</span>
          <div className="flex bg-slate-100 rounded-lg p-0.5">
            <button
              onClick={() => setPdfOrientation('portrait')}
              className={`px-2.5 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                pdfOrientation === 'portrait' ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500'
              }`}
            >
              Portrait
            </button>
            <button
              onClick={() => setPdfOrientation('landscape')}
              className={`px-2.5 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                pdfOrientation === 'landscape' ? 'bg-white shadow-sm text-slate-800' : 'text-slate-500'
              }`}
            >
              Landscape
            </button>
          </div>
        </div>

        {(projectFilter !== 'all' || sectionFilter !== 'all') && (
          <button
            onClick={() => { setProjectFilter('all'); setSectionFilter('all'); }}
            className="flex items-center gap-1 text-[11px] font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-3 w-3" /> Clear filters
          </button>
        )}

        <div className="flex gap-2">
          <button
            onClick={() => runExport('pdf')}
            disabled={isExporting}
            data-testid="project-report-export-pdf"
            className="flex items-center gap-1 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold py-1.5 px-3 rounded-xl text-xs cursor-pointer transition-all disabled:opacity-50"
          >
            <Printer className="h-3 w-3" /> PDF
          </button>
          <button
            onClick={() => runExport('excel')}
            disabled={isExporting}
            data-testid="project-report-export-excel"
            className="flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold py-1.5 px-3 rounded-xl text-xs cursor-pointer transition-all disabled:opacity-50"
          >
            <Download className="h-3 w-3" /> Excel
          </button>
        </div>
      </div>

      {/* Project Summary table: Planned / Published / Delivered per project + totals */}
      {viewMode === 'summary' && (
        <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-x-auto">
          <div className="px-3 pt-3 text-[11px] text-slate-400">
            Period: <span className="font-mono font-bold text-slate-600">{dateRange.startDate}</span> to <span className="font-mono font-bold text-slate-600">{dateRange.endDate}</span> — Published and Delivered (Period) columns follow this range; the other columns are live totals.
          </div>
          <table className="min-w-full text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 sticky left-0 bg-white">Project</th>
                <th className="text-center font-bold text-amber-600 uppercase tracking-wider px-3 py-2.5">Planned<br /><span className="text-[9px] normal-case font-semibold text-slate-400">not published</span></th>
                <th className="text-center font-bold text-sky-600 uppercase tracking-wider px-3 py-2.5">Published<br /><span className="text-[9px] normal-case font-semibold text-slate-400">in period</span></th>
                <th className="text-center font-bold text-emerald-600 uppercase tracking-wider px-3 py-2.5">Delivered<br /><span className="text-[9px] normal-case font-semibold text-slate-400">in period</span></th>
                <th className="text-center font-bold text-indigo-600 uppercase tracking-wider px-3 py-2.5">In Production<br /><span className="text-[9px] normal-case font-semibold text-slate-400">now</span></th>
                <th className="text-center font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5">In Stock<br /><span className="text-[9px] normal-case font-semibold text-slate-400">not delivered</span></th>
                <th className="text-center font-bold text-emerald-700 uppercase tracking-wider px-3 py-2.5">Delivered<br /><span className="text-[9px] normal-case font-semibold text-slate-400">all time</span></th>
                <th className="text-center font-bold text-sky-700 uppercase tracking-wider px-3 py-2.5">Published<br /><span className="text-[9px] normal-case font-semibold text-slate-400">all time</span></th>
                <th className="text-center font-bold text-slate-700 uppercase tracking-wider px-3 py-2.5">Total Pools</th>
              </tr>
            </thead>
            <tbody>
              {summaryRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center text-slate-400 py-8">No data for the selected filters.</td>
                </tr>
              )}
              {summaryRows.map(r => {
                const cell = (count: number, color: string, hover: string, onClick: () => void) => (
                  <td
                    className={`px-3 py-2 text-center font-mono ${color} ${count > 0 ? `cursor-pointer ${hover} hover:underline font-bold` : ''}`}
                    onClick={() => count > 0 && onClick()}
                  >
                    {count}
                  </td>
                );
                return (
                  <tr key={r.project} className="border-b border-slate-50 hover:bg-slate-50/50">
                    <td className="px-3 py-2 font-bold text-slate-700 sticky left-0 bg-white whitespace-nowrap">{r.project}</td>
                    {cell(r.plannedWaiting.length, 'text-amber-700', 'hover:bg-amber-50', () =>
                      setDrillDown({
                        project: r.project,
                        columnLabel: 'Planned (not yet published)',
                        rows: r.plannedWaiting.map(p => ({ poolNo: p.poolNo, date: fmtDate(p.createdAt), extra: p.poolType || undefined })),
                      })
                    )}
                    {cell(r.publishedInRange.length, 'text-sky-700', 'hover:bg-sky-50', () =>
                      openSummaryDrillDown(r.project, 'Published — in period', r.publishedInRange, p => p.createdAt))}
                    {cell(r.deliveredInRange.length, 'text-emerald-700', 'hover:bg-emerald-50', () =>
                      openSummaryDrillDown(r.project, 'Delivered — in period', r.deliveredInRange, p => deliveredDateOf(p)))}
                    {cell(r.inProductionPools.length, 'text-indigo-700', 'hover:bg-indigo-50', () =>
                      openSummaryDrillDown(r.project, 'Currently In Production', r.inProductionPools, p => p.createdAt))}
                    {cell(r.inStockPools.length, 'text-slate-600', 'hover:bg-slate-100', () =>
                      openSummaryDrillDown(r.project, 'Completed — In Stock (not delivered)', r.inStockPools, p => p.completedAt))}
                    {cell(r.deliveredAll.length, 'text-emerald-700', 'hover:bg-emerald-50', () =>
                      openSummaryDrillDown(r.project, 'Delivered — all time', r.deliveredAll, p => deliveredDateOf(p)))}
                    {cell(r.publishedAll.length, 'text-sky-700', 'hover:bg-sky-50', () =>
                      openSummaryDrillDown(r.project, 'Published — all time', r.publishedAll, p => p.createdAt))}
                    <td className="px-3 py-2 text-center font-mono font-bold text-slate-800">{r.grandTotal}</td>
                  </tr>
                );
              })}
            </tbody>
            {summaryRows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50/70">
                  <td className="px-3 py-2.5 font-black text-slate-700 sticky left-0 bg-slate-50/70">Grand Total</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-amber-700">{summaryTotals.planned}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-sky-700">{summaryTotals.publishedInRange}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-emerald-700">{summaryTotals.deliveredInRange}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-indigo-700">{summaryTotals.inProduction}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-slate-700">{summaryTotals.inStock}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-emerald-700">{summaryTotals.deliveredAll}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-sky-700">{summaryTotals.publishedAll}</td>
                  <td className="px-3 py-2.5 text-center font-mono font-black text-slate-900">{summaryTotals.grandTotal}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Matrix table (Current Status / Stage Completions views) */}
      {viewMode !== 'summary' && (
      <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="border-b border-slate-100">
              <th className="text-left font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 sticky left-0 bg-white">Project</th>
              <th className="text-center font-bold text-amber-600 uppercase tracking-wider px-3 py-2.5">Planning</th>
              {viewMode === 'wip' && (
                <th className="text-center font-bold text-sky-600 uppercase tracking-wider px-3 py-2.5">Released</th>
              )}
              {viewMode === 'completions' && (
                <th className="text-center font-bold text-sky-600 uppercase tracking-wider px-3 py-2.5">Released (in period)</th>
              )}
              {STAGES.map(s => (
                <th key={s.id} className="text-center font-bold text-slate-500 uppercase tracking-wider px-3 py-2.5 whitespace-nowrap">
                  {s.name}
                </th>
              ))}
              {viewMode === 'wip' ? (
                <>
                  <th className="text-center font-bold text-emerald-600 uppercase tracking-wider px-3 py-2.5">Completed</th>
                  <th className="text-center font-bold text-slate-700 uppercase tracking-wider px-3 py-2.5">Total</th>
                </>
              ) : (
                <th className="text-center font-bold text-emerald-600 uppercase tracking-wider px-3 py-2.5">Final Completed</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={STAGES.length + 4} className="text-center text-slate-400 py-8">
                  No data for the selected filters.
                </td>
              </tr>
            )}
            {viewMode === 'wip' && wipRows.map(r => (
              <tr key={r.project} className="border-b border-slate-50 hover:bg-slate-50/50">
                <td className="px-3 py-2 font-bold text-slate-700 sticky left-0 bg-white whitespace-nowrap">{r.project}</td>
                <td
                  className={`px-3 py-2 text-center font-mono text-amber-700 ${r.planning > 0 ? 'cursor-pointer hover:bg-amber-50 hover:underline font-bold' : ''}`}
                  onClick={() => r.planning > 0 && openPlanningDrillDown(r)}
                >
                  {r.planning}
                </td>
                <td
                  className={`px-3 py-2 text-center font-mono text-sky-700 ${r.released > 0 ? 'cursor-pointer hover:bg-sky-50 hover:underline font-bold' : ''}`}
                  onClick={() => r.released > 0 && openWipReleasedDrillDown(r)}
                >
                  {r.released}
                </td>
                {STAGES.map(s => {
                  const count = r.stageCounts[s.id] || 0;
                  return (
                    <td
                      key={s.id}
                      className={`px-3 py-2 text-center font-mono text-slate-600 ${count > 0 ? 'cursor-pointer hover:bg-indigo-50 hover:underline font-bold' : ''}`}
                      onClick={() => count > 0 && openWipStageDrillDown(r, s.id, s.name)}
                    >
                      {count}
                    </td>
                  );
                })}
                <td
                  className={`px-3 py-2 text-center font-mono text-emerald-700 ${r.completed > 0 ? 'cursor-pointer hover:bg-emerald-50 hover:underline font-bold' : ''}`}
                  onClick={() => r.completed > 0 && openWipCompletedDrillDown(r)}
                >
                  {r.completed}
                </td>
                <td className="px-3 py-2 text-center font-mono font-bold text-slate-800">{r.total}</td>
              </tr>
            ))}
            {viewMode === 'completions' && completionRows.map(r => (
              <tr key={r.project} className="border-b border-slate-50 hover:bg-slate-50/50">
                <td className="px-3 py-2 font-bold text-slate-700 sticky left-0 bg-white whitespace-nowrap">{r.project}</td>
                <td className="px-3 py-2 text-center font-mono text-slate-300">—</td>
                <td
                  className={`px-3 py-2 text-center font-mono text-sky-700 ${r.released > 0 ? 'cursor-pointer hover:bg-sky-50 hover:underline font-bold' : ''}`}
                  onClick={() => r.released > 0 && openCompletionsReleasedDrillDown(r)}
                >
                  {r.released}
                </td>
                {STAGES.map(s => {
                  const count = r.stageCounts[s.id] || 0;
                  return (
                    <td
                      key={s.id}
                      className={`px-3 py-2 text-center font-mono text-slate-600 ${count > 0 ? 'cursor-pointer hover:bg-indigo-50 hover:underline font-bold' : ''}`}
                      onClick={() => count > 0 && openCompletionsStageDrillDown(r, s.id, s.name)}
                    >
                      {count}
                    </td>
                  );
                })}
                <td
                  className={`px-3 py-2 text-center font-mono text-emerald-700 ${r.finalCompleted > 0 ? 'cursor-pointer hover:bg-emerald-50 hover:underline font-bold' : ''}`}
                  onClick={() => r.finalCompleted > 0 && openCompletionsFinalDrillDown(r)}
                >
                  {r.finalCompleted}
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50/70">
                <td className="px-3 py-2.5 font-black text-slate-700 sticky left-0 bg-slate-50/70">Grand Total</td>
                <td className="px-3 py-2.5 text-center font-mono font-black text-amber-700">
                  {viewMode === 'wip' ? grandTotals.planning : '—'}
                </td>
                <td className="px-3 py-2.5 text-center font-mono font-black text-sky-700">{grandTotals.released}</td>
                {STAGES.map(s => (
                  <td key={s.id} className="px-3 py-2.5 text-center font-mono font-black text-slate-700">
                    {grandTotals[s.id] || 0}
                  </td>
                ))}
                {viewMode === 'wip' ? (
                  <>
                    <td className="px-3 py-2.5 text-center font-mono font-black text-emerald-700">{grandTotals.completed}</td>
                    <td className="px-3 py-2.5 text-center font-mono font-black text-slate-900">{grandTotals.total}</td>
                  </>
                ) : (
                  <td className="px-3 py-2.5 text-center font-mono font-black text-emerald-700">{grandTotals.finalCompleted}</td>
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      )}

      {/* Drill-down modal — pool numbers + dates behind whichever cell was clicked */}
      {drillDown && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => setDrillDown(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between p-4 border-b border-slate-100">
              <div>
                <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">{drillDown.project}</div>
                <h3 className="font-extrabold text-slate-800 text-sm mt-0.5 flex items-center gap-1">
                  <ChevronRight className="h-4 w-4 text-indigo-500" />
                  {drillDown.columnLabel}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">{drillDown.rows.length} pool(s)</p>
              </div>
              <button
                onClick={() => setDrillDown(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-2">
              {drillDown.rows.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">No pools found.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                      <th className="text-left px-2 py-1.5">Pool No</th>
                      <th className="text-left px-2 py-1.5">Date</th>
                      <th className="text-left px-2 py-1.5">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drillDown.rows.map((r, i) => (
                      <tr key={i} className="border-t border-slate-50">
                        <td className="px-2 py-1.5 font-bold text-slate-700">{r.poolNo}</td>
                        <td className="px-2 py-1.5 font-mono text-slate-500">{r.date}</td>
                        <td className="px-2 py-1.5 text-slate-400">{r.extra || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProjectProgressReport;
