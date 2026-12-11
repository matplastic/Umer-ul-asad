// ───────────────────────────────────────────────────────────
// HR Administration sees ONLY employee name, badge number and attendance.
// Everything else on the Directory record (company, department, role, passport,
// visa, phone, email …) is blanked before the portal ever receives it.
//
// Used by components/HRPortalGate.tsx — a separate file on purpose, so changes to
// the big HRPortal.tsx (menu, tabs, undo/restore) can never switch this off.
// ───────────────────────────────────────────────────────────
import type { Employee } from '../types';

/** What the HR Administrator is allowed to see of an employee. */
export const maskEmployee = (e: Employee): Employee => ({
  id: e.id, name: e.name, department: '', createdAt: e.createdAt, nonPunching: e.nonPunching ?? null,
});

/**
 * Saves made from the masked view are laid over the REAL record, so a blank field
 * can never wipe stored details. The name always applies; any other field applies
 * only when the administrator actually typed a value.
 */
export const overlayEmployee = (real: Employee | undefined, incoming: Employee): Employee => {
  if (!real) return incoming;
  const out: any = { ...real, name: incoming.name };
  for (const [k, v] of Object.entries(incoming)) {
    if (k === 'id' || k === 'name' || k === 'createdAt') continue;
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out as Employee;
};
