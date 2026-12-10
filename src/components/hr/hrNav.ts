// ───────────────────────────────────────────────────────────
// HR portal navigation: which screen (tab id) lives in which sidebar section.
// Only the grouping is defined here. Labels, icons and badges come from HRPortal,
// and a screen missing from this list still appears (under the last section),
// so nothing can ever disappear from the portal by mistake.
// ───────────────────────────────────────────────────────────

export interface HRNavDef { id: string; label: string; tabs: string[] }

export const HR_SECTIONS: HRNavDef[] = [
  { id: 'home', label: 'Home', tabs: ['hrdash'] },
  { id: 'people', label: 'People', tabs: ['directory', 'emp360', 'recruit', 'settle'] },
  { id: 'time', label: 'Time & Leave', tabs: ['attendance', 'leave', 'balance', 'holidays'] },
  { id: 'payroll', label: 'Payroll', tabs: ['payroll', 'otcalc', 'wps', 'expenses'] },
  { id: 'docs', label: 'Compliance', tabs: ['docs', 'passports', 'reminders', 'medical', 'safety'] },
  { id: 'cases', label: 'Cases & Requests', tabs: ['requests', 'cases', 'warnings', 'accidents', 'relations', 'reviews', 'letters'] },
  { id: 'data', label: 'Data & Admin', tabs: ['grid', 'import', 'health', 'reports', 'audit', 'purchases', 'fleet', 'accounts'] },
];
