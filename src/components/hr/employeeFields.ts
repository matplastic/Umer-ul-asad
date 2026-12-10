// The employee details that Data Health checks and Quick Entry edits.
// Some live on the Directory record (Employee), some on the HR profile (HRProfile).
import type { Employee } from '../../types';
import type { HRProfile } from '../../lib/hrStore';
import type { ImportTypeId } from './importTypes';

export type FieldKind = 'text' | 'date' | 'number' | 'select';
export type FieldGroup = 'basic' | 'passport' | 'profile' | 'personal' | 'ids' | 'contact' | 'bank' | 'workwear';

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
  /** worked out from other fields, never stored (Total Salary = Basic + Allowances) */
  derived?: boolean;
  /** position and wording on the Employee Personal Information Form (Quick Entry "Info Form" tab) */
  formOrder?: number;
  formLabel?: string;
}

export const GROUPS: { id: FieldGroup; label: string }[] = [
  { id: 'passport', label: 'Passport & visa' }, { id: 'profile', label: 'Job & salary' }, { id: 'personal', label: 'Personal & family' },
  { id: 'ids', label: 'Emirates ID & labour card' }, { id: 'contact', label: 'Contact & emergency' }, { id: 'bank', label: 'Bank & WPS' },
  { id: 'workwear', label: 'Workwear & declaration' },
];

export const MARITAL_OPTIONS = ['Single', 'Married', 'Divorced', 'Widowed'];
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export const FIELDS: FieldDef[] = [
  { key: 'passportNumber', formOrder: 11, formLabel: 'Passport number', label: 'Passport No', source: 'emp', kind: 'text', group: 'passport', health: true, importType: 'passport', width: 130, upper: true },
  { key: 'passportCountry', formOrder: 5, formLabel: 'Nationality', label: 'Nationality', source: 'emp', kind: 'text', group: 'passport', importType: 'passport', width: 120 },
  { key: 'passportIssueDate', label: 'Passport Issue', source: 'emp', kind: 'date', group: 'passport', importType: 'passport', width: 120 },
  { key: 'passportExpiryDate', formOrder: 12, formLabel: 'Passport expiry date', label: 'Passport Expiry', source: 'emp', kind: 'date', group: 'passport', health: true, importType: 'passport', width: 120 },
  { key: 'visaExpiryDate', label: 'Visa Expiry', source: 'emp', kind: 'date', group: 'passport', health: true, importType: 'passport', width: 120 },

  // options for these two are filled in at run time from the company / department lists (see QuickEntryGrid)
  { key: 'companyName', label: 'Company', source: 'emp', kind: 'select', options: [], group: 'profile', health: true, width: 210 },
  { key: 'department', formOrder: 18, formLabel: 'Department / worksite', label: 'Department', source: 'emp', kind: 'select', options: [], group: 'profile', health: true, width: 160 },
  { key: 'designation', formOrder: 17, formLabel: 'Job title / trade', label: 'Designation', source: 'prof', kind: 'text', group: 'profile', health: true, importType: 'profile', width: 160 },
  { key: 'employmentType', label: 'Employment Type', source: 'prof', kind: 'select', options: ['Permanent', 'Contract', 'Probation', 'Daily Wage'], group: 'profile', importType: 'profile', width: 130 },
  { key: 'joiningDate', formOrder: 16, formLabel: 'Joining date', label: 'Joining Date', source: 'prof', kind: 'date', group: 'profile', health: true, importType: 'profile', width: 120 },
  { key: 'dob', formOrder: 3, formLabel: 'Date of birth', label: 'Date of Birth', source: 'prof', kind: 'date', group: 'personal', health: true, importType: 'profile', width: 120 },
  { key: 'gender', label: 'Gender', source: 'prof', kind: 'select', options: ['Male', 'Female'], group: 'personal', importType: 'profile', width: 100 },
  { key: 'basicSalary', label: 'Basic Salary', source: 'prof', kind: 'number', group: 'profile', health: true, importType: 'profile', width: 110 },
  { key: 'allowances', label: 'Allowances', source: 'prof', kind: 'number', group: 'profile', importType: 'profile', width: 110 },
  { key: 'totalSalary', label: 'Total Salary', source: 'prof', kind: 'number', group: 'profile', derived: true, importType: 'profile', width: 110 },

  // ── Personal & family (Employee Personal Information Form) ──
  { key: 'firstName', formOrder: 1, formLabel: 'Given name(s)', label: 'Given Name(s)', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 150 },
  { key: 'surname', formOrder: 2, formLabel: 'Surname', label: 'Surname', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 130 },
  { key: 'birthPlace', formOrder: 4, formLabel: 'Place of birth', label: 'Birth Place', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 130 },
  { key: 'maritalStatus', formOrder: 6, formLabel: 'Marital status', label: 'Marital Status', source: 'prof', kind: 'select', options: MARITAL_OPTIONS, group: 'personal', importType: 'profile', width: 110 },
  { key: 'fatherName', formOrder: 7, formLabel: "Father's name", label: "Father's Name", source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 160 },
  { key: 'motherName', formOrder: 8, formLabel: "Mother's name", label: "Mother's Name", source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 160 },
  { key: 'education', formOrder: 9, formLabel: 'Highest level of education', label: 'Highest Education', source: 'prof', kind: 'text', group: 'personal', importType: 'profile', width: 160 },
  { key: 'bloodGroup', formOrder: 10, formLabel: 'Blood group', label: 'Blood Group', source: 'prof', kind: 'select', options: BLOOD_GROUPS, group: 'personal', importType: 'profile', width: 100 },
  { key: 'name', formOrder: 22, formLabel: 'Employee name', label: 'Employee Name', source: 'emp', kind: 'text', group: 'basic', width: 200 },

  { key: 'emiratesId', formOrder: 13, formLabel: 'Emirates ID number', label: 'Emirates ID', source: 'prof', kind: 'text', group: 'ids', health: true, importType: 'profile', width: 170 },
  { key: 'emiratesIdExpiry', formOrder: 14, formLabel: 'Emirates ID expiry date', label: 'EID Expiry', source: 'prof', kind: 'date', group: 'ids', health: true, importType: 'profile', width: 120 },
  { key: 'homeCountryId', formOrder: 15, formLabel: 'Home country ID number', label: 'Home Country ID No', source: 'prof', kind: 'text', group: 'ids', importType: 'profile', width: 150 },
  { key: 'labourCardNo', label: 'Labour Card No', source: 'prof', kind: 'text', group: 'ids', health: true, importType: 'profile', width: 130 },
  { key: 'labourCardExpiry', label: 'Labour Card Expiry', source: 'prof', kind: 'date', group: 'ids', health: true, importType: 'profile', width: 130 },

  { key: 'paymentMode', label: 'Salary Paid By', source: 'prof', kind: 'select', options: ['WPS Bank', 'Cash'], group: 'bank', importType: 'profile', width: 120 },
  { key: 'personCode', label: 'Person Code (14 digits)', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 170 },
  { key: 'bankName', label: 'Bank Name', source: 'prof', kind: 'text', group: 'bank', importType: 'profile', width: 150 },
  { key: 'bankRoutingCode', label: 'Bank Routing Code (9)', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 150 },
  { key: 'iban', formOrder: 28, formLabel: 'UAE bank account IBAN', label: 'IBAN', source: 'prof', kind: 'text', group: 'bank', health: true, importType: 'profile', width: 220, upper: true },

  { key: 'phone', formOrder: 19, formLabel: 'UAE mobile number', label: 'Phone', source: 'emp', kind: 'text', group: 'contact', health: true, width: 130 },
  { key: 'emergencyName', formOrder: 25, formLabel: 'Emergency contact name', label: 'Emergency Contact', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 150 },
  { key: 'emergencyRelation', formOrder: 26, formLabel: 'Emergency contact relationship', label: 'Relation', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 100 },
  { key: 'emergencyPhone', formOrder: 27, formLabel: 'Emergency phone (with country code)', label: 'Emergency Phone', source: 'prof', kind: 'text', group: 'contact', health: true, importType: 'profile', width: 130 },
  { key: 'email', formOrder: 21, formLabel: 'Email address', label: 'Email', source: 'emp', kind: 'text', group: 'contact', importType: 'profile', width: 180 },
  { key: 'homeCountryPhone', formOrder: 20, formLabel: 'Home country mobile number', label: 'Home Country Mobile', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 140 },
  { key: 'homeAddress', formOrder: 24, formLabel: 'Permanent home country address', label: 'Home Country Address', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 200 },
  { key: 'uaeAddress', formOrder: 23, formLabel: 'Current UAE address', label: 'UAE Address', source: 'prof', kind: 'text', group: 'contact', importType: 'profile', width: 200 },

  // ── Workwear & declaration ──
  { key: 'tshirtSize', formOrder: 29, formLabel: 'T-shirt size', label: 'T-shirt Size', source: 'prof', kind: 'text', group: 'workwear', importType: 'profile', width: 100, upper: true },
  { key: 'safetyShoeSize', formOrder: 30, formLabel: 'Safety shoe size (with size system)', label: 'Safety Shoe Size', source: 'prof', kind: 'text', group: 'workwear', importType: 'profile', width: 150, upper: true },
  { key: 'formSigned', formOrder: 31, formLabel: 'Employee signature (signed?)', label: 'Form Signed', source: 'prof', kind: 'select', options: ['Yes', 'No'], group: 'workwear', importType: 'profile', width: 110 },
  { key: 'formSignedDate', formOrder: 32, formLabel: 'Date signed', label: 'Form Signed Date', source: 'prof', kind: 'date', group: 'workwear', importType: 'profile', width: 120 },
];

/** The columns of the Employee Personal Information Form, in the form's own order. */
export const FORM_FIELDS: FieldDef[] = FIELDS.filter(f => f.formOrder !== undefined).sort((a, b) => a.formOrder! - b.formOrder!);
export const FIELD_BY_KEY: Record<string, FieldDef> = Object.fromEntries(FIELDS.map(f => [f.key, f]));

/** Current stored value as a plain string (dates stay ISO yyyy-mm-dd). */
export function getValue(f: FieldDef, emp: Employee, prof?: HRProfile): string {
  if (f.key === 'totalSalary') {
    const b = prof?.basicSalary, a = prof?.allowances;
    return b === undefined && a === undefined ? '' : String(Math.round(((b || 0) + (a || 0)) * 100) / 100);
  }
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
