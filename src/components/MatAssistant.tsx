import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Mic, MicOff, RotateCcw, Send, X } from 'lucide-react';
import type { ActivityLog, ChecklistResult, ChecklistTemplate, Employee, EmployeePunch, Pool, Team, ViewRole } from '../types';
import type { QCDefect } from './QCDefectPanel';
import { auth } from '../lib/googleDrive';
import { subscribeHR } from '../lib/hrStore';
import { dbFetchActivityLogsInRange, dbFetchChecklistTemplates, dbFetchHRLeaves, dbFetchHRMedicals, dbFetchHRSiteDeployed, dbGetEmployeePunchesInRange } from '../lib/firebaseService';
import { useVoiceCommand } from '../lib/useVoiceCommand';
import { ActionType, AssistantAction, AssistantData, localDay, PORTAL_ACTIONS, runAssistantTool } from '../lib/assistantTools';

// ───────────────────────────────────────────────────────────
// MAT Assistant — the chat button at the bottom right of the Quality, Management, Supervisor and HR
// portals. It replaces the two older "Ask AI" boxes.
//
// It answers from live ERP data and can PREPARE changes (clear / reject many pools, log many defects,
// hold / release). Nothing is saved until the person presses Approve on the card; App.tsx
// (handleAssistantBatch) then runs the same handlers as the normal buttons, as one save.
// ───────────────────────────────────────────────────────────

export interface BatchResult { done: AssistantAction[]; skipped: { action: AssistantAction; why: string }[]; error?: string }

interface Props {
  role: ViewRole;
  userName: string;
  pools: Pool[];
  teams: Team[];
  logs: ActivityLog[];
  qcDefects: QCDefect[];
  employees: Employee[];
  employeePunches: EmployeePunch[];
  onApprove?: (actions: AssistantAction[], checklists: Record<string, ChecklistResult>) => BatchResult;
}

type Bubble = { role: 'user' | 'assistant' | 'done' | 'error'; text: string };
type Part = { text?: string; thought?: boolean; functionCall?: { id?: string; name?: string; args?: any }; [k: string]: unknown };
type Content = { role: 'user' | 'model'; parts: Part[] };

const EXAMPLES: Partial<Record<ViewRole, string[]>> = {
  quality_inspector: ['Clear pools 102, 103 and 105', 'Which pools are waiting for QC?', 'Log a defect on pool 88', 'Rejections this week by team'],
  management: ['How many pools are at each stage?', 'Which pools are stuck more than 24 hours?', 'Put a pool on hold', 'Who is absent today?'],
  factory_supervisor: ['Which pools are waiting for a team?', 'Pools in rework now', 'Rejections this week by team'],
  section_supervisor: ['Which pools are waiting for a team?', 'Pools in rework now'],
  hr_portal: ['Who is absent today?', 'Documents expiring in 30 days', 'Check the latest salary sheets for mistakes', 'Salary total by company'],
  hr_admin: ['Who is absent today?', 'Absent days this week'],
};
const STEP_LABEL: Record<string, string> = {
  find_pools: 'Looking up pools…', pool_details: 'Reading the pool history…', production_summary: 'Counting pools…', list_defects: 'Looking up defects…', rejection_report: 'Reading the rejection log…',
  defect_types: 'Checking the defect list…', propose_actions: 'Preparing the changes…', find_employees: 'Looking up employees…', attendance: 'Checking attendance…', document_expiry: 'Checking expiry dates…',
  payroll_summary: 'Reading salary sheets…', payroll_check: 'Checking salary sheets…', employee_salary: 'Reading salary lines…',
};
const GROUPS: { type: ActionType; title: string; verb: string; tone: string }[] = [
  { type: 'approve', title: 'Clear from QC', verb: 'cleared', tone: 'text-emerald-700' },
  { type: 'reject', title: 'Reject for rework', verb: 'rejected', tone: 'text-rose-700' },
  { type: 'log_defect', title: 'Log defect', verb: 'defect(s) logged', tone: 'text-amber-700' },
  { type: 'release_defect', title: 'Release defect', verb: 'defect(s) released', tone: 'text-emerald-700' },
  { type: 'hold', title: 'Put on hold', verb: 'put on hold', tone: 'text-rose-700' },
  { type: 'release_hold', title: 'Release hold', verb: 'released from hold', tone: 'text-emerald-700' },
  { type: 'skip_stage', title: 'Skip stage for now', verb: 'stage skipped', tone: 'text-sky-700' },
  { type: 'carry_on_site', title: 'Carry out on site', verb: 'marked carry on site', tone: 'text-sky-700' },
];

/** One read of an HR collection (the store only offers live listeners). */
const readHR = <T,>(name: Parameters<typeof subscribeHR>[0]): Promise<T[]> => new Promise((resolve, reject) => {
  let stop: (() => void) | null = null; let finished = false;
  const end = (fn: () => void) => { if (finished) return; finished = true; clearTimeout(timer); fn(); setTimeout(() => stop?.(), 0); };
  const timer = setTimeout(() => end(() => reject(new Error('Could not load HR data. Check the connection.'))), 15000);
  stop = subscribeHR<T>(name, (items) => end(() => resolve(items)));
});

/** Keep the conversation small: drop the oldest turns, always starting at something the person typed. */
const trim = (h: Content[]): Content[] => {
  if (h.length <= 40) return h;
  for (let i = h.length - 30; i < h.length; i++) if (h[i].role === 'user' && h[i].parts.some((p) => p.text)) return h.slice(i);
  return h;
};

export const MatAssistant: React.FC<Props> = (props) => {
  const { role, userName, onApprove } = props;
  const [open, setOpen] = useState(false);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [card, setCard] = useState<AssistantAction[] | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [askDefects, setAskDefects] = useState(false);
  const [templates, setTemplates] = useState<ChecklistTemplate[]>([]);
  const history = useRef<Content[]>([]);
  const latest = useRef(props); latest.current = props;
  const session = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const cardTop = useRef<HTMLDivElement>(null);
  const sendRef = useRef<(t: string) => void>(() => {});
  const voice = useVoiceCommand({ onResult: (t) => sendRef.current(t) });

  const say = (b: Bubble) => setBubbles((all) => [...all, b]);
  const reset = () => { session.current++; history.current = []; setBubbles([]); setCard(null); setChecked({}); setAskDefects(false); setBusy(null); };
  useEffect(() => { reset(); }, [role, userName]); // a different portal or person never sees the previous chat
  // A new card is shown from its first line, so the whole list is passed before the Approve button.
  useEffect(() => { if (!card) bottom.current?.scrollIntoView({ block: 'end' }); }, [bubbles, card, busy, open]);
  useEffect(() => { if (card && !busy) cardTop.current?.scrollIntoView({ block: 'start' }); }, [!!card, busy, open]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    const mine = ++session.current;
    const alive = () => session.current === mine;
    const before = history.current;
    say({ role: 'user', text }); setInput(''); setAskDefects(false); setBusy('Thinking…');
    let convo: Content[] = [...trim(before), { role: 'user', parts: [{ text }] }];
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Your session has expired. Please log out and sign in again.');
      let tpl = templates;
      if (PORTAL_ACTIONS[role]?.includes('approve')) { tpl = await dbFetchChecklistTemplates(); if (alive()) setTemplates(tpl); }
      let wantsDefectAnswer = false;
      for (let step = 0; step < 8; step++) {
        const res = await fetch('/.netlify/functions/ai-assistant', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ portal: role, userName, today: localDay(new Date()), contents: convo }),
        });
        const data = await res.json().catch(() => null);
        if (!alive()) return;
        if (!res.ok || !Array.isArray(data?.parts)) throw new Error(data?.error || 'The assistant could not be reached. Please try again.');
        const parts: Part[] = data.parts;
        convo = [...convo, { role: 'model', parts }];
        const calls = parts.filter((p) => p.functionCall?.name);
        const words = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
        if (!calls.length) {
          history.current = convo;
          say({ role: 'assistant', text: words.replace(/\*\*/g, '') });
          setAskDefects(wantsDefectAnswer);
          return;
        }
        const answers: Part[] = [];
        for (const c of calls) {
          const { id, name, args } = c.functionCall!;
          setBusy(STEP_LABEL[name!] || 'Working…');
          const live = latest.current;
          const d: AssistantData = {
            role, pools: live.pools, teams: live.teams, logs: live.logs, qcDefects: live.qcDefects, employees: live.employees, employeePunches: live.employeePunches, checklistTemplates: tpl,
            fetchers: { logsInRange: dbFetchActivityLogsInRange, punchesInRange: dbGetEmployeePunchesInRange, leaves: dbFetchHRLeaves, medicals: dbFetchHRMedicals, siteDeployed: dbFetchHRSiteDeployed, hr: readHR },
          };
          let out;
          try { out = await runAssistantTool(name!, args, d); } catch (e: any) { out = { result: { error: e?.message || 'This information could not be loaded.' } }; }
          if (!alive()) return;
          if (out.proposal) { setCard(out.proposal); setChecked({}); wantsDefectAnswer = false; }
          if (out.askDefects) wantsDefectAnswer = true;
          answers.push({ functionResponse: { ...(id ? { id } : {}), name, response: out.result } });
        }
        convo = [...convo, { role: 'user', parts: answers }];
        setBusy('Thinking…');
      }
      throw new Error('This took too many steps. Please ask in smaller parts.');
    } catch (e: any) {
      if (!alive()) return;
      history.current = before; // the failed turn is forgotten, so the next message starts clean
      say({ role: 'error', text: e?.message || 'Something went wrong. Please try again.' });
    } finally {
      if (alive()) setBusy(null);
    }
  };
  sendRef.current = send;

  // ── Approval card ──
  const cardTemplates = useMemo(() => {
    const ids = new Set((card || []).filter((a) => a.type === 'approve').map((a) => a.stageId));
    return templates.filter((t) => t.active && ids.has(t.stageId) && t.items.length > 0).filter((t, i, all) => all.findIndex((x) => x.stageId === t.stageId) === i);
  }, [card, templates]);
  const checklistMissing = cardTemplates.some((t) => !checked[t.stageId]);
  const removeRow = (key: string) => setCard((c) => { const next = (c || []).filter((a) => a.key !== key); return next.length ? next : null; });
  const note = (text: string) => { history.current = [...history.current, { role: 'user', parts: [{ text: `[${text}]` }] }, { role: 'model', parts: [{ text: 'Understood.' }] }]; };

  const approve = () => {
    if (!card || !onApprove || busy || checklistMissing) return;
    const now = new Date().toISOString();
    const checklists: Record<string, ChecklistResult> = {};
    cardTemplates.forEach((t) => { checklists[t.stageId] = { templateId: t.id, templateName: t.name, items: t.items.map((i) => ({ itemId: i.id, passed: true })), overridden: false, completedAt: now }; });
    const res = onApprove(card, checklists);
    if (res.error) { say({ role: 'error', text: res.error }); return; }
    const lines = GROUPS.flatMap((g) => { const n = res.done.filter((a) => a.type === g.type); return n.length ? [`✓ ${n.length} ${g.verb}: ${n.map((a) => a.poolNo).join(', ')}`] : []; });
    res.skipped.forEach((s) => lines.push(`✗ ${s.action.poolNo} not changed: ${s.why}`));
    say({ role: res.skipped.length ? 'error' : 'done', text: lines.join('\n') });
    note(`The person pressed Approve. Result: ${lines.join('; ')}`);
    setCard(null); setChecked({});
  };
  const cancel = () => { setCard(null); setChecked({}); say({ role: 'assistant', text: 'Cancelled. Nothing was changed.' }); note('The person cancelled the card. Nothing was changed.'); };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-40 cursor-pointer flex items-center gap-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold px-4 py-3 rounded-full shadow-xl print:hidden">
        <Bot className="h-4 w-4" /> MAT Assistant
      </button>
    );
  }

  return (
    <section aria-label="MAT Assistant" className="fixed bottom-3 right-3 sm:bottom-5 sm:right-5 z-[10000] w-[calc(100vw-1.5rem)] sm:w-[27rem] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden print:hidden" style={{ height: 'min(80vh, 680px)' }}>
      <header className="flex items-center gap-2 px-4 py-3 bg-primary-700 text-white">
        <Bot className="h-5 w-5 shrink-0" />
        <span className="flex-1 text-sm font-bold">MAT Assistant</span>
        {bubbles.length > 0 && <button type="button" onClick={reset} title="New chat" aria-label="New chat" className="cursor-pointer p-1.5 rounded-lg hover:bg-primary-600"><RotateCcw className="h-4 w-4" /></button>}
        <button type="button" onClick={() => setOpen(false)} title="Close" aria-label="Close" className="cursor-pointer p-1.5 rounded-lg hover:bg-primary-600"><X className="h-4 w-4" /></button>
      </header>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50">
        {bubbles.length === 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-sm text-slate-600">{PORTAL_ACTIONS[role] ? 'Ask a question or tell me what to change. You approve every change first.' : 'Ask me a question about your ERP data.'}</p>
            {(EXAMPLES[role] || []).map((x) => (
              <button key={x} type="button" onClick={() => setInput(x)} className="cursor-pointer block w-full text-left text-sm text-primary-700 bg-white border border-slate-200 hover:border-primary-600 rounded-xl px-3 py-2">{x}</button>
            ))}
          </div>
        )}
        {bubbles.map((b, i) => (
          <div key={i} className={`text-sm leading-relaxed rounded-xl px-3 py-2 max-w-[92%] w-fit whitespace-pre-wrap break-words ${
            b.role === 'user' ? 'bg-primary-600 text-white ml-auto' : b.role === 'done' ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : b.role === 'error' ? 'bg-rose-50 border border-rose-200 text-rose-800' : 'bg-white border border-slate-200 text-slate-700'
          }`}>{b.text}</div>
        ))}
        {askDefects && !busy && (
          <button type="button" onClick={() => send('No defects. Clear them.')} className="cursor-pointer text-sm font-bold text-emerald-700 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-xl px-3 py-2">No defects, clear</button>
        )}

        {card && (
          <div ref={cardTop} className="bg-white border-2 border-amber-300 rounded-xl p-3 space-y-3" data-testid="assistant-card">
            <p className="text-sm font-bold text-slate-800">Check and approve: {card.length} change{card.length === 1 ? '' : 's'}</p>
            <div className="space-y-3">
              {GROUPS.filter((g) => card.some((a) => a.type === g.type)).map((g) => {
                const rows = card.filter((a) => a.type === g.type);
                return (
                  <div key={g.type}>
                    <p className={`text-xs font-bold ${g.tone}`}>{g.title} ({rows.length})</p>
                    {rows.map((a) => (
                      <div key={a.key} className="flex items-start gap-2 py-1.5 border-b border-slate-100 last:border-0">
                        <div className="flex-1 min-w-0 text-xs text-slate-600">
                          <p><strong className="text-slate-800">{a.poolNo}</strong> · {a.projectName} · {a.stageName}</p>
                          {a.defectType && <p>{a.type === 'reject' ? 'Also logs defect: ' : ''}{a.defectType} ({a.severity}{a.defectOnHold ? ', on hold' : ''})</p>}
                          {a.text && <p className="break-words">“{a.text}”</p>}
                          {a.warning && <p className="font-bold text-amber-700">Warning: {a.warning}</p>}
                        </div>
                        <button type="button" onClick={() => removeRow(a.key)} disabled={!!busy} aria-label={`Remove ${a.poolNo} from the list`} title="Remove from the list" className="cursor-pointer p-1 text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
            {cardTemplates.map((t) => (
              <div key={t.stageId} className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                <p className="text-xs font-bold text-slate-700">{card.find((a) => a.stageId === t.stageId)?.stageName} checklist</p>
                <ul className="text-xs text-slate-600 list-disc pl-4">{t.items.map((i) => <li key={i.id}>{i.label}{i.required ? '' : ' (optional)'}</li>)}</ul>
                <label className="flex items-start gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input type="checkbox" className="mt-0.5 accent-emerald-600" checked={!!checked[t.stageId]} onChange={(e) => setChecked((c) => ({ ...c, [t.stageId]: e.target.checked }))} />
                  I checked every pool and all items passed
                </label>
                <p className="text-xs text-slate-500">If an item failed on a pool, remove that pool here and decide it in the QC queue.</p>
              </div>
            ))}
            <div className="flex gap-2">
              <button type="button" onClick={cancel} disabled={!!busy} className="cursor-pointer flex-1 border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-sm font-bold py-2 rounded-lg">Cancel</button>
              <button type="button" onClick={approve} disabled={!!busy || checklistMissing} className="cursor-pointer flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-bold py-2 rounded-lg">Approve {card.length}</button>
            </div>
          </div>
        )}
        {busy && <p role="status" className="text-xs text-slate-500">{busy}</p>}
        {voice.isListening && <p role="status" className="text-xs text-primary-700">Listening{voice.interimTranscript ? `: ${voice.interimTranscript}` : '…'}</p>}
        {voice.error && <p className="text-xs text-rose-600">{voice.error}</p>}
        <div ref={bottom} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="p-2.5 border-t border-slate-200 flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type your message" aria-label="Message" maxLength={2000} className="flex-1 min-w-0 text-sm bg-white text-slate-800 border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary-600" />
        {voice.isSupported && (
          <button type="button" onClick={voice.toggle} disabled={!!busy} aria-label={voice.isListening ? 'Stop listening' : 'Speak'} title={voice.isListening ? 'Stop listening' : 'Speak'} className={`cursor-pointer px-3 rounded-lg text-white disabled:opacity-40 ${voice.isListening ? 'bg-rose-600' : 'bg-slate-500 hover:bg-slate-600'}`}>
            {voice.isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}
        <button type="submit" disabled={!!busy || !input.trim()} aria-label="Send" title="Send" className="cursor-pointer px-3 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-40 text-white"><Send className="h-4 w-4" /></button>
      </form>
    </section>
  );
};
