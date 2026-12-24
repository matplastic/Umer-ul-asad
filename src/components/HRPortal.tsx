import React, { useState, useMemo, useEffect } from 'react';
import { useFavoriteNav } from '../lib/favorites';
import * as XLSX from 'xlsx';
import { Employee, EmployeePunch, ViewRole, COMPANIES } from '../types';
import {
  Users, Clock, DollarSign, CalendarOff, AlertTriangle, BarChart2, Plus, Search, Trash2, Edit2,
  CheckCircle, XCircle, Check, X, Save, ShieldAlert, Stethoscope, KeyRound, Copy, RefreshCw,
  UserCog, EyeOff, Eye, Printer, Download, UserX, UploadCloud, MapPin, ShoppingCart, Receipt,
  Paperclip, CalendarRange, Building2, History, FileSpreadsheet,
} from 'lucide-react';
import { exportTablePdf } from '../lib/exportUtils';
import { dbGetEmployeePunchesInRange } from '../lib/firebaseService';
import { localDateStr, localDayOf } from '../lib/localDate';
import { applyListChanges } from '../lib/listMerge';
import { hrAdminCanSee, HR_ADMIN_BADGE_PREFIX } from '../lib/hrAdminMask';
import { chartTokens, chartAxisDefaults } from '../lib/chartTokens';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis,
  CartesianGrid, Tooltip as RechartsTooltip, Legend
} from 'recharts';

// Local (not UTC) date/month strings. Plain `new Date().toISOString().slice(0,10)`
// converts to UTC first, which rolls the date back a day for timezones ahead
// of UTC (UAE is UTC+4) during local early-morning hours, and was also the
// cause of Sundays landing on the wrong bar/tick in the attendance trend
// charts. Always use these instead of toISOString() for "just the date".
const localMonthStr = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// Common nationalities for the UAE workforce — shown as datalist suggestions
// on the passport form. Free text is still allowed, this is just for speed.
const PASSPORT_COUNTRIES = [
  'India', 'Pakistan', 'Bangladesh', 'Nepal', 'Sri Lanka', 'Philippines',
  'Egypt', 'Sudan', 'Jordan', 'Syria', 'Lebanon', 'Yemen',
  'UAE', 'Saudi Arabia', 'Oman', 'Kuwait', 'Bahrain', 'Qatar',
  'Indonesia', 'Ethiopia', 'Kenya', 'Uganda', 'Nigeria',
  'China', 'United Kingdom', 'United States', 'South Africa', 'Morocco', 'Tunisia',
].sort();
import { EmployeeAttendanceReport } from './EmployeeAttendanceReport';
import { HRDashboard } from './hr/HRDashboard';
import { HRShell, HR_NAV } from './hr/HRShell';
import { Employee360 } from './hr/Employee360';
import { DocumentsVault } from './hr/DocumentsVault';
import { DisciplineCases } from './hr/DisciplineCases';
import { RequestCenter } from './hr/RequestCenter';
import { SafetyTraining } from './hr/SafetyTraining';
import { PerformanceReviews } from './hr/PerformanceReviews';
import { LettersCenter } from './hr/LettersCenter';
import { AuditTrail } from './hr/AuditTrail';
import { Recruitment } from './hr/Recruitment';
import { FinalSettlement } from './hr/FinalSettlement';
import { EmployeeRelations } from './hr/EmployeeRelations';
import { Fleet } from './hr/Fleet';
import { ExcelImportHub } from './hr/ExcelImportHub';
import { LeaveBalanceHint } from './hr/LeaveBalance';
import { MonthRegister } from './hr/MonthRegister';
import { FollowUp } from './hr/FollowUp';
import { LeaveTracker } from './hr/LeaveTracker';
import { HolidayCalendar } from './hr/HolidayCalendar';
import { ExpiryReminders } from './hr/ExpiryReminders';
import { PayrollCompliance } from './hr/PayrollCompliance';
import { Expenses } from './hr/Expenses';
import { OvertimeSalary } from './hr/OvertimeSalary';
import { MasterSalarySheet } from './hr/MasterSalarySheet';
import { DataHealth } from './hr/DataHealth';
import { OrgManagerModal } from './hr/OrgManager';
import { QuickEntryGrid } from './hr/QuickEntryGrid';
import { CommandPalette } from './hr/CommandPalette';
import { HRToastHost, hrToast } from './hr/hrUi';
import { NameUpdateModal } from './hr/NameUpdateByCode';
import { DuplicateNamesModal } from './hr/DuplicateNames';
import { EmployeeSearchSelect } from './hr/EmployeeSearchSelect';
import { HRSandboxProvider, DemoRecords } from './hr/HRDemo';
import { buildFollowUps, employedOn, indexAttendance, isWeeklyOff, leaveRequestProblem, URGENT_KINDS } from '../lib/attendanceRegister';
import { Pager, usePager } from './ui/Pager';
import { useHRCollection, HRProfile, HRRequest, HRHoliday, loanDueIn, NORMAL_OT_RATE, normalOtRateOf, migrateHRSuiteIfNeeded, useOrgLists, mergeOptions, logAudit, LeaveDetails } from '../lib/hrStore';
import { composeLetter, exportLetterPdf } from '../lib/hrPdf';
import {
  listUserAccounts, createUserAccount, updateUserAccount,
  resetUserPassword, deactivateUserAccount, resetAllPasswords, getAllowedRoles, type AuthUser
} from '../lib/authClient';
import {
  dbFetchHRLeaves, dbSaveHRLeaves,
  dbFetchHRWarnings, dbSaveHRWarnings,
  dbFetchHRPayroll, dbSaveHRPayroll,
  dbFetchHRAccidents, dbSaveHRAccidents,
  dbFetchHRMedicals, dbSaveHRMedicals,
  dbFetchHRSiteDeployed, dbSaveHRSiteDeployed,
  dbFetchHRPurchaseRequests, dbSaveHRPurchaseRequests, dbSendHRPurchaseRequestEmail,
  subscribeToLiveState,
} from '../lib/firebaseService';
import { useTabReset } from '../hooks/useTabReset';

// ─── Types ────────────────────────────────────────────────────────────────────

interface LeaveRequest extends LeaveDetails {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: 'Annual' | 'Sick' | 'Unpaid' | 'Emergency' | 'Other';
  fromDate: string;
  toDate: string;
  days: number;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
}

interface Warning {
  id: string;
  employeeId: string;
  employeeName: string;
  type: 'Verbal' | 'Written' | 'Final';
  reason: string;
  issuedAt: string;
  issuedBy: string;
}

interface PayrollRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  month: string; // YYYY-MM
  baseSalary: number;
  allowances: number;
  // Overtime hours worked, split by rate. Pay for both is computed off the
  // basic salary's hourly rate (basic / 30 / 8), not off an arbitrary rate
  // typed in each time — normal OT is basic-hourly × normalOtRate, Sunday OT
  // is always basic-hourly × 1.50.
  normalOtHours: number;
  normalOtRate?: number; // missing on entries saved at the old 1.22 rate
  sundayOtHours: number;
  deductions: number;
  netSalary: number;
  status: 'Draft' | 'Paid';
  paidAt?: string;
  // Legacy fields kept only so payroll entries created before this change
  // still display correctly — new entries never write these.
  overtimeHours?: number;
  overtimeRate?: number;
}

const SUNDAY_OT_MULTIPLIER = 1.50;

// Standard basic-salary-based hourly rate: monthly basic / 30 days / 8 hours.
function hourlyRateFromBasic(basicSalary: number): number {
  return basicSalary / 30 / 8;
}

function computePayrollNet(p: {
  baseSalary?: number; allowances?: number;
  normalOtHours?: number; sundayOtHours?: number; deductions?: number;
}): { normalOtPay: number; sundayOtPay: number; net: number } {
  const hourly = hourlyRateFromBasic(p.baseSalary || 0);
  const normalOtPay = (p.normalOtHours || 0) * hourly * NORMAL_OT_RATE;
  const sundayOtPay = (p.sundayOtHours || 0) * hourly * SUNDAY_OT_MULTIPLIER;
  const net = (p.baseSalary || 0) + (p.allowances || 0) + normalOtPay + sundayOtPay - (p.deductions || 0);
  return { normalOtPay, sundayOtPay, net };
}

interface AccidentReport {
  id: string;
  date: string;
  employeeId: string;
  employeeName: string;
  department: string;
  description: string;
  actionTaken: string;
  status: 'Open' | 'Under Investigation' | 'Closed';
  createdAt: string;
}

interface MedicalRecord {
  id: string;
  date: string;
  employeeId: string;
  employeeName: string;
  disease: string;
  notes: string;
  approvedBy: string;
  createdAt: string;
}

// Office/accommodation item requests raised from HR — goes to the manager
// for email approval, then HR can print a PO for the purchaser and later
// attach the bill/invoice once bought.
interface HRPurchaseRequest {
  id: string;
  // Items submitted together from one HR "cart" share a batchId + one
  // approvalToken, so the manager gets ONE email with per-item Approve/
  // Reject for the whole batch instead of a separate email per item.
  batchId?: string | null;
  itemName: string;
  category: 'Office' | 'Accommodation' | 'Other';
  qty: number;
  unit: string;
  estimatedCost?: number | null;
  // Actual amount paid, entered alongside the bill once bought — spending
  // totals use this over estimatedCost whenever it's been filled in.
  actualCost?: number | null;
  purpose?: string | null;
  requestedByName: string;
  requestedAt: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvalToken: string;
  decidedByName?: string | null;
  decisionNotes?: string | null;
  decidedAt?: string | null;
  billFileName?: string | null;
  billDataUrl?: string | null;
  billUploadedAt?: string | null;
}

interface HRPortalProps {
  employees: Employee[];
  /** Everyone, used only to recognise the people in an uploaded sheet. Given when `employees` is a shortened list. */
  matchRoster?: Employee[];
  employeePunches: EmployeePunch[];
  onSaveEmployee: (emp: Employee) => void;
  onDeleteEmployee: (id: string) => void;
  /** Deletes several employees in one go (used by Find Duplicates). */
  onDeleteEmployeesBulk?: (ids: string[]) => void | Promise<void>;
  /** Gives one of two people with the same badge a new badge number. */
  onChangeEmployeeBadge?: (oldId: string, name: string, newId: string) => Promise<void>;
  onAddEmployeePunchesBulk?: (punches: EmployeePunch[]) => void;
  onAddEmployeesBulk?: (newStaff: Employee[]) => void | Promise<void>;
  onDeleteEmployeePunchesByDate?: (date: string) => void;
  currentUserName?: string;
  /** Called when HR changes the system-wide idle auto-logout duration. */
  onIdleTimeoutChange?: (minutes: number) => void;
  /** Editable list of company / visa-sponsor names, synced via Firestore. */
  companyList?: string[];
  onSaveCompanies?: (list: string[]) => void;
  /** 'executive' = the full HR Executive portal (everything).
   *  'admin' = HR Administration: only Attendance and Leave. */
  mode?: 'executive' | 'admin';
  /** Leaves HR for another portal. Not given when the account can only open HR. */
  onExitHR?: () => void;
}

// The only tabs the HR Administration portal shows.
const HR_ADMIN_TABS = ['attendance', 'leave'];
// Everything else is left out of its menu, search and saved tab. HR Executive has every screen.
const HR_ADMIN_HIDDEN_TABS = HR_NAV.flatMap(g => g.items).map(i => i.id).filter(id => !HR_ADMIN_TABS.includes(id));
// The suite screens, and their sample-data (DEMO) versions for HR Administration, which are not in its menu now.
const HR_SUITE_TAB_IDS = ['otcalc', 'mastersal', 'wps', 'expenses', 'holidays', 'reminders', 'health', 'grid', 'import', 'fleet', 'hrdash', 'emp360', 'docs', 'cases', 'requests', 'safety', 'reviews', 'letters', 'recruit', 'relations', 'settle', 'audit'];
const HR_DEMO_RECORD_TABS = ['passports', 'payroll', 'purchases', 'reports', 'accounts'];
const HR_RECORD_TAB_IDS = ['followup', 'directory', 'passports', 'attendance', 'payroll', 'leave', 'leavetracker', 'warnings', 'accidents', 'medical', 'purchases', 'reports', 'accounts'];

/**
 * The record tabs (Directory, Attendance, …) are written as closures inside HRPortal, so they get a
 * brand-new component identity on EVERY HRPortal render. Rendered as <DirectoryTab />, React would then
 * throw the old tab away and rebuild it each time the live Firestore sync echoes a save — wiping open
 * forms, filters and sub-views ("it goes back"). Rendering them through this stable host keeps the
 * tab's own state alive across those refreshes while still always showing the latest data.
 */
const StableTab: React.FC<{ render: () => React.ReactElement | null }> = ({ render }) => render();

// Remember the open tab (per portal) so even a full remount lands back on the same tab.
const tabStorageKey = (mode: string) => `hr_active_tab_${mode}`;
const readSavedTab = (mode: string): string => {
  const valid = mode === 'admin' ? HR_ADMIN_TABS : [...HR_RECORD_TAB_IDS, ...HR_SUITE_TAB_IDS];
  try { const v = sessionStorage.getItem(tabStorageKey(mode)); if (v && valid.includes(v)) return v; } catch { /* storage blocked */ }
  return mode === 'admin' ? 'attendance' : 'hrdash';
};

// A staff member currently deployed to a site/factory job away from the
// badge machine. While listed here, Attendance excludes them from the
// absent count/report instead of flagging them absent.
interface SiteDeployedEntry {
  id: string;
  employeeId: string;
  employeeName: string;
  deployedAt: string;
  returnedAt?: string; // set when staff comes back — keeps the record as
  // history instead of deleting it, so past dates still know they were
  // deployed (and therefore not absent) between deployedAt and returnedAt.
  note?: string;
}

// True if an entry covers the given yyyy-mm-dd date, i.e. the employee was
// away on-site that day. deployedAt/returnedAt are full ISO timestamps —
// only the date portion is compared so the deployment day itself and the
// return day itself both count correctly.
const isDeployedOnDate = (entry: SiteDeployedEntry, dateStr: string) => {
  const startDate = localDayOf(entry.deployedAt);
  if (dateStr < startDate) return false;
  if (entry.returnedAt) {
    const endDate = localDayOf(entry.returnedAt);
    // The return day itself is back-at-factory, so it no longer counts as
    // deployed — exclude dates on/after the return date.
    if (dateStr >= endDate) return false;
  }
  return true;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const uid = () => `hr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

const daysBetween = (a: string, b: string) => {
  const diff = new Date(b).getTime() - new Date(a).getTime();
  return Math.max(1, Math.ceil(diff / 86400000) + 1);
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const fmtCurrency = (n: number) =>
  new Intl.NumberFormat('en-AE', { style: 'currency', currency: 'AED', maximumFractionDigits: 0 }).format(n);

// Normalizes a raw Excel/CSV cell into an ISO "YYYY-MM-DD" date string.
// Handles Excel serial date numbers as well as DD/MM/YYYY, MM/DD/YYYY and
// YYYY-MM-DD text formats.
const normalizeExcelDate = (raw: string): string => {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (!isNaN(Number(trimmed)) && Number(trimmed) > 30000) {
    const d = XLSX.SSF.parse_date_code(Number(trimmed));
    return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const parts = trimmed.split(/[-\/]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    if (parts[2].length === 4) return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
  }
  return trimmed;
};

const findColIdx = (headers: string[], candidates: string[]): number =>
  headers.findIndex(h => candidates.some(c => h === c || h.includes(c)));

// Fields on Employee that the Excel import can fill (directory + passport).
// key = Employee field, label = shown in the preview table.
const IMPORT_FIELDS: { key: keyof Employee; label: string; isDate?: boolean }[] = [
  { key: 'department', label: 'Department' },
  { key: 'role', label: 'Role' },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'companyName', label: 'Company' },
  { key: 'visaExpiryDate', label: 'Visa Expiry', isDate: true },
  { key: 'passportNumber', label: 'Passport No.' },
  { key: 'passportCountry', label: 'Passport Country' },
  { key: 'passportIssueDate', label: 'Passport Issue', isDate: true },
  { key: 'passportExpiryDate', label: 'Passport Expiry', isDate: true },
  { key: 'notes', label: 'Notes' },
];

interface ImportPreviewRow {
  key: string; // badge id used for React key
  action: 'update' | 'add';
  employee: Employee; // final merged/new employee to save
  changedFields: string[]; // labels of fields that will be filled in (update) or all filled (add)
}

// ─── Shared Excel Import Modal (Employee Directory + Passport details) ────────
// Adds brand-new employees fully from the sheet, and for employees already in
// the system only fills in fields that are currently EMPTY — it never
// overwrites data that's already there.
const EmployeeExcelImportModal = ({ employees, canEdit, onImport, onClose }: {
  employees: Employee[];
  /** Rows for badge numbers this portal may not edit are skipped and counted. */
  canEdit?: (badge: string) => boolean;
  onImport: (rows: Employee[]) => void | Promise<void>;
  onClose: () => void;
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [skipped, setSkipped] = useState(0);

  const buildPreview = (rawHeaders: string[], rows: string[][]) => {
    const headers = rawHeaders.map(h => String(h || '').trim().toLowerCase().replace(/[\s_\-\.]/g, ''));
    const badgeIdx = findColIdx(headers, ['badgenumber', 'badge', 'id', 'employeeno', 'employeeid']);
    const nameIdx = findColIdx(headers, ['employeename', 'name', 'employee']);
    const deptIdx = findColIdx(headers, ['department', 'dept']);
    const roleIdx = findColIdx(headers, ['role', 'designation', 'jobtitle', 'position']);
    const emailIdx = findColIdx(headers, ['email']);
    const phoneIdx = findColIdx(headers, ['phone', 'mobile', 'contact']);
    const companyIdx = findColIdx(headers, ['company', 'companyname', 'visasponsor', 'sponsor']);
    const visaExpIdx = findColIdx(headers, ['visaexpiry', 'visaexpirydate', 'visaexp']);
    const passNoIdx = findColIdx(headers, ['passportnumber', 'passportno', 'passport']);
    const passCountryIdx = findColIdx(headers, ['passportcountry', 'nationality', 'country']);
    const passIssueIdx = findColIdx(headers, ['passportissuedate', 'passportissue', 'issuedate']);
    const passExpIdx = findColIdx(headers, ['passportexpirydate', 'passportexpiry', 'passportexp', 'expirydate']);
    const notesIdx = findColIdx(headers, ['notes', 'remarks']);

    if (badgeIdx === -1 && nameIdx === -1) {
      setError('Unable to map columns. Please make sure the sheet has a "Badge/ID" and/or "Name" column.');
      return;
    }

    const previewRows: ImportPreviewRow[] = [];
    const seenInFile = new Set<string>();
    let skippedRows = 0;

    rows.forEach((cells, i) => {
      if (!cells || cells.length === 0) return;
      const get = (idx: number) => (idx !== -1 && cells[idx] !== undefined ? String(cells[idx]).trim() : '');
      const rawBadge = get(badgeIdx);
      const rawName = get(nameIdx);
      if (!rawBadge && !rawName) return;
      // Skip an accidental repeated header row.
      if (rawBadge.toLowerCase() === 'badge' || rawName.toLowerCase() === 'name') return;

      const dedupeKey = (rawBadge || rawName).toLowerCase();
      if (seenInFile.has(dedupeKey)) return;
      seenInFile.add(dedupeKey);

      const matched = employees.find(emp =>
        (rawBadge && emp.id.toLowerCase() === rawBadge.toLowerCase()) ||
        (rawName && emp.name.toLowerCase().replace(/\s/g, '') === rawName.toLowerCase().replace(/\s/g, ''))
      );

      if (canEdit && !canEdit(matched ? matched.id : rawBadge)) { skippedRows++; return; }

      const incoming: Partial<Employee> = {
        department: get(deptIdx) || undefined,
        role: get(roleIdx) || undefined,
        email: get(emailIdx) || undefined,
        phone: get(phoneIdx) || undefined,
        companyName: get(companyIdx) || undefined,
        visaExpiryDate: get(visaExpIdx) ? normalizeExcelDate(get(visaExpIdx)) : undefined,
        passportNumber: get(passNoIdx) || undefined,
        passportCountry: get(passCountryIdx) || undefined,
        passportIssueDate: get(passIssueIdx) ? normalizeExcelDate(get(passIssueIdx)) : undefined,
        passportExpiryDate: get(passExpIdx) ? normalizeExcelDate(get(passExpIdx)) : undefined,
        notes: get(notesIdx) || undefined,
      };

      if (matched) {
        // Existing employee: only fill fields that are CURRENTLY empty.
        const changedFields: string[] = [];
        const merged: Employee = { ...matched };
        IMPORT_FIELDS.forEach(({ key, label }) => {
          const current = (matched as any)[key];
          const isEmpty = current === null || current === undefined || String(current).trim() === '';
          const incomingVal = (incoming as any)[key];
          if (isEmpty && incomingVal) {
            (merged as any)[key] = incomingVal;
            changedFields.push(label);
          }
        });
        if (changedFields.length > 0) {
          previewRows.push({ key: matched.id, action: 'update', employee: merged, changedFields });
        }
      } else {
        // New employee: needs at least a name; department defaults if missing.
        if (!rawName) return;
        const newEmp: Employee = {
          id: rawBadge || uid(),
          name: rawName,
          department: incoming.department || 'Production',
          role: incoming.role || null,
          email: incoming.email || null,
          phone: incoming.phone || null,
          notes: incoming.notes || null,
          nonPunching: false,
          companyName: incoming.companyName || null,
          visaExpiryDate: incoming.visaExpiryDate || null,
          passportNumber: incoming.passportNumber || null,
          passportCountry: incoming.passportCountry || null,
          passportIssueDate: incoming.passportIssueDate || null,
          passportExpiryDate: incoming.passportExpiryDate || null,
          createdAt: new Date().toISOString(),
        };
        previewRows.push({
          key: newEmp.id,
          action: 'add',
          employee: newEmp,
          changedFields: IMPORT_FIELDS.filter(f => (incoming as any)[f.key]).map(f => f.label),
        });
      }
    });

    setPreview(previewRows);
    setSkipped(skippedRows);
    setError(null);
  };

  const handleFile = (f: File) => {
    setFileName(f.name);
    setError(null);
    setDone(null);
    const ext = f.name.split('.').pop()?.toLowerCase();
    const reader = new FileReader();
    if (ext === 'xlsx' || ext === 'xls') {
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const wb = XLSX.read(data, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];
          if (rows.length < 2) { setError('The selected Excel file is empty.'); return; }
          const headerRowIdx = rows.findIndex(r => r && r.length > 0);
          buildPreview(rows[headerRowIdx].map((h: any) => String(h || '')), rows.slice(headerRowIdx + 1));
        } catch (err: any) {
          setError('Failed to process Excel file: ' + err.message);
        }
      };
      reader.readAsArrayBuffer(f);
    } else {
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) { setError('The selected file is empty or unreadable.'); return; }
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) { setError('File has no content rows.'); return; }
        const delim = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
        const parseLine = (line: string) => {
          const out: string[] = []; let cur = ''; let inside = false;
          for (const ch of line) {
            if (ch === '"' || ch === "'") inside = !inside;
            else if (ch === delim && !inside) { out.push(cur.trim().replace(/^['"]|['"]$/g, '')); cur = ''; }
            else cur += ch;
          }
          out.push(cur.trim().replace(/^['"]|['"]$/g, ''));
          return out;
        };
        buildPreview(parseLine(lines[0]), lines.slice(1).map(parseLine));
      };
      reader.readAsText(f);
    }
  };

  const confirmImport = async () => {
    if (!preview || preview.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      // CRITICAL FIX: this now actually WAITS for the Firestore write to
      // finish and checks whether it succeeded, instead of assuming success
      // the instant the function was called. Previously "Done" showed up
      // regardless of whether the save actually worked — which is exactly
      // why an import could look successful, then silently vanish on the
      // next refresh once the real (unsaved) data loaded from Firestore.
      await onImport(preview.map(r => r.employee));
      const updated = preview.filter(r => r.action === 'update').length;
      const added = preview.filter(r => r.action === 'add').length;
      setDone(`Done — ${updated} existing employee${updated === 1 ? '' : 's'} filled in, ${added} new employee${added === 1 ? '' : 's'} added. Saved to Firestore.`);
      setTimeout(onClose, 2500);
    } catch (err: any) {
      // Do NOT close the modal and do NOT claim success — tell the user
      // plainly that the save failed so they know to retry instead of
      // walking away thinking the import worked.
      setError(`Import failed to save: ${err?.message || err}. Nothing was saved — please check your connection and try again.`);
    } finally {
      setSaving(false);
    }
  };

  const updateCount = preview?.filter(r => r.action === 'update').length || 0;
  const addCount = preview?.filter(r => r.action === 'add').length || 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-black text-slate-800 flex items-center gap-2">
            <UploadCloud className="h-4 w-4 text-violet-600" /> Import Employee &amp; Passport Details
          </h3>
          <button onClick={onClose}><X className="h-5 w-5 text-slate-400 hover:text-slate-600" /></button>
        </div>

        {!preview ? (
          <>
            <p className="text-xs text-slate-500">
              Existing employees (matched by Badge/ID or Name) only get their <strong>missing</strong> fields filled in — nothing already saved gets overwritten. Rows that don't match anyone become new employees.
            </p>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => { e.preventDefault(); setDragActive(false); const f = e.dataTransfer.files?.[0]; if (f) handleFile(f); }}
              onClick={() => document.getElementById('hr_directory_import_input')?.click()}
              className={`border-2 border-dashed rounded-xl py-8 text-center cursor-pointer transition-colors ${dragActive ? 'border-violet-500 bg-violet-50' : 'border-slate-200 hover:border-violet-300'}`}
            >
              <input
                id="hr_directory_import_input" type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
              />
              <UploadCloud className="h-6 w-6 text-slate-300 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-500">Drop the Excel/CSV file here, or click to browse</p>
              <p className="text-[10px] text-slate-400 mt-1">
                Columns: Badge/ID, Name, Department, Role, Email, Phone, Company, Visa Expiry, Passport Number, Passport Country, Passport Issue Date, Passport Expiry Date, Notes
              </p>
            </div>
            {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
          </>
        ) : done ? (
          <div className="text-center py-8">
            <CheckCircle className="h-10 w-10 text-emerald-500 mx-auto mb-3" />
            <p className="text-sm font-bold text-slate-700">{done}</p>
          </div>
        ) : (
          <>
            <div className="bg-slate-50 rounded-lg p-3 text-xs flex flex-wrap gap-x-4 gap-y-1 items-center">
              <span>File: <span className="font-mono font-bold text-slate-700">{fileName}</span></span>
              <span className="text-amber-700 font-bold">{updateCount} to update</span>
              <span className="text-emerald-700 font-bold">{addCount} to add</span>
              {skipped > 0 && <span className="text-slate-500 font-bold">{skipped} skipped (badge does not start with {HR_ADMIN_BADGE_PREFIX})</span>}
            </div>
            {preview.length === 0 ? (
              <p className="text-center py-8 text-slate-400 text-sm">{skipped > 0 ? 'Nothing to import for the employees this portal can edit.' : 'Nothing to import — every row already matches complete existing records.'}</p>
            ) : (
              <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {preview.map(row => (
                  <div key={row.key} className="px-3 py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate">
                        {row.employee.name}
                        <span className={`ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full border align-middle ${row.action === 'add' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                          {row.action === 'add' ? 'New' : 'Update'}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">{row.employee.id}</p>
                      {row.changedFields.length > 0 && (
                        <p className="text-[11px] text-slate-500 mt-0.5">Fills: {row.changedFields.join(', ')}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2 pt-2">
              <button
                onClick={confirmImport}
                disabled={preview.length === 0 || saving}
                className="flex-1 bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white font-bold py-2 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Save className="h-4 w-4" /> {saving ? 'Saving to Firestore…' : 'Confirm Import'}
              </button>
              <button
                onClick={() => { setPreview(null); setFileName(null); }}
                className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50"
              >
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

// ─── Sub-components ───────────────────────────────────────────────────────────

// Stat card
const StatCard = ({ icon, label, value, sub, color }: {
  icon: React.ReactNode; label: string; value: string | number; sub?: string; color: string;
}) => (
  <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-4 shadow-sm">
    <div className={`p-3 rounded-xl ${color}`}>{icon}</div>
    <div>
      <p className="text-xs text-slate-500 font-medium uppercase tracking-wider">{label}</p>
      <p className="text-2xl font-black text-slate-800">{value}</p>
      {sub && <p className="text-xs text-slate-400">{sub}</p>}
    </div>
  </div>
);

// Daily Attendance Sheet Upload — parses an Excel/CSV export from the badge
// machine software and turns it into IN/OUT punch records. Supports columns:
// BadgeNumber, EmployeeName, AttendanceDate, ActualCheckIn, ActualCheckOut,
// DayOff, CheckInDeviceName (case/spacing-insensitive header matching).
const AttendanceUploadPanel = ({
  employees, partialView = false, selectedDate, onDateDetected,
  onAddEmployeePunchesBulk, onAddEmployeesBulk, onDeleteEmployeePunchesByDate,
}: {
  employees: Employee[];
  /** True when the screen shows only some employees, while a sheet still covers everyone. */
  partialView?: boolean;
  selectedDate: string;
  onDateDetected: (date: string) => void;
  onAddEmployeePunchesBulk?: (punches: EmployeePunch[]) => void;
  onAddEmployeesBulk?: (newStaff: Employee[]) => void | Promise<void>;
  onDeleteEmployeePunchesByDate?: (date: string) => void;
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<any[]>([]);
  const [status, setStatus] = useState<{ type: 'idle' | 'success' | 'error'; message: string } | null>(null);
  const [autoOnboard, setAutoOnboard] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  const findCol = (headers: string[], names: string[]) => headers.findIndex(h => names.includes(h));

  const normalizeDate = (rawDate: string): string => {
    if (!rawDate) return '';
    if (!isNaN(Number(rawDate)) && Number(rawDate) > 30000) {
      const d = XLSX.SSF.parse_date_code(Number(rawDate));
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
    const parts = rawDate.split(/[-\/]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) return `${parts[0]}-${parts[1]}-${parts[2]}`;
      if (parts[2].length === 4) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return rawDate;
  };

  const parseRows = (rawHeaders: string[], rows: string[][]) => {
    const headers = rawHeaders.map(h => String(h || '').trim().toLowerCase().replace(/[\s_\-]/g, ''));
    const badgeIdx = findCol(headers, ['badgenumber', 'badge', 'id', 'employeeno']);
    const nameIdx = findCol(headers, ['employeename', 'name', 'employee']);
    const deptIdx = findCol(headers, ['departmentname', 'department', 'dept']);
    const dateIdx = findCol(headers, ['attendancedate', 'date', 'attendance']);
    const inIdx = findCol(headers, ['actualcheckin', 'checkin', 'timein', 'in']);
    const outIdx = findCol(headers, ['actualcheckout', 'checkout', 'timeout', 'out']);
    const deviceIdx = headers.findIndex(h => h.includes('checkindevicename') || h.includes('device') || h.includes('machine'));

    if (badgeIdx === -1 && nameIdx === -1) {
      setStatus({ type: 'error', message: 'Unable to map columns. Please ensure "BadgeNumber" and/or "EmployeeName" columns exist.' });
      return;
    }

    const parsed: any[] = [];
    let detectedDate = '';
    rows.forEach((cells, i) => {
      if (!cells || cells.length === 0) return;
      const rawBadge = badgeIdx !== -1 && cells[badgeIdx] !== undefined ? String(cells[badgeIdx]).trim() : '';
      const rawName = nameIdx !== -1 && cells[nameIdx] !== undefined ? String(cells[nameIdx]).trim() : '';
      const rawDept = deptIdx !== -1 && cells[deptIdx] !== undefined ? String(cells[deptIdx]).trim() : 'Production';
      const rawDate = dateIdx !== -1 && cells[dateIdx] !== undefined ? String(cells[dateIdx]).trim() : '';
      const rawIn = inIdx !== -1 && cells[inIdx] !== undefined ? String(cells[inIdx]).trim() : '00:00';
      const rawOut = outIdx !== -1 && cells[outIdx] !== undefined ? String(cells[outIdx]).trim() : '00:00';
      const rawDevice = deviceIdx !== -1 && cells[deviceIdx] !== undefined ? String(cells[deviceIdx]).trim() : 'Device_2';

      if (!rawBadge && !rawName) return;
      if (rawBadge.toLowerCase().includes('badge') || rawName.toLowerCase().includes('name') || rawBadge.toLowerCase().includes('statistics')) return;

      const normalizedDate = normalizeDate(rawDate);
      if (normalizedDate && !detectedDate) detectedDate = normalizedDate;

      const matched = employees.find(emp =>
        (rawBadge && emp.id.toLowerCase() === rawBadge.toLowerCase()) ||
        (rawName && emp.name.toLowerCase().replace(/\s/g, '') === rawName.toLowerCase().replace(/\s/g, ''))
      );

      parsed.push({
        badgeNumber: rawBadge || (matched ? matched.id : `emp_${Date.now()}_${i}`),
        employeeName: rawName || (matched ? matched.name : 'Unknown Worker'),
        department: rawDept || (matched ? matched.department : 'Production'),
        date: normalizedDate || selectedDate,
        checkIn: rawIn && rawIn !== '00:00' && rawIn !== 'Absent' ? rawIn : null,
        checkOut: rawOut && rawOut !== '00:00' && rawOut !== 'Absent' ? rawOut : null,
        device: rawDevice,
        isNew: !matched,
      });
    });

    if (detectedDate) onDateDetected(detectedDate);
    setParsedRows(parsed);
    setStatus({ type: 'idle', message: `Parsed ${parsed.length} worker logs. Ready to import.` });
  };

  const handleFile = (f: File) => {
    setFile(f);
    const ext = f.name.split('.').pop()?.toLowerCase();
    const reader = new FileReader();
    if (ext === 'xlsx' || ext === 'xls') {
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const wb = XLSX.read(data, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];
          if (rows.length < 2) { setStatus({ type: 'error', message: 'The selected Excel file is empty.' }); return; }
          const headerRowIdx = rows.findIndex(r => r && r.length > 0);
          parseRows(rows[headerRowIdx].map(h => String(h || '')), rows.slice(headerRowIdx + 1));
        } catch (err: any) {
          setStatus({ type: 'error', message: 'Failed to process Excel file: ' + err.message });
        }
      };
      reader.readAsArrayBuffer(f);
    } else {
      reader.onload = (e) => {
        const text = e.target?.result as string;
        if (!text) { setStatus({ type: 'error', message: 'The selected file is empty or unreadable.' }); return; }
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (lines.length < 2) { setStatus({ type: 'error', message: 'File has no content rows.' }); return; }
        const delim = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
        const parseLine = (line: string) => {
          const out: string[] = []; let cur = ''; let inside = false;
          for (const ch of line) {
            if (ch === '"' || ch === "'") inside = !inside;
            else if (ch === delim && !inside) { out.push(cur.trim().replace(/^['"]|['"]$/g, '')); cur = ''; }
            else cur += ch;
          }
          out.push(cur.trim().replace(/^['"]|['"]$/g, ''));
          return out;
        };
        parseRows(parseLine(lines[0]), lines.slice(1).map(parseLine));
      };
      reader.readAsText(f);
    }
  };

  const confirmImport = () => {
    if (parsedRows.length === 0) return;
    const punches: EmployeePunch[] = [];
    const newWorkers: Employee[] = [];

    parsedRows.forEach((row, index) => {
      if (row.isNew && autoOnboard && !newWorkers.some(w => w.id === row.badgeNumber)) {
        newWorkers.push({ id: row.badgeNumber, name: row.employeeName, department: row.department, role: 'Operator', createdAt: new Date().toISOString() });
      }
      const mkPunch = (time: string, type: 'IN' | 'OUT'): EmployeePunch => {
        const [h, m] = time.split(':');
        const d = new Date(row.date);
        d.setHours(parseInt(h, 10) || 0, parseInt(m, 10) || 0, 0, 0);
        return {
          id: `punch_${Date.now()}_${type.toLowerCase()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
          employeeId: row.badgeNumber, employeeName: row.employeeName, punchType: type,
          timestamp: d.toISOString(), machineId: row.device || 'Main Shop Entrance', date: row.date,
        };
      };
      if (row.checkIn) punches.push(mkPunch(row.checkIn, 'IN'));
      if (row.checkOut) punches.push(mkPunch(row.checkOut, 'OUT'));
    });

    try {
      if (newWorkers.length > 0) onAddEmployeesBulk?.(newWorkers);
      if (punches.length > 0) onAddEmployeePunchesBulk?.(punches);
      setStatus({ type: 'success', message: `Imported ${punches.length} punches. ${newWorkers.length} new workers added to Directory.` });
      setTimeout(() => { setParsedRows([]); setFile(null); setStatus(null); }, 4000);
    } catch (err: any) {
      setStatus({ type: 'error', message: `Import failed: ${err?.message || String(err)}` });
    }
  };

  const presentCount = parsedRows.filter(r => r.checkIn).length;
  const absentCount = parsedRows.filter(r => !r.checkIn).length;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h4 className="text-xs font-black text-slate-700 uppercase tracking-wide flex items-center gap-2">
          <UploadCloud className="h-4 w-4 text-violet-600" /> Upload Daily Attendance Sheet
        </h4>
        {onDeleteEmployeePunchesByDate && (
          <button
            onClick={() => { if (window.confirm(`Clear all punches saved for ${fmtDate(selectedDate)}?${partialView ? '\n\nThis clears the day for ALL employees, including those not shown in this portal.' : ''}`)) onDeleteEmployeePunchesByDate(selectedDate); }}
            className="text-[11px] font-bold text-rose-500 hover:text-rose-700 flex items-center gap-1 cursor-pointer"
          ><Trash2 className="h-3 w-3" /> Clear punches for {fmtDate(selectedDate)}</button>
        )}
      </div>

      {parsedRows.length === 0 ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => { e.preventDefault(); setDragActive(false); const f = e.dataTransfer.files?.[0]; if (f) handleFile(f); }}
          onClick={() => document.getElementById('hr_attendance_file_input')?.click()}
          className={`border-2 border-dashed rounded-xl py-8 text-center cursor-pointer transition-colors ${dragActive ? 'border-violet-500 bg-violet-50' : 'border-slate-200 hover:border-violet-300'}`}
        >
          <input
            id="hr_attendance_file_input" type="file" accept=".xlsx,.xls,.csv" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
          />
          <UploadCloud className="h-6 w-6 text-slate-300 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-500">Drop the attendance sheet here, or click to browse</p>
          <p className="text-[10px] text-slate-400 mt-1">Columns: BadgeNumber, EmployeeName, AttendanceDate, ActualCheckIn, ActualCheckOut, CheckInDeviceName</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-slate-50 rounded-lg p-3 text-xs flex flex-wrap gap-x-4 gap-y-1 items-center">
            <span>File: <span className="font-mono font-bold text-slate-700">{file?.name}</span></span>
            <span>Total: <span className="font-mono font-bold text-slate-700">{parsedRows.length}</span></span>
            <span className="text-emerald-700">Present: <span className="font-mono font-bold">{presentCount}</span></span>
            <span className="text-rose-600">No punch: <span className="font-mono font-bold">{absentCount}</span></span>
            <span className="text-amber-600">New workers: <span className="font-mono font-bold">{parsedRows.filter(r => r.isNew).length}</span></span>
          </div>

          {status && (
            <div className={`text-xs font-semibold rounded-lg px-3 py-2 ${status.type === 'error' ? 'bg-rose-50 text-rose-700 border border-rose-200' : status.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-sky-50 text-sky-700 border border-sky-200'}`}>
              {status.message}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {parsedRows.some(r => r.isNew) && (
              <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input type="checkbox" checked={autoOnboard} onChange={(e) => setAutoOnboard(e.target.checked)} />
                Auto-add new workers to Directory
              </label>
            )}
            <button onClick={confirmImport} className="bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer">
              <Check className="h-3.5 w-3.5" /> Import {presentCount + parsedRows.filter(r => r.checkOut).length} Punches
            </button>
            <button onClick={() => { setParsedRows([]); setFile(null); setStatus(null); }} className="text-xs font-bold text-slate-400 hover:text-slate-600 cursor-pointer">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// Site/Factory Deployment — staff temporarily sent off-site are listed here
// so Attendance stops counting them as absent. Removing a name puts them
// straight back under normal present/absent tracking from the next sheet.
const SiteDeploymentPanel = ({
  employees, siteDeployed, saveSiteDeployed,
}: {
  employees: Employee[];
  siteDeployed: SiteDeployedEntry[];
  saveSiteDeployed: (list: SiteDeployedEntry[]) => void;
}) => {
  const [pickId, setPickId] = useState('');
  const [note, setNote] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  // Backdating support — lets you log a trip that already happened (e.g. to
  // correct a past date range that got wrongly marked Absent) instead of
  // only ever starting "now". Leave "To" empty to add them as currently away.
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Only currently-away staff count as "deployed" for picking/availability —
  // returned entries are kept only as history.
  const activeDeployed = siteDeployed.filter(d => !d.returnedAt);
  const historyDeployed = siteDeployed.filter(d => d.returnedAt)
    .sort((a, b) => (b.returnedAt || '').localeCompare(a.returnedAt || ''));

  const available = employees.filter(e => !activeDeployed.some(d => d.employeeId === e.id));

  const add = () => {
    if (!pickId) return;
    const emp = employees.find(e => e.id === pickId);
    if (!emp) return;
    // fromDate/toDate default to "today" / "still away" when left blank, so
    // this still works exactly like before for a normal same-day add.
    const deployedAt = fromDate ? new Date(fromDate + 'T00:00:00').toISOString() : new Date().toISOString();
    const returnedAt = toDate ? new Date(toDate + 'T00:00:00').toISOString() : undefined;
    saveSiteDeployed([
      { id: uid(), employeeId: emp.id, employeeName: emp.name, deployedAt, returnedAt, note: note.trim() || undefined },
      ...siteDeployed,
    ]);
    setPickId(''); setNote(''); setFromDate(''); setToDate('');
  };

  // IMPORTANT: this used to delete the record outright, which erased any
  // trace that the person had ever been deployed. Because Attendance has no
  // other date-stamped record of a site trip, every day of that trip would
  // then read back as absent once the entry was gone. Instead, mark it
  // returned (soft-remove) — Attendance still knows to exclude the dates
  // between deployedAt and returnedAt from the absent list, and normal
  // badge-based tracking resumes from returnedAt onward.
  const markReturned = (id: string) =>
    saveSiteDeployed(siteDeployed.map(d => d.id === id ? { ...d, returnedAt: new Date().toISOString() } : d));

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-3">
      <h4 className="text-xs font-black text-slate-700 uppercase tracking-wide flex items-center gap-2">
        <MapPin className="h-4 w-4 text-sky-600" /> Site / Factory Deployment ({activeDeployed.length})
      </h4>
      <p className="text-[11px] text-slate-400">
        Add staff sent to a site or another factory here — they're excluded from the absent list for every day they're listed. Mark them returned once they're back; past days stay correctly explained instead of turning into absences.
      </p>

      <div className="flex flex-wrap gap-2 items-center">
        <EmployeeSearchSelect employees={available} value={pickId} onChange={id => setPickId(id)} accent="violet" placeholder="Select employee…" className="flex-1 min-w-[180px]" />
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Site / note (optional)" className="border border-slate-200 rounded-lg px-3 py-2 text-sm flex-1 min-w-[160px]" />
        <button onClick={add} disabled={!pickId} className="bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white font-bold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex items-center gap-1.5 text-xs">
          <label className="text-slate-400 font-semibold">From</label>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <label className="text-slate-400 font-semibold">To (optional)</label>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
        </div>
        <span className="text-[10px] text-slate-400">Leave both blank to start them as deployed today. Fill both in to log a past trip that's already over — useful for backfilling a trip that got recorded wrong.</span>
      </div>

      {activeDeployed.length > 0 && (
        <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg overflow-hidden">
          {activeDeployed.map(d => (
            <div key={d.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <div>
                <span className="font-semibold text-slate-800">{d.employeeName}</span>
                {d.note && <span className="text-xs text-slate-400 ml-2">{d.note}</span>}
                <span className="text-[10px] text-slate-300 ml-2">since {fmtDate(d.deployedAt)}</span>
              </div>
              <button onClick={() => markReturned(d.id)} className="text-rose-400 hover:text-rose-600 cursor-pointer text-[11px] font-bold flex items-center gap-1" title="Mark returned — resumes normal attendance tracking from today">
                <X className="h-4 w-4" /> Mark returned
              </button>
            </div>
          ))}
        </div>
      )}

      {historyDeployed.length > 0 && (
        <div>
          <button onClick={() => setShowHistory(s => !s)} className="text-[11px] text-slate-400 underline cursor-pointer">
            {showHistory ? 'Hide' : 'Show'} deployment history ({historyDeployed.length})
          </button>
          {showHistory && (
            <div className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-lg overflow-hidden">
              {historyDeployed.map(d => (
                <div key={d.id} className="flex items-center justify-between px-3 py-2 text-xs text-slate-500">
                  <div>
                    <span className="font-semibold text-slate-700">{d.employeeName}</span>
                    {d.note && <span className="ml-2 text-slate-400">{d.note}</span>}
                  </div>
                  <span className="text-[10px] text-slate-300">{fmtDate(d.deployedAt)} → {fmtDate(d.returnedAt!)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ─── Main Component ───────────────────────────────────────────────────────────

export const HRPortal: React.FC<HRPortalProps> = ({
  employees,
  employeePunches,
  onSaveEmployee,
  onDeleteEmployee,
  onDeleteEmployeesBulk,
  onAddEmployeePunchesBulk,
  onAddEmployeesBulk,
  onDeleteEmployeePunchesByDate,
  currentUserName,
  onIdleTimeoutChange,
  companyList,
  onSaveCompanies,
  onChangeEmployeeBadge,
  mode = 'executive',
  onExitHR,
  matchRoster = employees,
}) => {
  const isAdmin = mode === 'admin';
  const [activeTab, setActiveTab] = useState<'followup' | 'otcalc' | 'mastersal' | 'wps' | 'expenses' | 'holidays' | 'reminders' | 'health' | 'grid' | 'import' | 'fleet' | 'recruit' | 'settle' | 'relations' | 'hrdash' | 'emp360' | 'docs' | 'cases' | 'requests' | 'safety' | 'reviews' | 'letters' | 'audit' | 'directory' | 'passports' | 'attendance' | 'payroll' | 'leave' | 'leavetracker' | 'warnings' | 'accidents' | 'medical' | 'purchases' | 'reports' | 'accounts'>(() => readSavedTab(mode) as any);
  // HR-managed department list (companies come from App via companyList)
  const { departments: savedDepartments, saveDepartments } = useOrgLists();
  useFavoriteNav(isAdmin ? 'hr_admin' : 'hr_portal', activeTab, setActiveTab);
  const { select: selectTab, resetKey: tabResetKey } = useTabReset(activeTab, setActiveTab);
  useEffect(() => { try { sessionStorage.setItem(tabStorageKey(mode), activeTab); } catch { /* ignore */ } }, [activeTab, mode]);

  // HR Suite: requests are read here so Payroll can pick up approved overtime and loan installments.
  const hrReqC = useHRCollection<HRRequest>('hrRequests', !isAdmin);

  // Holiday Calendar days (Public / Company) are days off: nobody is counted absent on them.
  // 'Optional' holidays are not a day off for everyone, so they are ignored here.
  const hrHolidaysC = useHRCollection<HRHoliday>('hrHolidays');
  const calendarHolidayOn = (iso: string): HRHoliday | undefined =>
    hrHolidaysC.items.find(h => h.kind !== 'Optional' && iso >= h.date && iso <= (h.endDate && h.endDate >= h.date ? h.endDate : h.date));

  // Joining date and status decide on which days a person can be absent.
  const profilesC = useHRCollection<HRProfile>('hrProfiles');
  const profileById = useMemo(() => new Map(profilesC.items.map(p => [p.id, p])), [profilesC.items]);
  const currentStaff = useMemo(() => employees.filter(e => { const p = profileById.get(e.id); return !p?.status || p.status === 'Active'; }), [employees, profileById]);

  // Follow up opens these screens at the right person and day. Used once, when the screen opens.
  const [jump, setJump] = useState<{ name?: string; date?: string; newLeaveFor?: string } | null>(null);
  useEffect(() => { if (jump) setJump(null); }, [jump]);

  // Quick search (Ctrl+K): jump to any employee or screen.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [focusEmp, setFocusEmp] = useState<{ id: string | null; n: number }>({ id: null, n: 0 });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(o => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // One-time, automatic: copy anything saved in the old single-document HR lists
  // into one-document-per-record collections (see hrStore.ts). Safe to repeat.
  useEffect(() => {
    if (isAdmin) return;
    migrateHRSuiteIfNeeded()
      .then(r => { if (r && r.moved > 0) console.info(`[HR] moved ${r.moved} HR record(s) to the new storage`); })
      .catch(err => console.warn('[HR] storage migration skipped:', err));
  }, [isAdmin]);



  // ── A4 print/PDF report state (Absent / Accident / Medical reports) ──
  const [printReport, setPrintReport] = useState<{
    title: string;
    subtitle: string;
    columns: { header: string; key: string }[];
    rows: Record<string, any>[];
    departmentLabel?: string;
  } | null>(null);

  // ─────────────────────────────────────────────────────────────────────────
  // FIX: Leave / Warnings / Payroll / Accidents / Medical records used to be
  // localStorage-only, so they never left the PC that created them — that's
  // why HR data "wasn't updating live". They now live in Firestore and are
  // kept in sync across every PC in real time (see useEffect below). The
  // localStorage read here is kept only as an instant-load cache so the tab
  // isn't blank for a moment before Firestore responds; Firestore is always
  // the source of truth once it answers.
  // ─────────────────────────────────────────────────────────────────────────

  // Saves only what was changed here (prev -> next), so entries other people
  // saved in the meantime are kept. If the save fails, the change is taken back
  // on screen and the user is told, instead of it looking saved.
  const saveSharedList = <T,>(
    prev: T[], next: T[], setter: React.Dispatch<React.SetStateAction<T[]>>, cacheKey: string,
    save: (prev: T[], next: T[]) => Promise<void>, label: string,
  ): Promise<boolean> => {
    const cache = (list: T[]) => { try { localStorage.setItem(cacheKey, JSON.stringify(list)); } catch {} };
    setter(next);
    cache(next);
    return save(prev, next).then(() => true).catch(err => {
      console.error(`[HRPortal] Failed to save ${label}:`, err);
      setter(cur => { const undone = applyListChanges(cur, next, prev) as T[]; cache(undone); return undone; });
      hrToast(`The ${label} change was NOT saved — check your connection and try again`, 'err');
      return false;
    });
  };

  // HR Administration only sees records of the employees it may see. The full lists stay in state, and
  // an edit made on the shortened list is applied to the full one, so hidden records are never lost.
  const visibleRecords = <T extends { employeeId: string }>(list: T[]): T[] =>
    isAdmin ? list.filter(r => hrAdminCanSee(r.employeeId)) : list;
  const withHidden = <T,>(all: T[], shown: T[], next: T[]): T[] =>
    isAdmin ? applyListChanges(all, shown, next) as T[] : next;

  // ── Site/Factory Deployed staff (excluded from absent list) ──
  const [allSiteDeployed, setSiteDeployed] = useState<SiteDeployedEntry[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_site_deployed') || '[]'); } catch { return []; }
  });
  const siteDeployed = useMemo(() => visibleRecords(allSiteDeployed), [allSiteDeployed, isAdmin]);
  const saveSiteDeployed = (list: SiteDeployedEntry[]) => {
    return saveSharedList(allSiteDeployed, withHidden(allSiteDeployed, siteDeployed, list), setSiteDeployed, 'hr_site_deployed', dbSaveHRSiteDeployed, 'site deployment');
  };

  // ── Purchase Requests (office / accommodation items) ──
  const [purchaseRequests, setPurchaseRequests] = useState<HRPurchaseRequest[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_purchase_requests') || '[]'); } catch { return []; }
  });
  const savePurchaseRequests = (list: HRPurchaseRequest[]) => {
    return saveSharedList(purchaseRequests, list, setPurchaseRequests, 'hr_purchase_requests', dbSaveHRPurchaseRequests, 'purchase request');
  };

  // ── Leave state ──
  const [allLeaves, setLeaves] = useState<LeaveRequest[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_leaves') || '[]'); } catch { return []; }
  });
  const leaves = useMemo(() => visibleRecords(allLeaves), [allLeaves, isAdmin]);
  const saveLeaves = (l: LeaveRequest[]) => {
    return saveSharedList(allLeaves, withHidden(allLeaves, leaves, l), setLeaves, 'hr_leaves', dbSaveHRLeaves, 'leave');
  };

  // ── Warnings state ──
  const [allWarnings, setWarnings] = useState<Warning[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_warnings') || '[]'); } catch { return []; }
  });
  const warnings = useMemo(() => visibleRecords(allWarnings), [allWarnings, isAdmin]);
  const saveWarnings = (w: Warning[]) => {
    return saveSharedList(allWarnings, withHidden(allWarnings, warnings, w), setWarnings, 'hr_warnings', dbSaveHRWarnings, 'warning');
  };

  // ── Payroll state ──
  const [payroll, setPayroll] = useState<PayrollRecord[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_payroll') || '[]'); } catch { return []; }
  });
  const savePayroll = (p: PayrollRecord[]) => {
    return saveSharedList(payroll, p, setPayroll, 'hr_payroll', dbSaveHRPayroll, 'payroll');
  };

  // ── Accident state ──
  const [allAccidents, setAccidents] = useState<AccidentReport[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_accidents') || '[]'); } catch { return []; }
  });
  const accidents = useMemo(() => visibleRecords(allAccidents), [allAccidents, isAdmin]);
  const saveAccidents = (a: AccidentReport[]) => {
    return saveSharedList(allAccidents, withHidden(allAccidents, accidents, a), setAccidents, 'hr_accidents', dbSaveHRAccidents, 'accident report');
  };

  // ── Medical state ──
  const [allMedicals, setMedicals] = useState<MedicalRecord[]>(() => {
    try { return JSON.parse(localStorage.getItem('hr_medicals') || '[]'); } catch { return []; }
  });
  const medicals = useMemo(() => visibleRecords(allMedicals), [allMedicals, isAdmin]);
  const saveMedicals = (m: MedicalRecord[]) => {
    return saveSharedList(allMedicals, withHidden(allMedicals, medicals, m), setMedicals, 'hr_medicals', dbSaveHRMedicals, 'medical record');
  };

  // ── Load HR data from Firestore on mount, then stay live-synced ──
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      dbFetchHRLeaves(), dbFetchHRWarnings(), dbFetchHRPayroll(), dbFetchHRAccidents(), dbFetchHRMedicals(), dbFetchHRSiteDeployed(), dbFetchHRPurchaseRequests(),
    ]).then(([l, w, p, a, m, sd, pr]) => {
      if (cancelled) return;
      // Never let an empty Firestore read blank out data already showing
      // from the local cache — only apply results that have data, or apply
      // an empty result if the cache was already empty too.
      if (l.length > 0 || allLeaves.length === 0) { setLeaves(l); try { localStorage.setItem('hr_leaves', JSON.stringify(l)); } catch {} }
      if (w.length > 0 || allWarnings.length === 0) { setWarnings(w); try { localStorage.setItem('hr_warnings', JSON.stringify(w)); } catch {} }
      if (p.length > 0 || payroll.length === 0) { setPayroll(p); try { localStorage.setItem('hr_payroll', JSON.stringify(p)); } catch {} }
      if (a.length > 0 || allAccidents.length === 0) { setAccidents(a); try { localStorage.setItem('hr_accidents', JSON.stringify(a)); } catch {} }
      if (m.length > 0 || allMedicals.length === 0) { setMedicals(m); try { localStorage.setItem('hr_medicals', JSON.stringify(m)); } catch {} }
      if (sd.length > 0 || allSiteDeployed.length === 0) { setSiteDeployed(sd); try { localStorage.setItem('hr_site_deployed', JSON.stringify(sd)); } catch {} }
      if (pr.length > 0 || purchaseRequests.length === 0) { setPurchaseRequests(pr); try { localStorage.setItem('hr_purchase_requests', JSON.stringify(pr)); } catch {} }
    }).catch(err => console.error('[HRPortal] Failed to load HR data from Firestore:', err));

    // Live sync: any change made on any other PC arrives here within about a
    // second via Firestore onSnapshot — no refresh needed.
    const unsub = subscribeToLiveState(({ collection, data }) => {
      const safeUpdate = <T,>(setter: React.Dispatch<React.SetStateAction<T[]>>, incoming: T[], lsKey: string) => {
        setter(prev => {
          if (incoming.length === 0 && prev.length > 0) {
            console.warn(`[HRPortal liveSync] Blocked empty snapshot for '${collection}' — keeping ${prev.length} existing records.`);
            return prev;
          }
          try { localStorage.setItem(lsKey, JSON.stringify(incoming)); } catch {}
          return incoming as T[];
        });
      };
      switch (collection) {
        case 'hrLeaves':    safeUpdate(setLeaves, data as LeaveRequest[], 'hr_leaves'); break;
        case 'hrWarnings':  safeUpdate(setWarnings, data as Warning[], 'hr_warnings'); break;
        case 'hrPayroll':   safeUpdate(setPayroll, data as PayrollRecord[], 'hr_payroll'); break;
        case 'hrAccidents': safeUpdate(setAccidents, data as AccidentReport[], 'hr_accidents'); break;
        case 'hrMedicals':  safeUpdate(setMedicals, data as MedicalRecord[], 'hr_medicals'); break;
        case 'hrSiteDeployed': safeUpdate(setSiteDeployed, data as SiteDeployedEntry[], 'hr_site_deployed'); break;
        case 'hrPurchaseRequests': safeUpdate(setPurchaseRequests, data as HRPurchaseRequest[], 'hr_purchase_requests'); break;
      }
    });

    return () => {
      cancelled = true;
      if (typeof unsub === 'function') unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─────────────────────────────────────────────────────────────────────────────
  // DIRECTORY TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const DirectoryTab = () => {
    const [search, setSearch] = useState('');
    const [deptFilter, setDeptFilter] = useState('All');
    const [companyFilter, setCompanyFilter] = useState('All');
    const [editEmp, setEditEmp] = useState<Partial<Employee> | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [addingNew, setAddingNew] = useState(false);   // the badge number can only be typed for a new employee
    const [showManageCompanies, setShowManageCompanies] = useState(false);
    const [showImportModal, setShowImportModal] = useState(false);
    const [showNameUpdate, setShowNameUpdate] = useState(false);
    const [showDuplicates, setShowDuplicates] = useState(false);

    // Base list = whatever HR has saved (starts from the built-in COMPANIES
    // the first time, then grows/shrinks as HR edits it from this tab).
    const baseCompanyList = companyList && companyList.length > 0 ? companyList : [...COMPANIES];

    const departments = useMemo(() => ['All', ...mergeOptions(savedDepartments, employees.map(e => e.department))], [employees, savedDepartments]);
    const deptOptions = useMemo(() => mergeOptions(savedDepartments, employees.map(e => e.department)), [employees, savedDepartments]);
    const [orgTab, setOrgTab] = useState<'company' | 'department'>('department');
    // Company list = the editable baseCompanyList plus any custom/legacy
    // values already saved on employees (so nothing gets hidden by the filter,
    // even if it was later removed from the managed list).
    const companies = useMemo(() => [
      'All',
      ...Array.from(new Set([...baseCompanyList, ...employees.map(e => e.companyName).filter(Boolean) as string[]])),
    ], [baseCompanyList, employees]);

    // Employee-number first letter: 'F', 'M', 'O' … and '0-9' for purely numeric codes.
    const [codeFilter, setCodeFilter] = useState('All');
    const codeBucket = (id: string) => { const c = String(id || '').trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '0-9'; };
    const codeChips = useMemo(() => {
      const counts = new Map<string, number>();
      employees.forEach(e => { const b = codeBucket(e.id); counts.set(b, (counts.get(b) || 0) + 1); });
      return Array.from(counts.entries()).sort((a, b) => (a[0] === '0-9' ? 1 : b[0] === '0-9' ? -1 : a[0].localeCompare(b[0])));
    }, [employees]);

    const filtered = useMemo(() => employees.filter(e => {
      const q = search.trim().toLowerCase();
      const matchSearch = !q || e.name.toLowerCase().includes(q) ||
        (e.role || '').toLowerCase().includes(q) ||
        String(e.id || '').toLowerCase().includes(q);
      const matchDept = deptFilter === 'All' || e.department === deptFilter;
      const matchCompany = companyFilter === 'All' || e.companyName === companyFilter;
      const matchCode = codeFilter === 'All' || codeBucket(e.id) === codeFilter;
      return matchSearch && matchDept && matchCompany && matchCode;
    }), [search, deptFilter, companyFilter, codeFilter, employees]);

    // Visa status helper: flags employees whose visa has expired or is
    // expiring within 61 days, so it's visible at a glance in the directory.
    const VISA_ALERT_DAYS = 61;
    const getVisaStatus = (dateStr?: string | null): { label: string; cls: string; daysLeft: number } | null => {
      if (!dateStr) return null;
      const expiry = new Date(dateStr);
      if (isNaN(expiry.getTime())) return null;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft < 0) return { label: 'Expired', cls: 'bg-rose-50 text-rose-700 border-rose-200', daysLeft };
      if (daysLeft < VISA_ALERT_DAYS) return { label: `${daysLeft}d left`, cls: 'bg-amber-50 text-amber-700 border-amber-200', daysLeft };
      return { label: 'Valid', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', daysLeft };
    };

    // Employees whose visa is expired or expiring within VISA_ALERT_DAYS,
    // sorted most-urgent first (expired, then soonest-expiring).
    const visaAlerts = useMemo(() => {
      return employees
        .map(e => ({ emp: e, status: getVisaStatus(e.visaExpiryDate) }))
        .filter((x): x is { emp: Employee; status: { label: string; cls: string; daysLeft: number } } => !!x.status && x.status.daysLeft < VISA_ALERT_DAYS)
        .sort((a, b) => a.status.daysLeft - b.status.daysLeft);
    }, [employees]);

    const [showVisaAlert, setShowVisaAlert] = useState(true);

    const handleSave = () => {
      if (!editEmp?.name || !editEmp?.department) return;
      if (isAdmin && !hrAdminCanSee(editEmp.id)) {
        hrToast(`The badge number must start with ${HR_ADMIN_BADGE_PREFIX}`, 'err');
        return;
      }
      const badge = (editEmp.id || '').trim();
      if (addingNew && badge && matchRoster.some(e => e.id.trim().toLowerCase() === badge.toLowerCase())) {
        hrToast(`Badge number ${badge} is already used by another employee`, 'err');
        return;
      }
      onSaveEmployee({
        id: (addingNew ? badge : editEmp.id) || uid(),
        name: editEmp.name,
        department: editEmp.department,
        role: editEmp.role || null,
        email: editEmp.email || null,
        phone: editEmp.phone || null,
        notes: editEmp.notes || null,
        nonPunching: editEmp.nonPunching || false,
        companyName: editEmp.companyName || null,
        visaExpiryDate: editEmp.visaExpiryDate || null,
        passportNumber: editEmp.passportNumber || null,
        passportCountry: editEmp.passportCountry || null,
        passportIssueDate: editEmp.passportIssueDate || null,
        passportExpiryDate: editEmp.passportExpiryDate || null,
        createdAt: editEmp.createdAt || new Date().toISOString(),
      });
      setShowForm(false);
      setEditEmp(null);
    };

    return (
      <div className="space-y-4">
        {/* Visa Expiry Alert */}
        {visaAlerts.length > 0 && showVisaAlert && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-rose-100/60">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
                <p className="text-sm font-bold text-rose-800">
                  {visaAlerts.length} visa{visaAlerts.length === 1 ? '' : 's'} expired or expiring within 61 days
                </p>
              </div>
              <button onClick={() => setShowVisaAlert(false)} className="text-rose-400 hover:text-rose-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-rose-100">
              {visaAlerts.map(({ emp, status }) => (
                <div key={emp.id} className="flex items-center justify-between px-4 py-2.5 hover:bg-rose-100/40">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{emp.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {emp.id} · {emp.department}{emp.companyName ? ` · ${emp.companyName}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <p className="text-xs text-slate-500">{fmtDate(emp.visaExpiryDate)}</p>
                      <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${status.cls}`}>
                        {status.label}
                      </span>
                    </div>
                    <button
                      onClick={() => { setEditEmp(emp); setAddingNew(false); setShowForm(true); }}
                      className="text-xs font-bold text-violet-600 hover:text-violet-800 whitespace-nowrap"
                    >
                      Update
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex flex-wrap gap-2 w-full">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500"
                placeholder="Search name, role or emp no..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <select
              value={deptFilter}
              onChange={e => setDeptFilter(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
            >
              {departments.map(d => <option key={d}>{d}</option>)}
            </select>
            <select
              value={companyFilter}
              onChange={e => setCompanyFilter(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
            >
              {companies.map(c => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowImportModal(true)}
              className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold px-4 py-2 rounded-lg transition-colors"
            >
              <UploadCloud className="h-4 w-4" /> Import Excel
            </button>
            <button
              onClick={() => setShowNameUpdate(true)}
              className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold px-4 py-2 rounded-lg transition-colors"
              title="Upload Excel with Employee Code + Name — changes only the name"
            >
              <FileSpreadsheet className="h-4 w-4" /> Update Names (Excel)
            </button>
            <button
              onClick={() => setShowDuplicates(true)}
              className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold px-4 py-2 rounded-lg transition-colors"
              title="Find employees with the same or matching names, and delete extra records"
            >
              <Copy className="h-4 w-4" /> Find Duplicates
            </button>
            <button
              onClick={() => { setOrgTab('department'); setShowManageCompanies(true); }}
              className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold px-4 py-2 rounded-lg transition-colors"
            >
              <Building2 className="h-4 w-4" /> Companies &amp; Departments
            </button>
            <button
              onClick={() => { setEditEmp({}); setAddingNew(true); setShowForm(true); }}
              className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors"
            >
              <Plus className="h-4 w-4" /> Add Employee
            </button>
          </div>
        </div>

        {/* Employee-number initial letter filter */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-slate-500 mr-1">Emp no. starts with:</span>
          {[['All', employees.length] as [string, number], ...codeChips].map(([b, n]) => (
            <button
              key={b}
              onClick={() => setCodeFilter(b)}
              className={`text-xs font-bold px-3 py-1 rounded-full border cursor-pointer transition-colors ${codeFilter === b ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
            >
              {b} <span className={codeFilter === b ? 'text-violet-100' : 'text-slate-400'}>({n})</span>
            </button>
          ))}
        </div>

        {showImportModal && (
          <EmployeeExcelImportModal
            employees={matchRoster}
            canEdit={isAdmin ? hrAdminCanSee : undefined}
            onImport={(rows) => onAddEmployeesBulk?.(rows)}
            onClose={() => setShowImportModal(false)}
          />
        )}

        {showDuplicates && (
          <DuplicateNamesModal
            employees={employees}
            user={currentUserName}
            onDeleteMany={async (ids) => {
              if (onDeleteEmployeesBulk) await onDeleteEmployeesBulk(ids);
              else ids.forEach(id => onDeleteEmployee(id));   // fallback (older App)
            }}
            onClose={() => setShowDuplicates(false)}
          />
        )}

        {showNameUpdate && (
          <NameUpdateModal
            employees={employees}
            user={currentUserName}
            saveEmployees={onAddEmployeesBulk}
            onClose={() => setShowNameUpdate(false)}
          />
        )}

        {/* Companies & Departments manager */}
        {showManageCompanies && (
          <OrgManagerModal
            employees={employees}
            companies={baseCompanyList}
            departments={savedDepartments}
            onSaveCompanies={onSaveCompanies}
            onSaveDepartments={saveDepartments}
            saveEmployees={onAddEmployeesBulk}
            initialTab={orgTab}
            onClose={() => setShowManageCompanies(false)}
          />
        )}

        {/* Employee Form Modal */}
        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800">{addingNew ? 'Register Employee' : 'Edit Employee'}</h3>
                <button onClick={() => { setShowForm(false); setEditEmp(null); }}>
                  <X className="h-5 w-5 text-slate-400 hover:text-slate-600" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="text-xs font-semibold text-slate-500 block mb-1">
                    Badge / ID Number {addingNew ? '(matches the badge machine — e.g. F0001)' : ''}
                  </label>
                  <input
                    type="text"
                    value={editEmp?.id || ''}
                    disabled={!addingNew}
                    placeholder="e.g. F0001"
                    onChange={e => setEditEmp(prev => ({ ...prev, id: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:bg-slate-50 disabled:text-slate-400"
                  />
                  {!addingNew && <p className="text-[10px] text-slate-400 mt-1">Badge number can't be changed after registration — it's used to match attendance sheet imports.</p>}
                </div>
                {[
                  { label: 'Full Name *', key: 'name', type: 'text' },
                  { label: 'Department *', key: 'department', type: 'text' },
                  { label: 'Job Role', key: 'role', type: 'text' },
                  { label: 'Email', key: 'email', type: 'email' },
                  { label: 'Phone', key: 'phone', type: 'tel' },
                ].map(f => (
                  <div key={f.key} className={f.key === 'name' ? 'col-span-2' : ''}>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">
                      {f.label}
                      {f.key === 'department' && (
                        <button type="button" onClick={() => { setOrgTab('department'); setShowManageCompanies(true); }} className="ml-2 text-violet-600 hover:underline font-bold">+ New / manage</button>
                      )}
                    </label>
                    {f.key === 'department' ? (
                      <select
                        value={editEmp?.department || ''}
                        onChange={e => setEditEmp(prev => ({ ...prev, department: e.target.value }))}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
                      >
                        <option value="">Select Department</option>
                        {mergeOptions(deptOptions, [editEmp?.department]).map(d => <option key={d} value={d}>{d}</option>)}
                      </select>
                    ) : (
                      <input
                        type={f.type}
                        value={(editEmp as any)?.[f.key] || ''}
                        onChange={e => setEditEmp(prev => ({ ...prev, [f.key]: e.target.value }))}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                      />
                    )}
                  </div>
                ))}
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">
                    Company
                    <button type="button" onClick={() => { setOrgTab('company'); setShowManageCompanies(true); }} className="ml-2 text-violet-600 hover:underline font-bold">+ New / manage</button>
                  </label>
                  <select
                    value={editEmp?.companyName || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, companyName: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
                  >
                    <option value="">Select Company</option>
                    {mergeOptions(baseCompanyList, [editEmp?.companyName]).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Visa Expiry Date</label>
                  <input
                    type="date"
                    value={editEmp?.visaExpiryDate || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, visaExpiryDate: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div className="col-span-2 pt-1 border-t border-slate-100">
                  <p className="text-xs font-black text-slate-400 uppercase tracking-wider mt-2 mb-1">Passport Details</p>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Passport Number</label>
                  <input
                    type="text"
                    value={editEmp?.passportNumber || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportNumber: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Country / Nationality</label>
                  <input
                    type="text"
                    list="passport-country-list"
                    value={editEmp?.passportCountry || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportCountry: e.target.value }))}
                    placeholder="e.g. India, Pakistan..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                  <datalist id="passport-country-list">
                    {PASSPORT_COUNTRIES.map(c => <option key={c} value={c} />)}
                  </datalist>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Passport Issue Date</label>
                  <input
                    type="date"
                    value={editEmp?.passportIssueDate || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportIssueDate: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Passport Expiry Date</label>
                  <input
                    type="date"
                    value={editEmp?.passportExpiryDate || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportExpiryDate: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div className="col-span-2 border-t border-slate-100 pt-2" />
                <div className="col-span-2">
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={editEmp?.notes || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, notes: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 resize-none"
                  />
                </div>
                <label className="col-span-2 flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!editEmp?.nonPunching}
                    onChange={e => setEditEmp(prev => ({ ...prev, nonPunching: e.target.checked }))}
                  />
                  <span className="text-xs font-semibold text-slate-600">
                    Non-Punching / Manual staff — always excluded from the absent list (drivers, office staff, etc. with no badge machine)
                  </span>
                </label>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={handleSave}
                  className="flex-1 bg-violet-600 hover:bg-violet-700 text-white font-bold py-2 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <Save className="h-4 w-4" /> Save
                </button>
                <button
                  onClick={() => { setShowForm(false); setEditEmp(null); }}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Badge', 'Name', 'Department', 'Company', 'Role', 'Contact', 'Visa Expiry', 'Joined', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-12 text-slate-400 text-sm">No employees found</td></tr>
              ) : filtered.map(emp => {
                const visaStatus = getVisaStatus(emp.visaExpiryDate);
                return (
                <tr key={emp.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-4 py-3 font-mono text-xs font-bold text-slate-500">{emp.id}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-full bg-violet-100 text-violet-700 font-black text-xs flex items-center justify-center shrink-0">
                        {emp.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-800">{emp.name}</p>
                        {emp.notes && <p className="text-xs text-slate-400 truncate max-w-[140px]">{emp.notes}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="bg-violet-50 text-violet-700 text-xs font-bold px-2 py-0.5 rounded-full">{emp.department}</span>
                  </td>
                  <td className="px-4 py-3">
                    {emp.companyName
                      ? <span className="bg-slate-100 text-slate-700 text-xs font-bold px-2 py-0.5 rounded-full">{emp.companyName}</span>
                      : <span className="text-slate-300 text-xs">—</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {emp.role || '—'}
                    {emp.nonPunching && (
                      <span className="ml-2 inline-block text-[9px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-full align-middle">Manual</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-500 text-xs">
                    <div>{emp.email || '—'}</div>
                    <div>{emp.phone || '—'}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {emp.visaExpiryDate ? (
                      <div>
                        <div className="text-slate-600">{fmtDate(emp.visaExpiryDate)}</div>
                        {visaStatus && (
                          <span className={`inline-block mt-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${visaStatus.cls}`}>
                            {visaStatus.label}
                          </span>
                        )}
                      </div>
                    ) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-400 text-xs">{fmtDate(emp.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <button
                        onClick={() => { setEditEmp(emp); setAddingNew(false); setShowForm(true); }}
                        className="p-1.5 text-slate-400 hover:text-violet-600 hover:bg-violet-50 rounded-lg transition-colors"
                      ><Edit2 className="h-4 w-4" /></button>
                      <button
                        onClick={() => { if (window.confirm(`Delete ${emp.name}?`)) onDeleteEmployee(emp.id); }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      ><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              );})}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-400">{filtered.length} of {employees.length} employees</p>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // PASSPORTS TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const PASSPORT_ALERT_DAYS = 182; // ~6 months
  const PassportsTab = () => {
    const [search, setSearch] = useState('');
    const [countryFilter, setCountryFilter] = useState('All');
    const [companyFilter, setCompanyFilter] = useState('All');
    const [statusFilter, setStatusFilter] = useState<'All' | 'Expired' | 'Expiring' | 'Missing' | 'Valid'>('All');
    const [showAlert, setShowAlert] = useState(true);
    const [editEmp, setEditEmp] = useState<Partial<Employee> | null>(null);
    const [showPassportForm, setShowPassportForm] = useState(false);
    const [showImportModal, setShowImportModal] = useState(false);

    const baseCompanyList = companyList && companyList.length > 0 ? companyList : [...COMPANIES];

    const countries = useMemo(() => [
      'All',
      ...Array.from(new Set(employees.map(e => e.passportCountry).filter(Boolean) as string[])).sort(),
    ], [employees]);

    const companiesForFilter = useMemo(() => [
      'All',
      ...Array.from(new Set([...baseCompanyList, ...employees.map(e => e.companyName).filter(Boolean) as string[]])),
    ], [baseCompanyList, employees]);

    const getPassportStatus = (dateStr?: string | null): { label: string; cls: string; daysLeft: number | null } => {
      if (!dateStr) return { label: 'Missing', cls: 'bg-slate-100 text-slate-500 border-slate-200', daysLeft: null };
      const expiry = new Date(dateStr);
      if (isNaN(expiry.getTime())) return { label: 'Missing', cls: 'bg-slate-100 text-slate-500 border-slate-200', daysLeft: null };
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft < 0) return { label: 'Expired', cls: 'bg-rose-50 text-rose-700 border-rose-200', daysLeft };
      if (daysLeft < PASSPORT_ALERT_DAYS) return { label: `${daysLeft}d left`, cls: 'bg-amber-50 text-amber-700 border-amber-200', daysLeft };
      return { label: 'Valid', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', daysLeft };
    };

    const passportAlerts = useMemo(() => {
      return employees
        .map(e => ({ emp: e, status: getPassportStatus(e.passportExpiryDate) }))
        .filter(x => x.status.daysLeft !== null && x.status.daysLeft < PASSPORT_ALERT_DAYS)
        .sort((a, b) => (a.status.daysLeft as number) - (b.status.daysLeft as number));
    }, [employees]);

    const filtered = useMemo(() => employees.filter(e => {
      const matchSearch = e.name.toLowerCase().includes(search.toLowerCase()) ||
        (e.passportNumber || '').toLowerCase().includes(search.toLowerCase());
      const matchCountry = countryFilter === 'All' || e.passportCountry === countryFilter;
      const matchCompany = companyFilter === 'All' || e.companyName === companyFilter;
      const status = getPassportStatus(e.passportExpiryDate).label;
      const matchStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Expiring' ? (status !== 'Expired' && status !== 'Missing' && status !== 'Valid') : status === statusFilter);
      return matchSearch && matchCountry && matchCompany && matchStatus;
    }), [search, countryFilter, companyFilter, statusFilter, employees]);

    return (
      <div className="space-y-4">
        {/* Passport Expiry Alert */}
        {passportAlerts.length > 0 && showAlert && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-rose-100/60">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
                <p className="text-sm font-bold text-rose-800">
                  {passportAlerts.length} passport{passportAlerts.length === 1 ? '' : 's'} expired or expiring within 6 months
                </p>
              </div>
              <button onClick={() => setShowAlert(false)} className="text-rose-400 hover:text-rose-700">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto divide-y divide-rose-100">
              {passportAlerts.map(({ emp, status }) => (
                <div key={emp.id} className="flex items-center justify-between px-4 py-2.5 hover:bg-rose-100/40">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{emp.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {emp.id} · {emp.passportCountry || 'Country unknown'}{emp.passportNumber ? ` · ${emp.passportNumber}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <p className="text-xs text-slate-500">{emp.passportExpiryDate ? fmtDate(emp.passportExpiryDate) : '—'}</p>
                      <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${status.cls}`}>
                        {status.label}
                      </span>
                    </div>
                    <button
                      onClick={() => { setEditEmp(emp); setShowPassportForm(true); }}
                      className="text-xs font-bold text-violet-600 hover:text-violet-800 whitespace-nowrap"
                    >
                      Update
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex gap-2 flex-1 min-w-0 flex-wrap">
            <div className="relative flex-1 max-w-sm min-w-[180px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500"
                placeholder="Search name or passport no..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <select
              value={countryFilter}
              onChange={e => setCountryFilter(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
            >
              {countries.map(c => <option key={c}>{c}</option>)}
            </select>
            <select
              value={companyFilter}
              onChange={e => setCompanyFilter(e.target.value)}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
            >
              {companiesForFilter.map(c => <option key={c}>{c}</option>)}
            </select>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as any)}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
            >
              <option value="All">All Statuses</option>
              <option value="Expired">Expired</option>
              <option value="Expiring">Expiring (&lt; 6mo)</option>
              <option value="Valid">Valid</option>
              <option value="Missing">Missing</option>
            </select>
          </div>
          <button
            onClick={() => setShowImportModal(true)}
            className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold px-4 py-2 rounded-lg transition-colors"
          >
            <UploadCloud className="h-4 w-4" /> Import Excel
          </button>
        </div>

        {showImportModal && (
          <EmployeeExcelImportModal
            employees={employees}
            onImport={(rows) => onAddEmployeesBulk?.(rows)}
            onClose={() => setShowImportModal(false)}
          />
        )}

        {/* Table */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Badge', 'Name', 'Company', 'Passport No.', 'Country', 'Issue Date', 'Expiry Date', 'Status', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-12 text-slate-400 text-sm">No employees found</td></tr>
              ) : filtered.map(emp => {
                const status = getPassportStatus(emp.passportExpiryDate);
                return (
                  <tr key={emp.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-500">{emp.id}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-8 w-8 rounded-full bg-violet-100 text-violet-700 font-black text-xs flex items-center justify-center shrink-0">
                          {emp.name.charAt(0).toUpperCase()}
                        </div>
                        <p className="font-semibold text-slate-800">{emp.name}</p>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {emp.companyName
                        ? <span className="bg-slate-100 text-slate-700 text-xs font-bold px-2 py-0.5 rounded-full">{emp.companyName}</span>
                        : <span className="text-slate-300 text-xs">—</span>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{emp.passportNumber || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{emp.passportCountry || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{emp.passportIssueDate ? fmtDate(emp.passportIssueDate) : '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{emp.passportExpiryDate ? fmtDate(emp.passportExpiryDate) : '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${status.cls}`}>
                        {status.label}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => { setEditEmp(emp); setShowPassportForm(true); }}
                        className="p-1.5 text-slate-400 hover:text-violet-600 hover:bg-violet-50 rounded-lg transition-colors"
                        title="Edit passport details"
                      ><Edit2 className="h-4 w-4" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-400">{filtered.length} of {employees.length} employees</p>

        {/* Edit Passport Modal (reuses the same employee record) */}
        {showPassportForm && editEmp && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800">Passport Details — {editEmp.name}</h3>
                <button onClick={() => { setShowPassportForm(false); setEditEmp(null); }}>
                  <X className="h-5 w-5 text-slate-400 hover:text-slate-600" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Passport Number</label>
                  <input
                    type="text"
                    value={editEmp?.passportNumber || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportNumber: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Country / Nationality</label>
                  <input
                    type="text"
                    list="passport-country-list"
                    value={editEmp?.passportCountry || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportCountry: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Issue Date</label>
                  <input
                    type="date"
                    value={editEmp?.passportIssueDate || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportIssueDate: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={editEmp?.passportExpiryDate || ''}
                    onChange={e => setEditEmp(prev => ({ ...prev, passportExpiryDate: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => {
                    if (!editEmp?.id || !editEmp?.name || !editEmp?.department) return;
                    onSaveEmployee({
                      id: editEmp.id,
                      name: editEmp.name,
                      department: editEmp.department,
                      role: editEmp.role ?? null,
                      email: editEmp.email ?? null,
                      phone: editEmp.phone ?? null,
                      notes: editEmp.notes ?? null,
                      nonPunching: editEmp.nonPunching ?? false,
                      companyName: editEmp.companyName ?? null,
                      visaExpiryDate: editEmp.visaExpiryDate ?? null,
                      passportNumber: editEmp.passportNumber || null,
                      passportCountry: editEmp.passportCountry || null,
                      passportIssueDate: editEmp.passportIssueDate || null,
                      passportExpiryDate: editEmp.passportExpiryDate || null,
                      createdAt: editEmp.createdAt || new Date().toISOString(),
                    });
                    setShowPassportForm(false);
                    setEditEmp(null);
                  }}
                  className="flex-1 bg-violet-600 hover:bg-violet-700 text-white font-bold py-2 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <Save className="h-4 w-4" /> Save
                </button>
                <button
                  onClick={() => { setShowPassportForm(false); setEditEmp(null); }}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };


  const AttendanceTab = () => {
    const [dateFilter, setDateFilter] = useState(jump?.date || localDateStr());
    const [empFilter, setEmpFilter] = useState(jump?.name || 'All');
    const [attSubTab, setAttSubTab] = useState<'daily' | 'register' | 'deployment' | 'employeeReport' | 'trends'>('daily');

    // Manual-punch (non-biometric) staff never show up on the badge machine, so they were missing from this
    // list. Every Directory employee is offered now, manual-punch ones are marked, and one option shows them all.
    const MANUAL_FILTER = '__manual__';
    const manualIds = useMemo(() => new Set(employees.filter(e => e.nonPunching).map(e => e.id)), [employees]);
    const empOptions = useMemo(() => {
      const m = new Map<string, boolean>();
      employeePunches.forEach(p => { if (p.employeeName && !m.has(p.employeeName)) m.set(p.employeeName, false); });
      employees.forEach(e => { if (e.name) m.set(e.name, (m.get(e.name) || false) || !!e.nonPunching); });
      return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([name, manual]) => ({ name, manual }));
    }, [employees, employeePunches]);

    // ───────────────────────────────────────────────────────────────────────
    // CRITICAL FIX: the app only keeps the last 30 days of punches in memory
    // by default now (see firebaseService.ts RECENT_WINDOW_DAYS). Picking a
    // date further back than that here would previously find zero punches
    // and incorrectly mark every single employee "Absent" for that day. Fetch
    // the selected date's punches directly whenever it falls outside today's
    // in-memory window, so historical date lookups stay accurate no matter
    // how far back HR picks.
    // ───────────────────────────────────────────────────────────────────────
    const [datePunchesOverride, setDatePunchesOverride] = useState<typeof employeePunches | null>(null);
    const [loadingDatePunches, setLoadingDatePunches] = useState(false);

    useEffect(() => {
      let cancelled = false;
      setLoadingDatePunches(true);
      dbGetEmployeePunchesInRange(dateFilter, dateFilter)
        .then(punches => { if (!cancelled) setDatePunchesOverride(isAdmin ? punches.filter(p => hrAdminCanSee(p.employeeId)) : punches); })
        .catch(err => {
          console.error('AttendanceTab: failed to fetch punches for selected date', err);
          if (!cancelled) setDatePunchesOverride(null); // fall back to in-memory data below
        })
        .finally(() => { if (!cancelled) setLoadingDatePunches(false); });
      return () => { cancelled = true; };
    }, [dateFilter]);

    const punchesSourceForDate = datePunchesOverride ?? employeePunches;

    const dayPunches = useMemo(() => punchesSourceForDate.filter(p => {
      const matchDate = p.date === dateFilter;
      const matchEmp = empFilter === 'All' || (empFilter === MANUAL_FILTER ? manualIds.has(p.employeeId) : p.employeeName === empFilter);
      return matchDate && matchEmp;
    }).sort((a, b) => a.timestamp.localeCompare(b.timestamp)), [dateFilter, empFilter, punchesSourceForDate, manualIds]);

    // Compute attendance summary per employee for this day
    const summary = useMemo(() => {
      const map: Record<string, { id: string; name: string; inTime?: string; outTime?: string; status: string }> = {};
      dayPunches.forEach(p => {
        // One punch is enough to be present, also when it is only the punch out.
        if (!map[p.employeeId]) map[p.employeeId] = { id: p.employeeId, name: p.employeeName, status: 'Present' };
        if (p.punchType === 'IN') { map[p.employeeId].inTime = p.timestamp; }
        if (p.punchType === 'OUT') { map[p.employeeId].outTime = p.timestamp; }
      });
      return Object.values(map);
    }, [dayPunches]);

    const totalPresent = summary.filter(s => s.status === 'Present').length;

    // Staff on the Site/Factory Deployment list are away from the badge
    // machine on legitimate work, not absent — skip them entirely. This is
    // date-aware (covers deployedAt..returnedAt) rather than just "currently
    // on the live list", so a past date stays correctly excluded even after
    // the person has been marked returned.
    const deployedIds = new Set(
      siteDeployed.filter(d => isDeployedOnDate(d, dateFilter)).map(d => d.employeeId)
    );

    // Approved leave covering this date, and a medical record dated this
    // day, both explain an absence rather than leaving it unexplained.
    const leaveByEmployee = useMemo(() => {
      const map: Record<string, LeaveRequest> = {};
      leaves.forEach(l => {
        if (l.status !== 'Approved') return;
        if (dateFilter >= l.fromDate && dateFilter <= l.toDate) map[l.employeeId] = l;
      });
      return map;
    }, [leaves, dateFilter]);

    const medicalByEmployee = useMemo(() => {
      const map: Record<string, MedicalRecord> = {};
      medicals.forEach(m => { if (m.date === dateFilter) map[m.employeeId] = m; });
      return map;
    }, [medicals, dateFilter]);

    // Employees with NO punch at all on this date = absentees (summary only ever
    // contains employees who punched, so absentees must be derived from the full
    // employee roster, not from summary). Non-punching staff and deployed
    // staff are excluded from this list altogether.
    // A day without any punch was not uploaded, so nobody is absent on it. People who had
    // not joined yet, or had already left, are not absent either.
    const datePunches = punchesSourceForDate.filter(p => p.date === dateFilter);
    const dayUploaded = datePunches.length > 0;
    const presentIds = new Set(datePunches.map(p => p.employeeId));
    const absentees = useMemo(
      () => (!dayUploaded ? [] : employees.filter(e => !presentIds.has(e.id) && !e.nonPunching && !deployedIds.has(e.id) && employedOn(profileById.get(e.id), dateFilter)
        && !isWeeklyOff(e.id, profileById.get(e.id), dateFilter)
        && (empFilter === 'All' || e.name === empFilter))),
      [employees, dateFilter, punchesSourceForDate, siteDeployed, profileById, empFilter]
    );
    // Sunday is a standing company holiday — nobody who didn't punch in
    // should be flagged as absent that day, same rule payroll already
    // applies (Sunday OT multiplier implies Sunday isn't a normal work day).
    const isSelectedDateSunday = new Date(dateFilter + 'T00:00:00').getDay() === 0;
    const selectedCalendarHoliday = calendarHolidayOn(dateFilter);
    const isSelectedDateOff = isSelectedDateSunday || !!selectedCalendarHoliday;
    // "Absent" now excludes anyone with an approved leave covering this date
    // or a medical record dated this day — those are explained, not unexplained.
    // On a Sunday, the whole day is explained by the holiday itself.
    const unexplainedAbsentees = isSelectedDateOff ? [] : absentees.filter(e => !leaveByEmployee[e.id] && !medicalByEmployee[e.id]);
    const totalAbsent = unexplainedAbsentees.length;
    const totalOnLeave = absentees.filter(e => leaveByEmployee[e.id]).length;
    const totalOnMedical = absentees.filter(e => medicalByEmployee[e.id]).length;
    const totalDeployedToday = employees.filter(e => deployedIds.has(e.id) && !presentIds.has(e.id)).length;

    // Manual-punch staff for the selected date: shown in their own table (they are never counted absent).
    const manualRows = useMemo(() => {
      const sById = new Map(summary.map(x => [x.id, x]));
      return employees
        .filter(e => e.nonPunching && (empFilter === 'All' || empFilter === MANUAL_FILTER || e.name === empFilter))
        .map(e => ({ e, s: sById.get(e.id), leave: leaveByEmployee[e.id], medical: medicalByEmployee[e.id], deployed: deployedIds.has(e.id) }));
    }, [employees, summary, empFilter, leaveByEmployee, medicalByEmployee, siteDeployed, dateFilter]);
    const manualPresent = manualRows.filter(r => r.s?.status === 'Present').length;

    // Remove people from the manual-punch list (turns the "manual / non-biometric" setting OFF; nothing else changes).
    const [manualSel, setManualSel] = useState<Set<string>>(new Set());
    const [removingManual, setRemovingManual] = useState(false);
    const toggleManualSel = (id: string) => setManualSel(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const removeFromManual = async (ids: string[]) => {
      const list = employees.filter(e => ids.includes(e.id) && e.nonPunching);
      if (!list.length) return;
      if (!onAddEmployeesBulk) { hrToast('Saving is not available here', 'err'); return; }
      const who = list.length === 1 ? `${list[0].name} (${list[0].id})` : `${list.length} employees`;
      if (!window.confirm(`Remove ${who} from the manual punch list?\n\nThey will be treated like normal badge-machine staff: if they do not punch in, they will be counted as absent. Nothing else about them changes.`)) return;
      setRemovingManual(true);
      try {
        await onAddEmployeesBulk(list.map(e => ({ ...e, nonPunching: false })));
        setManualSel(new Set());
        hrToast(`Removed ${list.length} employee${list.length === 1 ? '' : 's'} from the manual punch list`);
        logAudit(currentUserName, 'Attendance', 'Removed from manual punch list', list.slice(0, 10).map(e => `${e.id} ${e.name}`).join('; ') + (list.length > 10 ? ` … +${list.length - 10} more` : ''));
      } catch (err) {
        console.error('removeFromManual failed', err);
        hrToast('Could not save — check your connection and try again', 'err');
      } finally { setRemovingManual(false); }
    };

    const openAbsentReport = () => {
      setPrintReport({
        title: 'Absent Report',
        subtitle: `Date: ${fmtDate(dateFilter)}  •  ${totalAbsent} of ${employees.filter(e => employedOn(profileById.get(e.id), dateFilter)).length} employees absent`,
        columns: [
          { header: '#', key: 'no' },
          { header: 'Badge', key: 'badge' },
          { header: 'Employee Name', key: 'name' },
          { header: 'Department', key: 'department' },
          { header: 'Role', key: 'role' },
        ],
        rows: unexplainedAbsentees.map((e, i) => ({
          no: i + 1, badge: e.id, name: e.name, department: e.department || '—', role: e.role || '—',
        })),
      });
    };

    // ── Date-wise attendance trend chart ──
    // Re-runs the same daily breakdown logic (present / unexplained absent /
    // leave / medical / site deployment) for each day in the selected
    // window, plus the constant headcount and manual/non-punching staff
    // count, so managers can see the shape of attendance over time instead
    // of only ever looking at one day at a time. Site Deployment entries are
    // date-stamped (deployedAt..returnedAt), so each historical day computes
    // its own deployed set instead of reusing today's live roster.
    const [trendRangeDays, setTrendRangeDays] = useState<7 | 14 | 30>(14);
    const manualStaffCount = useMemo(() => employees.filter(e => e.nonPunching).length, [employees]);

    const attendanceTrend = useMemo(() => {
      const days: {
        date: string; label: string; present: number; absent: number;
        leave: number; medical: number; deployment: number; manual: number; total: number;
        uploaded: boolean;
        isHoliday: boolean;
        holidayName?: string;
      }[] = [];

      for (let i = trendRangeDays - 1; i >= 0; i--) {
        const d = new Date(dateFilter + 'T00:00:00');
        d.setDate(d.getDate() - i);
        const iso = localDateStr(d);
        const calHoliday = calendarHolidayOn(iso);
        const isHoliday = d.getDay() === 0 || !!calHoliday; // Sunday or a Holiday Calendar day

        const presentIdsForDate = new Set(employeePunches.filter(p => p.date === iso).map(p => p.employeeId));
        const uploaded = presentIdsForDate.size > 0;
        const staffForDate = employees.filter(e => employedOn(profileById.get(e.id), iso));
        const leaveIdsForDate = new Set(
          leaves.filter(l => l.status === 'Approved' && iso >= l.fromDate && iso <= l.toDate).map(l => l.employeeId)
        );
        const medicalIdsForDate = new Set(medicals.filter(m => m.date === iso).map(m => m.employeeId));
        const deployedIdsForDate = new Set(
          siteDeployed.filter(d => isDeployedOnDate(d, iso)).map(d => d.employeeId)
        );

        const absenteesForDate = !uploaded ? [] : staffForDate.filter(e => !presentIdsForDate.has(e.id) && !e.nonPunching && !deployedIdsForDate.has(e.id) && !isWeeklyOff(e.id, profileById.get(e.id), iso));
        // On a Sunday, nobody who skipped punching is "absent" — the holiday
        // itself explains it, same rule as the single-day summary above.
        const unexplainedForDate = isHoliday ? [] : absenteesForDate.filter(e => !leaveIdsForDate.has(e.id) && !medicalIdsForDate.has(e.id));
        const onLeaveForDate = absenteesForDate.filter(e => leaveIdsForDate.has(e.id)).length;
        const onMedicalForDate = absenteesForDate.filter(e => medicalIdsForDate.has(e.id)).length;
        const deployedTodayForDate = employees.filter(e => deployedIdsForDate.has(e.id) && !presentIdsForDate.has(e.id)).length;

        days.push({
          date: iso,
          label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
          present: presentIdsForDate.size,
          absent: unexplainedForDate.length,
          leave: onLeaveForDate,
          medical: onMedicalForDate,
          deployment: deployedTodayForDate,
          manual: manualStaffCount,
          total: staffForDate.length,
          uploaded,
          isHoliday,
          holidayName: calHoliday ? calHoliday.name : undefined,
        });
      }
      return days;
    }, [dateFilter, trendRangeDays, employees, employeePunches, leaves, medicals, siteDeployed, manualStaffCount, hrHolidaysC.items, profileById]);

    return (
      <div className="space-y-4">
        {/* The month register has its own month and search */}
        <div className={`${attSubTab === 'register' ? 'hidden' : 'flex'} flex-wrap gap-3 items-center`}>
          <input
            type="date"
            value={dateFilter}
            onChange={e => setDateFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
          <select
            value={empFilter}
            onChange={e => setEmpFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
          >
            <option value="All">All</option>
            {manualIds.size > 0 && <option value={MANUAL_FILTER}>★ Manual punch staff ({manualIds.size})</option>}
            {empOptions.map(o => <option key={o.name} value={o.name}>{o.name}{o.manual ? ' (Manual)' : ''}</option>)}
          </select>
          {loadingDatePunches && (
            <span className="text-xs font-semibold text-violet-600 flex items-center gap-1.5">
              <span className="h-3 w-3 border-2 border-violet-300 border-t-violet-600 rounded-full animate-spin" />
              Loading…
            </span>
          )}
          <div className="flex gap-3 ml-auto items-center flex-wrap">
            {isSelectedDateSunday && (
              <span className="bg-primary-600 text-white text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1.5">
                <CalendarOff className="h-3.5 w-3.5" /> Sunday — Holiday
              </span>
            )}
            {!isSelectedDateSunday && selectedCalendarHoliday && (
              <span className="bg-primary-600 text-white text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1.5">
                <CalendarOff className="h-3.5 w-3.5" /> {selectedCalendarHoliday.name} — Holiday
              </span>
            )}
            <span className="bg-emerald-50 text-emerald-700 text-xs font-bold px-3 py-1.5 rounded-full border border-emerald-200">
              ✓ Present: {totalPresent}
            </span>
            {totalOnLeave > 0 && (
              <span className="bg-amber-50 text-amber-700 text-xs font-bold px-3 py-1.5 rounded-full border border-amber-200">
                On Leave: {totalOnLeave}
              </span>
            )}
            {totalOnMedical > 0 && (
              <span className="bg-indigo-50 text-indigo-700 text-xs font-bold px-3 py-1.5 rounded-full border border-indigo-200">
                Medical: {totalOnMedical}
              </span>
            )}
            {manualIds.size > 0 && (
              <button
                onClick={() => setEmpFilter(empFilter === MANUAL_FILTER ? 'All' : MANUAL_FILTER)}
                className="bg-violet-50 hover:bg-violet-100 text-violet-700 text-xs font-bold px-3 py-1.5 rounded-full border border-violet-200 cursor-pointer"
                title="Show / hide only the manual-punch staff"
              >
                ★ Manual staff: {manualIds.size}
              </button>
            )}
            <button
              onClick={openAbsentReport}
              className="bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold px-3 py-1.5 rounded-full border border-rose-200 flex items-center gap-1.5 cursor-pointer"
            >
              <UserX className="h-3.5 w-3.5" /> Absent: {totalAbsent} — View Report
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl w-fit">
          <button
            onClick={() => setAttSubTab('daily')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${attSubTab === 'daily' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`}
          >Daily Attendance</button>
          {!isAdmin && <button
            onClick={() => setAttSubTab('register')}
            data-testid="attendance-register-tab"
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center gap-1.5 ${attSubTab === 'register' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`}
          ><FileSpreadsheet className="h-3.5 w-3.5" /> Month Register</button>}
          <button
            onClick={() => setAttSubTab('trends')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center gap-1.5 ${attSubTab === 'trends' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`}
          ><BarChart2 className="h-3.5 w-3.5" /> Attendance Trends</button>
          <button
            onClick={() => setAttSubTab('deployment')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center gap-1.5 ${attSubTab === 'deployment' ? 'bg-white text-sky-700 shadow-sm' : 'text-slate-500'}`}
          ><MapPin className="h-3.5 w-3.5" /> Site Deployment ({siteDeployed.length})</button>
          <button
            onClick={() => setAttSubTab('employeeReport')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center gap-1.5 ${attSubTab === 'employeeReport' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
          ><CalendarRange className="h-3.5 w-3.5" /> Employee Report</button>
        </div>

        {attSubTab === 'register' ? (
          <MonthRegister employees={employees} leaves={leaves} medicals={medicals} siteDeployed={siteDeployed} holidays={hrHolidaysC.items} profiles={profileById} user={currentUserName} showOrg />
        ) : attSubTab === 'employeeReport' ? (
          <EmployeeAttendanceReport
            employees={employees}
            employeePunches={employeePunches}
            leaves={leaves}
            medicals={medicals}
            siteDeployed={siteDeployed}
            holidays={hrHolidaysC.items}
            profiles={profileById}
          />
        ) : attSubTab === 'deployment' ? (
          <SiteDeploymentPanel
            employees={employees}
            siteDeployed={siteDeployed}
            saveSiteDeployed={saveSiteDeployed}
          />
        ) : attSubTab === 'trends' ? (
          /* Date-wise attendance trend — small multiples, one focused chart
             per metric, instead of one crowded stacked bar chart trying to
             show everything at once. */
          (() => {
            const workingDays = attendanceTrend.filter(d => !d.isHoliday && d.uploaded);
            const avgAttendanceRate = workingDays.length > 0
              ? Math.round(workingDays.reduce((sum, d) => sum + (d.total > 0 ? ((d.present + d.deployment) / d.total) * 100 : 0), 0) / workingDays.length)
              : 0;
            const totalAbsencesInRange = attendanceTrend.reduce((sum, d) => sum + d.absent, 0);
            const holidaysInRange = attendanceTrend.filter(d => d.isHoliday).length;

            const MiniTick = (props: any) => {
              const { x, y, payload } = props;
              const row = attendanceTrend.find(d => d.label === payload.value);
              const isHoliday = !!row?.isHoliday;
              return (
                <g transform={`translate(${x},${y})`}>
                  <text x={0} y={0} dy={11} textAnchor="middle" fontSize={9.5} fontWeight={isHoliday ? 800 : 500} fill={isHoliday ? '#cbd5e1' : '#94a3b8'}>
                    {payload.value}
                  </text>
                </g>
              );
            };

            const MiniTooltip = ({ active, payload, unit }: any) => {
              if (!active || !payload || !payload.length) return null;
              const row = payload[0]?.payload;
              if (!row) return null;
              return (
                <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 shadow-lg">
                  <div className="text-[10.5px] font-black text-slate-800">{fmtDate(row.date)}</div>
                  {row.isHoliday ? (
                    <div className="text-[10px] text-slate-400 font-semibold">{row.holidayName ? `${row.holidayName} — holiday` : 'Sunday holiday'}</div>
                  ) : !row.uploaded ? (
                    <div className="text-[10px] text-slate-400 font-semibold">No attendance uploaded</div>
                  ) : (
                    <div className="text-[11px] font-black" style={{ color: payload[0].color }}>{payload[0].value} {unit}</div>
                  )}
                </div>
              );
            };

            // One compact chart card per metric — same underlying trend data,
            // each rendered on its own axis so the numbers never compete.
            const metricCards: { key: 'present' | 'absent' | 'leave' | 'medical' | 'deployment' | 'manual'; label: string; unit: string; color: string; type: 'bar' | 'line' }[] = [
              { key: 'present', label: 'Present', unit: 'staff', color: '#10b981', type: 'bar' },
              { key: 'absent', label: 'Absent', unit: 'staff', color: '#f43f5e', type: 'bar' },
              { key: 'leave', label: 'On Leave', unit: 'staff', color: '#f59e0b', type: 'bar' },
              { key: 'medical', label: 'Medical', unit: 'staff', color: '#6366f1', type: 'bar' },
              { key: 'deployment', label: 'Site Deployment', unit: 'staff', color: '#0ea5e9', type: 'bar' },
              { key: 'manual', label: 'Manual-Punch Staff', unit: 'staff', color: '#94a3b8', type: 'line' },
            ];

            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                      <BarChart2 className="h-4.5 w-4.5 text-violet-600" />
                      Attendance Trends
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      One focused chart per metric, ending {fmtDate(dateFilter)}. Sundays and Holiday Calendar days are observed as holidays.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg shrink-0">
                    {([7, 14, 30] as const).map(n => (
                      <button
                        key={n}
                        onClick={() => setTrendRangeDays(n)}
                        className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                          trendRangeDays === n ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        {n}D
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-teal-50 text-teal-700 border border-teal-100">
                    {avgAttendanceRate}% avg attendance
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-100">
                    {totalAbsencesInRange} absences flagged
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200">
                    {holidaysInRange} holiday{holidaysInRange !== 1 ? 's' : ''} in range
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                  {metricCards.map(metric => {
                    const latest = attendanceTrend[attendanceTrend.length - 1];
                    const latestVal = latest ? (latest as any)[metric.key] : 0;
                    return (
                      <div key={metric.key} className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: metric.color }} />
                            {metric.label}
                          </span>
                          <span className="text-sm font-black text-slate-800 font-mono">{latestVal}</span>
                        </div>
                        <ResponsiveContainer width="100%" height={120}>
                          {metric.type === 'bar' ? (
                            <ComposedChart data={attendanceTrend} margin={{ top: 2, right: 2, left: -30, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke={chartAxisDefaults.gridStroke} vertical={false} />
                              <XAxis dataKey="label" tick={<MiniTick />} axisLine={false} tickLine={false} interval={trendRangeDays > 10 ? 'preserveStartEnd' : 0} />
                              <YAxis tick={{ fontSize: 9.5, fill: chartAxisDefaults.axisStroke }} axisLine={false} tickLine={false} allowDecimals={false} width={26} />
                              <RechartsTooltip content={<MiniTooltip unit={metric.unit} />} cursor={{ fill: '#f8fafc' }} />
                              <Bar dataKey={metric.key} fill={metric.color} radius={[3, 3, 0, 0]} />
                            </ComposedChart>
                          ) : (
                            <ComposedChart data={attendanceTrend} margin={{ top: 2, right: 2, left: -30, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke={chartAxisDefaults.gridStroke} vertical={false} />
                              <XAxis dataKey="label" tick={<MiniTick />} axisLine={false} tickLine={false} interval={trendRangeDays > 10 ? 'preserveStartEnd' : 0} />
                              <YAxis tick={{ fontSize: 9.5, fill: chartAxisDefaults.axisStroke }} axisLine={false} tickLine={false} allowDecimals={false} width={26} />
                              <RechartsTooltip content={<MiniTooltip unit={metric.unit} />} cursor={{ stroke: metric.color, strokeDasharray: '3 3' }} />
                              <Line type="monotone" dataKey={metric.key} stroke={metric.color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                            </ComposedChart>
                          )}
                        </ResponsiveContainer>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()
        ) : (
        <>
        <AttendanceUploadPanel
          employees={matchRoster}
          partialView={isAdmin}
          selectedDate={dateFilter}
          onDateDetected={(d) => setDateFilter(d)}
          onAddEmployeePunchesBulk={onAddEmployeePunchesBulk}
          onAddEmployeesBulk={onAddEmployeesBulk}
          onDeleteEmployeePunchesByDate={onDeleteEmployeePunchesByDate}
        />

        {isSelectedDateSunday && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 px-4 py-3 flex items-center gap-2.5 text-xs font-bold text-slate-600">
            <CalendarOff className="h-4 w-4 text-slate-400" />
            Sunday — standing company holiday. Anyone who didn't punch in today is not counted as absent.
          </div>
        )}

        {!isSelectedDateSunday && selectedCalendarHoliday && (
          <div className="bg-slate-50 rounded-xl border border-slate-200 px-4 py-3 flex items-center gap-2.5 text-xs font-bold text-slate-600">
            <CalendarOff className="h-4 w-4 text-slate-400" />
            {selectedCalendarHoliday.name} — holiday. Anyone who didn't punch in on this day is not counted as absent.
          </div>
        )}

        {totalDeployedToday > 0 && (
          <div className="bg-sky-50/60 rounded-xl border border-sky-200 px-4 py-2.5 flex items-center gap-2 text-xs font-bold text-sky-700">
            <MapPin className="h-3.5 w-3.5" /> {totalDeployedToday} staff on Site/Factory Deployment today — excluded from the absent list below. <button onClick={() => setAttSubTab('deployment')} className="underline cursor-pointer">View list</button>
          </div>
        )}

        {!isAdmin && !loadingDatePunches && !dayUploaded && !isSelectedDateOff && (
          <div className="bg-amber-50 rounded-xl border border-amber-200 px-4 py-3 flex items-center gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" /> No attendance is uploaded for {fmtDate(dateFilter)} yet, so nobody is counted as absent.
          </div>
        )}

        {!isSelectedDateOff && absentees.length > 0 && (
          <div className="bg-rose-50/60 rounded-xl border border-rose-200 overflow-hidden">
            <div className="px-4 py-2.5 flex items-center justify-between border-b border-rose-200">
              <h4 className="text-xs font-bold text-rose-700 uppercase tracking-wider">Absentees — {fmtDate(dateFilter)}</h4>
              <button onClick={openAbsentReport} className="text-xs font-bold text-rose-700 hover:text-rose-900 flex items-center gap-1 cursor-pointer">
                <Printer className="h-3.5 w-3.5" /> Print / Export A4 Report
              </button>
            </div>
            <table className="w-full text-sm">
              <thead className="bg-rose-100/60">
                <tr>
                  {['#', 'Badge', 'Employee', 'Department', 'Role', 'Status'].map(h => (
                    <th key={h} className="text-left px-4 py-2 text-xs font-bold text-rose-700 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rose-100">
                {absentees.map((e, i) => {
                  const leave = leaveByEmployee[e.id];
                  const medical = medicalByEmployee[e.id];
                  return (
                    <tr key={e.id}>
                      <td className="px-4 py-2 text-slate-500">{i + 1}</td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{e.id}</td>
                      <td className="px-4 py-2 font-semibold text-slate-800">{e.name}</td>
                      <td className="px-4 py-2 text-slate-600">{e.department || '—'}</td>
                      <td className="px-4 py-2 text-slate-600">{e.role || '—'}</td>
                      <td className="px-4 py-2">
                        {medical ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">Medical{medical.disease ? ` — ${medical.disease}` : ''}</span>
                        ) : leave ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">{leave.leaveType} Leave</span>
                        ) : (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">Absent</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {manualRows.length > 0 && (
          <div className="bg-violet-50/50 rounded-xl border border-violet-200 overflow-hidden">
            <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-violet-200">
              <h4 className="text-xs font-bold text-violet-700 uppercase tracking-wider">Manual punch staff — {fmtDate(dateFilter)} ({manualRows.length}, {manualPresent} recorded present)</h4>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-violet-600">Not counted as absent — they do not use the badge machine</span>
                {manualSel.size > 0 && (
                  <button
                    onClick={() => removeFromManual(Array.from(manualSel))}
                    disabled={removingManual}
                    className="bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold px-3 py-1.5 rounded-lg cursor-pointer"
                  >
                    {removingManual ? 'Removing…' : `Remove selected (${manualSel.size})`}
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-violet-100/60">
                  <tr>
                    <th className="px-4 py-2 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all manual punch staff"
                        checked={manualRows.length > 0 && manualRows.every(r => manualSel.has(r.e.id))}
                        onChange={ev => setManualSel(ev.target.checked ? new Set(manualRows.map(r => r.e.id)) : new Set())}
                      />
                    </th>
                    {['#', 'Badge', 'Employee', 'Department', 'Time In', 'Time Out', 'Status'].map(h => (
                      <th key={h} className="text-left px-4 py-2 text-xs font-bold text-violet-700 uppercase tracking-wider">{h}</th>
                    ))}
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-100">
                  {manualRows.map(({ e, s, leave, medical, deployed }, i) => (
                    <tr key={e.id}>
                      <td className="px-4 py-2"><input type="checkbox" aria-label={`Select ${e.name}`} checked={manualSel.has(e.id)} onChange={() => toggleManualSel(e.id)} /></td>
                      <td className="px-4 py-2 text-slate-500">{i + 1}</td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{e.id}</td>
                      <td className="px-4 py-2 font-semibold text-slate-800">{e.name}</td>
                      <td className="px-4 py-2 text-slate-600">{e.department || '—'}</td>
                      <td className="px-4 py-2 text-slate-600">{s?.inTime ? new Date(s.inTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                      <td className="px-4 py-2 text-slate-600">{s?.outTime ? new Date(s.outTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                      <td className="px-4 py-2">
                        {s?.status === 'Present' ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Present</span>
                        ) : medical ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">Medical</span>
                        ) : leave ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">{leave.leaveType} Leave</span>
                        ) : deployed ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">Site Deployment</span>
                        ) : (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Manual — no entry</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          onClick={() => removeFromManual([e.id])}
                          disabled={removingManual}
                          className="text-xs font-bold text-rose-600 hover:text-rose-800 disabled:opacity-50 cursor-pointer"
                          title="Take this employee off the manual punch list"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Badge', 'Employee', 'Time In', 'Time Out', 'Hours', 'Status'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.length === 0 ? (
                <tr><td colSpan={6} className="text-center py-12 text-slate-400 text-sm">No punch records for this date</td></tr>
              ) : summary.map((s, i) => {
                const hours = s.inTime && s.outTime
                  ? ((new Date(s.outTime).getTime() - new Date(s.inTime).getTime()) / 3600000).toFixed(1)
                  : '—';
                return (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{s.id || '—'}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{s.name}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.inTime ? new Date(s.inTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.outTime ? new Date(s.outTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{hours !== '—' ? `${hours}h` : '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                        s.status === 'Present' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>{s.status}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
        )}
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // PAYROLL TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const PayrollTab = () => {
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState<Partial<PayrollRecord>>({});
    const [monthFilter, setMonthFilter] = useState(localMonthStr());
    // HR Suite: ids of loans/advances whose installment was applied to this entry.
    const [appliedLoanIds, setAppliedLoanIds] = useState<string[]>([]);

    // Approved overtime + loan installments for the selected employee/month.
    const suiteAdjust = (() => {
      if (!form.employeeId) return null;
      const reqs = hrReqC.items.filter(r => r.employeeId === form.employeeId);
      const ot = reqs.filter(r => r.type === 'Overtime' && (r.status === 'Approved' || r.status === 'Completed') && (r.otDate || '').startsWith(monthFilter));
      const normal = ot.filter(r => r.otKind !== 'Sunday').reduce((s, r) => s + (r.otHours || 0), 0);
      const sunday = ot.filter(r => r.otKind === 'Sunday').reduce((s, r) => s + (r.otHours || 0), 0);
      const loans = reqs.map(r => ({ r, due: loanDueIn(r, monthFilter) })).filter(x => x.due > 0);
      const loanTotal = loans.reduce((s, x) => s + x.due, 0);
      if (!normal && !sunday && !loanTotal) return null;
      return { normal, sunday, loans, loanTotal };
    })();

    const filtered = payroll.filter(p => p.month === monthFilter);
    const totalNet = filtered.reduce((s, p) => s + p.netSalary, 0);
    const paidCount = filtered.filter(p => p.status === 'Paid').length;

    const handleSave = () => {
      if (!form.employeeId || !form.baseSalary) return;
      const emp = employees.find(e => e.id === form.employeeId);
      const { net } = computePayrollNet(form);
      const record: PayrollRecord = {
        id: form.id || uid(),
        employeeId: form.employeeId,
        employeeName: emp?.name || '',
        month: monthFilter,
        baseSalary: form.baseSalary || 0,
        allowances: form.allowances || 0,
        normalOtHours: form.normalOtHours || 0,
        normalOtRate: NORMAL_OT_RATE,
        sundayOtHours: form.sundayOtHours || 0,
        deductions: form.deductions || 0,
        netSalary: net,
        status: 'Draft',
      };
      const existing = payroll.findIndex(p => p.id === record.id);
      const updated = existing >= 0
        ? payroll.map((p, i) => i === existing ? record : p)
        : [record, ...payroll];
      const saved = savePayroll(updated);
      // Record the loan/advance installments that were applied to this entry.
      const stillDue = new Set((suiteAdjust?.loans || []).map(x => x.r.id));
      const loanIds = appliedLoanIds.filter(id => stillDue.has(id));
      // Only once the payroll entry itself is saved, so a failed save can't mark a loan month as deducted.
      saved.then(ok => ok && loanIds.forEach(id => {
        hrReqC.patch(id, cur => (cur.deductedMonths || []).includes(monthFilter) ? cur : { ...cur, deductedMonths: [...(cur.deductedMonths || []), monthFilter] })
          .catch(err => console.error('[HRPortal] Could not record loan deduction:', err));
      }));
      setAppliedLoanIds([]);
      setShowForm(false);
      setForm({});
    };

    const markPaid = (id: string) => {
      savePayroll(payroll.map(p => p.id === id ? { ...p, status: 'Paid', paidAt: new Date().toISOString() } : p));
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex gap-2 items-center">
            <input
              type="month"
              value={monthFilter}
              onChange={e => setMonthFilter(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
            <div className="flex gap-2">
              <span className="bg-slate-100 text-slate-700 text-xs font-bold px-3 py-1.5 rounded-full">Total: {fmtCurrency(totalNet)}</span>
              <span className="bg-emerald-50 text-emerald-700 text-xs font-bold px-3 py-1.5 rounded-full border border-emerald-200">Paid: {paidCount}/{filtered.length}</span>
            </div>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 rounded-lg"
          >
            <Plus className="h-4 w-4" /> Add Payroll Entry
          </button>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800">Payroll Entry</h3>
                <button onClick={() => { setShowForm(false); setForm({}); }}><X className="h-5 w-5 text-slate-400" /></button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Employee *</label>
                  <EmployeeSearchSelect employees={employees} value={form.employeeId || ''} onChange={id => setForm(p => ({ ...p, employeeId: id }))} accent="violet" placeholder="Select employee…" />
                </div>
                {suiteAdjust && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 space-y-1.5">
                    <div className="font-black">Approved in HR Suite for {monthFilter}</div>
                    {(suiteAdjust.normal > 0 || suiteAdjust.sunday > 0) && <div>Overtime: {suiteAdjust.normal}h normal · {suiteAdjust.sunday}h Sunday</div>}
                    {suiteAdjust.loans.map(x => <div key={x.r.id}>{x.r.type} installment: {fmtCurrency(x.due)}</div>)}
                    <button
                      type="button"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg"
                      onClick={() => {
                        setForm(p => ({
                          ...p,
                          normalOtHours: suiteAdjust.normal || p.normalOtHours,
                          sundayOtHours: suiteAdjust.sunday || p.sundayOtHours,
                          deductions: suiteAdjust.loanTotal ? Math.round(suiteAdjust.loanTotal * 100) / 100 : p.deductions,
                        }));
                        setAppliedLoanIds(suiteAdjust.loans.map(x => x.r.id));
                      }}
                    >Apply to this entry</button>
                  </div>
                )}
                {[
                  { label: 'Base Salary (AED) *', key: 'baseSalary' },
                  { label: 'Allowances (AED)', key: 'allowances' },
                  { label: 'Normal Overtime Hours (× 1.25)', key: 'normalOtHours' },
                  { label: 'Sunday Overtime Hours (× 1.50)', key: 'sundayOtHours' },
                  { label: 'Deductions (AED)', key: 'deductions' },
                ].map(f => (
                  <div key={f.key}>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">{f.label}</label>
                    <input
                      type="number"
                      value={(form as any)[f.key] || ''}
                      onChange={e => setForm(p => ({ ...p, [f.key]: parseFloat(e.target.value) || 0 }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                ))}
                {(() => {
                  const { normalOtPay, sundayOtPay, net } = computePayrollNet(form);
                  const hourly = hourlyRateFromBasic(form.baseSalary || 0);
                  return (
                    <div className="bg-violet-50 rounded-lg p-3 text-xs text-violet-800 space-y-1">
                      <div className="flex justify-between"><span>Hourly rate (basic ÷ 30 ÷ 8)</span><span className="font-bold">{fmtCurrency(hourly)}</span></div>
                      <div className="flex justify-between"><span>Normal OT pay</span><span className="font-bold">{fmtCurrency(normalOtPay)}</span></div>
                      <div className="flex justify-between"><span>Sunday OT pay</span><span className="font-bold">{fmtCurrency(sundayOtPay)}</span></div>
                      <div className="flex justify-between text-sm pt-1 border-t border-violet-200"><span className="font-bold">Net Salary</span><span className="font-black">{fmtCurrency(net)}</span></div>
                    </div>
                  );
                })()}
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={handleSave} className="flex-1 bg-violet-600 hover:bg-violet-700 text-white font-bold py-2 rounded-lg text-sm flex items-center justify-center gap-2">
                  <Save className="h-4 w-4" /> Save
                </button>
                <button onClick={() => { setShowForm(false); setForm({}); }} className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Employee', 'Base Salary', 'Allowances', 'Normal OT', 'Sunday OT', 'Deductions', 'Net Salary', 'Status', 'Action'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-12 text-slate-400 text-sm">No payroll entries for this month</td></tr>
              ) : filtered.map(p => {
                const hourly = hourlyRateFromBasic(p.baseSalary);
                const hasSplitOt = p.normalOtHours !== undefined || p.sundayOtHours !== undefined;
                const normalOtPay = hasSplitOt ? (p.normalOtHours || 0) * hourly * normalOtRateOf(p) : (p.overtimeHours || 0) * (p.overtimeRate || 0);
                const sundayOtPay = hasSplitOt ? (p.sundayOtHours || 0) * hourly * SUNDAY_OT_MULTIPLIER : 0;
                return (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-800">{p.employeeName}</td>
                  <td className="px-4 py-3 text-slate-600">{fmtCurrency(p.baseSalary)}</td>
                  <td className="px-4 py-3 text-slate-600">{fmtCurrency(p.allowances || 0)}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {hasSplitOt ? `${p.normalOtHours || 0}h` : `${p.overtimeHours || 0}h`}
                    <span className="text-slate-400"> ({fmtCurrency(normalOtPay)})</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {hasSplitOt ? `${p.sundayOtHours || 0}h` : '—'}
                    <span className="text-slate-400"> ({fmtCurrency(sundayOtPay)})</span>
                  </td>
                  <td className="px-4 py-3 text-rose-600">−{fmtCurrency(p.deductions)}</td>
                  <td className="px-4 py-3 font-bold text-slate-800">{fmtCurrency(p.netSalary)}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      p.status === 'Paid' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}>{p.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    {p.status === 'Draft' && (
                      <button
                        onClick={() => markPaid(p.id)}
                        className="text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1 rounded-lg flex items-center gap-1 transition-colors"
                      >
                        <CheckCircle className="h-3 w-3" /> Mark Paid
                      </button>
                    )}
                    {p.status === 'Paid' && <span className="text-xs text-slate-400">{p.paidAt ? fmtDate(p.paidAt) : ''}</span>}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // LEAVE TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const LeaveTab = () => {
    const [showForm, setShowForm] = useState(!!jump?.newLeaveFor);
    const [form, setForm] = useState<Partial<LeaveRequest>>({ leaveType: 'Annual', employeeId: jump?.newLeaveFor, fromDate: jump?.newLeaveFor ? jump.date : undefined });
    const [statusFilter, setStatusFilter] = useState<'All' | 'Away today' | 'Pending' | 'Approved' | 'Rejected'>('All');
    const [search, setSearch] = useState(jump?.newLeaveFor ? '' : jump?.name || '');

    const today = localDateStr();
    const awayToday = (l: LeaveRequest) => l.status === 'Approved' && l.fromDate <= today && l.toDate >= today;
    const term = search.trim().toLowerCase();
    const filtered = leaves
      .filter(l => statusFilter === 'All' || (statusFilter === 'Away today' ? awayToday(l) : l.status === statusFilter))
      .filter(l => !term || l.employeeName.toLowerCase().includes(term) || l.employeeId.toLowerCase().includes(term));
    const { rows: pageRows, pager } = usePager<LeaveRequest>(filtered, `${statusFilter}|${term}`);

    // HR Administration keeps the plain leave list and form.
    const problem = isAdmin ? null : leaveRequestProblem(leaves, form.employeeId || '', form.fromDate || '', form.toDate || '');
    // Who else of the same department is away on these days.
    const alsoAway = (() => {
      if (isAdmin || !form.employeeId || !form.fromDate || !form.toDate || form.toDate < form.fromDate) return null;
      const dept = employees.find(e => e.id === form.employeeId)?.department || '';
      const same = new Set(employees.filter(e => !dept || e.department === dept).map(e => e.id));
      const names = new Set(leaves.filter(l => l.status === 'Approved' && l.employeeId !== form.employeeId && same.has(l.employeeId) && l.fromDate <= form.toDate! && l.toDate >= form.fromDate!).map(l => l.employeeName));
      return names.size ? { dept, names: Array.from(names) } : null;
    })();

    const handleSubmit = () => {
      if (!form.employeeId || !form.fromDate || !form.toDate) { hrToast('Choose the employee, the first day and the last day', 'err'); return; }
      if (problem) { hrToast(problem, 'err'); return; }
      const emp = employees.find(e => e.id === form.employeeId);
      const record: LeaveRequest = {
        id: uid(),
        employeeId: form.employeeId,
        employeeName: emp?.name || '',
        leaveType: form.leaveType as LeaveRequest['leaveType'] || 'Annual',
        fromDate: form.fromDate,
        toDate: form.toDate,
        days: daysBetween(form.fromDate, form.toDate),
        reason: form.reason || '',
        status: 'Pending',
        createdAt: new Date().toISOString(),
      };
      saveLeaves([record, ...leaves]);
      setShowForm(false);
      setForm({ leaveType: 'Annual' });
    };

    const updateStatus = (id: string, status: 'Approved' | 'Rejected') => {
      saveLeaves(leaves.map(l => l.id === id ? { ...l, status } : l));
    };

    const pending = leaves.filter(l => l.status === 'Pending').length;
    const away = leaves.filter(awayToday).length;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex flex-wrap gap-2 items-center">
            {!isAdmin && <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or badge" aria-label="Search leave by name or badge"
              className="border border-slate-200 rounded-lg px-3 py-1.5 text-sm bg-white w-48 focus:outline-none focus:ring-2 focus:ring-violet-500" />}
            {(['All', 'Away today', 'Pending', 'Approved', 'Rejected'] as const).filter(s => !isAdmin || s !== 'Away today').map(s => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`text-xs font-bold px-3 py-1.5 rounded-full border transition-colors ${
                  statusFilter === s ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-600 border-slate-200 hover:border-violet-400'
                }`}
              >{s} {s === 'Pending' && pending > 0 ? `(${pending})` : s === 'Away today' && away > 0 ? `(${away})` : ''}</button>
            ))}
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 rounded-lg"
          >
            <Plus className="h-4 w-4" /> New Leave Request
          </button>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800">New Leave Request</h3>
                <button onClick={() => setShowForm(false)}><X className="h-5 w-5 text-slate-400" /></button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Employee *</label>
                  <EmployeeSearchSelect employees={employees} value={form.employeeId || ''} onChange={id => setForm(p => ({ ...p, employeeId: id }))} accent="violet" placeholder="Select employee…" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Leave Type</label>
                  <select
                    value={form.leaveType}
                    onChange={e => setForm(p => ({ ...p, leaveType: e.target.value as LeaveRequest['leaveType'] }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-white"
                  >
                    {['Annual', 'Sick', 'Unpaid', 'Emergency'].map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">From Date *</label>
                    <input type="date" value={form.fromDate || ''} onChange={e => setForm(p => ({ ...p, fromDate: e.target.value }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">To Date *</label>
                    <input type="date" value={form.toDate || ''} onChange={e => setForm(p => ({ ...p, toDate: e.target.value }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                  </div>
                </div>
                {form.fromDate && form.toDate && form.toDate >= form.fromDate && (
                  <div className="bg-violet-50 rounded-lg px-3 py-2 text-sm font-bold text-violet-700">
                    Duration: {daysBetween(form.fromDate, form.toDate)} day(s)
                  </div>
                )}
                <LeaveBalanceHint employeeId={form.employeeId} leaveType={form.leaveType} fromDate={form.fromDate} toDate={form.toDate} leaves={leaves} />
                {problem && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{problem}</p>}
                {alsoAway && (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Also away on these days{alsoAway.dept ? ` in ${alsoAway.dept}` : ''}: {alsoAway.names.slice(0, 4).join(', ')}{alsoAway.names.length > 4 ? ` and ${alsoAway.names.length - 4} more` : ''}.
                  </p>
                )}
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Reason</label>
                  <textarea rows={2} value={form.reason || ''} onChange={e => setForm(p => ({ ...p, reason: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 resize-none" />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={handleSubmit} className="flex-1 bg-violet-600 hover:bg-violet-700 text-white font-bold py-2 rounded-lg text-sm flex items-center justify-center gap-2">
                  <Save className="h-4 w-4" /> Submit
                </button>
                <button onClick={() => setShowForm(false)} className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Employee', 'Type', 'Period', 'Days', 'Reason', 'Status', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-12 text-slate-400 text-sm">No leave requests found</td></tr>
              ) : (isAdmin ? filtered : pageRows).map(l => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-800">{l.employeeName}{!isAdmin && <div className="text-xs font-normal text-slate-500">{l.employeeId}</div>}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      l.leaveType === 'Annual' ? 'bg-blue-50 text-blue-700' :
                      l.leaveType === 'Sick' ? 'bg-orange-50 text-orange-700' :
                      l.leaveType === 'Emergency' ? 'bg-red-50 text-red-700' :
                      'bg-slate-100 text-slate-600'
                    }`}>{l.leaveType}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 text-xs">{fmtDate(l.fromDate)} – {fmtDate(l.toDate)}</td>
                  <td className="px-4 py-3 font-bold text-slate-700">{l.days}d</td>
                  <td className="px-4 py-3 text-slate-500 max-w-[160px] truncate">{l.reason || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      l.status === 'Approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                      l.status === 'Rejected' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                      'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}>{l.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 items-center">
                      {l.status === 'Pending' && (
                        <>
                          <button onClick={() => updateStatus(l.id, 'Approved')}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors" title="Approve">
                            <CheckCircle className="h-4 w-4" />
                          </button>
                          <button onClick={() => updateStatus(l.id, 'Rejected')}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors" title="Reject">
                            <XCircle className="h-4 w-4" />
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => { if (window.confirm(`Delete this leave request for ${l.employeeName}?`)) saveLeaves(leaves.filter(x => x.id !== l.id)); }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors" title="Delete"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!isAdmin && <Pager {...pager} />}
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // WARNINGS TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const WarningsTab = () => {
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState<Partial<Warning>>({ type: 'Verbal' });

    const handleSave = () => {
      if (!form.employeeId || !form.reason || !form.issuedBy) return;
      const emp = employees.find(e => e.id === form.employeeId);
      const record: Warning = {
        id: uid(),
        employeeId: form.employeeId,
        employeeName: emp?.name || '',
        type: form.type as Warning['type'] || 'Verbal',
        reason: form.reason,
        issuedAt: new Date().toISOString(),
        issuedBy: form.issuedBy,
      };
      saveWarnings([record, ...warnings]);
      setShowForm(false);
      setForm({ type: 'Verbal' });
    };

    const byType = (t: Warning['type']) => warnings.filter(w => w.type === t).length;

    // Download a warning as a ready-to-sign PDF. The reference number is derived
    // from the warning itself, so downloading it again always gives the same ref.
    const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
    const downloadWarningPdf = async (w: Warning) => {
      setPdfBusyId(w.id);
      try {
        const emp = employees.find(e => e.id === w.employeeId);
        const issued = new Date(w.issuedAt);
        const isoDate = isNaN(issued.getTime()) ? new Date().toISOString().slice(0, 10) : issued.toISOString().slice(0, 10);
        const comp = composeLetter({
          kind: 'Warning Letter',
          person: {
            name: w.employeeName,
            department: emp?.department,
            designation: emp?.role,
            passportNumber: emp?.passportNumber,
            nationality: emp?.passportCountry,
          },
          warningType: w.type,
          reason: w.reason,
          incidentDate: isoDate,
        });
        const refNo = `MAT/HR/WRN/${isoDate.slice(0, 4)}/${w.id.replace(/[^a-zA-Z0-9]/g, '').slice(-5).toUpperCase()}`;
        await exportLetterPdf({
          refNo,
          date: isoDate,
          addressedTo: comp.addressedTo,
          subject: comp.subject,
          paragraphs: comp.paragraphs,
          acknowledgment: true,
          signatoryName: w.issuedBy || undefined,
          signatoryTitle: 'Human Resources Department',
          filename: `${w.type}_Warning_${(w.employeeName || 'Employee').replace(/\s+/g, '_')}_${isoDate}`,
        });
      } catch (err) {
        console.error('[HRPortal] Warning PDF failed:', err);
        window.alert('Could not create the PDF. Please try again.');
      } finally {
        setPdfBusyId(null);
      }
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex gap-2">
            {(['Verbal', 'Written', 'Final'] as const).map(t => (
              <span key={t} className={`text-xs font-bold px-3 py-1.5 rounded-full border ${
                t === 'Final' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                t === 'Written' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                'bg-slate-100 text-slate-700 border-slate-200'
              }`}>{t}: {byType(t)}</span>
            ))}
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold px-4 py-2 rounded-lg"
          >
            <AlertTriangle className="h-4 w-4" /> Issue Warning
          </button>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800">Issue Warning</h3>
                <button onClick={() => setShowForm(false)}><X className="h-5 w-5 text-slate-400" /></button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Employee *</label>
                  <EmployeeSearchSelect employees={employees} value={form.employeeId || ''} onChange={id => setForm(p => ({ ...p, employeeId: id }))} accent="rose" placeholder="Select employee…" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Warning Type</label>
                  <select
                    value={form.type}
                    onChange={e => setForm(p => ({ ...p, type: e.target.value as Warning['type'] }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 bg-white"
                  >
                    {['Verbal', 'Written', 'Final'].map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Reason *</label>
                  <textarea rows={3} value={form.reason || ''} onChange={e => setForm(p => ({ ...p, reason: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 resize-none" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Issued By *</label>
                  <input type="text" value={form.issuedBy || ''} onChange={e => setForm(p => ({ ...p, issuedBy: e.target.value }))}
                    placeholder="HR Manager / Supervisor name"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500" />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={handleSave} className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-bold py-2 rounded-lg text-sm flex items-center justify-center gap-2">
                  <AlertTriangle className="h-4 w-4" /> Issue Warning
                </button>
                <button onClick={() => setShowForm(false)} className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Employee', 'Type', 'Reason', 'Issued By', 'Date', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {warnings.length === 0 ? (
                <tr><td colSpan={6} className="text-center py-12 text-slate-400 text-sm">No warnings issued</td></tr>
              ) : warnings.map(w => (
                <tr key={w.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-800">{w.employeeName}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      w.type === 'Final' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                      w.type === 'Written' ? 'bg-amber-50 text-amber-700 border border-amber-200' :
                      'bg-slate-100 text-slate-600'
                    }`}>{w.type}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-500 max-w-[200px] truncate">{w.reason}</td>
                  <td className="px-4 py-3 text-slate-600">{w.issuedBy}</td>
                  <td className="px-4 py-3 text-slate-400 text-xs">{fmtDate(w.issuedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => downloadWarningPdf(w)}
                        disabled={pdfBusyId === w.id}
                        title="Download warning letter as PDF"
                        className="flex items-center gap-1 text-xs font-bold px-2 py-1.5 text-teal-700 hover:bg-teal-50 border border-teal-200 rounded-lg disabled:opacity-50"
                      ><Download className="h-3.5 w-3.5" />{pdfBusyId === w.id ? '…' : 'PDF'}</button>
                      <button
                        onClick={() => { if (window.confirm('Delete this warning?')) saveWarnings(warnings.filter(x => x.id !== w.id)); }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                      ><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // REPORTS TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const ReportsTab = () => {
    const deptCounts = useMemo(() => {
      const map: Record<string, number> = {};
      currentStaff.forEach(e => { const d = e.department || 'No department'; map[d] = (map[d] || 0) + 1; });
      return Object.entries(map).sort((a, b) => b[1] - a[1]);
    }, [currentStaff]);

    const todayStr = localDateStr();
    const todayPunches = employeePunches.filter(p => p.date === todayStr);
    const todayPresent = new Set(todayPunches.map(p => p.employeeId)).size;

    const pendingLeaves = leaves.filter(l => l.status === 'Pending').length;
    const approvedLeaves = leaves.filter(l => l.status === 'Approved').length;

    const currentMonth = localMonthStr();
    const monthPayroll = payroll.filter(p => p.month === currentMonth);
    const totalPayroll = monthPayroll.reduce((s, p) => s + p.netSalary, 0);

    const empWarnings: Record<string, number> = {};
    warnings.forEach(w => { empWarnings[w.employeeName] = (empWarnings[w.employeeName] || 0) + 1; });
    const topWarned = Object.entries(empWarnings).sort((a, b) => b[1] - a[1]).slice(0, 5);

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard icon={<Users className="h-5 w-5 text-violet-600" />} label="Total Staff" value={currentStaff.length} color="bg-violet-50" />
          <StatCard icon={<Clock className="h-5 w-5 text-emerald-600" />} label="Present Today" value={todayPresent} sub={todayPresent ? `of ${currentStaff.length} staff` : 'No attendance uploaded for today yet'} color="bg-emerald-50" />
          <StatCard icon={<CalendarOff className="h-5 w-5 text-amber-600" />} label="Pending Leaves" value={pendingLeaves} sub={`${approvedLeaves} approved`} color="bg-amber-50" />
          <StatCard icon={<DollarSign className="h-5 w-5 text-blue-600" />} label="Monthly Payroll" value={fmtCurrency(totalPayroll)} sub={`${monthPayroll.length} entries`} color="bg-blue-50" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Dept breakdown */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-black text-slate-700 text-sm uppercase tracking-wider mb-4">Headcount by Department</h3>
            <div className="space-y-3">
              {deptCounts.map(([dept, count]) => (
                <div key={dept}>
                  <div className="flex justify-between text-sm mb-1">
                    <span className="font-medium text-slate-700">{dept}</span>
                    <span className="font-bold text-slate-600">{count}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-violet-500 rounded-full"
                      style={{ width: `${(count / Math.max(1, currentStaff.length)) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Warnings summary */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-black text-slate-700 text-sm uppercase tracking-wider mb-4">Warning Summary</h3>
            {topWarned.length === 0 ? (
              <p className="text-slate-400 text-sm py-6 text-center">No warnings issued yet</p>
            ) : (
              <div className="space-y-3">
                {topWarned.map(([name, count]) => (
                  <div key={name} className="flex items-center justify-between">
                    <span className="text-sm font-medium text-slate-700">{name}</span>
                    <div className="flex gap-1">
                      {Array.from({ length: count }).map((_, i) => (
                        <AlertTriangle key={i} className="h-4 w-4 text-amber-500" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-3 gap-2 text-center">
              {(['Verbal', 'Written', 'Final'] as const).map(t => (
                <div key={t} className={`rounded-lg py-2 ${
                  t === 'Final' ? 'bg-rose-50' : t === 'Written' ? 'bg-amber-50' : 'bg-slate-50'
                }`}>
                  <p className="text-lg font-black text-slate-800">{warnings.filter(w => w.type === t).length}</p>
                  <p className="text-[10px] text-slate-500 font-semibold uppercase">{t}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────────

  // ─────────────────────────────────────────────────────────────────────────────
  // ACCIDENTS TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const AccidentsTab = () => {
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState<Partial<AccidentReport>>({ status: 'Open', date: localDateStr() });
    const [statusFilter, setStatusFilter] = useState<'All' | 'Open' | 'Under Investigation' | 'Closed'>('All');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');

    const filtered = accidents.filter(a => {
      const matchStatus = statusFilter === 'All' || a.status === statusFilter;
      const matchFrom = !dateFrom || a.date >= dateFrom;
      const matchTo = !dateTo || a.date <= dateTo;
      return matchStatus && matchFrom && matchTo;
    }).sort((a, b) => b.date.localeCompare(a.date));

    const handleSave = () => {
      if (!form.employeeId || !form.description || !form.date) return;
      const emp = employees.find(e => e.id === form.employeeId);
      const record: AccidentReport = {
        id: uid(),
        date: form.date,
        employeeId: form.employeeId,
        employeeName: emp?.name || '',
        department: emp?.department || form.department || '',
        description: form.description,
        actionTaken: form.actionTaken || '',
        status: form.status as AccidentReport['status'] || 'Open',
        createdAt: new Date().toISOString(),
      };
      saveAccidents([record, ...accidents]);
      setShowForm(false);
      setForm({ status: 'Open', date: localDateStr() });
    };

    const updateStatus = (id: string, status: AccidentReport['status']) => {
      saveAccidents(accidents.map(a => a.id === id ? { ...a, status } : a));
    };

    const openCount = accidents.filter(a => a.status === 'Open').length;

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex flex-wrap gap-2 items-center">
            {(['All', 'Open', 'Under Investigation', 'Closed'] as const).map(s => (
              <button key={s} onClick={() => setStatusFilter(s)}
                className={`text-xs font-bold px-3 py-1.5 rounded-full border transition-colors ${
                  statusFilter === s ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-600 border-slate-200 hover:border-rose-400'
                }`}>
                {s} {s === 'Open' && openCount > 0 ? `(${openCount})` : ''}
              </button>
            ))}
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-rose-400" placeholder="From" />
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-rose-400" placeholder="To" />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setPrintReport({
                title: 'Accident Report',
                subtitle: `${dateFrom || 'All dates'} to ${dateTo || 'present'}  •  Status: ${statusFilter}  •  ${filtered.length} record(s)`,
                columns: [
                  { header: '#', key: 'no' },
                  { header: 'Date', key: 'date' },
                  { header: 'Employee', key: 'employeeName' },
                  { header: 'Department', key: 'department' },
                  { header: 'Description', key: 'description' },
                  { header: 'Action Taken', key: 'actionTaken' },
                  { header: 'Status', key: 'status' },
                ],
                rows: filtered.map((a, i) => ({
                  no: i + 1, date: fmtDate(a.date), employeeName: a.employeeName, department: a.department || '—',
                  description: a.description, actionTaken: a.actionTaken || '—', status: a.status,
                }))
              })}
              disabled={filtered.length === 0}
              className="flex items-center gap-2 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 text-sm font-bold px-4 py-2 rounded-lg border border-slate-200 transition-colors">
              <Printer className="h-4 w-4" /> A4 Report
            </button>
            <button onClick={() => setShowForm(true)}
              className="flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors">
              <Plus className="h-4 w-4" /> Report Accident
            </button>
          </div>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800 flex items-center gap-2"><ShieldAlert className="h-5 w-5 text-rose-600" /> Accident Report</h3>
                <button onClick={() => setShowForm(false)}><X className="h-5 w-5 text-slate-400" /></button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Incident Date *</label>
                  <input type="date" value={form.date || ''} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Employee *</label>
                  <EmployeeSearchSelect employees={employees} value={form.employeeId || ''} onChange={id => setForm(p => ({ ...p, employeeId: id }))} accent="rose" placeholder="Select employee…" />
                </div>
                <div className="col-span-2">
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Accident Description *</label>
                  <textarea rows={3} value={form.description || ''} onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
                    placeholder="Describe what happened, where, and how..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 resize-none" />
                </div>
                <div className="col-span-2">
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Action Taken</label>
                  <textarea rows={2} value={form.actionTaken || ''} onChange={e => setForm(p => ({ ...p, actionTaken: e.target.value }))}
                    placeholder="First aid, hospital visit, investigation started..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 resize-none" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Status</label>
                  <select value={form.status || 'Open'} onChange={e => setForm(p => ({ ...p, status: e.target.value as AccidentReport['status'] }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 bg-white">
                    {['Open', 'Under Investigation', 'Closed'].map(s => <option key={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={handleSave} className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-bold py-2 rounded-lg text-sm flex items-center justify-center gap-2">
                  <Save className="h-4 w-4" /> Submit Report
                </button>
                <button onClick={() => setShowForm(false)} className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Date', 'Employee', 'Department', 'Description', 'Action Taken', 'Status', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-12 text-slate-400 text-sm">No accident reports found</td></tr>
              ) : filtered.map(a => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 text-slate-600 text-xs font-mono whitespace-nowrap">{fmtDate(a.date)}</td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{a.employeeName}</td>
                  <td className="px-4 py-3 text-slate-500 text-xs">{a.department}</td>
                  <td className="px-4 py-3 text-slate-600 max-w-[180px] truncate text-xs">{a.description}</td>
                  <td className="px-4 py-3 text-slate-500 max-w-[140px] truncate text-xs">{a.actionTaken || '—'}</td>
                  <td className="px-4 py-3">
                    <select value={a.status} onChange={e => updateStatus(a.id, e.target.value as AccidentReport['status'])}
                      className={`text-xs font-bold px-2 py-0.5 rounded-full border bg-white focus:outline-none ${
                        a.status === 'Closed' ? 'text-emerald-700 border-emerald-200' :
                        a.status === 'Under Investigation' ? 'text-amber-700 border-amber-200' :
                        'text-rose-700 border-rose-200'
                      }`}>
                      {['Open', 'Under Investigation', 'Closed'].map(s => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <button onClick={() => { if (window.confirm('Delete this report?')) saveAccidents(accidents.filter(x => x.id !== a.id)); }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // MEDICAL FORMS TAB
  // ─────────────────────────────────────────────────────────────────────────────
  const MedicalTab = () => {
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState<Partial<MedicalRecord>>({ date: localDateStr() });
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [search, setSearch] = useState('');

    const filtered = medicals.filter(m => {
      const matchSearch = m.employeeName.toLowerCase().includes(search.toLowerCase()) ||
        m.disease.toLowerCase().includes(search.toLowerCase());
      const matchFrom = !dateFrom || m.date >= dateFrom;
      const matchTo = !dateTo || m.date <= dateTo;
      return matchSearch && matchFrom && matchTo;
    }).sort((a, b) => b.date.localeCompare(a.date));

    const handleSave = () => {
      if (!form.employeeId || !form.disease) return;
      const emp = employees.find(e => e.id === form.employeeId);
      const record: MedicalRecord = {
        id: uid(),
        date: form.date || localDateStr(),
        employeeId: form.employeeId,
        employeeName: emp?.name || '',
        disease: form.disease,
        notes: form.notes || '',
        approvedBy: form.approvedBy || '',
        createdAt: new Date().toISOString(),
      };
      saveMedicals([record, ...medicals]);
      setShowForm(false);
      setForm({ date: localDateStr() });
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or disease..."
                className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-teal-400 w-44" />
            </div>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-400" />
            <span className="text-xs text-slate-400">to</span>
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-400" />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setPrintReport({
                title: 'Medical Report',
                subtitle: `${dateFrom || 'All dates'} to ${dateTo || 'present'}  •  ${filtered.length} record(s)`,
                columns: [
                  { header: '#', key: 'no' },
                  { header: 'Date', key: 'date' },
                  { header: 'Employee', key: 'employeeName' },
                  { header: 'Disease / Condition', key: 'disease' },
                  { header: 'Notes', key: 'notes' },
                  { header: 'Approved By', key: 'approvedBy' },
                ],
                rows: filtered.map((m, i) => ({
                  no: i + 1, date: fmtDate(m.date), employeeName: m.employeeName,
                  disease: m.disease, notes: m.notes || '—', approvedBy: m.approvedBy || '—',
                }))
              })}
              disabled={filtered.length === 0}
              className="flex items-center gap-2 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 text-sm font-bold px-4 py-2 rounded-lg border border-slate-200 transition-colors">
              <Printer className="h-4 w-4" /> A4 Report
            </button>
            <button onClick={() => setShowForm(true)}
              className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors">
              <Plus className="h-4 w-4" /> Add Medical Form
            </button>
          </div>
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800 flex items-center gap-2"><Stethoscope className="h-5 w-5 text-teal-600" /> Medical Form</h3>
                <button onClick={() => setShowForm(false)}><X className="h-5 w-5 text-slate-400" /></button>
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">Date</label>
                    <input type="date" value={form.date || ''} onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">Employee *</label>
                    <EmployeeSearchSelect employees={employees} value={form.employeeId || ''} onChange={id => setForm(p => ({ ...p, employeeId: id }))} accent="teal" placeholder="Select employee…" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Disease / Medical Condition *</label>
                  <input type="text" value={form.disease || ''} onChange={e => setForm(p => ({ ...p, disease: e.target.value }))}
                    placeholder="e.g. Fever, Back Pain, Diabetes..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Notes / Doctor Advice</label>
                  <textarea rows={3} value={form.notes || ''} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))}
                    placeholder="Rest period, medication, follow-up required..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Approved By (HR/Manager)</label>
                  <input type="text" value={form.approvedBy || ''} onChange={e => setForm(p => ({ ...p, approvedBy: e.target.value }))}
                    placeholder="HR Manager or Supervisor name"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={handleSave} className="flex-1 bg-teal-600 hover:bg-teal-700 text-white font-bold py-2 rounded-lg text-sm flex items-center justify-center gap-2">
                  <Save className="h-4 w-4" /> Save Medical Form
                </button>
                <button onClick={() => setShowForm(false)} className="px-4 py-2 border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {['Date', 'Employee', 'Disease / Condition', 'Notes', 'Approved By', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr><td colSpan={6} className="text-center py-12 text-slate-400 text-sm">No medical forms found</td></tr>
              ) : filtered.map(m => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 text-slate-600 text-xs font-mono whitespace-nowrap">{fmtDate(m.date)}</td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{m.employeeName}</td>
                  <td className="px-4 py-3">
                    <span className="bg-teal-50 text-teal-700 text-xs font-bold px-2 py-0.5 rounded-full">{m.disease}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-500 text-xs max-w-[180px] truncate">{m.notes || '—'}</td>
                  <td className="px-4 py-3 text-slate-500 text-xs">{m.approvedBy || '—'}</td>
                  <td className="px-4 py-3">
                    <button onClick={() => { if (window.confirm('Delete this record?')) saveMedicals(medicals.filter(x => x.id !== m.id)); }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // PURCHASE REQUESTS TAB — office/accommodation items: request → manager
  // email approval → print PO → HR uploads bill once bought
  // ─────────────────────────────────────────────────────────────────────────────
  const PurchaseRequestsTab = () => {
    const [showForm, setShowForm] = useState(false);
    const [draftItem, setDraftItem] = useState<Partial<HRPurchaseRequest>>({ category: 'Office', qty: 1, unit: 'pcs' });
    const [cart, setCart] = useState<Partial<HRPurchaseRequest>[]>([]);
    const [statusFilter, setStatusFilter] = useState<'All' | 'Pending' | 'Approved' | 'Rejected'>('All');
    const [billTargetId, setBillTargetId] = useState<string | null>(null);
    const [sending, setSending] = useState(false);
    const [view, setView] = useState<'list' | 'spending'>('list');

    const filtered = purchaseRequests
      .filter(r => statusFilter === 'All' || r.status === statusFilter)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

    // Spending is tracked off Approved requests with a cost — the actual
    // amount paid (entered with the bill) is used whenever present, falling
    // back to the estimate. Dated by bill upload (actual purchase date) if
    // available, otherwise the approval date, otherwise the request date.
    const spendDate = (r: HRPurchaseRequest) => (r.billUploadedAt || r.decidedAt || r.requestedAt).slice(0, 10);
    const spendAmount = (r: HRPurchaseRequest) => r.actualCost ?? r.estimatedCost ?? 0;
    const spendable = purchaseRequests.filter(r => r.status === 'Approved' && spendAmount(r));
    const todayStr = localDateStr();
    const weekAgoStr = localDateStr(new Date(Date.now() - 7 * 86400000));
    const monthStr = todayStr.slice(0, 7);
    const dailyTotal = spendable.filter(r => spendDate(r) === todayStr).reduce((s, r) => s + spendAmount(r), 0);
    const weeklyTotal = spendable.filter(r => spendDate(r) >= weekAgoStr).reduce((s, r) => s + spendAmount(r), 0);
    const monthlyTotal = spendable.filter(r => spendDate(r).startsWith(monthStr)).reduce((s, r) => s + spendAmount(r), 0);
    const spendSorted = [...spendable].sort((a, b) => spendDate(b).localeCompare(spendDate(a)));

    const newToken = () => {
      try { if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return (crypto as any).randomUUID().replace(/-/g, ''); } catch {}
      return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    };

    const addToCart = () => {
      if (!draftItem.itemName || !draftItem.qty) return;
      setCart(prev => [...prev, draftItem]);
      setDraftItem({ category: draftItem.category, qty: 1, unit: draftItem.unit || 'pcs' });
    };

    const removeFromCart = (idx: number) => setCart(prev => prev.filter((_, i) => i !== idx));

    const handleSubmitCart = async () => {
      // Allow submitting either a cart built with "Add Item", or — if the
      // person filled the fields and clicked submit without adding — just
      // that one item, same as Store's cart flow.
      const items = cart.length > 0 ? cart : (draftItem.itemName && draftItem.qty ? [draftItem] : []);
      if (items.length === 0) return;
      setSending(true);

      const batchId = items.length > 1 ? `hrb_${uid()}` : null;
      const approvalToken = newToken();
      const requestedAt = new Date().toISOString();
      const requestedByName = currentUserName || 'HR';

      const records: HRPurchaseRequest[] = items.map(it => ({
        id: uid(),
        batchId,
        itemName: it.itemName!,
        category: (it.category as any) || 'Office',
        qty: Number(it.qty) || 1,
        unit: it.unit || 'pcs',
        estimatedCost: it.estimatedCost ? Number(it.estimatedCost) : null,
        purpose: it.purpose || null,
        requestedByName,
        requestedAt,
        status: 'Pending',
        approvalToken,
      }));

      // Save first: the manager's approve link only works on a saved request.
      if (!(await savePurchaseRequests([...records, ...purchaseRequests]))) { setSending(false); return; }
      try {
        await dbSendHRPurchaseRequestEmail({
          // Single item: identify it by its own id (its stored batchId is
          // null, so sending that id under the batchId key would never
          // match anything). Multiple items: identify by the shared batchId.
          ...(batchId ? { batchId } : { id: records[0].id }),
          approvalToken,
          requestedByName,
          purpose: records[0].purpose,
          items: records.map(r => ({ id: r.id, itemName: r.itemName, category: r.category, qty: r.qty, unit: r.unit, estimatedCost: r.estimatedCost })),
        });
      } catch (err) { console.warn('[PurchaseRequestsTab] Email notify failed:', err); }

      setSending(false);
      setShowForm(false);
      setCart([]);
      setDraftItem({ category: 'Office', qty: 1, unit: 'pcs' });
    };

    const decide = (id: string, action: 'Approved' | 'Rejected') => {
      savePurchaseRequests(purchaseRequests.map(r => r.id === id
        ? { ...r, status: action, decidedByName: currentUserName || 'Manager', decidedAt: new Date().toISOString() }
        : r
      ));
    };

    const printPO = (r: HRPurchaseRequest) => {
      setPrintReport({
        title: 'Purchase Order',
        subtitle: `Request ID: ${r.id}  •  Approved ${r.decidedAt ? fmtDate(r.decidedAt) : ''} by ${r.decidedByName || ''}`,
        departmentLabel: 'Admin Department',
        columns: [
          { header: 'Item', key: 'item' },
          { header: 'Category', key: 'category' },
          { header: 'Qty', key: 'qty' },
          { header: 'Est. Cost (AED)', key: 'cost' },
          { header: 'Purpose', key: 'purpose' },
          { header: 'Requested By', key: 'by' },
        ],
        rows: [{
          item: r.itemName, category: r.category, qty: `${r.qty} ${r.unit}`,
          cost: r.actualCost ? r.actualCost.toFixed(2) : r.estimatedCost ? r.estimatedCost.toFixed(2) : '—', purpose: r.purpose || '—', by: r.requestedByName,
        }],
      });
    };

    const [billForm, setBillForm] = useState<{ actualCost: string; file: File | null }>({ actualCost: '', file: null });

    const handleBillUpload = (r: HRPurchaseRequest) => {
      if (!billForm.file) return;
      const reader = new FileReader();
      reader.onload = () => {
        savePurchaseRequests(purchaseRequests.map(x => x.id === r.id
          ? {
              ...x,
              billFileName: billForm.file!.name,
              billDataUrl: reader.result as string,
              billUploadedAt: new Date().toISOString(),
              actualCost: billForm.actualCost ? Number(billForm.actualCost) : x.actualCost,
            }
          : x
        ));
        setBillTargetId(null);
        setBillForm({ actualCost: '', file: null });
      };
      reader.readAsDataURL(billForm.file);
    };

    const statusStyle = (s: string) => s === 'Approved'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : s === 'Rejected' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200';

    const printSpendReport = () => {
      setPrintReport({
        title: 'Spending Report',
        subtitle: `Today: AED ${dailyTotal.toFixed(2)}  •  Last 7 Days: AED ${weeklyTotal.toFixed(2)}  •  This Month: AED ${monthlyTotal.toFixed(2)}`,
        departmentLabel: 'Admin Department',
        columns: [
          { header: 'Date', key: 'date' },
          { header: 'Item', key: 'item' },
          { header: 'Category', key: 'category' },
          { header: 'Cost (AED)', key: 'cost' },
          { header: 'Bill', key: 'bill' },
        ],
        rows: spendSorted.map(r => ({
          date: fmtDate(spendDate(r)), item: r.itemName, category: r.category,
          cost: spendAmount(r).toFixed(2), bill: r.billFileName ? 'Attached' : '—',
        })),
      });
    };

    return (
      <div className="space-y-4">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-fit">
          <button
            onClick={() => setView('list')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${view === 'list' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`}
          >Requests</button>
          <button
            onClick={() => setView('spending')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors flex items-center gap-1.5 ${view === 'spending' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
          ><DollarSign className="h-3.5 w-3.5" /> Spending</button>
        </div>

        {view === 'spending' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Today</p>
                <p className="text-2xl font-black text-slate-800 mt-1">AED {dailyTotal.toFixed(2)}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Last 7 Days</p>
                <p className="text-2xl font-black text-slate-800 mt-1">AED {weeklyTotal.toFixed(2)}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">This Month</p>
                <p className="text-2xl font-black text-slate-800 mt-1">AED {monthlyTotal.toFixed(2)}</p>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
              <div className="px-4 py-2.5 flex items-center justify-between border-b border-slate-200">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Spend History (Approved with cost)</h4>
                <button onClick={printSpendReport} className="text-xs font-bold text-violet-700 hover:text-violet-900 flex items-center gap-1 cursor-pointer">
                  <Printer className="h-3.5 w-3.5" /> Print / Export PDF
                </button>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    {['Date', 'Item', 'Category', 'Cost (AED)', 'Bill'].map(h => (
                      <th key={h} className="text-left px-4 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {spendSorted.length === 0 ? (
                    <tr><td colSpan={5} className="text-center py-12 text-slate-400 text-sm">No spending recorded yet — costs are counted once a request is Approved with an Estimated Cost.</td></tr>
                  ) : spendSorted.map(r => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600">{fmtDate(spendDate(r))}</td>
                      <td className="px-4 py-3 font-semibold text-slate-800">{r.itemName}</td>
                      <td className="px-4 py-3 text-slate-600">{r.category}</td>
                      <td className="px-4 py-3 font-mono text-slate-700">
                        {spendAmount(r).toFixed(2)}
                        {r.actualCost ? (
                          <span className="ml-1.5 text-[9px] font-bold text-emerald-600 bg-emerald-50 border border-emerald-200 px-1 py-0.5 rounded-full align-middle">Actual</span>
                        ) : (
                          <span className="ml-1.5 text-[9px] font-bold text-slate-400 bg-slate-50 border border-slate-200 px-1 py-0.5 rounded-full align-middle">Est.</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {r.billFileName ? (
                          <a href={r.billDataUrl || '#'} download={r.billFileName} className="text-violet-600 hover:text-violet-800 font-semibold inline-flex items-center gap-1">
                            <Receipt className="h-3.5 w-3.5" /> View
                          </a>
                        ) : <span className="text-slate-300">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
        <>
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <div className="flex gap-2">
            {(['All', 'Pending', 'Approved', 'Rejected'] as const).map(s => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                  statusFilter === s ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                }`}
              >{s}</button>
            ))}
          </div>
          <button onClick={() => setShowForm(true)}
            className="flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition-colors">
            <Plus className="h-4 w-4" /> New Purchase Request
          </button>
        </div>

        <p className="text-xs text-slate-400">
          Request office or accommodation items here — the manager gets an email to Approve/Reject. Once approved, print the Purchase Order for the purchaser, then upload the bill after buying.
        </p>

        {filtered.length === 0 ? (
          <div className="text-center text-slate-400 text-sm py-16 border border-dashed border-slate-200 rounded-xl">No purchase requests yet.</div>
        ) : (
          <div className="grid gap-3">
            {filtered.map(r => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-slate-800">{r.itemName}</span>
                      <span className="bg-slate-100 text-slate-600 text-[10px] font-bold px-2 py-0.5 rounded-full">{r.category}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusStyle(r.status)}`}>{r.status}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {r.qty} {r.unit}
                      {r.actualCost ? ` • Paid AED ${r.actualCost.toFixed(2)}` : r.estimatedCost ? ` • Est. AED ${r.estimatedCost.toFixed(2)}` : ''}
                      {' '}• Requested by {r.requestedByName} on {fmtDate(r.requestedAt)}
                    </p>
                    {r.purpose && <p className="text-xs text-slate-500 mt-1">Purpose: {r.purpose}</p>}
                    {r.decidedByName && (
                      <p className="text-[11px] text-slate-400 mt-1">{r.status} by {r.decidedByName} on {r.decidedAt ? fmtDate(r.decidedAt) : ''}</p>
                    )}
                    {r.billFileName && (
                      <a href={r.billDataUrl || '#'} download={r.billFileName} className="text-[11px] text-violet-600 hover:text-violet-800 font-semibold mt-1 inline-flex items-center gap-1">
                        <Receipt className="h-3 w-3" /> Bill: {r.billFileName}
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {r.status === 'Pending' && (
                      <>
                        <button onClick={() => decide(r.id, 'Approved')} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer">Approve</button>
                        <button onClick={() => decide(r.id, 'Rejected')} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer">Reject</button>
                      </>
                    )}
                    {r.status === 'Approved' && (
                      <>
                        <button onClick={() => printPO(r)} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1 cursor-pointer">
                          <Printer className="h-3.5 w-3.5" /> Print PO
                        </button>
                        <button
                          onClick={() => { setBillTargetId(r.id); setBillForm({ actualCost: r.actualCost ? String(r.actualCost) : '', file: null }); }}
                          className="text-xs font-bold px-3 py-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Paperclip className="h-3.5 w-3.5" /> {r.billFileName ? 'Replace Bill' : 'Upload Bill'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        </>
        )}

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-slate-800 flex items-center gap-2"><ShoppingCart className="h-5 w-5 text-violet-600" /> New Purchase Request</h3>
                <button onClick={() => { setShowForm(false); setCart([]); setDraftItem({ category: 'Office', qty: 1, unit: 'pcs' }); }}><X className="h-5 w-5 text-slate-400" /></button>
              </div>

              {cart.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {cart.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between px-3 py-2 text-sm">
                      <div>
                        <span className="font-semibold text-slate-800">{it.itemName}</span>
                        <span className="text-xs text-slate-400 ml-2">{it.qty} {it.unit} • {it.category}{it.estimatedCost ? ` • AED ${it.estimatedCost}` : ''}</span>
                      </div>
                      <button onClick={() => removeFromCart(idx)} className="text-rose-400 hover:text-rose-600 cursor-pointer"><X className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3 border border-dashed border-slate-200 rounded-lg p-3">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wide">{cart.length > 0 ? 'Add Another Item' : 'Item Details'}</p>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Item Name *</label>
                  <input value={draftItem.itemName || ''} onChange={e => setDraftItem(p => ({ ...p, itemName: e.target.value }))}
                    placeholder="e.g. Office chairs, AC filter, Bed sheets"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">Category</label>
                    <select value={draftItem.category || 'Office'} onChange={e => setDraftItem(p => ({ ...p, category: e.target.value as any }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-violet-500">
                      <option value="Office">Office</option>
                      <option value="Accommodation">Accommodation</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">Qty</label>
                    <input type="number" min={1} value={draftItem.qty ?? 1} onChange={e => setDraftItem(p => ({ ...p, qty: Number(e.target.value) }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500 block mb-1">Unit</label>
                    <input value={draftItem.unit || 'pcs'} onChange={e => setDraftItem(p => ({ ...p, unit: e.target.value }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Estimated Cost (AED, optional)</label>
                  <input type="number" min={0} value={draftItem.estimatedCost ?? ''} onChange={e => setDraftItem(p => ({ ...p, estimatedCost: e.target.value ? Number(e.target.value) : null }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Purpose / Reason</label>
                  <textarea value={draftItem.purpose || ''} onChange={e => setDraftItem(p => ({ ...p, purpose: e.target.value }))} rows={2}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 resize-none" />
                </div>
                <button onClick={addToCart} disabled={!draftItem.itemName || !draftItem.qty}
                  className="w-full text-sm font-bold text-violet-700 bg-violet-50 hover:bg-violet-100 disabled:opacity-40 py-2 rounded-lg flex items-center justify-center gap-2 cursor-pointer">
                  <Plus className="h-4 w-4" /> Add Item to Request
                </button>
              </div>

              <div className="flex gap-2 pt-2">
                <button onClick={handleSubmitCart} disabled={(cart.length === 0 && !draftItem.itemName) || sending}
                  className="flex-1 bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white font-bold text-sm py-2.5 rounded-lg flex items-center justify-center gap-2 cursor-pointer">
                  <Save className="h-4 w-4" /> {sending ? 'Sending…' : `Submit ${cart.length > 1 ? `${cart.length} Items` : cart.length === 1 ? '1 Item' : ''} to Manager`}
                </button>
                <button onClick={() => { setShowForm(false); setCart([]); setDraftItem({ category: 'Office', qty: 1, unit: 'pcs' }); }} className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 font-bold text-sm cursor-pointer">Cancel</button>
              </div>
            </div>
          </div>
        )}

        {billTargetId && (() => {
          const targetReq = purchaseRequests.find(x => x.id === billTargetId);
          if (!targetReq) return null;
          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-black text-slate-800 flex items-center gap-2"><Receipt className="h-5 w-5 text-violet-600" /> Upload Bill</h3>
                  <button onClick={() => { setBillTargetId(null); setBillForm({ actualCost: '', file: null }); }}><X className="h-5 w-5 text-slate-400" /></button>
                </div>
                <p className="text-xs text-slate-500">{targetReq.itemName} — {targetReq.qty} {targetReq.unit}</p>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Actual Amount Paid (AED)</label>
                  <input type="number" min={0} value={billForm.actualCost} onChange={e => setBillForm(p => ({ ...p, actualCost: e.target.value }))}
                    placeholder={targetReq.estimatedCost ? `Estimated: ${targetReq.estimatedCost}` : 'e.g. 450'}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
                  <p className="text-[10px] text-slate-400 mt-1">This is what Spending totals use — enter the real amount from the bill for accurate tracking.</p>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 block mb-1">Bill / Receipt (image or PDF)</label>
                  <input type="file" accept="image/*,.pdf" onChange={e => setBillForm(p => ({ ...p, file: e.target.files?.[0] || null }))}
                    className="w-full text-sm" />
                </div>
                <div className="flex gap-2 pt-2">
                  <button onClick={() => handleBillUpload(targetReq)} disabled={!billForm.file}
                    className="flex-1 bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white font-bold text-sm py-2.5 rounded-lg flex items-center justify-center gap-2 cursor-pointer">
                    <Save className="h-4 w-4" /> Save Bill
                  </button>
                  <button onClick={() => { setBillTargetId(null); setBillForm({ actualCost: '', file: null }); }} className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-500 font-bold text-sm cursor-pointer">Cancel</button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // ACCOUNTS TAB — create & manage every person's login (username + password)
  // ─────────────────────────────────────────────────────────────────────────────
  const ROLE_OPTIONS: { value: ViewRole; label: string }[] = [
    { value: 'management', label: 'Executive Management' },
    { value: 'planning_department', label: 'Planning Department' },
    { value: 'production_engineer', label: 'Production Engineering' },
    { value: 'quality_inspector', label: 'Quality Control' },
    { value: 'stage_worker', label: 'Stage Shop Floor' },
    { value: 'trolley_prod', label: 'Trolley Production Supervisor' },
    { value: 'factory_supervisor', label: 'Factory Supervisor' },
    { value: 'factory_entrance', label: 'Factory Entrance TV Monitor' },
    { value: 'section_dashboard', label: 'Section TV Dashboard' },
    { value: 'hr_portal', label: 'HR Executive Portal' },
    { value: 'hr_admin', label: 'HR Administration Portal' },
    { value: 'store', label: 'Store & Inventory' },
    { value: 'section_supervisor', label: 'Section Supervisor' },
    { value: 'reports_analytics', label: 'Reports & Analytics' },
    { value: 'site_team', label: 'Site Deliveries' },
    { value: 'warehouse', label: 'Warehouse (Pool Receiving)' },
    { value: 'procurement', label: 'Procurement & Purchasing' },
  ];

  const AccountsTab = () => {
    const [accounts, setAccounts] = useState<AuthUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [showForm, setShowForm] = useState(false);
    const [search, setSearch] = useState('');
    const [accountFilter, setAccountFilter] = useState<'all' | 'hr_admin'>('all');

    // New-account form
    const [newUsername, setNewUsername] = useState('');
    const [newDisplayName, setNewDisplayName] = useState('');
    const [newRole, setNewRole] = useState<ViewRole>('section_supervisor');
    const [newAllowedRoles, setNewAllowedRoles] = useState<ViewRole[]>(['section_supervisor']);
    const [newEmployeeId, setNewEmployeeId] = useState<string>('');
    const [newPasswordMode, setNewPasswordMode] = useState<'auto' | 'manual'>('auto');
    const [newPassword, setNewPassword] = useState('');
    const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // One-time reveal of a freshly issued password (auto-generated or admin-set)
    const [revealedPassword, setRevealedPassword] = useState<{ username: string; password: string; isCustom: boolean } | null>(null);
    const [showRevealed, setShowRevealed] = useState(true);
    const [copiedFlag, setCopiedFlag] = useState(false);

    // Reset-password modal (choose auto-generate vs assign a specific password)
    const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
    const [resetMode, setResetMode] = useState<'auto' | 'manual'>('auto');
    // Per-account "additional portal access" editor modal
    const [accessEditTarget, setAccessEditTarget] = useState<AuthUser | null>(null);
    const [accessDraft, setAccessDraft] = useState<ViewRole[]>([]);
    const [accessSaving, setAccessSaving] = useState(false);
    const [resetPassword, setResetPassword] = useState('');
    const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
    const [showResetPassword, setShowResetPassword] = useState(false);
    const [resetError, setResetError] = useState<string | null>(null);
    // Reset-ALL-passwords (Management only): one-time sheet of temporary passwords.
    const [resetAllBusy, setResetAllBusy] = useState(false);
    const [resetAllError, setResetAllError] = useState<string | null>(null);
    const [resetAllSheet, setResetAllSheet] = useState<{ username: string; displayName: string; role: string; tempPassword: string }[] | null>(null);
    const runResetAll = async () => {
      if (!window.confirm('Reset the password of EVERY active account?\n\nEach person will get a new temporary password and must choose their own at next login. You will see the list of temporary passwords once.')) return;
      if (!window.confirm('Last check: this cannot be undone. Everyone currently logged in will need the new password next time. Continue?')) return;
      setResetAllBusy(true);
      setResetAllError(null);
      try {
        const res = await resetAllPasswords();
        setResetAllSheet(res.sheet);
        loadAccounts();
      } catch (err: any) {
        setResetAllError(err?.message || 'Could not reset passwords.');
      } finally {
        setResetAllBusy(false);
      }
    };
    const sheetCsv = () => ['Name,Username,Role,Temporary password', ...(resetAllSheet || []).map(r => [r.displayName, r.username, r.role, r.tempPassword].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\r\n');
    const downloadSheet = () => {
      const url = URL.createObjectURL(new Blob([sheetCsv()], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `password-reset-sheet-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      URL.revokeObjectURL(url);
    };
    const [resetSaving, setResetSaving] = useState(false);

    const loadAccounts = () => {
      setLoading(true);
      setLoadError(null);
      listUserAccounts()
        .then(setAccounts)
        .catch((err) => setLoadError(err?.message || 'Failed to load accounts. Are you signed in as HR or Management?'))
        .finally(() => setLoading(false));
    };

    useEffect(() => { loadAccounts(); }, []);

    const filtered = useMemo(() => accounts.filter(a =>
      (accountFilter === 'all' || a.role === 'hr_admin') && (
        (a.username || '').toLowerCase().includes(search.toLowerCase()) ||
        (a.displayName || '').toLowerCase().includes(search.toLowerCase())
      )
    ), [accounts, search, accountFilter]);
    const hrAdminCount = accounts.filter(a => a.role === 'hr_admin').length;

    const resetForm = () => {
      setNewUsername('');
      setNewDisplayName('');
      setNewRole('section_supervisor');
      setNewAllowedRoles(['section_supervisor']);
      setNewEmployeeId('');
      setNewPasswordMode('auto');
      setNewPassword('');
      setNewPasswordConfirm('');
      setShowNewPassword(false);
      setFormError(null);
    };

    const handleCreate = async () => {
      if (!newUsername.trim() || !newDisplayName.trim()) {
        setFormError('Username and full name are required.');
        return;
      }
      if (newPasswordMode === 'manual') {
        if (newPassword.length < 8) {
          setFormError('Password must be at least 8 characters long.');
          return;
        }
        if (newPassword !== newPasswordConfirm) {
          setFormError('Passwords do not match.');
          return;
        }
      }
      setSaving(true);
      setFormError(null);
      try {
        const { user, tempPassword, isCustomPassword } = await createUserAccount({
          username: newUsername.trim(),
          displayName: newDisplayName.trim(),
          role: newRole,
          employeeId: newEmployeeId || null,
          password: newPasswordMode === 'manual' ? newPassword : null,
          allowedRoles: newAllowedRoles,
        });
        setAccounts(prev => [...prev, user]);
        setRevealedPassword({ username: user.username, password: tempPassword, isCustom: isCustomPassword });
        setShowRevealed(true);
        setShowForm(false);
        resetForm();
      } catch (err: any) {
        setFormError(err?.message || 'Failed to create account.');
      } finally {
        setSaving(false);
      }
    };

    const handleToggleActive = async (acc: AuthUser) => {
      try {
        if (acc.active) {
          await deactivateUserAccount(acc.id);
          setAccounts(prev => prev.map(a => a.id === acc.id ? { ...a, active: 0 } : a));
        } else {
          const updated = await updateUserAccount(acc.id, { active: 1 as any });
          setAccounts(prev => prev.map(a => a.id === acc.id ? updated : a));
        }
      } catch (err: any) {
        alert(err?.message || 'Failed to update account status.');
      }
    };

    const handleRoleChange = async (acc: AuthUser, role: ViewRole) => {
      try {
        const updated = await updateUserAccount(acc.id, { role });
        setAccounts(prev => prev.map(a => a.id === acc.id ? updated : a));
      } catch (err: any) {
        alert(err?.message || 'Failed to update role.');
      }
    };

    const openResetModal = (acc: AuthUser) => {
      setResetTarget(acc);
      setResetMode('auto');
      setResetPassword('');
      setResetPasswordConfirm('');
      setShowResetPassword(false);
      setResetError(null);
    };

    const closeResetModal = () => {
      setResetTarget(null);
      setResetSaving(false);
    };

    const handleConfirmReset = async () => {
      if (!resetTarget) return;
      if (resetMode === 'manual') {
        if (resetPassword.length < 8) {
          setResetError('Password must be at least 8 characters long.');
          return;
        }
        if (resetPassword !== resetPasswordConfirm) {
          setResetError('Passwords do not match.');
          return;
        }
      }
      setResetSaving(true);
      setResetError(null);
      try {
        const { tempPassword, isCustomPassword } = await resetUserPassword(
          resetTarget.id,
          resetMode === 'manual' ? resetPassword : null
        );
        setRevealedPassword({ username: resetTarget.username, password: tempPassword, isCustom: isCustomPassword });
        setShowRevealed(true);
        closeResetModal();
      } catch (err: any) {
        setResetError(err?.message || 'Failed to reset password.');
        setResetSaving(false);
      }
    };

    const copyRevealed = () => {
      if (!revealedPassword) return;
      const text = `Username: ${revealedPassword.username}\nPassword: ${revealedPassword.password}`;
      navigator.clipboard?.writeText(text).then(() => {
        setCopiedFlag(true);
        setTimeout(() => setCopiedFlag(false), 2000);
      });
    };

    // ── Idle timeout setting (reads/writes localStorage key used by App.tsx) ──
    const savedMin = (() => { try { const v = localStorage.getItem('mat_idle_timeout_min'); const n = v ? parseInt(v,10) : NaN; return (!isNaN(n) && n > 0) ? n : 3; } catch { return 3; } })();
    const [idleMinutes, setIdleMinutes] = useState<number>(savedMin);
    const [idleSaved, setIdleSaved] = useState(false);
    const handleSaveIdleTimeout = () => {
      const mins = Math.max(1, Math.min(60, idleMinutes));
      localStorage.setItem('mat_idle_timeout_min', String(mins));
      onIdleTimeoutChange?.(mins);
      setIdleMinutes(mins);
      setIdleSaved(true);
      setTimeout(() => setIdleSaved(false), 2500);
    };

    return (
      <div className="space-y-5">

        {/* ── System Settings: Idle Auto-Logout ── */}
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <div className="p-2 bg-amber-100 rounded-xl shrink-0">
              <svg className="h-4 w-4 text-amber-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            </div>
            <div>
              <h4 className="text-sm font-black text-amber-900">Auto-Logout Timer</h4>
              <p className="text-xs text-amber-700">Default sign-out time (max 60 min) for users who have not set their own with the timer button in the top bar. Shop-floor and section-supervisor accounts are always exempt.</p>
            </div>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 bg-white border border-amber-200 rounded-xl px-3 py-2">
              <input
                type="number"
                min={1}
                max={60}
                value={idleMinutes}
                onChange={e => { setIdleSaved(false); setIdleMinutes(Number(e.target.value)); }}
                className="w-16 text-sm font-bold text-slate-800 outline-none bg-transparent"
              />
              <span className="text-xs text-slate-500 font-medium">minutes</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {[1, 3, 5, 10, 15, 30, 60].map(m => (
                <button key={m} onClick={() => { setIdleMinutes(m); setIdleSaved(false); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${idleMinutes === m ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-amber-700 border-amber-200 hover:border-amber-400'}`}>
                  {m}m
                </button>
              ))}
            </div>
            <button
              onClick={handleSaveIdleTimeout}
              className={`ml-auto px-4 py-2 rounded-xl text-xs font-black transition-all ${idleSaved ? 'bg-emerald-500 text-white' : 'bg-amber-500 hover:bg-amber-600 text-white'}`}
            >
              {idleSaved ? '✓ Saved' : 'Save'}
            </button>
          </div>
          {idleSaved && <p className="text-xs text-emerald-700 font-semibold mt-2">✓ New default ({idleMinutes} min) saved. Users who set their own time keep theirs.</p>}
        </div>

        {/* Freshly-issued credential banner */}
        {revealedPassword && (
          <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-5 flex items-start gap-4">
            <div className="p-2.5 bg-emerald-100 rounded-xl shrink-0">
              <KeyRound className="h-5 w-5 text-emerald-700" />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-black text-emerald-900">Credentials ready — share these once, they won't be shown again</h4>
              <p className="text-xs text-emerald-800 mt-1">
                Give these to <span className="font-bold">{revealedPassword.username}</span> directly.{' '}
                {revealedPassword.isCustom
                  ? 'This is the exact password you set — it will not be shown again.'
                  : "They'll be asked to set their own password on first login."}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3 bg-white border border-emerald-200 rounded-xl px-4 py-3">
                <div className="text-xs">
                  <span className="text-slate-400">Username: </span>
                  <span className="font-mono font-bold text-slate-800">{revealedPassword.username}</span>
                </div>
                <div className="text-xs">
                  <span className="text-slate-400">Password: </span>
                  <span className="font-mono font-bold text-slate-800">
                    {showRevealed ? revealedPassword.password : '••••••••••'}
                  </span>
                </div>
                <button onClick={() => setShowRevealed(v => !v)} className="text-slate-400 hover:text-slate-600">
                  {showRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={copyRevealed}
                  className="ml-auto flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-900"
                >
                  <Copy className="h-3.5 w-3.5" /> {copiedFlag ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>
            <button onClick={() => setRevealedPassword(null)} className="text-emerald-400 hover:text-emerald-700 shrink-0">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Header row */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or username…"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={loadAccounts}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-500 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
            <button
              onClick={() => {
                resetForm();
                setNewRole('hr_admin');
                setNewAllowedRoles(['hr_admin']);
                setShowForm(true);
                setFormError(null);
              }}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-violet-300 text-violet-700 text-xs font-bold hover:bg-violet-50"
            >
              <Plus className="h-3.5 w-3.5" /> New HR Administrator
            </button>
            <button
              onClick={runResetAll}
              disabled={resetAllBusy}
              title="Management only — new temporary password for every active account"
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-rose-300 text-rose-700 text-xs font-bold hover:bg-rose-50 disabled:opacity-60"
            >
              {resetAllBusy ? 'Resetting…' : 'Reset ALL passwords'}
            </button>
            <button
              onClick={() => { setShowForm(true); setFormError(null); }}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700"
            >
              <Plus className="h-3.5 w-3.5" /> Create Account
            </button>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => setAccountFilter('all')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border ${accountFilter === 'all' ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-500 border-slate-200'}`}
          >All accounts ({accounts.length})</button>
          <button
            onClick={() => setAccountFilter('hr_admin')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border ${accountFilter === 'hr_admin' ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-500 border-slate-200'}`}
          >HR Administrators ({hrAdminCount})</button>
        </div>

        {resetAllError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{resetAllError}</div>
        )}
        {resetAllSheet && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-2xl flex flex-col">
              <div className="border-b border-slate-200 px-5 py-4">
                <h3 className="text-base font-black text-slate-800">Temporary passwords ({resetAllSheet.length} accounts)</h3>
                <p className="mt-1 text-xs font-semibold text-rose-600">This list is shown ONCE. Download or print it now and hand each person their own password privately. Each person must choose a new password at their next login.</p>
              </div>
              <div className="overflow-auto px-5 py-3">
                <table className="min-w-full text-left text-xs">
                  <thead><tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Username</th><th className="py-2 pr-3">Role</th><th className="py-2">Temporary password</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {resetAllSheet.map(r => (
                      <tr key={r.username}>
                        <td className="py-1.5 pr-3 font-semibold">{r.displayName}</td>
                        <td className="py-1.5 pr-3">{r.username}</td>
                        <td className="py-1.5 pr-3 text-slate-500">{r.role}</td>
                        <td className="py-1.5 font-mono font-black tracking-wider">{r.tempPassword}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
                <div className="flex gap-2">
                  <button onClick={downloadSheet} className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white hover:bg-violet-700">Download CSV</button>
                  <button onClick={() => navigator.clipboard?.writeText(sheetCsv())} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Copy</button>
                  <button onClick={() => window.print()} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">Print</button>
                </div>
                <button onClick={() => { if (window.confirm('Close? The passwords cannot be shown again.')) setResetAllSheet(null); }} className="text-xs font-bold text-slate-500 hover:underline">Close</button>
              </div>
            </div>
          </div>
        )}

        {/* Create account panel */}
        {showForm && (
          <div className="bg-white border border-violet-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                <UserCog className="h-4 w-4 text-violet-600" /> New Login Account
              </h4>
              <button onClick={() => { setShowForm(false); resetForm(); }} className="text-slate-400 hover:text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500">Full Name</label>
                <input
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="e.g. Ahmed Khan"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500">Username</label>
                <input
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="e.g. a.khan"
                  className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500">Primary Portal / Role</label>
                <select
                  value={newRole}
                  onChange={(e) => {
                    const role = e.target.value as ViewRole;
                    setNewRole(role);
                    // Keep the primary role always included in the extra-access
                    // checklist below, so it's never possible to accidentally
                    // uncheck someone's own landing portal.
                    setNewAllowedRoles(prev => Array.from(new Set([role, ...prev])));
                  }}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
                >
                  {ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">The portal they land on right after logging in.</p>
              </div>
              <div className="md:col-span-2">
                <label className="text-[11px] font-bold uppercase text-slate-500">Additional Portal Access (optional)</label>
                <p className="text-[10px] text-slate-400 mt-0.5 mb-2">
                  Check any other portals this person should be able to switch into — e.g. Management + Quality Control
                  only, with everything else (HR, Store, etc.) staying hidden from them. Leave everything unchecked besides
                  the primary role above for a single-portal account, same as before.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 border border-slate-200 rounded-xl p-3 bg-slate-50/60 max-h-48 overflow-y-auto">
                  {ROLE_OPTIONS.map(r => {
                    const checked = newAllowedRoles.includes(r.value);
                    const isPrimary = r.value === newRole;
                    return (
                      <label
                        key={r.value}
                        className={`flex items-center gap-1.5 text-[11px] px-2 py-1.5 rounded-lg cursor-pointer ${checked ? 'bg-violet-100 text-violet-800 font-semibold' : 'text-slate-600 hover:bg-white'} ${isPrimary ? 'opacity-70 cursor-not-allowed' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isPrimary}
                          onChange={(e) => {
                            setNewAllowedRoles(prev =>
                              e.target.checked ? Array.from(new Set([...prev, r.value])) : prev.filter(x => x !== r.value)
                            );
                          }}
                          className="accent-violet-600"
                        />
                        {r.label}{isPrimary ? ' (primary)' : ''}
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-500">Link to Employee (optional)</label>
                <EmployeeSearchSelect employees={employees} value={newEmployeeId} onChange={id => setNewEmployeeId(id)} accent="violet" placeholder="Select employee…" clearLabel="— None —" />
              </div>
            </div>

            <p className="text-[11px] text-slate-400">
              A temporary password will be generated automatically and shown once after you create the account.
            </p>

            <div className="border border-slate-200 rounded-xl p-3.5 space-y-3 bg-slate-50/60">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={newPasswordMode === 'auto'}
                    onChange={() => { setNewPasswordMode('auto'); setFormError(null); }}
                  />
                  Auto-generate password
                </label>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={newPasswordMode === 'manual'}
                    onChange={() => { setNewPasswordMode('manual'); setFormError(null); }}
                  />
                  Set password myself
                </label>
              </div>

              {newPasswordMode === 'auto' ? (
                <p className="text-[11px] text-slate-400">
                  A temporary password will be generated automatically and shown once after you create the account. The person will be asked to set their own password on first login.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-500">Password</label>
                    <div className="flex items-center gap-2 mt-1 px-3 py-2.5 rounded-xl border border-slate-200 bg-white focus-within:ring-2 focus-within:ring-violet-200">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full text-sm outline-none"
                      />
                      <button type="button" onClick={() => setShowNewPassword(v => !v)} className="text-slate-400 hover:text-slate-600 shrink-0">
                        {showNewPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-500">Confirm Password</label>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPasswordConfirm}
                      onChange={(e) => setNewPasswordConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 sm:col-span-2">
                    This exact password will be set on the account. The person won't be forced to change it on first login.
                  </p>
                </div>
              )}
            </div>

            {formError && (
              <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{formError}</div>
            )}

            <div className="flex justify-end gap-2">
              <button
                onClick={() => { setShowForm(false); resetForm(); }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleCreate}
                disabled={saving}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" /> {saving ? 'Creating…' : 'Create Account'}
              </button>
            </div>
          </div>
        )}

        {/* Accounts table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {loading ? (
            <p className="p-6 text-sm text-slate-400">Loading accounts…</p>
          ) : loadError ? (
            <p className="p-6 text-sm text-red-600">{loadError}</p>
          ) : filtered.length === 0 ? (
            <p className="p-6 text-sm text-slate-400">{accountFilter === 'hr_admin' ? 'No HR Administrators yet. Click "New HR Administrator" to add the first one.' : 'No accounts yet. Click "Create Account" to add the first one.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 font-bold">
                  <tr>
                    <td className="px-4 py-3">Name</td>
                    <td className="px-4 py-3">Username</td>
                    <td className="px-4 py-3">Role / Portal</td>
                    <td className="px-4 py-3">Status</td>
                    <td className="px-4 py-3">Last Login</td>
                    <td className="px-4 py-3 text-right">Actions</td>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map(acc => (
                    <tr key={acc.id} className={!acc.active ? 'opacity-50' : ''}>
                      <td className="px-4 py-3 font-bold text-slate-800">{acc.displayName || '—'}</td>
                      <td className="px-4 py-3 font-mono text-slate-500">{acc.username || '—'}</td>
                      <td className="px-4 py-3">
                        <select
                          value={acc.role}
                          onChange={(e) => handleRoleChange(acc, e.target.value as ViewRole)}
                          className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-violet-200"
                        >
                          {ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                        {(() => {
                          const effective = getAllowedRoles(acc);
                          const extra = effective.length - 1; // beyond the primary role
                          return (
                            <button
                              onClick={() => {
                                setAccessEditTarget(acc);
                                setAccessDraft(effective);
                              }}
                              className="block mt-1 text-[10px] font-semibold text-violet-600 hover:text-violet-800 hover:underline"
                            >
                              {effective.length === ROLE_OPTIONS.length
                                ? 'Full access (all portals)'
                                : extra > 0
                                ? `+${extra} more portal${extra === 1 ? '' : 's'}`
                                : 'Single portal only'}
                              {' · Edit access'}
                            </button>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        {acc.active ? (
                          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-full">Active</span>
                        ) : (
                          <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-1 rounded-full">Disabled</span>
                        )}
                        {!!acc.mustChangePassword && acc.active && (
                          <span className="ml-1.5 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-1 rounded-full">Temp password</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-400 text-xs">
                        {acc.lastLoginAt ? fmtDate(acc.lastLoginAt) : 'Never'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => openResetModal(acc)}
                            title="Reset password"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-violet-700 hover:bg-violet-50"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleToggleActive(acc)}
                            title={acc.active ? 'Disable account' : 'Re-enable account'}
                            className={`p-1.5 rounded-lg hover:bg-slate-50 ${acc.active ? 'text-slate-400 hover:text-red-600' : 'text-slate-400 hover:text-emerald-600'}`}
                          >
                            {acc.active ? <XCircle className="h-3.5 w-3.5" /> : <CheckCircle className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Reset-password modal */}
        {resetTarget && (
          <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4" onClick={closeResetModal}>
            <div
              className="bg-white rounded-2xl p-5 shadow-2xl w-full max-w-md space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-violet-600" /> Reset Password
                </h4>
                <button onClick={closeResetModal} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-slate-500">
                For <span className="font-bold text-slate-700">{resetTarget.displayName}</span> ({resetTarget.username}). Their current password will stop working immediately.
              </p>

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={resetMode === 'auto'}
                    onChange={() => { setResetMode('auto'); setResetError(null); }}
                  />
                  Auto-generate password
                </label>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    checked={resetMode === 'manual'}
                    onChange={() => { setResetMode('manual'); setResetError(null); }}
                  />
                  Set password myself
                </label>
              </div>

              {resetMode === 'manual' && (
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-500">New Password</label>
                    <div className="flex items-center gap-2 mt-1 px-3 py-2.5 rounded-xl border border-slate-200 focus-within:ring-2 focus-within:ring-violet-200">
                      <input
                        type={showResetPassword ? 'text' : 'password'}
                        value={resetPassword}
                        onChange={(e) => setResetPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full text-sm outline-none"
                      />
                      <button type="button" onClick={() => setShowResetPassword(v => !v)} className="text-slate-400 hover:text-slate-600 shrink-0">
                        {showResetPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-500">Confirm New Password</label>
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      value={resetPasswordConfirm}
                      onChange={(e) => setResetPasswordConfirm(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full mt-1 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-violet-200"
                    />
                  </div>
                </div>
              )}

              {resetError && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{resetError}</div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  onClick={closeResetModal}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmReset}
                  disabled={resetSaving}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" /> {resetSaving ? 'Saving…' : 'Reset Password'}
                </button>
              </div>
            </div>
          </div>
        )}

        {accessEditTarget && (
          <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4" onClick={() => setAccessEditTarget(null)}>
            <div
              className="bg-white rounded-2xl p-5 shadow-2xl w-full max-w-md space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-800 flex items-center gap-2">
                  <UserCog className="h-4 w-4 text-violet-600" /> Portal Access
                </h4>
                <button onClick={() => setAccessEditTarget(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-slate-500">
                For <span className="font-bold text-slate-700">{accessEditTarget.displayName}</span> ({accessEditTarget.username}).
                Choose exactly which portals this account can open. Their primary role
                (<span className="font-semibold">{ROLE_OPTIONS.find(r => r.value === accessEditTarget.role)?.label || accessEditTarget.role}</span>)
                is always included and can't be removed here — change it from the Role dropdown in the table instead.
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 border border-slate-200 rounded-xl p-3 bg-slate-50/60 max-h-64 overflow-y-auto">
                {ROLE_OPTIONS.map(r => {
                  const checked = accessDraft.includes(r.value);
                  const isPrimary = r.value === accessEditTarget.role;
                  return (
                    <label
                      key={r.value}
                      className={`flex items-center gap-1.5 text-[11px] px-2 py-1.5 rounded-lg cursor-pointer ${checked ? 'bg-violet-100 text-violet-800 font-semibold' : 'text-slate-600 hover:bg-white'} ${isPrimary ? 'opacity-70 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isPrimary}
                        onChange={(e) => {
                          setAccessDraft(prev =>
                            e.target.checked ? Array.from(new Set([...prev, r.value])) : prev.filter(x => x !== r.value)
                          );
                        }}
                        className="accent-violet-600"
                      />
                      {r.label}{isPrimary ? ' (primary)' : ''}
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAccessDraft(ROLE_OPTIONS.map(r => r.value))}
                  className="text-[11px] font-bold text-violet-600 hover:underline"
                >
                  Select all (full admin access)
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setAccessDraft([accessEditTarget.role])}
                  className="text-[11px] font-bold text-violet-600 hover:underline"
                >
                  Reset to single portal only
                </button>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setAccessEditTarget(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    setAccessSaving(true);
                    try {
                      const updated = await updateUserAccount(accessEditTarget.id, { allowedRoles: accessDraft });
                      setAccounts(prev => prev.map(a => a.id === accessEditTarget.id ? updated : a));
                      setAccessEditTarget(null);
                    } catch (err: any) {
                      alert(err?.message || 'Failed to update portal access.');
                    } finally {
                      setAccessSaving(false);
                    }
                  }}
                  disabled={accessSaving}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" /> {accessSaving ? 'Saving…' : 'Save Access'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // TABS CONFIG
  // ─────────────────────────────────────────────────────────────────────────────


  // Punches of the last 30 days are already in memory, which is enough to find what needs a look today.
  const attendanceIndex = useMemo(
    () => indexAttendance({ punches: employeePunches, leaves, medicals, siteDeployed, holidays: hrHolidaysC.items, profiles: profileById }),
    [employeePunches, leaves, medicals, siteDeployed, hrHolidaysC.items, profileById],
  );
  const followUps = useMemo(
    () => (isAdmin ? [] : buildFollowUps(employees, attendanceIndex, profileById, localDateStr())),
    [employees, attendanceIndex, profileById, isAdmin],
  );
  const urgentCount = followUps.filter(i => URGENT_KINDS.includes(i.kind)).length;

  const pendingLeaveCount = leaves.filter(l => l.status === 'Pending').length;
  const pendingPurchaseCount = purchaseRequests.filter(r => r.status === 'Pending').length;
  // Visa alerts shown at header level too, so it's visible without opening Directory.
  const visaExpiringCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return employees.filter(e => {
      if (!e.visaExpiryDate) return false;
      const expiry = new Date(e.visaExpiryDate);
      if (isNaN(expiry.getTime())) return false;
      const daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      return daysLeft < 61;
    }).length;
  }, [employees]);
  const passportExpiringCount = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return employees.filter(e => {
      if (!e.passportExpiryDate) return false;
      const expiry = new Date(e.passportExpiryDate);
      if (isNaN(expiry.getTime())) return false;
      const daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      return daysLeft < 182;
    }).length;
  }, [employees]);

  return (
    <div className="space-y-6">
      <HRToastHost />
      {paletteOpen && (
        <CommandPalette
          employees={employees}
          tabs={HR_NAV.flatMap(g => g.items).filter(i => !isAdmin || HR_ADMIN_TABS.includes(i.id)).map(i => ({ id: i.id, label: i.label }))}
          onOpenEmployee={(id) => {
            // HR Administration has no employee file, so the search opens the attendance of that person.
            if (isAdmin) { setJump({ name: employees.find(e => e.id === id)?.name }); selectTab('attendance'); return; }
            setFocusEmp(f => ({ id, n: f.n + 1 })); setActiveTab('emp360');
          }}
          onGoTab={(id) => setActiveTab(id as any)}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      <HRShell
        title={isAdmin ? 'HR Administration' : 'HR Executive'}
        active={activeTab}
        onSelect={(id) => selectTab(id as any)}
        onSearch={() => setPaletteOpen(true)}
        hiddenTabs={isAdmin ? HR_ADMIN_HIDDEN_TABS : undefined}
        employeeCount={isAdmin ? employees.length : currentStaff.length}
        onExit={onExitHR}
        badges={{
          followup: { n: urgentCount, what: 'Employees to follow up' },
          requests: { n: hrReqC.items.filter(r => r.status === 'Pending').length, what: 'Requests waiting for a decision' },
          leave: { n: pendingLeaveCount, what: 'Leave requests pending' },
          purchases: { n: isAdmin ? 0 : pendingPurchaseCount, what: 'Purchase requests pending' },
          directory: { n: visaExpiringCount, what: 'Visas expired or expiring within 60 days' },
          passports: { n: isAdmin ? 0 : passportExpiringCount, what: 'Passports expired or expiring within 6 months' },
        }}
      >
      {/* Tab Content (keyed: clicking the open tab again restarts it) */}
      <React.Fragment key={tabResetKey}>
      {(() => {
        // HR Suite screens. In HR Administration these run inside the in-memory demo sandbox.
        const demo = isAdmin;
        const suite = (
          <>
            {activeTab === 'hrdash' && <HRDashboard employees={employees} employeePunches={employeePunches} leaves={leaves} warnings={warnings} accidents={accidents} followUps={urgentCount} onNavigate={(t) => setActiveTab(t as any)} />}
            {activeTab === 'emp360' && <Employee360 employees={employees} user={currentUserName} initialEmployeeId={focusEmp.id} focusNonce={focusEmp.n} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} leaves={demo ? [] : leaves} warnings={demo ? [] : warnings} accidents={demo ? [] : accidents} medicals={demo ? [] : medicals} payroll={demo ? [] : payroll} />}
            {activeTab === 'docs' && <DocumentsVault employees={employees} user={currentUserName} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} />}
            {activeTab === 'cases' && <DisciplineCases employees={employees} user={currentUserName} warnings={demo ? [] : warnings}
              onIssueWarning={(w) => { if (!demo) saveWarnings([w as Warning, ...warnings]); }} />}
            {activeTab === 'requests' && <RequestCenter employees={employees} user={currentUserName} onGoLetters={() => setActiveTab('letters')} />}
            {activeTab === 'safety' && <SafetyTraining employees={employees} user={currentUserName} accidents={demo ? [] : accidents}
              onAccidentStatus={(id, status) => { if (!demo) saveAccidents(accidents.map(a => a.id === id ? { ...a, status } : a)); }} />}
            {activeTab === 'reviews' && <PerformanceReviews employees={employees} user={currentUserName} />}
            {activeTab === 'letters' && <LettersCenter employees={employees} user={currentUserName} payroll={demo ? [] : payroll} />}
            {activeTab === 'health' && <DataHealth employees={employees} user={currentUserName} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} onNavigate={(t) => setActiveTab(t as any)} />}
            {activeTab === 'grid' && <QuickEntryGrid employees={employees} user={currentUserName} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} companies={companyList && companyList.length > 0 ? companyList : [...COMPANIES]} departments={savedDepartments} />}
            {activeTab === 'otcalc' && <OvertimeSalary employees={employees} payroll={demo ? [] : payroll} leaves={leaves} user={currentUserName} />}
            {activeTab === 'mastersal' && <MasterSalarySheet employees={employees} user={currentUserName} saveEmployees={demo ? undefined : onAddEmployeesBulk} changeBadge={demo ? undefined : onChangeEmployeeBadge} />}
            {activeTab === 'wps' && <PayrollCompliance employees={employees} payroll={demo ? [] : payroll} leaves={leaves} user={currentUserName} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} onNavigate={(t) => setActiveTab(t as any)} />}
            {activeTab === 'expenses' && <Expenses employees={employees} user={currentUserName} />}
            {activeTab === 'holidays' && <HolidayCalendar employees={employees} leaves={leaves} user={currentUserName} />}
            {activeTab === 'reminders' && <ExpiryReminders user={currentUserName} demo={demo} />}
            {activeTab === 'import' && <ExcelImportHub employees={employees} user={currentUserName} saveEmployees={demo ? async () => {} : onAddEmployeesBulk} />}
            {activeTab === 'fleet' && <Fleet employees={employees} user={currentUserName} />}
            {activeTab === 'recruit' && <Recruitment employees={employees} user={currentUserName} />}
            {activeTab === 'relations' && <EmployeeRelations employees={employees} user={currentUserName} />}
            {activeTab === 'settle' && <FinalSettlement employees={employees} user={currentUserName} />}
            {activeTab === 'audit' && <AuditTrail />}
          </>
        );
        if (HR_SUITE_TAB_IDS.includes(activeTab)) return demo ? <HRSandboxProvider key={activeTab}>{suite}</HRSandboxProvider> : suite;
        return null;
      })()}
      {isAdmin && (HR_DEMO_RECORD_TABS as string[]).includes(activeTab) && <DemoRecords kind={activeTab as any} />}
      {!isAdmin && activeTab === 'followup' && (
        <FollowUp employees={employees} items={followUps} lastDay={attendanceIndex.recorded[attendanceIndex.recorded.length - 1] || ''} user={currentUserName} saveEmployees={onAddEmployeesBulk}
          onAttendance={(name, date) => { setJump({ name, date }); setActiveTab('attendance'); }}
          onLeave={name => { setJump({ name }); setActiveTab('leave'); }}
          onNewLeave={(id, date) => { setJump({ newLeaveFor: id, date }); setActiveTab('leave'); }} />
      )}
      {activeTab === 'directory' && <StableTab render={DirectoryTab} />}
      {!isAdmin && activeTab === 'passports' && <StableTab render={PassportsTab} />}
      {activeTab === 'attendance' && <StableTab render={AttendanceTab} />}
      {!isAdmin && activeTab === 'payroll' && <StableTab render={PayrollTab} />}
      {activeTab === 'leave' && <StableTab render={LeaveTab} />}
      {!isAdmin && activeTab === 'leavetracker' && <LeaveTracker employees={employees} leaves={leaves} user={currentUserName} canEditEmployees saveLeaves={list => saveLeaves(list as LeaveRequest[])} />}
      {activeTab === 'warnings' && <StableTab render={WarningsTab} />}
      {activeTab === 'accidents' && <StableTab render={AccidentsTab} />}
      {activeTab === 'medical' && <StableTab render={MedicalTab} />}
      {!isAdmin && activeTab === 'purchases' && <StableTab render={PurchaseRequestsTab} />}
      {!isAdmin && activeTab === 'reports' && <StableTab render={ReportsTab} />}
      {!isAdmin && activeTab === 'accounts' && <StableTab render={AccountsTab} />}
      </React.Fragment>
      </HRShell>

      {/* ── A4 Print / PDF Report Modal (Absent / Accident / Medical reports) ── */}
      {printReport && (
        <div id="hr-report-modal-overlay" className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              body * { visibility: hidden !important; }
              #printable-hr-report, #printable-hr-report * { visibility: visible !important; }
              #printable-hr-report {
                position: absolute !important; left: 0; top: 0; width: 100%;
                background: white !important; color: black !important; padding: 1.5cm !important;
              }
              /* The on-screen modal clips its content to fit the viewport
                 (max-h-[90vh] + overflow-y-auto) so it can scroll. That clip
                 still applies during print even though #printable-hr-report
                 is absolutely positioned — the browser's print pagination
                 then fights that clipped, scrollable box and produces
                 overlapping/duplicated rows across page breaks. Removing the
                 clip here (print only) is what actually fixes it. */
              #hr-report-modal-overlay, #hr-report-modal-box {
                position: static !important;
                overflow: visible !important;
                max-height: none !important;
                height: auto !important;
                display: block !important;
              }
              #printable-hr-report table { page-break-inside: auto; }
              #printable-hr-report tr { page-break-inside: avoid; break-inside: avoid; }
              #printable-hr-report thead { display: table-header-group; }
              .no-print { display: none !important; }
              @page { size: A4; margin: 1cm; }
            }
          ` }} />
          <div id="hr-report-modal-box" className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="no-print flex items-center justify-between border-b border-slate-200 px-5 py-3 sticky top-0 bg-white rounded-t-2xl">
              <span className="text-xs font-bold uppercase text-slate-500">{printReport.title} — Preview (A4)</span>
              <div className="flex gap-2">
                <button
                  onClick={() => setTimeout(() => window.print(), 50)}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button
                  onClick={() => exportTablePdf({
                    title: printReport.title,
                    subtitle: printReport.subtitle,
                    columns: printReport.columns.map(c => ({ header: c.header, dataKey: c.key })),
                    rows: printReport.rows,
                    filename: printReport.title.replace(/\s+/g, '_'),
                    orientation: 'portrait',
                    deptLine: 'HR Department — ERP System',
                  })}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                  <Download className="h-3.5 w-3.5" /> Download PDF (A4)
                </button>
                <button onClick={() => setPrintReport(null)} className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-lg cursor-pointer">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div id="printable-hr-report" className="bg-white text-slate-900 p-8">
              <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3 mb-4">
                <div className="flex items-center gap-3">
                  <img src="/logo.png" alt="MAT Plastic Industries LLC" className="h-12 w-auto object-contain" />
                  <div>
                    <h2 className="text-lg font-black tracking-tight">MAT PLASTIC INDUSTRIES LLC</h2>
                    <p className="text-xs text-slate-600">{printReport.departmentLabel || 'HR Department'} — {printReport.title}</p>
                  </div>
                </div>
                <div className="text-right text-xs text-slate-600 shrink-0">
                  <div>Generated: {new Date().toLocaleString('en-GB')}</div>
                </div>
              </div>

              <p className="text-xs text-slate-600 mb-4">{printReport.subtitle}</p>

              <table className="w-full text-xs border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 uppercase">
                    {printReport.columns.map(c => (
                      <th key={c.key} className="text-left px-3 py-2 border border-slate-300">{c.header}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {printReport.rows.length === 0 ? (
                    <tr><td colSpan={printReport.columns.length} className="text-center py-8 text-slate-400 border border-slate-300">No records found</td></tr>
                  ) : printReport.rows.map((r, i) => (
                    <tr key={i} className="odd:bg-white even:bg-slate-50">
                      {printReport.columns.map(c => (
                        <td key={c.key} className="px-3 py-1.5 border border-slate-300 align-top">{r[c.key]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="mt-10 flex justify-between text-xs text-slate-600">
                <div>
                  <p className="border-t border-slate-400 pt-1 w-48">Prepared By</p>
                </div>
                <div>
                  <p className="border-t border-slate-400 pt-1 w-48">HR Manager Signature</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
