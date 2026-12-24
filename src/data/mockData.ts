import { StageDefinition, Pool, Team, ActivityLog, StageId, StageHistory, PlannedPool } from '../types';

export const STAGES: StageDefinition[] = [
  { id: 'steel_fabrication', name: 'Steel Fabrication', defaultTeamsCount: 5, color: '#3b82f6' }, // Blue
  { id: 'steel_primer', name: 'Steel Primer', defaultTeamsCount: 3, color: '#f59e0b' }, // Amber
  { id: 'plumbing', name: 'Plumbing', defaultTeamsCount: 7, color: '#06b6d4' }, // Cyan
  { id: 'cladding', name: 'Cladding', defaultTeamsCount: 4, color: '#8b5cf6' }, // Purple
  { id: 'skimmer_fitting', name: 'Skimmer Fitting', defaultTeamsCount: 4, color: '#f97316', quickStage: true }, // Orange
  { id: 'lamination', name: 'Lamination', defaultTeamsCount: 5, color: '#ec4899' }, // Pink
  { id: 'mechanical_fitting', name: 'Mechanical Fitting', defaultTeamsCount: 4, color: '#f43f5e', batchClaim: true }, // Rose/Red
  { id: 'skimmer_test', name: 'Skimmer Test', defaultTeamsCount: 3, color: '#f97316', quickStage: true }, // Orange
  // Mosaic + Grouting are ONE stage now (merged Nov 2026): the team lays the tiles AND grouts them,
  // with a single QC sign-off. Pools that were mid-way through Grouting were moved back into this stage.
  { id: 'door_cutting', name: 'Mosaic', defaultTeamsCount: 6, color: '#84cc16' }, // Lime
  { id: 'grouting', name: 'Door Cutting', defaultTeamsCount: 4, color: '#14b8a6' }, // Teal
  { id: 'acrylic', name: 'Acrylic', defaultTeamsCount: 3, color: '#6366f1' }, // Indigo
];

// Each inner array is a set of stages that run in PARALLEL on the shop
// floor, sharing one "gate" slot in STAGES:
//  - Steel Primer / Plumbing: once Steel Fabrication is approved the pool
//    shows on BOTH boards; primer and plumbing are worked independently.
//  - Skimmer Fitting / Lamination: skimmer boxes get set into the shell
//    during the lamination layup, not after it.
//  - Mechanical Fitting / Skimmer Test / Mosaic (door_cutting): any of the
//    three can be started first in any order — different teams pick up
//    whichever they get to first. A pool sits at whichever index the gate
//    begins at and is visible on ALL three boards at once.
// Within a group, each stage is claimed, worked, and QC-signed off
// independently. The pool only advances past the group once EVERY stage in
// it has been APPROVED by QC — the group's card/checklist/board for each
// stage shows that stage as done as soon as ITS OWN sign-off lands, even
// while the pool is still waiting on the others.
// A group's stages must be adjacent in STAGES (this is what makes a single
// "gate index" meaningful for them), and can be any length >= 2.
export const DUAL_STAGE_GROUPS: StageId[][] = [
  ['steel_primer', 'plumbing'],
  ['skimmer_fitting', 'lamination'],
  ['mechanical_fitting', 'skimmer_test', 'door_cutting'],
];

// Flattened membership list — safe to use anywhere the old single-pair
// DUAL_STAGE_IDS was used purely as a "is this stage part of some dual
// gate?" check (e.g. `.includes(id)`). For anything that needs to know
// WHICH pair a stage belongs to, use getDualGroupForStage instead.
export const DUAL_STAGE_IDS: StageId[] = DUAL_STAGE_GROUPS.flat();

const dualGroupRanges = () =>
  DUAL_STAGE_GROUPS.map((group) => {
    const start = STAGES.findIndex((s) => s.id === group[0]);
    return { group, start, end: start + group.length - 1 };
  });

// Returns the dual-stage pair a given stage belongs to, or undefined if
// the stage isn't part of any parallel gate.
export const getDualGroupForStage = (stageId: StageId): StageId[] | undefined =>
  DUAL_STAGE_GROUPS.find((g) => g.includes(stageId));

// Returns the dual-stage pair whose shared gate range a pool's
// currentStageIndex currently falls within, or undefined if the pool isn't
// parked at any parallel gate. This matters because pools created/advanced
// before this parallel-stage logic existed may already sit at the second
// stage's index (having passed the first stage under the old strictly-
// sequential model) rather than at the first stage's index — both
// positions still mean "this pool is at that pair's shared gate."
export const getDualGroupForIndex = (currentStageIndex: number): StageId[] | undefined => {
  const hit = dualGroupRanges().find((r) => currentStageIndex >= r.start && currentStageIndex <= r.end);
  return hit?.group;
};

// A stage the pool no longer has to wait for: passed by QC, skipped for now, or
// to be carried out on site.
export const isStageClosed = (status?: string): boolean =>
  status === 'APPROVED' || status === 'SKIPPED' || status === 'CARRIED_ON_SITE';

// Where a pool moves after `stageId` was closed, or null if it stays where it
// is. Parallel stages let the pool move on only once every one of them is closed.
export const nextIndexAfterClosing = (pool: Pool, stageId: StageId): number | null => {
  const group = getDualGroupForStage(stageId);
  if (group) {
    if (getDualGroupForIndex(pool.currentStageIndex) !== group) return null;
    if (!group.every((id) => isStageClosed(pool.stageHistory[id]?.status))) return null;
    return STAGES.findIndex((s) => s.id === group[0]) + group.length;
  }
  const index = STAGES.findIndex((s) => s.id === stageId);
  return index === pool.currentStageIndex ? index + 1 : null;
};

// True if a pool's currentStageIndex falls anywhere within ANY dual-stage
// pair's shared gate range.
export const isAtDualStageGate = (currentStageIndex: number): boolean =>
  getDualGroupForIndex(currentStageIndex) !== undefined;

// ── Multi-pool claim capacity ──────────────────────────────────────────────
// Almost every stage limits a team to ONE actively-claimed pool at a time
// (Team.activePoolId). The exceptions: the Mosaic stage (internal id
// `door_cutting` — note the display name/id swap with the `mosaic` id, which
// is actually "Grouting"), where glue needs time to dry between tiles, so a
// team can start a second and third pool while earlier ones are drying; and
// Steel Fabrication, where a team can pick up and continue up to 4 pools at
// once. Overflow claims beyond the first land in Team.extraPoolIds (see
// types.ts). Add other stages here if the same need ever applies elsewhere.
//
// UNLIMITED_CLAIMS: stages where a team may claim as many pools as it wants.
// It is a high ceiling rather than a true "no limit" so the claim handler and
// the UI can keep using one simple numeric check. The UI shows just the count
// (e.g. "7") instead of "7 / 50" when a stage uses this value.
export const UNLIMITED_CLAIMS = 50;

export const STAGE_MAX_CONCURRENT_CLAIMS: Partial<Record<StageId, number>> = {
  door_cutting: UNLIMITED_CLAIMS, // "Mosaic" on the floor — claim as many as the team wants
  steel_fabrication: UNLIMITED_CLAIMS, // Steel Fabrication — claim as many as the team wants
  mechanical_fitting: UNLIMITED_CLAIMS, // Teams tick as many pools as they want (batch claim checklist)
};

// ── Mosaic + Grouting merge ────────────────────────────────────────────────
// The old Grouting stage (id 'mosaic') no longer exists. Old records may still
// carry that id (activity logs, QC defects, accounts assigned to that section…),
// so anything that looks a stage up by an id coming from stored data should run
// it through canonicalStageId() first.
export const STAGE_MODEL_VERSION = 2;
export const LEGACY_STAGE_ALIASES: Record<string, StageId> = { mosaic: 'door_cutting' };
export const canonicalStageId = (id: string | null | undefined): StageId | string =>
  (id && LEGACY_STAGE_ALIASES[id]) || id || '';

export const getMaxConcurrentClaims = (stageId: StageId): number =>
  STAGE_MAX_CONCURRENT_CLAIMS[stageId] ?? 1;

// ── Conditional 2nd claim while the 1st is awaiting QC ─────────────────────
// Steel Fabrication through Lamination: a team may start a SECOND pool
// while their first is sitting in PENDING_INSPECTION at the same stage,
// instead of standing idle waiting for QC to get to it. This is NOT a flat
// capacity bump like STAGE_MAX_CONCURRENT_CLAIMS above (which always allows
// N at once, working or not) — it only opens up once the held pool has
// actually been SENT to QC, and only ever by exactly one extra pool. Once
// claimed, the 2nd pool behaves like any normal claim (counts toward the
// capacity check, shows as its own card, etc.) — this only changes whether
// the claim is ALLOWED in the first place.
const EARLY_SEQUENTIAL_STAGE_IDS: StageId[] = [
  'steel_fabrication', 'steel_primer', 'plumbing', 'cladding', 'skimmer_fitting', 'lamination',
];
export const allowsExtraClaimWhileAwaitingQC = (stageId: StageId): boolean =>
  EARLY_SEQUENTIAL_STAGE_IDS.includes(stageId);

// Both the claim-handler (source of truth) and the StageDashboard UI need
// this exact same "is the held pool actually awaiting QC at this stage"
// check, so it lives here once rather than being duplicated differently in
// each place.
export const isPoolAwaitingQcAtStage = (pool: { stageHistory: Record<string, { status?: string } | undefined> } | undefined, stageId: StageId): boolean =>
  !!pool && pool.stageHistory[stageId]?.status === 'PENDING_INSPECTION';

// True when a pool a team still "holds" is really finished at that team's stage. The team record and
// the pool record are saved separately, so a weak connection or a second device can leave the passed
// pool on the team. Such a pool must never count as work or block the team's next claim.
// (SKIPPED is not included: a skipped stage can be claimed again later and keeps that status until work starts.)
export const isClaimFinished = (pool: { stageHistory: Record<string, { status?: string } | undefined> } | undefined, stageId: string): boolean => {
  const status = pool?.stageHistory?.[canonicalStageId(stageId)]?.status;
  return status === 'APPROVED' || status === 'CARRIED_ON_SITE';
};

// Takes every pool that is finished at the team's stage off the team record. Returns the SAME object
// when there is nothing to clean, otherwise a cleaned copy (free again when nothing is left in hand).
export const releaseFinishedPools = (team: Team, getPool: (id: string) => Parameters<typeof isClaimFinished>[0]): Team => {
  const done = (id?: string | null) => !!id && isClaimFinished(getPool(id), team.stageId);
  const held = [team.activePoolId, ...(team.extraPoolIds || [])];
  const rework = team.reworkPoolIds || [];
  if (!held.some(done) && !rework.some(done)) return team;
  const [activePoolId = null, ...extraPoolIds] = Array.from(new Set(held.filter((id): id is string => !!id && !done(id))));
  return { ...team, activePoolId, extraPoolIds, reworkPoolIds: rework.filter((id) => !done(id)), status: activePoolId ? team.status : 'IDLE' };
};

// Generate teams based on STAGES
export const generateDefaultTeams = (): Team[] => {
  const teams: Team[] = [];
  STAGES.forEach((stage) => {
    for (let i = 1; i <= stage.defaultTeamsCount; i++) {
      teams.push({
        id: `${stage.id}_t${i}`,
        stageId: stage.id,
        name: `${stage.name} - Team ${i}`,
        status: 'IDLE',
        activePoolId: null,
      });
    }
  });
  return teams;
};

// Helper to create empty or pre-filled stage history for a pool
export const createEmptyHistory = (): { [key in StageId]: StageHistory } => {
  return {
    steel_fabrication: { stageId: 'steel_fabrication', status: 'NOT_STARTED', rejectionCount: 0 },
    steel_primer: { stageId: 'steel_primer', status: 'NOT_STARTED', rejectionCount: 0 },
    plumbing: { stageId: 'plumbing', status: 'NOT_STARTED', rejectionCount: 0 },
    cladding: { stageId: 'cladding', status: 'NOT_STARTED', rejectionCount: 0 },
    skimmer_fitting: { stageId: 'skimmer_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
    lamination: { stageId: 'lamination', status: 'NOT_STARTED', rejectionCount: 0 },
    mechanical_fitting: { stageId: 'mechanical_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
    skimmer_test: { stageId: 'skimmer_test', status: 'NOT_STARTED', rejectionCount: 0 },
    door_cutting: { stageId: 'door_cutting', status: 'NOT_STARTED', rejectionCount: 0 },
    grouting: { stageId: 'grouting', status: 'NOT_STARTED', rejectionCount: 0 },
    acrylic: { stageId: 'acrylic', status: 'NOT_STARTED', rejectionCount: 0 },
  };
};

const dateMinusHours = (hours: number): string => {
  const d = new Date();
  d.setHours(d.getHours() - hours);
  return d.toISOString();
};

export const getInitialData = () => {
  // Demo data permanently disabled — return an empty operational dataset so
  // first-time devices do NOT seed phantom pools/projects into Firestore.
  return {
    pools: [] as Pool[],
    teams: generateDefaultTeams(),
    logs: [] as ActivityLog[],
    plannedPools: [] as PlannedPool[],
  };
};

// Original mock data kept below for reference only (never executed).
const _UNUSED_getInitialData_LEGACY = () => {
  const defaultTeams = generateDefaultTeams();
  
  // Set up mock pools with realistic state
  const mockPools: any[] = [
    {
      id: 'pool_1',
      projectName: 'Oasis Resort Main Pool',
      poolNo: 'P-1042',
      orientation: 'Normal',
      dimensions: '25m x 10m',
      shape: 'Olympic Rectangular',
      notes: 'Heavy plumbing requirements. Includes shallow lounging ledge.',
      createdAt: dateMinusHours(48),
      currentStageIndex: 3, // Cladding
      stageHistory: {
        steel_fabrication: {
          stageId: 'steel_fabrication',
          status: 'APPROVED',
          teamId: 'steel_fabrication_t2',
          startTime: dateMinusHours(48),
          endTime: dateMinusHours(42),
          durationMinutes: 360,
          inspectorId: 'Insp. Sarah',
          inspectorNotes: 'Welds inspect pristine. Structural integrity approved.',
          inspectionTime: dateMinusHours(41),
          rejectionCount: 0,
        },
        steel_primer: {
          stageId: 'steel_primer',
          status: 'APPROVED',
          teamId: 'steel_primer_t1',
          startTime: dateMinusHours(41),
          endTime: dateMinusHours(37),
          durationMinutes: 240,
          inspectorId: 'Insp. Sarah',
          inspectorNotes: 'Even primer thickness across all panels. High-quality coat.',
          inspectionTime: dateMinusHours(36),
          rejectionCount: 0,
        },
        plumbing: {
          stageId: 'plumbing',
          status: 'APPROVED',
          teamId: 'plumbing_t4',
          startTime: dateMinusHours(36),
          endTime: dateMinusHours(22),
          durationMinutes: 840,
          inspectorId: 'Insp. Sarah',
          inspectorNotes: 'Pressure testing passed at 30 PSI. No leaks detected.',
          inspectionTime: dateMinusHours(21),
          rejectionCount: 0,
        },
        cladding: {
          stageId: 'cladding',
          status: 'IN_PROGRESS',
          teamId: 'cladding_t1',
          startTime: dateMinusHours(20),
          endTime: null,
          rejectionCount: 0,
        },
        skimmer_fitting: { stageId: 'skimmer_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        lamination: { stageId: 'lamination', status: 'NOT_STARTED', rejectionCount: 0 },
        mechanical_fitting: { stageId: 'mechanical_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        grouting: { stageId: 'grouting', status: 'NOT_STARTED', rejectionCount: 0 },
        acrylic: { stageId: 'acrylic', status: 'NOT_STARTED', rejectionCount: 0 },
      }
    },
    {
      id: 'pool_2',
      projectName: 'Villa Sapphire Infinity',
      poolNo: 'P-1043',
      orientation: 'Mirror',
      dimensions: '12m x 6m',
      shape: 'Infinity Curve',
      notes: 'Vanishing edge wall requires exact leveling during steel fabrication.',
      createdAt: dateMinusHours(12),
      currentStageIndex: 0, // Steel Fabrication
      stageHistory: {
        steel_fabrication: {
          stageId: 'steel_fabrication',
          status: 'IN_PROGRESS',
          teamId: 'steel_fabrication_t3',
          startTime: dateMinusHours(10),
          endTime: null,
          rejectionCount: 0,
        },
        steel_primer: { stageId: 'steel_primer', status: 'NOT_STARTED', rejectionCount: 0 },
        plumbing: { stageId: 'plumbing', status: 'NOT_STARTED', rejectionCount: 0 },
        cladding: { stageId: 'cladding', status: 'NOT_STARTED', rejectionCount: 0 },
        skimmer_fitting: { stageId: 'skimmer_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        lamination: { stageId: 'lamination', status: 'NOT_STARTED', rejectionCount: 0 },
        mechanical_fitting: { stageId: 'mechanical_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        grouting: { stageId: 'grouting', status: 'NOT_STARTED', rejectionCount: 0 },
        acrylic: { stageId: 'acrylic', status: 'NOT_STARTED', rejectionCount: 0 },
      }
    },
    {
      id: 'pool_3',
      projectName: 'Lagoon Leisure Lap Pool',
      poolNo: 'P-1044',
      orientation: 'Normal',
      dimensions: '15m x 3.5m',
      shape: 'Linear Lap Pool',
      notes: 'In-floor cleaning system plumbing. Verify nozzles placement.',
      createdAt: dateMinusHours(24),
      currentStageIndex: 2, // Plumbing
      stageHistory: {
        steel_fabrication: {
          stageId: 'steel_fabrication',
          status: 'APPROVED',
          teamId: 'steel_fabrication_t5',
          startTime: dateMinusHours(24),
          endTime: dateMinusHours(18),
          durationMinutes: 360,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Passed dimensions check.',
          inspectionTime: dateMinusHours(17.5),
          rejectionCount: 0,
        },
        steel_primer: {
          stageId: 'steel_primer',
          status: 'APPROVED',
          teamId: 'steel_primer_t3',
          startTime: dateMinusHours(17.5),
          endTime: dateMinusHours(13),
          durationMinutes: 270,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Priming finished.',
          inspectionTime: dateMinusHours(12.5),
          rejectionCount: 0,
        },
        plumbing: {
          stageId: 'plumbing',
          status: 'PENDING_INSPECTION',
          teamId: 'plumbing_t2',
          startTime: dateMinusHours(12.5),
          endTime: dateMinusHours(2),
          durationMinutes: 630,
          rejectionCount: 0,
        },
        cladding: { stageId: 'cladding', status: 'NOT_STARTED', rejectionCount: 0 },
        skimmer_fitting: { stageId: 'skimmer_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        lamination: { stageId: 'lamination', status: 'NOT_STARTED', rejectionCount: 0 },
        mechanical_fitting: { stageId: 'mechanical_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        grouting: { stageId: 'grouting', status: 'NOT_STARTED', rejectionCount: 0 },
        acrylic: { stageId: 'acrylic', status: 'NOT_STARTED', rejectionCount: 0 },
      }
    },
    {
      id: 'pool_4',
      projectName: 'Skyline Penthouse Acrylic Plunge',
      poolNo: 'P-1045',
      orientation: 'Normal',
      dimensions: '6m x 3m',
      shape: 'Bespoke Raised Plunge',
      notes: 'Double transparent side windows. Requires premium structural acrylic installation.',
      createdAt: dateMinusHours(120),
      currentStageIndex: 9, // Completed!
      stageHistory: {
        steel_fabrication: {
          stageId: 'steel_fabrication',
          status: 'APPROVED',
          teamId: 'steel_fabrication_t1',
          startTime: dateMinusHours(120),
          endTime: dateMinusHours(114),
          durationMinutes: 360,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Custom structural frame verified. Passed standard load criteria.',
          inspectionTime: dateMinusHours(113),
          rejectionCount: 0,
        },
        steel_primer: {
          stageId: 'steel_primer',
          status: 'APPROVED',
          teamId: 'steel_primer_t2',
          startTime: dateMinusHours(113),
          endTime: dateMinusHours(109),
          durationMinutes: 240,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Standard 2-layer coat verified.',
          inspectionTime: dateMinusHours(108),
          rejectionCount: 0,
        },
        plumbing: {
          stageId: 'plumbing',
          status: 'APPROVED',
          teamId: 'plumbing_t1',
          startTime: dateMinusHours(108),
          endTime: dateMinusHours(96),
          durationMinutes: 720,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Plumbing schematics matched.',
          inspectionTime: dateMinusHours(95),
          rejectionCount: 0,
        },
        cladding: {
          stageId: 'cladding',
          status: 'APPROVED',
          teamId: 'cladding_t3',
          startTime: dateMinusHours(95),
          endTime: dateMinusHours(84),
          durationMinutes: 660,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Outer steel plate cladding installed perfect.',
          inspectionTime: dateMinusHours(83),
          rejectionCount: 0,
        },
        skimmer_fitting: {
          stageId: 'skimmer_fitting',
          status: 'APPROVED',
          teamId: 'skimmer_fitting_t1',
          startTime: dateMinusHours(84),
          endTime: dateMinusHours(83),
          durationMinutes: 60,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Skimmers fitted perfectly.',
          inspectionTime: dateMinusHours(83),
          rejectionCount: 0,
        },
        lamination: {
          stageId: 'lamination',
          status: 'APPROVED',
          teamId: 'lamination_t2',
          startTime: dateMinusHours(83),
          endTime: dateMinusHours(70),
          durationMinutes: 780,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Fiberglass coating thickness matches and sealed correct.',
          inspectionTime: dateMinusHours(69),
          rejectionCount: 0,
        },
        mechanical_fitting: {
          stageId: 'mechanical_fitting',
          status: 'APPROVED',
          teamId: 'mechanical_fitting_t1',
          startTime: dateMinusHours(70),
          endTime: dateMinusHours(69),
          durationMinutes: 60,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Hydraulic and circulation equipment fitted perfectly inside mechanical bay.',
          inspectionTime: dateMinusHours(69),
          rejectionCount: 0,
        },
        grouting: {
          stageId: 'grouting',
          status: 'APPROVED',
          teamId: 'grouting_t1',
          startTime: dateMinusHours(44),
          endTime: dateMinusHours(35),
          durationMinutes: 540,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Flawless grouting finish on tiles.',
          inspectionTime: dateMinusHours(34),
          rejectionCount: 0,
        },
        acrylic: {
          stageId: 'acrylic',
          status: 'APPROVED',
          teamId: 'acrylic_t1',
          startTime: dateMinusHours(44),
          endTime: dateMinusHours(30),
          durationMinutes: 840,
          inspectorId: 'Insp. Mike',
          inspectorNotes: 'Acrylic windows aligned, structural seals cured fully.',
          inspectionTime: dateMinusHours(29),
          rejectionCount: 0,
        },
      },
      completedAt: dateMinusHours(29)
    },
    {
      id: 'pool_5',
      projectName: 'Sunset Cove Family Pool',
      poolNo: 'P-1046',
      orientation: 'Mirror',
      dimensions: '18m x 8m',
      shape: 'Freeform Lagoon with Spa',
      notes: 'Integrated jacuzzi spa nozzle loops. Steel primer rejected once for uneven thickness.',
      createdAt: dateMinusHours(36),
      currentStageIndex: 1, // Steel Primer
      stageHistory: {
        steel_fabrication: {
          stageId: 'steel_fabrication',
          status: 'APPROVED',
          teamId: 'steel_fabrication_t4',
          startTime: dateMinusHours(35),
          endTime: dateMinusHours(29),
          durationMinutes: 360,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Base metal thickness and reinforcement bars are fully certified.',
          inspectionTime: dateMinusHours(28),
          rejectionCount: 0,
        },
        steel_primer: {
          stageId: 'steel_primer',
          status: 'REJECTED',
          teamId: 'steel_primer_t2',
          startTime: dateMinusHours(27),
          endTime: dateMinusHours(23),
          durationMinutes: 240,
          inspectorId: 'Insp. David',
          inspectorNotes: 'Drips and uneven layers detected on the pool deep-end corners. Needs sand re-blast + re-primer.',
          inspectionTime: dateMinusHours(22),
          rejectionCount: 1,
        },
        plumbing: { stageId: 'plumbing', status: 'NOT_STARTED', rejectionCount: 0 },
        cladding: { stageId: 'cladding', status: 'NOT_STARTED', rejectionCount: 0 },
        skimmer_fitting: { stageId: 'skimmer_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        lamination: { stageId: 'lamination', status: 'NOT_STARTED', rejectionCount: 0 },
        mechanical_fitting: { stageId: 'mechanical_fitting', status: 'NOT_STARTED', rejectionCount: 0 },
        grouting: { stageId: 'grouting', status: 'NOT_STARTED', rejectionCount: 0 },
        acrylic: { stageId: 'acrylic', status: 'NOT_STARTED', rejectionCount: 0 },
      }
    }
  ];

  // Map initially busy teams
  mockPools.forEach(pool => {
    if (pool.currentStageIndex < STAGES.length) {
      const activeStageId = STAGES[pool.currentStageIndex].id;
      const stageHist = pool.stageHistory[activeStageId];
      if (stageHist && (stageHist.status === 'IN_PROGRESS' || stageHist.status === 'PENDING_INSPECTION' || stageHist.status === 'REJECTED')) {
        const teamId = stageHist.teamId;
        if (teamId) {
          const team = defaultTeams.find(t => t.id === teamId);
          if (team) {
            team.status = 'BUSY';
            team.activePoolId = pool.id;
          }
        }
      }
    }
  });

  const mockLogs: ActivityLog[] = [
    {
      id: 'log_1',
      timestamp: dateMinusHours(48),
      poolId: 'pool_1',
      poolNo: 'P-1042',
      projectName: 'Oasis Resort Main Pool',
      stageId: 'steel_fabrication',
      type: 'CREATED',
      operatorName: 'Eng. Karim R.',
      notes: 'Pool registered by Production Engineer. Frame type: Heavy duty. Orientation: Normal.'
    },
    {
      id: 'log_2',
      timestamp: dateMinusHours(48),
      poolId: 'pool_1',
      poolNo: 'P-1042',
      projectName: 'Oasis Resort Main Pool',
      stageId: 'steel_fabrication',
      type: 'STAGE_STARTED',
      teamName: 'Steel Fabrication - Team 2',
      operatorName: 'Steel Fabrication - Team 2',
      notes: 'Steel Fabrication stage started.'
    },
    {
      id: 'log_3',
      timestamp: dateMinusHours(42),
      poolId: 'pool_1',
      poolNo: 'P-1042',
      projectName: 'Oasis Resort Main Pool',
      stageId: 'steel_fabrication',
      type: 'STAGE_FINISHED',
      teamName: 'Steel Fabrication - Team 2',
      operatorName: 'Steel Fabrication - Team 2',
      notes: 'Completed structural framing. Ready for quality review.'
    },
    {
      id: 'log_4',
      timestamp: dateMinusHours(41),
      poolId: 'pool_1',
      poolNo: 'P-1042',
      projectName: 'Oasis Resort Main Pool',
      stageId: 'steel_fabrication',
      type: 'APPROVED',
      operatorName: 'Insp. Sarah',
      notes: 'Structural welds inspected and approved. Passing to Next Stage.'
    },
    {
      id: 'log_5',
      timestamp: dateMinusHours(27),
      poolId: 'pool_5',
      poolNo: 'P-1046',
      projectName: 'Sunset Cove Family Pool',
      stageId: 'steel_primer',
      type: 'STAGE_STARTED',
      teamName: 'Steel Primer - Team 2',
      operatorName: 'Steel Primer - Team 2',
      notes: 'Anti-corrosive primary coat spraying sequence initiated.'
    },
    {
      id: 'log_6',
      timestamp: dateMinusHours(22),
      poolId: 'pool_5',
      poolNo: 'P-1046',
      projectName: 'Sunset Cove Family Pool',
      stageId: 'steel_primer',
      type: 'REJECTED',
      operatorName: 'Insp. David',
      notes: 'REJECTED: Drips and uneven layers detected on corners. Action required: Sandblast and prime again.'
    }
  ];

  const initialPlannedPools: PlannedPool[] = [
    {
      id: 'plan_1',
      projectName: 'Villa Sapphire Infinity',
      poolNo: 'PL-2091',
      orientation: 'Mirror',
      dimensions: '14m x 6m',
      shape: 'Classic Rectangle',
      status: 'PLANNED',
      createdAt: dateMinusHours(72)
    },
    {
      id: 'plan_2',
      projectName: 'Lagoon Leisure Lap Pool',
      poolNo: 'PL-3512',
      orientation: 'Normal',
      dimensions: '16m x 4m',
      shape: 'Linear Lap Pool',
      status: 'RELEASED',
      releasedPoolId: 'pool_3',
      createdAt: dateMinusHours(24)
    },
    {
      id: 'plan_3',
      projectName: 'Oasis Resort Main Pool',
      poolNo: 'PL-4041',
      orientation: 'Normal',
      dimensions: '30m x 15m',
      shape: 'Lagoon Lounge',
      status: 'RELEASED',
      releasedPoolId: 'pool_1',
      createdAt: dateMinusHours(48)
    },
    {
      id: 'plan_4',
      projectName: 'Oceanic Horizon Estates',
      poolNo: 'PL-8812',
      orientation: 'Mirror',
      dimensions: '12m x 5m',
      shape: 'Infinity Curve',
      status: 'PLANNED',
      createdAt: dateMinusHours(12)
    },
    {
      id: 'plan_5',
      projectName: 'Oceanic Horizon Estates',
      poolNo: 'PL-8813',
      orientation: 'Normal',
      dimensions: '10m x 4.5m',
      shape: 'Classic Rectangle',
      status: 'PLANNED',
      createdAt: dateMinusHours(10)
    },
    {
      id: 'plan_6',
      projectName: 'Villa Jewel High-Rise',
      poolNo: 'PL-9214',
      orientation: 'Normal',
      dimensions: '8m x 3.5m',
      shape: 'Bespoke Plunge',
      status: 'PLANNED',
      createdAt: dateMinusHours(6)
    }
  ];

  const fixedPools: Pool[] = mockPools.map(pool => {
    const stageHistory = { ...pool.stageHistory } as any;
    STAGES.forEach(s => {
      if (!stageHistory[s.id]) {
        stageHistory[s.id] = { stageId: s.id, status: 'NOT_STARTED', rejectionCount: 0 };
      }
    });
    return { ...pool, stageHistory } as Pool;
  });

  return { pools: fixedPools, teams: defaultTeams, logs: mockLogs, plannedPools: initialPlannedPools };
};
