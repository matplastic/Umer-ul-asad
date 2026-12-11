import React, { useMemo } from 'react';
import { Employee } from '../types';
import { HRPortal } from './HRPortal';
import { maskEmployee, overlayEmployee } from '../lib/hrAdminMask';

type Props = React.ComponentProps<typeof HRPortal>;

/**
 * Use this instead of <HRPortal> everywhere. For the HR Administrator (mode="admin") the employee
 * list is masked down to name + badge number before HRPortal sees it, and saves are merged onto
 * the real record. For every other role it simply renders HRPortal unchanged.
 */
export const HRPortalGate: React.FC<Props> = (props) => {
  const admin = props.mode === 'admin';
  const masked = useMemo(() => (admin ? props.employees.map(maskEmployee) : props.employees), [admin, props.employees]);
  const realById = useMemo(() => new Map<string, Employee>(props.employees.map(e => [e.id, e])), [props.employees]);

  if (!admin) return <HRPortal {...props} />;
  return (
    <HRPortal
      {...props}
      employees={masked}
      onSaveEmployee={(e: Employee) => props.onSaveEmployee(overlayEmployee(realById.get(e.id), e))}
      onAddEmployeesBulk={props.onAddEmployeesBulk
        ? (list: Employee[]) => props.onAddEmployeesBulk!(list.map(e => overlayEmployee(realById.get(e.id), e)))
        : undefined}
    />
  );
};
