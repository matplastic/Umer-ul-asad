import React, { useMemo, useState } from 'react';
import { CheckSquare, Square, Send, Undo2, Users, AlertTriangle, CheckCircle2, Search, RotateCcw, Play } from 'lucide-react';
import { Pool, Team, MosaicSectionKey } from '../types';
import { PhotoThumbs } from './QcPhotos';
import { photosOf } from '../lib/qcPhotos';
import {
  MOSAIC_SECTIONS, MOSAIC_SECTION_KEYS, MOSAIC_STAGE_ID, getMosaicSections, countSectionsDone,
  allSectionsDone, isMosaicRework, isInSectionFlow, isSectionLocked, mosaicSectionFor,
} from '../lib/mosaicSections';

// Mosaic stage portal — four tick-based sub-tabs (Internal Mosaic, Internal
// Grout, Outside Mosaic, Outside Grout). Any team can pick any section of any
// pool, in any order. A pool can be sent to Quality only when all four are done.

type Action = 'claim' | 'done' | 'release' | 'reopen';

interface Props {
  pools: Pool[]; // pools currently at the Mosaic gate (same list StageDashboard uses)
  teams: Team[];
  activeTeam?: Team;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSectionAction: (action: Action, items: { poolId: string; section: MosaicSectionKey }[], teamId: string) => void;
  onSendToQC: (poolIds: string[], teamId: string) => void;
  onStartStage: (poolId: string, stageId: any) => void;
  onFinishStage: (poolId: string, stageId: any) => void;
}

const fmtTime = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const MosaicSectionsPortal: React.FC<Props> = ({
  pools, teams, activeTeam, searchQuery, onSearchChange, onSectionAction, onSendToQC, onStartStage, onFinishStage,
}) => {
  const [tab, setTab] = useState<MosaicSectionKey>('internal_mosaic');
  const [pickedAvail, setPickedAvail] = useState<Set<string>>(new Set());
  const [pickedMine, setPickedMine] = useState<Set<string>>(new Set());
  const [pickedQc, setPickedQc] = useState<Set<string>>(new Set());
  const [showDone, setShowDone] = useState(false);

  const q = searchQuery.trim().toLowerCase();
  const matches = (p: Pool) => !q || p.poolNo?.toLowerCase().includes(q) || p.projectName?.toLowerCase().includes(q);

  const flowPools = useMemo(
    () => pools.filter(p => isInSectionFlow(p) && !p.isDelivered),
    [pools]
  );
  const reworkPools = useMemo(
    () => pools.filter(p => isMosaicRework(p.stageHistory[MOSAIC_STAGE_ID])),
    [pools]
  );
  const waitingQc = pools.filter(p => p.stageHistory[MOSAIC_STAGE_ID]?.status === 'PENDING_INSPECTION');

  const sec = (p: Pool) => getMosaicSections(p.stageHistory[MOSAIC_STAGE_ID]);
  const def = MOSAIC_SECTIONS.find(s => s.key === tab)!;

  const openAll = flowPools.filter(p => sec(p)[tab].status === 'OPEN' && matches(p));
  const available = openAll.filter(p => !isSectionLocked(sec(p), tab));
  const lockedCount = openAll.length - available.length;
  const needsKey = mosaicSectionFor(tab);
  const needsLabel = needsKey ? MOSAIC_SECTIONS.find(s => s.key === needsKey)!.label : '';
  const mine = flowPools.filter(p => sec(p)[tab].status === 'CLAIMED' && sec(p)[tab].teamId === activeTeam?.id && matches(p));
  const others = flowPools.filter(p => sec(p)[tab].status === 'CLAIMED' && sec(p)[tab].teamId !== activeTeam?.id && matches(p));
  const done = flowPools
    .filter(p => sec(p)[tab].status === 'DONE' && matches(p))
    .sort((a, b) => (sec(b)[tab].doneAt || '').localeCompare(sec(a)[tab].doneAt || ''));
  const readyForQc = flowPools.filter(p => p.stageHistory[MOSAIC_STAGE_ID]?.status === 'IN_PROGRESS' && allSectionsDone(p.stageHistory[MOSAIC_STAGE_ID]) && matches(p));

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const n = new Set(set);
    n.has(id) ? n.delete(id) : n.add(id);
    setter(n);
  };
  const allToggle = (list: Pool[], set: Set<string>, setter: (s: Set<string>) => void) => {
    const ids = list.map(p => p.id);
    const every = ids.length > 0 && ids.every(id => set.has(id));
    setter(every ? new Set() : new Set(ids));
  };

  const availSel = available.filter(p => pickedAvail.has(p.id));
  const mineSel = mine.filter(p => pickedMine.has(p.id));
  const qcSel = readyForQc.filter(p => pickedQc.has(p.id));

  if (!activeTeam) {
    return (
      <div className="p-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs space-y-2">
        <p className="font-bold flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-amber-600" />Choose your team</p>
        <p className="text-slate-600">Choose a Mosaic team at the top of the page.</p>
      </div>
    );
  }

  const Row: React.FC<{ p: Pool; checked: boolean; onToggle: () => void; right?: React.ReactNode }> = ({ p, checked, onToggle, right }) => (
    <div className={`flex items-center gap-3 px-3 py-2.5 border-b border-slate-100 last:border-0 ${checked ? 'bg-lime-50' : 'hover:bg-slate-50'}`}>
      <button type="button" onClick={onToggle} className="shrink-0">
        {checked ? <CheckSquare className="h-5 w-5 text-lime-600" /> : <Square className="h-5 w-5 text-slate-300" />}
      </button>
      <div className="min-w-0 flex-1" onClick={onToggle}>
        <p className="text-sm font-black text-slate-800 truncate">{p.poolNo}</p>
        <p className="text-[11px] text-slate-400 truncate">{p.projectName}{p.isOnHold ? ' · ON HOLD' : ''}</p>
      </div>
      <span className="text-[10px] font-bold text-slate-400 shrink-0">{countSectionsDone(p.stageHistory[MOSAIC_STAGE_ID])}/4</span>
      {right}
    </div>
  );

  const clearAfter = () => { setPickedAvail(new Set()); setPickedMine(new Set()); setPickedQc(new Set()); };

  return (
    <div className="space-y-5">
      {/* Search */}
      <div className="relative">
        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={searchQuery}
          onChange={e => onSearchChange(e.target.value)}
          placeholder="Search by pool number or project"
          className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-1 focus:ring-slate-400"
        />
      </div>

      {/* 4 sub-tabs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {MOSAIC_SECTIONS.map(s => {
          const open = flowPools.filter(p => sec(p)[s.key].status === 'OPEN' && !isSectionLocked(sec(p), s.key)).length;
          const myCount = flowPools.filter(p => sec(p)[s.key].status === 'CLAIMED' && sec(p)[s.key].teamId === activeTeam.id).length;
          const active = tab === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => { setTab(s.key); clearAfter(); }}
              className={`rounded-xl border px-3 py-3 text-left transition-all ${active ? 'text-white shadow-md' : 'bg-white text-slate-700 hover:bg-slate-50 border-slate-200'}`}
              style={active ? { background: s.color, borderColor: s.color } : undefined}
            >
              <p className="text-sm font-black">{s.label}</p>
              <p className={`text-[11px] mt-0.5 ${active ? 'text-white/85' : 'text-slate-400'}`}>
                {open} to pick · {myCount} mine
              </p>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Available */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">Pick for {def.label} ({available.length})</h3>
            <button type="button" onClick={() => allToggle(available, pickedAvail, setPickedAvail)} className="text-[11px] font-bold text-slate-500 hover:text-slate-800">
              {available.length > 0 && available.every(p => pickedAvail.has(p.id)) ? 'Clear' : 'Select all'}
            </button>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {available.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-8">{lockedCount > 0 ? `Nothing unlocked yet for ${def.label}.` : `Nothing waiting for ${def.label}.`}</p>
            ) : available.map(p => (
              <Row key={p.id} p={p} checked={pickedAvail.has(p.id)} onToggle={() => toggle(pickedAvail, setPickedAvail, p.id)} />
            ))}
          </div>
          {lockedCount > 0 && (
            <p className="px-4 py-2 text-[11px] text-amber-700 bg-amber-50 border-t border-amber-100">
              🔒 {lockedCount} pool{lockedCount > 1 ? 's' : ''} locked — {needsLabel} must be done first.
            </p>
          )}
          <div className="p-3 border-t border-slate-100">
            <button
              type="button"
              disabled={availSel.length === 0}
              onClick={() => { onSectionAction('claim', availSel.map(p => ({ poolId: p.id, section: tab })), activeTeam.id); setPickedAvail(new Set()); }}
              className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold text-white disabled:opacity-40"
              style={{ background: def.color }}
            >
              <Play className="h-4 w-4" /> Pick {availSel.length || ''} selected for {activeTeam.name}
            </button>
          </div>
        </div>

        {/* Mine */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between border-b border-slate-100">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">My {def.label} — in progress ({mine.length})</h3>
            <button type="button" onClick={() => allToggle(mine, pickedMine, setPickedMine)} className="text-[11px] font-bold text-slate-500 hover:text-slate-800">
              {mine.length > 0 && mine.every(p => pickedMine.has(p.id)) ? 'Clear' : 'Select all'}
            </button>
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {mine.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-8">You have no {def.label} in progress.</p>
            ) : mine.map(p => (
              <Row key={p.id} p={p} checked={pickedMine.has(p.id)} onToggle={() => toggle(pickedMine, setPickedMine, p.id)}
                right={<span className="text-[10px] text-slate-400 shrink-0">since {fmtTime(sec(p)[tab].claimedAt)}</span>} />
            ))}
          </div>
          <div className="p-3 border-t border-slate-100 grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={mineSel.length === 0}
              onClick={() => { onSectionAction('done', mineSel.map(p => ({ poolId: p.id, section: tab })), activeTeam.id); setPickedMine(new Set()); }}
              className="col-span-2 flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold text-white bg-emerald-600 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" /> Mark {mineSel.length || ''} done
            </button>
            <button
              type="button"
              disabled={mineSel.length === 0}
              onClick={() => { onSectionAction('release', mineSel.map(p => ({ poolId: p.id, section: tab })), activeTeam.id); setPickedMine(new Set()); }}
              className="flex items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-bold border border-slate-200 text-slate-600 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Release
            </button>
          </div>
        </div>
      </div>

      {/* Other teams + done */}
      {(others.length > 0 || done.length > 0) && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 space-y-3">
          {others.length > 0 && (
            <div>
              <p className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1"><Users className="h-3.5 w-3.5" />Being done by other teams ({others.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {others.map(p => (
                  <span key={p.id} className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-600">
                    <b>{p.poolNo}</b> · {sec(p)[tab].teamName || 'team'}
                  </span>
                ))}
              </div>
            </div>
          )}
          {done.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowDone(v => !v)} className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                {showDone ? '▾' : '▸'} {def.label} done ({done.length})
              </button>
              {showDone && (
                <div className="mt-2 divide-y divide-slate-100 max-h-[260px] overflow-y-auto">
                  {done.map(p => {
                    const st = sec(p)[tab];
                    const canUndo = st.teamId === activeTeam.id && p.stageHistory[MOSAIC_STAGE_ID]?.status === 'IN_PROGRESS';
                    return (
                      <div key={p.id} className="flex items-center justify-between py-1.5 text-xs">
                        <span className="font-bold text-slate-700">{p.poolNo} <span className="font-normal text-slate-400">· {p.projectName}</span></span>
                        <span className="flex items-center gap-2 text-slate-400">
                          {st.teamName || '—'} · {fmtTime(st.doneAt)}
                          {canUndo && (
                            <button type="button" onClick={() => onSectionAction('reopen', [{ poolId: p.id, section: tab }], activeTeam.id)} className="text-amber-600 font-bold flex items-center gap-0.5">
                              <Undo2 className="h-3 w-3" />Undo
                            </button>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ready for QC */}
      <div className="bg-white rounded-2xl border-2 border-emerald-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between bg-emerald-50 border-b border-emerald-100">
          <h3 className="text-xs font-black uppercase tracking-wider text-emerald-800">All 4 parts done, ready for Quality ({readyForQc.length})</h3>
          <button type="button" onClick={() => allToggle(readyForQc, pickedQc, setPickedQc)} className="text-[11px] font-bold text-emerald-700">
            {readyForQc.length > 0 && readyForQc.every(p => pickedQc.has(p.id)) ? 'Clear' : 'Select all'}
          </button>
        </div>
        <div className="max-h-[260px] overflow-y-auto">
          {readyForQc.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">No pool has all four parts done yet.</p>
          ) : readyForQc.map(p => (
            <Row key={p.id} p={p} checked={pickedQc.has(p.id)} onToggle={() => toggle(pickedQc, setPickedQc, p.id)} />
          ))}
        </div>
        <div className="p-3 border-t border-emerald-100">
          <button
            type="button"
            disabled={qcSel.length === 0}
            onClick={() => { onSendToQC(qcSel.map(p => p.id), activeTeam.id); setPickedQc(new Set()); }}
            className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold text-white bg-emerald-600 disabled:opacity-40"
          >
            <Send className="h-4 w-4" /> Send {qcSel.length || ''} to Quality
          </button>
        </div>
      </div>

      {/* Rework */}
      {reworkPools.length > 0 && (
        <div className="bg-white rounded-2xl border border-rose-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-rose-50 border-b border-rose-100">
            <h3 className="text-xs font-black uppercase tracking-wider text-rose-700">QC rework ({reworkPools.length})</h3>
          </div>
          {reworkPools.map(p => {
            const h = p.stageHistory[MOSAIC_STAGE_ID];
            const mineRw = h.teamId === activeTeam.id;
            return (
              <div key={p.id} className="px-4 py-3 border-b border-slate-100 last:border-0">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-black text-slate-800">{p.poolNo} <span className="text-[11px] font-normal text-slate-400">· {p.projectName}</span></p>
                    <p className="text-[11px] text-rose-600 mt-0.5">{h.inspectorNotes || 'Rejected by QC'} · team {h.teamName || '—'}</p>
                    <PhotoThumbs photos={photosOf(h)} className="mt-2" />
                  </div>
                  {mineRw && h.status === 'REJECTED' && (
                    <button type="button" onClick={() => onStartStage(p.id, MOSAIC_STAGE_ID)} className="text-xs font-bold px-3 py-2 rounded-xl bg-blue-600 text-white">Start rework</button>
                  )}
                  {mineRw && h.status === 'IN_PROGRESS' && (
                    <button type="button" onClick={() => onFinishStage(p.id, MOSAIC_STAGE_ID)} className="text-xs font-bold px-3 py-2 rounded-xl bg-emerald-600 text-white">Finish and send to Quality</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Progress board */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">All Mosaic pools</h3>
          <span className="text-[11px] text-slate-400">{waitingQc.length} with Quality</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 bg-slate-50">
                <th className="px-3 py-2 font-bold">Pool</th>
                {MOSAIC_SECTIONS.map(s => <th key={s.key} className="px-2 py-2 font-bold text-center">{s.short}</th>)}
              </tr>
            </thead>
            <tbody>
              {flowPools.filter(matches).map(p => {
                const s = sec(p);
                return (
                  <tr key={p.id} className="border-t border-slate-100">
                    <td className="px-3 py-2"><span className="font-black text-slate-800">{p.poolNo}</span><span className="block text-[10px] text-slate-400">{p.projectName}</span></td>
                    {MOSAIC_SECTION_KEYS.map(k => (
                      <td key={k} className="px-2 py-2 text-center">
                        {s[k].status === 'DONE' && <span className="inline-block rounded px-1.5 py-0.5 bg-emerald-100 text-emerald-700 font-bold" title={`${s[k].teamName || ''} ${fmtTime(s[k].doneAt)}`}>✓ {s[k].teamName || 'Done'}</span>}
                        {s[k].status === 'CLAIMED' && <span className="inline-block rounded px-1.5 py-0.5 bg-blue-100 text-blue-700 font-bold">● {s[k].teamName || 'Picked'}</span>}
                        {s[k].status === 'OPEN' && (isSectionLocked(s, k) ? <span className="text-slate-300" title="Locked until Mosaic is done">🔒</span> : <span className="text-slate-300">—</span>)}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {flowPools.filter(matches).length === 0 && (
                <tr><td colSpan={5} className="text-center text-slate-400 py-6">No pools in Mosaic.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
