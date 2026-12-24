import { Pool, PlannedPool, ProjectSummary } from '../types';
import { STAGES } from '../data/mockData';

// The saved projectsSummary records are only refreshed by a few actions, so
// their pool numbers go stale. Every screen that lists projects should show
// buildProjectRows(...) instead, which counts the real pools each time.

/** Same project whatever the capitals or extra spaces. */
export const projectKey = (name?: string | null): string =>
  (name || '').trim().replace(/\s+/g, ' ').toLowerCase();

export const poolKey = (p: { projectName: string; poolNo: string }): string =>
  `${projectKey(p.projectName)}||${(p.poolNo || '').trim().toLowerCase()}`;

const isFinished = (p: Pool): boolean => !!p.isDelivered || p.currentStageIndex >= STAGES.length;

export interface ProjectCounts {
  total: number;
  produced: number;
  delivered: number;
}

/**
 * Pool numbers per project. Each pool number counts once: a plan is counted only
 * while it is still waiting in Planning, because once published it is a live pool.
 * Delivered pools are also counted as produced.
 */
export function countProjectPools(pools: Pool[], plannedPools: PlannedPool[]): Map<string, ProjectCounts> {
  const numbers = new Map<string, { produced: boolean; delivered: boolean }>();
  const counts = new Map<string, ProjectCounts>();

  pools.forEach(p => {
    const key = poolKey(p);
    const seen = numbers.get(key);
    numbers.set(key, {
      produced: isFinished(p) || !!seen?.produced,
      delivered: !!p.isDelivered || !!seen?.delivered,
    });
  });
  plannedPools.forEach(p => {
    const key = poolKey(p);
    if (p.status === 'PLANNED' && !numbers.has(key)) numbers.set(key, { produced: false, delivered: false });
  });

  numbers.forEach((n, key) => {
    const project = key.slice(0, key.indexOf('||'));
    const c = counts.get(project) || { total: 0, produced: 0, delivered: 0 };
    c.total++;
    if (n.produced) c.produced++;
    if (n.delivered) c.delivered++;
    counts.set(project, c);
  });
  return counts;
}

export interface ProjectRow extends ProjectSummary {
  /** Every saved record shown by this row (more than one when it was saved twice). */
  recordIds: string[];
}

/** Records typed in the Planning form have a 'prj-' id; automatic ones have 'proj-'. */
const isTyped = (s: ProjectSummary): boolean => s.contractPools !== undefined || s.id.startsWith('prj-');

/** One row per project, with pool numbers counted from the real pools. */
export function buildProjectRows(
  summaries: ProjectSummary[],
  pools: Pool[],
  plannedPools: PlannedPool[]
): ProjectRow[] {
  const counts = countProjectPools(pools, plannedPools);

  // A renamed project used to leave its old name behind as a second record. Its
  // published plans still point at pools that now carry the new name.
  const poolProjectById = new Map(pools.map(p => [p.id, projectKey(p.projectName)]));
  const renamedTo = new Map<string, string>();
  plannedPools.forEach(pp => {
    const oldKey = projectKey(pp.projectName);
    const newKey = pp.releasedPoolId ? poolProjectById.get(pp.releasedPoolId) : undefined;
    if (newKey && newKey !== oldKey && !counts.has(oldKey)) renamedTo.set(oldKey, newKey);
  });

  const doubleCounted = new Map<string, number>();
  [...pools, ...plannedPools].forEach(p => {
    const key = projectKey(p.projectName);
    doubleCounted.set(key, (doubleCounted.get(key) || 0) + 1);
  });

  const savedKeys = new Set(summaries.map(s => projectKey(s.projectName)));
  const groups = new Map<string, ProjectSummary[]>();
  summaries.forEach(s => {
    const own = projectKey(s.projectName);
    const target = renamedTo.get(own);
    const key = target && savedKeys.has(target) ? target : own;
    groups.set(key, [...(groups.get(key) || []), s]);
  });

  return Array.from(groups.entries()).map(([key, records]) => {
    const sameName = records.filter(r => projectKey(r.projectName) === key);
    const main = sameName.find(isTyped) || sameName[0] || records[0];
    const recordIds = records.map(r => r.id);
    const count = counts.get(key);

    // Nothing in the app for this project: a typed record is an old contract
    // finished before the app was used, so its typed numbers are all there is.
    if (!count && isTyped(main)) return { ...main, recordIds };

    const { total, produced, delivered } = count || { total: 0, produced: 0, delivered: 0 };
    // Older records have no contractPools. Their saved total may be an automatic one
    // that counted published pools twice, so use it only if that can't explain it.
    const contract = main.contractPools
      ?? (isTyped(main) && main.totalPools > (doubleCounted.get(key) || 0) ? main.totalPools : 0);
    return {
      ...main,
      recordIds,
      totalPools: total,
      producedPools: produced,
      deliveredPools: delivered,
      remainingPools: total - delivered,
      contractPools: contract > total ? contract : undefined,
    };
  });
}
