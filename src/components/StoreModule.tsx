import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useFavoriteNav } from '../lib/favorites';
import {
  Boxes, Package, ClipboardCheck, Printer, Plus, Trash2, CheckCircle2, XCircle,
  RefreshCw, AlertTriangle, X, Clock, ListChecks, TrendingUp, Upload, Download,
  Truck, BarChart3, FileSpreadsheet, Star, Search, FileDown, FileText, ShieldCheck, PauseCircle,
  Wrench, Bell, BellOff, ShoppingCart, SlidersHorizontal, Scale, BookOpen, Building2, Paperclip, Loader2, ChevronRight, ChevronDown, ArrowUpDown,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { exportMultiTablePdf } from '../lib/exportUtils';
import {
  dbFetchMaterials, dbSaveMaterial, dbDeleteMaterial, dbAdjustMaterialStock,
  dbFetchBomItems, dbSaveBomItem, dbDeleteBomItem,
  dbFetchMaterialRequests, dbResendMaterialRequestEmail, dbMarkMaterialRequestBatchPrinted, dbConfirmMaterialDeliveryBatch, dbFetchStockAdjustments, dbDeleteStockAdjustment, shortageText, storageCapacityBytes, dbFetchSuppliers,
  dbBulkImportMaterials, dbFetchIncomingMaterials, dbCreateIncomingMaterial, dbDeleteIncomingMaterial, dbUpdateIncomingMaterialDocs,
  dbFetchConsumptionAnalytics, dbFetchConsumptionLogs,
  dbFetchCompanyAssets, dbSaveCompanyAsset, dbDeleteCompanyAsset, dbUpdateMaterialFields, dbFetchProductionLogs,
} from '../lib/firebaseService';
import { Material, BOMItem, MaterialRequest, IncomingMaterial, GrnAttachment, ConsumptionLog, StockAdjustment, Supplier, CompanyAsset, ExtraUnit, SECTION_DEFINITIONS, SUPERVISOR_SECTIONS } from '../types';
import { ExtraUnitsEditor } from './ExtraUnitsEditor';
import { cleanExtraUnits, equivalentsText, perUnitText } from '../lib/materialUnits';
import { getStockStatus, isFollowed, num, STATUS_ROW_CLASS } from '../lib/stockAlerts';
import { StockStatusBadge } from './StockStatusBadge';
import { StockAlertModal, StockAlertPatch } from './StockAlertModal';
import { ReorderPage } from './ReorderPage';
import { StockLedgerModal } from './StockLedgerModal';
import { MaterialDetailPanel } from './MaterialDetailPanel';
import { QuickAdjustModal } from './QuickAdjustModal';
import { InventoryLedgerPage } from './InventoryLedgerPage';
import { SortHeader } from './SortHeader';
import { MaterialPicker } from './MaterialPicker';
import { PoReceivePanel } from './PoReceivePanel';
import { dbFetchPurchaseOrders } from '../lib/firebaseService';
import type { PurchaseOrder } from '../types';
import { SuppliersPage } from './SuppliersPage';
import { normName } from '../lib/suppliers';
import { uploadGrnFile, deleteGrnFile, validateGrnFile, GRN_ACCEPT, KIND_LABEL, type GrnDocKind } from '../lib/grnAttachments';
import { todayLocal, isFutureDay, receivedAtFromDate } from '../lib/receiptDate';
import { useTabReset } from '../hooks/useTabReset';

type Tab = 'requests' | 'bom' | 'inventory' | 'incoming' | 'quality' | 'traceability' | 'reports' | 'ledger' | 'suppliers' | 'key' | 'assets' | 'reorder';

// PDF look & feel (MAT teal letterhead, striped tables, footer) comes from
// lib/exportUtils.ts + lib/pdfTheme.ts, shared with every other report.

interface StoreModuleProps {
  currentUserName: string;
  projectNames: string[];
  poolTypesByProject: Record<string, string[]>;
}

const emptyMaterial = { name: '', category: '', section: '', unit: 'kg', currentStock: 0, reorderLevel: 0, urgentLevel: 0, alertsEnabled: true, notes: '', erpCode: '', supplierName: '', brand: '', location: '', hsCode: '', isCritical: null as boolean | null, inventoryGroup: 'other' as 'mep' | 'civil' | 'other', extraUnits: [] as ExtraUnit[] };

// Keywords used to auto-detect "critical" bulk raw materials (steel, resin, fiber, mosaic, etc.)
// Matched against both the material's name and category, case-insensitively.
// Edit this list any time to add/remove which materials count as "key materials".
const CRITICAL_MATERIAL_KEYWORDS = ['steel', 'resin', 'fiber', 'fibre', 'glass', 'mosaic', 'gelcoat', 'gel coat', 'grp'];

// A material is critical if it was manually flagged, or (when not manually flagged either way)
// its name/category matches one of the keywords above.
const isMaterialCritical = (m: Material): boolean => {
  if (m.isCritical === true) return true;
  if (m.isCritical === false) return false;
  const haystack = `${m.name || ''} ${m.category || ''}`.toLowerCase();
  return CRITICAL_MATERIAL_KEYWORDS.some(k => haystack.includes(k));
};
const emptyBom = { projectName: '', poolType: '', materialId: '', qtyPerPool: '' };
const emptyIncoming = { materialId: '', qty: '', supplier: '', invoiceNo: '', doNo: '', notes: '', receivedDate: '' };
const emptyAsset = { name: '', assetNumber: '', erpNo: '', issuedTo: '', value: '', notes: '' };

export const StoreModule: React.FC<StoreModuleProps> = ({ currentUserName, projectNames, poolTypesByProject }) => {
  const [tab, setTab] = useState<Tab>('inventory');
  useFavoriteNav('store', tab, setTab);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [bom, setBom] = useState<BOMItem[]>([]);
  const [requests, setRequests] = useState<MaterialRequest[]>([]);
  const [incoming, setIncoming] = useState<IncomingMaterial[]>([]);
  const [consumptionLogs, setConsumptionLogs] = useState<ConsumptionLog[]>([]);
  const [stockAdjustments, setStockAdjustments] = useState<StockAdjustment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  // Material whose Stock Ledger window is open (click a material in Inventory).
  const [ledgerMaterial, setLedgerMaterial] = useState<Material | null>(null);
  // Material whose detail panel is open (click a row in Inventory) — holds every per-material action.
  const [detailId, setDetailId] = useState<string | null>(null);
  // Tab the panel opens on, and a counter that re-mounts it on every open (so the tab resets).
  const [detailTab, setDetailTab] = useState<'details' | 'stock' | 'units'>('details');
  const [detailOpenCount, setDetailOpenCount] = useState(0);
  // Material whose small "adjust stock" pop-up is open (icon after Status / on Reorder rows).
  const [quickAdjustId, setQuickAdjustId] = useState<string | null>(null);
  // "+ Add Material" modal and the Excel import dropdown on the Inventory tab.
  const [showAddMaterial, setShowAddMaterial] = useState(false);
  const [showImportMenu, setShowImportMenu] = useState(false);
  // Set right after a hand over is confirmed — drives the Delivery Order screen.
  const [deliveryDone, setDeliveryDone] = useState<{ doNumber: string; items: MaterialRequest[] } | null>(null);
  const [companyAssets, setCompanyAssets] = useState<CompanyAsset[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [printBatch, setPrintBatch] = useState<MaterialRequest[] | null>(null);
  // Delivery confirmation form: lines being confirmed + the qty typed per line.
  const [deliveryBatch, setDeliveryBatch] = useState<MaterialRequest[] | null>(null);
  const [deliveryQty, setDeliveryQty] = useState<Record<string, string>>({});
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliverySaving, setDeliverySaving] = useState(false);
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  // Quick period presets for the date-range bar (Daily / Weekly / Monthly).
  // Picking a preset sets fromDate/toDate for you; editing either date input
  // by hand drops back to 'custom' so the preset buttons never show a stale
  // highlight next to a range the user actually typed themselves.
  const [quickPeriod, setQuickPeriod] = useState<'today' | 'week' | 'month' | 'custom'>('custom');

  const [newMaterial, setNewMaterial] = useState<any>(emptyMaterial);
  // Material whose Reorder Settings modal (reorder level / urgent level / follow) is open
  const [alertEdit, setAlertEdit] = useState<Material | null>(null);
  // Edit the extra units (length, weight…) of an existing material
  const [unitsEdit, setUnitsEdit] = useState<{ material: Material; extraUnits: ExtraUnit[] } | null>(null);
  const [newBom, setNewBom] = useState<any>(emptyBom);
  const [newIncoming, setNewIncoming] = useState<any>(emptyIncoming);
  // Supplier DO / invoice files picked on the Incoming form, uploaded when the receipt is saved.
  const [incomingFiles, setIncomingFiles] = useState<{ do: File[]; invoice: File[] }>({ do: [], invoice: [] });
  const [incomingSaving, setIncomingSaving] = useState(false);
  // Receipt currently getting a file added from the GRN table.
  const [docBusyId, setDocBusyId] = useState<string | null>(null);
  const [newAsset, setNewAsset] = useState<any>(emptyAsset);
  // Company Assets tab search — matches asset name, asset number, or who it's issued to.
  const [assetSearch, setAssetSearch] = useState('');
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [sectionFilter, setSectionFilter] = useState<string>('');
  // Inventory tab search — matches name, ERP code, supplier, brand,
  // storage location, HS code, or category.
  const [inventorySearch, setInventorySearch] = useState('');
  // Column sort for the Inventory table: which column + which option (null = original order).
  const [invSort, setInvSort] = useState<{ key: string; mode: string } | null>(null);
  // Small search box above the Incoming (GRN) table.
  const [incomingSearch, setIncomingSearch] = useState('');
  // Which of the 3 inventory portals is showing: MEP / Civil / Other / All.
  const [invGroupTab, setInvGroupTab] = useState<'mep' | 'civil' | 'other' | 'all' | 'key'>('all');
  const { select: selectTab, resetKey: tabResetKey } = useTabReset(tab, setTab, () => setInvGroupTab('all'));
  // Same MEP / Civil / Other split, applied to the Reports tab (Consumption
  // Log + Stock Ledger) so Store can look at each portal's consumption
  // separately too.
  const [reportsGroupTab, setReportsGroupTab] = useState<'mep' | 'civil' | 'other' | 'all'>('all');
  // Consumption Log search — matches material, section, or logged-by name.
  const [logSearch, setLogSearch] = useState('');
  const [importMode, setImportMode] = useState<'add' | 'update' | 'both'>('both');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [m, b, r, inc, an, cons, adj, sups, assets, pos] = await Promise.all([
        dbFetchMaterials(),
        dbFetchBomItems(),
        dbFetchMaterialRequests(),
        dbFetchIncomingMaterials(),
        dbFetchConsumptionAnalytics(),
        dbFetchConsumptionLogs(),
        dbFetchStockAdjustments(),
        dbFetchSuppliers(),
        dbFetchCompanyAssets(),
        dbFetchPurchaseOrders().catch(() => [] as PurchaseOrder[]),
      ]);
      setMaterials(Array.isArray(m) ? m : []);
      setBom(Array.isArray(b) ? b : []);
      setRequests(Array.isArray(r) ? r.map((x: any) => ({ ...x, qtyRequested: Number(x.qtyRequested) })) : []);
      setIncoming(Array.isArray(inc) ? inc.map((x: any) => ({ ...x, qty: Number(x.qty) })) : []);
      setConsumptionLogs(Array.isArray(cons) ? cons.map((x: any) => ({ ...x, qty: Number(x.qty) })) : []);
      setSuppliers(Array.isArray(sups) ? sups : []);
      setPurchaseOrders(Array.isArray(pos) ? pos : []);
      setStockAdjustments(Array.isArray(adj) ? adj.map((x: any) => ({ ...x, delta: Number(x.delta) })) : []);
      setCompanyAssets(Array.isArray(assets) ? assets.map((x: any) => ({ ...x, value: x.value === null || x.value === undefined || x.value === '' ? null : Number(x.value) })) : []);
      setAnalytics(an);
      setError(null);
    } catch (e: any) {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const interval = setInterval(() => loadAll(true), 15000);
    return () => clearInterval(interval);
  }, [loadAll]);

  // Everything a supervisor sent together from one cart shares a batchId —
  // group by that so Store approves/rejects/prints ONE card per request,
  // not one per material line. Legacy requests with no batchId (sent before
  // batching existed) fall back to grouping by their own id ("batch of one").
  const requestGroups = useMemo(() => {
    const map = new Map<string, MaterialRequest[]>();
    for (const r of requests) {
      const key = r.batchId || r.id;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map.entries()).map(([key, items]) => {
      // IMPORTANT: lines in a batch do NOT necessarily share one status.
      // The manager's email/WhatsApp decision page allows per-item
      // approve/reject (e.g. approve 9, reject 3 out of 12), so each line
      // can end up with its own independent status in Firestore. Collapsing
      // to items[0].status here would silently hide rejections whenever the
      // first line happened to be approved — compute per-status buckets
      // instead and let the UI reflect the real mix.
      const pending = items.filter(it => it.status === 'PENDING');
      const approved = items.filter(it => it.status === 'APPROVED');
      const rejected = items.filter(it => it.status === 'REJECTED');
      const printed = items.filter(it => it.status === 'PRINTED');
      const delivered = items.filter(it => it.status === 'DELIVERED');
      // Lines Store still has to hand over and confirm. Every approved/printed
      // line shows up here, so the button never silently disappears; the form
      // tells the Store Manager whether stock will be deducted for each line.
      const toDeliver = items.filter(it => it.status === 'APPROVED' || it.status === 'PRINTED');
      // "status" is kept only as a rough summary for sorting/legacy use —
      // prefer pending/approved/rejected/printed below for anything that
      // needs to be correct.
      const status = pending.length > 0 ? 'PENDING'
        : approved.length > 0 ? 'APPROVED'
        : rejected.length > 0 && printed.length === 0 ? 'REJECTED'
        : 'PRINTED';
      return { key, items, pending, approved, rejected, printed, delivered, toDeliver, status, createdAt: items[0].createdAt };
    });
  }, [requests]);

  // Counts reflect groups that still have at least one line needing that
  // action — a batch with 9 approved + 3 rejected still needs printing
  // (for the 9) even though it's not "PENDING" anymore.
  const pendingPrintCount = requestGroups.filter(g => g.approved.length > 0).length;
  const pendingApprovalCount = requestGroups.filter(g => g.pending.length > 0).length;

  const filteredMaterials = useMemo(() => {
    let list = !sectionFilter ? materials : materials.filter(m => (m.section || '') === sectionFilter);
    const q = inventorySearch.trim().toLowerCase();
    if (q) {
      list = list.filter(m => {
        const haystack = [m.name, (m as any).erpCode, (m as any).supplierName, (m as any).brand, (m as any).location, (m as any).hsCode, m.category]
          .filter(Boolean).join(' | ').toLowerCase();
        return haystack.includes(q);
      });
    }
    return list;
  }, [materials, sectionFilter, inventorySearch]);

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    if (!q) return companyAssets;
    return companyAssets.filter(a => {
      const haystack = [a.name, a.assetNumber, a.erpNo, a.issuedTo, a.notes].filter(Boolean).join(' | ').toLowerCase();
      return haystack.includes(q);
    });
  }, [companyAssets, assetSearch]);

  // Date-range helper: dates on records are 'YYYY-MM-DD' or ISO strings — a
  // plain string comparison works fine for both since they're lexicographic.
  const inDateRange = useCallback((dateStr: string | undefined | null) => {
    if (!dateStr) return true;
    const d = dateStr.slice(0, 10);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  }, [fromDate, toDate]);

  // Sets fromDate/toDate for the chosen quick period. 'today' = just today,
  // 'week' = Sunday through today, 'month' = the 1st through today. Picking
  // 'custom' leaves whatever fromDate/toDate are already set — it's what the
  // date inputs fall back to the moment the person edits them by hand.
  const applyQuickPeriod = useCallback((p: 'today' | 'week' | 'month' | 'custom') => {
    setQuickPeriod(p);
    if (p === 'custom') return;
    const now = new Date();
    const from = new Date(now);
    if (p === 'week') from.setDate(now.getDate() - now.getDay());
    else if (p === 'month') from.setDate(1);
    setFromDate(from.toISOString().slice(0, 10));
    setToDate(now.toISOString().slice(0, 10));
  }, []);

  const filteredIncoming = useMemo(() => {
    if (!fromDate && !toDate) return incoming;
    return incoming.filter(i => inDateRange(i.receivedAt));
  }, [incoming, fromDate, toDate, inDateRange]);

  // Only 'passed' GRNs count toward Inventory/stock reports; pending/failed/hold
  // are held back at the quality gate and shouldn't inflate incoming totals.
  // Only the portion of a GRN that actually passed QC counts toward
  // Inventory/stock reports — for legacy fully-passed records that's the
  // whole qty; for partial/mixed records it's just the qtyPassed slice.
  const passedIncoming = useMemo(() => {
    return filteredIncoming
      .map(i => ({ ...i, qty: i.qtyPassed != null ? Number(i.qtyPassed) : (i.qcStatus === 'passed' ? Number(i.qty || 0) : 0) }))
      .filter(i => i.qty > 0);
  }, [filteredIncoming]);
  // Anything with qty still awaiting a first look, or parked in Hold
  // waiting to be resolved, needs the Quality Inspector's attention.
  const pendingQcCount = useMemo(() => incoming.filter(i => {
    const passed = Number(i.qtyPassed || 0), failed = Number(i.qtyFailed || 0), hold = Number(i.qtyHold || 0);
    const pending = Number(i.qty || 0) - passed - failed - hold;
    return pending > 0 || hold > 0;
  }).length, [incoming]);

  const filteredConsumptionLogs = useMemo(() => {
    if (!fromDate && !toDate) return consumptionLogs;
    return consumptionLogs.filter(c => inDateRange(c.date));
  }, [consumptionLogs, fromDate, toDate, inDateRange]);

  // Raw consumption log rows for the Reports tab table — same date range as
  // the rest of Reports, plus a free-text search over material/section/logger.
  const searchedConsumptionLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    let list = filteredConsumptionLogs;
    if (q) {
      list = list.filter(c => {
        const haystack = [c.materialName, c.sectionName, c.sectionId, c.loggedByName, c.notes].filter(Boolean).join(' | ').toLowerCase();
        return haystack.includes(q);
      });
    }
    return list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt < b.createdAt ? 1 : -1)));
  }, [filteredConsumptionLogs, logSearch]);

  // Recompute the same shape as dbFetchConsumptionAnalytics(), but scoped to
  // the selected date range, using the raw incoming/consumption logs already
  // loaded. When no date filter is set, use the server-computed all-time
  // analytics as-is (cheaper, and includes currentStock which logs don't).
  const displayedAnalytics = useMemo(() => {
    if (!fromDate && !toDate) return analytics;
    const byMaterial = (list: any[]) => {
      const map: Record<string, { materialId: string; materialName: string; unit: string; qty: number }> = {};
      for (const row of list) {
        if (!map[row.materialId]) map[row.materialId] = { materialId: row.materialId, materialName: row.materialName, unit: row.unit, qty: 0 };
        map[row.materialId].qty += Number(row.qty || 0);
      }
      return Object.values(map);
    };
    const sum = (list: any[], matchId: string) => list.filter(x => x.materialId === matchId).reduce((s, x) => s + Number(x.qty || 0), 0);
    const inventoryReport = materials.map(m => ({
      materialId: m.id,
      materialName: m.name,
      unit: m.unit,
      currentStock: m.currentStock || 0,
      totalIncoming: sum(passedIncoming, m.id),
      totalConsumed: sum(filteredConsumptionLogs, m.id),
    }));
    const dailyBySection: Record<string, number> = {};
    for (const row of filteredConsumptionLogs) {
      const key = row.sectionId || 'unknown';
      dailyBySection[key] = (dailyBySection[key] || 0) + Number(row.qty || 0);
    }
    return {
      inventoryReport,
      consumptionByMaterial: byMaterial(filteredConsumptionLogs),
      incomingByMaterial: byMaterial(passedIncoming),
      dailyBySection,
      plannedBySection: {},
      perProject: analytics?.perProject || {},
      perPoolType: analytics?.perPoolType || [],
    };
  }, [analytics, materials, passedIncoming, filteredConsumptionLogs, fromDate, toDate]);

  // Store-level stock ledger: Previous Stock → Delivered → Consumed
  // (by supervisors) → Balance Stock, per material, for the selected date
  // range (or all-time if no range is set).
  //
  // currentStock only moves when material is received (Incoming, +) or a
  // request is approved (issued out to Floor, −); logging consumption never
  // touches it (that's tracked separately in FloorStock/ConsumptionLog — see
  // Floor Stock tab). So:
  //   Previous Stock = currentStock − totalIncoming(period) + totalIssued(period)
  //   Balance Stock  = currentStock (today's real Store shelf balance)
  // "Consumed" is shown for context (what supervisors logged off the floor
  // in that period) — it does not change Balance Stock, since that material
  // already left Store the moment it was issued, not the moment it's used.
  const stockLedger = useMemo(() => {
    // Issued = what physically left Store: DELIVERED lines at the qty the Store
    // Manager confirmed (dated by deliveredAt), plus legacy APPROVED/PRINTED
    // lines approved before delivery confirmation existed (stock was deducted
    // at approval; dated by decidedAt). Approved-but-undelivered lines are NOT
    // issued yet.
    const approvedInRange = requests.filter(r => {
      const delivered = r.status === 'DELIVERED';
      const legacy = (r.status === 'APPROVED' || r.status === 'PRINTED') && !r.awaitingDelivery;
      if (!delivered && !legacy) return false;
      return !fromDate && !toDate ? true : inDateRange(((delivered ? r.deliveredAt : r.decidedAt) || '').slice(0, 10));
    });
    const issuedByMaterial: Record<string, number> = {};
    for (const r of approvedInRange) {
      const q = r.status === 'DELIVERED' ? Number(r.qtyDelivered ?? 0) : Number(r.qtyApproved ?? r.qtyRequested ?? 0);
      issuedByMaterial[r.materialId] = (issuedByMaterial[r.materialId] || 0) + q;
    }

    const incomingByMaterial: Record<string, number> = {};
    for (const i of passedIncoming) incomingByMaterial[i.materialId] = (incomingByMaterial[i.materialId] || 0) + Number(i.qty || 0);

    const consumedByMaterial: Record<string, number> = {};
    for (const c of filteredConsumptionLogs) consumedByMaterial[c.materialId] = (consumedByMaterial[c.materialId] || 0) + Number(c.qty || 0);

    return materials.map(m => {
      const issued = issuedByMaterial[m.id] || 0;
      const incoming = incomingByMaterial[m.id] || 0;
      const consumed = consumedByMaterial[m.id] || 0;
      const balance = m.currentStock || 0;
      const previous = balance - incoming + issued;
      return { materialId: m.id, materialName: m.name, unit: m.unit, previous, issued, incoming, consumed, balance };
    });
  }, [materials, requests, passedIncoming, filteredConsumptionLogs, fromDate, toDate, inDateRange]);

  // --- Materials ---
  const saveMaterial = async (): Promise<boolean> => {
    if (!newMaterial.name || !newMaterial.unit) return false;
    const item = {
      ...newMaterial,
      extraUnits: cleanExtraUnits(newMaterial.extraUnits),
      id: `mat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      section: newMaterial.section || null,
    };
    await dbSaveMaterial(item);
    setNewMaterial(emptyMaterial);
    loadAll(true);
    return true;
  };

  // Save the extra units of an existing material (does not touch its stock)
  const saveExtraUnits = async () => {
    if (!unitsEdit) return;
    await dbSaveMaterial({ ...unitsEdit.material, extraUnits: cleanExtraUnits(unitsEdit.extraUnits) });
    setUnitsEdit(null);
    loadAll(true);
  };

  // "120 m · 480 kg" for a material id + quantity ('' if it has no extra units)
  const eqFor = (materialId: string, qty: number): string => equivalentsText(materials.find(m => m.id === materialId), qty);

  const deleteMaterial = async (id: string) => {
    if (!confirm('Delete this material? This cannot be undone.')) return;
    await dbDeleteMaterial(id);
    loadAll(true);
  };

  // --- Company Assets ---
  // Assets are a simple register (name, tag number, who has it, value) —
  // no unit, no stock, no consumption log, unlike Materials above.
  const saveAsset = async () => {
    if (!newAsset.name || !newAsset.assetNumber) return;
    const item: CompanyAsset = {
      id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: newAsset.name,
      assetNumber: newAsset.assetNumber,
      erpNo: newAsset.erpNo || null,
      issuedTo: newAsset.issuedTo || null,
      value: newAsset.value === '' || newAsset.value === null || newAsset.value === undefined ? null : Number(newAsset.value),
      notes: newAsset.notes || null,
      createdAt: new Date().toISOString(),
    };
    await dbSaveCompanyAsset(item);
    setNewAsset(emptyAsset);
    loadAll(true);
  };

  const deleteAsset = async (id: string) => {
    if (!confirm('Delete this asset? This cannot be undone.')) return;
    await dbDeleteCompanyAsset(id);
    loadAll(true);
  };

  const setAssetIssuedTo = async (asset: CompanyAsset) => {
    const next = prompt('Issued to (person / section / department — leave blank if back in store):', asset.issuedTo || '');
    if (next === null) return;
    await dbSaveCompanyAsset({ ...asset, issuedTo: next.trim() || null });
    loadAll(true);
  };

  // Lets Store move something that was wrongly entered as a consumable
  // Material into the proper Company Assets register instead — copies
  // name/ERP code/notes across, then removes it from Materials so it
  // doesn't keep showing up (and being counted) in Inventory.
  const moveMaterialToAsset = async (m: Material) => {
    if (!confirm(`Move "${m.name}" out of Inventory and into Company Assets?`)) return;
    const asset: CompanyAsset = {
      id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: m.name,
      assetNumber: '',
      erpNo: (m as any).erpCode || null,
      issuedTo: null,
      value: null,
      notes: m.notes || null,
      createdAt: new Date().toISOString(),
    };
    await dbSaveCompanyAsset(asset);
    await dbDeleteMaterial(m.id);
    loadAll(true);
    // Intentionally stay on the current Inventory tab — only the item moves
    // to Company Assets, the person shouldn't be redirected away mid-task.
  };

  const adjustStock = async (id: string) => {
    const mat = materials.find(m => m.id === id);
    const currentQty = mat?.currentStock || 0;
    const input = prompt(`Enter the new stock quantity (currently ${currentQty} ${mat?.unit || ''}):`, String(currentQty));
    if (input === null || input.trim() === '') return;
    const newQty = Number(input);
    if (Number.isNaN(newQty)) {
      alert('Please enter a valid number.');
      return;
    }
    if (newQty < 0) {
      alert("Stock can't be negative. Enter 0 or more.");
      return;
    }
    // dbAdjustMaterialStock takes a DELTA (added to currentStock), so we
    // compute the delta from what the person actually typed — the new
    // total — instead of asking them to do that math themselves.
    const delta = newQty - currentQty;
    try {
      await dbAdjustMaterialStock(id, delta, currentUserName, `Set to ${newQty} (was ${currentQty})`);
    } catch (e: any) {
      alert(e?.message || 'Could not adjust the stock.');
      return;
    }
    loadAll(true);
  };

  const toggleCritical = async (mat: Material) => {
    const current = isMaterialCritical(mat);
    await dbSaveMaterial({ ...mat, isCritical: !current } as any);
    loadAll(true);
  };

  // Reorder Settings: reorder level, urgent level and the follow switch.
  // Uses a field-level update so it can never overwrite a newer stock quantity.
  const saveAlertSettings = async (patch: StockAlertPatch) => {
    if (!alertEdit) return;
    await dbUpdateMaterialFields(alertEdit.id, patch);
    setAlertEdit(null);
    loadAll(true);
  };

  const toggleFollow = async (mat: Material) => {
    await dbUpdateMaterialFields(mat.id, { alertsEnabled: !isFollowed(mat) });
    loadAll(true);
  };

  // --- Material detail panel handlers ---
  // Field-level update: editing a description can never overwrite a newer stock quantity.
  const saveMaterialFields = async (id: string, patch: Partial<Material>) => {
    await dbUpdateMaterialFields(id, patch);
    await loadAll(true);
  };

  // Set stock to the quantity actually counted. Returns an error message, or null on success.
  const adjustStockTo = async (id: string, newQty: number, note: string): Promise<string | null> => {
    const mat = materials.find(m => m.id === id);
    const currentQty = Number(mat?.currentStock || 0);
    try {
      await dbAdjustMaterialStock(id, newQty - currentQty, currentUserName, note || `Set to ${newQty} (was ${currentQty})`);
    } catch (e: any) {
      return e?.message || 'Could not adjust the stock.';
    }
    await loadAll(true);
    return null;
  };

  // Delete a wrong "Adjust" row from the Stock Ledger. Returns an error message, or null on success.
  const deleteLedgerAdjustment = async (adjustmentId: string, reverseStock: boolean): Promise<string | null> => {
    const res = await dbDeleteStockAdjustment(adjustmentId, currentUserName, reverseStock);
    if (!res.success) return res.error || 'Could not delete this entry.';
    await loadAll(true);
    return null;
  };

  const saveMaterialUnits = async (id: string, units: ExtraUnit[]) => {
    await dbUpdateMaterialFields(id, { extraUnits: cleanExtraUnits(units) });
    await loadAll(true);
  };

  // Materials currently at/below a level — drives the Reorder tab badge.
  const reorderBadge = useMemo(() => {
    let urgent = 0, low = 0;
    for (const m of materials) {
      const s = getStockStatus(m);
      if (s === 'urgent') urgent++; else if (s === 'reorder') low++;
    }
    return { urgent, low, total: urgent + low };
  }, [materials]);

  const editSection = async (mat: Material) => {
    const options = SECTION_DEFINITIONS.map(s => s.id).join(', ');
    const sec = prompt(`Assign section for "${mat.name}" (${options} or blank):`, mat.section || '');
    if (sec === null) return;
    await dbSaveMaterial({ ...mat, section: sec.trim() || null } as any);
    loadAll(true);
  };

  // --- Consumption / Inventory report export (Excel) ---
  // Daily: one row per consumption-log entry in the selected date range
  // (or all logs, if no range is set), plus an inventory snapshot sheet.
  const exportDailyReport = () => {
    const rows = searchedConsumptionLogs.map(c => ({
      Date: c.date,
      Section: c.sectionName || c.sectionId,
      Material: c.materialName,
      Qty: c.qty,
      Unit: c.unit,
      'Logged By': c.loggedByName,
      Notes: c.notes || '',
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Date: '', Section: '', Material: '', Qty: '', Unit: '', 'Logged By': '', Notes: '' }]), 'Daily Consumption');
    const ledgerRows = stockLedger
      .filter(r => r.previous !== 0 || r.issued !== 0 || r.consumed !== 0 || r.balance !== 0)
      .map(r => ({ Material: r.materialName, 'Previous Stock': r.previous, 'Delivered': r.issued, Consumed: r.consumed, 'Balance Stock': r.balance, Unit: r.unit }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows.length ? ledgerRows : [{ Material: '', 'Previous Stock': '', 'Delivered': '', Consumed: '', 'Balance Stock': '', Unit: '' }]), 'Stock Ledger');
    const invRows = (displayedAnalytics?.inventoryReport || []).map((r: any) => ({
      Material: r.materialName,
      Section: r.section ? (SECTION_DEFINITIONS.find(s => s.id === r.section)?.name || r.section) : '',
      'Total Incoming': r.totalIncoming,
      'Total Consumed': r.totalConsumed,
      'Current Stock': r.currentStock,
      Unit: r.unit,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows), 'Inventory Snapshot');
    const label = fromDate || toDate ? `${fromDate || 'start'}_to_${toDate || 'today'}` : new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `daily_consumption_report_${label}.xlsx`);
  };

  // Monthly: consumption logs (within the selected range, or all-time)
  // rolled up by calendar month + material + section. Shared by both the
  // Excel and PDF monthly exports so the two never drift apart.
  const monthlyRollupRows = useCallback(() => {
    const map = new Map<string, { month: string; section: string; material: string; unit: string; qty: number }>();
    for (const c of searchedConsumptionLogs) {
      const month = (c.date || '').slice(0, 7); // YYYY-MM
      const key = `${month}__${c.sectionId}__${c.materialId}`;
      if (!map.has(key)) {
        map.set(key, { month, section: c.sectionName || c.sectionId, material: c.materialName, unit: c.unit, qty: 0 });
      }
      map.get(key)!.qty += Number(c.qty || 0);
    }
    return Array.from(map.values())
      .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.material.localeCompare(b.material)));
  }, [searchedConsumptionLogs]);

  const exportMonthlyReport = () => {
    const rows = monthlyRollupRows().map(r => ({ Month: r.month, Section: r.section, Material: r.material, 'Total Consumed': Number(r.qty.toFixed(2)), Unit: r.unit }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Month: '', Section: '', Material: '', 'Total Consumed': '', Unit: '' }]), 'Monthly Consumption');
    const label = fromDate || toDate ? `${fromDate || 'start'}_to_${toDate || 'today'}` : new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `monthly_consumption_report_${label}.xlsx`);
  };

  // --- PDF export plumbing ---
  // Human-readable period text shown under the title on every PDF, and the
  // filename-safe version of the same range used by every export (Excel and
  // PDF alike) so files from the same period always sort/name together.
  const periodLabel = () => {
    if (quickPeriod === 'today') return 'Daily';
    if (quickPeriod === 'week') return 'Weekly';
    if (quickPeriod === 'month') return 'Monthly';
    return fromDate || toDate ? `${fromDate || 'start'} to ${toDate || 'today'}` : 'All-time';
  };
  const fileLabel = () => (fromDate || toDate ? `${fromDate || 'start'}_to_${toDate || 'today'}` : new Date().toISOString().slice(0, 10));

  // Generic single-table PDF builder shared by every report below — MAT
  // letterhead + title/period on every page, one themed table, landscape once
  // there are enough columns that portrait would get cramped.
  const pdfFromTable = async (title: string, head: string[], rows: (string | number)[][], filenamePrefix: string) => {
    await exportMultiTablePdf({
      filename: `${filenamePrefix}_${fileLabel()}`,
      deptLine: 'Store Department — ERP System',
      orientation: head.length > 5 ? 'landscape' : 'portrait',
      sections: [{ title, subtitle: `Period: ${periodLabel()}`, head, rows }],
    });
  };

  // Consumption Report (PDF) — same two tables as the Excel export's first
  // two sheets (raw log + stock ledger), each on its own page.
  const exportDailyReportPDF = async () => {
    await exportMultiTablePdf({
      filename: `consumption_report_${fileLabel()}`,
      deptLine: 'Store Department — ERP System',
      orientation: 'landscape',
      sections: [
        {
          title: 'Consumption Report',
          subtitle: `Period: ${periodLabel()}`,
          head: ['Date', 'Section', 'Material', 'Qty', 'Unit', 'Logged By', 'Notes'],
          rows: searchedConsumptionLogs.map(c => [c.date, c.sectionName || c.sectionId, c.materialName, Number(c.qty).toFixed(2), c.unit, c.loggedByName, c.notes || '']),
        },
        {
          title: 'Stock Ledger',
          subtitle: `Period: ${periodLabel()}`,
          head: ['Material', 'Previous Stock', 'Delivered', 'Consumed', 'Balance Stock', 'Unit'],
          rows: stockLedger
            .filter(r => r.previous !== 0 || r.issued !== 0 || r.consumed !== 0 || r.balance !== 0)
            .map(r => [r.materialName, r.previous.toFixed(2), r.issued.toFixed(2), r.consumed.toFixed(2), r.balance.toFixed(2), r.unit]),
        },
      ],
    });
  };

  const exportMonthlyReportPDF = () => {
    const rows = monthlyRollupRows().map(r => [r.month, r.section, r.material, r.qty.toFixed(2), r.unit]);
    pdfFromTable('Monthly Consumption Report', ['Month', 'Section', 'Material', 'Total Consumed', 'Unit'], rows, 'monthly_consumption_report');
  };

  // --- New Incoming Material report (Excel + PDF) ---
  const exportIncomingExcel = () => {
    const rows = filteredIncoming.slice().sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1)).map(inc => ({
      Date: (inc.receivedAt || '').slice(0, 10),
      Material: inc.materialName,
      Qty: inc.qty,
      Unit: inc.unit,
      Supplier: inc.supplier || '',
      Invoice: inc.invoiceNo || '',
      'Supplier DO': inc.doNo || '',
      'Received By': inc.receivedByName,
      'QC Status': (inc.qcStatus || 'pending').toUpperCase(),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Date: '', Material: '', Qty: '', Unit: '', Supplier: '', Invoice: '', 'Supplier DO': '', 'Received By': '', 'QC Status': '' }]), 'Incoming Materials');
    XLSX.writeFile(wb, `incoming_material_report_${fileLabel()}.xlsx`);
  };

  const exportIncomingPDF = () => {
    const rows = filteredIncoming.slice().sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1))
      .map(inc => [(inc.receivedAt || '').slice(0, 10), inc.materialName, Number(inc.qty).toFixed(2), inc.unit, inc.supplier || '—', inc.invoiceNo || '—', inc.doNo || '—', inc.receivedByName, (inc.qcStatus || 'pending').toUpperCase()]);
    pdfFromTable('New Incoming Material Report', ['Date', 'Material', 'Qty', 'Unit', 'Supplier', 'Invoice', 'Supplier DO', 'Received By', 'QC Status'], rows, 'incoming_material_report');
  };

  // --- Material Traceability — one combined receiving + QC-decision log,
  // searchable by material/supplier/invoice/inspector name, scoped to the
  // same date range as the rest of Store. This is the audit trail: who
  // received it, when, what it weighed in at, and who passed/held/rejected
  // it and why. ---
  const [traceSearch, setTraceSearch] = useState('');
  const filteredTraceability = useMemo(() => {
    const q = traceSearch.trim().toLowerCase();
    if (!q) return filteredIncoming;
    return filteredIncoming.filter(inc => {
      const haystack = [inc.materialName, inc.supplier, inc.invoiceNo, inc.receivedByName, inc.qcByName, inc.qcNotes]
        .filter(Boolean).join(' | ').toLowerCase();
      return haystack.includes(q);
    });
  }, [filteredIncoming, traceSearch]);

  const exportTraceabilityExcel = () => {
    const rows = filteredTraceability.slice().sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1)).map(inc => {
      const passed = Number(inc.qtyPassed || 0), failed = Number(inc.qtyFailed || 0), hold = Number(inc.qtyHold || 0);
      const pending = Math.max(0, Number(inc.qty || 0) - passed - failed - hold);
      return {
        'Date Received': (inc.receivedAt || '').slice(0, 10),
        Material: inc.materialName,
        'Total Qty': inc.qty,
        Unit: inc.unit,
        Supplier: inc.supplier || '',
        Invoice: inc.invoiceNo || '',
        'Received By': inc.receivedByName,
        'QC Status': (inc.qcStatus || 'pending').toUpperCase(),
        'Qty Passed': passed,
        'Qty Rejected': failed,
        'Qty On Hold': hold,
        'Qty Pending': pending,
        'QC By': inc.qcByName || '',
        'QC Date': (inc.qcAt || '').slice(0, 10),
        'QC Notes': inc.qcNotes || '',
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(rows.length ? rows : [{ 'Date Received': '', Material: '', 'Total Qty': '', Unit: '', Supplier: '', Invoice: '', 'Received By': '', 'QC Status': '', 'Qty Passed': '', 'Qty Rejected': '', 'Qty On Hold': '', 'Qty Pending': '', 'QC By': '', 'QC Date': '', 'QC Notes': '' }]),
      'Material Traceability'
    );
    XLSX.writeFile(wb, `material_traceability_report_${fileLabel()}.xlsx`);
  };

  const exportTraceabilityPDF = () => {
    const rows = filteredTraceability.slice().sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1))
      .map(inc => {
        const passed = Number(inc.qtyPassed || 0), failed = Number(inc.qtyFailed || 0), hold = Number(inc.qtyHold || 0);
        const pending = Math.max(0, Number(inc.qty || 0) - passed - failed - hold);
        return [
          (inc.receivedAt || '').slice(0, 10),
          inc.materialName,
          `${Number(inc.qty).toFixed(2)} ${inc.unit}`,
          inc.supplier || '—',
          inc.receivedByName,
          (inc.qcStatus || 'pending').toUpperCase(),
          passed ? `${passed}` : '—',
          failed ? `${failed}` : '—',
          hold ? `${hold}` : '—',
          pending ? `${pending}` : '—',
          inc.qcByName || '—',
          inc.qcNotes || '—',
        ];
      });
    pdfFromTable(
      'Material Traceability Report',
      ['Date Received', 'Material', 'Total Qty', 'Supplier', 'Received By', 'QC Status', 'Passed', 'Rejected', 'Hold', 'Pending', 'QC By', 'QC Notes'],
      rows,
      'material_traceability_report'
    );
  };



  // --- Inventory report (Excel + PDF) — Total Incoming/Consumed are scoped
  // to the selected period via displayedAnalytics; Current Stock is always
  // the live shelf balance, same convention the Reports tab already uses. ---
  const exportInventoryExcel = () => {
    const rows = (displayedAnalytics?.inventoryReport || []).map((r: any) => ({
      Material: r.materialName,
      'ERP Code': materials.find(m => m.id === r.materialId)?.erpCode || '',
      'Total Incoming': Number(r.totalIncoming.toFixed(2)),
      'Total Consumed': Number(r.totalConsumed.toFixed(2)),
      'Current Stock': r.currentStock,
      Unit: r.unit,
      'Per 1 Unit': perUnitText(materials.find(m => m.id === r.materialId)).replace(` per ${r.unit}`, ''),
      'Stock In Other Units': eqFor(r.materialId, Number(r.currentStock)),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Material: '', 'ERP Code': '', 'Total Incoming': '', 'Total Consumed': '', 'Current Stock': '', Unit: '', 'Per 1 Unit': '', 'Stock In Other Units': '' }]), 'Inventory Report');
    XLSX.writeFile(wb, `inventory_report_${fileLabel()}.xlsx`);
  };

  const exportInventoryPDF = () => {
    const rows = (displayedAnalytics?.inventoryReport || []).map((r: any) => [
      r.materialName,
      materials.find(m => m.id === r.materialId)?.erpCode || '—',
      r.totalIncoming.toFixed(2),
      r.totalConsumed.toFixed(2),
      `${r.currentStock} ${r.unit}`,
      eqFor(r.materialId, Number(r.currentStock)) || '—',
    ]);
    pdfFromTable('Inventory Report', ['Material', 'ERP Code', 'Total Incoming', 'Total Consumed', 'Current Stock', 'In Other Units'], rows, 'inventory_report');
  };


  // --- Excel Import/Export ---
  const downloadTemplate = () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      { name: 'Resin (example)', erpCode: 'MZ.SRF.RES.001', category: 'Resin', section: 'lamination', unit: 'kg', currentStock: 500, reorderLevel: 50, supplierName: 'ABC Chemicals', brand: 'Reichhold', location: 'Rack A-1', hsCode: '3907.30', notes: '' },
      { name: 'Fiber Mat (example)', erpCode: 'MZ.SRF.FIB.002', category: 'Fiberglass', section: 'lamination', unit: 'kg', currentStock: 300, reorderLevel: 30, supplierName: 'Global Fiber Co', brand: 'Owens Corning', location: 'Rack A-2', hsCode: '7019.31', notes: '' },
      { name: 'Primer Paint (example)', erpCode: 'MZ.SRF.PRM.003', category: 'Paint', section: 'steel_primer', unit: 'ltr', currentStock: 200, reorderLevel: 20, supplierName: 'Jotun', brand: 'Jotun', location: 'Rack B-1', hsCode: '3208.90', notes: '' },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Materials');
    XLSX.writeFile(wb, 'materials_import_template.xlsx');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: any[] = XLSX.utils.sheet_to_json(ws);
      if (rows.length === 0) { setFlash('Sheet is empty.'); return; }
      const result = await dbBulkImportMaterials(rows, importMode);
      setFlash(`Imported: ${result.added || 0} added, ${result.updated || 0} updated, ${result.skipped || 0} skipped.`);
      setTimeout(() => setFlash(null), 5000);
      loadAll(true);
    } catch (err: any) {
      setError('Failed to parse or import file: ' + err.message);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // --- BOM ---
  const saveBomItem = async () => {
    const mat = materials.find(m => m.id === newBom.materialId);
    if (!newBom.projectName || !newBom.poolType || !mat || !newBom.qtyPerPool) return;
    await dbSaveBomItem({
      projectName: newBom.projectName,
      poolType: newBom.poolType,
      materialId: mat.id,
      materialName: mat.name,
      unit: mat.unit,
      qtyPerPool: String(newBom.qtyPerPool),
    } as any);
    setNewBom(emptyBom);
    loadAll(true);
  };

  const deleteBomItem = async (id: string) => {
    await dbDeleteBomItem(id);
    loadAll(true);
  };

  // --- Requests --- Approval is done ONLY by the manager, from the email link.
  // Store can't approve or reject; it can re-send the email if it got lost.
  const [resendState, setResendState] = useState<Record<string, 'sending' | 'sent' | 'failed'>>({});
  const resendToManager = async (ids: string[], key: string) => {
    setResendState(prev => ({ ...prev, [key]: 'sending' }));
    const ok = await dbResendMaterialRequestEmail(ids).catch(() => false);
    setResendState(prev => ({ ...prev, [key]: ok ? 'sent' : 'failed' }));
  };

  const markPrinted = async (ids: string[]) => {
    await dbMarkMaterialRequestBatchPrinted(ids);
    setPrintBatch(null);
    loadAll(true);
  };

  // Open the delivery form with every qty prefilled to the approved amount;
  // the Store Manager overwrites whatever differs from what he really handed over.
  const openDelivery = (lines: MaterialRequest[]) => {
    const init: Record<string, string> = {};
    for (const it of lines) {
      const approved = Number(it.qtyApproved ?? it.qtyRequested);
      // Lines that will deduct stock start at the smaller of "approved" and "what is
      // actually in store", so the form never opens already asking for stock we don't have.
      const inStore = Math.max(0, Number(materials.find(m => m.id === it.materialId)?.currentStock || 0));
      init[it.id] = String(it.awaitingDelivery ? Math.min(approved, inStore) : approved);
    }
    setDeliveryQty(init);
    setDeliveryNotes('');
    setDeliveryError(null);
    setDeliveryBatch(lines);
  };

  // For lines that will take stock out of the Store: how much of each material is
  // being asked for vs what is actually in store. Stock never goes negative.
  const deliveryShortages = (batch: MaterialRequest[], qtyMap: Record<string, string>) => {
    const need: Record<string, { name: string; unit: string; qty: number }> = {};
    for (const it of batch) {
      if (!it.awaitingDelivery) continue;
      const q = Number(qtyMap[it.id]);
      if (!Number.isFinite(q) || q <= 0) continue;
      const e = need[it.materialId] || { name: it.materialName, unit: it.unit, qty: 0 };
      e.qty += q; need[it.materialId] = e;
    }
    return Object.entries(need).flatMap(([materialId, n]) => {
      const available = Math.max(0, Number(materials.find(m => m.id === materialId)?.currentStock || 0));
      return n.qty > available + 1e-9 ? [{ materialId, name: n.name, unit: n.unit, available, needed: n.qty }] : [];
    });
  };

  const submitDelivery = async () => {
    if (!deliveryBatch) return;
    const lines = deliveryBatch.map(it => ({ id: it.id, qtyDelivered: Number(deliveryQty[it.id]) }));
    for (const it of deliveryBatch) {
      const q = Number(deliveryQty[it.id]);
      const approved = Number(it.qtyApproved ?? it.qtyRequested);
      if (deliveryQty[it.id] === '' || !Number.isFinite(q) || q < 0) { setDeliveryError(`Enter a valid quantity for ${it.materialName}.`); return; }
      if (q > approved) { setDeliveryError(`${it.materialName}: cannot deliver more than the approved ${approved} ${it.unit}.`); return; }
    }
    const shortages = deliveryShortages(deliveryBatch, deliveryQty);
    if (shortages.length > 0) { setDeliveryError(shortages.map(shortageText).join('\n')); return; }
    if (lines.every(l => l.qtyDelivered <= 0)) {
      setDeliveryError('Nothing is being delivered. If the material is not in stock, close this window and confirm once it arrives.');
      return;
    }
    setDeliverySaving(true);
    setDeliveryError(null);
    try {
      const done = await dbConfirmMaterialDeliveryBatch(lines, currentUserName, deliveryNotes.trim() || undefined);
      setDeliveryBatch(null);
      setDeliveryDone({ doNumber: done.doNumber, items: done.items });
      loadAll(true);
    } catch (e: any) {
      setDeliveryError(e?.message || 'Could not confirm delivery.');
    } finally {
      setDeliverySaving(false);
    }
  };

  // --- Incoming ---
  const saveIncoming = async () => {
    if (!newIncoming.materialId || !newIncoming.qty || incomingSaving) return;
    if (isFutureDay(newIncoming.receivedDate)) { alert('The received date cannot be in the future.'); return; }
    const sup = suppliers.find(sp => normName(sp.name) === normName(newIncoming.supplier));
    if (sup?.status === 'blocked') {
      alert(`${sup.name} is BLOCKED in the supplier list, so material can't be received from them. Change their status under Suppliers first if this is correct.`);
      return;
    }
    if (sup?.status === 'on_hold' && !window.confirm(`${sup.name} is ON HOLD. Receive this material anyway?`)) return;

    // Check every picked file BEFORE creating the receipt, so a bad file
    // can't leave a half-finished GRN behind.
    const picked = [
      ...incomingFiles.do.map(f => ({ f, kind: 'do' as GrnDocKind })),
      ...incomingFiles.invoice.map(f => ({ f, kind: 'invoice' as GrnDocKind })),
    ];
    for (const { f } of picked) {
      const bad = validateGrnFile(f);
      if (bad) { alert(bad); return; }
    }

    setIncomingSaving(true);
    try {
      const created: any = await dbCreateIncomingMaterial({
        materialId: newIncoming.materialId,
        materialName: '',
        unit: '',
        qty: Number(newIncoming.qty),
        supplier: newIncoming.supplier || null,
        invoiceNo: newIncoming.invoiceNo || null,
        doNo: newIncoming.doNo || null,
        notes: newIncoming.notes || null,
        receivedByName: currentUserName,
        receivedAt: receivedAtFromDate(newIncoming.receivedDate),
      } as any);

      const newId: string | undefined = created?.item?.id;
      if (picked.length && newId) {
        try {
          const uploaded: GrnAttachment[] = [];
          for (const { f, kind } of picked) uploaded.push(await uploadGrnFile(f, newId, kind, currentUserName));
          await dbUpdateIncomingMaterialDocs(newId, { addAttachments: uploaded });
        } catch (e: any) {
          alert(`The receipt was saved, but the file upload failed: ${e?.message || e}\n\nOpen the receipt in the table below and use "+ DO" / "+ Invoice" to attach the files again.`);
        }
      } else if (picked.length) {
        alert('The receipt was saved, but its ID was not returned, so the files were not attached. Use "+ DO" / "+ Invoice" on the receipt in the table below.');
      }
      setNewIncoming(emptyIncoming);
      setIncomingFiles({ do: [], invoice: [] });
      loadAll(true);
    } finally {
      setIncomingSaving(false);
    }
  };

  // Add files to a receipt that already exists (late DO, photo of the invoice…).
  const addDocsToReceipt = async (inc: IncomingMaterial, kind: GrnDocKind, files: FileList | null) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    for (const f of list) {
      const bad = validateGrnFile(f);
      if (bad) { alert(bad); return; }
    }
    setDocBusyId(inc.id);
    try {
      const uploaded: GrnAttachment[] = [];
      for (const f of list) uploaded.push(await uploadGrnFile(f, inc.id, kind, currentUserName));
      await dbUpdateIncomingMaterialDocs(inc.id, { addAttachments: uploaded });
      loadAll(true);
    } catch (e: any) {
      alert(`Upload failed: ${e?.message || e}`);
    } finally {
      setDocBusyId(null);
    }
  };

  const removeReceiptDoc = async (inc: IncomingMaterial, att: GrnAttachment) => {
    if (!window.confirm(`Remove ${KIND_LABEL[att.kind]} file "${att.name}" from this receipt?`)) return;
    setDocBusyId(inc.id);
    try {
      await dbUpdateIncomingMaterialDocs(inc.id, { removeAttachmentIds: [att.id] });
      await deleteGrnFile(att);
      loadAll(true);
    } catch (e: any) {
      alert(`Could not remove the file: ${e?.message || e}`);
    } finally {
      setDocBusyId(null);
    }
  };

  const editReceiptNumber = async (inc: IncomingMaterial, field: 'doNo' | 'invoiceNo') => {
    const label = field === 'doNo' ? 'Supplier DO number' : 'Invoice number';
    const v = window.prompt(label, (inc[field] as string) || '');
    if (v === null) return;
    await dbUpdateIncomingMaterialDocs(inc.id, { [field]: v.trim() || null });
    loadAll(true);
  };

  const statusPill = (status: string) => {
    const map: Record<string, string> = {
      PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
      APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
      PRINTED: 'bg-slate-100 text-slate-500 border-slate-300',
      DELIVERED: 'bg-sky-50 text-sky-700 border-sky-200',
    };
    return <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${map[status] || map.PENDING}`}>{status}</span>;
  };

  const qcPill = (status?: string) => {
    const map: Record<string, string> = {
      pending: 'bg-amber-50 text-amber-700 border-amber-200',
      partial: 'bg-sky-50 text-sky-700 border-sky-200',
      passed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      failed: 'bg-rose-50 text-rose-700 border-rose-200',
      hold: 'bg-slate-100 text-slate-700 border-slate-300',
      mixed: 'bg-violet-50 text-violet-700 border-violet-200',
    };
    const s = status || 'pending';
    const label: Record<string, string> = {
      pending: 'Pending QC', partial: 'Partially Decided', passed: 'Passed',
      failed: 'Rejected', hold: 'On Hold', mixed: 'Split Outcome',
    };
    return <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${map[s] || map.pending}`}>{label[s] || s}</span>;
  };

  const sectionLabel = (id?: string | null) => {
    if (!id) return '—';
    return SECTION_DEFINITIONS.find(s => s.id === id)?.name || id;
  };

  const GROUP_LABELS: Record<'mep' | 'civil' | 'other', string> = { mep: 'MEP Materials', civil: 'Civil Materials', other: 'Other Materials' };
  const GROUP_BADGE: Record<'mep' | 'civil' | 'other', string> = {
    mep: 'bg-sky-50 text-sky-700 border-sky-200',
    civil: 'bg-amber-50 text-amber-700 border-amber-200',
    other: 'bg-slate-100 text-slate-500 border-slate-300',
  };
  const materialGroup = (m: Material): 'mep' | 'civil' | 'other' => (m.inventoryGroup as any) || 'other';
  const setMaterialGroup = async (m: Material, group: 'mep' | 'civil' | 'other') => {
    await dbSaveMaterial({ ...m, inventoryGroup: group } as any);
    loadAll(true);
  };

  // Rows shown in the Inventory table (search + section + portal tab applied).
  const sortInventory = (list: Material[]): Material[] => {
    if (!invSort) return list;
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    const dir = invSort.mode === 'za' || invSort.mode === 'low' || invSort.mode === 'ok_first' ? -1 : 1;
    const out = list.slice();
    switch (invSort.key) {
      case 'erp': // blank ERP codes always sink to the bottom
        out.sort((a, b) => {
          const x = String((a as any).erpCode || ''), y = String((b as any).erpCode || '');
          if (!x && !y) return 0; if (!x) return 1; if (!y) return -1;
          return dir * text(x, y);
        }); break;
      case 'name': out.sort((a, b) => dir * text(a.name || '', b.name || '')); break;
      case 'portal': out.sort((a, b) => dir * text(materialGroup(a), materialGroup(b)) || text(a.name || '', b.name || '')); break;
      case 'stock': // 'high' = largest qty first, 'low' = smallest first
        out.sort((a, b) => (invSort.mode === 'high' ? -1 : 1) * (num(a.currentStock) - num(b.currentStock))); break;
      case 'status': {
        const rank = { urgent: 0, reorder: 1, ok: 2 } as const;
        out.sort((a, b) => dir * (rank[getStockStatus(a)] - rank[getStockStatus(b)]) || text(a.name || '', b.name || ''));
        break;
      }
    }
    return out;
  };
  const visibleInventory = sortInventory(filteredMaterials
    .filter(m => sectionFilter === '__blank__' ? !m.section : true)
    .filter(m => invGroupTab === 'all' ? true : invGroupTab === 'key' ? isMaterialCritical(m) : materialGroup(m) === invGroupTab));
  const openMaterial = (m: Material, tab: 'details' | 'stock' | 'units' = 'details') => {
    setDetailTab(tab);
    setDetailOpenCount(c => c + 1);
    setDetailId(m.id);
  };
  const quickAdjustMaterial = quickAdjustId ? (materials.find(m => m.id === quickAdjustId) || null) : null;
  const detailMaterial = detailId ? (materials.find(m => m.id === detailId) || null) : null;
  const detailInv = detailMaterial ? analytics?.inventoryReport?.find((r: any) => r.materialId === detailMaterial.id) : null;

  const deliveryProblems = deliveryBatch ? deliveryShortages(deliveryBatch, deliveryQty).map(shortageText) : [];
  const deliveryTotal = deliveryBatch ? deliveryBatch.reduce((t, it) => t + (Number.isFinite(Number(deliveryQty[it.id])) ? Math.max(0, Number(deliveryQty[it.id])) : 0), 0) : 0;

  // Each of these lists is saved as several small database documents ("small
  // files"), so it can hold many times the old 1 MiB limit. There is still a
  // ceiling (number of small files x 1 MiB), and when a list reaches it saves to
  // that list fail. This warns well before that happens.
  const storageWarnings = useMemo(() => {
    const sizeOf = (list: unknown[]) => { try { return JSON.stringify(list).length; } catch { return 0; } };
    return [
      { key: 'requests', label: 'Material requests', used: sizeOf(requests), count: requests.length, cap: storageCapacityBytes('materialRequests') },
      { key: 'consumption', label: 'Consumption log', used: sizeOf(consumptionLogs), count: consumptionLogs.length, cap: storageCapacityBytes('consumptionLogs') },
      { key: 'incoming', label: 'Goods receipts', used: sizeOf(incoming), count: incoming.length, cap: storageCapacityBytes('incomingMaterials') },
      { key: 'materials', label: 'Inventory items', used: sizeOf(materials), count: materials.length, cap: storageCapacityBytes('materials') },
    ].map(x => ({ ...x, pct: (x.used / x.cap) * 100 })).filter(x => x.pct >= 70);
  }, [requests, consumptionLogs, incoming, materials]);

  return (
    <div className="erp-ui w-full max-w-none mx-auto px-1 sm:px-2 py-4" data-testid="store-module">
      {storageWarnings.length > 0 && (
        <div data-testid="storage-warning" className={`mb-4 rounded-xl border px-4 py-3 text-xs ${storageWarnings.some(w => w.pct >= 90) ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
          <div className="font-black uppercase tracking-wide mb-1 flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" /> Data storage is filling up</div>
          {storageWarnings.map(w => (
            <div key={w.key}>{w.label}: <strong>{w.pct.toFixed(0)}% full</strong> ({w.count.toLocaleString()} records)</div>
          ))}
          <div className="mt-1 opacity-90">At 100% the app can no longer save changes to these records (new requests, deliveries and receipts will fail). Ask your developer to add more storage (more small files) or archive old records before that happens.</div>
        </div>
      )}
      {/* Edit extra units (length / weight per unit) of an existing material */}
      {unitsEdit && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60" onClick={() => setUnitsEdit(null)} data-testid="units-modal">
          <div className="bg-white border border-slate-300 rounded-2xl w-full max-w-xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Units — {unitsEdit.material.name}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Stock is counted in <strong className="text-slate-800">{unitsEdit.material.unit}</strong> ({unitsEdit.material.currentStock} in stock). Tell the Store what one {unitsEdit.material.unit} contains and it will show the totals in meters, kilograms, etc.
                </p>
              </div>
              <button onClick={() => setUnitsEdit(null)} className="text-slate-500 hover:text-slate-900 cursor-pointer"><X className="h-4 w-4" /></button>
            </div>
            <ExtraUnitsEditor
              unit={unitsEdit.material.unit}
              value={unitsEdit.extraUnits}
              onChange={(next) => setUnitsEdit(u => (u ? { ...u, extraUnits: next } : u))}
              previewQty={Number(unitsEdit.material.currentStock) || 0}
              testIdPrefix="edit-extra"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setUnitsEdit(null)} className="px-3 py-2 text-xs font-bold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer">Cancel</button>
              <button onClick={saveExtraUnits} data-testid="units-save" className="px-4 py-2 text-xs font-bold rounded-lg bg-primary-600 hover:bg-primary-700 text-white cursor-pointer">Save units</button>
            </div>
          </div>
        </div>
      )}

      {alertEdit && (
        <StockAlertModal material={alertEdit} onClose={() => setAlertEdit(null)} onSave={saveAlertSettings} />
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-primary-600/20 border border-primary-200 flex items-center justify-center">
            <Boxes className="h-5 w-5 text-primary-700" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Store &amp; BOM Portal</h1>
            <p className="text-xs text-slate-500">Inventory, section-wise materials, GRN, BOM, requests &amp; consumption reports</p>
          </div>
        </div>
        <button onClick={() => loadAll()} data-testid="store-refresh" className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium cursor-pointer">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-3 rounded-lg">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {flash && (
        <div className="mb-4 flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm px-4 py-3 rounded-lg" data-testid="store-flash">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {flash}
        </div>
      )}

      {(tab === 'incoming' || tab === 'reports' || tab === 'inventory' || tab === 'traceability') && (
        <div className="mb-4 flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-3">
          <Clock className="h-3.5 w-3.5 text-slate-500" />
          <span className="text-xs font-bold uppercase text-slate-500">Period:</span>
          {(['today', 'week', 'month', 'custom'] as const).map(p => (
            <button
              key={p}
              onClick={() => applyQuickPeriod(p)}
              data-testid={`period-${p}`}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer border transition-all ${quickPeriod === p ? 'bg-primary-600 border-primary-600 text-white' : 'bg-slate-100 border-slate-300 text-slate-500 hover:text-slate-800'}`}
            >
              {p === 'today' ? 'Daily' : p === 'week' ? 'Weekly' : p === 'month' ? 'Monthly' : 'Custom'}
            </button>
          ))}
          <input type="date" data-testid="date-filter-from" value={fromDate} onChange={e => { setFromDate(e.target.value); setQuickPeriod('custom'); }} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-900" />
          <span className="text-slate-500 text-xs">to</span>
          <input type="date" data-testid="date-filter-to" value={toDate} onChange={e => { setToDate(e.target.value); setQuickPeriod('custom'); }} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-slate-900" />
          {(fromDate || toDate) && (
            <button onClick={() => { setFromDate(''); setToDate(''); setQuickPeriod('custom'); }} className="text-xs text-primary-700 hover:text-primary-700 cursor-pointer font-semibold">Clear</button>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        <button onClick={() => selectTab('key')} data-testid="tab-key" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'key' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Star className="h-4 w-4" /> Key Materials
        </button>
        <button onClick={() => selectTab('inventory')} data-testid="tab-inventory" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'inventory' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Package className="h-4 w-4" /> Inventory
        </button>
        <button onClick={() => selectTab('reorder')} data-testid="tab-reorder" className={`relative flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'reorder' ? 'bg-primary-600 text-white shadow-md' : reorderBadge.total > 0 ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <ShoppingCart className="h-4 w-4" /> Reorder
          {reorderBadge.total > 0 && (
            <span data-testid="reorder-tab-badge" className={`ml-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black flex items-center justify-center ${reorderBadge.urgent > 0 ? 'bg-rose-600 text-white' : 'bg-rose-100 text-rose-800'}`}>{reorderBadge.total}</span>
          )}
        </button>
        <button onClick={() => selectTab('assets')} data-testid="tab-assets" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'assets' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Wrench className="h-4 w-4" /> Company Assets
        </button>
        <button onClick={() => selectTab('incoming')} data-testid="tab-incoming" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'incoming' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Truck className="h-4 w-4" /> Incoming
        </button>
        <button onClick={() => selectTab('quality')} data-testid="tab-quality" className={`relative flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'quality' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <ShieldCheck className="h-4 w-4" /> Quality Status
          {pendingQcCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-950 text-[10px] font-black rounded-full h-4 min-w-[16px] px-1 flex items-center justify-center">{pendingQcCount}</span>
          )}
        </button>
        <button onClick={() => selectTab('traceability')} data-testid="tab-traceability" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'traceability' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Search className="h-4 w-4" /> Material Traceability
        </button>
        <button onClick={() => selectTab('bom')} data-testid="tab-bom" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'bom' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <ListChecks className="h-4 w-4" /> Bill of Materials
        </button>
        <button onClick={() => selectTab('requests')} data-testid="tab-requests" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'requests' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <ClipboardCheck className="h-4 w-4" /> Requests
          {pendingApprovalCount > 0 && <span className="ml-1 bg-amber-500 text-slate-950 rounded-full px-1.5 text-[10px]">{pendingApprovalCount}</span>}
          {pendingPrintCount > 0 && <span className="ml-1 bg-emerald-500 text-slate-950 rounded-full px-1.5 text-[10px]">{pendingPrintCount} print</span>}
        </button>
        <button onClick={() => selectTab('reports')} data-testid="tab-reports" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'reports' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <BarChart3 className="h-4 w-4" /> Consumption Reports
        </button>
        <button onClick={() => selectTab('ledger')} data-testid="tab-ledger" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'ledger' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <BookOpen className="h-4 w-4" /> Inventory Ledger
        </button>
        <button onClick={() => selectTab('suppliers')} data-testid="tab-suppliers" className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${tab === 'suppliers' ? 'bg-primary-600 text-white shadow-md' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>
          <Building2 className="h-4 w-4" /> Suppliers
        </button>
      </div>

      <React.Fragment key={tabResetKey}>
      {/* ---------- INVENTORY TAB ----------
          Row 1: portal tabs (left) + Excel / PDF export (far right)
          Row 2: search + section filter + Import menu + Add Material
          Table: one clean row per material. Click a row → MaterialDetailPanel
          (edit details, adjust stock, alerts, units, ledger, move to assets, delete). */}
      {tab === 'inventory' && (
        <div>
          {/* Row 1 — portal tabs + export on the far right */}
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {(['all', 'mep', 'civil', 'other'] as const).map(g => {
              const count = g === 'all' ? materials.length : materials.filter(m => materialGroup(m) === g).length;
              return (
                <button
                  key={g}
                  onClick={() => setInvGroupTab(g)}
                  data-testid={`inv-group-${g}`}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition-all ${invGroupTab === g ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'}`}
                >
                  {g === 'all' ? 'All Materials' : GROUP_LABELS[g]} <span className="opacity-70">({count})</span>
                </button>
              );
            })}
            <span className="w-px h-5 bg-slate-200 mx-1" aria-hidden="true" />
            <button
              onClick={() => setInvGroupTab(prev => (prev === 'key' ? 'all' : 'key'))}
              data-testid="inv-group-key"
              title="Show only materials starred as Key Materials"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition-all ${
                invGroupTab === 'key'
                  ? 'bg-amber-500 border-amber-500 text-slate-900'
                  : 'bg-white border-amber-200 text-amber-700 hover:border-amber-300'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${invGroupTab === 'key' ? 'fill-slate-900' : 'fill-amber-400'}`} />
              Key Materials <span className="opacity-70">({materials.filter(isMaterialCritical).length})</span>
            </button>

            {/* Export — Total Incoming/Consumed follow the period bar above; Current Stock is always the live balance */}
            <div className="ml-auto flex items-center gap-2">
              <button onClick={exportInventoryExcel} data-testid="export-inventory-excel" title="Export inventory report to Excel" className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer">
                <Download className="h-3.5 w-3.5" /> Excel
              </button>
              <button onClick={exportInventoryPDF} data-testid="export-inventory-pdf" title="Export inventory report to PDF" className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer">
                <FileText className="h-3.5 w-3.5" /> PDF
              </button>
            </div>
          </div>

          {/* Row 2 — search (where the export strip used to be) + section filter + import + add */}
          <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search name, ERP code, brand, supplier, location…"
                value={inventorySearch}
                onChange={e => setInventorySearch(e.target.value)}
                data-testid="inventory-search"
                className="w-full bg-slate-100 border border-slate-300 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-900"
              />
            </div>
            <select value={sectionFilter} onChange={e => setSectionFilter(e.target.value)} data-testid="section-filter" title="Filter by section" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
              <option value="">All sections</option>
              {SECTION_DEFINITIONS.map(s => <option key={s.id as string} value={s.id as string}>{s.name}</option>)}
              <option value="__blank__">Unassigned</option>
            </select>

            {/* Excel import tools, tucked into one menu */}
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleFileUpload} className="hidden" data-testid="excel-upload-input" />
            <div className="relative">
              <button onClick={() => setShowImportMenu(v => !v)} data-testid="excel-menu-btn" className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold cursor-pointer">
                <FileSpreadsheet className="h-3.5 w-3.5" /> Import <ChevronDown className="h-3 w-3" />
              </button>
              {showImportMenu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowImportMenu(false)} />
                  <div className="absolute right-0 top-full mt-1 z-20 w-72 bg-white border border-slate-300 rounded-xl shadow-xl p-3 space-y-2">
                    <div className="text-[10px] font-black uppercase text-slate-500">Excel import</div>
                    <button onClick={() => { downloadTemplate(); setShowImportMenu(false); }} data-testid="excel-template-btn" className="w-full flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold cursor-pointer">
                      <Download className="h-3.5 w-3.5" /> Download Template
                    </button>
                    <select value={importMode} onChange={e => setImportMode(e.target.value as any)} data-testid="excel-import-mode" className="w-full bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
                      <option value="both">Add new + update existing</option>
                      <option value="add">Only add new</option>
                      <option value="update">Only update existing stock</option>
                    </select>
                    <button onClick={() => { setShowImportMenu(false); fileInputRef.current?.click(); }} data-testid="excel-upload-btn" className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer">
                      <Upload className="h-3.5 w-3.5" /> Upload Excel to Update Inventory
                    </button>
                  </div>
                </>
              )}
            </div>

            <button onClick={() => setShowAddMaterial(true)} data-testid="open-add-material" className="flex items-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <Plus className="h-3.5 w-3.5" /> Add Material
            </button>
          </div>

          {/* Inventory table — click a row to open the material panel */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
            <table className="w-full min-w-[640px] text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-100 text-slate-500 uppercase text-[10px]">
                  <th className="px-2 py-2 w-8" title="Key material"></th>
                  <th className="text-left px-1 py-1"><SortHeader label="ERP Code" testId="sort-erp" active={invSort?.key === 'erp' ? invSort.mode : null} onPick={m => setInvSort(m ? { key: 'erp', mode: m } : null)} options={[{ id: 'az', label: 'A → Z' }, { id: 'za', label: 'Z → A' }]} /></th>
                  <th className="text-left px-1 py-1"><SortHeader label="Material" testId="sort-name" active={invSort?.key === 'name' ? invSort.mode : null} onPick={m => setInvSort(m ? { key: 'name', mode: m } : null)} options={[{ id: 'az', label: 'By name: A → Z' }, { id: 'za', label: 'By name: Z → A' }]} /></th>
                  <th className="text-left px-1 py-1"><SortHeader label="Portal" testId="sort-portal" active={invSort?.key === 'portal' ? invSort.mode : null} onPick={m => setInvSort(m ? { key: 'portal', mode: m } : null)} options={[{ id: 'az', label: 'A → Z' }, { id: 'za', label: 'Z → A' }]} /></th>
                  <th className="text-right px-1 py-1"><SortHeader label="Current Stock" align="right" testId="sort-stock" active={invSort?.key === 'stock' ? invSort.mode : null} onPick={m => setInvSort(m ? { key: 'stock', mode: m } : null)} options={[{ id: 'high', label: 'By qty: High → Low' }, { id: 'low', label: 'By qty: Low → High' }]} /></th>
                  <th className="text-center px-1 py-1"><SortHeader label="Status" align="center" testId="sort-status" active={invSort?.key === 'status' ? invSort.mode : null} onPick={m => setInvSort(m ? { key: 'status', mode: m } : null)} options={[{ id: 'urgent_first', label: 'Urgent first' }, { id: 'ok_first', label: 'OK first' }]} /></th>
                  <th className="px-2 py-2 w-8 text-center" title="Adjust stock">Adjust</th>
                  <th className="px-2 py-2 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {visibleInventory.map(m => {
                  const grp = materialGroup(m);
                  const stockStatus = getStockStatus(m);
                  return (
                    <tr
                      key={m.id}
                      data-testid={`mat-row-${m.id}`}
                      data-stock-status={stockStatus}
                      onClick={() => openMaterial(m)}
                      title="Click to open — edit details, adjust stock, ledger and more"
                      className={`border-t border-slate-200 cursor-pointer hover:bg-slate-50 ${STATUS_ROW_CLASS[stockStatus]}`}
                    >
                      <td className="px-2 py-2.5 text-center" onClick={e => e.stopPropagation()}>
                        <button onClick={() => toggleCritical(m)} title={isMaterialCritical(m) ? 'Marked as Key Material — click to unmark' : 'Click to mark as Key Material'} className="cursor-pointer">
                          <Star className={`h-3.5 w-3.5 ${isMaterialCritical(m) ? 'text-amber-700 fill-amber-400' : 'text-slate-400'}`} />
                        </button>
                      </td>
                      <td className="px-2 py-2.5 text-slate-500 font-mono whitespace-nowrap">{(m as any).erpCode || '—'}</td>
                      <td className="px-2 py-2.5 min-w-[180px] max-w-[420px]">
                        <div data-testid={`ledger-open-${m.id}`} className="text-slate-800 font-semibold break-words">{m.name}</div>
                        {m.notes && <div className="text-[11px] text-slate-500 font-normal truncate">{m.notes}</div>}
                      </td>
                      <td className="px-2 py-2.5">
                        <span data-testid={`mat-group-${m.id}`} className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${GROUP_BADGE[grp]}`}>{grp}</span>
                      </td>
                      <td className={`px-2 py-2.5 text-right font-mono ${stockStatus === 'urgent' ? 'text-rose-700 font-black' : stockStatus === 'reorder' ? 'text-rose-700 font-bold' : 'text-slate-800'}`}>
                        {Number(m.currentStock) > 0
                          ? <>{m.currentStock} {m.unit}</>
                          : <span className="text-rose-700 font-bold font-sans" data-testid={`mat-notinstock-${m.id}`}>Not in stock{Number(m.currentStock) < 0 && <span className="block text-[10px] font-normal text-rose-300/80">(recorded as {m.currentStock} — open and correct with Adjust)</span>}</span>}
                        {equivalentsText(m, m.currentStock) && (
                          <div className="text-[10px] font-mono text-emerald-700/80 font-normal" data-testid={`mat-equiv-${m.id}`}>= {equivalentsText(m, m.currentStock)}</div>
                        )}
                        {perUnitText(m) && <div className="text-[10px] text-slate-500 font-normal">1 {m.unit} = {perUnitText(m).replace(` per ${m.unit}`, '')}</div>}
                      </td>
                      <td className="px-2 py-2.5 text-center" data-testid={`mat-status-${m.id}`}><StockStatusBadge status={stockStatus} /></td>
                      <td className="px-2 py-2.5 text-center" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => setQuickAdjustId(m.id)}
                          data-testid={`adjust-${m.id}`}
                          title="Adjust stock"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 border border-transparent hover:border-emerald-200 cursor-pointer"
                        >
                          <ArrowUpDown className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      <td className="px-2 py-2.5 text-slate-400"><ChevronRight className="h-4 w-4" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {visibleInventory.length === 0 && (
              <div className="text-center text-slate-500 text-sm py-10">
                {inventorySearch ? `No materials match "${inventorySearch}".` : `No ${invGroupTab === 'all' ? '' : invGroupTab === 'key' ? 'Key ' : GROUP_LABELS[invGroupTab] + ' '}materials found. Use “Add Material” or Import from Excel.`}
              </div>
            )}
          </div>

          {/* ---------- ADD MATERIAL MODAL ---------- */}
          {showAddMaterial && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60" onClick={() => setShowAddMaterial(false)} data-testid="add-material-modal">
              <div className="bg-white border border-slate-300 rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto p-5 space-y-4" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-slate-900">Add material</h3>
                  <button onClick={() => setShowAddMaterial(false)} className="text-slate-500 hover:text-slate-900 cursor-pointer"><X className="h-4 w-4" /></button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
                  <input placeholder="Material name *" data-testid="new-mat-name" value={newMaterial.name} onChange={e => setNewMaterial((p: any) => ({ ...p, name: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900 md:col-span-3" />
                  <select value={newMaterial.section} onChange={e => setNewMaterial((p: any) => ({ ...p, section: e.target.value }))} data-testid="new-mat-section" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
                    <option value="">Section…</option>
                    {SECTION_DEFINITIONS.map(s => <option key={s.id as string} value={s.id as string}>{s.name}</option>)}
                  </select>
                  <select value={newMaterial.inventoryGroup} onChange={e => setNewMaterial((p: any) => ({ ...p, inventoryGroup: e.target.value }))} data-testid="new-mat-group" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
                    <option value="mep">MEP Material</option>
                    <option value="civil">Civil Material</option>
                    <option value="other">Other Material</option>
                  </select>
                  <input placeholder="Category" value={newMaterial.category} onChange={e => setNewMaterial((p: any) => ({ ...p, category: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />

                  <textarea placeholder="Description (size, grade, specification…)" rows={2} data-testid="new-mat-notes" value={newMaterial.notes} onChange={e => setNewMaterial((p: any) => ({ ...p, notes: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900 md:col-span-6 resize-y" />

                  <input placeholder="Unit (kg/ltr/pcs) *" data-testid="new-mat-unit" value={newMaterial.unit} onChange={e => setNewMaterial((p: any) => ({ ...p, unit: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input type="number" placeholder="Opening stock" data-testid="new-mat-stock" value={newMaterial.currentStock} onChange={e => setNewMaterial((p: any) => ({ ...p, currentStock: Number(e.target.value) }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input placeholder="ERP Code" data-testid="new-mat-erpcode" value={newMaterial.erpCode} onChange={e => setNewMaterial((p: any) => ({ ...p, erpCode: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input placeholder="HS Code" data-testid="new-mat-hscode" value={newMaterial.hsCode} onChange={e => setNewMaterial((p: any) => ({ ...p, hsCode: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input placeholder="Brand" data-testid="new-mat-brand" value={newMaterial.brand} onChange={e => setNewMaterial((p: any) => ({ ...p, brand: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input placeholder="Location (Rack/Bin)" data-testid="new-mat-location" value={newMaterial.location} onChange={e => setNewMaterial((p: any) => ({ ...p, location: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />

                  <input placeholder="Supplier name" list="supplier-options" data-testid="new-mat-supplier" value={newMaterial.supplierName} onChange={e => setNewMaterial((p: any) => ({ ...p, supplierName: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900 md:col-span-2" />
                  <input type="number" min={0} placeholder="Reorder level" title="Highlighted red and e-mailed when stock is at or below this" data-testid="new-mat-reorder" value={newMaterial.reorderLevel || ''} onChange={e => setNewMaterial((p: any) => ({ ...p, reorderLevel: Number(e.target.value) }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <input type="number" min={0} placeholder="Urgent level" title="Urgent alert when stock is at or below this (must be ≤ reorder level)" data-testid="new-mat-urgent" value={newMaterial.urgentLevel || ''} onChange={e => setNewMaterial((p: any) => ({ ...p, urgentLevel: Number(e.target.value) }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
                  <label className="flex items-center gap-1.5 px-2 py-2 text-xs text-slate-700 cursor-pointer" title="Force this into the Key Materials dashboard regardless of name/category">
                    <input type="checkbox" checked={!!newMaterial.isCritical} onChange={e => setNewMaterial((p: any) => ({ ...p, isCritical: e.target.checked }))} className="accent-orange-500" />
                    Critical
                  </label>
                  <label className="flex items-center gap-1.5 px-2 py-2 text-xs text-slate-700 cursor-pointer" title="E-mail me when this material reaches its reorder / urgent level">
                    <input type="checkbox" checked={newMaterial.alertsEnabled !== false} onChange={e => setNewMaterial((p: any) => ({ ...p, alertsEnabled: e.target.checked }))} className="accent-emerald-500" />
                    Follow stock
                  </label>
                </div>
                <div className="border-t border-slate-200 pt-3">
                  <ExtraUnitsEditor
                    unit={newMaterial.unit}
                    value={newMaterial.extraUnits || []}
                    onChange={(next) => setNewMaterial((p: any) => ({ ...p, extraUnits: next }))}
                    previewQty={Number(newMaterial.currentStock) || 0}
                    testIdPrefix="new-mat-extra"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowAddMaterial(false)} className="px-3 py-2 text-xs font-bold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer">Cancel</button>
                  <button
                    onClick={async () => { if (await saveMaterial()) setShowAddMaterial(false); }}
                    data-testid="new-mat-save"
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-primary-600 hover:bg-primary-700 text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Material
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---------- REORDER TAB (everything at/below its reorder or urgent level) ---------- */}
      {tab === 'reorder' && (
        <ReorderPage materials={materials} onOpenMaterial={openMaterial} onQuickAdjust={(m) => setQuickAdjustId(m.id)} onToggleFollow={toggleFollow} />
      )}

      {/* ---------- COMPANY ASSETS TAB (tools, equipment — not consumed, just tracked: name, tag number, who has it, value) ---------- */}
      {tab === 'assets' && (
        <div>
          {/* Add asset form */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 mb-5 grid grid-cols-1 md:grid-cols-7 gap-2">
            <input placeholder="Asset name" data-testid="new-asset-name" value={newAsset.name} onChange={e => setNewAsset((p: any) => ({ ...p, name: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900 md:col-span-2" />
            <input placeholder="Asset number / tag" data-testid="new-asset-number" value={newAsset.assetNumber} onChange={e => setNewAsset((p: any) => ({ ...p, assetNumber: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <input placeholder="ERP No" data-testid="new-asset-erpno" value={newAsset.erpNo} onChange={e => setNewAsset((p: any) => ({ ...p, erpNo: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <input placeholder="Issued to (optional)" data-testid="new-asset-issuedto" value={newAsset.issuedTo} onChange={e => setNewAsset((p: any) => ({ ...p, issuedTo: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <input type="number" placeholder="Value (AED)" data-testid="new-asset-value" value={newAsset.value} onChange={e => setNewAsset((p: any) => ({ ...p, value: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <button onClick={saveAsset} data-testid="new-asset-save" className="flex items-center justify-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-xs font-bold cursor-pointer"><Plus className="h-3.5 w-3.5" /> Add Asset</button>
            <input placeholder="Notes (optional)" data-testid="new-asset-notes" value={newAsset.notes} onChange={e => setNewAsset((p: any) => ({ ...p, notes: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900 md:col-span-7" />
          </div>

          <div className="relative mb-3 max-w-md">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              placeholder="Search assets — name, asset number, ERP No, or who it's issued to…"
              data-testid="asset-search"
              value={assetSearch}
              onChange={e => setAssetSearch(e.target.value)}
              className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="px-4 py-2 font-semibold">Asset Name</th>
                  <th className="px-4 py-2 font-semibold">Asset Number</th>
                  <th className="px-4 py-2 font-semibold">ERP No</th>
                  <th className="px-4 py-2 font-semibold">Issued To</th>
                  <th className="px-4 py-2 font-semibold text-right">Value (AED)</th>
                  <th className="px-4 py-2 font-semibold">Notes</th>
                  <th className="px-4 py-2 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAssets.map(a => (
                  <tr key={a.id} className="border-b border-slate-200 hover:bg-slate-50">
                    <td className="px-4 py-2 text-slate-800 font-semibold">{a.name}</td>
                    <td className="px-4 py-2 text-slate-500 font-mono">{a.assetNumber}</td>
                    <td className="px-4 py-2 text-slate-500 font-mono">{a.erpNo || '—'}</td>
                    <td className="px-4 py-2">
                      <button onClick={() => setAssetIssuedTo(a)} data-testid={`asset-issuedto-${a.id}`} className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${a.issuedTo ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-100 text-slate-500 border-slate-300'}`}>
                        {a.issuedTo || 'In store'}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-right text-slate-700 font-mono">{a.value != null ? Number(a.value).toLocaleString() : '—'}</td>
                    <td className="px-4 py-2 text-slate-500">{a.notes || '—'}</td>
                    <td className="px-4 py-2 text-right">
                      <button onClick={() => deleteAsset(a.id)} data-testid={`asset-delete-${a.id}`} className="text-rose-700 hover:text-rose-700 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredAssets.length === 0 && (
              <div className="text-center text-slate-500 text-sm py-10">
                {assetSearch ? `No assets match "${assetSearch}".` : 'No company assets yet. Add one above.'}
              </div>
            )}
          </div>
        </div>
      )}


      {tab === 'key' && (
        <KeyMaterialsDashboard materials={materials} analytics={analytics} onToggleCritical={toggleCritical} />
      )}

      {/* ---------- INCOMING TAB ---------- */}
      {tab === 'incoming' && (
        <div>
          <PoReceivePanel pos={purchaseOrders} incoming={incoming} suppliers={suppliers} currentUserName={currentUserName} onReceived={() => loadAll(true)} />
          <div className="bg-white border border-slate-200 rounded-xl p-4 mb-5 grid grid-cols-1 md:grid-cols-6 gap-2">
            <MaterialPicker materials={materials} value={newIncoming.materialId} onChange={id => setNewIncoming((p: any) => ({ ...p, materialId: id }))} testId="new-incoming-material" className="md:col-span-2" />
            <input type="number" step="any" placeholder="Qty" data-testid="new-incoming-qty" value={newIncoming.qty} onChange={e => setNewIncoming((p: any) => ({ ...p, qty: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <input placeholder="Supplier" list="supplier-options" data-testid="new-incoming-supplier" value={newIncoming.supplier} onChange={e => setNewIncoming((p: any) => ({ ...p, supplier: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <input placeholder="Invoice #" value={newIncoming.invoiceNo} onChange={e => setNewIncoming((p: any) => ({ ...p, invoiceNo: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <button onClick={saveIncoming} disabled={incomingSaving} data-testid="new-incoming-save" className="flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-wait text-white rounded-lg text-xs font-bold cursor-pointer">
              {incomingSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} {incomingSaving ? 'Saving…' : 'Send to Quality'}
            </button>
            {/* second row: supplier DO number + scans of the supplier's DO and invoice */}
            <div className="md:col-span-6 grid grid-cols-1 md:grid-cols-5 gap-2 items-start">
              <label className="flex flex-col gap-0.5 text-[10px] font-bold uppercase text-slate-500">Date received
                <input type="date" data-testid="new-incoming-date" value={newIncoming.receivedDate || todayLocal()} max={todayLocal()} onChange={e => setNewIncoming((p: any) => ({ ...p, receivedDate: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs font-normal normal-case text-slate-900" />
              </label>
              <input placeholder="Supplier DO #" data-testid="new-incoming-do" value={newIncoming.doNo} onChange={e => setNewIncoming((p: any) => ({ ...p, doNo: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
              {([['do', 'Attach DO (photo / PDF)'], ['invoice', 'Attach invoice (photo / PDF)']] as const).map(([kind, label]) => (
                <div key={kind} className="min-w-0">
                  <label className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-dashed border-slate-400 text-slate-700 rounded-lg text-xs font-bold cursor-pointer">
                    <Paperclip className="h-3.5 w-3.5" /> {label}
                    <input
                      type="file" multiple accept={GRN_ACCEPT} className="hidden" data-testid={`new-incoming-file-${kind}`}
                      onChange={e => {
                        const picked = Array.from(e.target.files || []);
                        e.target.value = '';
                        if (picked.length) setIncomingFiles(p => ({ ...p, [kind]: [...p[kind], ...picked] }));
                      }}
                    />
                  </label>
                  {incomingFiles[kind].map((f, idx) => (
                    <div key={`${f.name}-${idx}`} className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-600">
                      <span className="truncate">{f.name}</span>
                      <button onClick={() => setIncomingFiles(p => ({ ...p, [kind]: p[kind].filter((_, i) => i !== idx) }))} className="text-slate-400 hover:text-rose-600 cursor-pointer"><X className="h-3 w-3" /></button>
                    </div>
                  ))}
                </div>
              ))}
              <div className="text-[10px] text-slate-500 self-center">PDF or photo, up to 10&nbsp;MB each. You can also add files later from the table below.</div>
            </div>
          </div>
          {newIncoming.materialId && Number(newIncoming.qty) > 0 && eqFor(newIncoming.materialId, Number(newIncoming.qty)) && (
            <div className="mb-3 text-xs font-mono text-emerald-700" data-testid="new-incoming-equiv">
              {Number(newIncoming.qty)} {materials.find(m => m.id === newIncoming.materialId)?.unit} = {eqFor(newIncoming.materialId, Number(newIncoming.qty))}
            </div>
          )}
          <div className="mb-4 text-[11px] text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-amber-700" /> New receipts go to <span className="text-amber-700 font-bold">Quality Check</span> first and only join Inventory stock once an inspector passes them.
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 flex flex-wrap items-center gap-2">
            <div className="text-xs font-bold uppercase text-slate-500 mr-1 flex items-center gap-1.5"><FileDown className="h-3.5 w-3.5" /> Export:</div>
            <button onClick={exportIncomingExcel} data-testid="export-incoming-excel" className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <Download className="h-3.5 w-3.5" /> Excel
            </button>
            <button onClick={exportIncomingPDF} data-testid="export-incoming-pdf" className="flex items-center gap-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <FileText className="h-3.5 w-3.5" /> PDF
            </button>
            <div className="text-[10px] text-slate-500 ml-1">Uses the period set above (or all-time if none selected).</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
            <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase text-slate-500">Recent GRN (Goods Received)</span>
              <div className="relative w-56 max-w-full">
                <Search className="h-3 w-3 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input value={incomingSearch} onChange={e => setIncomingSearch(e.target.value)} placeholder="Search material, supplier, invoice…" data-testid="incoming-search" className="w-full bg-slate-100 border border-slate-300 rounded-lg pl-7 pr-2 py-1.5 text-[11px] text-slate-900 font-normal normal-case" />
              </div>
            </div>
            <table className="w-full min-w-[1000px] text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-50 text-slate-500 uppercase text-[10px] font-semibold">
                  <th className="text-left px-4 py-2">Date</th>
                  <th className="text-left px-4 py-2">Material</th>
                  <th className="text-right px-4 py-2">Qty</th>
                  <th className="text-left px-4 py-2">Supplier</th>
                  <th className="text-left px-4 py-2">Invoice</th>
                  <th className="text-left px-4 py-2">Supplier DO</th>
                  <th className="text-left px-4 py-2">Documents</th>
                  <th className="text-left px-4 py-2">Received By</th>
                  <th className="text-left px-4 py-2">QC Status</th>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {filteredIncoming.filter(inc => {
                  const q = incomingSearch.trim().toLowerCase();
                  return !q || `${inc.materialName} ${inc.supplier || ''} ${inc.invoiceNo || ''} ${inc.doNo || ''}`.toLowerCase().includes(q);
                }).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map(inc => (
                  <tr key={inc.id} className="border-t border-slate-200">
                    <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                    <td className="px-4 py-2 text-right text-emerald-700 font-mono">+{Number(inc.qty)} {inc.unit}{eqFor(inc.materialId, Number(inc.qty)) && <div className="text-[10px] text-emerald-700/70">= {eqFor(inc.materialId, Number(inc.qty))}</div>}</td>
                    <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}{inc.poNo && <div className="text-[10px] font-mono font-bold text-primary-700" title="Received against this purchase order">{inc.poNo}</div>}</td>
                    <td className="px-4 py-2 text-slate-500">
                      <button onClick={() => editReceiptNumber(inc, 'invoiceNo')} title="Click to edit invoice number" className="font-mono hover:text-primary-700 hover:underline decoration-dotted underline-offset-2 cursor-pointer">{inc.invoiceNo || '—'}</button>
                    </td>
                    <td className="px-4 py-2 text-slate-500">
                      <button onClick={() => editReceiptNumber(inc, 'doNo')} title="Click to edit supplier DO number" data-testid={`grn-do-${inc.id}`} className="font-mono hover:text-primary-700 hover:underline decoration-dotted underline-offset-2 cursor-pointer">{inc.doNo || '—'}</button>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(inc.attachments || []).map(a => (
                          <span key={a.id} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-[10px] font-bold text-sky-700">
                            <a href={a.url} target="_blank" rel="noopener noreferrer" title={a.name} className="hover:underline">{KIND_LABEL[a.kind]}</a>
                            <button onClick={() => removeReceiptDoc(inc, a)} title="Remove file" className="text-sky-400 hover:text-rose-600 cursor-pointer"><X className="h-3 w-3" /></button>
                          </span>
                        ))}
                        {docBusyId === inc.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
                        ) : (
                          (['do', 'invoice'] as const).map(kind => (
                            <label key={kind} data-testid={`grn-add-${kind}-${inc.id}`} className="px-1.5 py-0.5 rounded-md border border-dashed border-slate-300 text-[10px] font-bold text-slate-500 hover:text-primary-700 hover:border-primary-400 cursor-pointer">
                              + {KIND_LABEL[kind]}
                              <input type="file" multiple accept={GRN_ACCEPT} className="hidden" onChange={e => { const f = e.target.files; addDocsToReceipt(inc, kind, f); e.target.value = ''; }} />
                            </label>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2 text-slate-500">{inc.receivedByName}</td>
                    <td className="px-4 py-2">{qcPill(inc.qcStatus)}</td>
                    <td className="px-4 py-2 text-right"><button onClick={async () => { if (confirm(inc.qcStatus === 'passed' ? 'Delete this GRN and reverse stock?' : 'Delete this GRN record?')) { try { await dbDeleteIncomingMaterial(inc.id); for (const a of inc.attachments || []) await deleteGrnFile(a); } catch (e: any) { alert(e?.message || 'Could not delete this receipt.'); } loadAll(true); } }} className="text-slate-500 hover:text-rose-700 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button></td>
                  </tr>
                ))}
                {incoming.length === 0 && <tr><td colSpan={10} className="text-center text-slate-500 py-10">No incoming materials logged yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------- QUALITY STATUS TAB (read-only — decisions are made in the Quality Inspector portal) ---------- */}
      {tab === 'quality' && (
        <div className="space-y-6">
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-indigo-700 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-indigo-800">
              Pass/Hold/Reject decisions for incoming material — including splitting one GRN across multiple outcomes (e.g. pass part, reject part) — are made by the <strong>Quality Inspector</strong> from the Quality Control portal, not from Store. This tab is a read-only status view of every GRN awaiting or already through inspection.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-2 border-b border-slate-200 text-xs font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-amber-700" /> Awaiting Inspection ({pendingQcCount})
            </div>
            <table className="w-full min-w-[900px] text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-50 text-slate-500 uppercase text-[10px] font-semibold">
                  <th className="text-left px-4 py-2">Received</th>
                  <th className="text-left px-4 py-2">Material</th>
                  <th className="text-right px-4 py-2">Total Qty</th>
                  <th className="text-left px-4 py-2">Supplier</th>
                  <th className="text-left px-4 py-2">Received By</th>
                  <th className="text-left px-4 py-2">QC Status</th>
                  <th className="text-left px-4 py-2">Split So Far</th>
                </tr>
              </thead>
              <tbody>
                {incoming.filter(i => {
                  const passed = Number(i.qtyPassed || 0), failed = Number(i.qtyFailed || 0), hold = Number(i.qtyHold || 0);
                  const pending = Number(i.qty || 0) - passed - failed - hold;
                  return pending > 0 || hold > 0;
                })
                  .slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
                  .map(inc => {
                    const passed = Number(inc.qtyPassed || 0), failed = Number(inc.qtyFailed || 0), hold = Number(inc.qtyHold || 0);
                    const pending = Number(inc.qty || 0) - passed - failed - hold;
                    return (
                      <tr key={inc.id} className="border-t border-slate-200">
                        <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                        <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                        <td className="px-4 py-2 text-right text-slate-700 font-mono">{Number(inc.qty)} {inc.unit}{eqFor(inc.materialId, Number(inc.qty)) && <div className="text-[10px] text-slate-500">= {eqFor(inc.materialId, Number(inc.qty))}</div>}</td>
                        <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}</td>
                        <td className="px-4 py-2 text-slate-500">{inc.receivedByName}</td>
                        <td className="px-4 py-2">{qcPill(inc.qcStatus)}</td>
                        <td className="px-4 py-2 text-[10px] space-y-0.5">
                          {passed > 0 && <div className="text-emerald-700 font-bold">Passed: {passed} {inc.unit}</div>}
                          {failed > 0 && <div className="text-rose-700 font-bold">Rejected: {failed} {inc.unit}</div>}
                          {hold > 0 && <div className="text-slate-700 font-bold">On Hold: {hold} {inc.unit}</div>}
                          {pending > 0 && <div className="text-amber-700 font-bold">Awaiting: {pending} {inc.unit}</div>}
                        </td>
                      </tr>
                    );
                  })}
                {pendingQcCount === 0 && (
                  <tr><td colSpan={7} className="text-center text-slate-500 py-10">Nothing waiting on inspection.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <div className="px-4 py-2 border-b border-slate-200 text-xs font-bold uppercase text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> Fully Resolved
            </div>
            <table className="w-full min-w-[900px] text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-50 text-slate-500 uppercase text-[10px] font-semibold">
                  <th className="text-left px-4 py-2">Received</th>
                  <th className="text-left px-4 py-2">Material</th>
                  <th className="text-right px-4 py-2">Total Qty</th>
                  <th className="text-left px-4 py-2">Supplier</th>
                  <th className="text-left px-4 py-2">Outcome</th>
                  <th className="text-left px-4 py-2">Inspector</th>
                  <th className="text-left px-4 py-2">Notes</th>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {incoming.filter(i => {
                  const passed = Number(i.qtyPassed || 0), failed = Number(i.qtyFailed || 0), hold = Number(i.qtyHold || 0);
                  const pending = Number(i.qty || 0) - passed - failed - hold;
                  return pending === 0 && hold === 0 && (i.qcStatus === 'failed' || i.qcStatus === 'mixed' || i.qcStatus === 'passed');
                })
                  .slice().sort((a, b) => ((a.qcAt || '') < (b.qcAt || '') ? 1 : -1))
                  .map(inc => (
                    <tr key={inc.id} className="border-t border-slate-200">
                      <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                      <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                      <td className="px-4 py-2 text-right text-slate-700 font-mono">{Number(inc.qty)} {inc.unit}{eqFor(inc.materialId, Number(inc.qty)) && <div className="text-[10px] text-slate-500">= {eqFor(inc.materialId, Number(inc.qty))}</div>}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}</td>
                      <td className="px-4 py-2">
                        {qcPill(inc.qcStatus)}
                        {inc.qcStatus === 'mixed' && (
                          <div className="text-[10px] text-slate-500 mt-1">{Number(inc.qtyPassed || 0)} passed · {Number(inc.qtyFailed || 0)} rejected {inc.unit}</div>
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcByName || '—'}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcNotes || '—'}</td>
                      <td className="px-4 py-2 text-right">
                        <button onClick={async () => {
                          const passedQty = Number(inc.qtyPassed || 0);
                          const msg = passedQty > 0
                            ? `This will remove the GRN and reverse ${passedQty} ${inc.unit} of ${inc.materialName} from stock. Continue?`
                            : 'Remove this record permanently? (Rejected/held stock never entered inventory, so this is safe.)';
                          if (confirm(msg)) { try { await dbDeleteIncomingMaterial(inc.id); for (const a of inc.attachments || []) await deleteGrnFile(a); } catch (e: any) { alert(e?.message || 'Could not delete this receipt.'); } loadAll(true); }
                        }} className="text-slate-500 hover:text-rose-700 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
                      </td>
                    </tr>
                  ))}
                {incoming.filter(i => {
                  const passed = Number(i.qtyPassed || 0), failed = Number(i.qtyFailed || 0), hold = Number(i.qtyHold || 0);
                  const pending = Number(i.qty || 0) - passed - failed - hold;
                  return pending === 0 && hold === 0 && (i.qcStatus === 'failed' || i.qcStatus === 'mixed' || i.qcStatus === 'passed');
                }).length === 0 && (
                  <tr><td colSpan={8} className="text-center text-slate-500 py-10">No fully resolved GRNs yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------- MATERIAL TRACEABILITY TAB (combined receiving + QC log) ---------- */}
      {tab === 'traceability' && (
        <div>
          <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                placeholder="Search by material, supplier, invoice, or inspector…"
                value={traceSearch}
                onChange={e => setTraceSearch(e.target.value)}
                data-testid="traceability-search"
                className="bg-slate-100 border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 w-full"
              />
            </div>
            <button onClick={exportTraceabilityExcel} data-testid="export-traceability-excel" className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <Download className="h-3.5 w-3.5" /> Excel
            </button>
            <button onClick={exportTraceabilityPDF} data-testid="export-traceability-pdf" className="flex items-center gap-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <FileText className="h-3.5 w-3.5" /> PDF
            </button>
          </div>
          <div className="mb-4 text-[11px] text-slate-500">
            One combined record of every GRN — what was received, when, by whom — and its full inspection history: who decided, when, and why. Uses the period set above (or all-time if none selected).
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
            <div className="px-4 py-2 border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
              Material Traceability ({filteredTraceability.length})
            </div>
            <table className="w-full min-w-[1100px] text-xs">
              <thead>
                <tr className="sticky top-0 z-10 bg-slate-50 text-slate-500 uppercase text-[10px] font-semibold">
                  <th className="text-left px-4 py-2">Date Received</th>
                  <th className="text-left px-4 py-2">Material</th>
                  <th className="text-right px-4 py-2">Total Qty</th>
                  <th className="text-left px-4 py-2">Supplier</th>
                  <th className="text-left px-4 py-2">Invoice</th>
                  <th className="text-left px-4 py-2">Received By</th>
                  <th className="text-left px-4 py-2">QC Status</th>
                  <th className="text-left px-4 py-2">Split (Pass/Reject/Hold/Pending)</th>
                  <th className="text-left px-4 py-2">QC By</th>
                  <th className="text-left px-4 py-2">QC Notes</th>
                </tr>
              </thead>
              <tbody>
                {filteredTraceability.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map(inc => {
                  const passed = Number(inc.qtyPassed || 0), failed = Number(inc.qtyFailed || 0), hold = Number(inc.qtyHold || 0);
                  const pending = Math.max(0, Number(inc.qty || 0) - passed - failed - hold);
                  return (
                    <tr key={inc.id} className="border-t border-slate-200">
                      <td className="px-4 py-2 text-slate-500 font-mono">{new Date(inc.receivedAt).toLocaleDateString()}</td>
                      <td className="px-4 py-2 text-slate-800 font-semibold">{inc.materialName}</td>
                      <td className="px-4 py-2 text-right text-slate-700 font-mono">{Number(inc.qty)} {inc.unit}{eqFor(inc.materialId, Number(inc.qty)) && <div className="text-[10px] text-slate-500">= {eqFor(inc.materialId, Number(inc.qty))}</div>}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.supplier || '—'}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.invoiceNo || '—'}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.receivedByName}</td>
                      <td className="px-4 py-2">{qcPill(inc.qcStatus)}</td>
                      <td className="px-4 py-2 text-[10px] space-x-2 whitespace-nowrap">
                        <span className="text-emerald-700 font-bold">P {passed}</span>
                        <span className="text-rose-700 font-bold">R {failed}</span>
                        <span className="text-slate-700 font-bold">H {hold}</span>
                        <span className="text-amber-700 font-bold">Pend {pending}</span>
                      </td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcByName || '—'}</td>
                      <td className="px-4 py-2 text-slate-500">{inc.qcNotes || '—'}</td>
                    </tr>
                  );
                })}
                {filteredTraceability.length === 0 && (
                  <tr><td colSpan={10} className="text-center text-slate-500 py-10">No records match this search / period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------- REQUESTS TAB ---------- */}
      {tab === 'requests' && (
        <div className="space-y-3">
          {requestGroups.length === 0 && !loading && (
            <div className="text-center text-slate-500 text-sm py-16 border border-dashed border-slate-200 rounded-xl">No material requests yet.</div>
          )}
          {requestGroups
            .slice()
            .sort((a, b) => (a.status === 'PENDING' ? -1 : 1) - (b.status === 'PENDING' ? -1 : 1) || (a.createdAt < b.createdAt ? 1 : -1))
            .map(group => {
              const first = group.items[0];
              // Buttons/prints must only ever touch the lines that are
              // actually still in that state — never "every id in the
              // group" — otherwise re-approving a mixed batch would also
              // resubmit lines the manager already rejected (harmless
              // since the backend re-guards on status !== PENDING, but
              // printing must never include rejected lines).
              const pendingIds = group.pending.map(it => it.id);
              return (
                <div key={group.key} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      {/* Show every status actually present in this batch —
                          never collapse a mixed batch down to one pill. */}
                      {group.pending.length > 0 && statusPill('PENDING')}
                      {group.approved.length > 0 && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">{group.approved.length} Approved</span>}
                      {group.rejected.length > 0 && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">{group.rejected.length} Rejected</span>}
                      {group.printed.length > 0 && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-300">{group.printed.length} Printed</span>}
                      {group.delivered.length > 0 && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">{group.delivered.length} Delivered</span>}
                      {Array.from(new Set(group.delivered.map(l => l.doNumber).filter(Boolean))).map(dn => (
                        <span key={dn as string} data-testid={`req-do-${dn}`} className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-sky-700 border border-sky-200">{dn}</span>
                      ))}
                      <span className="text-xs text-slate-500 font-mono">{new Date(first.createdAt).toLocaleString()}</span>
                      {group.items.length > 1 && <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">{group.items.length} items</span>}
                    </div>
                    <div className="text-xs text-slate-500 mb-1.5">
                      {first.projectName} / {first.poolType}{first.poolNo ? ` / Pool ${first.poolNo}` : ''} · requested by {first.requestedByName} ({first.requestedByRole})
                    </div>
                    {/* Line items — every material in this request, whether it's 1 or 40.
                        Each chip shows its OWN decision so mixed batches are never ambiguous. */}
                    <div className="flex flex-wrap gap-1.5 mb-1">
                      {group.items.map(it => {
                        const lineColor = it.status === 'APPROVED' ? 'border-emerald-200 text-emerald-700'
                          : it.status === 'REJECTED' ? 'border-rose-200 text-rose-700 line-through opacity-70'
                          : it.status === 'PRINTED' ? 'border-slate-300 text-slate-500'
                          : it.status === 'DELIVERED' ? 'border-sky-200 text-sky-700'
                          : 'border-slate-300 text-slate-800';
                        return (
                          <span key={it.id} className={`px-2 py-1 rounded-lg bg-slate-100 border text-xs ${lineColor}`} title={it.status}>
                            {it.materialName}: <span className="font-mono font-bold">{Number(it.status === 'DELIVERED' ? (it.qtyDelivered ?? 0) : (it.qtyApproved ?? it.qtyRequested))}</span> {it.unit}
                            {it.qtyApproved != null && it.qtyApproved < Number(it.qtyRequested) && (
                              <span className="text-slate-500"> (of {Number(it.qtyRequested)})</span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                    {first.reason && <div className="text-xs text-slate-500 italic mt-0.5">&ldquo;{first.reason}&rdquo;</div>}
                    {group.items.some(it => it.decidedByName) && (
                      <div className="text-[11px] text-slate-500 mt-1">
                        {group.items.filter(it => it.decidedByName).map(it => `${it.materialName}: decided by ${it.decidedByName}${it.decisionNotes ? ` — ${it.decisionNotes}` : ''}`).join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {group.pending.length > 0 && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-amber-700 font-semibold">Awaiting manager approval (email)</span>
                        <button
                          onClick={() => resendToManager(pendingIds, group.key)}
                          disabled={resendState[group.key] === 'sending'}
                          data-testid={`req-resend-${group.key}`}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded-lg text-xs font-bold cursor-pointer"
                        >
                          {resendState[group.key] === 'sending' ? 'Sending…' : resendState[group.key] === 'sent' ? 'Sent ✓ — resend' : resendState[group.key] === 'failed' ? 'Failed — retry' : 'Resend to manager'}
                        </button>
                      </div>
                    )}
                    {group.approved.length > 0 && (
                      <button onClick={() => setPrintBatch(group.approved)} data-testid={`req-print-${group.key}`} className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold cursor-pointer animate-pulse">
                        <Printer className="h-3.5 w-3.5" /> Print Issue Slip{group.approved.length > 1 ? ` (${group.approved.length})` : ''}
                      </button>
                    )}
                    {group.approved.length === 0 && group.printed.length > 0 && (
                      <button onClick={() => setPrintBatch(group.printed)} className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold cursor-pointer">
                        <Printer className="h-3.5 w-3.5" /> Reprint Slip
                      </button>
                    )}
                    {group.toDeliver.length > 0 && (
                      <button
                        onClick={() => openDelivery(group.toDeliver)}
                        disabled={group.approved.length > 0}
                        title={group.approved.length > 0 ? 'Print the issue slip first (or press Mark Printed if it was printed another way)' : 'Enter what you handed over and confirm'}
                        data-testid={`req-deliver-${group.key}`}
                        className="flex items-center gap-1.5 px-3 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Confirm Hand Over{group.toDeliver.length > 1 ? ` (${group.toDeliver.length})` : ''}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* ---------- BOM TAB ---------- */}
      {tab === 'bom' && (
        <div>
          <div className="bg-white border border-slate-200 rounded-xl p-4 mb-5 grid grid-cols-1 md:grid-cols-5 gap-2">
            <select value={newBom.projectName} onChange={e => setNewBom((p: any) => ({ ...p, projectName: e.target.value, poolType: '' }))} data-testid="bom-project" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
              <option value="">Project…</option>
              {projectNames.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <select value={newBom.poolType} onChange={e => setNewBom((p: any) => ({ ...p, poolType: e.target.value }))} data-testid="bom-pool-type" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" disabled={!newBom.projectName}>
              <option value="">Pool Type…</option>
              {(poolTypesByProject[newBom.projectName] || []).map(t => <option key={t} value={t}>{t}</option>)}
              <option value="__custom__">Other (type manually)…</option>
            </select>
            {newBom.poolType === '__custom__' && (
              <input placeholder="Pool type name" onChange={e => setNewBom((p: any) => ({ ...p, poolType: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            )}
            <select value={newBom.materialId} onChange={e => setNewBom((p: any) => ({ ...p, materialId: e.target.value }))} data-testid="bom-material" className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900">
              <option value="">Material…</option>
              {materials.map(m => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}
            </select>
            <input type="number" step="any" placeholder="Qty per pool" data-testid="bom-qty" value={newBom.qtyPerPool} onChange={e => setNewBom((p: any) => ({ ...p, qtyPerPool: e.target.value }))} className="bg-slate-100 border border-slate-300 rounded-lg px-2 py-2 text-xs text-slate-900" />
            <button onClick={saveBomItem} data-testid="bom-save" className="flex items-center justify-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-xs font-bold cursor-pointer"><Plus className="h-3.5 w-3.5" /> Add to BOM</button>
          </div>

          {projectNames.map(proj => {
            const rows = bom.filter(b => b.projectName === proj);
            if (rows.length === 0) return null;
            const types = Array.from(new Set(rows.map(r => r.poolType)));
            return (
              <div key={proj} className="mb-6">
                <h3 className="text-sm font-bold text-slate-900 mb-2">{proj}</h3>
                {types.map(type => (
                  <div key={type} className="bg-white border border-slate-200 rounded-xl overflow-x-auto mb-3">
                    <div className="bg-slate-50 px-4 py-2 text-xs font-bold text-primary-700 uppercase">{type}</div>
                    <table className="w-full min-w-[700px] text-xs">
                      <tbody>
                        {rows.filter(r => r.poolType === type).map(r => (
                          <tr key={r.id} className="border-t border-slate-200">
                            <td className="px-4 py-2 text-slate-800">{r.materialName}</td>
                            <td className="px-4 py-2 text-slate-500">{Number(r.qtyPerPool)} {r.unit} / pool</td>
                            <td className="px-4 py-2 text-right"><button onClick={() => deleteBomItem(r.id)} className="text-slate-500 hover:text-rose-700 cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            );
          })}
          {bom.length === 0 && <div className="text-center text-slate-500 text-sm py-10 border border-dashed border-slate-200 rounded-xl">No BOM defined yet. Add material lines above for each Project + Pool Type.</div>}
        </div>
      )}

      {/* ---------- REPORTS TAB ---------- */}
      {tab === 'reports' && displayedAnalytics && (
        <div>
          {/* Same MEP / Civil / Other portal split as Inventory */}
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {(['all', 'mep', 'civil', 'other'] as const).map(g => (
              <button
                key={g}
                onClick={() => setReportsGroupTab(g)}
                data-testid={`reports-group-${g}`}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border transition-all ${reportsGroupTab === g ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'}`}
              >
                {g === 'all' ? 'All Materials' : GROUP_LABELS[g]}
              </button>
            ))}
          </div>
          <ConsumptionReports
            analytics={displayedAnalytics}
            logs={reportsGroupTab === 'all' ? searchedConsumptionLogs : searchedConsumptionLogs.filter(c => materialGroup(materials.find(m => m.id === c.materialId) || ({} as Material)) === reportsGroupTab)}
            logSearch={logSearch}
            onLogSearch={setLogSearch}
            onExportDaily={exportDailyReport}
            onExportDailyPDF={exportDailyReportPDF}
            onExportMonthly={exportMonthlyReport}
            onExportMonthlyPDF={exportMonthlyReportPDF}
            stockLedger={reportsGroupTab === 'all' ? stockLedger : stockLedger.filter(r => materialGroup(materials.find(m => m.id === r.materialId) || ({} as Material)) === reportsGroupTab)}
          />
        </div>
      )}

      {/* ---------- CONFIRM DELIVERY MODAL ---------- */}
      {deliveryBatch && deliveryBatch.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-300 p-5 rounded-2xl max-w-2xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
              <span className="text-xs font-bold uppercase text-slate-500">Confirm Hand Over — enter the quantity you actually gave</span>
              <button onClick={() => setDeliveryBatch(null)} className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-lg cursor-pointer"><X className="h-4 w-4" /></button>
            </div>
            <div className="text-xs text-slate-500 mb-3">
              {deliveryBatch[0].projectName} / {deliveryBatch[0].poolType} · requested by {deliveryBatch[0].requestedByName} ({deliveryBatch[0].requestedByRole})
            </div>
            <table className="w-full text-sm mb-3">
              <thead>
                <tr className="text-[11px] uppercase text-slate-500">
                  <th className="text-left py-2">Material</th>
                  <th className="text-right py-2">In Store</th>
                  <th className="text-right py-2">Approved</th>
                  <th className="text-right py-2 w-36">Delivered</th>
                </tr>
              </thead>
              <tbody>
                {deliveryBatch.map(it => {
                  const mat = materials.find(m => m.id === it.materialId);
                  const approved = Number(it.qtyApproved ?? it.qtyRequested);
                  return (
                    <tr key={it.id} className="border-t border-slate-200">
                      <td className="py-2 text-slate-800 font-semibold">
                        {it.materialName}
                        {it.awaitingDelivery
                          ? <div className="text-[10px] font-normal text-emerald-700">Stock will be deducted and shown in Consumption</div>
                          : <div className="text-[10px] font-normal text-amber-700">Older request: stock was already deducted at approval — only recording hand over</div>}
                      </td>
                      <td className="py-2 text-right font-mono">
                        {!mat ? <span className="text-slate-500">—</span>
                          : Number(mat.currentStock || 0) > 0
                            ? <span className="text-slate-500">{Number(mat.currentStock)} {it.unit}</span>
                            : <span className="text-rose-700 font-bold font-sans" data-testid={`delivery-notinstock-${it.id}`}>Not in stock</span>}
                      </td>
                      <td className="py-2 text-right font-mono text-slate-700">{approved} {it.unit}</td>
                      <td className="py-2 text-right">
                        <input
                          type="number" min={0} max={approved} step="any"
                          value={deliveryQty[it.id] ?? ''}
                          onChange={e => setDeliveryQty(prev => ({ ...prev, [it.id]: e.target.value }))}
                          data-testid={`delivery-qty-${it.id}`}
                          className="w-24 bg-slate-100 border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900 text-right font-mono"
                        />
                        <span className="text-xs text-slate-500 ml-1">{it.unit}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <input
              type="text" placeholder="Note (optional) — e.g. short stock, balance to follow"
              value={deliveryNotes} onChange={e => setDeliveryNotes(e.target.value)}
              className="w-full bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 mb-3"
            />
            {deliveryProblems.length > 0 && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-3 whitespace-pre-line" data-testid="delivery-stock-problem">
                {deliveryProblems.join('\n')}{'\n'}Lower the quantity to what is in store, or close this window and confirm once stock arrives.
              </div>
            )}
            {deliveryError && deliveryProblems.length === 0 && <div className="text-xs text-rose-700 mb-3 whitespace-pre-line">{deliveryError}</div>}
            <div className="text-[11px] text-slate-500 mb-4">
              Confirming deducts exactly these quantities from Store stock and records them in Consumption. It cannot be done twice for the same request.
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeliveryBatch(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold cursor-pointer">Cancel</button>
              <button onClick={submitDelivery} disabled={deliverySaving || deliveryProblems.length > 0 || deliveryTotal <= 0} data-testid="delivery-confirm" className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold cursor-pointer">
                {deliverySaving ? 'Saving…' : 'Confirm Hand Over'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- SUPPLIERS TAB ---------- */}
      {tab === 'suppliers' && (
        <SuppliersPage
          suppliers={suppliers}
          incoming={incoming}
          materials={materials}
          currentUserName={currentUserName}
          onChanged={() => loadAll(true)}
          onOpenMaterial={(m) => setLedgerMaterial(m)}
        />
      )}

      {/* Supplier suggestions for the Incoming and New Material forms. Blocked
          suppliers are left out; typing a new name is still allowed. */}
      <datalist id="supplier-options">
        {suppliers.filter(sp => (sp.status || 'active') !== 'blocked').map(sp => <option key={sp.id} value={sp.name} />)}
      </datalist>

      {/* ---------- INVENTORY LEDGER TAB (all materials together) ---------- */}
      {tab === 'ledger' && (
        <InventoryLedgerPage
          materials={materials}
          requests={requests}
          incoming={incoming}
          adjustments={stockAdjustments}
          onOpenMaterial={(m) => setLedgerMaterial(m)}
        />
      )}
      </React.Fragment>

      {/* ---------- MATERIAL DETAIL PANEL (click a row in Inventory) ---------- */}
      {detailMaterial && (
        <MaterialDetailPanel
          key={`${detailMaterial.id}:${detailOpenCount}`}
          initialTab={detailTab}
          material={detailMaterial}
          isCritical={isMaterialCritical(detailMaterial)}
          periodIncoming={detailInv?.totalIncoming || 0}
          periodConsumed={detailInv?.totalConsumed || 0}
          onClose={() => setDetailId(null)}
          onSaveFields={(patch) => saveMaterialFields(detailMaterial.id, patch)}
          onAdjustStock={(qty, note) => adjustStockTo(detailMaterial.id, qty, note)}
          onSaveUnits={(units) => saveMaterialUnits(detailMaterial.id, units)}
          onToggleCritical={() => toggleCritical(detailMaterial)}
          onOpenLedger={() => setLedgerMaterial(detailMaterial)}
          onMoveToAsset={() => moveMaterialToAsset(detailMaterial)}
          onDelete={() => deleteMaterial(detailMaterial.id)}
        />
      )}

      {/* ---------- QUICK STOCK ADJUST (icon after Status on Inventory / Reorder rows) ---------- */}
      {quickAdjustMaterial && (
        <QuickAdjustModal
          material={quickAdjustMaterial}
          onApply={(qty, note) => adjustStockTo(quickAdjustMaterial.id, qty, note)}
          onClose={() => setQuickAdjustId(null)}
        />
      )}

      {/* ---------- STOCK LEDGER (click a material in Inventory) ---------- */}
      {ledgerMaterial && (
        <StockLedgerModal
          material={materials.find(m => m.id === ledgerMaterial.id) || ledgerMaterial}
          requests={requests}
          incoming={incoming}
          adjustments={stockAdjustments}
          onDeleteAdjustment={deleteLedgerAdjustment}
          onClose={() => setLedgerMaterial(null)}
        />
      )}

      {/* ---------- DELIVERY ORDER (shown right after Confirm Hand Over) ---------- */}
      {deliveryDone && deliveryDone.items.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              body * { visibility: hidden !important; }
              #printable-do, #printable-do * { visibility: visible !important; }
              #printable-do { position: absolute !important; left: 0; top: 0; width: 100%; background: white !important; color: black !important; padding: 1.5cm !important; }
              .no-print { display: none !important; }
            }
          `}} />
          <div className="bg-white border border-slate-300 p-5 rounded-2xl max-w-2xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="no-print flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
              <div>
                <div className="text-[10px] uppercase font-bold text-emerald-700">Hand over confirmed — stock deducted</div>
                <div className="text-lg font-black text-slate-900 font-mono" data-testid="do-number">{deliveryDone.doNumber}</div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setTimeout(() => window.print(), 50)} data-testid="do-print" className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                  <Printer className="h-3.5 w-3.5" /> Print Delivery Order
                </button>
                <button onClick={() => setDeliveryDone(null)} data-testid="do-close" className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-lg cursor-pointer"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div id="printable-do" className="bg-white text-slate-900 p-6 rounded-lg">
              <div className="flex items-center justify-between border-b-2 border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-3">
                  <img src="/logo.png" alt="MAT Plastic Industries LLC" className="h-12 w-auto object-contain" />
                  <div>
                    <h2 className="text-lg font-black tracking-tight">MAT PLASTIC INDUSTRIES LLC</h2>
                    <p className="text-xs text-slate-400">Store Department — Delivery Order</p>
                  </div>
                </div>
                <div className="text-right text-xs text-slate-400 shrink-0">
                  <div>DO No. <span className="font-mono font-bold text-slate-900 text-sm">{deliveryDone.doNumber}</span></div>
                  <div>{deliveryDone.items[0].deliveredAt ? new Date(deliveryDone.items[0].deliveredAt).toLocaleString() : new Date().toLocaleString()}</div>
                </div>
              </div>
              <table className="w-full text-sm mb-4">
                <tbody>
                  <tr><td className="py-1 text-slate-500 w-40">Project</td><td className="py-1 font-semibold">{deliveryDone.items[0].projectName}</td></tr>
                  <tr><td className="py-1 text-slate-500">Pool Type</td><td className="py-1 font-semibold">{deliveryDone.items[0].poolType}</td></tr>
                  {deliveryDone.items[0].poolNo && <tr><td className="py-1 text-slate-500">Pool No.</td><td className="py-1 font-semibold">{deliveryDone.items[0].poolNo}</td></tr>}
                  <tr><td className="py-1 text-slate-500">Requested By</td><td className="py-1">{deliveryDone.items[0].requestedByName} ({deliveryDone.items[0].requestedByRole})</td></tr>
                  <tr><td className="py-1 text-slate-500">Approved By</td><td className="py-1">{deliveryDone.items[0].decidedByName || '—'}</td></tr>
                  <tr><td className="py-1 text-slate-500">Delivered By (Store)</td><td className="py-1">{deliveryDone.items[0].deliveredByName || '—'}</td></tr>
                  {deliveryDone.items[0].deliveryNotes && <tr><td className="py-1 text-slate-500">Note</td><td className="py-1 italic">{deliveryDone.items[0].deliveryNotes}</td></tr>}
                </tbody>
              </table>
              <table className="w-full text-sm mb-4 border border-slate-300 rounded overflow-hidden">
                <thead>
                  <tr className="bg-slate-100 text-slate-400 text-xs uppercase">
                    <th className="text-left px-3 py-2 w-10">#</th>
                    <th className="text-left px-3 py-2">Material</th>
                    <th className="text-right px-3 py-2">Approved</th>
                    <th className="text-right px-3 py-2">Delivered</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveryDone.items.map((it, idx) => (
                    <tr key={it.id} className="border-t border-slate-200">
                      <td className="px-3 py-1.5 text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-1.5 font-semibold">{it.materialName}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{Number(it.qtyApproved ?? it.qtyRequested)} {it.unit}</td>
                      <td className="px-3 py-1.5 text-right font-mono font-bold">{Number(it.qtyDelivered ?? 0)} {it.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="grid grid-cols-2 gap-6 mt-10 text-xs">
                <div className="border-t border-slate-400 pt-1">Store Keeper Signature &amp; Date</div>
                <div className="border-t border-slate-400 pt-1">Received By (Supervisor) Signature &amp; Date</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- PRINT SLIP MODAL ---------- */}
      {printBatch && printBatch.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <style dangerouslySetInnerHTML={{ __html: `
            @media print {
              body * { visibility: hidden !important; }
              #printable-slip, #printable-slip * { visibility: visible !important; }
              #printable-slip { position: absolute !important; left: 0; top: 0; width: 100%; background: white !important; color: black !important; padding: 1.5cm !important; }
              .no-print { display: none !important; }
            }
          `}} />
          <div className="bg-white border border-slate-300 p-5 rounded-2xl max-w-2xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="no-print flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
              <span className="text-xs font-bold uppercase text-slate-500">Material Issue Slip{printBatch.length > 1 ? ` — ${printBatch.length} items` : ''}</span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    // Printing counts as printed: open the print dialog, then mark
                    // the slip printed so Confirm Hand Over unlocks. (Before, a
                    // keeper who clicked Print and just closed the window stayed
                    // blocked because the slip was never marked.)
                    const ids = printBatch.map(it => it.id);
                    setTimeout(() => { window.print(); markPrinted(ids); }, 50);
                  }}
                  data-testid="slip-print"
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button onClick={() => markPrinted(printBatch.map(it => it.id))} data-testid="slip-mark-printed" title="Use this if the slip was printed another way" className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer">Mark Printed</button>
                <button onClick={() => setPrintBatch(null)} className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 rounded-lg cursor-pointer"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div id="printable-slip" className="bg-white text-slate-900 p-6 rounded-lg">
              <div className="flex items-center justify-between border-b-2 border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-3">
                  <img src="/logo.png" alt="MAT Plastic Industries LLC" className="h-12 w-auto object-contain" />
                  <div>
                    <h2 className="text-lg font-black tracking-tight">MAT PLASTIC INDUSTRIES LLC</h2>
                    <p className="text-xs text-slate-400">Store Department — Material Issue Slip</p>
                  </div>
                </div>
                <div className="text-right text-xs text-slate-400 shrink-0">
                  <div>Slip No. <span className="font-mono font-bold text-slate-900">MIS-{(printBatch[0].batchId || printBatch[0].id).slice(-8).toUpperCase()}</span></div>
                  <div>{new Date().toLocaleString()}</div>
                </div>
              </div>

              <table className="w-full text-sm mb-4">
                <tbody>
                  <tr><td className="py-1 text-slate-500 w-40">Project</td><td className="py-1 font-semibold">{printBatch[0].projectName}</td></tr>
                  <tr><td className="py-1 text-slate-500">Pool Type</td><td className="py-1 font-semibold">{printBatch[0].poolType}</td></tr>
                  {printBatch[0].poolNo && <tr><td className="py-1 text-slate-500">Pool No.</td><td className="py-1 font-semibold">{printBatch[0].poolNo}</td></tr>}
                  <tr><td className="py-1 text-slate-500">Requested By</td><td className="py-1">{printBatch[0].requestedByName} ({printBatch[0].requestedByRole})</td></tr>
                  <tr><td className="py-1 text-slate-500">Approved By</td><td className="py-1">{printBatch[0].decidedByName || '—'}{printBatch[0].decidedAt ? ` · ${new Date(printBatch[0].decidedAt).toLocaleString()}` : ''}</td></tr>
                  {printBatch[0].reason && <tr><td className="py-1 text-slate-500">Reason / Note</td><td className="py-1 italic">{printBatch[0].reason}</td></tr>}
                </tbody>
              </table>

              {/* Line items — one row per material, however many are in this batch */}
              <table className="w-full text-sm mb-4 border border-slate-300 rounded overflow-hidden">
                <thead>
                  <tr className="bg-slate-100 text-slate-400 text-xs uppercase">
                    <th className="text-left px-3 py-2 w-10">#</th>
                    <th className="text-left px-3 py-2">Material</th>
                    <th className="text-right px-3 py-2">Approved Qty</th>
                    <th className="text-right px-3 py-2 w-32">Delivered Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {printBatch.map((it, idx) => (
                    <tr key={it.id} className="border-t border-slate-200">
                      <td className="px-3 py-1.5 text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-1.5 font-semibold">{it.materialName}</td>
                      <td className="px-3 py-1.5 text-right font-mono">
                        {Number(it.qtyApproved ?? it.qtyRequested)} {it.unit}
                        {it.qtyApproved != null && it.qtyApproved < Number(it.qtyRequested) && (
                          <div className="text-[10px] text-slate-500 font-sans">(of {Number(it.qtyRequested)} requested)</div>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right"><span className="inline-block w-24 border-b border-slate-400">&nbsp;</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="text-xs bg-slate-100 border border-slate-300 rounded px-3 py-2 mb-6">
                Status: approved — Store stock is deducted only after the Store Manager confirms the quantity actually delivered. Write the delivered quantity below and enter it in Confirm Delivery.
              </div>

              <div className="grid grid-cols-2 gap-6 mt-10 text-xs">
                <div className="border-t border-slate-400 pt-1">Store Keeper Signature &amp; Date</div>
                <div className="border-t border-slate-400 pt-1">Received By (Supervisor) Signature &amp; Date</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ==========================================================
// ConsumptionReports subcomponent
// ==========================================================

// Focused dashboard for the small set of big-ticket bulk raw materials (steel, resin,
// fiber mat, mosaic, etc.) so they don't get lost among masks/plumbing/hardware in the
// main Inventory tab. A material shows up here if it's auto-detected via
// CRITICAL_MATERIAL_KEYWORDS, or manually starred in the Inventory tab.
const KeyMaterialsDashboard: React.FC<{ materials: Material[]; analytics: any; onToggleCritical: (m: Material) => void }> = ({ materials, analytics, onToggleCritical }) => {
  const keyMaterials = useMemo(() => materials.filter(isMaterialCritical), [materials]);
  const lowStockCount = keyMaterials.filter(m => (m.reorderLevel || 0) > 0 && m.currentStock <= (m.reorderLevel || 0)).length;

  return (
    <div className="space-y-5" data-testid="key-materials-dashboard">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          Showing <span className="text-slate-900 font-bold">{keyMaterials.length}</span> key material{keyMaterials.length === 1 ? '' : 's'}
          {lowStockCount > 0 && <span className="ml-2 text-rose-700 font-bold">· {lowStockCount} at/below reorder level</span>}
        </div>
        <div className="text-[10px] text-slate-500">
          Auto-included by name/category match (steel, resin, fiber/fibre, glass, mosaic, gelcoat, GRP) — or click the <Star className="inline h-3 w-3 text-amber-700 fill-amber-400 -mt-0.5" /> star on any material in the Inventory tab to add/remove it manually.
        </div>
      </div>

      {keyMaterials.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl text-center text-slate-500 text-sm py-10">
          No key materials found yet. Go to the Inventory tab and click the star next to steel, resin, fiber mat, mosaic, etc. to pin them here.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {keyMaterials.map(m => {
            const inv = analytics?.inventoryReport?.find((r: any) => r.materialId === m.id);
            const totalIncoming = inv?.totalIncoming || 0;
            const totalConsumed = inv?.totalConsumed || 0;
            const isLow = (m.reorderLevel || 0) > 0 && m.currentStock <= (m.reorderLevel || 0);
            const netMax = Math.max(totalIncoming, totalConsumed, 1);
            return (
              <div key={m.id} className={`bg-white border rounded-xl p-4 ${isLow ? 'border-rose-200' : 'border-slate-200'}`}>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      {m.name}
                      <button onClick={() => onToggleCritical(m)} title="Unpin from Key Materials">
                        <Star className="h-3.5 w-3.5 text-amber-700 fill-amber-400 cursor-pointer" />
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">{m.category || '—'}{m.erpCode ? ` · ${m.erpCode}` : ''}</div>
                  </div>
                  {isLow && (
                    <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                      <AlertTriangle className="h-3 w-3" /> Low
                    </span>
                  )}
                </div>

                <div className="flex items-baseline gap-1 mb-3">
                  <span className={`text-2xl font-mono font-bold ${isLow ? 'text-rose-700' : 'text-slate-900'}`}>{m.currentStock}</span>
                  <span className="text-xs text-slate-500">{m.unit} in stock</span>
                  {(m.reorderLevel || 0) > 0 && <span className="text-[10px] text-slate-400 ml-auto">reorder at {m.reorderLevel}</span>}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="w-16 text-slate-500 shrink-0">Incoming</span>
                    <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.max(4, (totalIncoming / netMax) * 100)}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono text-emerald-700">+{totalIncoming.toFixed(1)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="w-16 text-slate-500 shrink-0">Consumed</span>
                    <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div className="h-full bg-rose-500 rounded-full" style={{ width: `${Math.max(4, (totalConsumed / netMax) * 100)}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono text-rose-700">−{totalConsumed.toFixed(1)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const ConsumptionReports: React.FC<{
  analytics: any;
  logs: ConsumptionLog[];
  logSearch: string;
  onLogSearch: (v: string) => void;
  onExportDaily: () => void;
  onExportDailyPDF: () => void;
  onExportMonthly: () => void;
  onExportMonthlyPDF: () => void;
  stockLedger: { materialId: string; materialName: string; unit: string; previous: number; issued: number; incoming: number; consumed: number; balance: number }[];
}> = ({ analytics, logs, logSearch, onLogSearch, onExportDaily, onExportDailyPDF, onExportMonthly, onExportMonthlyPDF, stockLedger }) => {
  const { inventoryReport = [], perProject = {}, perPoolType = [] } = analytics || {};

  // Daily consumption chart: sum qty per calendar date, computed directly
  // from the raw consumption log rows (each row already has a `date` field).
  // NOTE: this used to try to read a nested date→section→material shape out
  // of dailyBySection, but that field is actually a flat sectionId→qty map
  // (see dbFetchConsumptionAnalytics), so the chart was silently always
  // empty. Building it straight from `logs` avoids depending on that shape.
  const dailyTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of logs) {
      const d = (row.date || '').slice(0, 10);
      if (!d) continue;
      map.set(d, (map.get(d) || 0) + Number(row.qty || 0));
    }
    return Array.from(map.entries()).map(([date, qty]) => ({ date, qty })).sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [logs]);

  return (
    <div className="space-y-6" data-testid="consumption-reports">
      {/* Report export toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
        <div className="text-xs font-bold uppercase text-slate-500 mr-1 flex items-center gap-1.5"><FileDown className="h-3.5 w-3.5" /> Export:</div>
        <button onClick={onExportDaily} data-testid="export-daily-report" className="flex items-center gap-1.5 px-3 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-xs font-bold cursor-pointer">
          <Download className="h-3.5 w-3.5" /> Daily Report (Excel)
        </button>
        <button onClick={onExportDailyPDF} data-testid="export-daily-report-pdf" className="flex items-center gap-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold cursor-pointer">
          <FileText className="h-3.5 w-3.5" /> Daily Report (PDF)
        </button>
        <button onClick={onExportMonthly} data-testid="export-monthly-report" className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold cursor-pointer">
          <Download className="h-3.5 w-3.5" /> Monthly Report (Excel)
        </button>
        <button onClick={onExportMonthlyPDF} data-testid="export-monthly-report-pdf" className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold cursor-pointer">
          <FileText className="h-3.5 w-3.5" /> Monthly Report (PDF)
        </button>
        <div className="text-[10px] text-slate-500 ml-1">Uses the period set above (or all-time if none selected).</div>
      </div>

      {/* Raw consumption log — one row per entry logged by a supervisor */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <ListChecks className="h-4 w-4 text-primary-700" />
          <div className="text-sm font-bold text-slate-900">Consumption Log</div>
          <div className="text-xs text-slate-500">Every consumption entry, most recent first</div>
          <div className="ml-auto relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search material, section, logged by…"
              value={logSearch}
              onChange={e => onLogSearch(e.target.value)}
              data-testid="consumption-log-search"
              className="bg-slate-100 border border-slate-300 rounded-lg pl-8 pr-2 py-1.5 text-xs text-slate-900 w-72"
            />
          </div>
        </div>
        <table className="w-full min-w-[800px] text-xs">
          <thead>
            <tr className="sticky top-0 z-10 bg-slate-100 text-slate-500 uppercase text-[10px]">
              <th className="text-left px-4 py-2">Date</th>
              <th className="text-left px-4 py-2">DO No.</th>
              <th className="text-left px-4 py-2">Section</th>
              <th className="text-left px-4 py-2">Material</th>
              <th className="text-right px-4 py-2">Qty</th>
              <th className="text-left px-4 py-2">Logged By</th>
              <th className="text-left px-4 py-2">Notes</th>
            </tr>
          </thead>
          <tbody>
            {logs.slice(0, 500).map(c => (
              <tr key={c.id} className="border-t border-slate-200">
                <td className="px-4 py-2 text-slate-500 font-mono">{c.date}</td>
                <td className="px-4 py-2 text-sky-700 font-mono font-bold">{c.doNumber || '—'}</td>
                <td className="px-4 py-2 text-slate-700">{c.sectionName || c.sectionId}</td>
                <td className="px-4 py-2 text-slate-800 font-semibold">{c.materialName}</td>
                <td className="px-4 py-2 text-right text-rose-700 font-mono">−{Number(c.qty).toFixed(2)} {c.unit}</td>
                <td className="px-4 py-2 text-slate-500">{c.loggedByName}</td>
                <td className="px-4 py-2 text-slate-500">{c.notes || '—'}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr><td colSpan={7} className="text-center text-slate-500 py-8">
                {logSearch ? `No consumption entries match "${logSearch}".` : 'No consumption logged for this date range yet.'}
              </td></tr>
            )}
          </tbody>
        </table>
        {logs.length > 500 && (
          <div className="px-4 py-2 text-[10px] text-slate-500 border-t border-slate-200">Showing first 500 of {logs.length} matching entries — narrow the date range or search to see more precisely.</div>
        )}
      </div>

      {/* Store-level stock ledger */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
          <BarChart3 className="h-4 w-4 text-primary-700" />
          <div className="text-sm font-bold text-slate-900">Stock Ledger</div>
          <div className="text-xs text-slate-500">Previous stock → delivered → consumed → balance, for the date range above</div>
        </div>
        <table className="w-full min-w-[760px] text-xs">
          <thead>
            <tr className="sticky top-0 z-10 bg-slate-100 text-slate-500 uppercase text-[10px]">
              <th className="text-left px-4 py-2">Material</th>
              <th className="text-right px-4 py-2">Previous Stock</th>
              <th className="text-right px-4 py-2">Delivered</th>
              <th className="text-right px-4 py-2">Consumed</th>
              <th className="text-right px-4 py-2">Balance Stock</th>
            </tr>
          </thead>
          <tbody>
            {stockLedger
              .filter(r => !logSearch.trim() || r.materialName.toLowerCase().includes(logSearch.trim().toLowerCase()))
              .filter(r => r.previous !== 0 || r.issued !== 0 || r.consumed !== 0 || r.balance !== 0)
              .sort((a, b) => a.materialName.localeCompare(b.materialName))
              .map(r => (
                <tr key={r.materialId} className="border-t border-slate-200">
                  <td className="px-4 py-2 text-slate-800 font-semibold">{r.materialName}</td>
                  <td className="px-4 py-2 text-right text-slate-700 font-mono">{r.previous.toFixed(2)} {r.unit}</td>
                  <td className="px-4 py-2 text-right text-sky-700 font-mono">{r.issued ? `+${r.issued.toFixed(2)}` : '0'} {r.unit}</td>
                  <td className="px-4 py-2 text-right text-rose-700 font-mono">{r.consumed ? `−${r.consumed.toFixed(2)}` : '0'} {r.unit}</td>
                  <td className="px-4 py-2 text-right text-slate-900 font-mono font-bold">{r.balance.toFixed(2)} {r.unit}</td>
                </tr>
              ))}
            {stockLedger.filter(r => r.previous !== 0 || r.issued !== 0 || r.consumed !== 0 || r.balance !== 0).length === 0 && (
              <tr><td colSpan={5} className="text-center text-slate-500 py-8">No stock movement for this period.</td></tr>
            )}
          </tbody>
        </table>
        <div className="px-4 py-2 text-[10px] text-slate-500 border-t border-slate-200">
          "Delivered" is what the Store Manager confirmed handing over. Each confirmed delivery is also recorded as consumption for the receiving section, and Balance Stock drops by the delivered quantity.
        </div>
      </div>

      {/* Overall inventory summary */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
          <Package className="h-4 w-4 text-primary-700" />
          <div className="text-sm font-bold text-slate-900">Inventory Overview (current + incoming + consumption)</div>
        </div>
        <table className="w-full min-w-[700px] text-xs">
          <thead>
            <tr className="sticky top-0 z-10 bg-slate-100 text-slate-500 uppercase text-[10px]">
              <th className="text-left px-4 py-2">Material</th>
              <th className="text-left px-4 py-2">Section</th>
              <th className="text-right px-4 py-2">Total Incoming</th>
              <th className="text-right px-4 py-2">Total Consumed</th>
              <th className="text-right px-4 py-2">Current Stock</th>
            </tr>
          </thead>
          <tbody>
            {inventoryReport.map((r: any) => (
              <tr key={r.materialId} className="border-t border-slate-200">
                <td className="px-4 py-2 text-slate-800">{r.materialName}</td>
                <td className="px-4 py-2 text-slate-500">{r.section ? (SECTION_DEFINITIONS.find(s => s.id === r.section)?.name || r.section) : '—'}</td>
                <td className="px-4 py-2 text-right text-emerald-700 font-mono">+{r.totalIncoming.toFixed(2)} {r.unit}</td>
                <td className="px-4 py-2 text-right text-rose-700 font-mono">−{r.totalConsumed.toFixed(2)} {r.unit}</td>
                <td className="px-4 py-2 text-right font-mono text-slate-800 font-bold">{r.currentStock} {r.unit}</td>
              </tr>
            ))}
            {inventoryReport.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500 py-8">No materials yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Daily consumption sparkline */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-emerald-700" />
          <div className="text-sm font-bold text-slate-900">Daily Consumption (all sections, all materials)</div>
        </div>
        {dailyTotals.length === 0 ? (
          <div className="text-center text-slate-500 py-8 text-sm">No consumption data yet.</div>
        ) : (
          <div className="p-4">
            <div className="flex items-end gap-2 h-32 overflow-x-auto">
              {dailyTotals.slice(-30).map(d => {
                const max = Math.max(...dailyTotals.map(x => x.qty), 1);
                const h = Math.max(4, (d.qty / max) * 100);
                return (
                  <div key={d.date} className="flex flex-col items-center gap-1 min-w-[36px]">
                    <div className="w-6 bg-gradient-to-t from-orange-600 to-amber-400 rounded-t" style={{ height: `${h}px` }} title={`${d.date}: ${d.qty.toFixed(1)}`} />
                    <div className="text-[9px] text-slate-500 font-mono">{d.date.slice(5)}</div>
                    <div className="text-[9px] text-slate-700 font-bold">{d.qty.toFixed(0)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Per project consumption */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">Per-Project Material Consumption</div>
        {Object.keys(perProject).length === 0 ? (
          <div className="text-center text-slate-500 py-8 text-sm">No project consumption data yet.</div>
        ) : Object.keys(perProject).map(proj => (
          <div key={proj} className="border-b border-slate-200 last:border-0">
            <div className="px-4 py-2 bg-slate-50 text-xs font-bold text-primary-700 uppercase">{proj}</div>
            <table className="w-full min-w-[700px] text-xs">
              <tbody>
                {Object.entries(perProject[proj]).map(([matId, cell]: [string, any]) => (
                  <tr key={matId} className="border-t border-slate-200">
                    <td className="px-4 py-2 text-slate-800">{cell.materialName}</td>
                    <td className="px-4 py-2 text-right text-rose-700 font-mono">{cell.qty.toFixed(2)} {cell.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      {/* Per pool type: planned vs actual */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto overflow-y-auto max-h-[70vh]">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">Per-Pool-Type: Planned (BOM) vs Actual (attributed)</div>
        {perPoolType.length === 0 ? (
          <div className="text-center text-slate-500 py-8 text-sm">Log production and consumption to see this comparison.</div>
        ) : perPoolType.map((row: any) => {
          const matIds = Array.from(new Set([...Object.keys(row.plannedByMaterial || {}), ...Object.keys(row.actualByMaterial || {})]));
          return (
            <div key={row.poolTypeKey} className="border-b border-slate-200 last:border-0">
              <div className="px-4 py-2 bg-slate-50 flex items-center justify-between">
                <div className="text-xs font-bold text-primary-700 uppercase">{row.projectName} — {row.poolType}</div>
                <div className="text-[10px] text-slate-500">Pools produced: <span className="text-slate-900 font-bold">{row.poolsProduced}</span></div>
              </div>
              <table className="w-full min-w-[700px] text-xs">
                <thead>
                  <tr className="sticky top-0 z-10 bg-slate-50 text-slate-500 uppercase text-[10px] font-semibold">
                    <th className="text-left px-4 py-2">Material</th>
                    <th className="text-right px-4 py-2">Planned</th>
                    <th className="text-right px-4 py-2">Actual</th>
                    <th className="text-right px-4 py-2">Diff (per pool)</th>
                  </tr>
                </thead>
                <tbody>
                  {matIds.map(mid => {
                    const p = row.plannedByMaterial[mid];
                    const a = row.actualByMaterial[mid];
                    const planned = p?.qty || 0;
                    const actual = a?.qty || 0;
                    const diff = actual - planned;
                    const perPool = row.poolsProduced > 0 ? diff / row.poolsProduced : 0;
                    const name = p?.materialName || a?.materialName || mid;
                    const unit = p?.unit || a?.unit || '';
                    const cls = diff > 0 ? 'text-rose-700' : diff < 0 ? 'text-emerald-700' : 'text-slate-500';
                    return (
                      <tr key={mid} className="border-t border-slate-200">
                        <td className="px-4 py-2 text-slate-800">{name}</td>
                        <td className="px-4 py-2 text-right text-slate-700 font-mono">{planned.toFixed(2)} {unit}</td>
                        <td className="px-4 py-2 text-right text-slate-700 font-mono">{actual.toFixed(2)} {unit}</td>
                        <td className={`px-4 py-2 text-right font-mono font-bold ${cls}`}>{diff.toFixed(2)} {unit} <span className="text-[10px] opacity-70 ml-1">({perPool.toFixed(2)}/pool)</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default StoreModule;
