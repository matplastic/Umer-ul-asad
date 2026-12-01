import { Pool, StageHistory, MosaicSectionKey, MosaicSectionState } from '../types';

/**
 * MOSAIC SECTIONS — shared helpers (used by the Mosaic stage portal, the
 * App.tsx handlers and the Management "Daily Production" report).
 *
 * The Mosaic stage (internal id `door_cutting`) is split into four sections.
 * Every pool has all four; each is OPEN → CLAIMED (a team picked it) → DONE.
 * Only when all four are DONE can the pool be sent to QC.
 *
 * Old records (before this feature) have no `sections`. getMosaicSections()
 * derives sensible values for them from the stage status, so nothing breaks
 * even before the migration script has been run.
 */

export const MOSAIC_STAGE_ID = 'door_cutting' as const;

export interface MosaicSectionDef {
  key: MosaicSectionKey;
  label: string;
  short: string;
  area: 'Internal' | 'Outside';
  kind: 'Mosaic' | 'Grout';
  color: string; // accent colour
}

export const MOSAIC_SECTIONS: MosaicSectionDef[] = [
  { key: 'internal_mosaic', label: 'Internal Mosaic', short: 'In · Mosaic', area: 'Internal', kind: 'Mosaic', color: '#84cc16' },
  { key: 'internal_grout', label: 'Internal Grout', short: 'In · Grout', area: 'Internal', kind: 'Grout', color: '#14b8a6' },
  { key: 'outside_mosaic', label: 'Outside Mosaic', short: 'Out · Mosaic', area: 'Outside', kind: 'Mosaic', color: '#0ea5e9' },
  { key: 'outside_grout', label: 'Outside Grout', short: 'Out · Grout', area: 'Outside', kind: 'Grout', color: '#6366f1' },
];

export const MOSAIC_SECTION_KEYS: MosaicSectionKey[] = MOSAIC_SECTIONS.map(s => s.key);

export const getMosaicSectionDef = (key: MosaicSectionKey): MosaicSectionDef =>
  MOSAIC_SECTIONS.find(s => s.key === key)!;

const OPEN: MosaicSectionState = { status: 'OPEN' };

/** The four sections of a Mosaic stage entry, with defaults filled in. */
export function getMosaicSections(hist: StageHistory | undefined | null): Record<MosaicSectionKey, MosaicSectionState> {
  const out = {} as Record<MosaicSectionKey, MosaicSectionState>;
  const stored = hist?.sections;
  if (stored && Object.keys(stored).length > 0) {
    MOSAIC_SECTION_KEYS.forEach(k => { out[k] = stored[k] ? { ...stored[k]! } : { ...OPEN }; });
    return out;
  }
  // No section data: derive it from the whole-stage status (old records).
  const st = hist?.status;
  const legacy = (status: MosaicSectionState['status']): MosaicSectionState => ({
    status,
    teamId: hist?.teamId,
    teamName: hist?.teamName,
    claimedAt: hist?.startTime ?? null,
    doneAt: status === 'DONE' ? (hist?.endTime ?? hist?.inspectionTime ?? null) : null,
    legacy: true,
  });
  MOSAIC_SECTION_KEYS.forEach(k => {
    if (st === 'APPROVED' || st === 'PENDING_INSPECTION') out[k] = legacy('DONE');
    else if (st === 'IN_PROGRESS' && hist?.teamId) out[k] = legacy((hist.rejectionCount || 0) > 0 ? 'DONE' : 'CLAIMED');
    else out[k] = { ...OPEN };
  });
  return out;
}

export const countSectionsDone = (hist: StageHistory | undefined | null): number => {
  const s = getMosaicSections(hist);
  return MOSAIC_SECTION_KEYS.filter(k => s[k].status === 'DONE').length;
};

export const allSectionsDone = (hist: StageHistory | undefined | null): boolean =>
  countSectionsDone(hist) === MOSAIC_SECTION_KEYS.length;

/** A pool QC rejected at Mosaic goes through the normal rework flow, not the section flow. */
export const isMosaicRework = (hist: StageHistory | undefined | null): boolean =>
  !!hist && (hist.rejectionCount || 0) > 0 && (hist.status === 'IN_PROGRESS' || hist.status === 'REJECTED');

/** True when the pool still goes through the section flow (not rework, not already at/after QC). */
export const isInSectionFlow = (pool: Pool): boolean => {
  const h = pool.stageHistory?.[MOSAIC_STAGE_ID];
  if (!h) return true;
  if (isMosaicRework(h)) return false;
  return h.status === 'NOT_STARTED' || h.status === 'IN_PROGRESS' || h.status === 'SKIPPED';
};

export const nextSectionStatusSummary = (hist: StageHistory | undefined | null): string => {
  const n = countSectionsDone(hist);
  return `${n}/${MOSAIC_SECTION_KEYS.length} sections done`;
};

/** Grout of a side stays LOCKED until the Mosaic of that same side is DONE. */
export const mosaicSectionFor = (key: MosaicSectionKey): MosaicSectionKey | null =>
  key === 'internal_grout' ? 'internal_mosaic' : key === 'outside_grout' ? 'outside_mosaic' : null;

export const isSectionLocked = (
  sections: Record<MosaicSectionKey, MosaicSectionState>,
  key: MosaicSectionKey
): boolean => {
  const needs = mosaicSectionFor(key);
  return !!needs && sections[needs].status !== 'DONE';
};
