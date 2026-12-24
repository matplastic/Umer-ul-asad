// Leave Tracker > All employees: everybody in one table, white collar and blue collar together.
import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Loader2 } from 'lucide-react';
import { fmtD } from '../../lib/hrStore';
import { Collar, COLLAR_LABEL, TrackerRow } from '../../lib/leaveTracker';
import { latestLeave } from '../../lib/leaveOverview';
import { Pager, usePager } from '../ui/Pager';
import { Badge, btnGhost, Empty, inputCls, SearchBox } from './hrUi';

const th = 'px-3 py-2.5 text-left text-xs font-semibold text-slate-600 whitespace-nowrap';
const td = 'px-3 py-2.5 whitespace-nowrap text-slate-600';
const num = `${td} text-right tabular-nums`;
type Order = 'name' | 'low' | 'high' | 'joined';

export const LeaveOverview: React.FC<{
  rows: TrackerRow[]; busy: boolean; actions: React.ReactNode; onOpen: (id: string) => void; onExcel: (rows: TrackerRow[]) => void;
}> = ({ rows, busy, actions, onOpen, onExcel }) => {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Collar | ''>('');
  const [sponsor, setSponsor] = useState('');
  const [order, setOrder] = useState<Order>('name');
  const sponsors = useMemo(() => [...new Set(rows.map(r => r.sponsor).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const found = rows.filter(r => (!list || r.collar === list) && (!sponsor || r.sponsor === sponsor)
      && (!s || [r.name, r.id, r.designation, r.passport].some(v => v.toLowerCase().includes(s))));
    if (order === 'name') return found;   // the list arrives sorted by name
    // Employees without a joining date have no balance, so they go last.
    const byBalance = (a: TrackerRow, b: TrackerRow) => (a.remaining === null ? 1 : 0) - (b.remaining === null ? 1 : 0) || ((a.remaining ?? 0) - (b.remaining ?? 0)) * (order === 'low' ? 1 : -1);
    return [...found].sort(order === 'joined' ? (a, b) => (a.joining || '9999').localeCompare(b.joining || '9999') : byBalance);
  }, [rows, q, list, sponsor, order]);
  const { rows: page, pager } = usePager<TrackerRow>(shown, `${q}|${list}|${sponsor}|${order}`);
  const start = page.length ? shown.indexOf(page[0]) : 0;
  const select = `${inputCls} !w-auto`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-3">
        <div className="flex flex-wrap gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Name, badge or position" />
          <select className={select} aria-label="List" value={list} onChange={e => setList(e.target.value as Collar | '')}>
            <option value="">All lists</option>{(Object.keys(COLLAR_LABEL) as Collar[]).map(c => <option key={c} value={c}>{COLLAR_LABEL[c]}</option>)}</select>
          {sponsors.length > 1 && <select className={select} aria-label="Sponsor" value={sponsor} onChange={e => setSponsor(e.target.value)}>
            <option value="">All sponsors</option>{sponsors.map(s => <option key={s}>{s}</option>)}</select>}
          <select className={select} aria-label="Order" value={order} onChange={e => setOrder(e.target.value as Order)}>
            <option value="name">By name</option><option value="low">Lowest balance first</option><option value="high">Highest balance first</option><option value="joined">Longest service first</option></select>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions}
          <button type="button" className={btnGhost} disabled={busy || !shown.length} onClick={() => onExcel(shown)}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}Excel of this list</button>
        </div>
      </div>
      {shown.length === 0 ? <div className="p-4"><Empty text="No employee matches." /></div> : (
        <div className="relative overflow-x-auto border-t border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50"><tr>
              <th className={th}>No.</th><th className={th}>Employee</th><th className={th}>Position</th><th className={th}>Joined</th>
              <th className={`${th} text-right`}>Months</th><th className={`${th} text-right`}>Total leave</th><th className={`${th} text-right`}>Used</th><th className={`${th} text-right`}>Balance</th>
              <th className={th}>Latest leave</th><th className={th}>List</th><th className={th}>Sponsor</th><th className={th}>Passport no.</th><th className={`${th} text-right`}>Days per month</th><th className={th}>Remarks</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {page.map((r, i) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className={`${td} tabular-nums`}>{start + i + 1}</td>
                  <td className="px-3 py-2.5 min-w-44"><button type="button" className="text-left font-semibold text-slate-900 hover:text-primary-700 hover:underline" onClick={() => onOpen(r.id)}>{r.name}</button>
                    <div className="text-xs text-slate-500">{r.id}</div></td>
                  <td className={td}>{r.designation || '—'}</td>
                  <td className={td}>{r.joining ? fmtD(r.joining) : <Badge tone="amber">Missing</Badge>}</td>
                  <td className={num}>{r.joining ? r.months : '—'}</td><td className={num}>{r.joining ? r.earned : '—'}</td><td className={num}>{r.taken}</td>
                  <td className={`px-3 py-2.5 whitespace-nowrap text-right tabular-nums font-semibold ${r.remaining === null ? 'text-slate-400' : r.remaining < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{r.remaining ?? '—'}</td>
                  <td className={td}>{latestLeave(r) || '—'}{r.waiting.length > 0 && <span className="ml-2"><Badge tone="amber">{r.waiting.length} waiting</Badge></span>}</td>
                  <td className={td}>{COLLAR_LABEL[r.collar]}</td><td className={td}>{r.sponsor || '—'}</td><td className={td}>{r.passport || '—'}</td><td className={num}>{r.rate}</td>
                  <td className="px-3 py-2.5 min-w-40 text-slate-600">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager {...pager} />
    </>
  );
};
