// Page frame for the HR portals: grouped side menu + page header.
// Only layout lives here. Which screen is shown, what it does and who may see it
// stay in HRPortal.tsx. To add a screen: put it in HR_NAV (group, label, description).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Users, Clock, DollarSign, CalendarOff, AlertTriangle, BarChart2, FileText, ShieldAlert, Stethoscope,
  KeyRound, ShoppingCart, LayoutDashboard, UserSquare2, FolderOpen, Gavel, Inbox, HardHat, Star, Mail,
  History, UserPlus, Calculator, Megaphone, Car, FileSpreadsheet, ClipboardCheck, Table2, ListChecks,
  CalendarDays, CalendarRange, BellRing, Banknote, Wallet, ChevronDown, Search, PanelLeftClose, PanelLeftOpen, UserCog, ArrowLeft,
} from 'lucide-react';
import './hrShell.css';

export interface HRNavItem { id: string; label: string; icon: React.ElementType; desc: string }
export interface HRNavGroup { id: string; label: string; items: HRNavItem[] }

export const HR_NAV: HRNavGroup[] = [
  { id: 'overview', label: 'Overview', items: [
    { id: 'hrdash', label: 'Dashboard', icon: LayoutDashboard, desc: 'Workforce today and everything that needs action.' },
    { id: 'followup', label: 'Follow up', icon: ListChecks, desc: 'Not back from leave, absent for days, missing punches and leave to approve.' },
    { id: 'requests', label: 'Requests', icon: Inbox, desc: 'Advances, loans, overtime and certificate requests waiting for a decision.' },
    { id: 'reminders', label: 'Expiry Reminders', icon: BellRing, desc: 'Automatic e-mails before passports, visas and cards expire.' },
  ] },
  { id: 'people', label: 'People', items: [
    { id: 'directory', label: 'Employees', icon: Users, desc: 'All employees: add, edit, search and export.' },
    { id: 'emp360', label: 'Employee file', icon: UserSquare2, desc: 'The complete file of one employee on one page.' },
    { id: 'docs', label: 'Documents', icon: FolderOpen, desc: 'Scans, numbers and expiry dates of employee documents.' },
    { id: 'passports', label: 'Passports', icon: FileText, desc: 'Passport details, issue and expiry dates.' },
    { id: 'recruit', label: 'Recruitment', icon: UserPlus, desc: 'Vacancies and candidates.' },
    { id: 'letters', label: 'Letters', icon: Mail, desc: 'Offers, certificates and other official letters.' },
    { id: 'settle', label: 'Final Settlement', icon: Calculator, desc: 'End-of-service calculation for leaving employees.' },
  ] },
  { id: 'time', label: 'Time & Leave', items: [
    { id: 'attendance', label: 'Attendance', icon: Clock, desc: 'Badge punches, absences, reports and site deployment.' },
    { id: 'leave', label: 'Leave', icon: CalendarOff, desc: 'Leave requests and approvals.' },
    { id: 'leavetracker', label: 'Leave Tracker', icon: CalendarRange, desc: 'White collar and blue collar leave, filled in from the signed leave forms.' },
    { id: 'holidays', label: 'Holiday Calendar', icon: CalendarDays, desc: 'Public and company holidays used by attendance.' },
  ] },
  { id: 'pay', label: 'Payroll & Finance', items: [
    { id: 'payroll', label: 'Payroll', icon: DollarSign, desc: 'Monthly salary records.' },
    { id: 'otcalc', label: 'Overtime & Salary Sheet', icon: Clock, desc: 'Overtime hours and the monthly salary sheet.' },
    { id: 'mastersal', label: 'Master Salary Sheet', icon: FileSpreadsheet, desc: 'Upload the factory and PMO sheets, check companies and get one salary Excel.' },
    { id: 'wps', label: 'Payslips & WPS', icon: Banknote, desc: 'Payslips and the WPS salary file for the bank.' },
    { id: 'expenses', label: 'Office Expenses', icon: Wallet, desc: 'Office and pantry spending, petty cash and budgets.' },
    { id: 'purchases', label: 'Purchases', icon: ShoppingCart, desc: 'HR purchase requests, approvals and bills.' },
  ] },
  { id: 'conduct', label: 'Performance & Conduct', items: [
    { id: 'reviews', label: 'Performance', icon: Star, desc: 'Employee performance reviews.' },
    { id: 'warnings', label: 'Warnings', icon: AlertTriangle, desc: 'Warnings issued to employees.' },
    { id: 'cases', label: 'Discipline', icon: Gavel, desc: 'Disciplinary cases from report to decision.' },
    { id: 'relations', label: 'Employee Relations', icon: Megaphone, desc: 'Grievances and announcements.' },
  ] },
  { id: 'safety', label: 'Health & Safety', items: [
    { id: 'safety', label: 'Safety & Training', icon: HardHat, desc: 'Training certificates, PPE and accident follow-up.' },
    { id: 'accidents', label: 'Accidents', icon: ShieldAlert, desc: 'Accident reports and their status.' },
    { id: 'medical', label: 'Medical', icon: Stethoscope, desc: 'Employee medical records.' },
  ] },
  { id: 'fleet', label: 'Transport', items: [
    { id: 'fleet', label: 'Vehicles', icon: Car, desc: 'Vehicles, drivers, fuel, service and fines.' },
  ] },
  { id: 'admin', label: 'Reports & Setup', items: [
    { id: 'reports', label: 'Reports', icon: BarChart2, desc: 'HR reports for printing and export.' },
    { id: 'health', label: 'Missing information', icon: ClipboardCheck, desc: 'Missing or wrong employee information.' },
    { id: 'grid', label: 'Edit many employees', icon: Table2, desc: 'Edit many employees at once, Excel style.' },
    { id: 'import', label: 'Excel Import', icon: FileSpreadsheet, desc: 'Upload HR data, matched by badge number.' },
    { id: 'accounts', label: 'Accounts', icon: KeyRound, desc: 'Login accounts and portal access.' },
    { id: 'audit', label: 'Change history', icon: History, desc: 'Who changed what, and when.' },
  ] },
];

const GROUP_KEY = 'hr_nav_open_groups';
const HIDE_KEY = 'hr_nav_hidden';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
const readGroups = (): string[] => {
  try { const v = JSON.parse(read(GROUP_KEY) || ''); if (Array.isArray(v)) return v; } catch { /* first visit */ }
  return ['overview', 'people'];
};

interface ShellProps {
  title: string;
  active: string;
  onSelect: (id: string) => void;
  onSearch: () => void;
  employeeCount: number;
  /** Goes back to the other portals. Leave out to hide the Exit HR button. */
  onExit?: () => void;
  /** Number shown beside a menu entry, with what it counts. Zero is hidden. */
  badges?: Record<string, { n: number; what: string }>;
  /** Screens this portal does not have. They are left out of the menu. */
  hiddenTabs?: string[];
  children: React.ReactNode;
}

export const HRShell: React.FC<ShellProps> = ({ title, active, onSelect, onSearch, employeeCount, onExit, badges = {}, hiddenTabs, children }) => {
  const nav = useMemo(() => HR_NAV.map(g => ({ ...g, items: g.items.filter(i => !hiddenTabs?.includes(i.id)) })).filter(g => g.items.length > 0), [hiddenTabs]);
  const group = nav.find(g => g.items.some(i => i.id === active)) || nav[0];
  const item = group.items.find(i => i.id === active) || group.items[0];
  const [open, setOpen] = useState<string[]>(readGroups);
  const [hidden, setHidden] = useState(() => read(HIDE_KEY) === '1');

  // Always show where you are, also when a dashboard link or Ctrl+K brought you here.
  useEffect(() => { setOpen(o => (o.includes(group.id) ? o : [...o, group.id])); }, [group.id]);
  useEffect(() => { write(GROUP_KEY, JSON.stringify(open)); }, [open]);

  // Keep the current entry visible in the menu (scrolls the menu only, never the page).
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const menu = navRef.current; const el = menu?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!menu || !el) return;
    const n = menu.getBoundingClientRect(); const e = el.getBoundingClientRect();
    if (e.top < n.top) menu.scrollTop -= n.top - e.top + 8;
    else if (e.bottom > n.bottom) menu.scrollTop += e.bottom - n.bottom + 8;
  }, [active, open, hidden]);

  const groupBadge = useMemo(
    () => new Map(nav.map(g => [g.id, g.items.reduce((s, i) => s + (badges[i.id]?.n || 0), 0)])),
    [badges, nav],
  );
  const toggleGroup = (id: string) => setOpen(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]));
  const toggleHidden = () => setHidden(h => { write(HIDE_KEY, h ? '0' : '1'); return !h; });
  const go = (id: string) => { onSelect(id); if (id !== active) window.scrollTo({ top: 0 }); };

  return (
    <div className="erp-ui hr-ui flex flex-col lg:flex-row gap-4 items-start">
      {!hidden && (
        <aside className="hr-side hidden lg:flex flex-col w-60 shrink-0 bg-white border border-slate-200 rounded-xl">
          <div className="flex items-center gap-2.5 px-3 py-3 border-b border-slate-200">
            <div className="h-9 w-9 rounded-lg bg-primary-600 text-white flex items-center justify-center shrink-0"><UserCog className="h-4 w-4" /></div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="text-sm font-bold text-slate-900 truncate">{title}</div>
              <div className="text-[11px] text-slate-500">{employeeCount} employees</div>
            </div>
            <button type="button" onClick={toggleHidden} title="Hide menu" aria-label="Hide HR menu" className="p-1.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"><PanelLeftClose className="h-4 w-4" /></button>
          </div>
          {onExit && <div className="px-3 py-2 border-b border-slate-200"><button type="button" onClick={onExit} data-testid="hr-exit" className="w-full flex items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg"><ArrowLeft className="h-3.5 w-3.5" />Exit HR</button></div>}
          <nav ref={navRef} aria-label="HR menu" className="hr-side-scroll flex-1 min-h-0 overflow-y-auto py-2">
            {nav.map(g => {
              const isOpen = open.includes(g.id);
              const n = groupBadge.get(g.id) || 0;
              return (
                <div key={g.id} className="mb-0.5">
                  <button type="button" onClick={() => toggleGroup(g.id)} aria-expanded={isOpen} className="hr-group">
                    <span className="flex-1 text-left">{g.label}</span>
                    {!isOpen && n > 0 && <span className="hr-count">{n}</span>}
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                  </button>
                  {isOpen && g.items.map(i => (
                    <button key={i.id} type="button" onClick={() => go(i.id)} data-testid={`hr-nav-${i.id}`}
                      aria-current={i.id === active ? 'page' : undefined} className="hr-item">
                      <i.icon className="h-4 w-4 shrink-0" />
                      <span className="flex-1 text-left truncate">{i.label}</span>
                      {(badges[i.id]?.n || 0) > 0 && <span className="hr-count" title={badges[i.id].what}>{badges[i.id].n}</span>}
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>
        </aside>
      )}

      <section className="flex-1 min-w-0 w-full space-y-4">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 pb-3">
          {hidden && (
            <button type="button" onClick={toggleHidden} title="Show menu" aria-label="Show HR menu" className="hidden lg:inline-flex p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"><PanelLeftOpen className="h-4 w-4" /></button>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-slate-500">{title} <span aria-hidden="true">/</span> {group.label}</div>
            <h1 className="text-slate-900">{item.label}</h1>
            <p className="hidden sm:block text-xs text-slate-500">{item.desc}</p>
          </div>
          {onExit && <button type="button" onClick={onExit} data-testid="hr-exit" className={`${hidden ? 'flex' : 'flex lg:hidden'} items-center justify-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg`}><ArrowLeft className="h-3.5 w-3.5" />Exit HR</button>}
          <button type="button" onClick={onSearch} className="flex items-center gap-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold px-3 py-2 rounded-lg">
            <Search className="h-3.5 w-3.5" /><span className="hidden sm:inline">Search employee or screen</span><span className="sm:hidden">Search</span>
            <kbd className="hidden sm:inline text-[10px] font-semibold border border-slate-200 rounded px-1">Ctrl K</kbd>
          </button>
          {/* Phones, tablets, or when the side menu is hidden: one drop-down with the same groups. */}
          <select value={active} onChange={e => go(e.target.value)} aria-label="Go to HR screen"
            className={`${hidden ? 'lg:w-56' : 'lg:hidden'} w-full border border-slate-200 bg-white rounded-lg px-3 py-2 text-sm font-semibold text-slate-800`}>
            {nav.map(g => (
              <optgroup key={g.id} label={g.label}>
                {g.items.map(i => <option key={i.id} value={i.id}>{i.label}{badges[i.id]?.n ? ` (${badges[i.id].n})` : ''}</option>)}
              </optgroup>
            ))}
          </select>
        </header>
        {children}
      </section>
    </div>
  );
};
