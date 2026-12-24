import React, { useMemo } from 'react';
import { Employee, EmployeePunch } from '../types';
import { HRPortal } from './HRPortal';
import { hrAdminCanSee, maskEmployee, overlayEmployee } from '../lib/hrAdminMask';

type Props = React.ComponentProps<typeof HRPortal>;

/**
 * Use this instead of <HRPortal> everywhere. For the HR Administrator (mode="admin") the employee
 * list is cut down to badge numbers starting with "F" and masked to name + badge number before
 * HRPortal sees it, and saves are merged onto the real record. Employees the administrator cannot
 * see are never changed or deleted from there. For every other role it simply renders HRPortal unchanged.
 */
export const HRPortalGate: React.FC<Props> = (props) => {
  const admin = props.mode === 'admin';
  const roster = useMemo(() => (admin ? props.employees.map(maskEmployee) : props.employees), [admin, props.employees]);
  const visible = useMemo(() => (admin ? roster.filter(e => hrAdminCanSee(e.id)) : roster), [admin, roster]);
  const punches = useMemo<EmployeePunch[]>(
    () => (admin ? props.employeePunches.filter(p => hrAdminCanSee(p.employeeId)) : props.employeePunches),
    [admin, props.employeePunches],
  );
  const realById = useMemo(() => new Map<string, Employee>(props.employees.map(e => [e.id, e])), [props.employees]);

  if (!admin) return <HRPortal {...props} />;

  // Existing employees the administrator cannot see stay exactly as they are.
  const isHidden = (id: string) => !hrAdminCanSee(id) && realById.has(id);
  return (
    <HRPortal
      {...props}
      employees={visible}
      matchRoster={roster}
      employeePunches={punches}
      onSaveEmployee={(e: Employee) => { if (!isHidden(e.id)) props.onSaveEmployee(overlayEmployee(realById.get(e.id), e)); }}
      onAddEmployeesBulk={props.onAddEmployeesBulk
        ? (list: Employee[]) => {
            const allowed = list.filter(e => !isHidden(e.id));
            return allowed.length ? props.onAddEmployeesBulk!(allowed.map(e => overlayEmployee(realById.get(e.id), e))) : undefined;
          }
        : undefined}
      onDeleteEmployee={(id: string) => { if (!isHidden(id)) props.onDeleteEmployee(id); }}
      onDeleteEmployeesBulk={props.onDeleteEmployeesBulk
        ? (ids: string[]) => props.onDeleteEmployeesBulk!(ids.filter(id => !isHidden(id)))
        : undefined}
    />
  );
};
