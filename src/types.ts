export type PoolOrientation = 'Normal' | 'Mirror';

export type StageId = 
  | 'steel_fabrication' 
  | 'steel_primer' 
  | 'plumbing' 
  | 'cladding' 
  | 'skimmer_fitting'
  | 'lamination'
  | 'mechanical_fitting'
  | 'skimmer_test'
  | 'door_cutting' // shown as "Mosaic" — since the Mosaic + Grouting merge it covers BOTH jobs
  | 'grouting' // shown as "Door Cutting"
  | 'acrylic';
// The former "Grouting" stage had the id 'mosaic'. It was merged into the
// Mosaic stage ('door_cutting'); the id is kept ONLY for reading old records
// (see LEGACY_STAGE_ALIASES in data/mockData.ts and lib/stageMerge.ts).
export type LegacyStageId = 'mosaic';

export interface StageDefinition {
  id: StageId;
  name: string;
  defaultTeamsCount: number;
  color: string;
  // Marks stages where the actual hands-on work takes seconds per pool
  // (e.g. filling water into a skimmer), so the normal one-pool-at-a-time
  // Claim -> Start Timer -> Finish flow is overkill. These stages get a
  // checklist UI instead: tick several pools, send them all to QA at once.
  quickStage?: boolean;
  // Marks stages (e.g. Mechanical Fitting) where a team wants to pick up
  // SEVERAL pools in one go. The stage keeps its normal Claim -> Start ->
  // Finish flow per pool, but gets a tick-list on top so a team can tick
  // however many pools it wants and claim them all with one tap.
  batchClaim?: boolean;
}

export type StageStatus = 
  | 'NOT_STARTED' 
  | 'IN_PROGRESS' 
  | 'PENDING_INSPECTION' 
  | 'APPROVED' 
  | 'REJECTED'
  | 'SKIPPED'
  | 'CARRIED_ON_SITE';

// ── Mosaic sections ────────────────────────────────────────────────────────
// The Mosaic stage ('door_cutting') is worked in FOUR independent sections per
// pool. Any Mosaic team can pick any section of any pool (one team may take
// Internal Mosaic while another takes Outside Grout). The pool can only be
// sent to QC once ALL FOUR sections are DONE.
export type MosaicSectionKey = 'internal_mosaic' | 'internal_grout' | 'outside_mosaic' | 'outside_grout';

export interface MosaicSectionState {
  status: 'OPEN' | 'CLAIMED' | 'DONE';
  teamId?: string;
  teamName?: string;
  claimedAt?: string | null;
  doneAt?: string | null;
  durationMinutes?: number | null;
  // true = filled in by the one-time migration from the old whole-pool claim
  legacy?: boolean;
}

// A Quality photo kept in Firebase Storage; records only hold its link.
export interface QcPhoto {
  url: string;
  label?: string; // e.g. the checklist item it belongs to
}

export interface StageHistory {
  stageId: StageId;
  status: StageStatus;
  teamId?: string;
  // Snapshot of the team's name at the moment it claimed this stage. Team
  // records can later be renamed, recreated (e.g. under a new kiosk team
  // code), or deleted — teamId alone then no longer resolves to anything
  // and the UI falls back to "Unknown Team" even though a real team did the
  // work. Storing the name here means display never depends on that team
  // record still existing.
  teamName?: string;
  startTime?: string | null;
  endTime?: string | null;
  durationMinutes?: number | null;
  inspectorId?: string;
  inspectorNotes?: string;
  inspectionTime?: string;
  rejectionCount: number;
  inspectorPicture?: string; // link to the stored photo (older records hold the picture itself)
  photos?: QcPhoto[]; // photos of failed checklist items from the last check
  // Structured inspection result from a ChecklistTemplate, alongside the
  // free-text fields above (nothing above is removed or replaced). Optional
  // so pools/stages inspected before this feature shipped remain valid.
  checklistResult?: ChecklistResult;
  // Total milliseconds this stage has spent under a QC hold while work was
  // in progress. Accumulated across possibly multiple hold/release cycles
  // within the same stage. Subtracted from the raw endTime-startTime diff
  // when the stage duration is calculated, so a QC hold pauses the
  // production timer instead of letting it keep counting.
  heldMs?: number;
  // Mosaic stage only (door_cutting): per-section progress. A missing key
  // means that section is still OPEN. See lib/mosaicSections.ts.
  sections?: Partial<Record<MosaicSectionKey, MosaicSectionState>>;
  // Set by the Mosaic + Grouting merge when this entry absorbed the old
  // Grouting work of a pool that was mid-way through it: keeps the original
  // (pre-merge) Mosaic and Grouting records for audit.
  mergedFrom?: {
    mosaic?: Partial<StageHistory> | null;
    grouting?: Partial<StageHistory> | null;
    mergedAt: string;
    // The claim / work / QC state that was cleared when the pool was put back to unclaimed.
    resetFrom?: Partial<StageHistory> | null;
  };
}

// One checkpoint item inside a ChecklistTemplate.
export interface ChecklistItemDefinition {
  id: string; // short stable id, e.g. "res_thickness"
  label: string; // e.g. "Resin thickness within tolerance"
  required: boolean; // if true, must pass (or be overridden) to approve the stage
  // If set, this item also captures a numeric measurement (e.g. resin
  // thickness in mm) alongside its pass/fail result, feeding SPC control
  // charts. Left undefined for plain pass/fail items — nothing about
  // existing templates needs to change.
  measurement?: {
    unit: string; // e.g. "mm", "sec"
    targetValue: number;
    tolerance: number; // +/- range around targetValue considered in-spec
  };
}

// Editable, per-stage inspection template. QC can add/remove/reorder items
// without a redeploy — these live in Firestore, not hardcoded in the UI.
export interface ChecklistTemplate {
  id: string;
  stageId: StageId;
  name: string; // e.g. "Lamination Final Check v2"
  items: ChecklistItemDefinition[];
  active: boolean; // only one active template per stageId is used by the UI
  createdAt: string;
  updatedAt: string;
}

// Per-item outcome recorded when an inspector completes a checklist.
export interface ChecklistItemResult {
  itemId: string;
  passed: boolean;
  photoUrl?: string; // optional — kept off by default to avoid storage bloat
  note?: string;
  // Recorded value when the item's template definition has a `measurement`
  // config. Feeds SPC control charts. Optional — plain pass/fail items never
  // set this.
  measuredValue?: number;
}

// The full result of running a template against one pool/stage visit.
export interface ChecklistResult {
  templateId: string;
  templateName: string; // snapshot, same reasoning as StageHistory.teamName
  items: ChecklistItemResult[];
  // True if the inspector approved despite one or more required items
  // failing. overrideReason is mandatory whenever this is true.
  overridden: boolean;
  overrideReason?: string;
  completedAt: string;
}

export interface Pool {
  id: string;
  // Revision counter used by the stale-overwrite guard (see firebaseService.ts,
  // "STALE-OVERWRITE GUARD"). Raised by 1 on every save. A save is refused when the
  // cloud copy has a different revision than the one this device last saw.
  _rev?: number;
  projectName: string;
  poolNo: string;
  orientation: PoolOrientation;
  dimensions: string; // e.g. "12m x 5m"
  shape: string; // e.g. "Rectangular"
  poolType?: string; // e.g. "Type 3" or "Type 1"
  drawingUrl?: string; // B64 drawing or image reference
  notes?: string;
  createdAt: string;
  completedAt?: string | null;
  currentStageIndex: number; // 0 to 7. 8 means fully completed.
  // `mosaic` is the legacy (pre-merge) Grouting entry. It is only present on
  // pools that already passed Grouting before the merge, as a read-only record.
  stageHistory: { [key in StageId]: StageHistory } & { mosaic?: StageHistory };
  // 2 = this pool uses the merged Mosaic + Grouting stage list (11 stages).
  // Pools without it that still carry a `mosaic` history entry are old-format
  // and are converted by the one-time upgrade (lib/stageMerge.ts).
  stageModel?: number;
  isDelivered?: boolean;
  deliveredAt?: string | null;
  // DELIVERY PLANNING: a target date management commits to for this pool
  // (independent of isDelivered/deliveredAt, which record the *actual*
  // handover). Lets the Delivery Planner report show, per pool, its
  // current production stage next to the promised date and days remaining.
  scheduledDeliveryDate?: string | null; // 'YYYY-MM-DD'
  // Marked by whoever's tracking the plan once the pool is physically
  // ready to go out — separate from isDelivered/deliveredAt, which only
  // get set once it has actually left. Lets the Delivery Planner report
  // show "X of Y ready" per delivery date before the truck even shows up.
  readyForDelivery?: boolean;
  // Per-project delivery rule (set from the Delivery Planner, applied to
  // every pool in that project): once QC approves THIS stage for the pool,
  // it's treated as ready for delivery automatically — even if later
  // parallel stages (e.g. Mechanical/Skimmer Test/Mosaic, which now all run
  // after Lamination at once) haven't been approved yet. Null/unset means
  // no auto-rule — only the manual readyForDelivery toggle above applies.
  deliveryReadyStageId?: string | null;
  deliveryPlanNotes?: string | null;
  // QC HOLD: when true, no team/kiosk may claim this pool at its current
  // stage until QC releases it. The pool stays visible on stage boards
  // (grayed out with a hold badge) — it is never hidden from the list.
  isOnHold?: boolean;
  holdInfo?: {
    heldBy: string;
    heldAt: string;
    reason?: string;
    stageAtHold: string;
  } | null;
  // WAREHOUSE: set when this pool was sent from the factory to the warehouse
  // and the Warehouse person recorded it as RECEIVED. All four are empty for a
  // pool that is still in the factory (every pool created before the
  // warehouse existed), so no data migration is needed.
  //   in warehouse = !isDelivered && warehouseReceivedAt
  //   in factory   = !isDelivered && !warehouseReceivedAt
  warehouseName?: string | null;
  warehouseReceivedAt?: string | null; // ISO date-time it arrived
  warehouseReceivedBy?: string | null; // who entered it
  warehouseNote?: string | null; // optional remark (truck, damage…)
}

export interface PlannedPool {
  id: string;
  projectName: string;
  poolNo: string;
  orientation: PoolOrientation;
  dimensions: string;
  shape: string;
  poolType?: string;
  drawingUrl?: string;
  status: 'PLANNED' | 'RELEASED' | 'COMPLETED';
  releasedPoolId?: string | null;
  notes?: string;
  createdAt: string;
}

export interface Team {
  id: string;
  stageId: StageId;
  name: string;
  status: 'IDLE' | 'BUSY';
  activePoolId?: string | null;
  // Overflow slot(s) for stages that allow a team to hold MORE than one
  // normal (non-rework) pool at once — currently only the Mosaic stage
  // (id `door_cutting`), where glue-drying time means a team can start a
  // 2nd/3rd pool instead of sitting idle waiting for the 1st to dry. See
  // getMaxConcurrentClaims() in mockData.ts for the per-stage cap. Stays
  // empty for every stage capped at 1 (the default), so existing
  // single-pool behavior elsewhere is unaffected.
  extraPoolIds?: string[];
  // Auto-assigned + auto-STARTED when QC rejects a pool this team was
  // working. This is an ARRAY (not a single slot) because a second, third,
  // etc. rejection can land on the same team while earlier rework pools are
  // still in progress — none of them block the team from also claiming a
  // brand-new pool as normal work via activePoolId.
  reworkPoolIds?: string[];
  code?: string; // Login PIN so a worker can check in as this team on a shared kiosk screen
}

// Audit trail entry for bulk deletions from the Planning Department
// Inventory Registry. One entry is written per confirmed bulk-delete action
// (not per item), with a snapshot of every item removed, so we always know
// who deleted what and when even after the records themselves are gone.
export interface InventoryDeletionLog {
  id: string;
  timestamp: string;
  performedByUsername: string;
  performedByDisplayName: string;
  performedByUserId: string;
  module: 'Planning Inventory Registry';
  deletedCount: number;
  deletedItems: {
    id: string;
    poolNo: string;
    projectName: string;
    status: string;
  }[];
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  poolId: string;
  poolNo: string;
  projectName: string;
  stageId: StageId;
  type: 'CREATED' | 'STAGE_STARTED' | 'STAGE_FINISHED' | 'APPROVED' | 'REJECTED';
  teamId?: string;
  teamName?: string;
  notes?: string;
  operatorName: string;
  inspectorPicture?: string;
  photos?: QcPhoto[];
}

export type ViewRole = 
  | 'planning_department'
  | 'production_engineer'
  | 'stage_worker'
  | 'quality_inspector'
  | 'factory_entrance'
  | 'management'
  | 'section_dashboard'
  | 'trolley_prod'
  | 'hr_portal'
  | 'hr_admin'
  | 'store'
  | 'section_supervisor'
  | 'factory_supervisor'
  | 'reports_analytics'
  | 'site_team'
  | 'warehouse'
  | 'procurement';

export interface ProjectSummary {
  id: string;
  projectName: string;
  orientation: string;
  poolType: string;
  totalPools: number;
  deliveredPools: number;
  producedPools: number;
  remainingPools: number;
  // Contract size typed in Planning, when it is more than the pools entered so far.
  contractPools?: number;
  notes?: string | null;
  createdAt: string;
}

export interface MonthlyTarget {
  id: string; // "YYYY-MM"
  monthName: string;
  mainTarget: number;
  steelFabricationTarget: number;
  steelPrimerTarget: number;
  plumbingTarget: number;
  claddingTarget: number;
  skimmerFittingTarget: number;
  laminationTarget: number;
  mechanicalFittingTarget: number;
  skimmerTestTarget: number;
  doorCuttingTarget: number;
  mosaicTarget: number;
  groutingTarget: number;
  acrylicTarget: number;
  targetOee?: number | null;
  notes?: string | null;
}

export interface TrolleyProduction {
  id: string;
  date: string;
  teamName: string;
  quantityProduced: number;
  notes?: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  name: string;
  department: string;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  createdAt: string;
  // Manual/non-biometric staff (e.g. drivers, office staff without a badge
  // machine). Always excluded from the absent list/report regardless of
  // whether an attendance sheet shows a punch for them.
  nonPunching?: boolean | null;
  // Visa sponsor company. We run 5+ group companies and some staff are
  // sponsored under a different company than the one they physically work
  // for, so this is tracked separately from `department`.
  companyName?: string | null;
  // Visa expiry date (ISO string, e.g. "2026-04-30"). Used to flag
  // employees whose visa is expiring soon / already expired.
  visaExpiryDate?: string | null;
  // ── Passport details ──
  passportNumber?: string | null;
  passportCountry?: string | null; // nationality / issuing country
  passportIssueDate?: string | null;
  passportExpiryDate?: string | null;
}

// Keep this list in sync with the group's actual company names. Centralized
// here so the Directory form dropdown and the Directory filter dropdown
// always show the same set of companies.
export const COMPANIES = [
  'MAT Plastic Industries LLC',
  'Company 2',
  'Company 3',
  'Company 4',
  'Company 5',
] as const;

export interface EmployeePunch {
  id: string;
  employeeId: string;
  employeeName: string;
  punchType: 'IN' | 'OUT';
  timestamp: string;
  machineId: string;
  date: string;
}

export interface RecycleBinItem {
  id: string;
  dataType: string; // 'all_pools_data' | 'trolley' | 'pool' | 'planned_pool' | 'project_summary'
  deletedAt: string; // ISO string of when it was deleted
  payload: any;
}

// ----------------------------------------------------
// STORE / BOM MODULE
// ----------------------------------------------------

// What ONE main unit of a material contains in another unit, e.g. for a metal
// bar counted in "bars": { label: 'Length', unit: 'm', perUnit: 6 } and
// { label: 'Weight', unit: 'kg', perUnit: 24 }.
export interface ExtraUnit {
  label: string; // 'Length', 'Weight', 'Area'…
  unit: string; // 'm', 'kg', 'm²'…
  perUnit: number; // amount in this unit that ONE main unit contains
}

export interface Material {
  id: string;
  name: string;
  category?: string | null; // 'Resin' | 'Fiberglass' | 'Gelcoat' | 'Hardener' | ...
  section?: string | null; // section/stage id: 'steel_fabrication', 'lamination', etc.
  unit: string; // 'kg' | 'ltr' | 'pcs' | 'roll' | ...
  // Optional extra measurements per 1 `unit` (length, weight…). Stock is still
  // counted in `unit`; these are used to show/export the equivalents.
  extraUnits?: ExtraUnit[] | null;
  currentStock: number;
  reorderLevel?: number | null;
  // Second, LOWER threshold: at or below this the material is URGENT (stronger
  // red + urgent e-mail). 0/empty = off. See src/lib/stockAlerts.ts.
  urgentLevel?: number | null;
  // "Follow" switch for stock e-mails. undefined/true = follow, false = muted.
  // (Red highlighting and the Reorder page are shown either way.)
  alertsEnabled?: boolean | null;
  notes?: string | null;
  erpCode?: string | null;
  supplierName?: string | null;
  brand?: string | null;
  location?: string | null; // storage bin/rack, e.g. "Rack A-3"
  hsCode?: string | null; // customs HS code
  isCritical?: boolean | null; // manual override to force-include/exclude from the Key Materials dashboard
  // Which Store inventory portal this material lives under: MEP, Civil, or
  // Other. Independent of `section` (a production stage) — this is purely
  // for splitting Store's Inventory/Consumption views into three portals.
  // Materials saved before this field existed have no value and are treated
  // as 'other'.
  inventoryGroup?: 'mep' | 'civil' | 'other' | null;
  createdAt: string;
}

// A fixed/durable Company Asset (tools, equipment, machinery, furniture,
// vehicles, etc.) tracked in the Store portal alongside consumable
// Materials. Unlike Material, an Asset is NOT consumed against stock —
// there's no unit, currentStock, or consumption log for it. It's simply a
// register: what it is, its tag/serial number, who currently has it, and
// what it's worth.
export interface CompanyAsset {
  id: string;
  name: string; // Asset name, e.g. "Angle Grinder"
  assetNumber: string; // Asset tag / serial number, e.g. "MAT-AST-0042"
  erpNo?: string | null; // ERP number for this asset (same convention as Material.erpCode)
  issuedTo?: string | null; // Person, section, or department currently holding it. Empty/null = in store.
  value?: number | null; // Purchase/book value (AED)
  notes?: string | null;
  createdAt: string;
}

// One line item within a Site Delivery (a pool, trolley, bag of acrylic, etc.)
export interface SiteDeliveryItem {
  id: string;
  description: string; // free text — "Acrylic Sheet", "Pool #204", "Trolley - Steel", etc.
  category?: string | null; // optional grouping for filters/reports, e.g. "Acrylic", "Pool", "Trolley", "Fiberglass"
  qty: number;
  unit: string; // 'pcs' | 'kg' | 'roll' | 'set' | ...
  notes?: string | null;
}

// A single delivery dispatched from the factory to a project/site. Created by
// Management (or Store/Supervisor with delivery access); confirmed on the
// other end by the Site Team portal once the truck actually arrives.
export interface SiteDelivery {
  id: string;
  deliveryNo: string; // human-friendly reference, e.g. "DEL-2026-0042", shown on the printed challan
  siteName: string; // destination project/site name
  items: SiteDeliveryItem[];
  truckNumber?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  dispatchDate: string; // "YYYY-MM-DD" — date it left the factory
  dispatchTime?: string | null; // "HH:MM"
  dispatchedByName: string; // who entered/sent this delivery
  notes?: string | null;
  status: 'DISPATCHED' | 'RECEIVED' | 'PARTIAL' | 'DISPUTED';
  // Filled in by the Site Team once the delivery physically arrives.
  receivedAt?: string | null; // ISO timestamp
  receivedByName?: string | null;
  receivedNotes?: string | null;
  shortageNotes?: string | null; // anything missing/damaged, noted by the site team
  // Optional, lightweight proof-of-delivery — kept off by default (not
  // required to confirm receipt) due to Firestore storage limits. Stored
  // the same way as checklist photos: base64 data URL, no separate upload
  // infrastructure.
  podPhotoUrl?: string | null;
  podSignatureUrl?: string | null;
  // Structured delay tracking, separate from free-text shortageNotes so it
  // can actually be aggregated into an on-time % / avg delay KPI.
  delayHours?: number | null;
  delayReason?: string | null;
  createdAt: string; // ISO timestamp
  updatedAt?: string | null; // ISO timestamp
}

// One line of the Bill of Materials for a Project + Pool Type combination
export interface BOMItem {
  id: string;
  projectName: string;
  poolType: string;
  materialId: string;
  materialName: string;
  unit: string;
  qtyPerPool: number;
  notes?: string | null;
  createdAt: string;
}

export type MaterialRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PRINTED' | 'DELIVERED';

export interface MaterialRequest {
  id: string;
  // Requests submitted together from the Supervisor's "cart" (10, 40, however
  // many material lines at once) share one batchId + one approvalToken, so
  // the manager gets ONE email with ONE Approve/Reject action for the whole
  // batch, and Store gets ONE issue slip listing every line — instead of a
  // separate email/slip per material. Requests submitted before this feature
  // existed have batchId === null/undefined and are simply treated as a
  // "batch of one" everywhere batchId is used for grouping.
  batchId?: string | null;
  projectName: string;
  poolType: string;
  poolId?: string | null;
  poolNo?: string | null;
  stageId?: StageId | null;
  materialId: string;
  materialName: string;
  unit: string;
  qtyRequested: number;
  // Set only when the manager approves LESS than qtyRequested (partial
  // approval). Present + < qtyRequested means "partially approved" — the
  // store issues/deducts this amount, not qtyRequested. Absent, or equal to
  // qtyRequested, means the full requested quantity was approved.
  qtyApproved?: number | null;
  reason?: string | null;
  requestedByName: string;
  requestedByRole: string;
  status: MaterialRequestStatus;
  approvalToken: string;
  decidedByName?: string | null;
  decisionNotes?: string | null;
  decidedAt?: string | null;
  printedAt?: string | null;
  // DELIVERY CONFIRMATION — stock now moves when Store confirms what it
  // physically handed over, not when the manager approves.
  //   awaitingDelivery: true on every approval made under the new flow. It
  //     marks "stock has NOT been deducted yet". Requests approved under the
  //     old flow (stock already deducted at approval) don't have it, so
  //     confirming them never deducts a second time.
  //   qtyDelivered: actual quantity entered by the Store Manager. This is the
  //     number deducted from Store stock and shown as Issued/Consumption.
  awaitingDelivery?: boolean | null;
  qtyDelivered?: number | null;
  deliveredAt?: string | null;
  deliveredByName?: string | null;
  deliveryNotes?: string | null;
  // Unique Delivery Order number (DO-2026-0001). One DO per Confirm Hand Over;
  // every line confirmed together shares it.
  doNumber?: string | null;
  createdAt: string;
}

// Office / site / equipment item requests raised by a Factory Supervisor —
// separate from Material Requests (stock consumables from Store). Goes to
// the manager for email approval, then the supervisor can print a purchase
// order for the purchaser and later attach the bill/invoice once bought.
// Mirrors HRPurchaseRequest in HRPortal.tsx.
export interface SupervisorPurchaseRequest {
  id: string;
  // Items submitted together from one supervisor "cart" share a batchId +
  // one approvalToken, so the manager gets ONE email with per-item Approve/
  // Reject for the whole batch instead of a separate email per item.
  batchId?: string | null;
  itemName: string;
  // Snapshot of the matching Material's erpCode at request time (Purchase
  // Requests are now hard-required to match an existing Store inventory
  // item — see pAddToCart in SupervisorPortal.tsx). Printed on the PO.
  erpCode?: string | null;
  category: 'Tools' | 'Equipment' | 'Site' | 'Other';
  qty: number;
  // Set only when the manager approves LESS than qty (partial approval).
  // Present + < qty means "partially approved" — the purchase order should
  // be printed for this amount, not the original qty.
  qtyApproved?: number | null;
  unit: string;
  estimatedCost?: number | null;
  // Actual amount paid, entered alongside the bill once bought — spending
  // totals use this over estimatedCost whenever it's been filled in.
  actualCost?: number | null;
  purpose?: string | null;
  sectionId?: string | null;
  sectionName?: string | null;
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

// A scanned/photographed supplier document attached to a goods receipt (GRN).
// The file itself lives in Firebase Storage — only this small metadata record
// is kept on the receipt, so the incomingMaterials document stays far below
// Firestore's 1 MiB limit no matter how many documents are attached.
export interface GrnAttachment {
  id: string;
  kind: 'do' | 'invoice' | 'other';   // supplier Delivery Order / supplier invoice
  name: string;                       // original file name
  url: string;                        // Firebase Storage download URL
  path: string;                       // Storage object path (used for delete)
  type: string;                       // MIME type
  size: number;                       // bytes, after any image compression
  uploadedAt: string;
  uploadedByName: string;
}

export interface IncomingMaterial {
  id: string;
  materialId: string;
  materialName: string;
  unit: string;
  qty: number;
  supplier?: string | null;
  invoiceNo?: string | null;
  // Supplier's Delivery Order / delivery note number (NOT the ERP's own
  // outgoing DO that is raised when material is handed to the floor).
  doNo?: string | null;
  // Purchase Order this receipt was booked against (Procurement portal). poLineId is
  // the PO line the quantity counts toward; both are blank on receipts without a PO.
  poId?: string | null;
  poNo?: string | null;
  poLineId?: string | null;
  // One truck / delivery against a PO books one receipt per item; all of them share this id so the
  // PO can count deliveries and show whether each one has its DO / invoice uploaded. Older receipts
  // have none (they are grouped by PO + day + DO number instead).
  deliveryId?: string | null;
  // Scanned supplier DO / invoice files — see GrnAttachment.
  attachments?: GrnAttachment[] | null;
  notes?: string | null;
  receivedByName: string;
  receivedAt: string;
  createdAt: string;
  // Lot/batch tracking — each receipt is its own batch. qtyRemaining is
  // drawn down FIFO as approvals issue material out to the floor, so you
  // can tell which batch(es) actually left the shelf. Older records (before
  // this field existed) have no batchNo and are treated as one big
  // undifferentiated pool for FIFO purposes.
  batchNo?: string | null;
  qtyRemaining?: number | null;
  // Quality inspection gate — material sits here as 'pending' the moment
  // it's logged at the gate, and does NOT touch Material.currentStock yet.
  // An inspector then passes it (→ stock is added) or fails/holds it
  // (→ stock stays untouched, Store Manager sees it flagged for action).
  //
  // Partial-quantity QC: a single GRN line can be split across multiple
  // decisions (e.g. 300 received, 180 passed, 120 rejected). qcStatus
  // reflects the *overall* bucket so existing pending/passed/failed/hold
  // filters keep working on legacy (all-or-nothing) records:
  //   'pending' — nothing decided yet (qtyPending === qty)
  //   'partial' — some decided, some still awaiting inspection
  //   'passed'/'failed'/'hold' — fully decided, one outcome for all of it
  //   'mixed'   — fully decided, but split across 2+ outcomes
  qcStatus: 'pending' | 'passed' | 'failed' | 'hold' | 'partial' | 'mixed';
  qcByName?: string | null;
  qcAt?: string | null;
  qcNotes?: string | null;
  // Running totals of qty already decided, by outcome. Undefined on
  // legacy (pre-partial-QC) records — treated as 0, so qtyPending still
  // computes correctly (qty - qtyPassed - qtyFailed - qtyHold).
  qtyPassed?: number | null;
  qtyFailed?: number | null;
  qtyHold?: number | null;
  // Full audit trail — one entry per partial decision, so you can always
  // see who decided what portion, when, and why, even after the GRN as a
  // whole is fully resolved.
  qcDecisions?: {
    qty: number;
    decision: 'passed' | 'failed' | 'hold';
    byName: string;
    at: string;
    notes?: string | null;
  }[];
}

// One line of a FIFO batch draw — which incoming-material receipt(s) an
// approval/issue pulled from, and how much. Lets you trace a consumption
// entry all the way back to the actual delivery it came from.
export interface BatchDraw {
  incomingId: string;
  batchNo: string | null;
  qty: number;
}

export interface ConsumptionLog {
  id: string;
  date: string; // YYYY-MM-DD
  sectionId: string;
  sectionName: string;
  materialId: string;
  materialName: string;
  unit: string;
  qty: number;
  notes?: string | null;
  loggedByName: string;
  createdAt: string;
  // Document trail: which Floor Stock issue this consumption is drawing
  // down. Not a hard foreign key (Floor Stock is a running balance, not
  // per-batch), but lets you jump from a log entry to "what section/request
  // put this material on the floor in the first place."
  sectionRequestIds?: string[] | null;
  // True once a Return-to-Store has been logged against this entry
  // (see MaterialReturn) — kept so the log itself shows it was reversed
  // instead of just silently having a matching return elsewhere.
  reversed?: boolean | null;
  // Set on rows created automatically when Store confirms a delivery:
  // the material request line they came from, and how they were created.
  requestId?: string | null;
  source?: 'delivery' | 'manual' | null;
  doNumber?: string | null;
}

// Reversal of material sitting on the floor, back into Store — the other
// half of the Store ↔ Floor loop that was missing before. Undoes exactly
// what an approval did: Floor Stock goes DOWN, Store's currentStock goes
// back UP by the same qty. Consumption already logged is untouched — this
// is only for floor stock that was issued but never used.
export interface MaterialReturn {
  id: string;
  date: string;
  sectionId: string;
  sectionName: string;
  materialId: string;
  materialName: string;
  unit: string;
  qty: number;
  reason?: string | null;
  returnedByName: string;
  // Which original approval(s) this traces back to, for the document trail
  // — filled in automatically inside dbCreateMaterialReturn from Floor
  // Stock's own trail, so callers don't need to supply it.
  sourceRequestIds?: string[];
  createdAt: string;
}

export interface ProductionLog {
  id: string;
  date: string;
  sectionId: string;
  sectionName: string;
  projectName: string;
  poolType: string;
  poolId?: string | null;
  poolNo?: string | null;
  quantity: number;
  notes?: string | null;
  loggedByName: string;
  createdAt: string;
}

// Material that has been APPROVED + ISSUED out of the Store to a working
// section, but not yet consumed. One row per (section, material) pair —
// id is `${sectionId}__${materialId}`. This is what makes the flow
// Store → Floor → Consumed instead of double-counting a single stock number:
//   1) Supervisor requests material
//   2) Manager approves (email/WhatsApp) → Store's currentStock goes DOWN,
//      this FloorStock row goes UP by the same qty (material has physically
//      left the store and is now sitting on the shop floor)
//   3) Supervisor logs consumption against the floor stock → this row goes
//      DOWN by the qty consumed. Store's currentStock is untouched at this
//      step (it already left the store at approval time).
export interface FloorStock {
  id: string; // `${sectionId}__${materialId}`
  sectionId: string;
  sectionName: string;
  materialId: string;
  materialName: string;
  unit: string;
  qty: number; // currently on the floor, issued but not yet consumed
  // Document trail: every approved MaterialRequest.id that has ever fed
  // this row. Lets a consumption entry (or a return) be traced back to the
  // request(s)/approval(s) that actually put the material on the floor.
  sourceRequestIds?: string[] | null;
  updatedAt: string;
}

// Section list used by the Supervisor Portal. Shared here (rather than kept
// local to SupervisorPortal.tsx) so Store's Floor Stock view and any other
// screen can label sections consistently.
export const SUPERVISOR_SECTIONS: SectionDefinition[] = [
  { id: 'mep_material', name: 'MEP Material' },
  { id: 'civil_material', name: 'Civil Material' },
];

export interface SectionDefinition {
  id: StageId | string;
  name: string;
}

export const SECTION_DEFINITIONS: SectionDefinition[] = [
  { id: 'steel_fabrication', name: 'Steel Fabrication' },
  { id: 'steel_primer', name: 'Steel Primer' },
  { id: 'plumbing', name: 'Plumbing' },
  { id: 'cladding', name: 'Cladding' },
  { id: 'skimmer_fitting', name: 'Skimmer Fitting' },
  { id: 'lamination', name: 'Lamination' },
  { id: 'mechanical_fitting', name: 'Mechanical Fitting' },
  { id: 'skimmer_test', name: 'Skimmer Test' },
  { id: 'door_cutting', name: 'Mosaic' },
  { id: 'grouting', name: 'Door Cutting' },
  { id: 'acrylic', name: 'Acrylic' },
  // Store / supervisor SECTION kept for old records: material requests and floor
  // stock issued to the former Grouting section keep their id 'mosaic'. It is
  // no longer a production stage (merged into Mosaic).
  { id: 'mosaic', name: 'Grouting (now part of Mosaic)' },
];



// A manual stock correction made from the Inventory "Adjust" button. Logged so
// the Stock Ledger can show it as its own movement. delta is signed.
export interface StockAdjustment {
  id: string;
  materialId: string;
  delta: number;
  byName?: string | null;
  note?: string | null;
  at: string;
}

// Supplier master record (Store → Suppliers). Receipts and materials link to a
// supplier by NAME (the existing free-text fields), matched ignoring case and
// extra spaces, so nothing already in the system needs migrating.
export type SupplierStatus = 'active' | 'on_hold' | 'blocked';
export interface Supplier {
  id: string;
  code: string;                       // SUP-0001 …
  name: string;
  status: SupplierStatus;             // blocked = cannot receive new stock from them
  category?: string | null;           // Resin, Steel, Paint …
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  taxNo?: string | null;              // TRN / VAT registration number
  paymentTerms?: string | null;       // Net 30, Advance, COD …
  currency?: string | null;           // AED, USD …
  creditLimit?: number | null;
  leadTimeDays?: number | null;
  bankName?: string | null;
  iban?: string | null;
  notes?: string | null;
  createdAt: string;
  createdByName?: string | null;
  updatedAt?: string | null;
}


// ─────────────────────────────────────────────────────────────────────────────
// PROCUREMENT (procure-to-pay)
//   Requisition → Quotations (compare + PDFs) → PO → approval → goods receipt
//   (Store, 'Incoming') → supplier invoice (3-way match) → payment → close
// ─────────────────────────────────────────────────────────────────────────────

export type PoStatus = 'draft' | 'pending_approval' | 'approved' | 'closed' | 'cancelled';

export interface PoLine {
  id: string;
  materialId: string;               // Store inventory item the goods are received into
  itemName: string;                 // snapshot of the material name when the PO was made
  erpCode?: string | null;
  unit: string;
  qty: number;                      // ordered
  unitPrice: number;                // AED per unit, before VAT
  vatRate?: number | null;          // VAT % on this line (5 normally); empty = use the PO's own rate
  // The approved Supervisor / HR purchase request this line fulfils (if any).
  sourceRequestId?: string | null;
  sourceKind?: 'supervisor' | 'hr' | null;
  notes?: string | null;
}

export interface PurchaseOrder {
  id: string;
  poNo: string;                     // MAT-PO-2026-0001
  rfqId?: string | null;
  rfqNo?: string | null;
  quoteId?: string | null;          // the winning supplier quotation (RfqQuote.id) this PO is priced from
  // The STF (purchase approval form) this PO was issued from, and the project it is bought for.
  stfId?: string | null;
  stfNo?: string | null;
  projectType?: string | null;      // SALES, STOCK …
  projectName?: string | null;
  fxRate?: number | null;           // AED per 1 unit of `currency` (1 for AED)
  supplierId?: string | null;
  supplierName: string;             // snapshot — receipts and the Store link by name
  supplierCode?: string | null;
  supplierTaxNo?: string | null;
  currency: string;
  orderDate: string;
  expectedDate?: string | null;
  deliveryLocation?: string | null;
  paymentTerms?: string | null;
  notes?: string | null;
  discount: number;                 // AED, off the subtotal
  vatRate: number;                  // % (UAE standard 5)
  lines: PoLine[];
  status: PoStatus;
  createdByName: string;
  createdAt: string;
  updatedAt?: string | null;
  submittedAt?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  approvalNotes?: string | null;
  rejectedNote?: string | null;     // why a manager sent it back to draft
  cancelledByName?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  closedByName?: string | null;
  closedAt?: string | null;
  closedReason?: 'completed' | 'short_closed' | null;
  closeNotes?: string | null;
}

export interface RfqLine {
  id: string;
  materialId: string;
  itemName: string;
  erpCode?: string | null;
  unit: string;
  qty: number;
  sourceRequestId?: string | null;
  sourceKind?: 'supervisor' | 'hr' | null;
}

// A file kept in Firebase Storage (quotation PDFs, bank / LC documents). Only this small record is saved
// in Firestore — never the file itself.
export interface ProcAttachment {
  id: string;
  kind: string;                    // e.g. 'quotation', 'lc_copy', 'bill_of_lading' …
  name: string;
  url: string;
  path: string;                    // Storage object path (used for delete)
  type: string;
  size: number;
  uploadedAt: string;
  uploadedByName: string;
  shared?: boolean;                // copied from another record — removing it must not delete the stored file
}

export interface RfqQuote {
  id: string;
  supplierId?: string | null;
  supplierName: string;
  unitPrices: Record<string, number | null>;   // by RfqLine.id
  leadTimeDays?: number | null;
  paymentTerms?: string | null;
  validUntil?: string | null;
  quoteRef?: string | null;        // the supplier's own quotation number
  quoteDate?: string | null;
  attachments?: ProcAttachment[];  // the supplier's quotation as PDF / photo
  notes?: string | null;
  // ── RFQ dispatch + landed cost ──
  currency?: string | null;        // currency of this supplier's prices (AED when empty)
  fxRate?: number | null;          // AED per 1 unit of `currency` (1 / empty = AED)
  deliveryCost?: number | null;    // supplier's delivery / freight charge, in `currency`
  requestedAt?: string | null;     // when the request for quotation was sent to this supplier
  requestedByName?: string | null;
  declined?: boolean;              // the supplier replied that they will not quote
  custom?: boolean;                // supplier typed in on the fly (not in the Store's supplier master)
}

// Quotation sheet (RFQ): what we need, who we asked, what each supplier quoted,
// and who was chosen (with the reason). It feeds the PO.
export interface Rfq {
  id: string;
  rfqNo: string;                    // MAT-QTN-2026-0001 (or typed by the buyer)
  title: string;
  rfqDate?: string | null;          // date of the request (typed by the buyer; today by default)
  neededBy?: string | null;         // target delivery date
  projectName?: string | null;      // department / project the purchase is for
  notes?: string | null;            // remarks
  lines: RfqLine[];
  quotes: RfqQuote[];
  status: 'draft' | 'awarded' | 'po_created' | 'cancelled';   // po_created = the STF has been raised from the award
  awardedQuoteId?: string | null;
  stfId?: string | null;            // the STF raised automatically when the quote was awarded
  stfNo?: string | null;
  poId?: string | null;             // (kept) the PO issued from that STF
  awardNotes?: string | null;       // required when the winner is not the cheapest
  awardedByName?: string | null;
  awardedAt?: string | null;
  poNo?: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt?: string | null;
}

export interface SupplierInvoice {
  id: string;
  poId: string;
  poNo: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;                   // total incl. VAT, as printed on the supplier's invoice
  expectedAmount: number;           // what the received+accepted goods are worth at PO prices (incl. VAT)
  variance: number;                 // amount − expectedAmount
  matchStatus: 'matched' | 'mismatch' | 'overridden';
  overrideNotes?: string | null;
  notes?: string | null;
  voided?: boolean;
  voidedByName?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  createdByName: string;
  createdAt: string;
}

export type PaymentMethod = 'bank_transfer' | 'cheque' | 'pdc' | 'cash' | 'card' | 'trade_finance';

export interface SupplierPayment {
  id: string;
  poId: string;
  poNo: string;
  invoiceId?: string | null;
  supplierName: string;
  kind: 'invoice' | 'advance';
  amount: number;
  paidAt: string;                   // payment date
  method: PaymentMethod;
  reference?: string | null;        // transfer ref / cheque no.
  // Post-dated cheque (PDC): handed over now, cashed on chequeDate. It counts as ARRANGED while 'issued',
  // and as PAID only once it is marked cleared. A bounced cheque no longer counts at all.
  chequeDate?: string | null;
  clearStatus?: 'issued' | 'cleared' | 'bounced' | null;
  clearedAt?: string | null;
  notes?: string | null;
  voided?: boolean;
  voidedByName?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  byName: string;
  createdAt: string;
}


// ─────────────────────────────────────────────────────────────────────────────
// STRUCTURED TRADE FINANCE (bank-financed purchases)
// A bank finances a purchase: the bank pays the supplier (at sight or at maturity), the company
// pays a cash margin up front and repays the bank at maturity with profit/interest and charges.
//   draft → applied (sent to the bank) → approved (LC issued / facility sanctioned)
//         → drawn (bank has paid the supplier; the repayment clock starts) → settled (repaid)
// ─────────────────────────────────────────────────────────────────────────────
export type TfType = 'usance_lc' | 'sight_lc' | 'trust_receipt' | 'import_loan' | 'doc_collection' | 'advance_loan' | 'murabaha' | 'other';
export type TfStatus = 'draft' | 'applied' | 'approved' | 'drawn' | 'settled' | 'cancelled';

export interface TfRepayment {
  id: string;
  amount: number;                  // AED paid to the bank
  paidAt: string;
  reference?: string | null;
  notes?: string | null;
  voided?: boolean;
  voidedByName?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  byName: string;
  createdAt: string;
}

export interface TradeFinance {
  id: string;
  tfNo: string;                   // MAT-TF-2026-0001
  poId: string;
  poNo: string;
  supplierName: string;
  type: TfType;
  bankName: string;
  facilityRef?: string | null;     // LC / TR / loan reference given by the bank
  currency: string;
  fxRate: number;                  // 1 AED = 1; USD 3.6725 …
  invoiceAmount: number;           // goods value being financed, in `currency`
  marginPct: number;               // cash margin the company pays up front
  tenorDays: number;
  interestRate: number;            // % per year (profit rate for Islamic products)
  commissionPct: number;           // LC / acceptance commission, % of the goods value
  otherFees: number;               // AED — SWIFT, amendment, stamping …
  expectedDrawDate?: string | null;
  status: TfStatus;
  notes?: string | null;
  appliedAt?: string | null;
  approvedAt?: string | null;
  approvedRef?: string | null;     // bank approval reference
  drawDate?: string | null;        // date the bank paid the supplier
  maturityDate?: string | null;    // drawDate + tenor
  supplierPaymentId?: string | null;
  repayments: TfRepayment[];
  attachments: ProcAttachment[];
  cancelReason?: string | null;
  cancelledByName?: string | null;
  cancelledAt?: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt?: string | null;
}


// ─────────────────────────────────────────────────────────────────────────────
// STF — the purchase approval form (mirrors the company's STF-PO-PAYMENT sheet)
//   one numbered form per purchase: what, from whom, for which project, how much, who must approve it.
//   Status: PENDING → APPROVED (or BOARD for the board's decision) · REJECTED · CANCELLED.
//   An APPROVED STF is what the PO is issued from.
// ─────────────────────────────────────────────────────────────────────────────
export type StfStatus = 'pending' | 'approved' | 'board' | 'rejected' | 'cancelled';

export interface StfLine {
  id: string;
  materialId: string;
  itemName: string;
  erpCode?: string | null;
  unit: string;
  qty: number;
  unitPrice: number;
  vatRate?: number | null;          // VAT % on this line (5 normally, editable per item)
  sourceRequestId?: string | null;
  sourceKind?: 'supervisor' | 'hr' | null;
}

export interface StfHistoryEntry {
  at: string;
  byName: string;
  action: 'created' | 'forwarded' | 'approved' | 'step_approved' | 'to_board' | 'board_approved' | 'rejected' | 'cancelled' | 'reopened' | 'po_issued';
  toQueue?: string | null;
  notes?: string | null;
}

export interface Stf {
  id: string;
  stfNo: string;                    // STF.P2026110022
  date: string;
  description: string;
  supplierId?: string | null;
  supplierName: string;
  projectType: string;              // SALES …
  projectName: string;              // TIGER, GOLF VIEWS …
  currency: string;
  fxRate: number;                   // AED per 1 unit of `currency`
  vatRate: number;                  // 5 in the UAE, 20 for some Turkish suppliers …
  paymentTerms?: string | null;     // "PDC - 30 Days", "50% Advance Payment / Remaining PDC - 30 Days"
  lines: StfLine[];
  status: StfStatus;
  queue: string;                    // who it is waiting for now, or FINISHED
  approvalRoute?: string[];         // approvers chosen on the form, in order — each one approves their step, the last gives the final approval
  statusDate: string;               // last status date
  rfqId?: string | null;
  rfqNo?: string | null;
  winningQuoteId?: string | null;   // the RfqQuote that won — traceability back to the supplier's quotation
  attachments: ProcAttachment[];    // supplier quotation(s), approvals
  poId?: string | null;
  poNo?: string | null;
  history: StfHistoryEntry[];
  notes?: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt?: string | null;
}

export interface StfApprover {
  name: string;
  finalForAbove: boolean;           // may give the FINAL approval to an STF above the budget tier
}

export interface ProcurementSettings {
  id: string;                       // always 'settings'
  approvers: StfApprover[];         // the names that appear in the approval queue
  tierEur: number;                  // budget tier — 5000 EUR in the company sheet
  eurToAed: number;                 // to compare an STF with the tier
  seqYear: number;                  // numbering continues from these, for this calendar year
  lastStfSeq: number;
  lastPoSeq: number;
}
