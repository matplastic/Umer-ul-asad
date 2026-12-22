import React, { useMemo, useRef, useState } from 'react';
import { Upload, FileSpreadsheet, AlertTriangle, CheckCircle2, Building2, X, Trash2, Save } from 'lucide-react';
import type { Employee } from '../../types';
import { useHRCollection, HRProfile, fmtAED, logAudit, monthStr } from '../../lib/hrStore';
import {
  MASTER_COMPANIES, companyDef, CompanyKey, ParsedSalaryFile, parseSalaryWorkbook, buildMaster, buildMasterWorkbook, companyLines, lineCost, choiceKey, badgeKey, closest, nextPmoBadge,
  DEFAULT_MASTER_SETTINGS, MasterSettings, MasterLine, MasterDoc, SavedMaster, SavedChoicesDoc, SavedChoice, toSaved, fromSaved, CompanyCheckStatus,
} from '../../lib/masterSalary';
import { downloadRows } from '../../lib/excelImport';
import { EmployeeSearchSelect } from './EmployeeSearchSelect';
import { inputCls, btnPrimary, btnGhost, StatCard, Badge, Empty, SectionCard, runSave, hrToast, useConfirm } from './hrUi';

interface Props { employees: Employee[]; user?: string; saveEmployees?: (list: Employee[]) => void | Promise<void>; changeBadge?: (oldId: string, name: string, newId: string) => Promise<void> }

const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const STATUS: Record<CompanyCheckStatus, { label: string; tone: 'emerald' | 'rose' | 'amber' | 'slate' }> = {
  ok: { label: 'Correct', tone: 'emerald' }, different: { label: 'Different company', tone: 'rose' }, empty: { label: 'No company in ERP', tone: 'amber' },
  notfound: { label: 'Not found in ERP', tone: 'rose' }, unknown: { label: 'Company not known', tone: 'rose' }, dupbadge: { label: 'Badge used twice', tone: 'rose' },
};
type Tab = 'summary' | 'companies' | 'issues';
const saveFile = (buf: ArrayBuffer, name: string) => {
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
};
const clash = (e: Employee, all: Employee[]) => all.filter(x => badgeKey(x.id) === badgeKey(e.id)).length > 1;

/** Upload the factory salary sheet + the PMO payroll → one master salary Excel, and a check of every employee's company. */
export const MasterSalarySheet: React.FC<Props> = ({ employees, user, saveEmployees, changeBadge }) => {
  const store = useHRCollection<MasterDoc>('hrMasterSalary');
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const [month, setMonth] = useState(monthStr(new Date()));
  const [files, setFiles] = useState<ParsedSalaryFile[]>([]);
  const [settings, setSettings] = useState<MasterSettings>(DEFAULT_MASTER_SETTINGS);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [tab, setTab] = useState<Tab>('summary');
  const [show, setShow] = useState<CompanyCheckStatus | 'all' | 'problems'>('problems');
  const [openCo, setOpenCo] = useState<CompanyKey | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [listText, setListText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const { ask, node: confirmNode } = useConfirm();

  const choicesDoc = store.items.find((d): d is SavedChoicesDoc => d.id === 'choices');
  const choices = choicesDoc?.choices || {};
  const saved = useMemo(() => store.items.filter((d): d is SavedMaster => d.kind === 'month').sort((a, b) => b.month.localeCompare(a.month)), [store.items]);
  const labour = useMemo(() => new Map(profC.items.filter(p => p.labourCardNo).map(p => [p.id, String(p.labourCardNo)])), [profC.items]);
  const res = useMemo(() => (files.length ? buildMaster(files, employees, choices, added, labour) : null), [files, employees, choicesDoc, added, labour]);

  const load = async (list: FileList | null | undefined) => {
    if (!list?.length) return;
    setBusy(true); const problems: string[] = []; const next = [...files];
    for (const file of Array.from(list)) {
      if (!/\.(xlsx|xls)$/i.test(file.name)) { problems.push(`${file.name}: please choose an Excel file (.xlsx or .xls).`); continue; }
      try {
        const p = parseSalaryWorkbook(await file.arrayBuffer(), file.name);
        const i = next.findIndex(f => f.kind === p.kind);        // a second factory (or PMO) sheet replaces the first, so nobody is counted twice
        if (i >= 0) next[i] = p; else next.push(p);
      } catch (e: any) { problems.push(e?.message || `${file.name}: could not read this file.`); }
    }
    setFiles(next); setAdded(new Set()); setSkip(new Set()); setError(problems); setBusy(false);
  };
  const remember = async (name: string, patch: SavedChoice) => {
    const k = choiceKey(name); if (!k) return;
    await runSave(() => store.save({ id: 'choices', kind: 'choices', choices: { ...choices, [k]: { ...(choices[k] || {}), ...patch } }, updatedAt: new Date().toISOString() }), 'Saved — remembered for the next months');
  };

  const makeExcel = async (lines: MasterLine[], s: MasterSettings, m: string) => {
    setBusy(true);
    try { saveFile(await buildMasterWorkbook({ lines }, s, m), `${monthName(m).replace(' ', '_')}_Master_Salary.xlsx`); logAudit(user, 'Master salary sheet', `Downloaded ${monthName(m)} (${lines.length} people)`, m); }
    catch (e) { console.error(e); hrToast('Could not create the Excel file', 'err'); }
    setBusy(false);
  };
  const unknown = res?.lines.filter(l => !l.company) || [];
  const download = async () => {
    if (!res) return;
    if (unknown.length && !(await ask(`${unknown.length} person(s) have no company (${unknown.map(l => l.name).join(', ')}). They will NOT be in the Excel. Download anyway?`))) return;
    await makeExcel(res.lines, settings, month);
  };
  const saveMonth = async () => {
    if (!res) return;
    if (unknown.length) { hrToast('Choose a company for everybody first', 'err'); setTab('companies'); setShow('problems'); return; }
    const old = saved.find(s => s.month === month);
    if (old && !(await ask(`${monthName(month)} is already saved (${old.lines.length} people, ${new Date(old.updatedAt).toLocaleString('en-GB')}). Replace it?`))) return;
    const doc: SavedMaster = { id: month, kind: 'month', month, files: files.map(f => f.file), lines: res.lines.map(toSaved), settings, updatedAt: new Date().toISOString(), updatedBy: user || 'HR' };
    if (await runSave(() => store.save(doc), `Master salary sheet saved for ${monthName(month)}`)) logAudit(user, 'Master salary sheet', `Saved ${monthName(month)}: ${res.lines.length} people`, month);
  };

  const fixable = (res?.checks || []).filter(c => (c.status === 'empty' || c.status === 'different') && c.line.link.emp && !clash(c.line.link.emp, employees));
  const chosen = fixable.filter(c => !skip.has(c.line.key));
  const fixAll = async () => {
    if (!saveEmployees || !chosen.length) return;
    const diff = chosen.filter(c => c.status === 'different');
    if (!(await ask(`Update the company of ${chosen.length} employee(s) in the Directory to match the salary sheet?${diff.length ? ` ${diff.length} of them already have another company: ${diff.map(c => `${c.line.link.emp!.name} (${c.erpCompany} → ${c.suggest})`).join(', ')}.` : ''}`))) return;
    const byId = new Map(chosen.map(c => [c.line.link.emp!.id, { ...c.line.link.emp!, companyName: c.suggest }]));
    if (await runSave(async () => { await saveEmployees(Array.from(byId.values())); }, `Company updated for ${byId.size} employee(s)`)) logAudit(user, 'Master salary sheet', `Updated company of ${byId.size} employee(s) from the salary sheet`, Array.from(byId.keys()).join(', '));
  };

  const dupBadges = useMemo(() => {     // always checked, also before a sheet is uploaded
    const m = new Map<string, Employee[]>(); employees.forEach(e => m.set(badgeKey(e.id), [...(m.get(badgeKey(e.id)) || []), e]));
    return Array.from(m.values()).filter(p => p.length > 1).map(people => ({ id: people[0].id.trim(), people }));
  }, [employees]);
  const newBadge = async (oldId: string, name: string) => {
    if (!changeBadge) return;
    const other = employees.filter(e => badgeKey(e.id) === badgeKey(oldId) && e.name !== name).map(e => e.name).join(', '); const id = nextPmoBadge(employees);
    if (!(await ask(`Change the badge of ${name} from ${oldId} to ${id}? ${other} keeps ${oldId}, together with the attendance and documents already saved under ${oldId}.`))) return;
    if (await runSave(() => changeBadge(oldId, name, id), `${name} now has badge ${id}`)) logAudit(user, 'Master salary sheet', `Badge of ${name} changed from ${oldId} to ${id}`, id);
  };

  // ── set many companies from a pasted list (badge + company), without uploading a sheet ──
  const list = useMemo(() => {
    const names: string[] = Array.from(new Set<string>(employees.map(e => (e.companyName || '').trim()).filter(Boolean)));
    const change = new Map<string, Employee>(); const wrong: string[] = []; let same = 0;
    listText.split(/\r?\n|;/).map(l => l.trim()).filter(Boolean).forEach(l => {
      const m = /^(.+?)\s*[\t,=]\s*(.+)$/.exec(l); if (!m) { wrong.push(`"${l}": write badge, company`); return; }
      const who = employees.filter(e => badgeKey(e.id) === badgeKey(m[1])); const co = names.find(n => n.toLowerCase() === m[2].trim().toLowerCase());
      if (!co) wrong.push(`${m[1]}: company "${m[2]}" is not used in the ERP`);
      else if (who.length === 0) wrong.push(`${m[1]}: badge not found`);
      else if (who.length > 1) wrong.push(`${m[1]}: badge used by ${who.length} people`);
      else if ((who[0].companyName || '').trim() === co) same++;
      else change.set(who[0].id, { ...who[0], companyName: co });
    });
    return { change: Array.from(change.values()), wrong, same };
  }, [listText, employees]);
  const saveList = async () => {
    if (!saveEmployees || !list.change.length) return;
    const over = list.change.filter(e => employees.find(x => x.id === e.id)?.companyName);
    if (!(await ask(`Set the company of ${list.change.length} employee(s)?${over.length ? ` ${over.length} already have another company: ${over.map(e => `${e.name} (${employees.find(x => x.id === e.id)?.companyName} → ${e.companyName})`).join(', ')}.` : ''}`))) return;
    if (await runSave(async () => { await saveEmployees(list.change); }, `Company updated for ${list.change.length} employee(s)`)) logAudit(user, 'Master salary sheet', `Set company of ${list.change.length} employee(s) from a list`, list.change.map(e => e.id).join(', '));
  };

  const count = (s: CompanyCheckStatus) => res?.checks.filter(c => c.status === s).length || 0;
  const t = q.trim().toLowerCase();
  const rows = (res?.checks || []).filter(c => (show === 'all' || (show === 'problems' ? c.status !== 'ok' : c.status === show)) && (!t || `${c.line.name} ${c.line.codes.join(' ')} ${c.line.link.emp?.name || ''} ${c.line.link.emp?.id || ''}`.toLowerCase().includes(t)));
  const total = (res?.lines || []).filter(l => l.company).reduce((a, l) => a + lineCost(l, settings), 0);
  const payIssues = res?.issues.filter(i => i.level === 'pay') || [];
  const hasKind = (k: 'factory' | 'pmo') => files.find(f => f.kind === k);
  const tabBtn = (id: Tab, label: string, n?: number) => <button key={id} onClick={() => setTab(id)} className={`px-4 py-1.5 rounded-lg ${tab === id ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`}>{label}{n ? ` (${n})` : ''}</button>;
  const th = 'px-3 py-2'; const thr = 'px-3 py-2 text-right';

  return (
    <div className="space-y-4">
      {confirmNode}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
        <label className="text-xs font-bold text-slate-500" htmlFor="ms-month">Salary month</label>
        <input id="ms-month" type="month" className={inputCls + ' !w-auto'} value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
        <label className="text-xs font-bold text-slate-500 ml-2" htmlFor="ms-fee">STAR fee per person</label>
        <input id="ms-fee" type="number" min={0} className={inputCls + ' !w-24'} value={settings.starFee} onChange={e => setSettings(s => ({ ...s, starFee: Math.max(0, Number(e.target.value) || 0) }))} />
        <label className="text-xs font-bold text-slate-500 ml-2" htmlFor="ms-rate">AED per 1 USD</label>
        <input id="ms-rate" type="number" step="0.0001" min={0.0001} className={inputCls + ' !w-28'} value={settings.aedPerUsd} onChange={e => { const n = Number(e.target.value); if (n > 0) setSettings(s => ({ ...s, aedPerUsd: n })); }} />
        <div className="ml-auto flex gap-2">
          <button className={btnGhost} disabled={!res || busy} onClick={saveMonth}><Save className="h-4 w-4" />Save {monthName(month)}</button>
          <button className={btnPrimary} disabled={!res || busy} onClick={download}><FileSpreadsheet className="h-4 w-4" />Download master Excel</button>
        </div>
      </div>

      {dupBadges.length > 0 && <div className="text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"><b>Same badge number on two people.</b> Give one of them a new badge. Their company cannot be updated until then.
              {dupBadges.map(d => <div key={d.id} className="flex flex-wrap items-center gap-2 mt-2"><b>{d.id}</b>{d.people.map(p => changeBadge ? <button key={p.id + p.name} className={btnGhost} onClick={() => newBadge(p.id, p.name)}>New badge for {p.name}</button> : <span key={p.id + p.name}>{p.name}</span>)}</div>)}</div>}

      <div onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); load(e.dataTransfer.files); }}
        className={`border-2 border-dashed rounded-2xl p-5 text-center ${drag ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300'}`}>
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => input.current?.click()}><Upload className="h-4 w-4" />{busy ? 'Reading…' : files.length ? 'Upload another sheet' : 'Upload salary sheets'}</button>
        <div className="text-xs text-slate-500 mt-2">Choose the <b>factory salary sheet</b> and the <b>PMO payroll</b> (both together, or one after the other). Uploading a newer sheet replaces the old one.</div>
        <div className="flex flex-wrap justify-center gap-2 mt-3">
          {(['factory', 'pmo'] as const).map(k => { const f = hasKind(k); return (
            <span key={k} className={`inline-flex items-center gap-2 text-xs rounded-lg border px-3 py-1.5 ${f ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
              {f ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}<b>{k === 'factory' ? 'Factory' : 'PMO'}</b>{f ? `${f.file} · ${f.rows.length} people${f.timeSheets.length ? ` · ${f.timeSheets.length} time sheets` : ''}` : 'not uploaded'}
              {f && <button type="button" aria-label={`Remove ${f.file}`} onClick={() => setFiles(p => p.filter(x => x !== f))}><X className="h-3.5 w-3.5" /></button>}
            </span>); })}
        </div>
        <input ref={input} type="file" multiple accept=".xlsx,.xls" className="hidden" data-testid="ms-file" onChange={e => { load(e.target.files); e.target.value = ''; }} />
      </div>
      {error.map(e => <div key={e} className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-sm"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />{e}</div>)}

      {res && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard label="People to pay" value={res.lines.length} sub={files.map(f => `${f.rows.length} ${f.kind === 'pmo' ? 'PMO' : 'factory'}`).join(' + ')} tone="violet" icon={<Building2 className="h-4 w-4" />} />
          <StatCard label="Total" value={fmtAED(total)} sub={`${(total / settings.aedPerUsd).toLocaleString('en-US', { maximumFractionDigits: 2 })} USD, with STAR fee`} tone="emerald" />
          <StatCard label="Company correct in ERP" value={`${count('ok')} of ${res.checks.length}`} sub={`${res.checks.length - count('ok')} to fix`} tone="slate" onClick={() => { setTab('companies'); setShow('problems'); }} />
          <StatCard label="Check before paying" value={payIssues.length} tone={payIssues.length ? 'rose' : 'slate'} onClick={() => setTab('issues')} />
        </div>
        <div className="inline-flex flex-wrap bg-slate-100 rounded-xl p-1 text-sm font-bold">{tabBtn('summary', 'Salary by company')}{tabBtn('companies', 'Company check', res.checks.length - count('ok'))}{tabBtn('issues', 'Check before paying', payIssues.length)}</div>

        {tab === 'summary' && (
          <SectionCard title={`${monthName(month)} — salary by company`}>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100"><th className={th}>Company</th><th className={thr}>People</th><th className={thr}>Salaries</th><th className={thr}>Service fee</th><th className={thr}>Total</th></tr></thead>
              <tbody className="divide-y divide-slate-50">
                {MASTER_COMPANIES.map(c => { const l = companyLines(res.lines, c.key); if (!l.length) return null; const pay = l.reduce((a, x) => a + x.total, 0); const all = l.reduce((a, x) => a + lineCost(x, settings), 0); return (
                  <React.Fragment key={c.key}>
                    <tr><td className={th}><button className="font-semibold text-slate-800 underline decoration-dotted" onClick={() => setOpenCo(openCo === c.key ? null : c.key)} aria-expanded={openCo === c.key}>{c.tab}</button></td><td className={thr}>{l.length}</td><td className={thr}>{fmtAED(pay)}</td><td className={thr}>{all - pay ? fmtAED(all - pay) : '—'}</td><td className={thr + ' font-black'}>{fmtAED(all)}</td></tr>
                    {openCo === c.key && l.map(x => <tr key={x.key} className="bg-slate-50/60 text-xs"><td className={th + ' pl-8'}>{x.name} <span className="text-slate-400">{x.codes.join(', ')}{x.role ? ` · ${x.role}` : ''}</span></td><td className={thr}>{x.days} days</td><td className={thr}>{fmtAED(x.salary)} / month</td><td className={thr}>OT {x.ot} h{x.hol ? ` + ${x.hol} h holiday` : ''}</td><td className={thr + (x.total < 0 ? ' text-rose-700 font-bold' : '')}>{fmtAED(x.total)}</td></tr>)}
                  </React.Fragment>); })}
                {unknown.length > 0 && <tr><td className={th + ' text-rose-700 font-semibold'}>Company not known — not in the total</td><td className={thr}>{unknown.length}</td><td className={thr}>{fmtAED(unknown.reduce((a, x) => a + x.total, 0))}</td><td /><td className={thr}><button className={btnGhost} onClick={() => { setTab('companies'); setShow('problems'); }}>Choose</button></td></tr>}
                <tr className="font-black border-t border-slate-200"><td className={th}>Total</td><td className={thr}>{res.lines.length - unknown.length}</td><td /><td /><td className={thr}>{fmtAED(total)}</td></tr>
              </tbody></table></div>
          </SectionCard>)}

        {tab === 'companies' && (
          <SectionCard title="Is every employee's company in the ERP the same as in the sheet?" right={saveEmployees && <button className={btnPrimary} disabled={!chosen.length} onClick={fixAll}><CheckCircle2 className="h-4 w-4" />Update {chosen.length} in ERP</button>}>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <select className={inputCls + ' !w-auto'} value={show} onChange={e => setShow(e.target.value as typeof show)} aria-label="Show">
                <option value="problems">Only problems ({res.checks.length - count('ok')})</option><option value="all">Everybody ({res.checks.length})</option>
                {(Object.keys(STATUS) as CompanyCheckStatus[]).map(s => <option key={s} value={s}>{STATUS[s].label} ({count(s)})</option>)}
              </select>
              <input className={inputCls + ' !w-56'} placeholder="Search name / badge…" value={q} onChange={e => setQ(e.target.value)} />
              <button className={btnGhost + ' ml-auto'} disabled={!rows.length} onClick={() => downloadRows(`Company_check_${month}.xlsx`, rows.map(c => ({ 'Name in sheet': c.line.name, 'Code in sheet': c.line.codes.join(', '), 'Company in sheet': c.line.companyText, 'Goes to': c.line.company ? companyDef(c.line.company).tab : '', 'Employee in ERP': c.line.link.emp?.name || '', Badge: c.line.link.emp?.id || '', 'Company in ERP': c.erpCompany, Result: STATUS[c.status].label })), 'Company check')}>Download list</button>
            </div>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100"><th className={th} /><th className={th}>In the sheet</th><th className={th}>Salary company</th><th className={th}>Employee in ERP</th><th className={th}>Company in ERP</th><th className={th}>Result</th></tr></thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map(c => { const l = c.line; const can = fixable.includes(c); return (
                  <tr key={l.key}>
                    <td className={th}>{can && <input type="checkbox" aria-label={`Update ${l.name}`} checked={!skip.has(l.key)} onChange={() => setSkip(p => { const n = new Set(p); n.has(l.key) ? n.delete(l.key) : n.add(l.key); return n; })} />}</td>
                    <td className={th}><div className="font-semibold text-slate-800">{l.name}</div><div className="text-[11px] text-slate-400">{l.codes.join(', ') || 'time sheet'} · {l.companyText || 'no company written'}</div></td>
                    <td className={th}><select className={inputCls + ' !w-auto'} value={l.company || ''} aria-label={`Salary company of ${l.name}`} onChange={e => e.target.value && remember(l.name, { company: e.target.value as CompanyKey })}><option value="">Choose…</option>{MASTER_COMPANIES.map(m => <option key={m.key} value={m.key}>{m.tab}</option>)}</select>
                      {l.companyFrom === 'erp' && <div className="text-[11px] text-slate-400 mt-0.5">taken from the ERP</div>}{l.companyFrom === 'chosen' && <div className="text-[11px] text-slate-400 mt-0.5">chosen by HR</div>}</td>
                    <td className={th + ' min-w-[240px]'}>
                      {l.link.emp ? <div><span className="text-slate-800">{l.link.emp.name}</span> <span className="text-[11px] text-slate-400">{l.link.emp.id}</span>{l.link.how === 'similar' && <div className="text-[11px] text-amber-700">name is not exactly the same — please look</div>}</div>
                        : <div className="space-y-1"><div className="flex flex-wrap gap-1">{(l.link.candidates.length ? l.link.candidates : closest(l.name, employees)).slice(0, 3).map(e => <button key={e.id + e.name} className={btnGhost} onClick={() => remember(l.name, { empId: e.id, empName: e.name })}>{e.name} · {e.id}</button>)}</div>
                          <EmployeeSearchSelect employees={employees} value="" onChange={id => { const e = employees.find(x => x.id === id); if (e) remember(l.name, { empId: e.id, empName: e.name }); }} placeholder="Search another employee…" /></div>}
                    </td>
                    <td className={th}>{c.erpCompany || '—'}{can && <div className="text-[11px] text-emerald-700">will become {c.suggest}</div>}</td>
                    <td className={th}><Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge></td>
                  </tr>); })}
                {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">{show === 'problems' && !t ? 'Every company is correct.' : 'No match.'}</td></tr>}
              </tbody></table></div>
            {res.notInSheets.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold text-slate-700">{res.notInSheets.length} employees are in the ERP but not in these sheets</summary>
              <div className="mt-2 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs text-slate-600">{res.notInSheets.map(e => <div key={e.id + e.name}>{e.name} <span className="text-slate-400">{e.id} · {e.companyName || 'no company'}</span></div>)}</div></details>}
          </SectionCard>)}

        {tab === 'issues' && (<>
          {res.notListed.length > 0 && <SectionCard title="Have a PMO time sheet, but are not in the PMO payroll list">
            <div className="divide-y divide-slate-100">{res.notListed.map(n => <label key={n.key} className="flex items-center gap-3 py-2 text-sm cursor-pointer">
              <input type="checkbox" checked={added.has(n.key)} onChange={() => setAdded(p => { const s = new Set(p); s.has(n.key) ? s.delete(n.key) : s.add(n.key); return s; })} />
              <span className="font-semibold text-slate-800">Add {n.ts.name}</span><span className="text-slate-500 text-xs">{n.ts.days} days · {n.ts.ot} OT hours{n.onlyExtraDays ? ' · joins the days already in the factory sheet' : ''}</span><span className="ml-auto font-bold">{fmtAED(n.ts.total)}</span></label>)}</div></SectionCard>}
          <SectionCard title="Check before paying" right={<button className={btnGhost} disabled={!res.issues.length} onClick={() => downloadRows(`Salary_checks_${month}.xlsx`, res.issues.map(i => ({ Type: i.type, Name: i.name, Details: i.detail, 'Difference AED': i.diff ?? '' })), 'Checks')}>Download list</button>}>
            <p className="text-xs text-slate-500 mb-2">Nothing here is changed automatically. The master sheet always pays the amount written in the uploaded sheet.</p>
            {res.issues.length === 0 ? <Empty text="Nothing to check." /> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase text-slate-400 border-b border-slate-100"><th className={th}>What</th><th className={th}>Name</th><th className={th}>Details</th><th className={thr}>AED</th></tr></thead>
              <tbody className="divide-y divide-slate-50">{[...payIssues, ...res.issues.filter(i => i.level === 'info')].map((i, n) => <tr key={n}><td className={th}><Badge tone={i.level === 'pay' ? 'rose' : 'slate'}>{i.type}</Badge></td><td className={th + ' font-semibold text-slate-800'}>{i.name}</td><td className={th + ' text-slate-600'}>{i.detail}</td><td className={thr}>{i.diff !== undefined ? i.diff.toLocaleString('en-US', { minimumFractionDigits: 2 }) : ''}</td></tr>)}</tbody></table></div>}
          </SectionCard></>)}
      </>)}

      {saveEmployees && <SectionCard title="Set companies from a list" right={<button className={btnPrimary} disabled={!list.change.length} onClick={saveList}><CheckCircle2 className="h-4 w-4" />Set {list.change.length} companies</button>}>
        <p className="text-xs text-slate-500 mb-2">One person per line: badge number, then company. You can paste two columns from Excel.</p>
        <textarea className={inputCls + ' font-mono'} rows={4} aria-label="Badge and company list" placeholder={'F0001, MAT CASH'} value={listText} onChange={e => setListText(e.target.value)} />
        {listText.trim() && <div className="text-xs mt-2 text-slate-600">{list.change.length} to change · {list.same} already correct · {list.wrong.length} with a problem</div>}
        {list.wrong.length > 0 && <ul className="text-xs text-rose-700 mt-1 list-disc pl-5">{list.wrong.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      </SectionCard>}

      {saved.length > 0 && <SectionCard title="Saved months"><div className="divide-y divide-slate-100">{saved.map(s => (
        <div key={s.id} className="flex flex-wrap items-center gap-3 py-2 text-sm"><b>{monthName(s.month)}</b><span className="text-slate-500 text-xs">{s.lines.length} people · {s.files.join(', ')} · {new Date(s.updatedAt).toLocaleString('en-GB')} · {s.updatedBy}</span>
          <span className="ml-auto font-bold">{fmtAED(s.lines.map(fromSaved).reduce((a, l) => a + lineCost(l, s.settings), 0))}</span>
          <button className={btnGhost} disabled={busy} onClick={() => makeExcel(s.lines.map(fromSaved), s.settings, s.month)}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</button>
          <button className={btnGhost} aria-label={`Delete saved ${monthName(s.month)}`} onClick={async () => { if (await ask(`Delete the saved master salary sheet of ${monthName(s.month)}?`)) { if (await runSave(() => store.remove(s.id), 'Deleted')) logAudit(user, 'Master salary sheet', `Deleted saved ${monthName(s.month)}`, s.month); } }}><Trash2 className="h-3.5 w-3.5 text-rose-600" /></button></div>))}</div></SectionCard>}
    </div>
  );
};
