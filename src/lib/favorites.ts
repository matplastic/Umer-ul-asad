import { useCallback, useEffect, useRef, useState } from 'react';
import type { ViewRole } from '../types';
import { fetchMyFavorites, saveMyFavorites } from './authClient';

/**
 * Favourite buttons ("pins")
 * ----------------------------------------------------------------------------
 * Every portal (sidebar entry) has its own inner buttons/tabs. This module lets
 * a user pin any of those inner buttons from ANY portal they are allowed into,
 * and shows them together in one bar (see components/FavoritesBar.tsx).
 *
 * Access rule: pins are only ever shown/usable for portals that are in the
 * account's getAllowedRoles() list. If an admin later removes a portal from an
 * account, its pins silently disappear (they are kept, not deleted, so they
 * come back if access is restored).
 *
 * To make a NEW inner button pinnable: add it to FAV_REGISTRY below.
 * To make a NEW portal pinnable: add it to FAV_REGISTRY and call
 * useFavoriteNav(...) inside that portal (see ReportsAndAnalytics for a
 * 3-line example).
 */

export interface FavTabDef { id: string; label: string }
export interface FavPortalDef { label: string; tabs: FavTabDef[] }

export const FAV_REGISTRY: Partial<Record<ViewRole, FavPortalDef>> = {
  management: {
    label: 'Management',
    tabs: [
      { id: 'analytics', label: 'Summary' },
      { id: 'projects_portal', label: 'Projects' },
      { id: 'pools', label: 'Pools' },
      { id: 'shop_floor', label: 'Shop floor' },
      { id: 'teams', label: 'Teams' },
      { id: 'employee_portal', label: 'Employees' },
      { id: 'release_log', label: 'Pools sent to factory' },
      { id: 'rejection_log', label: 'Rejected pools' },
      { id: 'scrap', label: 'Scrap' },
      { id: 'delivery', label: 'Pool delivery' },
      { id: 'site_deliveries', label: 'Site deliveries' },
      { id: 'warehouse', label: 'Warehouse' },
      { id: 'daily_progress', label: 'Daily progress' },
      { id: 'daily_production', label: 'Daily production' },
      { id: 'project_progress', label: 'Project progress' },
      { id: 'stage_reports', label: 'Stage lists' },
      { id: 'stage_timeline', label: 'Stage times' },
      { id: 'team_performance', label: 'Team results' },
      { id: 'team_search', label: 'Find a team' },
      { id: 'pool_editor', label: 'Edit a pool' },
      { id: 'workspace_setup', label: 'Names and teams' },
      { id: 'audit_logs', label: 'History' },
      { id: 'google_drive', label: 'Backups' },
      { id: 'terminal_settings', label: 'Devices and reset' },
      { id: 'online_users', label: 'Online now' },
    ],
  },
  planning_department: {
    label: 'Planning',
    tabs: [
      { id: 'dashboard', label: 'Dashboard' }, { id: 'all_projects_portal', label: 'Projects' },
      { id: 'monthly_targets', label: 'Monthly targets' }, { id: 'registry', label: 'Pool register' },
      { id: 'quick_launch', label: 'Add pools' }, { id: 'direct_stage_portal', label: 'Change stage' },
      { id: 'roles', label: 'Inspectors and engineers' }, { id: 'pool_manager', label: 'Delete pools' },
    ],
  },
  quality_inspector: {
    label: 'Quality',
    tabs: [
      { id: 'queue', label: 'Pools to check' }, { id: 'incoming_qc', label: 'Incoming material' },
      { id: 'daily_report', label: 'Daily defects' }, { id: 'hold_pool', label: 'Pools on hold' },
      { id: 'spc', label: 'Quality numbers' },
    ],
  },
  store: {
    label: 'Store',
    tabs: [
      { id: 'inventory', label: 'Inventory' },
      { id: 'key', label: 'Key materials' },
      { id: 'requests', label: 'Requests' },
      { id: 'incoming', label: 'Incoming' },
      { id: 'reorder', label: 'Reorder' },
      { id: 'quality', label: 'Quality check' },
      { id: 'assets', label: 'Company assets' },
      { id: 'bom', label: 'Materials per pool' },
      { id: 'reports', label: 'Materials used' },
      { id: 'ledger', label: 'Stock history' },
      { id: 'traceability', label: 'Delivery history' },
      { id: 'suppliers', label: 'Suppliers' },
    ],
  },
  section_supervisor: {
    label: 'Section Supervisor',
    tabs: [
      { id: 'consumption', label: 'Materials used' }, { id: 'production', label: 'Add production' },
      { id: 'request', label: 'Ask for material' }, { id: 'purchases', label: 'Purchases' },
      { id: 'history', label: 'Today and plan' }, { id: 'scrap', label: 'Scrap' },
    ],
  },
  factory_supervisor: {
    label: 'Factory Supervisor',
    tabs: [
      { id: 'monitor', label: 'Shop floor' }, { id: 'supervisor', label: 'Materials and production' },
      { id: 'tv', label: 'Section TV' }, { id: 'pool_register', label: 'Pools' },
      { id: 'rejection_log', label: 'Rejected pools' }, { id: 'scrap', label: 'Scrap' },
    ],
  },
  reports_analytics: {
    label: 'Reports & Analytics',
    tabs: [
      { id: 'charts', label: 'Charts' }, { id: 'all', label: 'All reports' }, { id: 'purchases', label: 'Purchase requests' },
      { id: 'analytics', label: 'Live numbers' }, { id: 'reports', label: 'PDF reports' },
      { id: 'exports', label: 'Excel files' },
    ],
  },
  hr_portal: {
    label: 'HR Executive',
    tabs: [
      { id: 'hrdash', label: 'Dashboard' }, { id: 'emp360', label: 'Employee file' },
      { id: 'docs', label: 'Documents' }, { id: 'cases', label: 'Discipline' },
      { id: 'requests', label: 'Requests' }, { id: 'safety', label: 'Safety & Training' },
      { id: 'reviews', label: 'Performance' }, { id: 'health', label: 'Missing information' },
      { id: 'grid', label: 'Edit many employees' }, { id: 'import', label: 'Excel Import' },
      { id: 'fleet', label: 'Vehicles' }, { id: 'recruit', label: 'Recruitment' },
      { id: 'relations', label: 'Employee Relations' }, { id: 'settle', label: 'Final Settlement' },
      { id: 'letters', label: 'Letters' }, { id: 'audit', label: 'Change history' },
      { id: 'otcalc', label: 'Overtime & Salary Sheet' }, { id: 'wps', label: 'Payslips & WPS' },
      { id: 'expenses', label: 'Office Expenses' }, { id: 'followup', label: 'Follow up' },
      { id: 'holidays', label: 'Holiday Calendar' }, { id: 'reminders', label: 'Expiry Reminders' },
      { id: 'directory', label: 'Employees' }, { id: 'passports', label: 'Passports' },
      { id: 'attendance', label: 'Attendance' }, { id: 'payroll', label: 'Payroll' },
      { id: 'leave', label: 'Leave' }, { id: 'leavetracker', label: 'Leave Tracker' }, { id: 'warnings', label: 'Warnings' },
      { id: 'accidents', label: 'Accidents' }, { id: 'medical', label: 'Medical' },
      { id: 'purchases', label: 'Purchases' }, { id: 'reports', label: 'Reports' },
      { id: 'accounts', label: 'Accounts' },
    ],
  },
  hr_admin: {
    label: 'HR Administration',
    tabs: [
      { id: 'followup', label: 'Follow up' }, { id: 'directory', label: 'Employees' }, { id: 'attendance', label: 'Attendance' },
      { id: 'leave', label: 'Leave' }, { id: 'leavetracker', label: 'Leave Tracker' }, { id: 'warnings', label: 'Warnings' },
      { id: 'accidents', label: 'Accidents' }, { id: 'medical', label: 'Medical' },
    ],
  },
};

export const favKey = (role: ViewRole, tabId: string) => `${role}:${tabId}`;

export function resolveFav(key: string): { role: ViewRole; tabId: string; portal: string; label: string } | null {
  const i = key.indexOf(':');
  if (i < 0) return null;
  const role = key.slice(0, i) as ViewRole;
  const tabId = key.slice(i + 1);
  const def = FAV_REGISTRY[role];
  const tab = def?.tabs.find(t => t.id === tabId);
  if (!def || !tab) return null; // stale pin (button was removed from the app)
  return { role, tabId, portal: def.label, label: tab.label };
}

// ─── Per-user storage + cross-device sync ────────────────────────────────────
// Source of truth: the user's own account on the server (auth-admin function),
// so pins follow the login to every phone / PC. localStorage is only a fast
// local copy so the bar shows instantly and still works if the network drops.
const storageKey = (userId: string) => `mat_erp_favs_v1_${userId}`;
const MAX_FAVS = 30;
const SAVE_DELAY_MS = 600;
const REFRESH_EVERY_MS = 2 * 60 * 1000;

export type FavSyncState = 'loading' | 'synced' | 'saving' | 'offline';

function readLocal(userId: string | undefined): string[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function writeLocal(userId: string | undefined, list: string[]) {
  if (!userId) return;
  try { localStorage.setItem(storageKey(userId), JSON.stringify(list)); } catch { /* storage blocked */ }
}

export function useFavorites(userId: string | undefined) {
  const [favs, setFavs] = useState<string[]>(() => readLocal(userId));
  const [sync, setSync] = useState<FavSyncState>('loading');
  const latest = useRef<string[]>(favs);          // newest list, even before React re-renders
  const dirty = useRef(false);                    // local change not yet confirmed by the server
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const apply = useCallback((list: string[]) => {
    latest.current = list;
    setFavs(list);
    writeLocal(userId, list);
  }, [userId]);

  const flush = useCallback(async () => {
    if (!userId) return;
    setSync('saving');
    const sending = latest.current;
    try {
      await saveMyFavorites(sending);
      if (!alive.current) return;
      // Only mark clean if nothing changed again while the request was in flight.
      if (latest.current === sending) { dirty.current = false; setSync('synced'); }
      else { schedule(); }
    } catch {
      if (alive.current) setSync('offline');      // kept locally; retried on next change / refresh
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void flush(); }, SAVE_DELAY_MS);
  }, [flush]);

  // Pull from the server. If the server has nothing yet but this device does
  // (pins made before sync existed), upload them once so nothing is lost.
  const pull = useCallback(async () => {
    if (!userId || dirty.current) return;          // never overwrite an unsent change
    try {
      const remote = await fetchMyFavorites();
      if (!alive.current || dirty.current) return;
      if (remote === null) {
        const local = readLocal(userId);
        if (local.length) { apply(local); dirty.current = true; await flush(); }
        else setSync('synced');
      } else {
        if (JSON.stringify(remote) !== JSON.stringify(latest.current)) apply(remote);
        setSync('synced');
      }
    } catch {
      if (alive.current) setSync('offline');
    }
  }, [userId, apply, flush]);

  useEffect(() => {
    alive.current = true;
    const local = readLocal(userId);
    latest.current = local; setFavs(local); dirty.current = false; setSync('loading');
    void pull();

    const onVisible = () => { if (document.visibilityState === 'visible') void pull(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    const iv = setInterval(() => { void pull(); }, REFRESH_EVERY_MS);
    return () => {
      alive.current = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      clearInterval(iv);
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      if (dirty.current) void saveMyFavorites(latest.current).catch(() => { /* retried next login */ });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const commit = useCallback((next: string[]) => {
    dirty.current = true;
    apply(next);
    schedule();
  }, [apply, schedule]);

  const toggle = useCallback((key: string) => {
    const cur = latest.current;
    commit(cur.includes(key) ? cur.filter(k => k !== key) : [...cur, key].slice(0, MAX_FAVS));
  }, [commit]);

  const move = useCallback((key: string, dir: -1 | 1) => {
    const cur = [...latest.current];
    const i = cur.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    commit(cur);
  }, [commit]);

  return { favs, toggle, move, sync };
}

// ─── Navigation bus ──────────────────────────────────────────────────────────
// Clicking a favourite = switch portal + ask that portal to open an inner tab.
// The portal may not be mounted yet, so the request waits here until it is.
interface Target { role: ViewRole; tabId: string }
let pending: Target | null = null;
const requestListeners = new Set<() => void>();

export function requestFavoriteTab(role: ViewRole, tabId: string) {
  pending = { role, tabId };
  requestListeners.forEach(l => l());
}

// What the user is looking at right now (so the bar can offer "pin this page").
let current: Target | null = null;
const currentListeners = new Set<() => void>();

export function useCurrentFavTarget(): Target | null {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force(n => n + 1);
    currentListeners.add(l);
    return () => { currentListeners.delete(l); };
  }, []);
  return current;
}

/**
 * Call once inside a portal that owns inner tabs.
 *   useFavoriteNav('store', activeTab, setActiveTab);
 * It (1) opens a requested tab when the portal mounts or is already open, and
 * (2) reports the open tab so it can be pinned from the bar.
 */
export function useFavoriteNav(role: ViewRole, activeTab: string, setActiveTab: (id: any) => void) {
  useEffect(() => {
    const valid = new Set((FAV_REGISTRY[role]?.tabs ?? []).map(t => t.id));
    const apply = () => {
      if (pending && pending.role === role) {
        const t = pending.tabId;
        pending = null;
        if (valid.has(t)) setActiveTab(t);
      }
    };
    apply(); // request made before this portal mounted
    requestListeners.add(apply);
    return () => { requestListeners.delete(apply); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  useEffect(() => {
    current = { role, tabId: activeTab };
    currentListeners.forEach(l => l());
  }, [role, activeTab]);

  useEffect(() => () => {
    if (current?.role === role) { current = null; currentListeners.forEach(l => l()); }
  }, [role]);
}
