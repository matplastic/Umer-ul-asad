// Follow up: the people HR should look at today, found by comparing punches, leaves and employee status.
import React, { useMemo, useState } from 'react';
import { Download, Phone } from 'lucide-react';
import { Employee } from '../../types';
import { fmtD, logAudit, todayStr } from '../../lib/hrStore';
import { FollowItem, FollowKind, OFTEN_DAYS, STREAK_DAYS } from '../../lib/attendanceRegister';
import { downloadSheet } from '../../lib/excelImport';
import { Pager, usePager } from '../ui/Pager';
import { orgLabel } from './OrgManager';
import { btnGhost, btnPrimary, Empty, hrToast, SearchBox, useConfirm } from './hrUi';

interface Props {
  employees: Employee[];
  items: FollowItem[];
  /** Last day with uploaded attendance, '' when there is none. */
  lastDay: string;
  user?: string;
  onAttendance: (name: string, date: string) => void;
  onLeave: (name: string) => void;
  onNewLeave: (employeeId: string, from: string) => void;
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
}

const GROUPS: { kind: FollowKind; title: string; help: string; action: 'newLeave' | 'leave' | 'attendance' | 'manual'; alsoAttendance?: boolean }[] = [
  { kind: 'notBack', title: 'Not back from leave', help: 'The leave is over, but there is no punch since. Call them, or record the longer leave.', action: 'newLeave', alsoAttendance: true },
  { kind: 'streak', title: `Absent ${STREAK_DAYS} days or more in a row`, help: 'No punch, no leave, no medical record and not on site.', action: 'newLeave', alsoAttendance: true },
  { kind: 'leaveDecision', title: 'Leave to approve now', help: 'The leave starts within a week, or has already started.', action: 'leave' },
  { kind: 'workedOnLeave', title: 'Worked during approved leave', help: 'Shorten the leave, or they lose leave days for days they worked.', action: 'leave', alsoAttendance: true },
  { kind: 'overlap', title: 'Two leaves for the same days', help: 'Usually the same leave entered twice. Delete one, or the days are taken off twice.', action: 'leave' },
  { kind: 'leftButPunching', title: 'Left the company, but still punching', help: 'Check the status and the last working day in the employee file.', action: 'attendance' },
  { kind: 'onePunch', title: 'Punched only once, last 7 days', help: 'Without a time in and a time out, the hours of that day cannot be counted.', action: 'attendance' },
  { kind: 'often', title: `Absent ${OFTEN_DAYS} days or more in the last 30 days`, help: 'Single days without a reason that add up.', action: 'attendance' },
  { kind: 'neverPunches', title: 'Never punches', help: 'If they do not use the badge machine, tick them so they are no longer counted as absent. If they left, change the status in the employee file.', action: 'manual' },
];

export const FollowUp: React.FC<Props> = ({ employees, items, lastDay, user, onAttendance, onLeave, onNewLeave, saveEmployees }) => {
  const [q, setQ] = useState('');
  const byId = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter(i => i.name.toLowerCase().includes(s) || i.employeeId.toLowerCase().includes(s)) : items;
  }, [items, q]);
  const groups = GROUPS.map(g => ({ ...g, items: shown.filter(i => i.kind === g.kind) })).filter(g => g.items.length);

  const exportExcel = () => {
    downloadSheet(`HR_follow_up_${todayStr()}.xlsx`, ['Reason', 'Badge No', 'Employee', 'Company', 'Department', 'Phone', 'Details'],
      groups.flatMap(g => g.items.map(i => { const e = byId.get(i.employeeId); return [g.title, i.employeeId, i.name, e?.companyName || '', e?.department || '', e?.phone || '', i.text]; })), 'Follow up');
    logAudit(user, 'Follow up', `Exported ${shown.length} line(s)`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox value={q} onChange={setQ} placeholder="Name or badge" />
        <span className="text-sm text-slate-600">{lastDay ? `Checked against attendance up to ${fmtD(lastDay)}.` : 'No attendance was uploaded in the last 30 days, so only leave is checked.'}</span>
        <button type="button" className={`${btnGhost} sm:ml-auto`} disabled={!shown.length} onClick={exportExcel}><Download className="h-3.5 w-3.5" />Excel</button>
      </div>
      {groups.length === 0 ? <Empty text={q ? 'Nothing to follow up for this search.' : 'Nothing to follow up. Everyone is explained.'} /> : groups.map(g => (
        <Group key={g.kind} group={g} byId={byId} user={user} resetKey={q} saveEmployees={saveEmployees}
          onAttendance={onAttendance} onLeave={onLeave} onNewLeave={onNewLeave} />
      ))}
    </div>
  );
};

const Group: React.FC<{
  group: typeof GROUPS[number] & { items: FollowItem[] }; byId: Map<string, Employee>; user?: string; resetKey: string;
} & Pick<Props, 'saveEmployees' | 'onAttendance' | 'onLeave' | 'onNewLeave'>> = ({ group, byId, user, resetKey, saveEmployees, onAttendance, onLeave, onNewLeave }) => {
  const { rows, pager } = usePager<FollowItem>(group.items, resetKey, 10);
  const { ask, node } = useConfirm();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const manual = group.action === 'manual' && !!saveEmployees;
  const chosen = group.items.filter(i => picked.has(i.employeeId));
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });

  const markManual = async () => {
    const list = chosen.map(i => byId.get(i.employeeId)).filter((e): e is Employee => !!e);
    if (!list.length || !(await ask(`Mark ${list.length === 1 ? list[0].name : `${list.length} employees`} as not using the badge machine? They will no longer be counted as absent. You can undo it in Attendance, under Manual punch staff.`))) return;
    setSaving(true);
    try {
      await saveEmployees!(list.map(e => ({ ...e, nonPunching: true })));
      logAudit(user, 'Follow up', 'Marked as not using the badge machine', list.slice(0, 10).map(e => `${e.id} ${e.name}`).join('; ') + (list.length > 10 ? ` and ${list.length - 10} more` : ''));
      setPicked(new Set());
      hrToast('Saved');
    } catch (e) { console.error('[FollowUp] save failed', e); hrToast('Could not save. Check your connection and try again.', 'err'); }
    finally { setSaving(false); }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl" data-testid={`follow-${group.kind}`}>
      {node}
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">{group.title} ({group.items.length})</h2>
          <p className="text-sm text-slate-600 mt-0.5">{group.help}</p>
        </div>
        {manual && (
          <div className="flex gap-2">
            <button type="button" className={btnGhost} onClick={() => setPicked(chosen.length === group.items.length ? new Set() : new Set(group.items.map(i => i.employeeId)))}>{chosen.length === group.items.length ? 'Clear all' : 'Tick all'}</button>
            <button type="button" className={btnPrimary} disabled={!chosen.length || saving} onClick={markManual}>{saving ? 'Saving' : `Does not use the machine${chosen.length ? ` (${chosen.length})` : ''}`}</button>
          </div>
        )}
      </div>
      <ul className="divide-y divide-slate-100 border-t border-slate-200">
        {rows.map((i, n) => {
          const e = byId.get(i.employeeId);
          return (
            <li key={`${i.employeeId}-${n}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm">
              {manual && <input type="checkbox" className="accent-violet-600" aria-label={`Tick ${i.name}`} checked={picked.has(i.employeeId)} onChange={() => toggle(i.employeeId)} />}
              <div className="w-56 min-w-0">
                <div className="font-semibold text-slate-900 truncate">{i.name}</div>
                <div className="text-xs text-slate-500 truncate">{i.employeeId}{e && orgLabel(e) ? `, ${orgLabel(e)}` : ''}</div>
              </div>
              <div className="flex-1 min-w-56 text-slate-700">{i.text}</div>
              <div className="flex flex-wrap items-center gap-2">
                {e?.phone && <a href={`tel:${e.phone.replace(/[^\d+]/g, '')}`} className={btnGhost}><Phone className="h-3.5 w-3.5" />{e.phone}</a>}
                {(group.action === 'attendance' || group.alsoAttendance) && <button type="button" className={btnGhost} onClick={() => onAttendance(i.name, i.date)}>Attendance</button>}
                {group.action === 'leave' && <button type="button" className={btnGhost} onClick={() => onLeave(i.name)}>Open leave</button>}
                {group.action === 'newLeave' && <button type="button" className={btnGhost} onClick={() => onNewLeave(i.employeeId, i.date)}>Record leave</button>}
              </div>
            </li>
          );
        })}
      </ul>
      <Pager {...pager} />
    </section>
  );
};
