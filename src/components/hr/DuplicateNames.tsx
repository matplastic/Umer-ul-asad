import React, { useMemo, useState } from 'react';
import { Download, Trash2, Search } from 'lucide-react';
import { Employee } from '../../types';
import { logAudit } from '../../lib/hrStore';
import { normName, downloadSheet } from '../../lib/excelImport';
import { Modal, btnGhost, hrToast, runSave } from './hrUi';

// ───────────────────────────────────────────────────────────
// Directory → "Find Duplicates".
// Finds employees whose NAMES match, three ways:
//   • any     — they share at least ONE name word (e.g. both have "Rustom")   ← default
//   • words   — same words in any order ("Ali Khan" = "Khan Ali")
//   • exact   — the full name is identical
// Each group can be opened to see the badge number, department etc., and any record can be deleted
// (one by one, or several ticked at once). Nothing is deleted without a confirmation.
// ───────────────────────────────────────────────────────────

type Mode = 'any' | 'words' | 'exact';
interface Group { key: string; label: string; members: Employee[]; hl: Set<string> }

const words = (name: string) => normName(name).split(' ').filter(w => w.length >= 2);   // single letters (initials) are ignored

interface Props {
  employees: Employee[];
  user?: string;
  /** Deletes many employees in ONE go (safe with the app's state — do not loop the single delete). */
  onDeleteMany: (ids: string[]) => void | Promise<void>;
  onClose: () => void;
}

const MODE_HELP: Record<Mode, string> = {
  any: 'Employees who share at least one name word (for example both have "Rustom"). Shows the most matches — rare words are listed first.',
  words: 'Same name words in any order, for example "Ali Khan" and "Khan Ali".',
  exact: 'The full name is exactly the same (capital letters and spaces ignored).',
};

export const DuplicateNamesModal: React.FC<Props> = ({ employees, user, onDeleteMany, onClose }) => {
  const [mode, setMode] = useState<Mode>('any');
  const [q, setQ] = useState('');
  const [maxSize, setMaxSize] = useState(0);              // 0 = no limit (any-mode groups only)
  const [limit, setLimit] = useState(100);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    if (mode === 'any') {
      const byWord = new Map<string, Map<string, Employee>>();
      employees.forEach(e => {
        new Set(words(e.name)).forEach(w => {
          if (!byWord.has(w)) byWord.set(w, new Map());
          byWord.get(w)!.set(e.id, e);
        });
      });
      byWord.forEach((m, w) => { if (m.size >= 2) out.push({ key: w, label: w.toUpperCase(), members: Array.from(m.values()), hl: new Set([w]) }); });
      out.sort((a, b) => a.members.length - b.members.length || a.label.localeCompare(b.label));
    } else {
      const by = new Map<string, Employee[]>();
      employees.forEach(e => {
        const k = mode === 'exact' ? normName(e.name) : words(e.name).sort().join(' ');
        if (!k) return;
        if (!by.has(k)) by.set(k, []);
        by.get(k)!.push(e);
      });
      by.forEach((list, k) => { if (list.length >= 2) out.push({ key: k, label: list[0].name.toUpperCase(), members: list, hl: new Set(k.split(' ')) }); });
      out.sort((a, b) => a.label.localeCompare(b.label));
    }
    return out;
  }, [employees, mode]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return groups.filter(g =>
      (mode !== 'any' || !maxSize || g.members.length <= maxSize) &&
      (!s || g.label.toLowerCase().includes(s) || g.members.some(m => m.name.toLowerCase().includes(s) || String(m.id).toLowerCase().includes(s))));
  }, [groups, q, mode, maxSize]);

  const involved = useMemo(() => new Set(shown.flatMap(g => g.members.map(m => m.id))).size, [shown]);

  const toggle = (id: string) => setSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const renderName = (name: string, hl: Set<string>) => {
    const parts = name.split(/(\s+)/);
    return parts.map((p, i) => hl.has(normName(p)) && normName(p) ? <mark key={i} className="bg-amber-200 text-slate-900 rounded px-0.5">{p}</mark> : <span key={i}>{p}</span>);
  };

  const doDelete = async (ids: string[]) => {
    const list = employees.filter(e => ids.includes(e.id));
    if (!list.length) return;
    const preview = list.slice(0, 8).map(e => `• ${e.id} — ${e.name}`).join('\n') + (list.length > 8 ? `\n… and ${list.length - 8} more` : '');
    if (!window.confirm(`Permanently delete ${list.length === 1 ? 'this employee' : `these ${list.length} employees`} from the Directory?\n\n${preview}\n\nTheir old punches, leave and other records stay in the system, but the Directory record is removed. This cannot be undone.`)) return;
    setDeleting(true);
    const ok = await runSave(async () => { await onDeleteMany(list.map(e => e.id)); }, `Deleted ${list.length} employee${list.length === 1 ? '' : 's'}`);
    setDeleting(false);
    if (ok) {
      logAudit(user, 'Directory', `Deleted ${list.length} employee record(s) from Duplicate Names`, list.slice(0, 10).map(e => `${e.id} ${e.name}`).join('; ') + (list.length > 10 ? ` … +${list.length - 10} more` : ''));
      setSel(prev => { const n = new Set(prev); list.forEach(e => n.delete(e.id)); return n; });
    }
  };

  const exportList = () => {
    if (!shown.length) { hrToast('Nothing to export', 'err'); return; }
    downloadSheet('Duplicate names', ['Match', 'Employee No', 'Name', 'Department', 'Company', 'Role'],
      shown.flatMap(g => g.members.map(m => [g.label, m.id, m.name, m.department || '', m.companyName || '', m.role || ''])), 'Duplicates');
  };

  return (
    <Modal wide title="Find duplicate names" onClose={onClose}
      footer={sel.size > 0 ? <>
        <button className={btnGhost} onClick={() => setSel(new Set())}>Clear selection</button>
        <button disabled={deleting} onClick={() => doDelete(Array.from(sel))} className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-bold px-4 py-2 rounded-lg">
          <Trash2 className="h-4 w-4" />{deleting ? 'Deleting…' : `Delete selected (${sel.size})`}
        </button>
      </> : undefined}>
      <div className="flex flex-wrap gap-2 items-center">
        <select value={mode} onChange={e => { setMode(e.target.value as Mode); setLimit(100); }} className="text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-violet-500">
          <option value="any">Match even ONE name word</option>
          <option value="words">Same words, any order</option>
          <option value="exact">Exactly the same name</option>
        </select>
        {mode === 'any' && (
          <select value={maxSize} onChange={e => { setMaxSize(Number(e.target.value)); setLimit(100); }} className="text-sm border border-slate-200 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-violet-500" title="Hide very common names such as Mohammed">
            <option value={0}>Any group size</option>
            <option value={2}>Pairs only (2)</option>
            <option value={3}>Up to 3 people</option>
            <option value={5}>Up to 5 people</option>
            <option value={10}>Up to 10 people</option>
            <option value={20}>Up to 20 people</option>
          </select>
        )}
        <div className="relative flex-1 min-w-[160px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input value={q} onChange={e => { setQ(e.target.value); setLimit(100); }} placeholder="Search a name or emp no..." className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500" />
        </div>
        <button className={btnGhost} onClick={exportList}><Download className="h-3.5 w-3.5" />Download list</button>
      </div>
      <p className="text-xs text-slate-500">{MODE_HELP[mode]}</p>

      <div className="flex flex-wrap gap-2 text-xs font-semibold">
        <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">{shown.length} group{shown.length === 1 ? '' : 's'}</span>
        <span className="px-2 py-1 rounded bg-slate-100 text-slate-600">{involved} employee{involved === 1 ? '' : 's'} involved</span>
        {mode === 'any' && <span className="px-2 py-1 rounded bg-slate-100 text-slate-500">one person can appear in more than one group</span>}
      </div>

      {shown.length === 0 && <p className="text-sm text-slate-600 py-6 text-center">No duplicate names found{q ? ' for this search' : ''}.</p>}

      <div className="space-y-2">
        {shown.slice(0, limit).map(g => (
          <details key={g.key} className="border border-slate-200 rounded-lg bg-white">
            <summary className="cursor-pointer px-3 py-2 flex items-center justify-between gap-2 text-sm">
              <span className="font-bold text-slate-800 truncate">{mode === 'any' ? g.label : g.members[0].name}</span>
              <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5 shrink-0">{g.members.length} employees</span>
            </summary>
            <div className="overflow-x-auto border-t border-slate-100">
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr className="text-left text-slate-500">
                  <th className="p-2 w-8" /><th className="p-2">Emp no.</th><th className="p-2">Name</th><th className="p-2">Department</th><th className="p-2">Company</th><th className="p-2">Role</th><th className="p-2" />
                </tr></thead>
                <tbody>
                  {g.members.map(m => (
                    <tr key={m.id} className="border-t border-slate-100">
                      <td className="p-2"><input type="checkbox" aria-label={`Select ${m.name}`} checked={sel.has(m.id)} onChange={() => toggle(m.id)} /></td>
                      <td className="p-2 font-mono">{m.id}</td>
                      <td className="p-2 font-semibold text-slate-800">{renderName(m.name, g.hl)}</td>
                      <td className="p-2 text-slate-600">{m.department || '—'}</td>
                      <td className="p-2 text-slate-600">{m.companyName || '—'}</td>
                      <td className="p-2 text-slate-600">{m.role || '—'}</td>
                      <td className="p-2 text-right">
                        <button disabled={deleting} onClick={() => doDelete([m.id])} className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800 disabled:opacity-50 font-bold" title="Delete this employee">
                          <Trash2 className="h-3.5 w-3.5" />Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
      {shown.length > limit && <button className={btnGhost} onClick={() => setLimit(l => l + 100)}>Show 100 more ({shown.length - limit} left)</button>}
    </Modal>
  );
};
