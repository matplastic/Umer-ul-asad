// ───────────────────────────────────────────────────────────
// MAT-ERP — extra HR-profile fields for the BARSSS payroll sheet.
//
// These are added to the existing `HRProfile` type (lib/hrStore.ts) by TypeScript
// "module augmentation", so hrStore.ts itself does not change. Nothing needs
// migrating: `hrProfiles/{employeeId}` documents simply gain these optional keys
// the first time they are saved (Employee 360, Quick Entry or Excel import).
// ───────────────────────────────────────────────────────────

declare module './hrStore' {
  interface HRProfile {
    // name split (blank = taken automatically from the Directory name)
    firstName?: string;
    surname?: string;
    // family & identity
    fatherName?: string;
    motherName?: string;
    birthPlace?: string;
    // passport country code (the passport number / dates / nationality live on the Directory record)
    countryCode?: string;
    // emirates ID / labour card start dates (expiry dates already exist)
    emiratesIdStartDate?: string;
    labourCardStartDate?: string;
    // job classification
    collar?: 'Blue Collar' | 'White Collar';
    workLocation?: string;           // Factory / Site / PMO / Dubai / Office
    // payroll-system codes
    education?: string;              // actual qualification, e.g. "Diploma"
    educationCode?: string;          // 1–8 as per the payroll system
    sscNo?: string;
    groupInDate?: string;
    firmInDate?: string;
    locationInDate?: string;
    rightsBegDate?: string;          // benefits entitlement start
    workerType?: string;
    personType?: string;
    paymentGroup?: 'Personnel' | 'Union' | 'Intern';
    wageCalcType?: 'Net' | 'Gross';
    wageCurrCode?: string;           // blank = AED
  }
}

export {};
