// The employee details that Employee 360, Quick Entry, Data Health, Excel import and the exports share.
// Some live on the Directory record (Employee), some on the HR profile (HRProfile).
import '../../lib/hrProfileExt';
import type { Employee } from '../../types';
import type { HRProfile } from '../../lib/hrStore';
import type { ImportTypeId } from './importTypes';

export type FieldKind = 'text' | 'date' | 'number' | 'select';
export type FieldGroup = 'basic' | 'passport' | 'profile' | 'personal' | 'ids' | 'contact' | 'bank' | 'payroll';

export interface FieldDef {
  key: string;
  label: string;
  source: 'emp' | 'prof';
  kind: FieldKind;
  group: FieldGroup;
  options?: string[];
  /** counted when measuring how complete an employee's record is */
  health?: boolean;
  /** which Excel import fills this field */
  importType?: ImportTypeId;
  width: number;      // px, for the grid
  upper?: boolean;
  /** shown in downloads only (not an editable column in Quick Entry) */
  exportOnly?: boolean;
}

/** Column groups of the Quick Entry grid (and the sections of an export). */
export const GROUPS: { id: FieldGroup; label: string }[] = [
  { id: 'passport', label: 'Passport & visa' }, { id: 'profile', label: 'Job & employment' },
  { id: 'personal', label: 'Personal & family' }, { id: 'ids', label: 'Emirates ID & labour card' },
  { id: 'contact', label: 'Contact & emergency' }, { id: 'bank', label: 'Bank & WPS' },
  { id: 'payroll', label: 'Payroll codes (BARSSS)' },
];
export const EXPORT_GROUPS: { id: FieldGroup; label: string }[] = [{ id: 'basic', label: 'Basic' }, ...GROUPS];

export const EDUCATION_CODES = ['1', '2', '3', '4', '5', '6', '7', '8'];
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export const FIELDS: FieldDef[] = [
  // ── Basic (downloads only) ──
  { key: 'id', label: 'Badge No', source: 'emp', kind: 'text', group: 'basic', exportOnly: true, width: 90 },
  { key: 'name', label: 'Employee Name', source: 'emp', kind: 'text', group: 'basic', exportOnly: true, width: 200 },
  { key: 'status', label: 'Status', source: 'prof', kind: 'text', group: 'basic', exportOnly: true, width: 90 },
  { key: 'exitDate', label: 'Last Working Day', source: 'prof', kind: 'date', group: 'basic', exportOnly: true, width: 110 },
  { key: 'exitReason', label: 'Exit Reason', source: 'prof', kind: 'text', group: 'basic', exportOnly: true, width: 160 },

  // ── Passport & visa (Directory) ──
  { key: 'passportNumber', label: 'Passport No', source: 'emp', kind: 'text', group: 'passport', health: true, importType: 'profile', width: 130, upper: true },
  { key: 'passportCountry', label: 'Nationality', source: 'emp', kind: 'text', group: 'passport', importType: 'profile', width: 120 },
  { key: 'countryCode', label: 'Country Code', source: 'prof', kind: 'text', group: 'passport', importType: 'profile', width: 100, upper: true },
  { key: 'passportIssueDate', label: 'Passport Issue', source: 'emp', kind: 'date', group: 'passport', importType: 'profile', width: 120 },
  { key: 'passportExpiryDate', label: 'Passport Expiry', source: 'emp', kind: 'date', group: 'passport', health: true, importType: 'profile', width: 120 },
  { key: 'visaExpiryDate', label: 'Visa Expiry', source: 'emp', kind: 'date', group: 'passport', health: true, importType: 'profile', width: 120 },

  // ── Job & employment ── (company / department options are filled in at run time, see QuickEntryGrid)
  { key: 'companyName', label: 'Company', source: 'emp', kind: 'select', options: [], group: 'profile', health: true, width: 210 },
  { key: 'department', label: 'Department', source: 'emp', kind: 'select', options: [], group: 'profile', health: true, width: 160 },
  { key: 'designation', label: 'Designation', source: 'prof', kind: 'text', group: 'profile', health: true, importType: 'profile', width: 160 },
  { key: 'collar', label: 'Blue / White Collar', source: 'prof', kind: 'select', options: ['Blue Collar', 'White Collar'], group: 'profile', importType: 'profile', width: 130 },
  { key: 'workLocation', label: 'Work Location', source: 'prof', kind: 'text', group: 'profile', importType: 'profile', width: 130 },
  { key: 'employmentType', label: 'Employment Type', source: 'prof', kind: 'select', options: ['Permanent', 'Contract', 'Probation', 'Daily Wage'], group: 'profile', importType: 'profile', width: 130 },
  { key: 'joiningDate', label: 'Joining Date', source: 'prof', kind: 'date', group: 'profile', health: true, importType: 'profile', width: 120 },
  { key: 'probationEndDate', label: 'Probation Ends', source: 'prof', kind: 'date', group: 'profile', width: 120 },
  { key: 'contractEndDate', label: 'Contract Ends', source: 'prof', kind: 'date', group: 'profile', width: 120 },
  { key: 'reportingTo', label: 'Reports To', source: 'prof', kind: 'text', group: 'profile', width: 140 },
  { key: 'basicSalary', label: 'Basic Salary', source: 'prof', kind: 'number', group: 'profile', health: true, importType: 'profile', width: 110 },

  // ── Personal & family ──
  { key: 'firstName', label: 'First Name', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 140 },
  { key: 'surname', label: 'Surname', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 130 },
  { key: 'dob', label: 'Date of Birth', source: 'prof', kind: 'date', group: 'personal', health: true, importType: 'profile', width: 120 },
  { key: 'birthPlace', label: 'Birth Place', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 130 },
  { key: 'gender', label: 'Gender', source: 'prof', kind: 'select', options: ['Male', 'Female'], group: 'personal', importType: 'profile', width: 100 },
  { key: 'maritalStatus', label: 'Marital Status', source: 'prof', kind: 'select', options: ['Single', 'Married'], group: 'personal', importType: 'profile', width: 110 },
  { key: 'bloodGroup', label: 'Blood Group', source: 'prof', kind: 'select', options: BLOOD_GROUPS, group: 'personal', importType: 'profile', width: 100 },
  { key: 'fatherName', label: "Father's Name", source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 160 },
  { key: 'motherName', label: "Mother's Name", source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 160 },
  { key: 'education', label: 'Qualification', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 150 },

  // ── Emirates ID & labour card ──
  { key: 'emiratesId', label: 'Emirates ID', source: 'prof', kind: 'text', group: 'ids', health: true, importType: 'profile', width: 170 },
  { key: 'emiratesIdStartDate', label: 'EID Start', source: 'prof', kind: 'date', group: 'ids', importType: 'profile', width: 120 },
  { key: 'emiratesIdExpiry', label: 'EID Expiry', source: 'prof', kind: 'date', group: 'ids', health: true, importType: 'profile', width: 120 },
  { key: 'labourCardNo', label: 'Labour Card No', source: 'prof', kind: 'text', group: 'ids', health: true, importType: 'profile', width: 130 },
  { key: 'labourCardStartDate', label: 'Labour Card Start', source: 'prof', kind: 'date', group: 'ids', importType: 'profile', width: 130 },
  { key: 'labourCardExpiry', label: 'Labour Card Expiry', source: 'prof', kind: 'date', group: 'ids', health: true, importType: 'profile', width: 130 },

  // ── Contact & emergency ──
  { key: 'phone', label: 'Phone', source: 'emp', kind: 'text', group: 'contact', health: true, importType: 'profile', width: 130 },
  { key: 'email', label: 'Email', source: 'emp', kind: 'text', group: 'contact', importType: 'profile', width: 180 },
  { key: 'emergencyName', label: 'Emergency Contact', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 150 },
  { key: 'emergencyRelation', label: 'Relation', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 100 },
  { key: 'emergencyPhone', label: 'Emergency Phone', source: 'prof', kind: 'text', group: 'contact', health: true, importType: 'profile', width: 130 },
  { key: 'uaeAddress', label: 'UAE Address', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 200 },
  { key: 'homeAddress', label: 'Home Country Address', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 200 },

  // ── Bank & WPS ──
  { key: 'paymentMode', label: 'Salary Paid By', source: 'prof', kind: 'select', options: ['WPS Bank', 'Cash'], group: 'bank', importType: 'profile', width: 120 },
  { key: 'personCode', label: 'Person Code (14 digits)', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 170 },
  { key: 'bankName', label: 'Bank Name', source: 'prof', kind: 'text', group: 'bank', importType: 'profile', width: 150 },
  { key: 'bankRoutingCode', label: 'Bank Routing Code (9)', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 150 },
  { key: 'iban', label: 'IBAN', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 220, upper: true },

  // ── Payroll codes (BARSSS sheet) ──
  { key: 'educationCode', label: 'Education Code (1–8)', source: 'prof', kind: 'select', options: EDUCATION_CODES, group: 'payroll', importType: 'profile', width: 130 },
  { key: 'sscNo', label: 'SSC No', source: 'prof', kind: 'text', group: 'payroll', importType: 'profile', width: 120 },
  { key: 'groupInDate', label: 'Group Join Date', source: 'prof', kind: 'date', group: 'payroll', importType: 'profile', width: 120 },
  { key: 'firmInDate', label: 'Company Join Date', source: 'prof', kind: 'date', group: 'payroll', importType: 'profile', width: 130 },
  { key: 'locationInDate', label: 'Location Join Date', source: 'prof', kind: 'date', group: 'payroll', importType: 'profile', width: 130 },
  { key: 'rightsBegDate', label: 'Benefits Start Date', source: 'prof', kind: 'date', group: 'payroll', importType: 'profile', width: 130 },
  { key: 'workerType', label: 'Worker Type', source: 'prof', kind: 'text', group: 'payroll', importType: 'profile', width: 110 },
  { key: 'personType', label: 'Person Type', source: 'prof', kind: 'text', group: 'payroll', importType: 'profile', width: 110 },
  { key: 'paymentGroup', label: 'Payment Group', source: 'prof', kind: 'select', options: ['Personnel', 'Union', 'Intern'], group: 'payroll', importType: 'profile', width: 120 },
  { key: 'wageCalcType', label: 'Wage Calc (Net/Gross)', source: 'prof', kind: 'select', options: ['Net', 'Gross'], group: 'payroll', importType: 'profile', width: 140 },
  { key: 'wageCurrCode', label: 'Currency Code', source: 'prof', kind: 'text', group: 'payroll', importType: 'profile', width: 110, upper: true },
];

export const FIELD_BY_KEY: Record<string, FieldDef> = Object.fromEntries(FIELDS.map(f => [f.key, f]));

/** Current stored value as a plain string (dates stay ISO yyyy-mm-dd). */
export function getValue(f: FieldDef, emp: Employee, prof?: HRProfile): string {
  const v = f.source === 'emp' ? (emp as any)[f.key] : (prof as any)?.[f.key];
  return v === undefined || v === null ? '' : String(v);
}

export const isFilled = (f: FieldDef, emp: Employee, prof?: HRProfile) => getValue(f, emp, prof).trim() !== '';

/** dd/mm/yyyy for display and typing */
export function isoToDisplay(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export function isActive(emp: Employee, profiles: Map<string, HRProfile>): boolean {
  const st = profiles.get(emp.id)?.status;
  return !st || st === 'Active';
}

/** "Ali Hassan Khan" → first "Ali Hassan", surname "Khan" (single names have no surname). */
export function splitName(full: string): { first: string; last: string } {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: parts[0] || '', last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

/**
 * The value as it should appear in a download: dates dd/mm/yyyy, salary as a number,
 * blank status = Active, blank first name / surname taken from the Directory name.
 */
export function exportValue(f: FieldDef, emp: Employee, prof?: HRProfile): string | number {
  const raw = getValue(f, emp, prof).trim();
  if (f.key === 'status') return raw || 'Active';
  if (!raw && (f.key === 'firstName' || f.key === 'surname')) {
    const s = splitName(emp.name);
    return f.key === 'firstName' ? s.first : s.last;
  }
  if (!raw) return '';
  if (f.kind === 'date') return isoToDisplay(raw);
  if (f.kind === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : raw; }
  return raw;
}

/** Quick choices in the export window. `keys: null` = every field. */
export const EXPORT_PRESETS: { id: string; label: string; keys: string[] | null }[] = [
  { id: 'all', label: 'Everything', keys: null },
  { id: 'contact', label: 'Contact list', keys: ['id', 'name', 'companyName', 'department', 'designation', 'phone', 'email', 'emergencyName', 'emergencyRelation', 'emergencyPhone', 'uaeAddress'] },
  { id: 'docs', label: 'Passport, visa & IDs', keys: ['id', 'name', 'passportNumber', 'passportIssueDate', 'passportExpiryDate', 'visaExpiryDate', 'emiratesId', 'emiratesIdStartDate', 'emiratesIdExpiry', 'labourCardNo', 'labourCardStartDate', 'labourCardExpiry'] },
  { id: 'bank', label: 'Salary & bank', keys: ['id', 'name', 'basicSalary', 'paymentMode', 'bankName', 'bankRoutingCode', 'personCode', 'iban'] },
];
