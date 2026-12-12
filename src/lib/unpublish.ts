import { Pool } from '../types';

// Decides whether a LIVE pool can safely be sent back to the Planning
// Department. Only a pool that is still sitting untouched in the first stage
// (Steel Fabrication) qualifies: nobody has claimed it, nothing has been
// started, inspected or rejected, and it has not left the factory. Anything
// else carries real work history that would be lost, so it is refused.
// Returns null when the pool is safe to move, otherwise a short reason.
export const getUnpublishBlocker = (pool: Pool): string | null => {
  if (pool.currentStageIndex !== 0) return 'already moved past Steel Fabrication';
  if (pool.isDelivered) return 'already delivered';
  if (pool.warehouseReceivedAt) return 'already received at the warehouse';
  if (pool.isOnHold) return 'is on QC hold';
  const hist: any = pool.stageHistory || {};
  for (const key of Object.keys(hist)) {
    const h = hist[key];
    if (!h) continue;
    if (h.status && h.status !== 'NOT_STARTED') return 'work has already started';
    if ((h.rejectionCount || 0) > 0) return 'has a rejection record';
    if (h.startTime || h.teamId || h.endTime) return 'work has already started';
  }
  return null;
};
