// Employee Personal Information Form — everything on the paper form in one place:
//  • EmployeeInfoFormTab : the full form for one employee (Employee 360 → "Info Form"), editable, with "Fill from form"
//  • FormImportModal     : upload filled PDFs OR photos / scans (handwriting is read by AI); each is read, matched to an employee, previewed, then saved
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, Upload, CheckCircle2, AlertTriangle, Save, X, FileText, Camera, Plus } from 'lucide-react';
import { Employee } from '../../types';
import { useHRCollection, HRProfile, HRDocument, bulkUpsertHR, upsertHR, newId, logAudit } from '../../lib/hrStore';
import { uploadHRFile } from '../../lib/hrFiles';
import { FORM_FIELDS, FIELD_BY_KEY, FieldDef, getValue, isoToDisplay } from './employeeFields';
import { readFormPdf, scanFormWithAI, mapForm, matchFormEmployee, MappedForm, RawForm } from './employeeFormParser';
import { EmployeeSearchSelect } from './EmployeeSearchSelect';
import { Modal, Field, inputCls, btnPrimary, btnGhost, Badge, SectionCard, hrToast, runSave } from './hrUi';

// ─── shared: put values into an Employee / HRProfile ─────────
export function applyValues(emp: Employee, prof: HRProfile | undefined, entries: { key: string; value: string }[]) {
  let nextE: Employee | null = null; let nextP: HRProfile | null = null;
  for (const { key, value } of entries) {
    const f = FIELD_BY_KEY[key]; if (!f) continue;
    if (getValue(f, emp, prof) === value) continue;
    if (f.source === 'emp') {
      if (key === 'name' && !value) continue;                 // a name can never be blank
      nextE = nextE || { ...emp }; (nextE as any)[key] = value === '' ? (key === 'department' ? '' : null) : value;
    } else {
      nextP = nextP || { ...(prof || { id: emp.id }), id: emp.id };
      (nextP as any)[key] = value === '' ? undefined : value;
    }
  }
  return { nextE, nextP };
}

const SECTIONS: { title: string; from: number; to: number }[] = [
  { title: 'Personal details', from: 1, to: 10 },
  { title: 'Identity documents and employment', from: 11, to: 18 },
  { title: 'Contact and emergency details', from: 19, to: 27 },
  { title: 'Payroll and workwear', from: 28, to: 30 },
  { title: 'Declaration', from: 31, to: 32 },
];

// ─── The form for one employee ───────────────────────────────
interface TabProps {
  emp: Employee; prof?: HRProfile; user?: string; employees: Employee[];
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
  saveProfile: (p: HRProfile) => Promise<void>;
}
export const EmployeeInfoFormTab: React.FC<TabProps> = ({ emp, prof, user, employees, saveEmployees, saveProfile }) => {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const cur = (f: FieldDef) => draft[f.key] !== undefined ? draft[f.key] : getValue(f, emp, prof);
  const filled = FORM_FIELDS.filter(f => cur(f).trim() !== '').length;
  const dirty = FORM_FIELDS.filter(f => draft[f.key] !== undefined && draft[f.key] !== getValue(f, emp, prof));

  const save = async () => {
    const { nextE, nextP } = applyValues(emp, prof, dirty.map(f => ({ key: f.key, value: draft[f.key].trim() })));
    if (nextE && !saveEmployees) { hrToast('Saving Directory details is not available here', 'err'); return; }
    setBusy(true);
    const ok = await runSave(async () => {
      if (nextE) await saveEmployees!([nextE]);
      if (nextP) await saveProfile({ ...nextP, updatedAt: new Date().toISOString(), updatedBy: user });
    }, 'Information form saved');
    setBusy(false);
    if (ok) { logAudit(user, 'Employee 360', `Info form: ${dirty.length} field(s)`, emp.name); setDraft({}); }
  };

  const input = (f: FieldDef) => {
    const v = cur(f);
    const set = (x: string) => setDraft(p => ({ ...p, [f.key]: f.upper ? x.toUpperCase() : x }));
    const wide = ['uaeAddress', 'homeAddress', 'iban'].includes(f.key);
    return (
      <Field key={f.key} label={f.formLabel || f.label} className={wide ? 'sm:col-span-2' : ''}>
        {f.kind === 'select'
          ? <select className={inputCls} value={v} onChange={e => set(e.target.value)}><option value="">—</option>{f.options?.map(o => <option key={o}>{o}</option>)}</select>
          : <input className={inputCls} type={f.kind === 'date' ? 'date' : 'text'} value={v} onChange={e => set(e.target.value)} />}
      </Field>
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-black text-slate-800">Employee Personal Information Form</div>
          <div className="text-xs text-slate-500 mt-0.5">{filled} of {FORM_FIELDS.length} boxes filled
            {prof?.formImportedAt && <> · read from form {isoToDisplay(prof.formImportedAt.slice(0, 10))}</>}</div>
          {prof?.formPending && <div className="mt-1"><Badge tone="amber">Pending: {prof.formPending}</Badge></div>}
        </div>
        <button className={btnPrimary} onClick={() => setImporting(true)}><FileUp className="h-4 w-4" />Fill from form (PDF / photo)</button>
      </div>

      {SECTIONS.map(s => (
        <SectionCard key={s.title} title={s.title}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FORM_FIELDS.filter(f => f.formOrder! >= s.from && f.formOrder! <= s.to).map(input)}
          </div>
        </SectionCard>
      ))}
      <div className="flex justify-end gap-2">
        <button className={btnGhost} disabled={!dirty.length} onClick={() => setDraft({})}>Discard</button>
        <button className={btnPrimary} disabled={busy || !dirty.length} onClick={save}><Save className="h-4 w-4" />Save form ({dirty.length})</button>
      </div>
      {importing && <FormImportModal employees={employees} user={user} saveEmployees={saveEmployees} presetEmployeeId={emp.id} onClose={() => setImporting(false)} />}
    </div>
  );
};

// ─── Upload filled PDFs ──────────────────────────────────────
interface Entry {
  uid: string; file: File; files: File[]; state: 'reading' | 'ready' | 'error'; error?: string;
  raw?: RawForm; mapped?: MappedForm;
  empId: string; how: string;
  isNew: boolean; newBadge: string;
  off: Record<string, boolean>;          // field keys the user un-ticked
  keepScan: boolean;
}
interface ModalProps {
  employees: Employee[]; user?: string; presetEmployeeId?: string; onClose: () => void;
  saveEmployees?: (list: Employee[]) => void | Promise<void>;
}
const shown = (f: FieldDef, v: string) => (f.kind === 'date' ? isoToDisplay(v) : v);

export const FormImportModal: React.FC<ModalProps> = ({ employees, user, presetEmployeeId, onClose, saveEmployees }) => {
  const profC = useHRCollection<HRProfile>('hrProfiles');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState(false);
  const inp = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [camPages, setCamPages] = useState<File[]>([]);          // photos taken with the phone camera, waiting to be read
  const [thumbs, setThumbs] = useState<string[]>([]);
  useEffect(() => {
    const urls = camPages.map(f => URL.createObjectURL(f)); setThumbs(urls);
    return () => urls.forEach(u => URL.revokeObjectURL(u));
  }, [camPages]);
  const pmap = useMemo(() => new Map(profC.items.map(p => [p.id, p])), [profC.items]);
  const patch = (uid: string, p: Partial<Entry>) => setEntries(es => es.map(e => e.uid === uid ? { ...e, ...p } : e));

  const onFiles = async (list: FileList | File[] | null, asOneForm = false) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const isImg = (f: File) => /^image\/(jpeg|png|webp)$/.test(f.type);
    // Photos taken with the camera, or several photos picked on ONE employee's tab, are the pages of one form; otherwise each file is its own form.
    const groups: File[][] = (asOneForm || presetEmployeeId) && files.length > 1 && files.every(isImg) ? [files] : files.map(f => [f]);
    const fresh: Entry[] = groups.map(g => ({
      uid: newId('frm'), file: g[0], files: g, state: 'reading', empId: presetEmployeeId || '', how: presetEmployeeId ? 'This employee' : '',
      isNew: false, newBadge: '', off: {}, keepScan: true,
    }));
    setEntries(es => [...es, ...fresh]);
    for (const e of fresh) {
      if (!e.files.every(f => isPdf(f) || isImg(f))) { patch(e.uid, { state: 'error', error: 'Only PDF files or photos (JPG, PNG, WEBP) are supported.' }); continue; }
      try {
        let raw: RawForm;
        if (e.files.length === 1 && isPdf(e.file)) {
          // Typed / fillable PDFs are read exactly; a photo-in-a-PDF or scan falls back to AI reading.
          try { raw = await readFormPdf(e.file); if (raw.source === 'none') raw = await scanFormWithAI(e.files); }
          catch { raw = await scanFormWithAI(e.files); }
        } else raw = await scanFormWithAI(e.files);
        const mapped = mapForm(raw.values, raw.uncertain);
        const m = matchFormEmployee(raw.values, employees, profC.items);
        patch(e.uid, { state: 'ready', raw, mapped, ...(presetEmployeeId ? {} : { empId: m.emp?.id || '', how: m.how }) });
      } catch (err: any) { patch(e.uid, { state: 'error', error: err?.message || 'Could not read this file.' }); }
    }
  };

  const rowsOf = (e: Entry) => {
    const emp = employees.find(x => x.id === e.empId);
    const prof = emp ? pmap.get(emp.id) : undefined;
    return (e.mapped?.items || []).map(it => {
      const f = FIELD_BY_KEY[it.key];
      const old = emp ? getValue(f, emp, prof) : '';
      return { it, f, old, changed: old !== it.value };
    });
  };

  const ready = entries.filter(e => e.state === 'ready' && (e.empId || (e.isNew && e.newBadge.trim())));
  const dupIds = entries.map(e => e.empId).filter(Boolean).filter((id, i, a) => a.indexOf(id) !== i);
  const newClash = entries.some(e => e.isNew && employees.some(x => x.id.toLowerCase() === e.newBadge.trim().toLowerCase()));

  const saveAll = async () => {
    if (!saveEmployees) { hrToast('Saving is not available here', 'err'); return; }
    if (dupIds.length) { hrToast('Two files are matched to the same employee — remove one', 'err'); return; }
    if (newClash) { hrToast('A new badge number already belongs to an employee', 'err'); return; }
    setSaving(true);
    const emps: Employee[] = []; const profs: HRProfile[] = []; const scans: { e: Entry; emp: Employee }[] = [];
    let fieldCount = 0;
    for (const e of ready) {
      const entriesV = (e.mapped?.items || []).filter(it => !e.off[it.key]).map(it => ({ key: it.key, value: it.value }));
      let emp = employees.find(x => x.id === e.empId);
      if (!emp) {
        const nm = e.mapped!.items.find(i => i.key === 'name')?.value
          || [e.mapped!.items.find(i => i.key === 'firstName')?.value, e.mapped!.items.find(i => i.key === 'surname')?.value].filter(Boolean).join(' ');
        if (!nm) { hrToast(`${e.file.name}: no name on the form — cannot create a new employee`, 'err'); setSaving(false); return; }
        emp = { id: e.newBadge.trim(), name: nm, department: '', createdAt: new Date().toISOString() } as Employee;
      }
      const { nextE, nextP } = applyValues(emp, pmap.get(emp.id), entriesV);
      const finalE = nextE || (e.isNew ? emp : null);
      const base = nextP || { ...(pmap.get(emp.id) || { id: emp.id }), id: emp.id };
      base.formImportedAt = new Date().toISOString();
      base.formPending = e.mapped!.pending.length ? e.mapped!.pending.join(', ') : undefined;
      base.updatedAt = base.formImportedAt; base.updatedBy = user;
      if (finalE) emps.push(finalE); profs.push(base); scans.push({ e, emp: finalE || emp });
      fieldCount += entriesV.length;
    }
    const ok = await runSave(async () => {
      if (emps.length) await saveEmployees(emps);
      if (profs.length) await bulkUpsertHR('hrProfiles', profs);
    }, `Saved ${ready.length} form(s)`);
    if (ok) {
      for (const { e, emp } of scans.filter(s => s.e.keepScan)) {
        try {
          const id = newId('doc');
          const uploaded = [];
          for (const f of e.files) uploaded.push(await uploadHRFile(f, emp.id, id, user));
          const rec: HRDocument = { id, employeeId: emp.id, employeeName: emp.name, docType: 'Employee Information Form', files: uploaded, createdAt: new Date().toISOString(), createdBy: user };
          await upsertHR('hrDocuments', rec);
        } catch (err: any) { hrToast(`${emp.name}: data saved, but the file copy was not kept — ${err?.message || 'upload failed'}`, 'err'); }
      }
      logAudit(user, 'Info form import', `${ready.length} form(s), ${fieldCount} field(s)`);
      onClose();
    }
    setSaving(false);
  };

  return (
    <Modal wide title="Read filled Employee Information Forms (PDF or photo)" onClose={onClose}
      footer={<>
        <button className={btnGhost} onClick={onClose}>Cancel</button>
        <button className={btnPrimary} disabled={saving || !ready.length} onClick={saveAll}><Save className="h-4 w-4" />{saving ? 'Saving…' : `Save ${ready.length} form(s)`}</button>
      </>}>
      <div onDragOver={ev => { ev.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={ev => { ev.preventDefault(); setDrag(false); onFiles(ev.dataTransfer.files); }}
        className={`border-2 border-dashed rounded-xl p-5 text-center ${drag ? 'border-violet-500 bg-violet-50' : 'border-slate-300'}`}>
        <Upload className="h-6 w-6 mx-auto text-slate-400" />
        <p className="text-sm text-slate-600 mt-1">Drop the filled <b>MAT Employee Personal Information Form</b> here — a PDF, or photos of the pages (handwriting is fine)</p>
        <p className="text-[11px] text-slate-400 mt-0.5">Typed PDFs are read exactly. Photos and scans are read by AI — you see everything and can correct it before it is saved.</p>
        <input ref={inp} type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" multiple className="hidden" onChange={e => { onFiles(e.target.files); e.target.value = ''; }} />
        <div className="flex flex-wrap justify-center gap-2 mt-2">
          <button className={btnPrimary} onClick={() => cam.current?.click()}><Camera className="h-4 w-4" />Scan with camera</button>
          <button className={btnGhost} onClick={() => inp.current?.click()}>Choose PDF / photos</button>
        </div>
        <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) setCamPages(p => [...p, f]); e.target.value = ''; }} />
      </div>
      {camPages.length > 0 && (
        <div className="border border-violet-300 bg-violet-50/50 rounded-xl p-3 space-y-2">
          <div className="text-sm font-semibold text-slate-700">{camPages.length} page{camPages.length > 1 ? 's' : ''} captured — take every page of the form, then read them together</div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {thumbs.map((u, i) => (
              <div key={u} className="relative shrink-0">
                <img src={u} alt={`Page ${i + 1}`} className="h-24 w-auto rounded border border-slate-300" />
                <button aria-label={`Remove page ${i + 1}`} className="absolute -top-1.5 -right-1.5 bg-white rounded-full border border-slate-300 p-0.5" onClick={() => setCamPages(p => p.filter((_, x) => x !== i))}><X className="h-3 w-3 text-slate-500" /></button>
                <span className="absolute bottom-0.5 left-0.5 text-[10px] bg-black/60 text-white rounded px-1">{i + 1}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className={btnGhost} disabled={camPages.length >= 6} onClick={() => cam.current?.click()}><Plus className="h-3.5 w-3.5" />Add another page</button>
            <button className={btnPrimary} onClick={() => { const pages = camPages; setCamPages([]); onFiles(pages, true); }}>Read {camPages.length} page{camPages.length > 1 ? 's' : ''}</button>
            <button className={btnGhost} onClick={() => setCamPages([])}>Clear</button>
          </div>
          <p className="text-[11px] text-slate-500">Tips: put the page flat on a table in good light, fill the frame, keep the phone still. One photo per page.</p>
        </div>
      )}

      {entries.map(e => {
        const rows = rowsOf(e); const emp = employees.find(x => x.id === e.empId);
        return (
          <div key={e.uid} className="border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0"><FileText className="h-4 w-4 text-slate-400 shrink-0" /><span className="text-sm font-semibold truncate">{e.files.length > 1 ? `${e.files.length} photos` : e.file.name}</span>
                {e.state === 'reading' && <Badge tone="sky">Reading…</Badge>}
                {e.state === 'ready' && <Badge tone={e.raw!.source === 'ai' ? 'amber' : 'emerald'}>{e.raw!.found} boxes read{e.raw!.source === 'ai' ? ' by AI — check handwriting' : ''}</Badge>}
              </div>
              <button aria-label="Remove" onClick={() => setEntries(es => es.filter(x => x.uid !== e.uid))}><X className="h-4 w-4 text-slate-400" /></button>
            </div>
            {e.state === 'error' && <p className="text-sm text-rose-600 flex gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />{e.error}</p>}
            {e.state === 'ready' && e.mapped && (<>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
                <Field label={`Employee${e.how && !e.isNew ? ` · matched by ${e.how}` : ''}`}>
                  <EmployeeSearchSelect employees={employees} value={e.isNew ? '' : e.empId} placeholder="Select the employee…" onChange={id => patch(e.uid, { empId: id, isNew: false, how: 'Chosen by you' })} />
                </Field>
                <label className="text-xs font-semibold text-slate-600 flex items-center gap-1.5 pb-2"><input type="checkbox" className="accent-violet-600" checked={e.isNew} onChange={ev => patch(e.uid, { isNew: ev.target.checked, empId: ev.target.checked ? '' : e.empId })} />New employee</label>
              </div>
              {e.isNew && <Field label="Badge number for the new employee"><input className={inputCls} value={e.newBadge} onChange={ev => patch(e.uid, { newBadge: ev.target.value })} /></Field>}
              {(emp || e.isNew) ? (
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead><tr className="text-left text-[11px] uppercase text-slate-500"><th className="py-1 pr-2 w-6" /><th className="py-1 pr-2">Field</th><th className="py-1 pr-2">Now in ERP</th><th className="py-1">From form</th></tr></thead>
                  <tbody>{rows.map(({ it, f, old, changed }) => (
                    <tr key={it.key} className={`border-t border-slate-100 ${changed ? '' : 'text-slate-400'}`}>
                      <td className="py-1 pr-2"><input type="checkbox" className="accent-violet-600" disabled={!changed} checked={changed && !e.off[it.key]} onChange={ev => patch(e.uid, { off: { ...e.off, [it.key]: !ev.target.checked } })} /></td>
                      <td className="py-1 pr-2">{f.formLabel || f.label}</td>
                      <td className="py-1 pr-2">{old ? shown(f, old) : <span className="text-slate-300">empty</span>}</td>
                      <td className="py-1 font-semibold">{shown(f, it.value)}{!changed && <span className="font-normal"> · same</span>}{it.note && <span className="block text-[11px] font-normal text-amber-600">{it.note}</span>}</td>
                    </tr>))}</tbody>
                </table></div>
              ) : <p className="text-xs text-amber-600">Pick the employee (or tick New employee) to see what will change.</p>}
              {e.mapped.problems.length > 0 && <div className="text-xs text-rose-600 space-y-0.5">{e.mapped.problems.map(p => <div key={p.label}>Not saved — {p.label}: “{p.raw}” {p.why}</div>)}</div>}
              {e.mapped.pending.length > 0 && <div className="text-xs text-amber-600">Marked “Pending” on the form (not saved): {e.mapped.pending.join(', ')}</div>}
              <label className="text-xs text-slate-600 flex items-center gap-1.5"><input type="checkbox" className="accent-violet-600" checked={e.keepScan} onChange={ev => patch(e.uid, { keepScan: ev.target.checked })} />Also keep this file in Documents (type “Employee Information Form”)</label>
            </>)}
          </div>
        );
      })}
      {dupIds.length > 0 && <p className="text-xs text-rose-600 flex gap-1"><AlertTriangle className="h-3.5 w-3.5" />Two files are matched to the same employee.</p>}
      {entries.length > 0 && ready.length === 0 && entries.every(e => e.state !== 'reading') && <p className="text-xs text-slate-500 flex gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Choose an employee for each file to enable saving.</p>}
    </Modal>
  );
};
