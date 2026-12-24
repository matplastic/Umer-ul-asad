import { RefreshCw } from 'lucide-react';
import { PageTabs } from './ui/PageTabs';

const sections: { label: string; tabs: [string, string][] }[] = [
  { label: 'Overview', tabs: [
    ['analytics', 'Summary'],
    ['projects_portal', 'Projects'],
    ['pools', 'Pools'],
  ] },
  { label: 'Factory', tabs: [
    ['shop_floor', 'Shop floor'],
    ['teams', 'Teams'],
    ['employee_portal', 'Employees'],
    ['release_log', 'Pools sent to factory'],
    ['rejection_log', 'Rejected pools'],
    ['scrap', 'Scrap'],
  ] },
  { label: 'Delivery', tabs: [
    ['delivery', 'Pool delivery'],
    ['site_deliveries', 'Site deliveries'],
    ['warehouse', 'Warehouse'],
  ] },
  { label: 'Reports', tabs: [
    ['daily_progress', 'Daily progress'],
    ['daily_production', 'Daily production'],
    ['project_progress', 'Project progress'],
    ['stage_reports', 'Stage lists'],
    ['stage_timeline', 'Stage times'],
    ['team_performance', 'Team results'],
    ['team_search', 'Find a team'],
  ] },
  { label: 'Settings', tabs: [
    ['pool_editor', 'Edit a pool'],
    ['workspace_setup', 'Names and teams'],
    ['audit_logs', 'History'],
    ['google_drive', 'Backups'],
    ['terminal_settings', 'Devices and reset'],
    ['online_users', 'Online now'],
  ] },
];

interface MgmtTabBarProps {
  activeTab: string;
  onChange: (id: string) => void;
  onRefresh?: () => void;
  isSyncing?: boolean;
  lastSyncTime?: string | null;
}

export default function MgmtTabBar({ activeTab, onChange, onRefresh, isSyncing = false, lastSyncTime }: MgmtTabBarProps) {
  const activeSection = sections.find(section => section.tabs.some(([id]) => id === activeTab)) ?? sections[0];

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 pt-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <div className="flex flex-wrap rounded-lg bg-slate-100 p-1">
          {sections.map(section => (
            <button
              key={section.label}
              type="button"
              aria-pressed={section === activeSection}
              onClick={() => onChange(section.tabs[0][0])}
              className={`rounded-md px-1.5 sm:px-4 py-1.5 text-sm font-semibold cursor-pointer transition-colors ${section === activeSection ? 'bg-primary-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {section.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3">
          {lastSyncTime && <span className="hidden sm:inline text-xs text-slate-500">Updated {lastSyncTime}</span>}
          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={isSyncing} aria-label="Refresh" className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isSyncing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </div>

      <PageTabs
        label={`${activeSection.label} pages`}
        tabs={activeSection.tabs.map(([id, label]) => ({ id, label }))}
        active={activeTab}
        onChange={onChange}
      />
    </div>
  );
}
