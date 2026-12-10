import React, { useEffect, useMemo, useState } from 'react';
import { Save, Plus, Trash2, UserCheck, UserX, Phone, Briefcase, CalendarDays, ShieldAlert, FileSpreadsheet, FileText, Download } from 'lucide-react';
import { Employee } from '../../types';
import {
  useHRCollection, HRProfile, HRDocument, HRLifecycle, HRCase, HRRequest, HRTraining, HRPPE, HRReview, HRVehicle, HRVehicleFine,
  LeaveLite, WarningLite, AccidentLite, MedicalLite, PayrollLite,
  ONBOARDING_TEMPLATE, EXIT_TEMPLATE, newId, fmtD, fmtAED, daysUntil, logAudit, todayStr,
} from '../../lib/hrStore';
import {
  Field, inputCls, btnPrimary, btnGhost, Badge, ExpiryBadge, SectionCard, SearchBox, SubTabs, Empty,
  runSave, useConfirm, hrToast,
} from './hrUi';
import { ImportButton } from './ExcelImport';
import { LeaveBalanceCard } from './LeaveBalance';
import { AddDocumentModal, DocFilesModal, DocRowActions, buildDocRows } from './DocumentsVault';
import { OrgFilters, matchOrg, orgLabel } from './OrgManager';
import { EmployeeInfoFormTab } from './EmployeeInfoForm';
import { FIELDS, FIELD_BY_KEY, getValue } from './employeeFields';
import { orderFields, exportEmployeeExcel, exportEmployeeCardPdf } from './employeeExport';
import { EmployeeExportModal } from './EmployeeExportModal';

interface Props {
  employees: Employee[];
  user?: string;
  leaves: LeaveLite[];
  warnings: WarningLite[];
  accidents: AccidentLite[];
  medicals: MedicalLite[];
  payroll: PayrollLite[];
  initialEmployeeId?: string | null;
  /** change this number to jump to `initialEmployeeId` while the screen is already open (Ctrl+K) */
  focusNonce?: number;
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
}

const statusTone = (s?: string) => s === 'Active' || !s ? 'emerald' : s === 'Resigned' ? 'amber' : 'rose';

export const Employee360: React.FC<Props> = ({ employees, user, leaves, warnings, accidents, medicals, payroll, initialEmployeeId, focusNonce, saveEmployees }) => {
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const docsC = useHRCollection<HRDocument>('hrDocuments');
  const lifeC = useHRCollection<HRLifecycle>('hrLifecycle');
  const casesC = useHRCollection<HRCase>('hrCases');
  const reqC = useHRCollection<HRRequest>('hrRequests');
  const trainC = useHRCollection<HRTraining>('hrTraining');
  const ppeC = useHRCollection<HRPPE>('hrPPE');
  const revC = useHRCollection<HRReview>('hrReviews');
  const vehC = useHRCollection<HRVehicle>('hrVehicles');
  const fineC = useHRCollection<HRVehicleFine>('hrVehicleFines');

  const [selId, setSelId] = useState<string | null>(initialEmployeeId || null);
  useEffect(() => { if (focusNonce && initialEmployeeId) { setSelId(initialEmployeeId); setTab('overview'); setStatusF('All'); setQ(''); setCompanyF('All'); setDeptF('All'); } }, [focusNonce, initialEmployeeId]);
  const [q, setQ] = useState('');
  const [statusF, setStatusF] = useState<'Active' | 'Former' | 'All'>('Active');
  const [companyF, setCompanyF] = useState('All');
  const [deptF, setDeptF] = useState('All');
  const [tab, setTab] = useState('overview');
  const [addDoc, setAddDoc] = useState<null | { type?: string; number?: string; expiry?: string | null }>(null);
  const [filesDoc, setFilesDoc] = useState<HRDocument | null>(null);
  const [exportOpen, setExportOpen] = useState<null | 'one' | 'list'>(null);
  const { ask, node } = useConfirm();

  const profMap = useMemo(() => new Map(profC.items.map(p => [p.id, p])), [profC.items]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return employees
      .filter(e => {
        const st = profMap.get(e.id)?.status || 'Active';
        return statusF === 'All' || (statusF === 'Active' ? st === 'Active' : st !== 'Active');
      })
      .filter(e => matchOrg(e, companyF, deptF))
      .filter(e => !s || e.name.toLowerCase().includes(s) || (e.department || '').toLowerCase().includes(s) || (e.companyName || '').toLowerCase().includes(s) || e.id.toLowerCase().includes(s))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, q, statusF, profMap, companyF, deptF]);

  const emp = employees.find(e => e.id === selId) || null;
  const prof = emp ? profMap.get(emp.id) : undefined;

  const docRowsFor = (e: Employee) => buildDocRows([e], profC.items, docsC.items, e.id).map(r => ({ docType: r.docType, docNumber: r.docNumber, expiryDate: r.expiryDate || undefined }));
  const summaryFor = (e: Employee): [string, string][] => [
    ['Warnings on file', String(warnings.filter(w => w.employeeId === e.id).length)],
    ['Accidents on file', String(accidents.filter(a => a.employeeId === e.id).length)],
    ['Leave records', String(leaves.filter(l => l.employeeId === e.id).length)],
    ['Training records', String(trainC.items.filter(t => t.employeeId === e.id).length)],
    ['Reviews', String(revC.items.filter(r => r.employeeId === e.id).length)],
  ];
  const downloadPdf = (e: Employee) => exportEmployeeCardPdf({
    row: { emp: e, prof: profMap.get(e.id) }, fields: orderFields(FIELDS.map(f => f.key), false),
    documents: docRowsFor(e), summary: summaryFor(e),
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
      {node}
      {/* ── Employee list ── */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 lg:max-h-[78vh] flex flex-col">
        <SearchBox value={q} onChange={setQ} placeholder="Name, company, dept or ID…" />
        <div className="grid grid-cols-2 gap-1.5">
          <OrgFilters employees={employees} company={companyF} dept={deptF} onCompany={setCompanyF} onDept={setDeptF} className={inputCls + ' !text-xs !py-1.5'} />
        </div>
        <ImportButton employees={employees} user={user} saveEmployees={saveEmployees} types={['profile', 'passport', 'documents']} initialType="profile" label="Import profiles from Excel" />
        <button className={btnGhost + ' w-full justify-center'} onClick={() => setExportOpen('list')} disabled={list.length === 0}><Download className="h-3.5 w-3.5" />Download list (Excel / PDF)</button>
        <div className="flex gap-1">
          {(['Active', 'Former', 'All'] as const).map(s => (
            <button key={s} onClick={() => setStatusF(s)}
              className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${statusF === s ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-500 border-slate-200'}`}>{s}</button>
          ))}
        </div>
        <div className="overflow-y-auto divide-y divide-slate-50 -mx-1">
          {list.length === 0 && <div className="text-xs text-slate-400 p-4 text-center">No employees</div>}
          {list.map(e => (
            <button key={e.id} onClick={() => { setSelId(e.id); setTab('overview'); }}
              className={`w-full text-left px-3 py-2 rounded-lg ${selId === e.id ? 'bg-violet-50' : 'hover:bg-slate-50'}`}>
              <div className="text-sm font-semibold text-slate-800 truncate">{e.name}</div>
              <div className="text-[11px] text-slate-400 truncate">{orgLabel(e) || 'No company / department'}{profMap.get(e.id)?.designation ? ` · ${profMap.get(e.id)!.designation}` : ''}</div>
            </button>
          ))}
        </div>
        <div className="text-[11px] text-slate-400 text-center pt-1">{list.length} shown</div>
      </div>

      {/* ── Detail ── */}
      {!emp ? (
        <Empty text="Select an employee to open their full profile." />
      ) : (
        <div className="space-y-4 min-w-0">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-4 justify-between">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-full bg-violet-100 text-violet-700 font-black text-lg flex items-center justify-center">
                {emp.name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}
              </div>
              <div>
                <div className="font-black text-slate-800 text-lg leading-tight">{emp.name}</div>
                <div className="text-xs text-slate-500">{prof?.designation || emp.role || 'Employee'} · ID {emp.id}</div>
                <div className="mt-1 flex gap-1.5 flex-wrap">
                  <Badge tone={statusTone(prof?.status)}>{prof?.status || 'Active'}</Badge>
                  {prof?.employmentType && <Badge tone="violet">{prof.employmentType}</Badge>}
                  <Badge tone={emp.companyName ? 'sky' : 'amber'}>{emp.companyName || 'No company set'}</Badge>
                  <Badge tone={emp.department ? 'slate' : 'amber'}>{emp.department || 'No department set'}</Badge>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button className={btnGhost} title="Full profile as PDF" onClick={() => downloadPdf(emp)}><FileText className="h-3.5 w-3.5" />Profile PDF</button>
              <button className={btnGhost} title="Full profile as Excel" onClick={() => exportEmployeeExcel({ emp, prof }, orderFields(FIELDS.map(f => f.key), false), `Employee_${emp.name.replace(/[^A-Za-z0-9]+/g, '_')}.xlsx`)}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</button>
              <button className={btnGhost} onClick={() => setExportOpen('one')}><Download className="h-3.5 w-3.5" />Choose info…</button>
            </div>
          </div>

          <SubTabs active={tab} onChange={setTab} tabs={[
            { id: 'overview', label: 'Overview' }, { id: 'form', label: 'Info Form' }, { id: 'docs', label: 'Documents' },
            { id: 'life', label: 'Onboarding / Exit' }, { id: 'timeline', label: 'Timeline' },
          ]} />

          {tab === 'overview' && (
            <OverviewForm key={emp.id} emp={emp} prof={prof} user={user} save={profC.save} leaves={leaves} saveEmployees={saveEmployees} />
          )}

          {tab === 'form' && (
            <EmployeeInfoFormTab key={emp.id} emp={emp} prof={prof} user={user} employees={employees} saveEmployees={saveEmployees} saveProfile={profC.save} />
          )}

          {tab === 'docs' && (
            <SectionCard title="Documents & expiry" right={<button className={btnGhost} onClick={() => setAddDoc({})}><Plus className="h-3.5 w-3.5" />Add</button>}>
              {(() => {
                const rows = buildDocRows([emp], profC.items, docsC.items, emp.id);
                if (!rows.length) return <Empty text="No documents tracked yet. Use Add to store a passport, ID or visa with its scan." />;
                return (
                  <div className="divide-y divide-slate-100">
                    {rows.map(r => (
                      <div key={r.key} className="flex flex-wrap items-center justify-between py-2 gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800">{r.docType} {r.docNumber && <span className="text-slate-400 font-normal">· {r.docNumber}</span>}</div>
                          <div className="text-[11px] text-slate-400">Expires {fmtD(r.expiryDate)} · {r.source}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <ExpiryBadge date={r.expiryDate} />
                          <DocRowActions row={r} docsC={docsC} user={user} onFiles={setFilesDoc}
                            onAttach={row => setAddDoc({ type: row.docType, number: row.docNumber, expiry: row.expiryDate })} />
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </SectionCard>
          )}

          {tab === 'life' && (
            <Lifecycle emp={emp} user={user} items={lifeC.items.filter(l => l.employeeId === emp.id)}
              save={lifeC.save} patch={lifeC.patch} prof={prof} saveProfile={profC.save} />
          )}

          {tab === 'timeline' && (
            <Timeline emp={emp} prof={prof} leaves={leaves} warnings={warnings} accidents={accidents} medicals={medicals} payroll={payroll}
              vehicles={vehC.items} fines={fineC.items} cases={casesC.items} requests={reqC.items} training={trainC.items} ppe={ppeC.items} reviews={revC.items} docs={docsC.items} lifecycle={lifeC.items} />
          )}
        </div>
      )}
      {exportOpen === 'one' && emp && (
        <EmployeeExportModal single rows={[{ emp, prof }]} scopeLabel={emp.name} documents={docRowsFor(emp)} summary={summaryFor(emp)} onClose={() => setExportOpen(null)} />
      )}
      {exportOpen === 'list' && (
        <EmployeeExportModal rows={list.map(e => ({ emp: e, prof: profMap.get(e.id) }))} scopeLabel={`${list.length} employee${list.length === 1 ? '' : 's'} in the current list (${statusF === 'All' ? 'all statuses' : statusF.toLowerCase()}${companyF !== 'All' || deptF !== 'All' || q ? ', filtered' : ''})`} onClose={() => setExportOpen(null)} />
      )}
      {addDoc && emp && <AddDocumentModal employees={employees} presetEmployeeId={emp.id} presetType={addDoc.type} presetNumber={addDoc.number} presetExpiry={addDoc.expiry} user={user} onClose={() => setAddDoc(null)} save={docsC.save} />}
      {filesDoc && <DocFilesModal doc={filesDoc} user={user} docsC={docsC} onClose={() => setFilesDoc(null)} />}
    </div>
  );
};

// ─── Overview / profile form ───
// Every field comes from the shared catalogue (employeeFields.ts), so Employee 360, Quick Entry,
// Excel import and the downloads always show the same information.
const DIR_KEYS = ['passportNumber', 'passportCountry', 'passportIssueDate', 'passportExpiryDate', 'visaExpiryDate', 'phone', 'email'] as const;
const dirFromEmp = (e: Employee): Record<string, string> => Object.fromEntries(DIR_KEYS.map(k => [k, ((e as any)[k] ?? '') as string]));

const OverviewForm: React.FC<{
  emp: Employee; prof?: HRProfile; user?: string; save: (p: HRProfile) => Promise<void>; leaves: LeaveLite[];
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
}> = ({ emp, prof, user, save, leaves, saveEmployees }) => {
  const [f, setF] = useState<HRProfile>(prof || { id: emp.id });
  const [d, setD] = useState<Record<string, string>>(() => dirFromEmp(emp));
  const [busy, setBusy] = useState(false);
  const set = (k: keyof HRProfile, v: any) => setF(p => ({ ...p, [k]: v === '' ? undefined : v }));

  /** One input for any catalogue field (Directory fields are kept in `d`, profile fields in `f`). */
  const fld = (key: string, label?: string, placeholder?: string) => {
    const def = FIELD_BY_KEY[key];
    if (def.derived) {   // Total salary = basic + allowances (worked out, not typed)
      const tot = Math.round((((f.basicSalary as number) || 0) + ((f as any).allowances || 0)) * 100) / 100;
      return <Field label={label || def.label} key={key}><div className={inputCls + ' bg-slate-50 font-bold text-slate-800'}>{tot ? tot.toLocaleString('en-US') : '—'}</div></Field>;
    }
    const isEmp = def.source === 'emp';
    const val = isEmp ? (d[key] ?? '') : ((f as any)[key] ?? '');
    const change = (raw: string) => {
      const v = def.upper ? raw.toUpperCase() : raw;
      if (isEmp) setD(p => ({ ...p, [key]: v }));
      else set(key as keyof HRProfile, def.kind === 'number' ? (v === '' ? '' : parseFloat(v)) : v);
    };
    return (
      <Field label={label || def.label} key={key}>
        {def.kind === 'select' ? (
          <select className={inputCls} value={val} onChange={e => change(e.target.value)}>
            <option value="">—</option>{def.options?.map(o => <option key={o}>{o}</option>)}
          </select>
        ) : (
          <input type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : 'text'} className={inputCls} value={val} placeholder={placeholder}
            onChange={e => change(e.target.value)} />
        )}
      </Field>
    );
  };
  const grid = (keys: (string | [string, string])[], cols = 'sm:grid-cols-2 lg:grid-cols-3') => (
    <div className={`grid grid-cols-1 ${cols} gap-3`}>
      {keys.map(k => Array.isArray(k) ? fld(k[0], k[1]) : fld(k))}
    </div>
  );

  // how complete is this record (the same "key details" Data Health counts)
  const done = useMemo(() => {
    const merged: Employee = { ...emp, ...Object.fromEntries(DIR_KEYS.map(k => [k, d[k] || null])) } as Employee;
    const hs = FIELDS.filter(x => x.health);
    return { filled: hs.filter(x => getValue(x, merged, f).trim() !== '').length, total: hs.length };
  }, [emp, d, f]);

  const submit = async () => {
    // check only what was changed, so old records can still be saved
    const stored = (k: string) => String((prof as any)?.[k] ?? '');
    const changed = (k: string) => String((f as any)[k] ?? '') !== stored(k);
    const iban = String(f.iban || '').replace(/\s+/g, '').toUpperCase();
    if (changed('iban') && iban && !/^AE\d{21}$/.test(iban)) { hrToast('IBAN must be 23 characters: AE + 21 digits', 'err'); return; }
    if (changed('personCode') && f.personCode && !/^\d{14}$/.test(String(f.personCode).replace(/\s+/g, ''))) { hrToast('Person Code must be 14 digits', 'err'); return; }
    if (changed('bankRoutingCode') && f.bankRoutingCode && !/^\d{9}$/.test(String(f.bankRoutingCode).replace(/\s+/g, ''))) { hrToast('Bank Routing Code must be 9 digits', 'err'); return; }
    if (d.email && d.email !== (emp.email || '') && !/^\S+@\S+\.\S+$/.test(d.email)) { hrToast('Email address is not valid', 'err'); return; }
    if (d.passportIssueDate && d.passportExpiryDate && d.passportExpiryDate <= d.passportIssueDate) { hrToast('Passport expiry date is not after the issue date', 'err'); return; }

    const nextEmp: Employee = { ...emp };
    let empChanged = false;
    for (const k of DIR_KEYS) {
      const nv = (d[k] ?? '').trim();
      if (nv !== String((emp as any)[k] ?? '')) { (nextEmp as any)[k] = nv === '' ? null : nv; empChanged = true; }
    }
    if (empChanged && !saveEmployees) { hrToast('Passport / phone / email cannot be saved from here — use the Directory', 'err'); return; }

    setBusy(true);
    const rec: HRProfile = { ...f, id: emp.id, iban: iban || undefined, updatedAt: new Date().toISOString(), updatedBy: user };
    const ok = await runSave(async () => {
      if (empChanged) await saveEmployees!([nextEmp]);
      await save(rec);
    }, 'Profile saved');
    setBusy(false);
    if (ok) logAudit(user, 'Employee 360', 'Updated profile', emp.name);
  };

  const probDays = daysUntil(f.probationEndDate);
  const contractDays = daysUntil(f.contractEndDate);
  const pct = Math.round((done.filled / Math.max(1, done.total)) * 100);
  return (
    <div className="space-y-4">
      <LeaveBalanceCard employeeId={emp.id} joiningDate={prof?.joiningDate} leaves={leaves} />
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center gap-3">
        <div className="text-xs font-bold text-slate-600 whitespace-nowrap">Key details {done.filled}/{done.total}</div>
        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full ${pct >= 90 ? 'bg-emerald-500' : pct >= 60 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${pct}%` }} /></div>
        <div className="text-[11px] text-slate-400 hidden sm:block">Fill the rest here, in Quick Entry, or by Excel upload</div>
      </div>

      <SectionCard title="Employment">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {fld('designation', 'Designation / job title')}
          {fld('collar')}
          {fld('workLocation', 'Work location (Factory / Site / Office)')}
          {fld('employmentType', 'Employment type')}
          {fld('joiningDate', 'Joining date')}
          {fld('probationEndDate')}
          {fld('contractEndDate')}
          {fld('reportingTo', 'Reports to (supervisor)')}
          {fld('basicSalary', 'Basic salary (AED / month)')}
          {fld('allowances', 'Allowances (AED / month)')}
          {fld('totalSalary', 'Total salary (basic + allowances)')}
          <Field label="Status">
            <select className={inputCls} value={f.status ?? ''} onChange={e => set('status', e.target.value)}>
              <option value="">—</option>{['Active', 'Resigned', 'Terminated', 'Absconded'].map(o => <option key={o}>{o}</option>)}
            </select>
          </Field>
        </div>
        {(probDays !== null && probDays >= 0 && probDays <= 30) && <p className="text-xs text-amber-600 mt-2 font-semibold">Probation ends in {probDays} day(s) — review due.</p>}
        {(contractDays !== null && contractDays >= 0 && contractDays <= 60) && <p className="text-xs text-amber-600 mt-1 font-semibold">Contract ends in {contractDays} day(s).</p>}
      </SectionCard>

      <SectionCard title="Personal & family">
        {grid([['firstName', 'First name (blank = from Directory name)'], ['surname', 'Surname'], ['dob', 'Date of birth'], 'birthPlace', 'gender', 'maritalStatus', 'bloodGroup', 'fatherName', 'motherName', ['education', 'Qualification (e.g. Diploma, BBA)']])}
        <div className="mt-3">{grid([['uaeAddress', 'UAE address / accommodation'], ['homeAddress', 'Home country address']], 'sm:grid-cols-2')}</div>
      </SectionCard>

      <SectionCard title="Passport & visa">
        {grid([['passportNumber', 'Passport number'], 'passportCountry', 'countryCode', 'passportIssueDate', 'passportExpiryDate', 'visaExpiryDate'])}
      </SectionCard>

      <SectionCard title="Emirates ID & labour card">
        {grid([['emiratesId', 'Emirates ID number'], ['emiratesIdStartDate', 'Emirates ID start date'], ['emiratesIdExpiry', 'Emirates ID expiry'], ['homeCountryId', 'Home country ID number'], ['labourCardNo', 'Labour card number'], ['labourCardStartDate', 'Labour card start date'], ['labourCardExpiry', 'Labour card expiry']])}
      </SectionCard>

      <SectionCard title="Contact & emergency contact">
        {grid([['phone', 'UAE mobile number'], ['homeCountryPhone', 'Home country mobile number'], 'email', ['emergencyName', 'Emergency contact name'], ['emergencyRelation', 'Relation'], ['emergencyPhone', 'Emergency phone']])}
      </SectionCard>

      <SectionCard title="Workwear">
        {grid([['tshirtSize', 'T-shirt size'], ['safetyShoeSize', 'Safety shoe size (with size system)']])}
      </SectionCard>

      <SectionCard title="Salary & bank (WPS)">
        {grid(['paymentMode', 'paymentGroup', 'wageCalcType', 'bankName', 'bankRoutingCode', 'personCode', 'iban'])}
      </SectionCard>

      <SectionCard title="Payroll codes (BARSSS sheet)">
        {grid(['educationCode', 'sscNo', 'workerType', 'personType', 'wageCurrCode', 'groupInDate', 'firmInDate', 'locationInDate', 'rightsBegDate'])}
        <p className="text-[11px] text-slate-400 mt-2">Company, group and location join dates and benefits start date default to the joining date in the BARSSS download when left blank. Confirm Worker Type, Person Type and SSC No with the system team.</p>
      </SectionCard>

      {(f.status && f.status !== 'Active') && (
        <SectionCard title="Exit details">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Last working day"><input type="date" className={inputCls} value={f.exitDate ?? ''} onChange={e => set('exitDate', e.target.value)} /></Field>
            <Field label="Reason"><input className={inputCls} value={f.exitReason ?? ''} onChange={e => set('exitReason', e.target.value)} /></Field>
          </div>
        </SectionCard>
      )}
      <div className="flex justify-end">
        <button className={btnPrimary} disabled={busy} onClick={submit}><Save className="h-4 w-4" />Save profile</button>
      </div>
    </div>
  );
};

// ─── Onboarding / Exit checklists ───
const Lifecycle: React.FC<{
  emp: Employee; user?: string; items: HRLifecycle[]; prof?: HRProfile;
  save: (l: HRLifecycle) => Promise<void>; patch: (id: string, fn: (c: HRLifecycle) => HRLifecycle) => Promise<void>;
  saveProfile: (p: HRProfile) => Promise<void>;
}> = ({ emp, user, items, save, patch, prof, saveProfile }) => {
  const { ask, node } = useConfirm();
  const start = async (kind: 'Onboarding' | 'Exit') => {
    if (items.some(i => i.kind === kind && !i.completedAt)) { hrToast(`An ${kind.toLowerCase()} checklist is already open`, 'err'); return; }
    const tpl = kind === 'Onboarding' ? ONBOARDING_TEMPLATE : EXIT_TEMPLATE;
    const rec: HRLifecycle = {
      id: newId('life'), employeeId: emp.id, employeeName: emp.name, kind, startedAt: new Date().toISOString(),
      items: tpl.map(label => ({ id: newId('ci'), label, done: false })),
    };
    const ok = await runSave(() => save(rec), `${kind} checklist started`);
    if (ok) logAudit(user, 'Lifecycle', `Started ${kind} checklist`, emp.name);
  };
  const toggle = async (c: HRLifecycle, itemId: string) => {
    await runSave(() => patch(c.id, cur => {
      const its = cur.items.map(i => i.id === itemId
        ? { ...i, done: !i.done, doneAt: !i.done ? new Date().toISOString() : undefined, doneBy: !i.done ? user : undefined } : i);
      const all = its.every(i => i.done);
      return { ...cur, items: its, completedAt: all ? (cur.completedAt || new Date().toISOString()) : undefined };
    }), 'Updated');
  };
  const completeExit = async (c: HRLifecycle) => {
    if (c.kind !== 'Exit') return;
    if (!(await ask(`Mark ${emp.name} as Resigned / exited today? They will move to "Former" employees.`))) return;
    const ok = await runSave(() => saveProfile({ ...(prof || { id: emp.id }), id: emp.id, status: prof?.status && prof.status !== 'Active' ? prof.status : 'Resigned', exitDate: prof?.exitDate || todayStr(), updatedAt: new Date().toISOString(), updatedBy: user }), 'Employee marked as exited');
    if (ok) logAudit(user, 'Lifecycle', 'Marked employee exited', emp.name);
  };
  return (
    <div className="space-y-4">
      {node}
      <div className="flex gap-2">
        <button className={btnGhost} onClick={() => start('Onboarding')}><UserCheck className="h-3.5 w-3.5" />Start onboarding</button>
        <button className={btnGhost} onClick={() => start('Exit')}><UserX className="h-3.5 w-3.5" />Start exit clearance</button>
      </div>
      {items.length === 0 && <Empty text="No checklists yet for this employee." />}
      {[...items].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(c => {
        const done = c.items.filter(i => i.done).length;
        const pct = Math.round((done / Math.max(1, c.items.length)) * 100);
        return (
          <SectionCard key={c.id} title={`${c.kind} — started ${fmtD(c.startedAt)}`}
            right={<div className="flex items-center gap-2">{c.completedAt ? <Badge tone="emerald">Completed {fmtD(c.completedAt)}</Badge> : <Badge tone="amber">{done}/{c.items.length}</Badge>}
              {c.kind === 'Exit' && c.completedAt && <button className={btnGhost} onClick={() => completeExit(c)}>Mark employee exited</button>}</div>}>
            <div className="h-1.5 bg-slate-100 rounded-full mb-3 overflow-hidden"><div className="h-full bg-violet-500" style={{ width: `${pct}%` }} /></div>
            <div className="space-y-1">
              {c.items.map(i => (
                <label key={i.id} className="flex items-start gap-2 text-sm py-1 cursor-pointer">
                  <input type="checkbox" checked={i.done} onChange={() => toggle(c, i.id)} className="mt-0.5 accent-violet-600" />
                  <span className={i.done ? 'text-slate-400 line-through' : 'text-slate-700'}>{i.label}</span>
                  {i.done && i.doneAt && <span className="text-[10px] text-slate-300 ml-auto whitespace-nowrap">{fmtD(i.doneAt)}{i.doneBy ? ` · ${i.doneBy}` : ''}</span>}
                </label>
              ))}
            </div>
          </SectionCard>
        );
      })}
    </div>
  );
};

// ─── Unified timeline ───
interface Ev { at: string; kind: string; tone: 'slate' | 'violet' | 'emerald' | 'amber' | 'rose' | 'sky'; title: string; detail?: string }
const Timeline: React.FC<{
  emp: Employee; prof?: HRProfile; leaves: LeaveLite[]; warnings: WarningLite[]; accidents: AccidentLite[]; medicals: MedicalLite[];
  payroll: PayrollLite[]; cases: HRCase[]; requests: HRRequest[]; training: HRTraining[]; ppe: HRPPE[]; reviews: HRReview[];
  docs: HRDocument[]; lifecycle: HRLifecycle[]; vehicles: HRVehicle[]; fines: HRVehicleFine[];
}> = ({ emp, prof, leaves, warnings, accidents, medicals, cases, requests, training, ppe, reviews, lifecycle, vehicles, fines }) => {
  const [filter, setFilter] = useState('All');
  const events = useMemo(() => {
    const id = emp.id;
    const ev: Ev[] = [];
    if (prof?.joiningDate) ev.push({ at: prof.joiningDate, kind: 'Employment', tone: 'emerald', title: 'Joined the company', detail: prof.designation });
    if (prof?.exitDate && prof.status && prof.status !== 'Active') ev.push({ at: prof.exitDate, kind: 'Employment', tone: 'rose', title: prof.status, detail: prof.exitReason });
    leaves.filter(l => l.employeeId === id).forEach(l => ev.push({ at: l.fromDate, kind: 'Leave', tone: l.status === 'Approved' ? 'sky' : l.status === 'Rejected' ? 'rose' : 'amber', title: `${l.leaveType} leave · ${l.days} day(s) · ${l.status}`, detail: `${fmtD(l.fromDate)} → ${fmtD(l.toDate)}` }));
    warnings.filter(w => w.employeeId === id).forEach(w => ev.push({ at: w.issuedAt, kind: 'Discipline', tone: 'rose', title: `${w.type} warning`, detail: w.reason }));
    cases.filter(c => c.employeeId === id).forEach(c => ev.push({ at: c.incidentDate, kind: 'Discipline', tone: 'rose', title: `Case ${c.caseNo} · ${c.category} · ${c.status}`, detail: c.decision ? `Decision: ${c.decision}` : c.description }));
    accidents.filter(a => a.employeeId === id).forEach(a => ev.push({ at: a.date, kind: 'Safety', tone: 'amber', title: `Accident report · ${a.status}`, detail: a.description }));
    medicals.filter(m => m.employeeId === id).forEach(m => ev.push({ at: m.date, kind: 'Medical', tone: 'sky', title: 'Medical record', detail: m.disease }));
    requests.filter(r => r.employeeId === id).forEach(r => ev.push({ at: r.createdAt, kind: 'Request', tone: r.status === 'Approved' || r.status === 'Completed' ? 'emerald' : r.status === 'Rejected' ? 'rose' : 'amber', title: `${r.type} · ${r.status}`, detail: r.amount ? fmtAED(r.amount) : r.reason }));
    training.filter(t => t.employeeId === id).forEach(t => ev.push({ at: t.completedDate, kind: 'Training', tone: 'violet', title: t.course, detail: t.expiryDate ? `Valid until ${fmtD(t.expiryDate)}` : undefined }));
    ppe.filter(p => p.employeeId === id).forEach(p => ev.push({ at: p.issueDate, kind: 'PPE', tone: 'slate', title: `${p.item} issued (×${p.qty})`, detail: p.returnedDate ? `Returned ${fmtD(p.returnedDate)}` : undefined }));
    reviews.filter(r => r.employeeId === id).forEach(r => ev.push({ at: r.createdAt, kind: 'Review', tone: 'violet', title: `Performance review ${r.period} · ${r.overall.toFixed(1)}/5`, detail: r.recommendation !== 'None' ? r.recommendation : undefined }));
    lifecycle.filter(l => l.employeeId === id).forEach(l => ev.push({ at: l.startedAt, kind: 'Employment', tone: 'slate', title: `${l.kind} checklist started`, detail: l.completedAt ? `Completed ${fmtD(l.completedAt)}` : undefined }));
    vehicles.forEach(v => v.assignments.filter(a => a.employeeId === id).forEach(a => {
      ev.push({ at: a.from, kind: 'Vehicle', tone: 'sky', title: `Vehicle ${v.plate} assigned`, detail: `${v.make} ${v.model}${a.startKm != null ? ` · ${a.startKm.toLocaleString()} km` : ''}` });
      if (a.to) ev.push({ at: a.to, kind: 'Vehicle', tone: 'slate', title: `Vehicle ${v.plate} returned`, detail: a.endKm != null && a.startKm != null ? `${(a.endKm - a.startKm).toLocaleString()} km driven` : undefined });
    }));
    fines.filter(f => f.employeeId === id).forEach(f => ev.push({ at: f.date, kind: 'Vehicle', tone: f.status === 'Unpaid' ? 'rose' : 'amber', title: `${f.kind} · ${fmtAED(f.amount)} · ${f.status}`, detail: `${f.plate}${f.reference ? ` · ${f.reference}` : ''}` }));
    return ev.filter(e => e.at).sort((a, b) => b.at.localeCompare(a.at));
  }, [emp.id, prof, leaves, warnings, accidents, medicals, cases, requests, training, ppe, reviews, lifecycle, vehicles, fines]);

  const kinds = ['All', ...Array.from(new Set(events.map(e => e.kind)))];
  const shown = events.filter(e => filter === 'All' || e.kind === filter);
  const icon = (k: string) => k === 'Safety' ? <ShieldAlert className="h-3.5 w-3.5" /> : k === 'Leave' ? <CalendarDays className="h-3.5 w-3.5" /> : k === 'Request' ? <Phone className="h-3.5 w-3.5" /> : <Briefcase className="h-3.5 w-3.5" />;
  const dot: Record<string, string> = { slate: 'bg-slate-400', violet: 'bg-violet-500', emerald: 'bg-emerald-500', amber: 'bg-amber-500', rose: 'bg-rose-500', sky: 'bg-sky-500' };
  return (
    <SectionCard title={`Timeline (${shown.length})`} right={
      <select className={inputCls + ' !w-auto !py-1 text-xs'} value={filter} onChange={e => setFilter(e.target.value)}>{kinds.map(k => <option key={k}>{k}</option>)}</select>}>
      {shown.length === 0 ? <Empty text="Nothing recorded for this employee yet." /> : (
        <div className="relative pl-5 space-y-3 max-h-[60vh] overflow-y-auto">
          <div className="absolute left-[7px] top-1 bottom-1 w-px bg-slate-200" />
          {shown.map((e, i) => (
            <div key={i} className="relative">
              <span className={`absolute -left-[18px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${dot[e.tone]}`} />
              <div className="flex items-center gap-2 text-[11px] text-slate-400">{icon(e.kind)}<span className="font-bold uppercase tracking-wide">{e.kind}</span><span>· {fmtD(e.at)}</span></div>
              <div className="text-sm font-semibold text-slate-800">{e.title}</div>
              {e.detail && <div className="text-xs text-slate-500">{e.detail}</div>}
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
};
