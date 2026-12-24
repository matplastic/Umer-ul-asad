import React, { useState } from 'react';
import { PageTabs } from './ui/PageTabs';
import { useFavoriteNav } from '../lib/favorites';
import { Pool, StageId, ActivityLog, IncomingMaterial, ChecklistTemplate, ChecklistResult, QcPhoto } from '../types';
import { STAGES, DUAL_STAGE_IDS, isAtDualStageGate, getDualGroupForIndex } from '../data/mockData';
import { ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Search, FileText, ClipboardList, AlertCircle, Compass, Ruler, Trash2, Filter, Camera, Image as ImageIcon, RefreshCw, Clock, PauseCircle, PackageSearch } from 'lucide-react';
import { QCDefectPanel, QCDefectBadge, QCDefect } from './QCDefectPanel';
import { DailyDefectReport } from './DailyDefectReport';
import { dbFetchIncomingMaterials, dbDecideIncomingQc, dbFetchChecklistTemplates } from '../lib/firebaseService';
import { ChecklistPanel } from './ChecklistPanel';
import { PhotoThumbs, QcPhotoInput } from './QcPhotos';
import { RejectionLogView } from './RejectionLogView';
import { photosOf } from '../lib/qcPhotos';
import { SPCDashboard } from './SPCDashboard';
import { useTabReset } from '../hooks/useTabReset';

interface UndoClaimRequest {
  id: string;
  poolId: string;
  poolNo: string;
  projectName: string;
  stageId: StageId;
  stageName: string;
  teamName: string;
  reason: string;
  requestedAt: string;
}

interface QualityInspectorProps {
  pools: Pool[];
  allTeams: any[];
  onApproveStage: (poolId: string, stageId: StageId, inspectorId: string, notes: string, picture?: string, checklistResult?: ChecklistResult, photos?: QcPhoto[]) => void;
  onRejectStage: (poolId: string, stageId: StageId, inspectorId: string, notes: string, picture?: string, photos?: QcPhoto[]) => void;
  // Undo a stage that was already Certified & Approved — sends it back to
  // rework, for when an inspector passes something by mistake.
  onUndoApproval?: (poolId: string, stageId: StageId, inspectorId: string, notes: string) => void;
  inspectors?: { id: string; name: string; title: string }[];
  // The display name of whoever is actually logged in right now. When
  // provided, the Inspector ID is auto-set to this person and the manual
  // picker is hidden — so every approval/rejection is attributed to the
  // real logged-in user, not whoever was last selected on a shared kiosk.
  currentUserName?: string;
  onDeletePool?: (poolId: string, operatorName: string) => void;
  onSkipOrCarryOnSite?: (poolId: string, stageId: StageId, option: 'SKIPPED' | 'CARRIED_ON_SITE', operatorName: string) => void;
  // Reverse a Skip For Now / Will Carry on Site mark that was tapped by mistake.
  onUndoSkipOrCarryOnSite?: (poolId: string, stageId: StageId, operatorName: string) => void;
  pendingUndoRequests?: UndoClaimRequest[];
  onApproveUndo?: (requestId: string, poolId: string, stageId: StageId, inspectorName: string) => void;
  onRejectUndo?: (requestId: string) => void;
  onRefresh?: () => void;
  isSyncing?: boolean;
  // QC Defect props
  qcDefects?: QCDefect[];
  onLogDefect?: (defect: QCDefect) => void;
  onUpdateDefectStatus?: (defectId: string, newStatus: QCDefect['status'], operatorName: string) => void;
  onCloseNcr?: (defectId: string, fields: { rootCause: string; correctiveAction: string; correctiveActionOwner: string; correctiveActionDueDate?: string }, operatorName: string) => void;
  // Daily Defect Report portal (auto-generated from logs + qcDefects)
  logs?: ActivityLog[];
  // QC Hold: lock a pool at its current stage so no team can claim it.
  onHoldPool?: (poolId: string, inspectorName: string, reason?: string) => void;
  onReleaseHold?: (poolId: string, inspectorName: string) => void;
}

export const QualityInspector: React.FC<QualityInspectorProps> = ({
  pools,
  allTeams,
  onApproveStage,
  onRejectStage,
  onUndoApproval,
  inspectors = [],
  currentUserName,
  onDeletePool,
  onSkipOrCarryOnSite,
  onUndoSkipOrCarryOnSite,
  pendingUndoRequests = [],
  onApproveUndo,
  onRejectUndo,
  onRefresh,
  isSyncing,
  qcDefects = [],
  onLogDefect,
  onUpdateDefectStatus,
  onCloseNcr,
  logs = [],
  onHoldPool,
  onReleaseHold,
}) => {
  const [activeTab, setActiveTab] = useState<'queue' | 'incoming_qc' | 'daily_report' | 'hold_pool' | 'rejections' | 'spc'>('queue');
  useFavoriteNav('quality_inspector', activeTab, setActiveTab);
  const [holdSearch, setHoldSearch] = useState('');
  const [holdReasonDraft, setHoldReasonDraft] = useState<{ [poolId: string]: string }>({});
  const [confirmHoldAction, setConfirmHoldAction] = useState<{ poolId: string; poolNo: string; type: 'HOLD' | 'RELEASE' } | null>(null);
  const heldPoolsList = pools.filter(p => p.isOnHold);
  const [selectedInspector, setSelectedInspector] = useState(currentUserName || inspectors[0]?.name || '');
  const [activePoolId, setActivePoolId] = useState<string | null>(null);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [uploadedPicture, setUploadedPicture] = useState<string | null>(null);
  // Photos still being stored: deciding now would leave them out of the record.
  const [photosSaving, setPhotosSaving] = useState(0);
  const onPhotoBusy = React.useCallback((delta: 1 | -1) => setPhotosSaving(n => n + delta), []);
  const [errorMsg, setErrorMsg] = useState('');
  const [filterMode, setFilterMode] = useState<'pending' | 'all'>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [reviewStageId, setReviewStageId] = useState<StageId | null>(null);
  const { select: selectTab, resetKey: tabResetKey } = useTabReset(activeTab, setActiveTab, () => { setActivePoolId(null); setReviewStageId(null); });
  // Confirmation popup for Skip For Now / Will Carry on Site (and for reversing
  // one), so a stray tap can never change a stage on its own.
  const [pendingDispatchAction, setPendingDispatchAction] = useState<{
    kind: 'SKIPPED' | 'CARRIED_ON_SITE' | 'REVERSE';
    poolId: string;
    poolNo: string;
    stageId: StageId;
    stageName: string;
    prevStatus?: 'SKIPPED' | 'CARRIED_ON_SITE';
  } | null>(null);
  // ---------- QC Inspection Checklists ----------
  const [checklistTemplates, setChecklistTemplates] = useState<ChecklistTemplate[]>([]);
  // itemId -> passed. Reset whenever the reviewed pool/stage changes.
  const [checklistState, setChecklistState] = useState<Record<string, boolean>>({});
  const [checklistPhotos, setChecklistPhotos] = useState<Record<string, string>>({});
  const [checklistItemNotes, setChecklistItemNotes] = useState<Record<string, string>>({});
  const [overrideReason, setOverrideReason] = useState('');

  React.useEffect(() => {
    dbFetchChecklistTemplates().then(setChecklistTemplates).catch(() => setChecklistTemplates([]));
  }, []);

  // ---------- Incoming Material QC gate ----------
  const [incomingMaterials, setIncomingMaterials] = useState<IncomingMaterial[]>([]);
  const [incomingLoading, setIncomingLoading] = useState(false);
  const [incomingError, setIncomingError] = useState('');
  const [incomingQcNotes, setIncomingQcNotes] = useState<Record<string, string>>({});
  const [incomingQcQty, setIncomingQcQty] = useState<Record<string, string>>({});

  const loadIncomingMaterials = React.useCallback(async () => {
    setIncomingLoading(true);
    setIncomingError('');
    try {
      const rows = await dbFetchIncomingMaterials();
      setIncomingMaterials(rows);
    } catch (e) {
      setIncomingError('Could not load incoming material receipts. Try Refresh.');
    } finally {
      setIncomingLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadIncomingMaterials();
  }, [loadIncomingMaterials]);

  React.useEffect(() => {
    if (activeTab === 'incoming_qc') loadIncomingMaterials();
  }, [activeTab, loadIncomingMaterials]);

  // How much of this GRN still needs a first look, and how much is parked
  // in Hold waiting to be resolved into a final passed/failed outcome.
  const qtyPendingOf = (inc: IncomingMaterial) =>
    Math.max(0, Number(inc.qty || 0) - Number(inc.qtyPassed || 0) - Number(inc.qtyFailed || 0) - Number(inc.qtyHold || 0));
  const qtyHoldOf = (inc: IncomingMaterial) => Number(inc.qtyHold || 0);

  const decideIncomingQc = async (
    inc: IncomingMaterial,
    decision: 'passed' | 'failed' | 'hold',
    sourceBucket: 'pending' | 'hold',
    decideQty: number
  ) => {
    const notes = incomingQcNotes[inc.id] || '';
    if (decision !== 'passed' && !notes.trim()) {
      if (!confirm(`You have not written a reason for ${decision === 'failed' ? 'rejecting' : 'holding'} this quantity. Continue anyway?`)) return;
    }
    if (!selectedInspector) {
      alert('Please choose the inspector first.');
      return;
    }
    if (!decideQty || decideQty <= 0) {
      alert('Please enter a quantity more than zero.');
      return;
    }
    await dbDecideIncomingQc(inc.id, decision, selectedInspector, notes || null, decideQty, sourceBucket);
    setIncomingQcNotes(p => { const n = { ...p }; delete n[inc.id]; return n; });
    setIncomingQcQty(p => { const n = { ...p }; delete n[inc.id]; return n; });
    loadIncomingMaterials();
  };

  const incomingQcPill = (status?: string) => {
    const map: Record<string, string> = {
      pending: 'bg-amber-50 text-amber-700 border-amber-200',
      partial: 'bg-sky-50 text-sky-700 border-sky-200',
      passed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      failed: 'bg-rose-50 text-rose-700 border-rose-200',
      hold: 'bg-slate-100 text-slate-600 border-slate-300',
      mixed: 'bg-violet-50 text-violet-700 border-violet-200',
    };
    const s = status || 'pending';
    const label: Record<string, string> = {
      pending: 'Pending QC', partial: 'Partially Decided', passed: 'Passed',
      failed: 'Rejected', hold: 'On Hold', mixed: 'Split Outcome',
    };
    return <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${map[s] || map.pending}`}>{label[s] || s}</span>;
  };

  // Awaiting inspector action: anything with a fresh, never-decided qty
  // (pending/partial), or qty parked in Hold waiting to be resolved.
  const pendingIncoming = incomingMaterials.filter(i => qtyPendingOf(i) > 0 || qtyHoldOf(i) > 0)
    .slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  // Fully resolved — every unit accounted for as passed/failed, nothing
  // left pending or on hold. Kept here as a read-only audit reference.
  const heldOrRejectedIncoming = incomingMaterials.filter(i => qtyPendingOf(i) === 0 && qtyHoldOf(i) === 0 && (i.qcStatus === 'failed' || i.qcStatus === 'mixed' || i.qcStatus === 'passed'))
    .slice().sort((a, b) => ((a.qcAt || '') < (b.qcAt || '') ? 1 : -1));

  React.useEffect(() => {
    // Always defer to whoever is actually logged in — this keeps the
    // Inspector ID locked to the real user even if `inspectors` reloads
    // from Firestore after this component has already mounted.
    if (currentUserName) {
      if (selectedInspector !== currentUserName) setSelectedInspector(currentUserName);
      return;
    }
    if (inspectors.length > 0 && !inspectors.some(i => i.name === selectedInspector)) {
      setSelectedInspector(inspectors[0].name);
    }
  }, [inspectors, selectedInspector, currentUserName]);

  // NOTE: reviewStageId is now set explicitly wherever activePoolId changes
  // (see the pool-list onClick handler and the auto-select effect below).
  // We intentionally do NOT force-reset it here on every activePoolId change,
  // since that used to wipe out the correct dual-gate sibling stage selection
  // right after it was set by the click handler.

  const pendingPools = pools.filter((p) => {
    if (p.currentStageIndex >= STAGES.length) return false;
    // While parked anywhere in the shared Skimmer Fitting/Lamination gate
    // range, either sibling stage can independently be waiting on QC sign-off.
    const pendingGateGroup = getDualGroupForIndex(p.currentStageIndex);
    if (pendingGateGroup) {
      return pendingGateGroup.some((id) => p.stageHistory[id]?.status === 'PENDING_INSPECTION');
    }
    const currentStageId = STAGES[p.currentStageIndex].id;
    return p.stageHistory[currentStageId]?.status === 'PENDING_INSPECTION';
  });

  const displayedPools = (filterMode === 'pending' ? pendingPools : pools).filter(p => {
    if (!searchQuery.trim()) return true;
    const matchVal = searchQuery.toLowerCase();
    return p.projectName.toLowerCase().includes(matchVal) || p.poolNo.toLowerCase().includes(matchVal);
  });

  const activeReviewPool = pools.find((p) => p.id === activePoolId);
  const activeReviewStageId = reviewStageId || (activeReviewPool && activeReviewPool.currentStageIndex < STAGES.length
    ? STAGES[activeReviewPool.currentStageIndex].id
    : null);
  const activeReviewStage = STAGES.find(s => s.id === activeReviewStageId) || null;
  const activeReviewHistory = activeReviewPool && activeReviewStage ? activeReviewPool.stageHistory[activeReviewStage.id] : null;

  // Every check of this stage that has photos, newest first. The stage itself only keeps the last
  // check, so earlier ones come from the activity log.
  const stagePhotoChecks = (() => {
    if (!activeReviewPool || !activeReviewStage) return [];
    const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
    const checks = logs
      .filter(l => l.poolId === activeReviewPool.id && l.stageId === activeReviewStage.id && (l.type === 'APPROVED' || l.type === 'REJECTED'))
      .map(l => ({ key: l.id, at: l.timestamp, title: `${l.type === 'APPROVED' ? 'Approved' : 'Rejected'} by ${l.operatorName}, ${when(l.timestamp)}`, photos: photosOf(l) }))
      .filter(c => c.photos.length > 0)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    const shown = new Set(checks.flatMap(c => c.photos.map(p => p.url)));
    const last = photosOf(activeReviewHistory).filter(p => !shown.has(p.url));
    if (last.length > 0) {
      checks.push({ key: 'last', at: '', title: ['Last check', activeReviewHistory?.inspectorId && `by ${activeReviewHistory.inspectorId}`, when(activeReviewHistory?.inspectionTime)].filter(Boolean).join(', '), photos: last });
    }
    return checks;
  })();
  const activeReviewTeam = activeReviewHistory && allTeams.find(t => t.id === activeReviewHistory.teamId);

  const isPendingInspection = activeReviewPool && activeReviewStage &&
    activeReviewPool.stageHistory[activeReviewStage.id]?.status === 'PENDING_INSPECTION';

  // Already Certified & Approved — the "undo, I passed this by mistake" case.
  const isApprovedStage = activeReviewPool && activeReviewStage &&
    activeReviewPool.stageHistory[activeReviewStage.id]?.status === 'APPROVED';

  // The active (editable-by-admin, but here just read) template for whichever
  // stage is currently under review. Stages without a template configured
  // simply skip the checklist gate — nothing blocks approval in that case,
  // so existing stages behave exactly as before until someone adds a
  // template for them.
  const activeChecklistTemplate = activeReviewStage
    ? checklistTemplates.find(t => t.stageId === activeReviewStage.id && t.active) || null
    : null;

  const requiredItemIds = activeChecklistTemplate ? activeChecklistTemplate.items.filter(i => i.required).map(i => i.id) : [];
  const allRequiredPassed = requiredItemIds.every(id => checklistState[id] === true);
  const hasFailedRequired = requiredItemIds.some(id => checklistState[id] === false);

  // Reset the checklist whenever the reviewer moves to a different pool/stage
  // — otherwise a previous pool's ticks would silently carry over.
  React.useEffect(() => {
    setChecklistState({});
    setChecklistPhotos({});
    setUploadedPicture(null);
    setChecklistItemNotes({});
    setOverrideReason('');
  }, [activePoolId, activeReviewStageId]);

  React.useEffect(() => {
    if (displayedPools.length > 0 && (!activePoolId || !pools.some(p => p.id === activePoolId))) {
      const nextPool = displayedPools[0];
      setActivePoolId(nextPool.id);
      // Same rule as the manual click handler: if this pool is parked at the
      // shared Skimmer Fitting / Lamination gate, land on whichever sibling
      // stage is actually still pending QC, not just STAGES[currentStageIndex].
      if (isAtDualStageGate(nextPool.currentStageIndex)) {
        const gateGroup = getDualGroupForIndex(nextPool.currentStageIndex) || DUAL_STAGE_IDS;
        const pendingSibling = gateGroup.find((id) => nextPool.stageHistory[id]?.status === 'PENDING_INSPECTION')
          || gateGroup.find((id) => nextPool.stageHistory[id]?.status !== 'APPROVED')
          || gateGroup[0];
        setReviewStageId(pendingSibling);
      } else {
        setReviewStageId(null);
      }
    } else if (displayedPools.length === 0) {
      setActivePoolId(null);
    }
  }, [filterMode, searchQuery, pools.length]);

  const checklistPhotoList = (): QcPhoto[] | undefined => {
    const list = (activeChecklistTemplate?.items || [])
      .filter(i => checklistState[i.id] === false && checklistPhotos[i.id])
      .map(i => ({ url: checklistPhotos[i.id], label: [i.label, checklistItemNotes[i.id]?.trim()].filter(Boolean).join(': ') }));
    return list.length > 0 ? list : undefined;
  };

  const handleApprove = () => {
    if (!activeReviewPool || !activeReviewStage) return;
    // Inspector notes are optional — checklist item notes and the override
    // reason (when a required item fails) already capture the "why".
    // Checklist gate: only applies when this stage actually has an active
    // template. A required item that failed blocks approval unless the
    // inspector supplies an override justification.
    if (activeChecklistTemplate) {
      const uncheckedRequired = requiredItemIds.filter(id => checklistState[id] === undefined);
      if (uncheckedRequired.length > 0) {
        setErrorMsg('Please mark every required checklist item as passed or failed.');
        return;
      }
      if (hasFailedRequired && !overrideReason.trim()) {
        setErrorMsg('A required item failed. Approve anyway only with an override reason.');
        return;
      }
    }
    setErrorMsg('');

    const checklistResult: ChecklistResult | undefined = activeChecklistTemplate ? {
      templateId: activeChecklistTemplate.id,
      templateName: activeChecklistTemplate.name,
      items: activeChecklistTemplate.items.map(i => ({
        itemId: i.id,
        passed: !!checklistState[i.id],
        photoUrl: checklistPhotos[i.id] || undefined,
        note: checklistItemNotes[i.id] || undefined,
      })),
      overridden: hasFailedRequired,
      overrideReason: hasFailedRequired ? overrideReason.trim() : undefined,
      completedAt: new Date().toISOString(),
    } : undefined;

    onApproveStage(activeReviewPool.id, activeReviewStage.id, selectedInspector, reviewerNotes.trim(), uploadedPicture || undefined, checklistResult, checklistPhotoList());
    setReviewerNotes('');
    setUploadedPicture(null);
    setActivePoolId(null);
  };

  const handleReject = () => {
    if (!activeReviewPool || !activeReviewStage) return;
    if (!reviewerNotes.trim()) {
      setErrorMsg('Please specify rejection reasons (needs detailed notes for the team to fix).');
      return;
    }
    setErrorMsg('');
    onRejectStage(activeReviewPool.id, activeReviewStage.id, selectedInspector, reviewerNotes.trim(), uploadedPicture || undefined, checklistPhotoList());
    setReviewerNotes('');
    setUploadedPicture(null);
    setActivePoolId(null);
  };

  const handleUndoApproval = () => {
    if (!activeReviewPool || !activeReviewStage || !onUndoApproval) return;
    if (!reviewerNotes.trim()) {
      setErrorMsg('Please explain why this approval is being undone (kept in the audit trail).');
      return;
    }
    if (!confirm(`Undo the approval for "${activeReviewStage.name}" on ${activeReviewPool.poolNo}? This sends it back to the shop floor for rework.`)) return;
    setErrorMsg('');
    onUndoApproval(activeReviewPool.id, activeReviewStage.id, selectedInspector, reviewerNotes.trim());
    setReviewerNotes('');
    setUploadedPicture(null);
    setActivePoolId(null);
  };

  return (
    <div key={tabResetKey} className="space-y-6">

      {/* ── Confirm Skip / Carry on Site / Reverse ───────────────────────────── */}
      {pendingDispatchAction && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => setPendingDispatchAction(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-3 font-sans"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className={`h-5 w-5 flex-shrink-0 ${pendingDispatchAction.kind === 'REVERSE' ? 'text-amber-600' : 'text-indigo-600'}`} />
              <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">
                {pendingDispatchAction.kind === 'REVERSE'
                  ? 'Reverse this mark?'
                  : pendingDispatchAction.kind === 'SKIPPED'
                    ? 'Skip this stage for now?'
                    : 'Carry this stage on site?'}
              </h3>
            </div>
            <p className="text-xs text-slate-600 font-medium leading-snug">
              {pendingDispatchAction.kind === 'REVERSE' ? (
                <>
                  <strong className="text-slate-800">{pendingDispatchAction.stageName}</strong> on <strong className="font-mono text-slate-800">{pendingDispatchAction.poolNo}</strong> will go back to
                  &ldquo;not started&rdquo; and become available for a team to claim again. The mark will be removed.
                </>
              ) : (
                <>
                  <strong className="text-slate-800">{pendingDispatchAction.stageName}</strong> on <strong className="font-mono text-slate-800">{pendingDispatchAction.poolNo}</strong> will be marked as{' '}
                  <strong className="text-slate-800">{pendingDispatchAction.kind === 'SKIPPED' ? 'Skipped For Now' : 'Will Carry on Site'}</strong> and the pool will move on to the next stage.
                  {' '}You can reverse this afterwards if needed.
                </>
              )}
            </p>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => setPendingDispatchAction(null)}
                className="py-2 bg-white hover:bg-slate-50 text-slate-700 font-black text-xs rounded-lg border border-slate-200 cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const a = pendingDispatchAction;
                  setPendingDispatchAction(null);
                  if (a.kind === 'REVERSE') {
                    onUndoSkipOrCarryOnSite?.(a.poolId, a.stageId, selectedInspector);
                  } else {
                    onSkipOrCarryOnSite?.(a.poolId, a.stageId, a.kind, selectedInspector);
                    setActivePoolId(null);
                  }
                }}
                className={`py-2 text-white font-black text-xs rounded-lg cursor-pointer transition-colors shadow-sm ${
                  pendingDispatchAction.kind === 'REVERSE' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {pendingDispatchAction.kind === 'REVERSE' ? 'Yes, reverse' : 'Yes, continue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Undo Claim Requests Panel ─────────────────────────────────────────── */}
      {pendingUndoRequests.length > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <span className="text-lg">⚠</span>
            <h3 className="font-black text-amber-800 text-sm uppercase tracking-wider">
              Teams asking to undo a claim ({pendingUndoRequests.length})
            </h3>
            <span className="ml-auto text-xs text-amber-600 font-semibold">
              Approve to free the pool so the right team can take it
            </span>
          </div>
          <div className="space-y-3">
            {pendingUndoRequests.map(req => (
              <div key={req.id} className="bg-white rounded-xl border border-amber-200 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-slate-800 text-sm">{req.poolNo}</span>
                    <span className="text-slate-400 text-xs">—</span>
                    <span className="text-slate-600 text-xs">{req.projectName}</span>
                    <span className="bg-amber-100 text-amber-700 text-[10px] font-bold px-2 py-0.5 rounded-full">{req.stageName}</span>
                  </div>
                  <p className="text-xs text-slate-500"><span className="font-semibold text-slate-700">Team:</span> {req.teamName}</p>
                  <p className="text-xs text-slate-500"><span className="font-semibold text-slate-700">Reason:</span> {req.reason}</p>
                  <p className="text-[10px] text-slate-400">
                    Requested: {new Date(req.requestedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => onApproveUndo && onApproveUndo(req.id, req.poolId, req.stageId as StageId, selectedInspector)}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-2 rounded-lg transition-colors">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button onClick={() => onRejectUndo && onRejectUndo(req.id)}
                    className="flex items-center gap-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold px-3 py-2 rounded-lg transition-colors">
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Title and tabs */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 sm:px-5 pt-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Quality</h2>
            <p className="text-sm text-slate-500">Check finished work, approve it or send it back.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {currentUserName ? (
              <span className="text-sm text-slate-600">Inspector: <strong className="text-slate-900">{currentUserName}</strong></span>
            ) : (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                Inspector
                <select
                  value={selectedInspector}
                  onChange={(e) => setSelectedInspector(e.target.value)}
                  className="bg-white border border-slate-200 text-sm text-slate-800 px-3 py-1.5 cursor-pointer rounded-lg"
                >
                  {inspectors.length > 0 ? (
                    inspectors.map((inspector) => (
                      <option key={inspector.id} value={inspector.name}>
                        {inspector.name} ({inspector.title})
                      </option>
                    ))
                  ) : (
                    <option value="" disabled>No inspectors yet. Add them in Planning.</option>
                  )}
                </select>
              </label>
            )}
            {onRefresh && (
              <button
                onClick={onRefresh}
                disabled={isSyncing}
                className="flex items-center gap-1.5 text-sm font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                {isSyncing ? 'Refreshing...' : 'Refresh'}
              </button>
            )}
          </div>
        </div>
        <PageTabs
          label="Quality pages"
          active={activeTab}
          onChange={id => selectTab(id as typeof activeTab)}
          tabs={[
            { id: 'queue', label: 'Pools to check', count: pendingPools.length },
            { id: 'incoming_qc', label: 'Incoming material', count: pendingIncoming.length },
            { id: 'hold_pool', label: 'Pools on hold', count: heldPoolsList.length },
            { id: 'rejections', label: 'Rejected pools' },
            { id: 'daily_report', label: 'Daily defects' },
            { id: 'spc', label: 'Quality numbers' },
          ]}
        />
      </div>

      {activeTab === 'daily_report' ? (
        <DailyDefectReport
          logs={logs}
          qcDefects={qcDefects}
          pools={pools}
        />
      ) : activeTab === 'incoming_qc' ? (
        <div className="space-y-6 font-sans">
          <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-amber-500" />
                To check ({pendingIncoming.length})
              </div>
              <button
                onClick={loadIncomingMaterials}
                disabled={incomingLoading}
                className="flex items-center gap-1.5 text-[11px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${incomingLoading ? 'animate-spin' : ''}`} />
                {incomingLoading ? 'Loading...' : 'Refresh'}
              </button>
            </div>

            {incomingError && (
              <div className="px-5 py-3 text-xs font-semibold text-rose-700 bg-rose-50 border-b border-rose-100 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> {incomingError}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                    <th className="text-left px-4 py-2 font-bold">Received</th>
                    <th className="text-left px-4 py-2 font-bold">Material</th>
                    <th className="text-right px-4 py-2 font-bold">Quantity</th>
                    <th className="text-left px-4 py-2 font-bold">Supplier</th>
                    <th className="text-left px-4 py-2 font-bold">Received By</th>
                    <th className="text-left px-4 py-2 font-bold">Decided so far</th>
                    <th className="text-left px-4 py-2 font-bold">Quantity and reason</th>
                    <th className="text-right px-4 py-2 font-bold">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingIncoming.map(inc => {
                    const pendingQty = qtyPendingOf(inc);
                    const holdQty = qtyHoldOf(inc);
                    // Decide fresh pending qty first; once that's exhausted,
                    // fall through to resolving whatever's parked in Hold.
                    const sourceBucket: 'pending' | 'hold' = pendingQty > 0 ? 'pending' : 'hold';
                    const availableQty = sourceBucket === 'pending' ? pendingQty : holdQty;
                    const draftQty = incomingQcQty[inc.id] !== undefined ? incomingQcQty[inc.id] : String(availableQty);
                    const passedSoFar = Number(inc.qtyPassed || 0);
                    const failedSoFar = Number(inc.qtyFailed || 0);
                    return (
                      <tr key={inc.id} className="border-t border-slate-100 align-top">
                        <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                        <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                        <td className="px-4 py-2 text-right text-slate-700 font-mono">{Number(inc.qty)} {inc.unit}</td>
                        <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}</td>
                        <td className="px-4 py-2 text-slate-500">{inc.receivedByName}</td>
                        <td className="px-4 py-2 text-[10px] space-y-0.5">
                          {passedSoFar > 0 && <div className="text-emerald-700 font-bold">Passed: {passedSoFar} {inc.unit}</div>}
                          {failedSoFar > 0 && <div className="text-rose-700 font-bold">Rejected: {failedSoFar} {inc.unit}</div>}
                          {holdQty > 0 && <div className="text-slate-600 font-bold">On Hold: {holdQty} {inc.unit}</div>}
                          {pendingQty > 0 && <div className="text-amber-700 font-bold">To check: {pendingQty} {inc.unit}</div>}
                        </td>
                        <td className="px-4 py-2 space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              max={availableQty}
                              step="any"
                              value={draftQty}
                              onChange={e => setIncomingQcQty(p => ({ ...p, [inc.id]: e.target.value }))}
                              className="bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-800 w-24 focus:outline-none focus:ring-2 focus:ring-slate-300"
                            />
                            <span className="text-[10px] text-slate-500">of {availableQty} {inc.unit} {sourceBucket === 'hold' ? 'on hold' : 'pending'}</span>
                          </div>
                          <input
                            placeholder="Reason, if you hold or reject"
                            value={incomingQcNotes[inc.id] || ''}
                            onChange={e => setIncomingQcNotes(p => ({ ...p, [inc.id]: e.target.value }))}
                            className="bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-800 w-full focus:outline-none focus:ring-2 focus:ring-slate-300"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-end gap-1.5">
                            <button onClick={() => decideIncomingQc(inc, 'passed', sourceBucket, Number(draftQty))} data-testid={`qc-pass-${inc.id}`} title="Pass this quantity and add it to stock" className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold cursor-pointer">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Pass
                            </button>
                            {sourceBucket === 'pending' && (
                              <button onClick={() => decideIncomingQc(inc, 'hold', sourceBucket, Number(draftQty))} data-testid={`qc-hold-${inc.id}`} title="Hold this quantity to check again later" className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-600 hover:bg-slate-700 text-white rounded-lg text-[10px] font-bold cursor-pointer">
                                <PauseCircle className="h-3.5 w-3.5" /> Hold
                              </button>
                            )}
                            <button onClick={() => decideIncomingQc(inc, 'failed', sourceBucket, Number(draftQty))} data-testid={`qc-fail-${inc.id}`} title="Reject this quantity. It will not go into stock" className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold cursor-pointer">
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!incomingLoading && pendingIncoming.length === 0 && (
                    <tr><td colSpan={8} className="text-center text-slate-400 py-10">Nothing to check. Material received by Store will show here.</td></tr>
                  )}
                  {incomingLoading && pendingIncoming.length === 0 && (
                    <tr><td colSpan={8} className="text-center text-slate-400 py-10">Loading…</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />
              Already decided
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                    <th className="text-left px-4 py-2 font-bold">Received</th>
                    <th className="text-left px-4 py-2 font-bold">Material</th>
                    <th className="text-right px-4 py-2 font-bold">Quantity</th>
                    <th className="text-left px-4 py-2 font-bold">Supplier</th>
                    <th className="text-left px-4 py-2 font-bold">Outcome</th>
                    <th className="text-left px-4 py-2 font-bold">Inspector</th>
                    <th className="text-left px-4 py-2 font-bold">Notes</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {heldOrRejectedIncoming.map(inc => (
                    <tr key={inc.id} className="border-t border-slate-100">
                      <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                      <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                      <td className="px-4 py-2 text-right text-slate-700 font-mono">{Number(inc.qty)} {inc.unit}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}</td>
                      <td className="px-4 py-2">
                        {incomingQcPill(inc.qcStatus)}
                        {inc.qcStatus === 'mixed' && (
                          <div className="text-[10px] text-slate-500 mt-1">
                            {Number(inc.qtyPassed || 0)} passed · {Number(inc.qtyFailed || 0)} rejected {inc.unit}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcByName || '—'}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcNotes || '—'}</td>
                      <td className="px-4 py-2"></td>
                    </tr>
                  ))}
                  {heldOrRejectedIncoming.length === 0 && (
                    <tr><td colSpan={8} className="text-center text-slate-400 py-10">Nothing decided yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'hold_pool' ? (
        <div className="space-y-6 font-sans">
          {/* Currently Held Pools */}
          <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <PauseCircle className="h-3.5 w-3.5 text-orange-500" />
                Pools on Hold ({heldPoolsList.length})
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {heldPoolsList.length === 0 && (
                <div className="text-center text-slate-400 py-10 text-sm">No pools are on hold.</div>
              )}
              {heldPoolsList.map(pool => {
                const stageLabel = STAGES.find(s => s.id === pool.holdInfo?.stageAtHold)?.name || pool.holdInfo?.stageAtHold || '—';
                return (
                  <div key={pool.id} className="px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-800 text-sm">{pool.poolNo}</span>
                        <span className="text-xs text-slate-400">{pool.projectName}</span>
                        <span className="inline-flex items-center gap-1 bg-orange-50 text-orange-700 border border-orange-200 text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                          <PauseCircle className="h-3 w-3" /> On Hold
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        Stage: <span className="font-bold text-slate-700">{stageLabel}</span>
                        {' · '}Held by <span className="font-bold text-slate-700">{pool.holdInfo?.heldBy}</span>
                        {' · '}{pool.holdInfo?.heldAt ? new Date(pool.holdInfo.heldAt).toLocaleString() : ''}
                      </div>
                      {pool.holdInfo?.reason && (
                        <div className="text-xs text-slate-500 mt-1 italic">Reason: {pool.holdInfo.reason}</div>
                      )}
                    </div>
                    <button
                      onClick={() => setConfirmHoldAction({ poolId: pool.id, poolNo: pool.poolNo, type: 'RELEASE' })}
                      className="flex items-center gap-1.5 text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-3 py-2 rounded-xl transition-colors self-start md:self-auto"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Release Hold
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Place a new hold */}
          <div className="bg-white border border-slate-100 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                value={holdSearch}
                onChange={(e) => setHoldSearch(e.target.value)}
                placeholder="Search by pool number or project"
                className="w-full text-xs font-semibold text-slate-700 focus:outline-none"
              />
            </div>
            <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
              {pools
                .filter(p => !p.isDelivered)
                .filter(p => !holdSearch || p.poolNo.toLowerCase().includes(holdSearch.toLowerCase()) || p.projectName.toLowerCase().includes(holdSearch.toLowerCase()))
                .slice(0, 50)
                .map(pool => {
                  const stageLabel = STAGES[pool.currentStageIndex]?.name || '—';
                  return (
                    <div key={pool.id} className="px-5 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-black text-slate-800 text-sm">{pool.poolNo}</span>
                          <span className="text-xs text-slate-400">{pool.projectName}</span>
                          {pool.isOnHold && (
                            <span className="inline-flex items-center gap-1 bg-orange-50 text-orange-700 border border-orange-200 text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                              On Hold
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">Current stage: {stageLabel}</div>
                      </div>
                      {pool.isOnHold ? (
                        <button
                          onClick={() => setConfirmHoldAction({ poolId: pool.id, poolNo: pool.poolNo, type: 'RELEASE' })}
                          className="flex items-center gap-1.5 text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-3 py-1.5 rounded-xl transition-colors self-start md:self-auto"
                        >
                          Release Hold
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <input
                            value={holdReasonDraft[pool.id] || ''}
                            onChange={(e) => setHoldReasonDraft(prev => ({ ...prev, [pool.id]: e.target.value }))}
                            placeholder="Reason (optional)"
                            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 w-40 focus:outline-none"
                          />
                          <button
                            onClick={() => setConfirmHoldAction({ poolId: pool.id, poolNo: pool.poolNo, type: 'HOLD' })}
                            className="flex items-center gap-1.5 text-xs font-bold bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 px-3 py-1.5 rounded-xl transition-colors self-start md:self-auto whitespace-nowrap"
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            Hold This Pool
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Inline confirm dialog */}
          {confirmHoldAction && (
            <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 px-4">
              <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full">
                <h3 className="text-sm font-black text-slate-800 mb-2">
                  {confirmHoldAction.type === 'HOLD' ? 'Hold this pool?' : 'Release this hold?'}
                </h3>
                <p className="text-xs text-slate-500 mb-5">
                  {confirmHoldAction.type === 'HOLD'
                    ? `No team will be able to claim ${confirmHoldAction.poolNo} at its current stage until you release the hold.`
                    : `${confirmHoldAction.poolNo} will become claimable again by any team.`}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setConfirmHoldAction(null)}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 px-3 py-2 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      const inspectorName = currentUserName || selectedInspector || 'QC';
                      if (confirmHoldAction.type === 'HOLD') {
                        onHoldPool?.(confirmHoldAction.poolId, inspectorName, holdReasonDraft[confirmHoldAction.poolId]);
                      } else {
                        onReleaseHold?.(confirmHoldAction.poolId, inspectorName);
                      }
                      setHoldReasonDraft(prev => ({ ...prev, [confirmHoldAction.poolId]: '' }));
                      setConfirmHoldAction(null);
                    }}
                    className={`text-xs font-black px-4 py-2 rounded-lg text-white ${
                      confirmHoldAction.type === 'HOLD' ? 'bg-orange-600 hover:bg-orange-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {confirmHoldAction.type === 'HOLD' ? 'Yes, hold' : 'Yes, release'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'rejections' ? (
        <RejectionLogView pools={pools} teams={allTeams} logs={logs} />
      ) : activeTab === 'spc' ? (
        <SPCDashboard pools={pools} qcDefects={qcDefects} />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* Pending Items queue */}
        <div className="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col h-[650px]">
          <div className="grid grid-cols-2 gap-2 mb-4 border-b border-slate-100 pb-3">
            <button
              onClick={() => { setFilterMode('pending'); setSearchQuery(''); }}
              className={`py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer text-center flex items-center justify-center gap-1.5 ${
                filterMode === 'pending' ? 'bg-primary-600 text-white shadow-sm' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              To check ({pendingPools.length})
            </button>
            <button
              onClick={() => { setFilterMode('all'); setSearchQuery(''); }}
              className={`py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer text-center flex items-center justify-center gap-1.5 ${
                filterMode === 'all' ? 'bg-primary-600 text-white shadow-sm' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              <Filter className="h-3.5 w-3.5 text-indigo-400" />
              All pools ({pools.length})
            </button>
          </div>

          <div className="relative mb-3">
            <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by pool number or project"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:outline-none focus:bg-white text-slate-800"
            />
          </div>

          {displayedPools.length === 0 ? (
            <div className="text-center py-20 my-auto">
              <ShieldCheck className="h-12 w-12 text-slate-300 mx-auto mb-3" />
              <p className="text-sm font-bold text-slate-500">No pools here</p>
              <p className="text-xs text-slate-400 max-w-[240px] mx-auto mt-1">Pools show here when a team finishes a stage.</p>
            </div>
          ) : (
            <div className="space-y-2 overflow-y-auto pr-1 flex-1">
              {displayedPools.map((pool) => {
                const isSelected = pool.id === activePoolId;
                const atDualGateRow = isAtDualStageGate(pool.currentStageIndex);
                const dualRowStageId = atDualGateRow
                  ? (() => {
                      const gateGroup = getDualGroupForIndex(pool.currentStageIndex) || DUAL_STAGE_IDS;
                      return gateGroup.find((id) => pool.stageHistory[id]?.status === 'PENDING_INSPECTION')
                        || gateGroup.find((id) => pool.stageHistory[id]?.status !== 'APPROVED')
                        || gateGroup[0];
                    })()
                  : null;
                const activeStage = atDualGateRow
                  ? STAGES.find((s) => s.id === dualRowStageId) || null
                  : (pool.currentStageIndex < STAGES.length ? STAGES[pool.currentStageIndex] : null);
                const activeHist = activeStage ? pool.stageHistory[activeStage.id] : null;
                const team = activeHist ? allTeams.find(t => t.id === activeHist.teamId) : null;
                const isUrgent = activeHist?.status === 'PENDING_INSPECTION';
                // Defect badge data
                const poolActiveDefects = qcDefects.filter(d =>
                  d.poolId === pool.id && (d.status === 'open' || d.status === 'on_hold')
                );

                return (
                  <button
                    key={pool.id}
                    onClick={() => {
                      setActivePoolId(pool.id);
                      setErrorMsg('');
                      // For pools parked at the shared Skimmer Fitting / Lamination
                      // gate, open the panel directly on whichever sibling stage is
                      // actually still pending QC — not just whatever STAGES[currentStageIndex]
                      // happens to be (which may be the OTHER sibling that's already approved).
                      setReviewStageId(atDualGateRow ? dualRowStageId : null);
                    }}
                    className={`w-full p-4 text-left rounded-xl border transition-all cursor-pointer block ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50/20 shadow-sm ring-1 ring-emerald-500'
                        : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-mono text-xs font-black text-slate-500 bg-slate-100 px-1.5 py-0.5 border rounded">
                        {pool.poolNo}
                      </span>
                      {activeStage ? (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded text-white" style={{ backgroundColor: activeStage.color }}>
                          {activeStage.name} {isUrgent ? '(to check)' : ''}
                        </span>
                      ) : (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded text-white bg-emerald-600 font-sans">Completed</span>
                      )}
                    </div>

                    <h4 className="text-sm font-bold text-slate-800 line-clamp-1">{pool.projectName}</h4>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mt-2 font-mono">
                      <span>{pool.orientation}</span>
                      <span>{team ? `Team: ${team.name}` : (activeStage ? 'Unassigned' : 'Completed')}</span>
                    </div>
                    {/* Defect badge on list item */}
                    {poolActiveDefects.length > 0 && (
                      <div className="mt-2">
                        <QCDefectBadge defects={poolActiveDefects} />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Active item review form */}
        <div className="lg:col-span-7 bg-white p-6 rounded-2xl border border-slate-100 shadow-sm flex flex-col min-h-[650px] justify-between">
          
          {activeReviewPool ? (
            <div className="space-y-5 flex-1 flex flex-col justify-between">
              <div className="space-y-4">
                {/* Header Info */}
                <div className="border-b border-slate-100 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-black text-slate-800 tracking-tight mt-0.5">
                        {activeReviewPool.projectName} &nbsp;
                        <span className="font-mono text-sm font-extrabold text-indigo-600 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded">
                          {activeReviewPool.poolNo}
                        </span>
                      </h3>
                    </div>
                    <div className={`flex items-center gap-1.5 py-1.5 px-3.5 rounded-xl font-bold text-xs border font-mono ${
                      isPendingInspection 
                        ? 'bg-amber-50 text-amber-800 border-amber-200' 
                        : (activeReviewStage ? 'bg-indigo-50 text-indigo-700 border-indigo-100' : 'bg-emerald-50 text-emerald-800 border-emerald-200')
                    }`}>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {activeReviewStage 
                          ? `${activeReviewStage.name} ${isPendingInspection ? '(to check)' : '(in work)'}` 
                          : 'All stages approved'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-4 mt-4 bg-slate-50 p-3.5 rounded-xl border border-slate-100 text-xs font-sans">
                    <div>
                      <span className="text-slate-400 block font-medium">Orientation</span>
                      <strong className="text-slate-800 flex items-center gap-1 mt-0.5 font-bold">
                        <Compass className="h-3.5 w-3.5 text-indigo-500" />
                        {activeReviewPool.orientation}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-medium">Size</span>
                      <strong className="text-slate-800 flex items-center gap-1 mt-0.5 font-bold">
                        <Ruler className="h-3.5 w-3.5 text-emerald-500" />
                        {activeReviewPool.dimensions}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 block font-medium">Team</span>
                      <strong className="text-slate-800 mt-0.5 block truncate font-bold">
                        {activeReviewTeam ? activeReviewTeam.name : 'No team yet'}
                      </strong>
                    </div>
                  </div>

                  {/* Stage pipeline selector */}
                  <div className="mt-4 pt-3 border-t border-slate-100 text-left">
                    <span className="text-[10px] uppercase font-black tracking-wider text-slate-400 block mb-2 font-mono">
                      Stages (click one to open it)
                    </span>
                    <div className="flex flex-wrap gap-1.5 font-sans">
                      {STAGES.map((s, sIdx) => {
                        const histVal = activeReviewPool.stageHistory[s.id];
                        const sStatus = histVal ? histVal.status : 'NOT_STARTED';
                        const isSelected = reviewStageId === s.id;
                        const stageDefects = qcDefects.filter(d => d.poolId === activeReviewPool.id && d.stageId === s.id && (d.status === 'open' || d.status === 'on_hold'));
                        
                        let badgeBg = 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100';
                        if (sStatus === 'APPROVED') {
                          badgeBg = isSelected ? 'bg-emerald-600 border-emerald-600 text-white font-bold' : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100';
                        } else if (sStatus === 'PENDING_INSPECTION') {
                          badgeBg = isSelected ? 'bg-amber-500 border-amber-500 text-white font-bold animate-pulse' : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100 font-bold';
                        } else if (sStatus === 'SKIPPED') {
                          badgeBg = isSelected ? 'bg-red-500 border-red-500 text-white font-bold' : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100 font-bold';
                        } else if (sStatus === 'CARRIED_ON_SITE') {
                          badgeBg = isSelected ? 'bg-indigo-600 border-indigo-600 text-white font-bold' : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100';
                        } else if (sStatus === 'IN_PROGRESS') {
                          badgeBg = isSelected ? 'bg-blue-600 border-blue-600 text-white font-bold' : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100';
                        } else if (isSelected) {
                          badgeBg = 'bg-slate-600 border-slate-600 text-white font-bold';
                        }

                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setReviewStageId(s.id)}
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] border font-medium flex items-center gap-1 cursor-pointer transition-all ${badgeBg}`}
                          >
                            <span className="opacity-75">{sIdx + 1}.</span>
                            <span>{s.name}</span>
                            {sStatus === 'APPROVED' && <span className="text-[9px]">✓</span>}
                            {sStatus === 'PENDING_INSPECTION' && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" />}
                            {sStatus === 'SKIPPED' && <span className="text-[9px] font-black">⚠</span>}
                            {stageDefects.length > 0 && (
                              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[8px] font-black flex items-center justify-center leading-none">
                                {stageDefects.length}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {activeReviewStage && onSkipOrCarryOnSite && (() => {
                    const dispatchStatus = activeReviewPool.stageHistory[activeReviewStage.id]?.status;
                    const isDispatchMarked = dispatchStatus === 'SKIPPED' || dispatchStatus === 'CARRIED_ON_SITE';

                    // Already marked: show what it was marked as, with a way to put it back.
                    if (isDispatchMarked) {
                      const markedAt = activeReviewHistory?.inspectionTime
                        ? new Date(activeReviewHistory.inspectionTime).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
                        : null;
                      return (
                        <div className="mt-4 p-4 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2 text-slate-800 font-sans text-left">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-800">
                              Marked: {dispatchStatus === 'SKIPPED' ? 'Skipped For Now' : 'Will Carry on Site'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-tight font-medium">
                            {activeReviewStage.name} was marked this way{activeReviewHistory?.inspectorId ? ` by ${activeReviewHistory.inspectorId}` : ''}{markedAt ? ` on ${markedAt}` : ''}.
                            Tapped by mistake? Reverse it to open the stage again for the shop floor.
                          </p>
                          {onUndoSkipOrCarryOnSite && (
                            <button
                              type="button"
                              onClick={() => setPendingDispatchAction({
                                kind: 'REVERSE',
                                poolId: activeReviewPool.id,
                                poolNo: activeReviewPool.poolNo,
                                stageId: activeReviewStage.id,
                                stageName: activeReviewStage.name,
                                prevStatus: dispatchStatus as 'SKIPPED' | 'CARRIED_ON_SITE',
                              })}
                              className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-lg text-center cursor-pointer transition-colors shadow-sm flex items-center justify-center gap-1.5"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Reverse this mark</span>
                            </button>
                          )}
                        </div>
                      );
                    }

                    return (
                      <div className="mt-4 p-4 bg-indigo-50/70 border border-indigo-100 rounded-xl space-y-2 text-slate-800 font-sans text-left">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-800">Not doing this stage now?</span>
                        </div>
                        <p className="text-xs text-slate-600 leading-tight font-medium">
                          You can skip this stage for now, or finish it on site after delivery. The pool then moves to the next stage.
                        </p>
                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => setPendingDispatchAction({ kind: 'SKIPPED', poolId: activeReviewPool.id, poolNo: activeReviewPool.poolNo, stageId: activeReviewStage.id, stageName: activeReviewStage.name })}
                            className="py-2 bg-white hover:bg-slate-50 text-slate-700 font-black text-xs rounded-lg border border-slate-200 text-center cursor-pointer transition-colors shadow-xs"
                          >
                            Skip for now

                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDispatchAction({ kind: 'CARRIED_ON_SITE', poolId: activeReviewPool.id, poolNo: activeReviewPool.poolNo, stageId: activeReviewStage.id, stageName: activeReviewStage.name })}
                            className="py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-lg text-center cursor-pointer transition-colors shadow-sm"
                          >
                            Will Carry on Site
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* ── QC DEFECT PANEL ───────────────────────────────────────────── */}
                {activeReviewStage && onLogDefect && onUpdateDefectStatus && (
                  <QCDefectPanel
                    poolId={activeReviewPool.id}
                    poolNo={activeReviewPool.poolNo}
                    projectName={activeReviewPool.projectName}
                    stageId={activeReviewStage.id}
                    stageName={activeReviewStage.name}
                    inspectorName={selectedInspector}
                    existingDefects={qcDefects}
                    onLogDefect={onLogDefect}
                    onUpdateDefectStatus={onUpdateDefectStatus}
                    onCloseNcr={onCloseNcr}
                  />
                )}

                {/* Photos from earlier checks of this stage */}
                {stagePhotoChecks.length > 0 && (
                  <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                    <p className="text-sm font-semibold text-slate-800">Photos of this stage</p>
                    {stagePhotoChecks.map(c => (
                      <div key={c.key}>
                        <p className="text-xs text-slate-500">{c.title}</p>
                        <PhotoThumbs photos={c.photos} className="mt-1.5" />
                      </div>
                    ))}
                  </div>
                )}

                {isPendingInspection ? (
                  <>
                    {/* QA Review Checklist — driven by the active ChecklistTemplate for
                        this stage, if one has been configured. Stages without a template
                        show nothing here and approval behaves exactly as before. */}
                    {activeChecklistTemplate && (
                      <ChecklistPanel
                        key={`${activeReviewPool.id}_${activeReviewStage?.id}`}
                        poolId={activeReviewPool.id}
                        onPhotoBusy={onPhotoBusy}
                        template={activeChecklistTemplate}
                        checklistState={checklistState}
                        setChecklistState={setChecklistState}
                        checklistPhotos={checklistPhotos}
                        setChecklistPhotos={setChecklistPhotos}
                        checklistItemNotes={checklistItemNotes}
                        setChecklistItemNotes={setChecklistItemNotes}
                        overrideReason={overrideReason}
                        setOverrideReason={setOverrideReason}
                        hasFailedRequired={hasFailedRequired}
                      />
                    )}

                    <div className="space-y-2.5 pt-2">
                      <label className="block text-xs font-black text-slate-600 uppercase tracking-widest flex items-center gap-1">
                        <FileText className="h-4 w-4 text-indigo-500" />
                        Notes <span className="text-slate-400 font-normal normal-case tracking-normal">(needed only if you reject)</span>
                      </label>
                      <textarea
                        placeholder="What you checked, or what must be fixed"
                        value={reviewerNotes}
                        onChange={(e) => setReviewerNotes(e.target.value)}
                        className="w-full text-slate-800 border p-3 border-slate-200 rounded-xl text-xs min-h-[100px] focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium bg-slate-50 focus:bg-white"
                      />
                    </div>

                    <div className="space-y-2.5 pt-1">
                      <label className="block text-xs font-black text-slate-600 uppercase tracking-widest flex items-center gap-1">
                        <Camera className="h-4 w-4 text-indigo-500" />
                        Photo (optional)
                      </label>
                      <QcPhotoInput
                        key={`${activeReviewPool.id}_${activeReviewStage?.id}`}
                        value={uploadedPicture}
                        onChange={setUploadedPicture}
                        onBusy={onPhotoBusy}
                        poolId={activeReviewPool.id}
                        stageId={activeReviewStage?.id || 'stage'}
                        label="Take or choose a photo"
                      />
                    </div>

                    {errorMsg && (
                      <div className="p-3 bg-rose-50 border border-rose-100 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 flex-shrink-0" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4 pt-1 font-sans">
                      <button
                        onClick={handleReject}
                        disabled={photosSaving > 0}
                        className="disabled:opacity-50 disabled:cursor-wait py-2.5 px-4 bg-slate-50 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 hover:border-rose-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer transition-all flex items-center justify-center gap-1.5 uppercase tracking-wider"
                      >
                        <XCircle className="h-4 w-4" />
                        <span>Reject and send back</span>
                      </button>
                      <button
                        onClick={handleApprove}
                        disabled={photosSaving > 0}
                        className="disabled:opacity-50 disabled:cursor-wait py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm cursor-pointer transition-all flex items-center justify-center gap-1.5 uppercase tracking-wider"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Approve</span>
                      </button>
                    </div>
                  </>
                ) : isApprovedStage ? (
                  <div className="space-y-4 font-sans">
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 space-y-1.5">
                      <p className="font-black uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4" /> Already approved
                      </p>
                      <p>
                        Approved by <strong>{activeReviewHistory?.inspectorId || 'Unknown Inspector'}</strong>
                        {activeReviewHistory?.inspectionTime
                          ? ` on ${new Date(activeReviewHistory.inspectionTime).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                          : ''}.
                      </p>
                      {activeReviewHistory?.inspectorNotes && (
                        <p className="italic text-emerald-700">&ldquo;{activeReviewHistory.inspectorNotes}&rdquo;</p>
                      )}
                    </div>

                    {onUndoApproval ? (
                      <div className="space-y-2.5 pt-1">
                        <label className="block text-xs font-black text-slate-600 uppercase tracking-widest flex items-center gap-1">
                          <RefreshCw className="h-4 w-4 text-rose-500" />
                          Reason for undoing (needed)
                        </label>
                        <textarea
                          placeholder="For example: approved by mistake, the weld needs repair"
                          value={reviewerNotes}
                          onChange={(e) => setReviewerNotes(e.target.value)}
                          className="w-full text-slate-800 border p-3 border-slate-200 rounded-xl text-xs min-h-[90px] focus:outline-none focus:ring-1 focus:ring-rose-500 font-medium bg-slate-50 focus:bg-white"
                        />
                        {errorMsg && (
                          <div className="p-3 bg-rose-50 border border-rose-100 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                            <span>{errorMsg}</span>
                          </div>
                        )}
                        <button
                          onClick={handleUndoApproval}
                          className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm cursor-pointer transition-all flex items-center justify-center gap-1.5 uppercase tracking-wider"
                        >
                          <XCircle className="h-4 w-4" />
                          <span>Undo approval and send back</span>
                        </button>
                        <p className="text-[10px] text-slate-400 text-center">
                          This works only if the next stage has not started. If it has, ask Management to correct it.
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-100 p-5 rounded-xl text-center space-y-2 mt-4 font-sans">
                    <AlertCircle className="h-7 w-7 text-indigo-400 mx-auto" />
                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-widest">Nothing to approve now</h4>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto">
                      This pool is at <strong className="text-slate-800">{activeReviewStage ? activeReviewStage.name : 'all stages completed'}</strong> and is not waiting for a check.
                    </p>
                    <div className="text-slate-500 text-[10px] font-mono py-1 px-3 bg-white border border-slate-100 rounded inline-block font-bold">
                      Manufacturing Index: {activeReviewPool.currentStageIndex} of 7 • Completed: {activeReviewPool.completedAt ? 'Yes' : 'No'}
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-100 bg-slate-50 p-4 rounded-xl mt-6 font-sans">
                <div className="flex flex-col sm:flex-row justify-between items-center gap-3">
                  <div className="text-left flex-1">
                    <p className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5 uppercase tracking-wider">
                      <ShieldAlert className="h-4 w-4 text-amber-500" />
                      Delete this pool
                    </p>
                    <p className="text-[10px] text-slate-500 mt-1 max-w-md font-medium">
                      Only Management can delete a pool. Use the <strong>Management Portal</strong>.
                    </p>
                  </div>
                  <span className="text-[10px] font-mono font-bold bg-slate-100 text-slate-500 px-2.5 py-1 rounded border border-slate-200">
                    Management only
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="my-auto text-center py-20 flex flex-col items-center justify-center space-y-3 font-sans">
              <ShieldCheck className="h-16 w-16 text-slate-200" />
              <h4 className="text-base font-bold text-slate-500">Choose a pool</h4>
              <p className="text-xs text-slate-400 max-w-sm">Click a pool in the list to check it.</p>
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};
