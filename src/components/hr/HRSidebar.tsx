import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronsLeft, ChevronsRight, X } from 'lucide-react';

export interface NavItem { id: string; label: string; icon: React.ReactNode; badge?: number }
export interface NavSection { id: string; label: string; icon: React.ReactNode; items: NavItem[] }

interface Props {
  sections: NavSection[];
  activeTab: string;
  onSelect: (id: string) => void;
  /** phone / small screens: the same menu as a slide-in drawer */
  mobileOpen: boolean;
  onMobileClose: () => void;
}

const KEY = 'hr-nav-collapsed';
const Badge: React.FC<{ n: number; dot?: boolean }> = ({ n, dot }) => n > 0
  ? (dot
    ? <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-amber-500" />
    : <span className="bg-amber-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full">{n}</span>)
  : null;

/** Grouped left menu: sections that open to their screens. Collapses to an icon rail; becomes a drawer on phones. */
export const HRSidebar: React.FC<Props> = ({ sections, activeTab, onSelect, mobileOpen, onMobileClose }) => {
  const activeSection = sections.find(s => s.items.some(i => i.id === activeTab))?.id;
  const [open, setOpen] = useState<Set<string>>(() => new Set(activeSection ? [activeSection] : []));
  const [collapsed, setCollapsed] = useState<boolean>(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });

  // opening a screen from elsewhere (search, a dashboard link) also opens its section
  useEffect(() => { if (activeSection) setOpen(p => p.has(activeSection) ? p : new Set(p).add(activeSection)); }, [activeSection]);
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onMobileClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onMobileClose]);

  const setCollapsedSaved = (v: boolean) => { setCollapsed(v); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  const toggleSection = (id: string) => setOpen(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const body = (rail: boolean, onPick?: () => void) => (
    <nav className="space-y-1" aria-label="HR sections">
      {sections.map(sec => {
        const single = sec.items.length === 1;
        const isActiveSec = sec.id === activeSection;
        const total = sec.items.reduce((n, i) => n + (i.badge || 0), 0);
        const expanded = open.has(sec.id);

        if (rail) {
          return (
            <button key={sec.id} title={sec.label}
              onClick={() => { if (single) { onSelect(sec.items[0].id); } else { setCollapsedSaved(false); setOpen(p => new Set(p).add(sec.id)); } }}
              className={`relative w-full flex items-center justify-center p-2.5 rounded-xl transition-colors ${isActiveSec ? 'bg-violet-100 text-violet-700' : 'text-slate-500 hover:bg-slate-100'}`}>
              {sec.icon}<Badge n={total} dot />
            </button>
          );
        }
        return (
          <div key={sec.id}>
            <button
              aria-expanded={single ? undefined : expanded}
              aria-current={single && isActiveSec ? 'page' : undefined}
              onClick={() => { if (single) { onSelect(sec.items[0].id); onPick?.(); } else toggleSection(sec.id); }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-bold transition-colors ${isActiveSec ? 'text-violet-700' : 'text-slate-700'} ${single && isActiveSec ? 'bg-violet-50' : 'hover:bg-slate-100'}`}>
              <span className={isActiveSec ? 'text-violet-600' : 'text-slate-400'}>{sec.icon}</span>
              <span className="flex-1 text-left truncate">{sec.label}</span>
              {!expanded && !single && <Badge n={total} />}
              {!single && <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${expanded ? '' : '-rotate-90'}`} />}
            </button>
            {!single && expanded && (
              <div className="ml-5 pl-3 border-l border-slate-200 mt-0.5 mb-1.5 space-y-0.5">
                {sec.items.map(it => (
                  <button key={it.id} aria-current={it.id === activeTab ? 'page' : undefined}
                    onClick={() => { onSelect(it.id); onPick?.(); }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] font-semibold transition-colors ${it.id === activeTab ? 'bg-violet-50 text-violet-700' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`}>
                    <span className="opacity-70 shrink-0">{it.icon}</span>
                    <span className="flex-1 text-left truncate">{it.label}</span>
                    <Badge n={it.badge || 0} />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      <aside aria-label="HR navigation"
        className={`hidden lg:block shrink-0 ${collapsed ? 'w-14' : 'w-64'} sticky top-4 self-start max-h-[calc(100vh-2rem)] overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-sm p-2 transition-[width] duration-150`}>
        {body(collapsed)}
        <button onClick={() => setCollapsedSaved(!collapsed)} title={collapsed ? 'Expand menu' : 'Collapse menu'}
          className="mt-2 w-full flex items-center justify-center gap-1.5 p-2 rounded-xl text-[11px] font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-slate-900/50" onClick={onMobileClose} />
          <div className="absolute left-0 top-0 bottom-0 w-72 max-w-[85vw] bg-white p-3 overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between px-2 pb-2 mb-1 border-b border-slate-100">
              <span className="text-sm font-black text-slate-800">HR menu</span>
              <button onClick={onMobileClose} aria-label="Close menu" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"><X className="h-4 w-4" /></button>
            </div>
            {body(false, onMobileClose)}
          </div>
        </div>
      )}
    </>
  );
};
