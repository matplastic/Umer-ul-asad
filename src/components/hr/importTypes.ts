// What each Excel import knows how to read, check and save.
import type { Employee } from '../../types';
import {
  HRProfile, HRDocument, HRTraining, HRPPE, HRVehicle, HRFuelLog, HRLeaveAdjust, HRExpense, EXPENSE_CATEGORIES, EXPENSE_METHODS, DOC_TYPES, TRAINING_COURSES, PPE_ITEMS,
  newId, bulkUpsertHR, currentAssignment,
} from '../../lib/hrStore';
import { ImportCol, MatchResult, matchEmployee, parseDate, parseNum, cellText } from '../../lib/excelImport';

export type ImportTypeId = 'passport' | 'profile' | 'documents' | 'training' | 'ppe' | 'vehicles' | 'fuel' | 'leavebalance' | 'expenses';

export interface ImportCtx {
  employees: Employee[];
  user?: string;
  overwrite: boolean;               // true = replace values already stored; false = only fill blanks
  profiles: HRProfile[];
  docs: HRDocument[];
  training: HRTraining[];
  ppe: HRPPE[];
  vehicles: HRVehicle[];
  logs: HRFuelLog[];
  leaveAdjusts: HRLeaveAdjust[];
  expenses: HRExpense[];
  saveEmployees: (list: Employee[]) => void | Promise<void>;
}

export interface RowResult {
  action: 'add' | 'update' | 'skip' | 'error';
  message?: string;           // reason for skip / error, or a warning
  summary: string;            // short human description shown in the preview
  key?: string;               // detects the same record twice inside the file
  payload?: any;
}

export interface ImportType {
  id: ImportTypeId;
  label: string;
  blurb: string;
  needsEmployee: boolean;
  supportsOverwrite: boolean;
  cols: ImportCol[];
  notes: string[];
  templateFile: string;
  /** Turn one sheet row (already parsed per column) into a result. `emp` is the matched employee (when needed). */
  build: (ctx: ImportCtx, v: Record<string, any>, emp: Employee | undefined, match: MatchResult) => RowResult;
  commit: (ctx: ImportCtx, items: any[]) => Promise<{ added: number; updated: number }>;
}

const T = (key: string, label: string, aliases: string[], example: string, required = false): ImportCol => ({ key, label, aliases, kind: 'text', example, required });
const D = (key: string, label: string, aliases: string[], example: string, required = false): ImportCol => ({ key, label, aliases, kind: 'date', example, required });
const N = (key: string, label: string, aliases: string[], example: string, required = false): ImportCol => ({ key, label, aliases, kind: 'number', example, required });

const BADGE = T('badge', 'Badge No', ['badge', 'badgenumber', 'employeeid', 'empid', 'empno', 'employeeno', 'id', 'staffno', 'card no'], '1023');
const NAME = T('name', 'Employee Name', ['name', 'employee', 'fullname', 'staffname', 'worker'], 'Ali Hassan Khan');

const keep = <T,>(oldV: T | undefined | null, newV: T | undefined, overwrite: boolean): T | undefined =>
  newV === undefined || newV === '' as any ? (oldV ?? undefined) : (overwrite ? newV : (oldV === undefined || oldV === null || (oldV as any) === '' ? newV : oldV));

const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const pick = (list: readonly string[], raw: string, synonyms: Record<string, string> = {}): string => {
  const c = canon(raw);
  if (!c) return '';
  if (synonyms[c]) return synonyms[c];
  return list.find(x => canon(x) === c) || raw.trim();
};
const DOC_SYN: Record<string, string> = { eid: 'Emirates ID', emiratesid: 'Emirates ID', id: 'Emirates ID', labourcard: 'Labour Card', laborcard: 'Labour Card', workpermit: 'Labour Card', insurance: 'Health Insurance', medical: 'Medical Fitness', fitness: 'Medical Fitness', licence: 'Driving License', license: 'Driving License', drivinglicence: 'Driving License', contract: 'Employment Contract', photo: 'Photo', passportcopy: 'Passport', visacopy: 'Visa' };
const PPE_SYN: Record<string, string> = { shoes: 'Safety Shoes', boots: 'Safety Shoes', helmet: 'Safety Helmet', hardhat: 'Safety Helmet', goggles: 'Safety Goggles', mask: 'Dust Mask / Respirator', respirator: 'Dust Mask / Respirator', earplug: 'Ear Plugs', earplugs: 'Ear Plugs', vest: 'Hi-Vis Vest', overall: 'Coverall' };
const COURSE_SYN: Record<string, string> = { hse: 'HSE Safety Induction', safety: 'HSE Safety Induction', firstaid: 'First Aid', fire: 'Fire Safety', iso: 'ISO 9001 Awareness', gmp: 'GMP Awareness', chemical: 'Chemical Handling (GRP / Resin)', forklift: 'Forklift / Crane Operation' };

const bad = (message: string): RowResult => ({ action: 'error', message, summary: '' });
const dateErr = (label: string, raw: any) => `${label} “${cellText(raw)}” is not a valid date`;
const dateOf = (raw: any): string | null => parseDate(raw);

const plateKey = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmtShort = (iso?: string) => iso || '—';

// ─────────── Passport & visa → Directory ───────────
const passport: ImportType = {
  id: 'passport', label: 'Passport & visa', blurb: 'Passport number, issue and expiry date, nationality and visa expiry → updates the Directory', needsEmployee: true, supportsOverwrite: true,
  templateFile: 'Passport_import_template.xlsx',
  cols: [BADGE, NAME, T('no', 'Passport Number', ['passportno', 'passport', 'passportnumber', 'ppno'], 'AB1234567'), T('country', 'Nationality', ['country', 'passportcountry', 'issuingcountry'], 'Pakistan'),
    D('issue', 'Passport Issue Date', ['issuedate', 'dateofissue', 'issue', 'passportissue', 'issueddate'], '14/03/2019'), D('expiry', 'Passport Expiry Date', ['expirydate', 'dateofexpiry', 'expiry', 'passportexpiry', 'expires', 'validuntil'], '13/03/2029'),
    D('visa', 'Visa Expiry Date', ['visaexpiry', 'visaexp', 'visa'], '30/06/2027')],
  notes: ['Fill Badge No (the number on the attendance badge) and/or the exact Employee Name. Badge is tried first, then the name.', 'Dates can be written 14/03/2029, 14-Mar-2029 or as normal Excel dates (day first).', 'Blank cells never delete anything that is already saved.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const issue = dateOf(v.issue), expiry = dateOf(v.expiry), visa = dateOf(v.visa);
    if (issue === null) return bad(dateErr('Issue date', v.issue));
    if (expiry === null) return bad(dateErr('Expiry date', v.expiry));
    if (visa === null) return bad(dateErr('Visa expiry', v.visa));
    const no = cellText(v.no).toUpperCase(), country = cellText(v.country);
    if (!no && !country && !issue && !expiry && !visa) return bad('No passport or visa details on this row');
    if (issue && expiry && expiry <= issue) return bad('Expiry date is not after the issue date');
    const next: Employee = { ...emp };
    const ow = ctx.overwrite;
    next.passportNumber = (keep(emp.passportNumber, no || undefined, ow) ?? null) as any;
    next.passportCountry = (keep(emp.passportCountry, country || undefined, ow) ?? null) as any;
    next.passportIssueDate = (keep(emp.passportIssueDate, issue || undefined, ow) ?? null) as any;
    next.passportExpiryDate = (keep(emp.passportExpiryDate, expiry || undefined, ow) ?? null) as any;
    next.visaExpiryDate = (keep(emp.visaExpiryDate, visa || undefined, ow) ?? null) as any;
    const changed = (['passportNumber', 'passportCountry', 'passportIssueDate', 'passportExpiryDate', 'visaExpiryDate'] as const).filter(k => (next[k] ?? null) !== (emp[k] ?? null));
    if (changed.length === 0) return { action: 'skip', message: 'Nothing new (already filled)', summary: 'No change', key: emp.id };
    const had = !!(emp.passportNumber || emp.passportExpiryDate);
    return { action: had ? 'update' : 'add', summary: `${next.passportNumber || '—'} · issued ${fmtShort(next.passportIssueDate || undefined)} · expires ${fmtShort(next.passportExpiryDate || undefined)}${visa ? ` · visa ${visa}` : ''}`, key: emp.id, payload: next };
  },
  async commit(ctx, items) {
    await ctx.saveEmployees(items as Employee[]);
    return { added: items.filter(() => true).length, updated: 0 };
  },
};

// ─────────── Employee details (HR profile + Directory) ───────────
// One row per employee. Accepts this ERP's own template AND the BARSSS payroll sheet
// (headers such as Code, Surname, Sex, SSCNo, IdentificationInfo.Father, Extensions.EasyCustBO.LABORCARD…).
const BADGE_P = T('badge', 'Badge No', [...BADGE.aliases, '=code', 'sicilno', 'staffcode'], '1023');
const PERSON = (list: readonly string[], raw: string, num: Record<string, string>): string | undefined => {
  const c = canon(raw); if (!c) return undefined;
  if (num[c]) return num[c];
  return list.find(x => canon(x).startsWith(c) || c.startsWith(canon(x)));
};
const profile: ImportType = {
  id: 'profile', label: 'Employee details (full)', blurb: 'Everything in Employee 360 — job, personal & family, passport, Emirates ID, labour card, bank / WPS, payroll codes. Also reads the BARSSS payroll sheet', needsEmployee: true, supportsOverwrite: true,
  templateFile: 'Employee_details_import_template.xlsx',
  cols: [BADGE_P, NAME,
    T('surname', 'Surname', ['lastname', 'familyname'], 'Khan'),
    T('designation', 'Designation', ['jobtitle', 'position', 'role'], 'Fiberglass Laminator'), T('collar', 'Blue / White Collar', ['collar', 'collartype', 'bluewhitecollar'], 'Blue Collar'), T('workLoc', 'Work Location', ['worklocation', 'site'], 'Factory'),
    T('type', 'Employment Type', ['employmenttype', 'contracttype'], 'Permanent'),
    D('joining', 'Joining Date', ['dateofjoining', 'doj', 'joined', 'joindate', '=indate'], '01/02/2022'), D('probEnd', 'Probation Ends', ['probationend', 'probationenddate'], ''), D('contractEnd', 'Contract Ends', ['contractend', 'contractenddate'], ''), T('reportsTo', 'Reports To', ['reportingto', 'supervisor'], ''),
    N('salary', 'Basic Salary', ['basic', 'basicsalary', 'salary', 'wagewage'], '1500'),
    N('allow', 'Allowances', ['allowance', 'allowances', 'totalallowances'], '500'), N('totalSal', 'Total Salary', ['totalsalary', 'grosssalary', 'totalwage', 'gross'], '2000'),
    D('dob', 'Date of Birth', ['dob', 'birthdate', 'dateofbirth', 'identificationinfobirthdate'], '12/05/1990'), T('birthPlace', 'Birth Place', ['birthplace', 'placeofbirth', 'identificationinfobirthplace'], 'Karachi'),
    T('gender', 'Gender', ['sex'], 'Male'), T('marital', 'Marital Status', ['maritalstatus', 'identificationinfostatus'], 'Married'), T('blood', 'Blood Group', ['bloodgroup', 'bloodtype', 'identificationinfobloodgroup'], 'O+'),
    T('father', "Father's Name", ['fathername', 'father', 'identificationinfofather'], 'Hassan Khan'), T('mother', "Mother's Name", ['mothername', 'mother', 'identificationinfomother'], 'Amina Khan'),
    T('edu', 'Qualification', ['education', 'educationlevel', 'qualification'], 'Diploma'), T('eduCode', 'Education Code', ['educationcode'], '3'),
    T('nation', 'Nationality', ['country', 'passportcountry', 'issuingcountry', 'identificationinfonationality'], 'Pakistan'), T('ccode', 'Country Code', ['countrycode', 'passportinfocountrydefinfocode'], 'PAK'),
    T('ppNo', 'Passport Number', ['passportno', 'passport', 'passportnumber', 'ppno'], 'AB1234567'), D('ppIssue', 'Passport Issue Date', ['passportissue', 'passportissuedate', 'passportinfobegdate'], '14/03/2019'), D('ppExpiry', 'Passport Expiry Date', ['passportexpiry', 'passportexpirydate', 'passportinfoenddate'], '13/03/2029'),
    D('visa', 'Visa Expiry Date', ['visaexpiry', 'visaexp', 'visa'], '30/06/2027'),
    T('eid', 'Emirates ID', ['emiratesid', 'eidno', 'emiratesidnumber', 'extensionseasycustboidnumber'], '784-1990-1234567-1'), D('eidStart', 'Emirates ID Start Date', ['eidstart', 'emiratesidstart', 'extensionseasycustboidnumberstartdate'], '10/09/2022'), D('eidExp', 'Emirates ID Expiry', ['eidexpiry', 'emiratesidexpiry', 'extensionseasycustboidnumberoutdate'], '10/09/2027'),
    T('lc', 'Labour Card No', ['labourcard', 'labourcardno', 'laborcard', 'workpermitno', 'extensionseasycustbolaborcard'], '12345678'), D('lcStart', 'Labour Card Start Date', ['labourcardstart', 'laborcardstartdate', 'extensionseasycustbolaborcardstartdate'], '10/09/2022'), D('lcExp', 'Labour Card Expiry', ['labourcardexpiry', 'laborcardexpiry', 'workpermitexpiry', 'extensionseasycustbolaborcardoutdate'], '10/09/2027'),
    T('phone', 'Phone', ['mobile', 'mobileno', 'contactno', 'phoneno'], '0501234567'), T('email', 'Email', ['emailaddress', 'mail'], ''),
    T('emName', 'Emergency Contact Name', ['emergencyname', 'emergencycontact'], 'Hassan Khan'), T('emRel', 'Emergency Relation', ['emergencyrelation', 'relation'], 'Brother'), T('emPhone', 'Emergency Phone', ['emergencyphone', 'emergencynumber'], '0501234567'),
    T('address', 'UAE Address', ['address', 'accommodation', 'uaeaddress'], 'Sajaa Labour Camp, Sharjah'), T('homeAddress', 'Home Country Address', ['homeaddress', 'homecountryaddress'], ''),
    T('pmode', 'Salary Paid By', ['paymentmode', 'paidby', 'salarymode', 'paymenttype'], 'WPS Bank'), T('pcode', 'Person Code', ['personcode', 'molpersoncode', 'employeeuniqueid', 'laboursid', 'molid'], '20022012882907'),
    T('bank', 'Bank Name', ['bankname', 'bank'], 'Emirates NBD'), T('routing', 'Bank Routing Code', ['routingcode', 'bankroutingcode', 'agentroutingcode', 'routing'], '302620122'), T('iban', 'IBAN', ['ibannumber', 'accountnumber', 'accountno', 'bankaccount'], 'AE070331234567890123456'),
    T('homeId', 'Home Country ID No', ['homecountryid', 'homecountryidnumber', 'nationalid'], ''), T('homeMobile', 'Home Country Mobile', ['homecountrymobile', 'homecountrymobilenumber', 'homephone'], ''),
    T('tshirt', 'T-shirt Size', ['tshirtsize', 'tshirt', 'shirtsize'], 'L'), T('shoe', 'Safety Shoe Size', ['safetyshoesize', 'shoesize', 'safetyshoe'], '42 EU'),
    T('sscNo', 'SSC No', ['sscno', 'ssc', 'socialsecurityno'], ''), D('groupIn', 'Group Join Date', ['groupindate', 'groupjoining'], ''), D('firmIn', 'Company Join Date', ['firmindate', 'companyjoiningdate'], ''), D('locIn', 'Location Join Date', ['locationindate'], ''), D('rights', 'Benefits Start Date', ['rightsbegdate', 'benefitsstart'], ''),
    T('workerType', 'Worker Type', ['workertype'], ''), T('personType', 'Person Type', ['persontype'], ''), T('payGroup', 'Payment Group', ['paymentgroup', 'paymentgroupcode'], 'Personnel'), T('calc', 'Wage Calc (Net/Gross)', ['wagecalctype', 'wagetype'], 'Gross'), T('curr', 'Currency Code', ['wagecurrtype', 'currency'], 'AED')],
  notes: ['One row per employee. Leave a cell empty to skip that detail — blank cells never delete saved data.',
    'Fill Badge No (or "Code") and/or the exact Employee Name; the badge is tried first.',
    'You can upload this ERP\'s template OR the BARSSS payroll sheet exactly as it is (Code, Name, Surname, Sex 1/2, Marital_Status 1/2, SSCNo, IdentificationInfo.*, PassportInfo.*, Extensions.EasyCustBO.*…).',
    'Dates: 14/03/2029, 14-Mar-2029, 2029-03-14 or normal Excel dates (day first). Gender: Male/Female or 1/2 (1 = Male). Marital: Single/Married or 1/2 (1 = Married).',
    'Payment Group: Personnel/Union/Intern or 1/2/3. Wage Calc: Net/Gross or 1/2. Salary Paid By: WPS Bank/Cash (3 = Bank).',
    'Passport, nationality, visa, phone and email update the Directory record; everything else updates Employee 360.',
    'Bank details (Person Code, Routing Code, IBAN) feed the WPS salary file. IBAN is checked when imported.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const dateKeys: [string, string][] = [['joining', 'Joining date'], ['probEnd', 'Probation end'], ['contractEnd', 'Contract end'], ['dob', 'Date of birth'], ['ppIssue', 'Passport issue date'], ['ppExpiry', 'Passport expiry date'], ['visa', 'Visa expiry'],
      ['eidStart', 'Emirates ID start'], ['eidExp', 'Emirates ID expiry'], ['lcStart', 'Labour card start'], ['lcExp', 'Labour card expiry'], ['groupIn', 'Group join date'], ['firmIn', 'Company join date'], ['locIn', 'Location join date'], ['rights', 'Benefits start date']];
    const dates: Record<string, string | null> = {};
    for (const [k, label] of dateKeys) { dates[k] = dateOf(v[k]); if (dates[k] === null) return bad(dateErr(label, v[k])); }
    const sal = parseNum(v.salary);
    if (sal === null) return bad(`Basic salary “${cellText(v.salary)}” is not a number`);
    if (dates.ppIssue && dates.ppExpiry && dates.ppExpiry <= dates.ppIssue) return bad('Passport expiry date is not after the issue date');

    const g = canon(cellText(v.gender)); const gender = g === '1' || g.startsWith('m') ? 'Male' : g === '2' || g.startsWith('f') ? 'Female' : undefined;
    if (cellText(v.gender) && !gender) return bad('Gender must be Male or Female (or 1 / 2)');
    const mr = canon(cellText(v.marital)); const marital = mr === '1' || mr.startsWith('mar') ? 'Married' : mr === '2' || mr.startsWith('s') ? 'Single' : mr.startsWith('div') ? 'Divorced' : mr.startsWith('wid') ? 'Widowed' : undefined;
    if (cellText(v.marital) && !marital) return bad('Marital status must be Single or Married (or 1 / 2)');
    const et = canon(cellText(v.type)); const type = et.startsWith('perm') ? 'Permanent' : et.startsWith('contract') ? 'Contract' : et.startsWith('prob') ? 'Probation' : et.startsWith('daily') ? 'Daily Wage' : undefined;
    const co = canon(cellText(v.collar)); const collar = co.startsWith('blue') ? 'Blue Collar' : co.startsWith('white') ? 'White Collar' : undefined;
    if (cellText(v.collar) && !collar) return bad('Collar must be Blue Collar or White Collar');
    const payGroup = PERSON(['Personnel', 'Union', 'Intern'], cellText(v.payGroup), { '1': 'Personnel', '2': 'Union', '3': 'Intern' }) as HRProfile['paymentGroup'];
    if (cellText(v.payGroup) && !payGroup) return bad('Payment Group must be Personnel, Union or Intern (or 1 / 2 / 3)');
    const calc = PERSON(['Net', 'Gross'], cellText(v.calc), { '1': 'Net', '2': 'Gross' }) as HRProfile['wageCalcType'];
    if (cellText(v.calc) && !calc) return bad('Wage calc must be Net or Gross (or 1 / 2)');
    const pm = canon(cellText(v.pmode)); const pmode = pm.startsWith('cash') ? 'Cash' : pm === '3' || pm.startsWith('wps') || pm.startsWith('bank') ? 'WPS Bank' : undefined;
    if (cellText(v.pmode) && !pmode) return bad('Salary Paid By must be WPS Bank or Cash');
    const ibanRaw = cellText(v.iban).replace(/\s+/g, '').toUpperCase();
    if (ibanRaw && !/^AE\d{21}$/.test(ibanRaw)) return bad('IBAN must be 23 characters: AE + 21 digits');
    const pcode = cellText(v.pcode).replace(/\s+/g, ''), routing = cellText(v.routing).replace(/\s+/g, '');
    if (pcode && !/^\d{14}$/.test(pcode)) return bad('Person Code must be 14 digits');
    if (routing && !/^\d{9}$/.test(routing)) return bad('Bank Routing Code must be 9 digits');
    const email = cellText(v.email);
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return bad('Email address is not valid');
    // "Education" can be the payroll code (1–8) or the real qualification
    const eduRaw = cellText(v.edu), eduCodeRaw = cellText(v.eduCode);
    const eduCode = /^[1-8]$/.test(eduCodeRaw) ? eduCodeRaw : /^[1-8]$/.test(eduRaw) ? eduRaw : undefined;
    if (eduCodeRaw && !eduCode) return bad('Education code must be a number from 1 to 8');
    const eduText = /^[1-8]$/.test(eduRaw) ? undefined : (eduRaw || undefined);

    const old = ctx.profiles.find(p => p.id === emp.id);
    const ow = ctx.overwrite;
    const base: HRProfile = { ...(old || { id: emp.id }), id: emp.id };
    const set = (k: keyof HRProfile, val: any) => { const nv = keep((base as any)[k], val === '' ? undefined : val, ow); if (nv !== undefined) (base as any)[k] = nv; };
    const txt = (k: string) => cellText(v[k]) || undefined;
    set('designation', txt('designation')); set('collar', collar); set('workLocation', txt('workLoc')); set('employmentType', type);
    set('joiningDate', dates.joining || undefined); set('probationEndDate', dates.probEnd || undefined); set('contractEndDate', dates.contractEnd || undefined); set('reportingTo', txt('reportsTo'));
    set('basicSalary', sal === '' ? undefined : sal);
    const alw = parseNum(v.allow), tot = parseNum(v.totalSal);
    if (alw === null) return bad(`Allowances “${cellText(v.allow)}” is not a number`);
    if (tot === null) return bad(`Total salary “${cellText(v.totalSal)}” is not a number`);
    if (alw !== '') set('allowances', alw);
    else if (tot !== '') {                       // only the total given → allowances = total − basic
      const b = sal !== '' ? sal : (base.basicSalary ?? 0);
      if (tot < b) return bad('Total salary is less than the basic salary');
      set('allowances', Math.round((tot - b) * 100) / 100);
    }
    // BARSSS "Name" is the first name only — when a Surname column is filled, split the name that way
    const surname = txt('surname');
    if (surname) { set('surname', surname); set('firstName', cellText(v.name) || undefined); }
    set('dob', dates.dob || undefined); set('birthPlace', txt('birthPlace')); set('gender', gender); set('maritalStatus', marital); set('bloodGroup', cellText(v.blood).toUpperCase() || undefined);
    set('fatherName', txt('father')); set('motherName', txt('mother')); set('education', eduText); set('educationCode', eduCode);
    set('countryCode', cellText(v.ccode).toUpperCase() || undefined);
    set('emiratesId', txt('eid')); set('emiratesIdStartDate', dates.eidStart || undefined); set('emiratesIdExpiry', dates.eidExp || undefined);
    set('labourCardNo', txt('lc')); set('labourCardStartDate', dates.lcStart || undefined); set('labourCardExpiry', dates.lcExp || undefined);
    set('emergencyName', txt('emName')); set('emergencyRelation', txt('emRel')); set('emergencyPhone', txt('emPhone')); set('uaeAddress', txt('address')); set('homeAddress', txt('homeAddress'));
    set('paymentMode', pmode); set('personCode', pcode || undefined); set('bankRoutingCode', routing || undefined); set('iban', ibanRaw || undefined); set('bankName', txt('bank'));
    set('homeCountryId', txt('homeId')); set('homeCountryPhone', txt('homeMobile')); set('tshirtSize', cellText(v.tshirt).toUpperCase() || undefined); set('safetyShoeSize', cellText(v.shoe).toUpperCase() || undefined);
    set('sscNo', txt('sscNo')); set('groupInDate', dates.groupIn || undefined); set('firmInDate', dates.firmIn || undefined); set('locationInDate', dates.locIn || undefined); set('rightsBegDate', dates.rights || undefined);
    set('workerType', txt('workerType')); set('personType', txt('personType')); set('paymentGroup', payGroup); set('wageCalcType', calc); set('wageCurrCode', cellText(v.curr).toUpperCase() || undefined);

    // Directory record: passport, nationality, visa, phone, email
    const ppNo = cellText(v.ppNo).toUpperCase(), nation = txt('nation'), phone = txt('phone');
    const nextEmp: Employee = { ...emp };
    nextEmp.passportNumber = (keep(emp.passportNumber, ppNo || undefined, ow) ?? null) as any;
    nextEmp.passportCountry = (keep(emp.passportCountry, nation, ow) ?? null) as any;
    nextEmp.passportIssueDate = (keep(emp.passportIssueDate, dates.ppIssue || undefined, ow) ?? null) as any;
    nextEmp.passportExpiryDate = (keep(emp.passportExpiryDate, dates.ppExpiry || undefined, ow) ?? null) as any;
    nextEmp.visaExpiryDate = (keep(emp.visaExpiryDate, dates.visa || undefined, ow) ?? null) as any;
    nextEmp.phone = (keep(emp.phone, phone, ow) ?? null) as any;
    nextEmp.email = (keep(emp.email, email || undefined, ow) ?? null) as any;
    const empKeys = ['passportNumber', 'passportCountry', 'passportIssueDate', 'passportExpiryDate', 'visaExpiryDate', 'phone', 'email'] as const;
    const empChanged = empKeys.some(k => ((nextEmp as any)[k] ?? null) !== ((emp as any)[k] ?? null));
    if (nextEmp.passportIssueDate && nextEmp.passportExpiryDate && nextEmp.passportExpiryDate <= nextEmp.passportIssueDate) return bad('Passport expiry date is not after the issue date');

    const profChanged = JSON.stringify(base) !== JSON.stringify(old);
    if (!profChanged && !empChanged) return { action: 'skip', message: 'Nothing new (already filled)', summary: 'No change', key: emp.id };
    if (profChanged) { base.updatedAt = new Date().toISOString(); base.updatedBy = ctx.user; }
    const filled = Object.keys(base).filter(k => !['id', 'updatedAt', 'updatedBy'].includes(k) && (base as any)[k] !== (old as any)?.[k]).length
      + empKeys.filter(k => ((nextEmp as any)[k] ?? null) !== ((emp as any)[k] ?? null)).length;
    return {
      action: old || emp.passportNumber ? 'update' : 'add', key: emp.id,
      summary: `${filled} field(s)${base.designation ? ` · ${base.designation}` : ''}${base.joiningDate ? ` · joined ${base.joiningDate}` : ''}`,
      payload: { prof: profChanged ? base : null, emp: empChanged ? nextEmp : null, existed: !!old },
    };
  },
  async commit(ctx, items) {
    const profs = items.map(i => i.prof).filter(Boolean) as HRProfile[];
    const emps = items.map(i => i.emp).filter(Boolean) as Employee[];
    // Directory first: if it fails nothing half-saves into Employee 360
    if (emps.length) await ctx.saveEmployees(emps);
    if (profs.length) await bulkUpsertHR('hrProfiles', profs);
    return { added: items.filter(i => !i.existed).length, updated: items.filter(i => i.existed).length };
  },
};

// ─────────── Documents (Emirates ID, labour card, insurance, …) ───────────
const documents: ImportType = {
  id: 'documents', label: 'Documents & expiry dates', blurb: 'Emirates ID, labour card, insurance, licences… number, issue and expiry → Documents tracker', needsEmployee: true, supportsOverwrite: true,
  templateFile: 'Documents_import_template.xlsx',
  cols: [BADGE, NAME, T('type', 'Document Type', ['doctype', 'document', 'documentname', 'type'], 'Emirates ID', true), T('no', 'Document Number', ['docno', 'number', 'documentno', 'idnumber'], '784-1990-1234567-1'),
    D('issue', 'Issue Date', ['issuedate', 'dateofissue', 'issued'], '10/09/2022'), D('expiry', 'Expiry Date', ['expirydate', 'dateofexpiry', 'expiry', 'expires', 'validuntil'], '10/09/2027'), T('notes', 'Notes', ['remarks', 'comment'], '')],
  notes: ['One row per document. The same person can have many rows (one for each document type).', 'Document Type examples: Passport, Visa, Emirates ID, Labour Card, Health Insurance, Driving License, Medical Fitness.', 'If that person already has this document type, it is updated instead of added twice.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const type = pick(DOC_TYPES, cellText(v.type), DOC_SYN);
    if (!type) return bad('Document type is missing');
    const issue = dateOf(v.issue), expiry = dateOf(v.expiry);
    if (issue === null) return bad(dateErr('Issue date', v.issue));
    if (expiry === null) return bad(dateErr('Expiry date', v.expiry));
    if (issue && expiry && expiry <= issue) return bad('Expiry date is not after the issue date');
    const no = cellText(v.no), notes = cellText(v.notes);
    if (!no && !issue && !expiry) return bad('No number or dates on this row');
    const old = ctx.docs.find(d => d.employeeId === emp.id && canon(d.docType) === canon(type));
    const ow = ctx.overwrite;
    const rec: HRDocument = old ? { ...old } : { id: newId('doc'), employeeId: emp.id, employeeName: emp.name, docType: type, createdAt: new Date().toISOString(), createdBy: ctx.user };
    rec.docNumber = keep(old?.docNumber, no || undefined, ow); rec.issueDate = keep(old?.issueDate, issue || undefined, ow); rec.expiryDate = keep(old?.expiryDate, expiry || undefined, ow); rec.notes = keep(old?.notes, notes || undefined, ow);
    if (old && JSON.stringify(rec) === JSON.stringify(old)) return { action: 'skip', message: 'Nothing new (already filled)', summary: 'No change', key: `${emp.id}|${canon(type)}` };
    return { action: old ? 'update' : 'add', summary: `${type}${rec.docNumber ? ` · ${rec.docNumber}` : ''} · expires ${fmtShort(rec.expiryDate)}`, key: `${emp.id}|${canon(type)}`, payload: rec };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrDocuments', items as HRDocument[]); return { added: items.filter(i => !ctx.docs.some(d => d.id === i.id)).length, updated: items.filter(i => ctx.docs.some(d => d.id === i.id)).length }; },
};

// ─────────── Training certificates ───────────
const training: ImportType = {
  id: 'training', label: 'Training certificates', blurb: 'Course, date completed, expiry, certificate number → Safety & Training', needsEmployee: true, supportsOverwrite: false,
  templateFile: 'Training_import_template.xlsx',
  cols: [BADGE, NAME, T('course', 'Course', ['coursename', 'training', 'trainingname', 'certificate'], 'Fire Safety', true), D('done', 'Completed Date', ['completed', 'date', 'trainingdate', 'completiondate'], '05/06/2026', true),
    D('expiry', 'Valid Until', ['expirydate', 'expiry', 'validuntil', 'expires'], '05/06/2027'), T('cert', 'Certificate No', ['certificateno', 'certno', 'certificatenumber'], 'FS-2291'), T('provider', 'Provider', ['trainer', 'institute', 'company'], 'Civil Defence')],
  notes: ['One row per person per course.', 'Rows already recorded (same person, course and date) are skipped, so importing the same file twice is safe.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const course = pick(TRAINING_COURSES, cellText(v.course), COURSE_SYN);
    if (!course) return bad('Course is missing');
    const done = dateOf(v.done), expiry = dateOf(v.expiry);
    if (done === null || done === '') return bad(done === '' ? 'Completed date is missing' : dateErr('Completed date', v.done));
    if (expiry === null) return bad(dateErr('Valid until', v.expiry));
    if (expiry && expiry < done) return bad('Valid-until date is before the completed date');
    if (ctx.training.some(t => t.employeeId === emp.id && canon(t.course) === canon(course) && t.completedDate === done)) return { action: 'skip', message: 'Already recorded', summary: `${course} · ${done}`, key: `${emp.id}|${canon(course)}|${done}` };
    const rec: HRTraining = { id: newId('tr'), employeeId: emp.id, employeeName: emp.name, course, provider: cellText(v.provider) || undefined, completedDate: done, expiryDate: expiry || undefined, certificateNo: cellText(v.cert) || undefined, createdAt: new Date().toISOString() };
    return { action: 'add', summary: `${course} · ${done}${expiry ? ` → ${expiry}` : ''}`, key: `${emp.id}|${canon(course)}|${done}`, payload: rec };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrTraining', items as HRTraining[]); return { added: items.length, updated: 0 }; },
};

// ─────────── PPE ───────────
const ppe: ImportType = {
  id: 'ppe', label: 'PPE issued', blurb: 'Safety shoes, helmets, gloves… with quantity and replacement date → PPE issue log', needsEmployee: true, supportsOverwrite: false,
  templateFile: 'PPE_import_template.xlsx',
  cols: [BADGE, NAME, T('item', 'PPE Item', ['item', 'ppe', 'equipment'], 'Safety Shoes', true), N('qty', 'Quantity', ['qty', 'count', 'pieces'], '1'), T('size', 'Size', [], '42'),
    D('issue', 'Issue Date', ['issued', 'date', 'dateissued'], '01/03/2026', true), N('months', 'Replace After (Months)', ['replaceafter', 'months', 'lifemonths'], '6'), D('replace', 'Replace Due Date', ['replacedate', 'duedate', 'replacedue'], '')],
  notes: ['Give either "Replace After (Months)" or an exact "Replace Due Date". Rows already in the log are skipped.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const item = pick(PPE_ITEMS, cellText(v.item), PPE_SYN);
    if (!item) return bad('PPE item is missing');
    const issue = dateOf(v.issue), replace = dateOf(v.replace);
    if (issue === null || issue === '') return bad(issue === '' ? 'Issue date is missing' : dateErr('Issue date', v.issue));
    if (replace === null) return bad(dateErr('Replace due date', v.replace));
    const qty = parseNum(v.qty), months = parseNum(v.months);
    if (qty === null || (qty !== '' && qty <= 0)) return bad('Quantity must be a positive number');
    if (months === null) return bad('Replace-after months must be a number');
    let due = replace || undefined;
    if (!due && months) { const d = new Date(issue + 'T00:00:00'); d.setMonth(d.getMonth() + months); due = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    if (ctx.ppe.some(p => p.employeeId === emp.id && canon(p.item) === canon(item) && p.issueDate === issue)) return { action: 'skip', message: 'Already recorded', summary: `${item} · ${issue}`, key: `${emp.id}|${canon(item)}|${issue}` };
    const rec: HRPPE = { id: newId('ppe'), employeeId: emp.id, employeeName: emp.name, item, size: cellText(v.size) || undefined, qty: qty === '' ? 1 : qty, issueDate: issue, replaceDueDate: due, issuedBy: ctx.user, createdAt: new Date().toISOString() };
    return { action: 'add', summary: `${item} ×${rec.qty} · ${issue}${due ? ` · replace ${due}` : ''}`, key: `${emp.id}|${canon(item)}|${issue}`, payload: rec };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrPPE', items as HRPPE[]); return { added: items.length, updated: 0 }; },
};

// ─────────── Vehicles ───────────
const vehicles: ImportType = {
  id: 'vehicles', label: 'Company vehicles', blurb: 'Plate, make, engine & chassis number, registration and insurance expiry, and who has it → Fleet', needsEmployee: false, supportsOverwrite: true,
  templateFile: 'Vehicles_import_template.xlsx',
  cols: [T('plate', 'Plate Number', ['plate', 'platenumber', 'vehicleno', 'carnumber', 'regno'], 'A 12345', true), T('emirate', 'Plate Emirate', ['emirate', 'platesource'], 'Dubai'), T('make', 'Make', ['brand', 'manufacturer'], 'Toyota', true), T('model', 'Model', [], 'Hilux', true),
    N('year', 'Year', ['modelyear', 'yearofmanufacture'], '2022'), T('color', 'Colour', ['color'], 'White'), T('vtype', 'Vehicle Type', ['type', 'bodytype'], 'Pickup'), T('fuel', 'Fuel Type', ['fueltype', 'fuel'], 'Petrol'),
    T('engine', 'Engine Number', ['engineno', 'engine'], 'ENG123456'), T('chassis', 'Chassis Number', ['chassisno', 'chassis', 'vin', 'vinnumber'], 'MR0FB3CD123456789'),
    D('regExp', 'Registration Expiry', ['registrationexpiry', 'mulkiyaexpiry', 'regexpiry'], '15/08/2026'), T('insCo', 'Insurance Company', ['insurance', 'insurer'], 'Orient Insurance'), T('policy', 'Policy Number', ['policyno', 'policy'], 'POL-889'), D('insExp', 'Insurance Expiry', ['insuranceexpiry', 'policyexpiry'], '15/08/2026'),
    D('purchase', 'Purchase Date', ['dateofpurchase', 'bought'], '01/01/2022'), T('assigned', 'Assigned To', ['driver', 'employee', 'assignedto', 'allottedto', 'givento'], 'Ali Hassan Khan'), D('given', 'Date Given', ['assigneddate', 'givendate', 'dategiven'], '01/03/2026'), N('startKm', 'Start Km', ['odometer', 'startodometer', 'km'], '45210')],
  notes: ['One row per vehicle. If the plate already exists the vehicle is updated; its assignment history, files and logs stay.', '"Assigned To" can be a badge number or a name. It is only used when the vehicle is not already assigned.'],
  build(ctx, v) {
    const plate = cellText(v.plate).toUpperCase();
    if (!plate) return bad('Plate number is missing');
    const make = cellText(v.make), model = cellText(v.model);
    const old = ctx.vehicles.find(x => plateKey(x.plate) === plateKey(plate));
    if (!old && (!make || !model)) return bad('Make and model are required for a new vehicle');
    const reg = dateOf(v.regExp), ins = dateOf(v.insExp), pur = dateOf(v.purchase), given = dateOf(v.given);
    for (const [lab, val, raw] of [['Registration expiry', reg, v.regExp], ['Insurance expiry', ins, v.insExp], ['Purchase date', pur, v.purchase], ['Date given', given, v.given]] as const) if (val === null) return bad(dateErr(lab, raw));
    const year = parseNum(v.year), startKm = parseNum(v.startKm);
    if (year === null || startKm === null) return bad('Year / start km must be numbers');
    const f = canon(cellText(v.fuel)); const fuel = f.startsWith('die') ? 'Diesel' : f.startsWith('hyb') ? 'Hybrid' : f.startsWith('el') ? 'Electric' : f.startsWith('pet') || f.startsWith('gas') ? 'Petrol' : undefined;
    const t = canon(cellText(v.vtype)); const vtype = (['Car', 'Pickup', 'Van', 'Truck', 'Bus', 'Other'] as const).find(x => canon(x) === t);
    const ow = ctx.overwrite;
    const base: HRVehicle = old ? { ...old } : { id: newId('veh'), plate, make, model, fuelType: 'Petrol', status: 'Active', assignments: [], createdAt: new Date().toISOString() };
    const set = (k: keyof HRVehicle, val: any) => { const nv = keep((base as any)[k], val === '' ? undefined : val, ow || !old); if (nv !== undefined) (base as any)[k] = nv; };
    set('plateEmirate', cellText(v.emirate) || undefined); set('make', make || undefined); set('model', model || undefined); set('year', year === '' ? undefined : year); set('color', cellText(v.color) || undefined);
    set('vehicleType', vtype); set('fuelType', fuel); set('engineNo', cellText(v.engine).toUpperCase() || undefined); set('chassisNo', cellText(v.chassis).toUpperCase() || undefined);
    set('registrationExpiry', reg || undefined); set('insuranceCompany', cellText(v.insCo) || undefined); set('policyNo', cellText(v.policy) || undefined); set('insuranceExpiry', ins || undefined); set('purchaseDate', pur || undefined);
    let note = '';
    const who = cellText(v.assigned);
    if (who && !currentAssignment(base)) {
      const m = matchEmployee(/^\d+$/.test(who) ? who : '', /^\d+$/.test(who) ? '' : who, ctx.employees);
      if (m.emp && (m.status === 'badge' || m.status === 'name' || m.status === 'name-partial')) {
        base.assignments = [...base.assignments, { id: newId('as'), employeeId: m.emp.id, employeeName: m.emp.name, from: given || new Date().toISOString().slice(0, 10), startKm: startKm === '' ? undefined : startKm }];
        note = ` · given to ${m.emp.name}`;
      } else note = ' · (assigned-to not matched, vehicle added unassigned)';
    }
    if (old && JSON.stringify(base) === JSON.stringify(old)) return { action: 'skip', message: 'Nothing new (already filled)', summary: 'No change', key: plateKey(plate) };
    return { action: old ? 'update' : 'add', summary: `${base.make} ${base.model}${base.engineNo ? ` · eng ${base.engineNo}` : ''}${base.chassisNo ? ` · ch ${base.chassisNo.slice(-6)}` : ''}${note}`, key: plateKey(plate), payload: base };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrVehicles', items as HRVehicle[]); return { added: items.filter(i => !ctx.vehicles.some(x => x.id === i.id)).length, updated: items.filter(i => ctx.vehicles.some(x => x.id === i.id)).length }; },
};

// ─────────── Daily km & fuel ───────────
const fuel: ImportType = {
  id: 'fuel', label: 'Daily km & fuel log', blurb: 'Plate, date, driver, odometer or km, liters and fuel cost → Fleet daily log', needsEmployee: false, supportsOverwrite: false,
  templateFile: 'Fuel_log_import_template.xlsx',
  cols: [T('plate', 'Plate Number', ['plate', 'platenumber', 'vehicleno', 'carnumber', 'regno'], 'A 12345', true), D('date', 'Date', ['logdate', 'day'], '15/11/2026', true), BADGE, NAME,
    N('start', 'Start Km', ['startodometer', 'opening', 'odometerstart'], '45210'), N('end', 'End Km', ['endodometer', 'closing', 'odometerend'], '45290'), N('km', 'Km Driven', ['kmdriven', 'distance', 'kms'], '80'),
    N('liters', 'Liters', ['litres', 'fuelliters', 'fuelqty', 'fuel'], '25'), N('cost', 'Fuel Cost', ['fuelcost', 'amount', 'aed', 'cost'], '57.5'), T('station', 'Station', ['petrolstation', 'fuelstation'], 'ADNOC')],
  notes: ['Driver is optional: fill Badge No or Employee Name; if empty the person who had the car that day is used.', 'Give Start Km + End Km, or just Km Driven. Rows already in the log (same car, date, km and liters) are skipped.'],
  build(ctx, v, _emp, match) {
    const plate = cellText(v.plate);
    if (!plate) return bad('Plate number is missing');
    const veh = ctx.vehicles.find(x => plateKey(x.plate) === plateKey(plate));
    if (!veh) return bad(`Vehicle “${plate}” is not in the Fleet — import vehicles first`);
    const date = dateOf(v.date);
    if (date === null || date === '') return bad(date === '' ? 'Date is missing' : dateErr('Date', v.date));
    const s = parseNum(v.start), e = parseNum(v.end), kmIn = parseNum(v.km), liters = parseNum(v.liters), cost = parseNum(v.cost);
    if ([s, e, kmIn, liters, cost].some(x => x === null)) return bad('Km, liters and cost must be numbers');
    let km = 0;
    if (s !== '' && e !== '') { if ((e as number) < (s as number)) return bad('End km is lower than start km'); km = (e as number) - (s as number); }
    else if (kmIn !== '') km = kmIn as number;
    if (km <= 0 && !(liters && (liters as number) > 0)) return bad('Enter the km driven or the fuel filled');
    if (km > 1500) return bad(`${km} km in one day looks wrong — please check`);
    if ((liters as number) > 200) return bad(`${liters} liters in one fill looks wrong — please check`);
    const dup = ctx.logs.some(l => l.vehicleId === veh.id && l.date === date && l.km === km && (l.liters || 0) === ((liters as number) || 0));
    if (dup) return { action: 'skip', message: 'Already in the log', summary: `${veh.plate} · ${date}`, key: `${veh.id}|${date}|${km}|${liters}` };
    // driver: matched person, otherwise whoever had the car that day
    const drv = match.emp && ['badge', 'name', 'name-partial'].includes(match.status) ? match.emp : undefined;
    const fallback = !drv ? veh.assignments.filter(a => a.from <= date && (!a.to || a.to >= date)).sort((a, b) => b.from.localeCompare(a.from))[0] : undefined;
    const rec: HRFuelLog = {
      id: newId('fl'), vehicleId: veh.id, plate: veh.plate, date, employeeId: drv?.id || fallback?.employeeId, employeeName: drv?.name || fallback?.employeeName,
      startKm: s === '' ? undefined : (s as number), endKm: e === '' ? undefined : (e as number), km, liters: liters === '' ? undefined : (liters as number), fuelCost: cost === '' ? undefined : (cost as number),
      station: cellText(v.station) || undefined, createdBy: ctx.user, createdAt: new Date().toISOString(),
    };
    return { action: 'add', summary: `${veh.plate} · ${date} · ${km} km${rec.liters ? ` · ${rec.liters} L` : ''}${rec.employeeName ? ` · ${rec.employeeName}` : ''}`, key: `${veh.id}|${date}|${km}|${liters}`, payload: rec };
  },
  async commit(_ctx, items) { await bulkUpsertHR('hrFuelLogs', items as HRFuelLog[]); return { added: items.length, updated: 0 }; },
};

// ─────────── Opening leave balances ───────────
const leavebalance: ImportType = {
  id: 'leavebalance', label: 'Opening leave balances', blurb: 'Days carried forward, days already taken before the ERP, or corrections → Leave Balance', needsEmployee: true, supportsOverwrite: false,
  templateFile: 'Leave_balance_import_template.xlsx',
  cols: [BADGE, NAME, N('year', 'Leave Year', ['year', 'leaveyear'], String(new Date().getFullYear())), N('carry', 'Carry Forward Days', ['carryforward', 'carriedover', 'broughtforward', 'bf'], '5'),
    N('taken', 'Taken Before ERP', ['takenbefore', 'daystaken', 'leavetaken', 'usedleave', 'annualtaken'], '12'), N('adj', 'Adjustment', ['correction', 'adjust'], ''), T('note', 'Note', ['remarks', 'comment'], 'Balance as at 31/10/2026')],
  notes: ['One row per employee per leave year. Leave Year = the calendar year the leave year starts in (empty = this year).', '"Taken Before ERP" = annual leave days already used that are not recorded in the Leave tab.', 'Importing the same row again updates it instead of adding it twice.'],
  build(ctx, v, emp) {
    if (!emp) return bad('Employee not matched');
    const year = parseNum(v.year), carry = parseNum(v.carry), taken = parseNum(v.taken), adj = parseNum(v.adj);
    if ([year, carry, taken, adj].some(x => x === null)) return bad('Year and days must be numbers');
    const y = year === '' ? new Date().getFullYear() : (year as number);
    if (y < 2000 || y > 2100) return bad(`Leave year ${y} looks wrong`);
    if ((carry as number) < 0 || (taken as number) < 0) return bad('Carry forward and taken days must be zero or positive');
    const note = cellText(v.note) || undefined;
    const mk = (kind: HRLeaveAdjust['kind'], suffix: string, days: number): HRLeaveAdjust => {
      const id = `la_${emp.id}_${y}_${suffix}`;
      const old = ctx.leaveAdjusts.find(a => a.id === id);
      return { id, employeeId: emp.id, employeeName: emp.name, year: y, kind, days, note, createdAt: old?.createdAt || new Date().toISOString(), createdBy: old?.createdBy || ctx.user };
    };
    const recs: HRLeaveAdjust[] = [];
    if (carry !== '' && (carry as number) !== 0) recs.push(mk('Carry forward', 'cf', carry as number));
    if (taken !== '' && (taken as number) !== 0) recs.push(mk('Taken before ERP', 'tk', taken as number));
    if (adj !== '' && (adj as number) !== 0) recs.push(mk('Adjustment', 'adj', adj as number));
    if (!recs.length) return bad('No days on this row');
    const unchanged = recs.every(r => { const o = ctx.leaveAdjusts.find(a => a.id === r.id); return o && o.days === r.days && (o.note || '') === (r.note || ''); });
    if (unchanged) return { action: 'skip', message: 'Already recorded', summary: `${y}`, key: `${emp.id}|${y}` };
    const exists = recs.some(r => ctx.leaveAdjusts.some(a => a.id === r.id));
    return { action: exists ? 'update' : 'add', summary: `${y}: ${(carry as number) ? `carry ${carry} ` : ''}${(taken as number) ? `taken ${taken} ` : ''}${(adj as number) ? `adj ${adj}` : ''}`.trim(), key: `${emp.id}|${y}`, payload: recs };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrLeaveAdjust', (items as HRLeaveAdjust[][]).flat()); return { added: items.length, updated: 0 }; },
};

// ─────────── Office & pantry expenses ───────────
const CAT_SYN: [RegExp, string][] = [
  [/tea|coffee|milk|sugar/, 'Pantry – Tea, coffee & milk'], [/water/, 'Pantry – Water'], [/snack|biscuit|refresh|juice|fruit/, 'Pantry – Snacks & refreshments'],
  [/pantry|cup|tissue|napkin|disposable/, 'Pantry – Cups, tissue & supplies'], [/clean|hygiene|soap|detergent|sanit/, 'Cleaning & hygiene'], [/stationer|pen|paper|file|folder/, 'Stationery'],
  [/print|photocop|toner|ink/, 'Printing & photocopying'], [/internet|phone|mobile|sim|wifi|\bit\b|software/, 'IT, internet & phone'], [/courier|postage|post\b|shipping/, 'Courier & postage'],
  [/taxi|transport|uber|careem|fuel|parking/, 'Transport & taxi'], [/guest|hospitality|visitor|lunch|dinner/, 'Guest hospitality'], [/maint|repair|plumb|electric|aircon|\bac\b/, 'Office maintenance & repairs'],
  [/office|supply|equipment|furniture/, 'Office supplies & equipment'],
];
const mapCategory = (raw: string): string => {
  const t = raw.trim().toLowerCase();
  if (!t) return 'Other';
  const exact = EXPENSE_CATEGORIES.find(c => canon(c) === canon(raw)); if (exact) return exact;
  for (const [re, cat] of CAT_SYN) if (re.test(t)) return cat;
  return 'Other';
};
const mapMethod = (raw: string): typeof EXPENSE_METHODS[number] => {
  const t = raw.toLowerCase();
  if (/employee|pocket|reimb|own/.test(t)) return 'Paid by employee (to reimburse)';
  if (/card/.test(t)) return 'Company card';
  if (/bank|transfer|cheque|check/.test(t)) return 'Bank transfer';
  return 'Petty cash';
};
const expenses: ImportType = {
  id: 'expenses', label: 'Office & pantry expenses', blurb: 'Date, category, description, vendor, amount, VAT and who paid → Office Expenses', needsEmployee: false, supportsOverwrite: false,
  templateFile: 'Expenses_import_template.xlsx',
  cols: [D('date', 'Date', ['expensedate', 'billdate', 'day'], '15/11/2026', true), T('category', 'Category', ['type', 'expensetype', 'head'], 'Pantry - Tea & coffee'), T('desc', 'Description', ['details', 'item', 'items', 'particulars', 'narration'], 'Tea bags, milk, sugar', true),
    T('vendor', 'Vendor', ['shop', 'supplier', 'store', 'paidto'], 'Lulu Hypermarket'), N('amount', 'Amount', ['amountbeforevat', 'net', 'subtotal', 'amountaed', 'cost'], '47.62', true), N('vat', 'VAT', ['vatamount', 'tax'], '2.38'),
    T('method', 'Payment Method', ['paymentmethod', 'paidvia', 'mode', 'paymode'], 'Petty cash'), BADGE, NAME, T('receipt', 'Receipt No', ['receiptno', 'invoiceno', 'billno', 'voucher'], 'INV-2291')],
  notes: ['One row per bill. Amount is before VAT; VAT is optional (blank = no VAT).', 'Payment Method: Petty cash, Company card, Bank transfer, or "Paid by employee" (then fill Badge No or Employee Name so they can be reimbursed).', 'Category is matched by words (tea, water, stationery, taxi…); anything unknown goes to "Other". Rows already recorded are skipped.'],
  build(ctx, v, _emp, match) {
    const date = dateOf(v.date);
    if (date === null || date === '') return bad(date === '' ? 'Date is missing' : dateErr('Date', v.date));
    const desc = cellText(v.desc);
    if (!desc) return bad('Description is missing');
    const amount = parseNum(v.amount), vat = parseNum(v.vat);
    if (amount === null || amount === '' || (amount as number) <= 0) return bad('Amount must be a positive number');
    if (vat === null || (vat !== '' && (vat as number) < 0)) return bad('VAT must be zero or a positive number');
    const method = cellText(v.method) ? mapMethod(cellText(v.method)) : 'Petty cash';
    const payer = match.emp && ['badge', 'name', 'name-partial'].includes(match.status) ? match.emp : undefined;
    if (method.startsWith('Paid by employee') && !payer) return bad('“Paid by employee” needs a matched employee (Badge No or Name)');
    const a = Math.round((amount as number) * 100) / 100, vt = vat === '' ? 0 : Math.round((vat as number) * 100) / 100, total = Math.round((a + vt) * 100) / 100;
    const vendor = cellText(v.vendor);
    const key = `${date}|${total}|${canon(vendor)}|${canon(desc)}`;
    if (ctx.expenses.some(e => e.date === date && Math.round(e.total * 100) === Math.round(total * 100) && canon(e.vendor || '') === canon(vendor) && canon(e.description) === canon(desc))) return { action: 'skip', message: 'Already recorded', summary: `${date} · ${desc}`, key };
    const rec: HRExpense = { id: newId('ex'), date, category: mapCategory(cellText(v.category) || desc), description: desc, vendor: vendor || undefined, amount: a, vat: vt, total, method, paidById: payer?.id, paidByName: payer?.name, reimbursed: method.startsWith('Paid by employee') ? false : undefined, receiptNo: cellText(v.receipt) || undefined, createdBy: ctx.user, createdAt: new Date().toISOString() };
    return { action: 'add', summary: `${date} · ${rec.category} · ${desc} · AED ${total.toFixed(2)}`, key, payload: rec };
  },
  async commit(ctx, items) { await bulkUpsertHR('hrExpenses', items as HRExpense[]); return { added: items.length, updated: 0 }; },
};

export const IMPORT_TYPES: Record<ImportTypeId, ImportType> = { passport, profile, documents, training, ppe, vehicles, fuel, leavebalance, expenses };
export const IMPORT_ORDER: ImportTypeId[] = ['passport', 'profile', 'documents', 'training', 'ppe', 'leavebalance', 'expenses', 'vehicles', 'fuel'];
