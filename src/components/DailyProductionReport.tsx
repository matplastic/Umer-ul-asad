import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { CalendarDays, Download, Loader2 } from 'lucide-react';
import { ActivityLog, Pool, Team } from '../types';
import { STAGES } from '../data/mockData';
import { dbFetchActivityLogsInRange } from '../lib/firebaseService';
import { MOSAIC_SECTIONS, MOSAIC_SECTION_KEYS, MOSAIC_STAGE_ID, getMosaicSections, countSectionsDone, isSectionLocked } from '../lib/mosaicSections';

// Daily Production Report — Management portal (read-only).
// For the chosen day / range it shows, for EVERY stage: pools started, sent to
// QC, approved by QC, rejected, plus what is in progress / waiting for QC right
// now. For Mosaic it also shows which of the 4 sections were finished and which
// sections each pool still needs.
// Sources: activity logs (live + archive) combined with pool.stageHistory times.

interface Props { pools: Pool[]; teams: Team[]; logs: ActivityLog[]; }

const p2 = (n: number) => (n < 10 ? `0${n}` : String(n));
const dayOf = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const localDay = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? '' : dayOf(d); };
const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };
const fmtT = (iso?: string | null) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d.getTime()) ? '—' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };

type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
type Metric = 'started' | 'sent' | 'approved' | 'rejected';
const METRICS: { id: Metric; label: string }[] = [
  { id: 'started', label: 'Started' }, { id: 'sent', label: 'Sent to QC' },
  { id: 'approved', label: 'QC Approved' }, { id: 'rejected', label: 'Rejected' },
];

export const DailyProductionReport: React.FC<Props> = ({ pools, logs }) => {
  const today = dayOf(new Date());
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [project, setProject] = useState('all');
  const [metric, setMetric] = useState<Metric>('approved');
  const [openStage, setOpenStage] = useState<string | null>(null);
  const [archive, setArchive] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(false);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p === 'today') { setFrom(today); setTo(today); }
    else if (p === 'yesterday') { const y = shift(today, -1); setFrom(y); setTo(y); }
    else if (p === 'week') { const d = new Date(); const diff = (d.getDay() + 6) % 7; setFrom(shift(today, -diff)); setTo(today); }
    else if (p === 'month') { setFrom(`${today.slice(0, 7)}-01`); setTo(today); }
  };

  useEffect(() => {
    let live = true;
    setLoading(true);
    dbFetchActivityLogsInRange(from, to).then(r => { if (live) setArchive(r); }).catch(() => { if (live) setArchive([]); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [from, to]);

  const projects = useMemo(() => Array.from(new Set(pools.map(p => p.projectName).filter(Boolean))).sort(), [pools]);
  const inRange = (iso?: string | null) => { const d = localDay(iso); return !!d && d >= from && d <= to; };
  const poolMap = useMemo(() => new Map(pools.map(p => [p.id, p])), [pools]);
  const poolOk = (id: string) => { const p = poolMap.get(id); return !!p && (project === 'all' || p.projectName === project); };

  // stageId -> metric -> poolId -> {time, team}
  const data = useMemo(() => {
    const out: Record<string, Record<Metric, Map<string, { time: string; team: string }>>> = {};
    STAGES.forEach(s => { out[s.id] = { started: new Map(), sent: new Map(), approved: new Map(), rejected: new Map() }; });
    const put = (stage: string, m: Metric, poolId: string, time: string, team: string) => {
      const bucket = out[stage]?.[m];
      if (!bucket || !poolOk(poolId)) return;
      const prev = bucket.get(poolId);
      if (!prev || time > prev.time) bucket.set(poolId, { time, team });
    };
    const seen = new Set<string>();
    [...archive, ...logs].forEach(l => {
      if (!l?.id || seen.has(l.id)) return; seen.add(l.id);
      if (!inRange(l.timestamp)) return;
      const stage = l.stageId === ('mosaic' as any) ? MOSAIC_STAGE_ID : l.stageId;
      if (l.type === 'STAGE_STARTED') put(stage, 'started', l.poolId, l.timestamp, l.teamName || l.operatorName || '');
      else if (l.type === 'STAGE_FINISHED') put(stage, 'sent', l.poolId, l.timestamp, l.teamName || l.operatorName || '');
      else if (l.type === 'APPROVED') put(stage, 'approved', l.poolId, l.timestamp, l.teamName || '');
      else if (l.type === 'REJECTED') put(stage, 'rejected', l.poolId, l.timestamp, l.teamName || '');
    });
    // Fill from the pool records (covers anything the logs missed)
    pools.forEach(p => {
      STAGES.forEach(s => {
        const h = p.stageHistory?.[s.id];
        if (!h) return;
        const team = h.teamName || '';
        if (inRange(h.startTime)) put(s.id, 'started', p.id, h.startTime!, team);
        if (inRange(h.endTime) && (h.status === 'PENDING_INSPECTION' || h.status === 'APPROVED')) put(s.id, 'sent', p.id, h.endTime!, team);
        if (h.status === 'APPROVED' && inRange(h.inspectionTime)) put(s.id, 'approved', p.id, h.inspectionTime!, team);
      });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archive, logs, pools, from, to, project]);

  const live = useMemo(() => {
    const out: Record<string, { wip: number; qc: number }> = {};
    STAGES.forEach(s => { out[s.id] = { wip: 0, qc: 0 }; });
    pools.forEach(p => {
      if (p.isDelivered || (project !== 'all' && p.projectName !== project)) return;
      STAGES.forEach(s => {
        const st = p.stageHistory?.[s.id]?.status;
        if (st === 'IN_PROGRESS') out[s.id].wip++;
        else if (st === 'PENDING_INSPECTION') out[s.id].qc++;
      });
    });
    return out;
  }, [pools, project]);

  // Mosaic sections
  const sectionsDone = useMemo(() => {
    const rows: { poolNo: string; project: string; section: string; team: string; doneAt: string; mins: number | null }[] = [];
    pools.forEach(p => {
      if (project !== 'all' && p.projectName !== project) return;
      const h = p.stageHistory?.[MOSAIC_STAGE_ID];
      if (!h?.sections) return; // only records that carry real section data
      const s = getMosaicSections(h);
      MOSAIC_SECTIONS.forEach(d => {
        const x = s[d.key];
        if (x.status === 'DONE' && !x.legacy && inRange(x.doneAt)) {
          rows.push({ poolNo: p.poolNo, project: p.projectName, section: d.label, team: x.teamName || '—', doneAt: x.doneAt!, mins: x.durationMinutes ?? null });
        }
      });
    });
    return rows.sort((a, b) => b.doneAt.localeCompare(a.doneAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pools, from, to, project]);

  const mosaicLive = useMemo(() => pools.filter(p => {
    if (p.isDelivered || (project !== 'all' && p.projectName !== project)) return false;
    const st = p.stageHistory?.[MOSAIC_STAGE_ID]?.status;
    return st === 'IN_PROGRESS' || st === 'PENDING_INSPECTION' || (st === 'NOT_STARTED' && p.stageHistory?.[MOSAIC_STAGE_ID]?.sections);
  }), [pools, project]);

  const totals = useMemo(() => {
    const t = { started: 0, sent: 0, approved: 0, rejected: 0 };
    STAGES.forEach(s => (Object.keys(t) as Metric[]).forEach(m => { t[m] += data[s.id][m].size; }));
    return t;
  }, [data]);

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const summary = STAGES.map(s => ({
      Stage: s.name, Started: data[s.id].started.size, 'Sent to QC': data[s.id].sent.size,
      'QC Approved': data[s.id].approved.size, Rejected: data[s.id].rejected.size,
      'In progress now': live[s.id].wip, 'Waiting QC now': live[s.id].qc,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Stage Summary');
    const detail: any[] = [];
    STAGES.forEach(s => METRICS.forEach(m => data[s.id][m.id].forEach((v, id) => {
      const p = poolMap.get(id);
      detail.push({ Stage: s.name, Event: m.label, Pool: p?.poolNo, Project: p?.projectName, Team: v.team, Time: fmtT(v.time) });
    })));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Pool Detail');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sectionsDone.map(r => ({ Pool: r.poolNo, Project: r.project, Section: r.section, Team: r.team, 'Done at': fmtT(r.doneAt), Minutes: r.mins ?? '' }))), 'Mosaic Sections Done');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mosaicLive.map(p => {
      const s = getMosaicSections(p.stageHistory[MOSAIC_STAGE_ID]);
      const row: any = { Pool: p.poolNo, Project: p.projectName, 'Sections done': `${countSectionsDone(p.stageHistory[MOSAIC_STAGE_ID])}/4` };
      MOSAIC_SECTIONS.forEach(d => { row[d.label] = s[d.key].status === 'DONE' ? `Done (${s[d.key].teamName || ''})` : s[d.key].status === 'CLAIMED' ? `Picked (${s[d.key].teamName || ''})` : 'Open'; });
      return row;
    })), 'Mosaic Now');
    XLSX.writeFile(wb, `Daily_Production_${from}_to_${to}.xlsx`);
  };

  const pill = (active: boolean) => `px-3 py-1.5 rounded-lg text-xs font-bold border ${active ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`;

  return (
    <div className="space-y-6">
      <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mr-3"><CalendarDays className="h-4 w-4 text-blue-500" />Daily Production Report</h3>
          {(['today', 'yesterday', 'week', 'month', 'custom'] as Preset[]).map(p => (
            <button key={p} type="button" className={pill(preset === p)} onClick={() => applyPreset(p)}>{p === 'week' ? 'This week' : p === 'month' ? 'This month' : p[0].toUpperCase() + p.slice(1)}</button>
          ))}
          <input type="date" value={from} onChange={e => { setPreset('custom'); setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} className="text-xs border border-slate-200 rounded-lg px-2 py-1.5" />
          <span className="text-xs text-slate-400">to</span>
          <input type="date" value={to} onChange={e => { setPreset('custom'); setTo(e.target.value); if (e.target.value < from) setFrom(e.target.value); }} className="text-xs border border-slate-200 rounded-lg px-2 py-1.5" />
          <select value={project} onChange={e => setProject(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 max-w-[200px]">
            <option value="all">All projects</option>
            {projects.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <button type="button" onClick={exportExcel} className="ml-auto flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"><Download className="h-3.5 w-3.5" />Excel</button>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {METRICS.map(m => (
            <div key={m.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-center">
              <p className="text-2xl font-extrabold text-slate-800">{totals[m.id]}</p>
              <p className="text-[11px] font-semibold text-slate-500">{m.label} (pool-stages)</p>
            </div>
          ))}
        </div>
      </div>

      {/* Stage table */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-left">
                <th className="px-4 py-2.5 font-bold">Stage</th>
                {METRICS.map(m => <th key={m.id} className="px-3 py-2.5 font-bold text-center">{m.label}</th>)}
                <th className="px-3 py-2.5 font-bold text-center">In progress now</th>
                <th className="px-3 py-2.5 font-bold text-center">Waiting QC now</th>
              </tr>
            </thead>
            <tbody>
              {STAGES.map(s => (
                <React.Fragment key={s.id}>
                  <tr className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => setOpenStage(openStage === s.id ? null : s.id)}>
                    <td className="px-4 py-2.5 font-bold text-slate-800"><span className="inline-block h-2.5 w-2.5 rounded-full mr-2" style={{ background: s.color }} />{s.name}</td>
                    {METRICS.map(m => <td key={m.id} className="px-3 py-2.5 text-center font-semibold text-slate-700">{data[s.id][m.id].size || <span className="text-slate-300">0</span>}</td>)}
                    <td className="px-3 py-2.5 text-center text-blue-700 font-semibold">{live[s.id].wip}</td>
                    <td className="px-3 py-2.5 text-center text-amber-700 font-semibold">{live[s.id].qc}</td>
                  </tr>
                  {openStage === s.id && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={7} className="px-4 py-3">
                        <div className="flex gap-2 mb-2">
                          {METRICS.map(m => <button key={m.id} type="button" className={pill(metric === m.id)} onClick={() => setMetric(m.id)}>{m.label} ({data[s.id][m.id].size})</button>)}
                        </div>
                        {data[s.id][metric].size === 0 ? <p className="text-slate-400">No pools.</p> : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-[260px] overflow-y-auto">
                            {Array.from(data[s.id][metric].entries()).sort((a, b) => b[1].time.localeCompare(a[1].time)).map(([id, v]) => {
                              const p = poolMap.get(id);
                              return (
                                <div key={id} className="flex justify-between bg-white border border-slate-100 rounded-lg px-3 py-1.5">
                                  <span><b className="text-slate-800">{p?.poolNo}</b> <span className="text-slate-400">{p?.projectName}</span></span>
                                  <span className="text-slate-500">{v.team} · {fmtT(v.time)}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mosaic sections */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100" style={{ background: '#84cc1615' }}>
          <h3 className="text-sm font-bold text-slate-800">Mosaic — section progress</h3>
          <p className="text-[11px] text-slate-500">Sections finished in the selected dates, and where every pool in Mosaic stands right now.</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4">
          {MOSAIC_SECTIONS.map(d => {
            const n = sectionsDone.filter(r => r.section === d.label).length;
            return (
              <div key={d.key} className="rounded-xl border p-3 text-center" style={{ borderColor: d.color + '55' }}>
                <p className="text-2xl font-extrabold" style={{ color: d.color }}>{n}</p>
                <p className="text-[11px] font-semibold text-slate-600">{d.label} done</p>
              </div>
            );
          })}
        </div>
        {sectionsDone.length > 0 && (
          <div className="px-4 pb-4 max-h-[260px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-400"><th className="py-1 font-bold">Pool</th><th className="font-bold">Section</th><th className="font-bold">Team</th><th className="font-bold">Done</th><th className="font-bold">Mins</th></tr></thead>
              <tbody>
                {sectionsDone.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-1.5"><b className="text-slate-800">{r.poolNo}</b> <span className="text-slate-400">{r.project}</span></td>
                    <td>{r.section}</td><td>{r.team}</td><td>{fmtT(r.doneAt)}</td><td>{r.mins ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-slate-100 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-left">
                <th className="px-4 py-2 font-bold">Pool now in Mosaic</th>
                {MOSAIC_SECTIONS.map(d => <th key={d.key} className="px-2 py-2 font-bold text-center">{d.label}</th>)}
                <th className="px-3 py-2 font-bold text-center">Done</th>
              </tr>
            </thead>
            <tbody>
              {mosaicLive.length === 0 && <tr><td colSpan={6} className="text-center text-slate-400 py-6">No pools currently in Mosaic.</td></tr>}
              {mosaicLive.map(p => {
                const h = p.stageHistory[MOSAIC_STAGE_ID];
                const s = getMosaicSections(h);
                return (
                  <tr key={p.id} className="border-t border-slate-100">
                    <td className="px-4 py-2"><b className="text-slate-800">{p.poolNo}</b><span className="block text-[10px] text-slate-400">{p.projectName}{h.status === 'PENDING_INSPECTION' ? ' · at QC' : ''}</span></td>
                    {MOSAIC_SECTION_KEYS.map(k => (
                      <td key={k} className="px-2 py-2 text-center">
                        {s[k].status === 'DONE' ? <span className="rounded px-1.5 py-0.5 bg-emerald-100 text-emerald-700 font-bold">✓ {s[k].teamName || ''}</span>
                          : s[k].status === 'CLAIMED' ? <span className="rounded px-1.5 py-0.5 bg-blue-100 text-blue-700 font-bold">● {s[k].teamName || ''}</span>
                          : <span className="text-slate-300">{isSectionLocked(s, k) ? '🔒 locked' : 'open'}</span>}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-center font-bold text-slate-700">{countSectionsDone(h)}/4</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
