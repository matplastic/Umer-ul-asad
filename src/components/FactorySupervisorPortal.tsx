import { PageTabs } from './ui/PageTabs';
import React, { useState, useEffect } from 'react';
import type { MosaicSectionKey } from '../types';
import { useFavoriteNav } from '../lib/favorites';
import { Pool, StageId, Team, ActivityLog, PlannedPool } from '../types';
import { STAGES } from '../data/mockData';
import { StageDashboard } from './StageDashboard';
import { SupervisorPortal } from './SupervisorPortal';
import { SectionDashboardTV } from './SectionDashboardTV';
import { PoolRegisterView } from './PoolRegisterView';
import { RejectionLogView } from './RejectionLogView';
import type { QCDefect } from './QCDefectPanel';
import { useTabReset } from '../hooks/useTabReset';
import ScrapManagement from './ScrapManagement';

// Factory Supervisor Portal
// ──────────────────────────────────────────────────────────────────────────
// One shared portal for whoever oversees the whole factory floor (as opposed
// to Section Supervisor, who's scoped to one section). Bundles three views
// that used to live in separate roles into tabs so the same person can flip
// between them without switching accounts:
//   1. Stage Floor Monitor — same read-only/act-as-any-team view Management
//      already has in Teams Allocation → Shop Floor Monitor.
//   2. Section Supervisor Portal — log consumption/production, request
//      materials, same component supervisors use.
//   3. Section TV — the big-board live status view per section.

interface FactorySupervisorPortalProps {
  currentUserName: string;
  pools: Pool[];
  teams: Team[];
  logs: ActivityLog[];
  plannedPools?: PlannedPool[];
  googleUser?: any;
  onGoogleSignIn?: () => void;
  onClaimPool: (poolId: string, teamId: string, stageId: StageId) => void;
  onStartStage: (poolId: string, stageId: StageId) => void;
  onFinishStage: (poolId: string, stageId: StageId) => void;
  onQuickBatchComplete?: (poolIds: string[], stageId: StageId, teamId: string) => void;
  onMosaicSectionAction?: (action: 'claim' | 'done' | 'release' | 'reopen', items: { poolId: string; section: MosaicSectionKey }[], teamId: string) => void;
  onMosaicSendToQC?: (poolIds: string[], teamId: string) => void;
  onSkipOrCarryOnSite?: (poolId: string, stageId: StageId, option: 'SKIPPED' | 'CARRIED_ON_SITE', operatorName: string) => void;
  onRequestUndoClaim?: (poolId: string, stageId: StageId, teamName: string, reason: string) => void;
  onRefresh?: () => void;
  isSyncing?: boolean;
  qcDefects?: QCDefect[];
  /** Shows a "Switch User" button — used on a shared shop-floor computer. */
  onSwitchUser?: () => void;
}

type FactorySupervisorTab = 'monitor' | 'supervisor' | 'tv' | 'pool_register' | 'rejection_log' | 'scrap';

export const FactorySupervisorPortal: React.FC<FactorySupervisorPortalProps> = ({
  currentUserName,
  pools,
  teams,
  logs,
  plannedPools = [],
  googleUser,
  onGoogleSignIn,
  onClaimPool,
  onStartStage,
  onFinishStage,
  onQuickBatchComplete,
  onMosaicSectionAction,
  onMosaicSendToQC,
  onSkipOrCarryOnSite,
  onRequestUndoClaim,
  onRefresh,
  isSyncing,
  qcDefects = [],
  onSwitchUser,
}) => {
  const [activeTab, setActiveTab] = useState<FactorySupervisorTab>('monitor');
  useFavoriteNav('factory_supervisor', activeTab, setActiveTab);
  const { select: selectTab, resetKey: tabResetKey } = useTabReset(activeTab, setActiveTab);

  // Stage Floor Monitor — pick a section + team to view/act as, same pattern
  // as Management's Shop Floor Monitor tab.
  const [monitorStageId, setMonitorStageId] = useState<StageId>(STAGES[0].id);
  const [monitorTeamId, setMonitorTeamId] = useState<string>('');
  const monitorStageTeams = teams.filter(t => t.stageId === monitorStageId);
  const monitorStageInfo = STAGES.find(s => s.id === monitorStageId) || STAGES[0];

  useEffect(() => {
    if (!monitorStageTeams.some(t => t.id === monitorTeamId)) {
      setMonitorTeamId(monitorStageTeams[0]?.id || '');
    }
  }, [monitorStageId, teams]);

  const projectNames = Array.from(new Set([...pools, ...plannedPools].map(p => p.projectName).filter(Boolean)));
  const poolTypesByProject = [...pools, ...plannedPools].reduce((acc: Record<string, string[]>, p) => {
    if (!p.projectName || !p.poolType) return acc;
    if (!acc[p.projectName]) acc[p.projectName] = [];
    if (!acc[p.projectName].includes(p.poolType)) acc[p.projectName].push(p.poolType);
    return acc;
  }, {});

  return (
    <div className="space-y-4 animate-fadeIn">
      <div className="bg-white rounded-xl border border-slate-200 px-4 sm:px-5 pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Factory Supervisor</h1>
            <p className="text-sm text-slate-500">
              See and run every section. Signed in as <span className="font-semibold text-slate-700">{currentUserName}</span>
            </p>
          </div>
          {onSwitchUser && (
            <button
              onClick={onSwitchUser}
              data-testid="factory-supervisor-switch-user"
              className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg text-sm font-medium cursor-pointer"
            >
              Change supervisor
            </button>
          )}
        </div>
        <PageTabs
          label="Factory Supervisor pages"
          idPrefix="factory-tab"
          active={activeTab}
          onChange={id => selectTab(id as FactorySupervisorTab)}
          tabs={[
            { id: 'monitor', label: 'Shop floor' },
            { id: 'supervisor', label: 'Materials and production' },
            { id: 'tv', label: 'Section TV' },
            { id: 'pool_register', label: 'Pools' },
            { id: 'rejection_log', label: 'Rejected pools' },
            { id: 'scrap', label: 'Scrap' },
          ]}
        />
      </div>

      <React.Fragment key={tabResetKey}>
      {activeTab === 'monitor' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm font-medium text-slate-600">
              Section
              <select
                value={monitorStageId}
                onChange={(e) => setMonitorStageId(e.target.value as StageId)}
                data-testid="monitor-section"
                className="mt-1 block w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                {STAGES.map((stage, i) => (
                  <option key={stage.id} value={stage.id}>{i + 1}. {stage.name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium text-slate-600">
              Team
              <select
                value={monitorTeamId}
                onChange={(e) => setMonitorTeamId(e.target.value)}
                className="mt-1 block w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                {monitorStageTeams.map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
          </div>

          {monitorTeamId ? (
            <StageDashboard
              stage={monitorStageInfo}
              pools={pools}
              teams={teams}
              selectedTeamId={monitorTeamId}
              onClaimPool={onClaimPool}
              onStartStage={onStartStage}
              onFinishStage={onFinishStage}
              onQuickBatchComplete={onQuickBatchComplete}
              onMosaicSectionAction={onMosaicSectionAction}
              onMosaicSendToQC={onMosaicSendToQC}
              googleUser={googleUser}
              onGoogleSignIn={onGoogleSignIn || (() => {})}
              onSkipOrCarryOnSite={onSkipOrCarryOnSite}
              onRequestUndoClaim={onRequestUndoClaim}
              onRefresh={onRefresh}
              isSyncing={isSyncing}
              qcDefects={qcDefects}
            />
          ) : (
            <div className="bg-white p-8 rounded-2xl border border-slate-100 shadow-sm text-center text-xs text-slate-400">
              This section has no teams yet.
            </div>
          )}
        </div>
      )}

      {activeTab === 'supervisor' && (
        <SupervisorPortal
          currentUserName={currentUserName}
          projectNames={projectNames}
          poolTypesByProject={poolTypesByProject}
        />
      )}

      {activeTab === 'tv' && (
        <SectionDashboardTV pools={pools} teams={teams} logs={logs} />
      )}

      {activeTab === 'pool_register' && (
        <PoolRegisterView pools={pools} teams={teams} />
      )}

      {activeTab === 'rejection_log' && (
        <RejectionLogView pools={pools} teams={teams} logs={logs} />
      )}

      {activeTab === 'scrap' && (
        <ScrapManagement currentUserName={currentUserName} canManage={false} entryOnly />
      )}
      </React.Fragment>
    </div>
  );
};
