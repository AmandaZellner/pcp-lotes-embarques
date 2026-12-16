import { useCallback, useEffect, useRef, useState } from 'react';
import { signInAnonymously } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  FieldValue,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, TENANT_ID } from '../firebase';
import {
  DEFAULT_PCP_GOAL_SETTINGS,
  DEFAULT_STAFF_DIRECTORY,
  emailToSlug,
  getSectorDisplayName,
  getSupplySectorLabel,
  isSectorOpCompleted,
  ROLE_META,
  sanitizeDocId,
  SECTOR_OCCURRENCE_REASONS,
  sectorOpStatusToStageStatus,
  truncateStr,
  type BatchItem,
  type BatchSpecialDeadline,
  type BatchStatus,
  type CalendarExceptionType,
  type CalendarScope,
  type FactoryCalendarException,
  type InterSectorRequest,
  type InterSectorRequestLogEntry,
  type InterSectorRequestStatus,
  type OperationalSectorKey,
  type PcpGoalSettings,
  type ProductionBatch,
  type ProductionStatus,
  type ProductRouting,
  type QueueStatus,
  type RoleDirectoryEntry,
  type RoutingStage,
  type SectorEmployee,
  type SectorHeadcountMap,
  type SectorOccurrenceReason,
  type SectorOperationState,
  type SectorOperationStatus,
  type SectorProductionLogEntry,
  type ShippingStatus,
  type SpecialDeadlineSource,
  type SpecialStatus,
  type StageStatus,
  type TeamVacationKind,
  type TeamVacationRecord,
  type UserProfile,
  type UserRole,
} from '../types/pcp';
import type { ParsedSpreadsheetRow } from '../utils/spreadsheet';
import { LAMINADO_AP_ESPECIAL_FALLBACK } from '../utils/spreadsheet';
import {
  addDaysISO,
  classifyBatchByCode,
  formatSpecialWeekLabel,
  getFridayOfWeek,
  getMondayOfWeek,
  getPrimaryOrderNumber,
  isTechnicalAssistanceBatch,
  normalizeFabricationType,
  normalizeProductRoutingKey,
  normalizeUF,
  OFFICIAL_MAFRA_VACATION,
  parseISODate,
  todayISO,
} from '../utils/pcpEngine';

const GOAL_SETTINGS_STORAGE_KEY = 'pcp_goal_settings_v1';
const SECTOR_HEADCOUNTS_STORAGE_KEY = 'pcp_sector_headcounts_v1';

function sanitizeSectorHeadcounts(raw: unknown): SectorHeadcountMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: SectorHeadcountMap = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = String(key ?? '').trim().slice(0, 64);
    const num = Math.round(Number(val));
    if (cleanKey && Number.isFinite(num) && num >= 0 && num <= 5000) {
      result[cleanKey] = num;
    }
  }
  return result;
}

function readCachedSectorHeadcounts(): SectorHeadcountMap {
  try {
    const raw = window.localStorage.getItem(SECTOR_HEADCOUNTS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeSectorHeadcounts(JSON.parse(raw));
  } catch {
    return {};
  }
}

function readCachedGoalSettings(): PcpGoalSettings {
  try {
    const raw = window.localStorage.getItem(GOAL_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_PCP_GOAL_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PcpGoalSettings>;
    return {
      regularPieceGoal:
        typeof parsed.regularPieceGoal === 'number' && Number.isFinite(parsed.regularPieceGoal) && parsed.regularPieceGoal >= 0
          ? parsed.regularPieceGoal
          : DEFAULT_PCP_GOAL_SETTINGS.regularPieceGoal,
      regularUpGoal:
        typeof parsed.regularUpGoal === 'number' && Number.isFinite(parsed.regularUpGoal) && parsed.regularUpGoal >= 0
          ? parsed.regularUpGoal
          : DEFAULT_PCP_GOAL_SETTINGS.regularUpGoal,
      assistancePieceGoal:
        typeof parsed.assistancePieceGoal === 'number' && Number.isFinite(parsed.assistancePieceGoal) && parsed.assistancePieceGoal >= 0
          ? parsed.assistancePieceGoal
          : DEFAULT_PCP_GOAL_SETTINGS.assistancePieceGoal,
      assistanceUpGoal:
        typeof parsed.assistanceUpGoal === 'number' && Number.isFinite(parsed.assistanceUpGoal) && parsed.assistanceUpGoal >= 0
          ? parsed.assistanceUpGoal
          : DEFAULT_PCP_GOAL_SETTINGS.assistanceUpGoal,
    };
  } catch {
    return DEFAULT_PCP_GOAL_SETTINGS;
  }
}

export interface BatchImportResult {
  batchesCreated: number;
  createdBatchCodes: string[];
  totalBatchesInFile: number;
  importedBatchCodes: string[];
  created: number;
  updated: number;
  failedCount: number;
  firstError?: string;
  routingsLearned: number;
  routingsInherited: number;
  persistedTotalInDb?: number;
}

const VALID_SPECIAL_STATUSES = new Set<SpecialStatus>([
  'nao_aplicavel',
  'aguardando_projeto',
  'aguardando_compra',
  'em_terceiros',
  'liberado_producao',
]);

function isFirestoreSentinel(val: unknown): boolean {
  if (val instanceof FieldValue) return true;
  if (val && typeof val === 'object' && '_methodName' in val) return true;
  return false;
}

/**
 * Recursively sanitizes any payload before Firestore writes:
 * - Preserves Firestore FieldValue sentinels (e.g. serverTimestamp())
 * - Converts undefined / null to "" (string vazia)
 * - Converts NaN / Infinity / -Infinity to 0
 * - Recursively cleans nested arrays and plain objects
 */
function sanitizeFirestoreValue(val: unknown): unknown {
  if (val === undefined || val === null) return '';
  if (isFirestoreSentinel(val)) return val;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (typeof val === 'boolean' || typeof val === 'string') {
    return val;
  }
  if (Array.isArray(val)) {
    return val
      .filter((item) => item !== undefined && item !== null)
      .map((item) => sanitizeFirestoreValue(item));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v === undefined || v === null) {
        out[k] = '';
      } else {
        out[k] = sanitizeFirestoreValue(v);
      }
    }
    return out;
  }
  return String(val);
}

function sanitizeFirestoreDoc<T extends Record<string, unknown>>(obj: T): T {
  return sanitizeFirestoreValue(obj) as T;
}

function extractErrorDetails(err: unknown): { code: string; message: string } {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const message = err instanceof Error ? err.message : String(err);
  return { code, message };
}

/**
 * Resolves the active session actor UID for Firestore audit fields (createdBy/updatedBy)
 * without requiring a Google OAuth account on shop-floor terminals.
 */
async function ensureAuthenticatedUser(fallbackUid?: string | null): Promise<string> {
  if (fallbackUid && fallbackUid.trim()) {
    return fallbackUid.trim();
  }
  if (auth.currentUser?.uid) {
    return auth.currentUser.uid;
  }
  throw new Error('Sessão PCP não autenticada. Faça login com seu usuário/setor e senha.');
}

function isStrictISODateInRange(val: string | undefined): boolean {
  if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const yr = Number(val.slice(0, 4));
  if (!Number.isFinite(yr) || yr < 2020 || yr > 2099) return false;
  return Boolean(parseISODate(val));
}

function ensureValidDateStr(val: string, fallback: string): string {
  return isStrictISODateInRange(val) ? val : fallback;
}

function inferExerciseFromBatchRows(batchCode: string, rows: ParsedSpreadsheetRow[]): number {
  for (const r of rows) {
    const digits = String(r.exercicio || '').replace(/\D/g, '');
    if (digits.length === 4) {
      const yr = Number(digits);
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2100) return yr;
    } else if (digits.length === 2) {
      const yr = 2000 + Number(digits);
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2100) return yr;
    }
  }
  const codeMatch = batchCode.trim().match(/^(\d{2})[/\-]/);
  if (codeMatch) {
    const yr = 2000 + Number(codeMatch[1]);
    if (Number.isFinite(yr) && yr >= 2020 && yr <= 2100) return yr;
  }
  for (const r of rows) {
    if (isStrictISODateInRange(r.dataEntrega)) {
      const yr = Number(r.dataEntrega.slice(0, 4));
      if (Number.isFinite(yr) && yr >= 2020 && yr <= 2100) return yr;
    }
  }
  return Math.min(2100, Math.max(2020, new Date().getFullYear()));
}

function buildAutoBatchPayload(
  batchCode: string,
  rows: ParsedSpreadsheetRow[],
  uid: string,
  goalSettings: PcpGoalSettings = DEFAULT_PCP_GOAL_SETTINGS,
) {
  const safeToday = ensureValidDateStr(todayISO(), '2026-01-12');
  const cls = classifyBatchByCode(batchCode);
  const unifiedWindow = !cls.splitsByLine;
  const validDates = rows
    .map((r) => r.dataEntrega)
    .filter((d) => isStrictISODateInRange(d))
    .sort();

  const minDeliveryDate = validDates[0] || ensureValidDateStr(addDaysISO(safeToday, 62), safeToday);
  const line1ExpStart = ensureValidDateStr(getMondayOfWeek(minDeliveryDate), safeToday);
  const line1ExpEnd = ensureValidDateStr(getFridayOfWeek(minDeliveryDate), safeToday);
  // Lotes Final 3 (Estoque) e Final 9 (Assistência) possuem janela única de expedição (sem +7d da Linha 2)
  const line2ExpStart = unifiedWindow
    ? line1ExpStart
    : ensureValidDateStr(addDaysISO(line1ExpStart, 7), line1ExpStart);
  const line2ExpEnd = unifiedWindow
    ? line1ExpEnd
    : ensureValidDateStr(addDaysISO(line1ExpEnd, 7), line1ExpEnd);

  // Estimate PCP Tuesday (~62 days before Line 1 expedition start) and preceding Mon-Fri sales week
  const rawPcp = ensureValidDateStr(addDaysISO(line1ExpStart, -62), safeToday);
  const pcpMonday = ensureValidDateStr(getMondayOfWeek(rawPcp), safeToday);
  const pcpScheduleDate = ensureValidDateStr(addDaysISO(pcpMonday, 1), safeToday); // Tuesday
  const salesStartDate = ensureValidDateStr(addDaysISO(pcpMonday, -7), safeToday); // Previous Monday
  const salesEndDate = ensureValidDateStr(addDaysISO(pcpMonday, -3), safeToday); // Previous Friday

  const exercise = inferExerciseFromBatchRows(batchCode, rows);

  const autoNotes =
    cls.category === 'estoque'
      ? 'Lote de Estoque Produtos Acabados (Final 3) criado automaticamente via importação — sem meta e janela única.'
      : cls.category === 'assistencia'
        ? 'Lote de Assistência Técnica (Final 9) criado automaticamente via importação — sem meta e janela única.'
        : cls.category === 'especial'
          ? 'Lote Especial (Final 4) criado automaticamente via importação — pode ser agrupado ao Lote Principal (Final 1).'
          : cls.category === 'terceirizados_zeall'
            ? 'Lote Terceirizados Zeall (Final 6) criado automaticamente via importação — programado na Quinta quando necessário e agrupável ao Final 1.'
            : 'Lote criado automaticamente via importação da Programação Geral — revise as datas de venda se necessário.';

  return sanitizeFirestoreDoc({
    batchCode: truncateStr(batchCode, 32) || 'SEM_LOTE',
    exercise,
    salesStartDate,
    salesEndDate,
    pcpScheduleDate,
    collectiveVacationDays: 0,
    weeklyPieceGoal: cls.appliesGoal ? goalSettings.regularPieceGoal : 0,
    weeklyUpGoal: cls.appliesGoal ? goalSettings.regularUpGoal : 0,
    baseWeeklyHours: 42,
    line1LeadDays: 62,
    line2ExtraDays: unifiedWindow ? 0 : 7,
    line1ExpStart,
    line1ExpEnd,
    line2ExpStart,
    line2ExpEnd,
    linkedMainBatchCode: '',
    notes: autoNotes,
    status: 'programado' as BatchStatus,
    tenantId: TENANT_ID,
    createdBy: uid,
    updatedBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export interface BatchFormInput {
  id?: string;
  batchCode: string;
  exercise: number;
  salesStartDate: string;
  salesEndDate: string;
  pcpScheduleDate: string;
  collectiveVacationDays: number;
  weeklyPieceGoal: number;
  weeklyUpGoal: number;
  baseWeeklyHours: number;
  line1LeadDays: number;
  line2ExtraDays: number;
  line1ExpStart: string;
  line1ExpEnd: string;
  line1PieceGoal?: number;
  line1UpGoal?: number;
  line2ExpStart: string;
  line2ExpEnd: string;
  line2PieceGoal?: number;
  line2UpGoal?: number;
  linkedMainBatchCode?: string;
  notes: string;
  status: BatchStatus;
}

export interface CalendarExceptionInput {
  id?: string;
  date: string;
  endDate: string;
  type: CalendarExceptionType;
  workdayWeight: number;
  title: string;
  scope?: CalendarScope;
  swappedWithDate: string;
  notes: string;
}

export interface TeamVacationInput {
  id?: string;
  kind: TeamVacationKind;
  employeeName: string;
  sector: CalendarScope;
  startDate: string;
  endDate: string;
  notes: string;
}

export interface SectorEmployeeInput {
  id?: string;
  name: string;
  sector: CalendarScope;
  roleTitle: string;
}

export interface SpecialDeadlineInput {
  id?: string;
  batchCode: string;
  pedido: string;
  specialLoadDate: string; // YYYY-MM-DD
  specialLoadWeekLabel?: string;
  category: string;
  productionBookPage: string;
  source?: SpecialDeadlineSource;
  notes?: string;
}

export function usePcpData(uid: string | null, realRole: UserRole) {
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [specialDeadlines, setSpecialDeadlines] = useState<BatchSpecialDeadline[]>([]);
  const [calendarExceptions, setCalendarExceptions] = useState<FactoryCalendarException[]>([]);
  const [teamVacations, setTeamVacations] = useState<TeamVacationRecord[]>([]);
  const [sectorEmployees, setSectorEmployees] = useState<SectorEmployee[]>([]);
  const [interSectorRequests, setInterSectorRequests] = useState<InterSectorRequest[]>([]);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [productRoutings, setProductRoutings] = useState<ProductRouting[]>([]);
  const [goalSettings, setGoalSettings] = useState<PcpGoalSettings>(readCachedGoalSettings);
  const [sectorHeadcounts, setSectorHeadcounts] = useState<SectorHeadcountMap>(
    readCachedSectorHeadcounts,
  );
  const [userProfiles, setUserProfiles] = useState<UserProfile[]>([]);
  const [roleDirectory, setRoleDirectory] = useState<RoleDirectoryEntry[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!uid) {
      setBatches([]);
      setSpecialDeadlines([]);
      setCalendarExceptions([]);
      setTeamVacations([]);
      setSectorEmployees([]);
      setInterSectorRequests([]);
      setBatchItems([]);
      setProductRoutings([]);
      setUserProfiles([]);
      setRoleDirectory([]);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    let loadedBatches = false;
    let loadedDeadlines = false;
    let loadedCalendar = false;
    let loadedItems = false;

    const markReady = () => {
      if (loadedBatches && loadedDeadlines && loadedCalendar && loadedItems) {
        setLoadingData(false);
      }
    };

    const qBatches = query(
      collection(db, 'production_batches'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubBatches = onSnapshot(
      qBatches,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductionBatch, 'id'>) }))
          .sort((a, b) => a.pcpScheduleDate.localeCompare(b.pcpScheduleDate) || a.batchCode.localeCompare(b.batchCode));
        setBatches(list);
        loadedBatches = true;
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'production_batches'),
    );

    const qDeadlines = query(
      collection(db, 'batch_special_deadlines'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubDeadlines = onSnapshot(
      qDeadlines,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<BatchSpecialDeadline, 'id'>) }))
          .sort(
            (a, b) =>
              a.specialLoadDate.localeCompare(b.specialLoadDate) ||
              a.pedido.localeCompare(b.pedido),
          );
        setSpecialDeadlines(list);
        loadedDeadlines = true;
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'batch_special_deadlines'),
    );

    const qCal = query(
      collection(db, 'factory_calendar'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubCal = onSnapshot(
      qCal,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<FactoryCalendarException, 'id'>) }))
          .sort((a, b) => a.date.localeCompare(b.date));
        setCalendarExceptions(list);
        loadedCalendar = true;
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'factory_calendar'),
    );

    const qVacations = query(
      collection(db, 'team_vacations'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubVacations = onSnapshot(
      qVacations,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TeamVacationRecord, 'id'>) }))
          .sort((a, b) => a.startDate.localeCompare(b.startDate));
        setTeamVacations(list);
      },
      (err) => {
        console.warn('[Calendar] Falha ao ouvir team_vacations:', err);
      },
    );

    const qEmployees = query(
      collection(db, 'sector_employees'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubEmployees = onSnapshot(
      qEmployees,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SectorEmployee, 'id'>) }))
          .sort(
            (a, b) =>
              a.sector.localeCompare(b.sector, 'pt-BR') ||
              a.name.localeCompare(b.name, 'pt-BR'),
          );
        setSectorEmployees(list);
      },
      (err) => {
        console.warn('[Calendar] Falha ao ouvir sector_employees:', err);
      },
    );

    const qInterSector = query(
      collection(db, 'inter_sector_requests'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubInterSector = onSnapshot(
      qInterSector,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<InterSectorRequest, 'id'>) }))
          .sort((a, b) => {
            const aOpen = a.status !== 'concluido' ? 0 : 1;
            const bOpen = b.status !== 'concluido' ? 0 : 1;
            if (aOpen !== bOpen) return aOpen - bOpen;
            return (b.requestedAt || '').localeCompare(a.requestedAt || '');
          });
        setInterSectorRequests(list);
      },
      (err) => {
        console.warn('[InterSector] Falha ao ouvir inter_sector_requests:', err);
      },
    );

    const qItems = query(
      collection(db, 'batch_items'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubItems = onSnapshot(
      qItems,
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Omit<BatchItem, 'id'>;
            return {
              id: d.id,
              ...raw,
              tipoFabricacao: normalizeFabricationType(raw.tipoFabricacao),
            };
          })
          .sort(
            (a, b) =>
              a.lote.localeCompare(b.lote) ||
              getPrimaryOrderNumber(a).localeCompare(getPrimaryOrderNumber(b)),
          );
        setBatchItems(list);
        loadedItems = true;
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'batch_items'),
    );

    const qRoutings = query(
      collection(db, 'product_routings'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubRoutings = onSnapshot(
      qRoutings,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductRouting, 'id'>) }))
          .sort((a, b) => a.productCode.localeCompare(b.productCode));
        setProductRoutings(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'product_routings'),
    );

    const settingsDocRef = doc(db, 'pcp_settings', 'goal_defaults');
    const unsubSettings = onSnapshot(
      settingsDocRef,
      (snap) => {
        if (!snap.exists()) return;
        const raw = snap.data() as Partial<PcpGoalSettings>;
        const next: PcpGoalSettings = {
          regularPieceGoal:
            typeof raw.regularPieceGoal === 'number' && Number.isFinite(raw.regularPieceGoal) && raw.regularPieceGoal >= 0
              ? raw.regularPieceGoal
              : DEFAULT_PCP_GOAL_SETTINGS.regularPieceGoal,
          regularUpGoal:
            typeof raw.regularUpGoal === 'number' && Number.isFinite(raw.regularUpGoal) && raw.regularUpGoal >= 0
              ? raw.regularUpGoal
              : DEFAULT_PCP_GOAL_SETTINGS.regularUpGoal,
          assistancePieceGoal:
            typeof raw.assistancePieceGoal === 'number' && Number.isFinite(raw.assistancePieceGoal) && raw.assistancePieceGoal >= 0
              ? raw.assistancePieceGoal
              : DEFAULT_PCP_GOAL_SETTINGS.assistancePieceGoal,
          assistanceUpGoal:
            typeof raw.assistanceUpGoal === 'number' && Number.isFinite(raw.assistanceUpGoal) && raw.assistanceUpGoal >= 0
              ? raw.assistanceUpGoal
              : DEFAULT_PCP_GOAL_SETTINGS.assistanceUpGoal,
        };
        setGoalSettings(next);
        try {
          window.localStorage.setItem(GOAL_SETTINGS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      },
      (err) => {
        console.warn('[Settings] Falha ao ouvir pcp_settings/goal_defaults:', err);
      },
    );

    const headcountsDocRef = doc(db, 'pcp_settings', 'sector_headcounts');
    const unsubHeadcounts = onSnapshot(
      headcountsDocRef,
      (snap) => {
        if (!snap.exists()) return;
        const raw = snap.data() as { headcounts?: unknown };
        const next = sanitizeSectorHeadcounts(raw.headcounts);
        setSectorHeadcounts(next);
        try {
          window.localStorage.setItem(SECTOR_HEADCOUNTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      },
      (err) => {
        console.warn('[Settings] Falha ao ouvir pcp_settings/sector_headcounts:', err);
      },
    );

    return () => {
      unsubBatches();
      unsubDeadlines();
      unsubCal();
      unsubVacations();
      unsubEmployees();
      unsubInterSector();
      unsubItems();
      unsubRoutings();
      unsubSettings();
      unsubHeadcounts();
    };
  }, [uid, realRole]);

  // -------------------------------------------------------------------------
  // Automatic Admin Maintenance (one-time per session after initial data load):
  // 1) Auto-register Mafra-SC collective vacation (18/12/2026 to 10/01/2027)
  // 2) Auto-migrate special deadlines still holding internal PEDIDO to PEDIDO CLIENTE/REPRE
  // -------------------------------------------------------------------------
  const didEnsureMafraVacationRef = useRef(false);
  const didMigrateOrderNumbersRef = useRef(false);

  useEffect(() => {
    if (!uid || loadingData || realRole !== 'admin_pcp') return;

    if (!didEnsureMafraVacationRef.current) {
      didEnsureMafraVacationRef.current = true;
      const alreadyCovered = calendarExceptions.some(
        (ex) =>
          ex.type === 'ferias_coletivas' &&
          ex.date <= OFFICIAL_MAFRA_VACATION.date &&
          (ex.endDate || ex.date) >= OFFICIAL_MAFRA_VACATION.endDate,
      );
      if (!alreadyCovered) {
        const legacyDoc = calendarExceptions.find(
          (ex) =>
            ex.id === 'ferias_coletivas_2026_12_21' ||
            (ex.type === 'ferias_coletivas' &&
              ex.date >= '2026-12-15' &&
              ex.date <= '2026-12-31'),
        );
        if (legacyDoc) {
          void updateDoc(doc(db, 'factory_calendar', legacyDoc.id), {
            date: OFFICIAL_MAFRA_VACATION.date,
            endDate: OFFICIAL_MAFRA_VACATION.endDate,
            type: 'ferias_coletivas',
            workdayWeight: 0,
            title: OFFICIAL_MAFRA_VACATION.title,
            swappedWithDate: '',
            notes: OFFICIAL_MAFRA_VACATION.notes,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking background sync; built-in calendar floor already enforces the range
          });
        } else {
          void setDoc(doc(db, 'factory_calendar', OFFICIAL_MAFRA_VACATION.id), {
            date: OFFICIAL_MAFRA_VACATION.date,
            endDate: OFFICIAL_MAFRA_VACATION.endDate,
            type: 'ferias_coletivas',
            workdayWeight: 0,
            title: OFFICIAL_MAFRA_VACATION.title,
            swappedWithDate: '',
            notes: OFFICIAL_MAFRA_VACATION.notes,
            tenantId: TENANT_ID,
            createdBy: uid,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking background sync
          });
        }
      }
    }

    if (!didMigrateOrderNumbersRef.current && batchItems.length > 0 && specialDeadlines.length > 0) {
      didMigrateOrderNumbersRef.current = true;
      const repByBatchInternal = new Map<string, string>();
      const repByInternal = new Map<string, string>();
      for (const item of batchItems) {
        const rep = String(item.pedidoClienteRep || '').trim();
        const internal = String(item.pedido || '').trim();
        if (!rep || !internal || rep.toUpperCase() === internal.toUpperCase()) continue;
        repByBatchInternal.set(`${item.lote.trim().toUpperCase()}__${internal.toUpperCase()}`, rep);
        repByInternal.set(internal.toUpperCase(), rep);
      }

      const updates: Array<{ id: string; nextPedido: string }> = [];
      for (const sd of specialDeadlines) {
        const sdPed = sd.pedido.trim().toUpperCase();
        const resolvedRep =
          repByBatchInternal.get(`${sd.batchCode.trim().toUpperCase()}__${sdPed}`) ??
          repByInternal.get(sdPed);
        if (resolvedRep && resolvedRep.toUpperCase() !== sdPed) {
          updates.push({ id: sd.id, nextPedido: truncateStr(resolvedRep, 64) });
        }
      }

      if (updates.length > 0) {
        const wb = writeBatch(db);
        for (const u of updates.slice(0, 350)) {
          wb.update(doc(db, 'batch_special_deadlines', u.id), {
            pedido: u.nextPedido,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        }
        void wb.commit().catch(() => {
          // Non-blocking background migration
        });
      }
    }
  }, [uid, loadingData, realRole, calendarExceptions, batchItems, specialDeadlines]);

  const saveSectorHeadcounts = useCallback(
    async (nextMap: SectorHeadcountMap) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem alterar o quadro de funcionários dos setores.');
      }
      const clean = sanitizeSectorHeadcounts(nextMap);
      setSectorHeadcounts(clean);
      try {
        window.localStorage.setItem(SECTOR_HEADCOUNTS_STORAGE_KEY, JSON.stringify(clean));
      } catch {
        // Ignore storage quota errors
      }
      try {
        await setDoc(
          doc(db, 'pcp_settings', 'sector_headcounts'),
          {
            headcounts: clean,
            tenantId: TENANT_ID,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'pcp_settings/sector_headcounts');
      }
    },
    [uid, realRole],
  );

  const saveGoalSettings = useCallback(
    async (
      partial: Partial<PcpGoalSettings>,
      options?: { applyToExistingAssistance?: boolean },
    ): Promise<{ updatedAssistanceBatches: number }> => {
      const next: PcpGoalSettings = {
        regularPieceGoal: Math.min(
          500000,
          Math.max(0, Math.round(Number(partial.regularPieceGoal ?? goalSettings.regularPieceGoal) || 0)),
        ),
        regularUpGoal: Math.min(
          500000,
          Math.max(
            0,
            Math.round((Number(partial.regularUpGoal ?? goalSettings.regularUpGoal) || 0) * 10) / 10,
          ),
        ),
        assistancePieceGoal: Math.min(
          500000,
          Math.max(
            0,
            Math.round(Number(partial.assistancePieceGoal ?? goalSettings.assistancePieceGoal) || 0),
          ),
        ),
        assistanceUpGoal: Math.min(
          500000,
          Math.max(
            0,
            Math.round(
              (Number(partial.assistanceUpGoal ?? goalSettings.assistanceUpGoal) || 0) * 10,
            ) / 10,
          ),
        ),
      };

      setGoalSettings(next);
      try {
        window.localStorage.setItem(GOAL_SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }

      if (!uid) return { updatedAssistanceBatches: 0 };

      try {
        await setDoc(
          doc(db, 'pcp_settings', 'goal_defaults'),
          {
            ...next,
            tenantId: TENANT_ID,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (err) {
        console.warn('[Settings] Erro ao persistir pcp_settings/goal_defaults no Firestore:', err);
      }

      let updatedAssistanceBatches = 0;
      if (options?.applyToExistingAssistance) {
        const assistBatches = batches.filter((b) => isTechnicalAssistanceBatch(b.batchCode));
        if (assistBatches.length > 0) {
          const CHUNK_SIZE = 250;
          try {
            for (let i = 0; i < assistBatches.length; i += CHUNK_SIZE) {
              const slice = assistBatches.slice(i, i + CHUNK_SIZE);
              const wb = writeBatch(db);
              for (const b of slice) {
                wb.update(doc(db, 'production_batches', b.id), {
                  weeklyPieceGoal: next.assistancePieceGoal,
                  weeklyUpGoal: next.assistanceUpGoal,
                  line2ExtraDays: 0,
                  line2ExpStart: b.line1ExpStart || '',
                  line2ExpEnd: b.line1ExpEnd || '',
                  updatedBy: uid,
                  updatedAt: serverTimestamp(),
                });
              }
              await wb.commit();
              updatedAssistanceBatches += slice.length;
            }
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, 'production_batches');
          }
        }
      }

      return { updatedAssistanceBatches };
    },
    [uid, goalSettings, batches],
  );

  // -------------------------------------------------------------------------
  // Module 1: Production Batches CRUD
  // -------------------------------------------------------------------------
  const saveBatch = useCallback(
    async (input: BatchFormInput) => {
      if (!uid) return;
      const docId = input.id ? sanitizeDocId(input.id) : sanitizeDocId(input.batchCode);
      const ref = doc(db, 'production_batches', docId);
      const existing = batches.find((b) => b.id === docId);
      const cls = classifyBatchByCode(input.batchCode);
      const unifiedWindow = !cls.splitsByLine;

      const totalPieces = cls.appliesGoal
        ? Math.min(500000, Math.max(0, Number(input.weeklyPieceGoal) || 0))
        : 0;
      const totalUps = cls.appliesGoal
        ? Math.min(500000, Math.max(0, Math.round((Number(input.weeklyUpGoal) || 0) * 10) / 10))
        : 0;

      const cleanL1Start = input.line1ExpStart || '';
      const cleanL1End = input.line1ExpEnd || '';
      const cleanLinkedMain = cls.canLinkToMainBatch
        ? truncateStr(input.linkedMainBatchCode || '', 32)
        : '';

      const baseFields = {
        batchCode: truncateStr(input.batchCode, 32),
        exercise: Math.min(2100, Math.max(2020, Number(input.exercise) || 2027)),
        salesStartDate: input.salesStartDate,
        salesEndDate: input.salesEndDate,
        pcpScheduleDate: input.pcpScheduleDate,
        collectiveVacationDays: Math.min(90, Math.max(0, Number(input.collectiveVacationDays) || 0)),
        weeklyPieceGoal: totalPieces,
        weeklyUpGoal: totalUps,
        baseWeeklyHours: Math.min(168, Math.max(1, Number(input.baseWeeklyHours) || 42)),
        line1LeadDays: Math.min(365, Math.max(1, Number(input.line1LeadDays) || 62)),
        line2ExtraDays: unifiedWindow ? 0 : Math.min(120, Math.max(0, Number(input.line2ExtraDays) || 7)),
        line1ExpStart: cleanL1Start,
        line1ExpEnd: cleanL1End,
        line2ExpStart: unifiedWindow ? cleanL1Start : input.line2ExpStart || '',
        line2ExpEnd: unifiedWindow ? cleanL1End : input.line2ExpEnd || '',
        linkedMainBatchCode: cleanLinkedMain,
        notes: truncateStr(input.notes, 500),
        status: input.status,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existing) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, {
            ...baseFields,
            tenantId: TENANT_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `production_batches/${docId}`,
        );
      }
    },
    [uid, batches],
  );

  const updateBatchRealized = useCallback(
    async (batchId: string, realizedPieces: number, realizedUps: number) => {
      if (!uid) return;
      const cleanPieces = Math.min(500000, Math.max(0, Math.round(Number(realizedPieces) || 0)));
      const cleanUps = Math.min(
        500000,
        Math.max(0, Math.round((Number(realizedUps) || 0) * 10) / 10),
      );
      try {
        await updateDoc(doc(db, 'production_batches', batchId), {
          realizedPieces: cleanPieces,
          realizedUps: cleanUps,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `production_batches/${batchId}`);
      }
    },
    [uid],
  );

  const deleteBatch = useCallback(
    async (batchId: string, batchCodeOverride?: string) => {
      const targetBatch = batches.find((b) => b.id === batchId);
      const normalizedCode = (batchCodeOverride ?? targetBatch?.batchCode ?? '')
        .trim()
        .toUpperCase();

      const refsToDelete = [doc(db, 'production_batches', batchId)];

      if (normalizedCode) {
        for (const item of batchItems) {
          if (item.lote.trim().toUpperCase() === normalizedCode) {
            refsToDelete.push(doc(db, 'batch_items', item.id));
          }
        }
        for (const sd of specialDeadlines) {
          if (sd.batchCode.trim().toUpperCase() === normalizedCode) {
            refsToDelete.push(doc(db, 'batch_special_deadlines', sd.id));
          }
        }
      }

      const CHUNK_SIZE = 400;
      try {
        for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
          const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
          const wb = writeBatch(db);
          for (const ref of chunk) {
            wb.delete(ref);
          }
          await wb.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `production_batches/${batchId}`);
      }
    },
    [batches, batchItems, specialDeadlines],
  );

  // -------------------------------------------------------------------------
  // Module 1B: Batch Special Deadlines (Pedidos com Prazo Especial / Turbo)
  // -------------------------------------------------------------------------
  const saveSpecialDeadline = useCallback(
    async (input: SpecialDeadlineInput) => {
      if (!uid) return;
      const docId = input.id
        ? sanitizeDocId(input.id)
        : sanitizeDocId(`${input.batchCode}_${input.pedido}_${Date.now().toString(36)}`);
      const ref = doc(db, 'batch_special_deadlines', docId);
      const existing = specialDeadlines.find((d) => d.id === docId);

      const weekLabel =
        truncateStr(input.specialLoadWeekLabel, 64) ||
        formatSpecialWeekLabel(input.specialLoadDate);

      const baseFields = {
        batchCode: truncateStr(input.batchCode, 32),
        pedido: truncateStr(input.pedido, 64),
        specialLoadDate: input.specialLoadDate,
        specialLoadWeekLabel: weekLabel,
        category: truncateStr(input.category, 160),
        productionBookPage: truncateStr(input.productionBookPage, 24),
        source: (input.source ?? 'manual') as SpecialDeadlineSource,
        notes: truncateStr(input.notes ?? '', 300),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existing) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, {
            ...baseFields,
            tenantId: TENANT_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `batch_special_deadlines/${docId}`,
        );
      }
    },
    [uid, specialDeadlines],
  );

  const bulkSaveSpecialDeadlines = useCallback(
    async (inputs: SpecialDeadlineInput[]) => {
      if (!uid || inputs.length === 0) return;
      const existingByKey = new Set(
        specialDeadlines.map(
          (d) => `${d.batchCode.trim().toUpperCase()}__${d.pedido.trim().toUpperCase()}`,
        ),
      );
      const wb = writeBatch(db);
      let added = 0;

      for (const input of inputs) {
        const key = `${input.batchCode.trim().toUpperCase()}__${input.pedido.trim().toUpperCase()}`;
        if (existingByKey.has(key)) continue;
        existingByKey.add(key);

        const docId = sanitizeDocId(`sd_${input.batchCode}_${input.pedido}`);
        const weekLabel =
          truncateStr(input.specialLoadWeekLabel, 64) ||
          formatSpecialWeekLabel(input.specialLoadDate);

        wb.set(doc(db, 'batch_special_deadlines', docId), {
          batchCode: truncateStr(input.batchCode, 32),
          pedido: truncateStr(input.pedido, 64),
          specialLoadDate: input.specialLoadDate,
          specialLoadWeekLabel: weekLabel,
          category: truncateStr(input.category, 160),
          productionBookPage: truncateStr(input.productionBookPage, 24),
          source: (input.source ?? 'planilha') as SpecialDeadlineSource,
          notes: truncateStr(input.notes ?? '', 300),
          tenantId: TENANT_ID,
          createdBy: uid,
          updatedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        added++;
      }

      if (added === 0) return;

      try {
        await wb.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'batch_special_deadlines');
      }
    },
    [uid, specialDeadlines],
  );

  const deleteSpecialDeadline = useCallback(async (deadlineId: string) => {
    try {
      await deleteDoc(doc(db, 'batch_special_deadlines', deadlineId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `batch_special_deadlines/${deadlineId}`);
    }
  }, []);

  const seedInitialBatches = useCallback(async () => {
    if (!uid) return;
    const starterBatches: BatchFormInput[] = [
      {
        batchCode: '27/0001',
        exercise: 2027,
        salesStartDate: '2026-12-14',
        salesEndDate: '2027-01-08',
        pcpScheduleDate: '2027-01-12',
        collectiveVacationDays: 20,
        weeklyPieceGoal: 1600,
        weeklyUpGoal: 2240,
        baseWeeklyHours: 42,
        line1LeadDays: 62,
        line2ExtraDays: 7,
        line1ExpStart: '2027-03-15',
        line1ExpEnd: '2027-03-19',
        line1PieceGoal: 1200,
        line1UpGoal: 1680,
        line2ExpStart: '2027-03-22',
        line2ExpEnd: '2027-03-26',
        line2PieceGoal: 400,
        line2UpGoal: 560,
        notes: 'Retorno de férias coletivas — rampa inicial de produção.',
        status: 'programado',
      },
      {
        batchCode: '27/0011',
        exercise: 2027,
        salesStartDate: '2027-01-11',
        salesEndDate: '2027-01-15',
        pcpScheduleDate: '2027-01-19',
        collectiveVacationDays: 0,
        weeklyPieceGoal: 3000,
        weeklyUpGoal: 4200,
        baseWeeklyHours: 42,
        line1LeadDays: 62,
        line2ExtraDays: 7,
        line1ExpStart: '2027-03-22',
        line1ExpEnd: '2027-03-26',
        line1PieceGoal: 2250,
        line1UpGoal: 3150,
        line2ExpStart: '2027-03-29',
        line2ExpEnd: '2027-04-02',
        line2PieceGoal: 750,
        line2UpGoal: 1050,
        notes: 'Semana regular jornada 5x2 (42h).',
        status: 'programado',
      },
      {
        batchCode: '27/0021',
        exercise: 2027,
        salesStartDate: '2027-01-18',
        salesEndDate: '2027-01-22',
        pcpScheduleDate: '2027-01-26',
        collectiveVacationDays: 0,
        weeklyPieceGoal: 3000,
        weeklyUpGoal: 4200,
        baseWeeklyHours: 42,
        line1LeadDays: 62,
        line2ExtraDays: 7,
        line1ExpStart: '2027-03-29',
        line1ExpEnd: '2027-04-02',
        line1PieceGoal: 2250,
        line1UpGoal: 3150,
        line2ExpStart: '2027-04-05',
        line2ExpEnd: '2027-04-09',
        line2PieceGoal: 750,
        line2UpGoal: 1050,
        notes: 'Semana regular jornada 5x2 (42h).',
        status: 'planejado',
      },
      {
        batchCode: '27/0031',
        exercise: 2027,
        salesStartDate: '2027-01-25',
        salesEndDate: '2027-01-29',
        pcpScheduleDate: '2027-02-02',
        collectiveVacationDays: 0,
        weeklyPieceGoal: 3000,
        weeklyUpGoal: 4200,
        baseWeeklyHours: 42,
        line1LeadDays: 62,
        line2ExtraDays: 7,
        line1ExpStart: '2027-04-05',
        line1ExpEnd: '2027-04-09',
        line1PieceGoal: 2250,
        line1UpGoal: 3150,
        line2ExpStart: '2027-04-12',
        line2ExpEnd: '2027-04-16',
        line2PieceGoal: 750,
        line2UpGoal: 1050,
        notes: 'Semana regular jornada 5x2 (42h).',
        status: 'planejado',
      },
      {
        batchCode: '27/0041',
        exercise: 2027,
        salesStartDate: '2027-02-01',
        salesEndDate: '2027-02-05',
        pcpScheduleDate: '2027-02-09',
        collectiveVacationDays: 0,
        weeklyPieceGoal: 2400,
        weeklyUpGoal: 3360,
        baseWeeklyHours: 42,
        line1LeadDays: 62,
        line2ExtraDays: 7,
        line1ExpStart: '2027-04-12',
        line1ExpEnd: '2027-04-16',
        line1PieceGoal: 1800,
        line1UpGoal: 2520,
        line2ExpStart: '2027-04-19',
        line2ExpEnd: '2027-04-23',
        line2PieceGoal: 600,
        line2UpGoal: 840,
        notes: 'Semana com ajuste de feriado de Carnaval.',
        status: 'planejado',
      },
    ];

    try {
      const wb = writeBatch(db);
      const existingIds = new Set(batches.map((b) => b.id));
      for (const b of starterBatches) {
        const docId = sanitizeDocId(b.batchCode);
        if (existingIds.has(docId)) continue;
        wb.set(doc(db, 'production_batches', docId), {
          ...b,
          tenantId: TENANT_ID,
          createdBy: uid,
          updatedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await wb.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'production_batches');
    }
  }, [uid, batches]);

  // -------------------------------------------------------------------------
  // Module 2: Factory Calendar Exceptions & Team Vacations CRUD (PCP-ONLY)
  // -------------------------------------------------------------------------
  const saveCalendarException = useCallback(
    async (input: CalendarExceptionInput) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem cadastrar ou alterar feriados e calendário fabril.');
      }
      const docId = input.id
        ? sanitizeDocId(input.id)
        : sanitizeDocId(`${input.type}_${input.date}_${Date.now().toString(36)}`);
      const ref = doc(db, 'factory_calendar', docId);
      const existing = calendarExceptions.find((c) => c.id === docId);

      const weight =
        input.type === 'meio_turno'
          ? 0.5
          : input.type === 'feriado' || input.type === 'ponte' || input.type === 'ferias_coletivas'
            ? 0
            : input.workdayWeight === 0 || input.workdayWeight === 0.5 || input.workdayWeight === 1
              ? input.workdayWeight
              : 1;

      const normalizedEndDate =
        (input.type === 'ferias_coletivas' ||
          input.type === 'feriado' ||
          input.type === 'ponte') &&
        input.endDate &&
        input.endDate > input.date
          ? input.endDate
          : '';

      const baseFields = {
        date: input.date,
        endDate: normalizedEndDate,
        type: input.type,
        workdayWeight: weight,
        title: truncateStr(input.title, 120),
        scope: (truncateStr(input.scope || 'fabrica_geral', 64) || 'fabrica_geral') as CalendarScope,
        swappedWithDate: input.type === 'troca_feriado' ? input.swappedWithDate : '',
        notes: truncateStr(input.notes, 300),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existing) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, {
            ...baseFields,
            tenantId: TENANT_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `factory_calendar/${docId}`,
        );
      }
    },
    [uid, realRole, calendarExceptions],
  );

  const deleteCalendarException = useCallback(
    async (id: string) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem excluir exceções do calendário fabril.');
      }
      try {
        await deleteDoc(doc(db, 'factory_calendar', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `factory_calendar/${id}`);
      }
    },
    [uid, realRole],
  );

  const saveSectorEmployee = useCallback(
    async (input: SectorEmployeeInput) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem cadastrar ou editar funcionários dos setores.');
      }
      const cleanName = truncateStr(input.name, 120);
      const cleanSector = truncateStr(input.sector, 64) as CalendarScope;
      const cleanRole = truncateStr(input.roleTitle ?? '', 100);
      if (!cleanName || !cleanSector) {
        throw new Error('Informe o nome do funcionário e o setor.');
      }
      const docId = input.id
        ? sanitizeDocId(input.id)
        : sanitizeDocId(`emp_${cleanSector}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
      const ref = doc(db, 'sector_employees', docId);
      const existing = sectorEmployees.find((e) => e.id === docId);

      const baseFields = {
        name: cleanName,
        sector: cleanSector,
        roleTitle: cleanRole,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existing) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, {
            ...baseFields,
            tenantId: TENANT_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `sector_employees/${docId}`,
        );
      }
    },
    [uid, realRole, sectorEmployees],
  );

  const deleteSectorEmployee = useCallback(
    async (employeeId: string) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem remover funcionários do quadro.');
      }
      try {
        await deleteDoc(doc(db, 'sector_employees', employeeId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `sector_employees/${employeeId}`);
      }
    },
    [uid, realRole],
  );

  const saveTeamVacation = useCallback(
    async (input: TeamVacationInput) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem cadastrar ou alterar férias e afastamentos.');
      }
      const startDate = input.startDate;
      const isCollective = input.kind === 'coletiva' || input.kind === 'setor';
      const rawEnd = (input.endDate ?? '').trim();
      const endDate = rawEnd
        ? rawEnd >= startDate
          ? rawEnd
          : startDate
        : isCollective
          ? startDate
          : '';
      const docId = input.id
        ? sanitizeDocId(input.id)
        : sanitizeDocId(`vac_${input.kind}_${input.sector}_${startDate}_${Date.now().toString(36)}`);
      const ref = doc(db, 'team_vacations', docId);
      const existing = teamVacations.find((v) => v.id === docId);

      const baseFields = {
        kind: input.kind,
        employeeName: truncateStr(input.employeeName, 120),
        sector: (truncateStr(
          input.sector || (input.kind === 'coletiva' ? 'fabrica_geral' : 'tampos'),
          64,
        ) || (input.kind === 'coletiva' ? 'fabrica_geral' : 'tampos')) as CalendarScope,
        startDate,
        endDate,
        notes: truncateStr(input.notes, 300),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existing) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, {
            ...baseFields,
            tenantId: TENANT_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `team_vacations/${docId}`,
        );
      }
    },
    [uid, realRole, teamVacations],
  );

  const deleteTeamVacation = useCallback(
    async (id: string) => {
      if (!uid || realRole !== 'admin_pcp') {
        throw new Error('Somente perfis PCP podem excluir registros de férias.');
      }
      try {
        await deleteDoc(doc(db, 'team_vacations', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `team_vacations/${id}`);
      }
    },
    [uid, realRole],
  );

  const seedDefaultCalendarExceptions = useCallback(
    async (year: number) => {
      if (!uid) return;
      const defaults: Array<Omit<CalendarExceptionInput, 'id'> & { slug: string }> = [
        {
          slug:
            year === 2027
              ? OFFICIAL_MAFRA_VACATION.id
              : `ferias_coletivas_mafra_${year - 1}_${year}`,
          date: `${year - 1}-12-18`,
          endDate: `${year}-01-10`,
          type: 'ferias_coletivas',
          workdayWeight: 0,
          title: `Férias Coletivas Mafra-SC (18/12/${year - 1} a 10/01/${year})`,
          swappedWithDate: '',
          notes: `Parada fabril coletiva Mafra-SC (18/12/${year - 1} a 10/01/${year}) · Retorno das atividades em 11/01/${year}.`,
        },
        {
          slug: `carnaval_${year}_02_09`,
          date: `${year}-02-09`,
          endDate: '',
          type: 'feriado',
          workdayWeight: 0,
          title: 'Carnaval (Terça-feira)',
          swappedWithDate: '',
          notes: 'Sem expediente fabril.',
        },
        {
          slug: `sexta_santa_${year}_03_26`,
          date: `${year}-03-26`,
          endDate: '',
          type: 'feriado',
          workdayWeight: 0,
          title: 'Sexta-feira Santa',
          swappedWithDate: '',
          notes: 'Feriado nacional.',
        },
        {
          slug: `troca_tiradentes_${year}_04_21`,
          date: `${year}-04-21`,
          endDate: '',
          type: 'troca_feriado',
          workdayWeight: 1,
          title: 'Tiradentes — Trocado pelo dia 19/04',
          swappedWithDate: `${year}-04-19`,
          notes: 'Dia 21/04 trabalhado integralmente (1,0 dia útil); folga compensada em 19/04 (0,0 dia).',
        },
        {
          slug: `meio_turno_${year}_04_30`,
          date: `${year}-04-30`,
          endDate: '',
          type: 'meio_turno',
          workdayWeight: 0.5,
          title: 'Véspera Dia do Trabalho — Jornada até 11:30',
          swappedWithDate: '',
          notes: 'Meio turno fabril com peso de 0,5 dia útil.',
        },
        {
          slug: `dia_trabalho_${year}_05_01`,
          date: `${year}-05-01`,
          endDate: '',
          type: 'feriado',
          workdayWeight: 0,
          title: 'Dia Mundial do Trabalho',
          swappedWithDate: '',
          notes: 'Feriado nacional.',
        },
      ];

      try {
        const wb = writeBatch(db);
        for (const item of defaults) {
          const docId = sanitizeDocId(item.slug);
          wb.set(doc(db, 'factory_calendar', docId), {
            date: item.date,
            endDate: item.endDate,
            type: item.type,
            workdayWeight: item.workdayWeight,
            title: item.title,
            swappedWithDate: item.swappedWithDate,
            notes: item.notes,
            tenantId: TENANT_ID,
            createdBy: uid,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await wb.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'factory_calendar');
      }
    },
    [uid],
  );

  // -------------------------------------------------------------------------
  // Force-reload batches & items directly from Firestore (called immediately after import)
  const refreshScheduleData = useCallback(async () => {
    if (!uid) return { batchesCount: 0, itemsCount: 0 };
    const [batchesSnap, itemsSnap, routingsSnap] = await Promise.all([
      getDocs(query(collection(db, 'production_batches'), where('tenantId', '==', TENANT_ID))),
      getDocs(query(collection(db, 'batch_items'), where('tenantId', '==', TENANT_ID))),
      getDocs(query(collection(db, 'product_routings'), where('tenantId', '==', TENANT_ID))),
    ]);

    const nextBatches = batchesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductionBatch, 'id'>) }))
      .sort(
        (a, b) =>
          a.pcpScheduleDate.localeCompare(b.pcpScheduleDate) ||
          a.batchCode.localeCompare(b.batchCode),
      );

    const nextItems = itemsSnap.docs
      .map((d) => {
        const raw = d.data() as Omit<BatchItem, 'id'>;
        return {
          id: d.id,
          ...raw,
          tipoFabricacao: normalizeFabricationType(raw.tipoFabricacao),
        };
      })
      .sort(
        (a, b) =>
          a.lote.localeCompare(b.lote) ||
          getPrimaryOrderNumber(a).localeCompare(getPrimaryOrderNumber(b)),
      );

    const nextRoutings = routingsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductRouting, 'id'>) }))
      .sort((a, b) => a.productCode.localeCompare(b.productCode));

    setBatches(nextBatches);
    setBatchItems(nextItems);
    setProductRoutings(nextRoutings);

    return { batchesCount: nextBatches.length, itemsCount: nextItems.length };
  }, [uid]);

  // -------------------------------------------------------------------------
  // Module 3: Importação Geral (Auto-create new batches + Upsert by ISN Item Lote)
  // -------------------------------------------------------------------------
  const importBatchItemsChunked = useCallback(
    async (
      rows: ParsedSpreadsheetRow[],
      onProgress?: (done: number, total: number, statusLabel?: string) => void,
    ): Promise<BatchImportResult> => {
      onProgress?.(0, rows.length, 'Verificando autenticação ativa no Firebase...');
      const activeUid = await ensureAuthenticatedUser(uid);

      const MAX_BATCH_OPS = 250; // Strictly <= 250 operations per writeBatch (Firestore limit = 500)

      const VALID_STAGE_SECTORS = new Set([
        'marcenaria',
        'tampos',
        'montagem',
        'pintura',
        'tapecaria',
        'expedicao',
        'almoxarifado',
      ]);
      const VALID_ETAPAS = new Set(['A', 'B', 'C', 'D', 'E']);

      const sanitizeStagesForRules = (stages: RoutingStage[] | undefined): RoutingStage[] => {
        const out: RoutingStage[] = [];
        for (const st of stages || []) {
          if (!st || out.length >= 16) break;
          const key = truncateStr(st.key, 48);
          if (!key || !VALID_ETAPAS.has(st.etapa) || !VALID_STAGE_SECTORS.has(st.sector)) {
            continue;
          }
          out.push({
            key,
            etapa: st.etapa,
            sector: st.sector,
            subAssembly: truncateStr(st.subAssembly, 120),
            parallel: Boolean(st.parallel),
          });
        }
        return out;
      };

      const sanitizeOptionalDate = (val: string | undefined): string => {
        const s = String(val || '').trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
      };

      const clampNum = (val: unknown, max: number): number => {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0) return 0;
        return Math.min(max, n);
      };

      const sanitizeSpecialStatus = (val: unknown): SpecialStatus => {
        if (typeof val === 'string' && VALID_SPECIAL_STATUSES.has(val as SpecialStatus)) {
          return val as SpecialStatus;
        }
        return 'nao_aplicavel';
      };

      // Deduplicate rows inside the same spreadsheet by ISN Item Lote (last row wins)
      const dedupedMap = new Map<string, ParsedSpreadsheetRow>();
      for (const r of rows) {
        const safeDocId = sanitizeDocId(r.isnItemLote || r.docId || `row_${dedupedMap.size + 1}`);
        dedupedMap.set(safeDocId, { ...r, docId: safeDocId });
      }
      const uniqueRows = Array.from(dedupedMap.values());

      if (uniqueRows.length === 0) {
        throw new Error('Nenhum item válido para importar na planilha.');
      }

      onProgress?.(0, uniqueRows.length, 'Sincronizando registros atuais no Firestore...');

      // Step 0: Authoritative server check of existing batches, items, and routings
      // Prevents stale-cache set() vs update() mismatches (createdAt immutability rule).
      const serverBatchIds = new Set<string>(batches.map((b) => b.id));
      const serverBatchCodes = new Set<string>(
        batches.map((b) => b.batchCode.trim().toUpperCase()),
      );
      const existingById = new Map<string, BatchItem>(batchItems.map((it) => [it.id, it]));
      const existingRoutingIds = new Set<string>(productRoutings.map((pr) => pr.id));
      const routingMemoryMap = new Map<
        string,
        {
          productCode: string;
          description: string;
          etapaA: string;
          etapaB: string;
          etapaC: string;
          etapaD: string;
          etapaE: string;
          routingStages: RoutingStage[];
        }
      >();

      try {
        const [batchesSnap, itemsSnap, routingsSnap] = await Promise.all([
          getDocs(query(collection(db, 'production_batches'), where('tenantId', '==', TENANT_ID))),
          getDocs(query(collection(db, 'batch_items'), where('tenantId', '==', TENANT_ID))),
          getDocs(query(collection(db, 'product_routings'), where('tenantId', '==', TENANT_ID))),
        ]);

        serverBatchIds.clear();
        serverBatchCodes.clear();
        for (const d of batchesSnap.docs) {
          const data = d.data() as Omit<ProductionBatch, 'id'>;
          serverBatchIds.add(d.id);
          if (data.batchCode) serverBatchCodes.add(String(data.batchCode).trim().toUpperCase());
        }

        existingById.clear();
        for (const d of itemsSnap.docs) {
          const data = d.data() as Omit<BatchItem, 'id'>;
          existingById.set(d.id, { id: d.id, ...data });
        }

        existingRoutingIds.clear();
        for (const d of routingsSnap.docs) {
          const pr = { id: d.id, ...(d.data() as Omit<ProductRouting, 'id'>) };
          existingRoutingIds.add(d.id);
          routingMemoryMap.set(d.id, {
            productCode: truncateStr(pr.productCode, 80),
            description: truncateStr(pr.description, 300),
            etapaA: truncateStr(pr.etapaA, 120),
            etapaB: truncateStr(pr.etapaB, 120),
            etapaC: truncateStr(pr.etapaC, 120),
            etapaD: truncateStr(pr.etapaD, 120),
            etapaE: truncateStr(pr.etapaE || '', 120),
            routingStages: sanitizeStagesForRules(pr.routingStages),
          });
        }
      } catch (syncErr) {
        const { code, message } = extractErrorDetails(syncErr);
        console.error('[Import] Falha ao consultar registros existentes no Firestore:', syncErr);
        if (code === 'permission-denied' || code === 'unauthenticated') {
          throw new Error(
            `Sem permissão para acessar o Firestore (${code}): ${message}`,
          );
        }
        // Populate routingMemoryMap from local state if offline/transient read error
        for (const pr of productRoutings) {
          routingMemoryMap.set(pr.id, {
            productCode: truncateStr(pr.productCode, 80),
            description: truncateStr(pr.description, 300),
            etapaA: truncateStr(pr.etapaA, 120),
            etapaB: truncateStr(pr.etapaB, 120),
            etapaC: truncateStr(pr.etapaC, 120),
            etapaD: truncateStr(pr.etapaD, 120),
            etapaE: truncateStr(pr.etapaE || '', 120),
            routingStages: sanitizeStagesForRules(pr.routingStages),
          });
        }
      }

      const distinctBatchCodesInFile = Array.from(
        new Set(uniqueRows.map((r) => truncateStr(r.lote, 32)).filter(Boolean)),
      ).sort();

      // Step 1: Create new production_batches in sequential chunks of <= 250 ops
      const rowsByNewBatch = new Map<string, { displayCode: string; rows: ParsedSpreadsheetRow[] }>();

      for (const row of uniqueRows) {
        const cleanCode = truncateStr(row.lote, 32);
        if (!cleanCode) continue;
        const normCode = cleanCode.toUpperCase();
        const docId = sanitizeDocId(cleanCode);
        if (serverBatchCodes.has(normCode) || serverBatchIds.has(docId)) continue;

        const bucket = rowsByNewBatch.get(normCode);
        if (bucket) {
          bucket.rows.push(row);
        } else {
          rowsByNewBatch.set(normCode, { displayCode: cleanCode, rows: [row] });
        }
      }

      const createdBatchCodes: string[] = [];
      const newBatchEntries = Array.from(rowsByNewBatch.values()).sort((a, b) =>
        a.displayCode.localeCompare(b.displayCode),
      );

      if (newBatchEntries.length > 0) {
        const totalBatchChunks = Math.ceil(newBatchEntries.length / MAX_BATCH_OPS);
        for (let i = 0; i < newBatchEntries.length; i += MAX_BATCH_OPS) {
          const chunkIdx = Math.floor(i / MAX_BATCH_OPS) + 1;
          onProgress?.(
            0,
            uniqueRows.length,
            `Criando ${newBatchEntries.length} lotes no Firestore (bloco ${chunkIdx}/${totalBatchChunks})...`,
          );
          const slice = newBatchEntries.slice(i, i + MAX_BATCH_OPS);
          const wb = writeBatch(db);
          for (const entry of slice) {
            const docId = sanitizeDocId(entry.displayCode);
            const payload = buildAutoBatchPayload(
              entry.displayCode,
              entry.rows,
              activeUid,
              goalSettings,
            );
            wb.set(doc(db, 'production_batches', docId), payload, { merge: true });
          }
          try {
            await wb.commit();
            for (const entry of slice) createdBatchCodes.push(entry.displayCode);
          } catch (batchCreateErr) {
            const { code, message } = extractErrorDetails(batchCreateErr);
            console.error('[Import] Erro ao gravar production_batches:', batchCreateErr);
            throw new Error(
              `Erro ao gravar lotes (production_batches)${code ? ` [${code}]` : ''}: ${message}`,
            );
          }
        }
      }

      // Step 2: Learn & memorize product routings (ETAPA A..E) in sequential chunks of <= 250 ops
      const routingsToSave = new Map<
        string,
        {
          productCode: string;
          description: string;
          etapaA: string;
          etapaB: string;
          etapaC: string;
          etapaD: string;
          etapaE: string;
          routingStages: RoutingStage[];
        }
      >();

      for (const row of uniqueRows) {
        const prodKey = normalizeProductRoutingKey(row.produto);
        const cleanStages = sanitizeStagesForRules(row.routingStages);
        if (!prodKey || cleanStages.length === 0) continue;
        const productCode = truncateStr(row.produto, 80);
        if (!productCode) continue;
        const entry = {
          productCode,
          description: truncateStr(row.descricao, 300),
          etapaA: truncateStr(row.etapaA, 120),
          etapaB: truncateStr(row.etapaB, 120),
          etapaC: truncateStr(row.etapaC, 120),
          etapaD: truncateStr(row.etapaD, 120),
          etapaE: truncateStr(row.etapaE, 120),
          routingStages: cleanStages,
        };
        routingsToSave.set(prodKey, entry);
        routingMemoryMap.set(prodKey, entry);
      }

      let routingsSavedCount = 0;
      const routingEntries = Array.from(routingsToSave.entries());
      if (routingEntries.length > 0) {
        const totalRoutingChunks = Math.ceil(routingEntries.length / MAX_BATCH_OPS);
        for (let i = 0; i < routingEntries.length; i += MAX_BATCH_OPS) {
          const chunkIdx = Math.floor(i / MAX_BATCH_OPS) + 1;
          onProgress?.(
            0,
            uniqueRows.length,
            `Salvando roteiros de produto (bloco ${chunkIdx}/${totalRoutingChunks})...`,
          );
          const slice = routingEntries.slice(i, i + MAX_BATCH_OPS);
          const wb = writeBatch(db);
          for (const [docId, entry] of slice) {
            const ref = doc(db, 'product_routings', docId);
            if (existingRoutingIds.has(docId)) {
              wb.set(
                ref,
                sanitizeFirestoreDoc({
                  productCode: entry.productCode,
                  description: entry.description,
                  etapaA: entry.etapaA,
                  etapaB: entry.etapaB,
                  etapaC: entry.etapaC,
                  etapaD: entry.etapaD,
                  etapaE: entry.etapaE,
                  routingStages: entry.routingStages,
                  tenantId: TENANT_ID,
                  updatedBy: activeUid,
                  updatedAt: serverTimestamp(),
                }),
                { merge: true },
              );
            } else {
              wb.set(
                ref,
                sanitizeFirestoreDoc({
                  productCode: entry.productCode,
                  description: entry.description,
                  etapaA: entry.etapaA,
                  etapaB: entry.etapaB,
                  etapaC: entry.etapaC,
                  etapaD: entry.etapaD,
                  etapaE: entry.etapaE,
                  routingStages: entry.routingStages,
                  tenantId: TENANT_ID,
                  createdBy: activeUid,
                  updatedBy: activeUid,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
                { merge: true },
              );
            }
          }
          try {
            await wb.commit();
            routingsSavedCount += slice.length;
          } catch (routingErr) {
            // Log and continue to batch_items without stalling in per-item loops
            console.warn(
              `[Import] Aviso ao salvar bloco ${chunkIdx} de product_routings:`,
              routingErr,
            );
          }
        }
      }

      // Step 3: Upsert batch_items keyed by ISN Item Lote in sequential chunks of <= 250 ops
      let created = 0;
      let updated = 0;
      let failedCount = 0;
      let firstError: string | undefined;
      let routingsInherited = 0;
      let processed = 0;
      const totalItemChunks = Math.ceil(uniqueRows.length / MAX_BATCH_OPS);

      type PreparedItem = {
        row: ParsedSpreadsheetRow;
        existing: BatchItem | undefined;
        ref: ReturnType<typeof doc>;
        updatePayload: Record<string, unknown>;
        createPayload: Record<string, unknown>;
        inherited: boolean;
      };

      // Fast binary-split commit helper if a specific chunk hits a single malformed row
      const commitPreparedSlice = async (items: PreparedItem[]): Promise<void> => {
        if (items.length === 0) return;
        const wb = writeBatch(db);
        let sliceCreated = 0;
        let sliceUpdated = 0;
        let sliceInherited = 0;

        for (const item of items) {
          if (item.inherited) sliceInherited++;
          if (item.existing) {
            sliceUpdated++;
            wb.set(item.ref, item.updatePayload, { merge: true });
          } else {
            sliceCreated++;
            wb.set(item.ref, item.createPayload, { merge: true });
          }
        }

        try {
          await wb.commit();
          created += sliceCreated;
          updated += sliceUpdated;
          routingsInherited += sliceInherited;
        } catch (err) {
          if (items.length === 1) {
            const single = items[0];
            const { code, message } = extractErrorDetails(err);
            failedCount++;
            const detailed = `ISN ${single.row.isnItemLote}${code ? ` [${code}]` : ''}: ${message}`;
            if (!firstError) firstError = detailed;
            console.error('[Import] Falha ao gravar item isolado:', detailed, single.createPayload);
            return;
          }

          const mid = Math.floor(items.length / 2);
          await commitPreparedSlice(items.slice(0, mid));
          await commitPreparedSlice(items.slice(mid));
        }
      };

      for (let i = 0; i < uniqueRows.length; i += MAX_BATCH_OPS) {
        const chunkIndex = Math.floor(i / MAX_BATCH_OPS);
        const chunk = uniqueRows.slice(i, i + MAX_BATCH_OPS);

        onProgress?.(
          processed,
          uniqueRows.length,
          `Gravando lote ${chunkIndex + 1}/${totalItemChunks} (${processed}/${uniqueRows.length} itens)...`,
        );

        const preparedChunk: PreparedItem[] = chunk.map((row) => {
          const existing = existingById.get(row.docId);
          const ref = doc(db, 'batch_items', row.docId);

          // Resolve routing: spreadsheet > memorized product routing > existing item routing
          const prodKey = normalizeProductRoutingKey(row.produto);
          const memorized = prodKey ? routingMemoryMap.get(prodKey) : undefined;
          let resolvedEtapaA = row.etapaA || '';
          let resolvedEtapaB = row.etapaB || '';
          let resolvedEtapaC = row.etapaC || '';
          let resolvedEtapaD = row.etapaD || '';
          let resolvedEtapaE = row.etapaE || '';
          let resolvedStages: RoutingStage[] = sanitizeStagesForRules(row.routingStages);
          let inherited = false;

          if (resolvedStages.length === 0) {
            if (memorized && memorized.routingStages.length > 0) {
              resolvedEtapaA = memorized.etapaA;
              resolvedEtapaB = memorized.etapaB;
              resolvedEtapaC = memorized.etapaC;
              resolvedEtapaD = memorized.etapaD;
              resolvedEtapaE = memorized.etapaE || '';
              resolvedStages = sanitizeStagesForRules(memorized.routingStages);
              inherited = true;
            } else if (existing?.routingStages && existing.routingStages.length > 0) {
              resolvedEtapaA = existing.etapaA || '';
              resolvedEtapaB = existing.etapaB || '';
              resolvedEtapaC = existing.etapaC || '';
              resolvedEtapaD = existing.etapaD || '';
              resolvedEtapaE = existing.etapaE || '';
              resolvedStages = sanitizeStagesForRules(existing.routingStages);
            }
          }

          const safeIsnItemLote = truncateStr(row.isnItemLote || row.docId, 64) || row.docId.slice(0, 64);
          const safeLote = truncateStr(row.lote, 32) || 'SEM_LOTE';
          const safeUf = truncateStr(
            normalizeUF(row.uf || existing?.uf || row.nomeEstado || '') || '',
            2,
          );
          const safeCreateUf = truncateStr(
            normalizeUF(row.uf || row.nomeEstado || '') || '',
            2,
          );
          const safeBadges = (row.badges || [])
            .slice(0, 10)
            .map((b) => truncateStr(b, 80))
            .filter(Boolean);
          const safeDataEntrega = sanitizeOptionalDate(row.dataEntrega);
          const safeFab = normalizeFabricationType(row.tipoFabricacao);
          const safeLinha = truncateStr(row.linha || existing?.linha || '', 100);
          const safePedidoClienteRep = truncateStr(
            row.pedidoClienteRep || existing?.pedidoClienteRep || '',
            120,
          );
          const safeNomeEstado = truncateStr(
            row.uf ? row.nomeEstado : existing?.nomeEstado || row.nomeEstado,
            64,
          );
          const safeDefaultSpecial = sanitizeSpecialStatus(row.defaultSpecialStatus);
          const safeUpdateSpecial =
            existing && existing.specialStatus && existing.specialStatus !== 'nao_aplicavel'
              ? sanitizeSpecialStatus(existing.specialStatus)
              : safeDefaultSpecial;

          const resolvedIsCancelled =
            typeof existing?.isCancelled === 'boolean'
              ? existing.isCancelled || Boolean(row.isCancelled)
              : Boolean(row.isCancelled);
          const resolvedIsAnticipated =
            typeof existing?.isAnticipated === 'boolean'
              ? existing.isAnticipated || Boolean(row.isAnticipated)
              : Boolean(row.isAnticipated);
          const resolvedReplacesOrder = truncateStr(
            row.replacesOrder || existing?.replacesOrder || '',
            48,
          );

          const updatePayload = sanitizeFirestoreDoc({
            isnItemLote: safeIsnItemLote,
            isnItemPedido: truncateStr(row.isnItemPedido, 64),
            exercicio: truncateStr(row.exercicio, 16),
            tipoLote: truncateStr(row.tipoLote, 80),
            tipoProduto: truncateStr(row.tipoProduto, 80),
            grupoProdutos: truncateStr(row.grupoProdutos, 100),
            linha: safeLinha,
            tipoFabricacao: safeFab,
            quantidade: clampNum(row.quantidade, 1000000),
            pedidoClienteRep: safePedidoClienteRep,
            pedido: truncateStr(row.pedido, 64),
            dataEntrega: safeDataEntrega,
            codCliente: truncateStr(row.codCliente, 64),
            lote: safeLote,
            produto: truncateStr(row.produto, 80),
            descricao: truncateStr(row.descricao, 300),
            observacoes: truncateStr(row.observacoes, 1000),
            descricaoPintura: truncateStr(row.descricaoPintura, 200),
            opcionais: truncateStr(row.opcionais, 300),
            opcionalDescricao: truncateStr(
              row.opcionalDescricao || existing?.opcionalDescricao || '',
              600,
            ),
            laminadoAp: truncateStr(
              row.laminadoAp && row.laminadoAp !== LAMINADO_AP_ESPECIAL_FALLBACK
                ? row.laminadoAp
                : existing?.laminadoAp || row.laminadoAp || '',
              80,
            ),
            revestimento: truncateStr(
              existing?.revestimentoManual && existing?.revestimento
                ? existing.revestimento
                : row.revestimento || existing?.revestimento || '',
              240,
            ),
            revestimentoManual: Boolean(existing?.revestimentoManual && existing?.revestimento),
            statusPlanilha: truncateStr(row.statusPlanilha || existing?.statusPlanilha || '', 80),
            isAnticipated: resolvedIsAnticipated,
            isCancelled: resolvedIsCancelled,
            replacesOrder: resolvedReplacesOrder,
            valorTotalItem: clampNum(row.valorTotalItem, 100000000),
            upUnitaria: clampNum(row.upUnitaria, 100000),
            upTotal: clampNum(row.upTotal, 1000000),
            especiais: truncateStr(row.especiais, 120),
            nomeEstado: safeNomeEstado,
            uf: safeUf,
            productLine: row.productLine === 'LINHA_2' ? 'LINHA_2' : 'LINHA_1',
            isSpecial: Boolean(row.isSpecial),
            pesCode: truncateStr(row.pesCode, 64),
            badges: safeBadges,
            etapaA: truncateStr(resolvedEtapaA, 120),
            etapaB: truncateStr(resolvedEtapaB, 120),
            etapaC: truncateStr(resolvedEtapaC, 120),
            etapaD: truncateStr(resolvedEtapaD, 120),
            etapaE: truncateStr(resolvedEtapaE, 120),
            routingStages: resolvedStages,
            specialStatus: safeUpdateSpecial,
            tenantId: TENANT_ID,
            updatedBy: activeUid,
            updatedAt: serverTimestamp(),
          });

          const createPayload = sanitizeFirestoreDoc({
            ...updatePayload,
            linha: truncateStr(row.linha, 100),
            laminadoAp: truncateStr(row.laminadoAp || '', 80),
            opcionalDescricao: truncateStr(row.opcionalDescricao || '', 600),
            revestimento: truncateStr(row.revestimento || '', 240),
            revestimentoManual: false,
            statusPlanilha: truncateStr(row.statusPlanilha || '', 80),
            isAnticipated: Boolean(row.isAnticipated),
            isCancelled: Boolean(row.isCancelled),
            replacesOrder: truncateStr(row.replacesOrder || '', 48),
            cancellationNote: '',
            pedidoClienteRep: truncateStr(row.pedidoClienteRep, 120),
            nomeEstado: truncateStr(row.nomeEstado, 64),
            uf: safeCreateUf,
            stageProgress: {},
            specialStatus: safeDefaultSpecial,
            engineeringNotes: '',
            purchaseNotes: '',
            productionStatus: 'pendente' as const,
            shippingStatus: 'pendente' as const,
            shippingNotes: '',
            tenantId: TENANT_ID,
            createdBy: activeUid,
            createdAt: serverTimestamp(),
          });

          return { row, existing, ref, updatePayload, createPayload, inherited };
        });

        const wb = writeBatch(db);
        let chunkCreated = 0;
        let chunkUpdated = 0;
        let chunkInherited = 0;
        for (const item of preparedChunk) {
          if (item.inherited) chunkInherited++;
          if (item.existing) {
            chunkUpdated++;
            wb.set(item.ref, item.updatePayload, { merge: true });
          } else {
            chunkCreated++;
            wb.set(item.ref, item.createPayload, { merge: true });
          }
        }

        try {
          await wb.commit();
          created += chunkCreated;
          updated += chunkUpdated;
          routingsInherited += chunkInherited;
        } catch (batchErr) {
          const { code, message } = extractErrorDetails(batchErr);
          console.error(
            `[Import] Falha no writeBatch ${chunkIndex + 1}/${totalItemChunks}:`,
            batchErr,
          );

          // Fail fast immediately on quota, auth, offline, or SDK payload errors
          if (
            code === 'unauthenticated' ||
            code === 'resource-exhausted' ||
            code === 'unavailable' ||
            code === 'deadline-exceeded' ||
            code === 'invalid-argument' ||
            message.toLowerCase().includes('unsupported field value') ||
            message.toLowerCase().includes('quota exceeded')
          ) {
            throw new Error(
              `Erro ao gravar bloco ${chunkIndex + 1}/${totalItemChunks} no Firestore${code ? ` [${code}]` : ''}: ${message}`,
            );
          }

          // Probe JUST the first item (1 request) to distinguish global permission/rules denial
          // from a single corrupted row inside the 250-item batch — avoids slow per-row stalls.
          const probe = preparedChunk[0];
          try {
            if (probe.existing) {
              await setDoc(probe.ref, probe.updatePayload, { merge: true });
              updated++;
            } else {
              await setDoc(probe.ref, probe.createPayload, { merge: true });
              created++;
            }
            if (probe.inherited) routingsInherited++;
          } catch (probeErr) {
            const probeDetails = extractErrorDetails(probeErr);
            console.error(
              `[Import] Teste de gravação falhou (ISN ${probe.row.isnItemLote}):`,
              probeErr,
              probe.createPayload,
            );
            throw new Error(
              `Falha ao gravar itens no Firestore${probeDetails.code ? ` [${probeDetails.code}]` : ''} (ISN ${probe.row.isnItemLote}): ${probeDetails.message}`,
            );
          }

          // Probe succeeded -> user has write permission; bisect remaining items fast (O(log N))
          if (preparedChunk.length > 1) {
            await commitPreparedSlice(preparedChunk.slice(1));
          }
        }

        processed += chunk.length;
        onProgress?.(
          processed,
          uniqueRows.length,
          `Gravados ${processed}/${uniqueRows.length} itens (lote ${chunkIndex + 1}/${totalItemChunks})...`,
        );
      }

      if (created === 0 && updated === 0) {
        throw new Error(
          firstError ||
            'Nenhum item foi gravado no Firestore. Verifique as permissões da sua conta Admin PCP.',
        );
      }

      // Step 4: Migrate any existing special deadlines still referencing internal PEDIDO to PEDIDO CLIENTE/REPRE
      if (specialDeadlines.length > 0) {
        const repByBatchInternal = new Map<string, string>();
        const repByInternal = new Map<string, string>();
        for (const row of uniqueRows) {
          const rep = row.pedidoClienteRep.trim();
          const internal = row.pedido.trim();
          if (!rep || !internal || rep.toUpperCase() === internal.toUpperCase()) continue;
          repByBatchInternal.set(`${row.lote.trim().toUpperCase()}__${internal.toUpperCase()}`, rep);
          repByInternal.set(internal.toUpperCase(), rep);
        }
        const sdUpdates: Array<{ id: string; nextPedido: string }> = [];
        for (const sd of specialDeadlines) {
          const sdPed = sd.pedido.trim().toUpperCase();
          const resolvedRep =
            repByBatchInternal.get(`${sd.batchCode.trim().toUpperCase()}__${sdPed}`) ??
            repByInternal.get(sdPed);
          if (resolvedRep && resolvedRep.toUpperCase() !== sdPed) {
            sdUpdates.push({ id: sd.id, nextPedido: truncateStr(resolvedRep, 64) });
          }
        }
        if (sdUpdates.length > 0) {
          for (let i = 0; i < sdUpdates.length; i += MAX_BATCH_OPS) {
            const slice = sdUpdates.slice(i, i + MAX_BATCH_OPS);
            const wb = writeBatch(db);
            for (const u of slice) {
              wb.set(
                doc(db, 'batch_special_deadlines', u.id),
                {
                  pedido: u.nextPedido,
                  updatedBy: activeUid,
                  updatedAt: serverTimestamp(),
                },
                { merge: true },
              );
            }
            try {
              await wb.commit();
            } catch {
              // Non-blocking migration
            }
          }
        }
      }

      // Step 5: Immediately reload batches & items from Firestore so UI updates right away
      onProgress?.(uniqueRows.length, uniqueRows.length, 'Recarregando lista de itens do Firestore...');
      let persistedTotalInDb: number | undefined;
      try {
        const refreshed = await refreshScheduleData();
        persistedTotalInDb = refreshed.itemsCount;
      } catch (refreshErr) {
        console.warn('[Import] Aviso ao recarregar dados pós-importação:', refreshErr);
      }

      return {
        batchesCreated: createdBatchCodes.length,
        createdBatchCodes,
        totalBatchesInFile: distinctBatchCodesInFile.length,
        importedBatchCodes: distinctBatchCodesInFile,
        created,
        updated,
        failedCount,
        firstError,
        routingsLearned: routingsSavedCount,
        routingsInherited,
        persistedTotalInDb,
      };
    },
    [uid, batches, batchItems, productRoutings, specialDeadlines, goalSettings, refreshScheduleData],
  );

  const deleteBatchItem = useCallback(async (itemId: string) => {
    try {
      await deleteDoc(doc(db, 'batch_items', itemId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `batch_items/${itemId}`);
    }
  }, []);

  const clearAllBatchItems = useCallback(async () => {
    if (batchItems.length === 0) return;
    const CHUNK_SIZE = 400;
    try {
      for (let i = 0; i < batchItems.length; i += CHUNK_SIZE) {
        const chunk = batchItems.slice(i, i + CHUNK_SIZE);
        const wb = writeBatch(db);
        for (const item of chunk) {
          wb.delete(doc(db, 'batch_items', item.id));
        }
        await wb.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'batch_items');
    }
  }, [batchItems]);

  // -------------------------------------------------------------------------
  // Modules 4 & 5: Role-Scoped Sectoral Updates on batch_items
  // -------------------------------------------------------------------------
  const updateSpecialItem = useCallback(
    async (
      itemId: string,
      payload: {
        specialStatus?: SpecialStatus;
        engineeringNotes?: string;
        purchaseNotes?: string;
        productionStatus?: ProductionStatus;
      },
    ) => {
      if (!uid) return;
      const updatePayload: Record<string, unknown> = {
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };
      if (payload.specialStatus !== undefined) {
        updatePayload.specialStatus = payload.specialStatus;
      }
      if (payload.engineeringNotes !== undefined) {
        updatePayload.engineeringNotes = truncateStr(payload.engineeringNotes, 500);
      }
      if (payload.purchaseNotes !== undefined) {
        updatePayload.purchaseNotes = truncateStr(payload.purchaseNotes, 500);
      }
      if (payload.productionStatus !== undefined) {
        updatePayload.productionStatus = payload.productionStatus;
      }

      try {
        await updateDoc(doc(db, 'batch_items', itemId), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid],
  );

  const updateShippingItem = useCallback(
    async (
      itemId: string,
      payload: {
        shippingStatus?: ShippingStatus;
        shippingNotes?: string;
        nomeEstado?: string;
      },
    ) => {
      if (!uid) return;
      const updatePayload: Record<string, unknown> = {
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };
      if (payload.shippingStatus !== undefined) {
        updatePayload.shippingStatus = payload.shippingStatus;
      }
      if (payload.shippingNotes !== undefined) {
        updatePayload.shippingNotes = truncateStr(payload.shippingNotes, 500);
      }
      if (payload.nomeEstado !== undefined) {
        const cleanState = truncateStr(payload.nomeEstado, 64);
        updatePayload.nomeEstado = cleanState;
        updatePayload.uf = normalizeUF(cleanState);
      }

      try {
        await updateDoc(doc(db, 'batch_items', itemId), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid],
  );

  const updateQueueItem = useCallback(
    async (
      itemId: string,
      payload: {
        queueStatus?: QueueStatus;
        queueOrder?: number;
      },
    ) => {
      if (!uid) return;
      const updatePayload: Record<string, unknown> = {
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };
      if (payload.queueStatus !== undefined) {
        updatePayload.queueStatus = payload.queueStatus;
        // Sync productionStatus only for roles allowed by firestore.rules (admin_pcp & producao)
        if (realRole === 'admin_pcp' || realRole === 'producao') {
          if (payload.queueStatus === 'embarcado') {
            updatePayload.productionStatus = 'concluido';
          } else if (payload.queueStatus === 'em_producao' || payload.queueStatus === 'pronto_embalado') {
            updatePayload.productionStatus = 'em_fabricacao';
          } else if (payload.queueStatus === 'na_fila') {
            updatePayload.productionStatus = 'pendente';
          }
        }
      }
      if (payload.queueOrder !== undefined && realRole === 'admin_pcp') {
        updatePayload.queueOrder = Math.min(100000, Math.max(0, Math.round(payload.queueOrder)));
      }
      try {
        await updateDoc(doc(db, 'batch_items', itemId), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid, realRole],
  );

  const reorderQueueItems = useCallback(
    async (orderedUpdates: Array<{ itemId: string; queueOrder: number }>) => {
      if (!uid || realRole !== 'admin_pcp' || orderedUpdates.length === 0) return;
      const wb = writeBatch(db);
      for (const upd of orderedUpdates) {
        wb.update(doc(db, 'batch_items', upd.itemId), {
          queueOrder: Math.min(100000, Math.max(0, Math.round(upd.queueOrder))),
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await wb.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'batch_items');
      }
    },
    [uid, realRole],
  );

  const updateItemStageProgress = useCallback(
    async (
      itemId: string,
      stageProgress: Record<string, StageStatus>,
      syncOptions?: {
        allCompleted?: boolean;
        hasProgress?: boolean;
        currentQueueStatus?: QueueStatus;
      },
    ) => {
      if (!uid) return;
      const cleanProgress: Record<string, StageStatus> = {};
      const entries = Object.entries(stageProgress).slice(0, 16);
      for (const [k, v] of entries) {
        const cleanKey = truncateStr(k, 48);
        if (!cleanKey) continue;
        if (v === 'pendente' || v === 'em_andamento' || v === 'concluido') {
          cleanProgress[cleanKey] = v;
        }
      }

      const updatePayload: Record<string, unknown> = {
        stageProgress: cleanProgress,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      // Auto-archive completed items when all routing stages reach "concluido"
      if (syncOptions?.allCompleted === true) {
        updatePayload.queueStatus = 'embarcado';
        if (realRole === 'admin_pcp' || realRole === 'producao') {
          updatePayload.productionStatus = 'concluido';
        }
      } else if (
        syncOptions?.allCompleted === false &&
        syncOptions?.currentQueueStatus === 'embarcado'
      ) {
        // Reopen item back to active schedule when a stage is unmarked
        updatePayload.queueStatus = syncOptions.hasProgress ? 'em_producao' : 'na_fila';
        if (realRole === 'admin_pcp' || realRole === 'producao') {
          updatePayload.productionStatus = syncOptions.hasProgress ? 'em_fabricacao' : 'pendente';
        }
      }

      try {
        await updateDoc(doc(db, 'batch_items', itemId), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid, realRole],
  );

  const updateItemLaminadoAp = useCallback(
    async (itemId: string, laminadoAp: string) => {
      if (!uid || realRole !== 'admin_pcp') return;
      try {
        await updateDoc(doc(db, 'batch_items', itemId), {
          laminadoAp: truncateStr(laminadoAp, 80),
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid, realRole],
  );

  const updateItemRevestimento = useCallback(
    async (itemId: string, revestimento: string) => {
      if (!uid || realRole !== 'admin_pcp') return;
      const cleanVal = truncateStr(revestimento, 240);
      try {
        await updateDoc(doc(db, 'batch_items', itemId), {
          revestimento: cleanVal,
          revestimentoManual: cleanVal.length > 0,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid, realRole],
  );

  const updateItemMovementFlags = useCallback(
    async (
      itemId: string,
      payload: {
        isAnticipated?: boolean;
        isCancelled?: boolean;
        replacesOrder?: string;
        cancellationNote?: string;
      },
    ) => {
      if (!uid || realRole !== 'admin_pcp') return;
      const updatePayload: Record<string, unknown> = {
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };
      if (payload.isAnticipated !== undefined) {
        updatePayload.isAnticipated = Boolean(payload.isAnticipated);
      }
      if (payload.isCancelled !== undefined) {
        updatePayload.isCancelled = Boolean(payload.isCancelled);
      }
      if (payload.replacesOrder !== undefined) {
        updatePayload.replacesOrder = truncateStr(payload.replacesOrder, 48);
      }
      if (payload.cancellationNote !== undefined) {
        updatePayload.cancellationNote = truncateStr(payload.cancellationNote, 300);
      }
      try {
        await updateDoc(doc(db, 'batch_items', itemId), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${itemId}`);
      }
    },
    [uid, realRole],
  );

  const cancelOrderByNumber = useCallback(
    async (orderNumber: string, excludeItemId?: string, note?: string): Promise<number> => {
      if (!uid || realRole !== 'admin_pcp') return 0;
      const targetNorm = orderNumber.trim().toUpperCase();
      if (!targetNorm) return 0;

      const matches = batchItems.filter((it) => {
        if (excludeItemId && it.id === excludeItemId) return false;
        if (it.isCancelled === true) return false;
        const rep = (it.pedidoClienteRep || '').trim().toUpperCase();
        const ped = (it.pedido || '').trim().toUpperCase();
        return rep === targetNorm || ped === targetNorm;
      });

      if (matches.length === 0) return 0;

      const CHUNK_SIZE = 250;
      try {
        for (let i = 0; i < matches.length; i += CHUNK_SIZE) {
          const slice = matches.slice(i, i + CHUNK_SIZE);
          const wb = writeBatch(db);
          for (const it of slice) {
            wb.update(doc(db, 'batch_items', it.id), {
              isCancelled: true,
              cancellationNote: truncateStr(
                note || `Cancelado por substituição (ex-pedido ${orderNumber})`,
                300,
              ),
              updatedBy: uid,
              updatedAt: serverTimestamp(),
            });
          }
          await wb.commit();
        }
        return matches.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'batch_items');
        return 0;
      }
    },
    [uid, realRole, batchItems],
  );

  // -------------------------------------------------------------------------
  // Sector Operational Daily Reporting (Tampos & Replicable Productive Sectors)
  // -------------------------------------------------------------------------
  const commitSectorOperationState = useCallback(
    async (
      item: BatchItem,
      sector: OperationalSectorKey,
      nextOp: SectorOperationState,
      routingStagesOverride?: RoutingStage[],
    ) => {
      if (!uid) return;
      const stages =
        routingStagesOverride && routingStagesOverride.length > 0
          ? routingStagesOverride
          : item.routingStages ?? [];

      const nextSectorOps: Partial<Record<string, SectorOperationState>> = {
        ...(item.sectorOperations ?? {}),
        [sector]: nextOp,
      };

      const nextStageProgress: Record<string, StageStatus> = { ...(item.stageProgress ?? {}) };
      const mappedStageStatus = sectorOpStatusToStageStatus(nextOp.status);
      let touchedRoutingStage = false;
      for (const st of stages) {
        if (st.sector === sector) {
          nextStageProgress[st.key] = mappedStageStatus;
          touchedRoutingStage = true;
        }
      }

      const updatePayload: Record<string, unknown> = {
        sectorOperations: sanitizeFirestoreDoc(nextSectorOps as Record<string, unknown>),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      if (touchedRoutingStage && stages.length > 0) {
        updatePayload.stageProgress = nextStageProgress;
        const allCompleted = stages.every(
          (st) => (nextStageProgress[st.key] ?? 'pendente') === 'concluido',
        );
        const hasProgress = stages.some(
          (st) => (nextStageProgress[st.key] ?? 'pendente') !== 'pendente',
        );
        if (allCompleted) {
          updatePayload.queueStatus = 'embarcado';
          if (realRole === 'admin_pcp' || realRole === 'producao') {
            updatePayload.productionStatus = 'concluido';
          }
        } else if (item.queueStatus === 'embarcado') {
          updatePayload.queueStatus = hasProgress ? 'em_producao' : 'na_fila';
          if (realRole === 'admin_pcp' || realRole === 'producao') {
            updatePayload.productionStatus = hasProgress ? 'em_fabricacao' : 'pendente';
          }
        } else if (hasProgress && item.queueStatus !== 'pronto_embalado') {
          updatePayload.queueStatus = 'em_producao';
          if (realRole === 'admin_pcp' || realRole === 'producao') {
            updatePayload.productionStatus = 'em_fabricacao';
          }
        }
      }

      try {
        await updateDoc(doc(db, 'batch_items', item.id), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `batch_items/${item.id}`);
      }
    },
    [uid, realRole],
  );

  const updateSectorOperationStatus = useCallback(
    async (
      item: BatchItem,
      sector: OperationalSectorKey,
      nextStatus: SectorOperationStatus,
      options?: {
        missingMaterialNote?: string;
        userName?: string;
        routingStages?: RoutingStage[];
      },
    ) => {
      if (!uid) return;
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(options?.userName || 'Produção', 120);
      const prev = item.sectorOperations?.[sector];
      const prevProduced = Math.max(0, Number(prev?.producedQty) || 0);
      const totalQty = Math.max(0, Number(item.quantidade) || 0);

      let nextProduced = prevProduced;
      let nextLogs: SectorProductionLogEntry[] = Array.isArray(prev?.logs) ? [...prev.logs] : [];

      if (isSectorOpCompleted(nextStatus) && prevProduced < totalQty) {
        const delta = totalQty - prevProduced;
        nextProduced = totalQty;
        nextLogs = [
          {
            id: `log_${Date.now().toString(36)}`,
            at: nowIso,
            userUid: uid,
            userName: actorName,
            producedQty: delta,
            reworkQty: 0,
            scrapQty: 0,
            reason: `Status alterado diretamente para ${nextStatus}`,
            resultingStatus: nextStatus,
          },
          ...nextLogs,
        ].slice(0, 25);
      }

      const keepReleasedBadge = nextStatus === 'na_fila' && Boolean(prev?.mpReleasedAt);

      const nextOp: SectorOperationState = {
        status: nextStatus,
        producedQty: nextProduced,
        reworkQty: Math.max(0, Number(prev?.reworkQty) || 0),
        scrapQty: Math.max(0, Number(prev?.scrapQty) || 0),
        missingMaterialNote:
          nextStatus === 'aguardando_mp'
            ? truncateStr(options?.missingMaterialNote || prev?.missingMaterialNote || '', 300)
            : '',
        missingMaterialSector:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialSector || '' : '',
        missingMaterialSectorLabel:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialSectorLabel || '' : '',
        missingMaterialQty:
          nextStatus === 'aguardando_mp' ? Math.max(0, Number(prev?.missingMaterialQty) || 0) : 0,
        missingMaterialRequestId:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialRequestId || '' : '',
        missingMaterialReportedAt:
          nextStatus === 'aguardando_mp' ? nowIso : '',
        missingMaterialReportedBy:
          nextStatus === 'aguardando_mp' ? actorName : '',
        mpReleasedAt: keepReleasedBadge ? prev?.mpReleasedAt || '' : '',
        mpReleasedBy: keepReleasedBadge ? prev?.mpReleasedBy || '' : '',
        mpReleasedFromSector: keepReleasedBadge ? prev?.mpReleasedFromSector || '' : '',
        mpReleasedNote: keepReleasedBadge ? prev?.mpReleasedNote || '' : '',
        occurrence: prev?.occurrence,
        logs: nextLogs,
        updatedAt: nowIso,
        updatedByUid: uid,
        updatedByName: actorName,
      };

      await commitSectorOperationState(item, sector, nextOp, options?.routingStages);
    },
    [uid, commitSectorOperationState],
  );

  const createInterSectorMaterialRequest = useCallback(
    async (
      item: BatchItem,
      fromSector: OperationalSectorKey,
      input: {
        toSector: string;
        missingDescription: string;
        requestedQty: number;
        userName: string;
        productionDeadlineISO?: string;
        shippingDeadlineISO?: string;
        uf?: string;
        routingStages?: RoutingStage[];
      },
    ) => {
      if (!uid) return;
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(input.userName || 'Produção', 120);
      const cleanDesc = truncateStr(input.missingDescription, 400);
      const cleanToSector = truncateStr(input.toSector, 64);
      const cleanFromSector = truncateStr(fromSector, 64);
      if (!cleanDesc || !cleanToSector || !cleanFromSector) return;

      const toSectorLabel = truncateStr(getSupplySectorLabel(cleanToSector), 64);
      const fromSectorLabel = truncateStr(getSectorDisplayName(cleanFromSector), 64);
      const requestedQty = Math.max(
        1,
        Math.min(100000, Math.round(Number(input.requestedQty) || 1)),
      );

      const prevOp = item.sectorOperations?.[cleanFromSector];
      const existingOpen = interSectorRequests.find(
        (r) =>
          r.status !== 'concluido' &&
          ((prevOp?.missingMaterialRequestId && r.id === prevOp.missingMaterialRequestId) ||
            (r.itemId === item.id && r.fromSector === cleanFromSector)),
      );

      const requestId =
        existingOpen?.id ??
        sanitizeDocId(`isr_${cleanFromSector}_${item.id}_${Date.now().toString(36)}`);

      const stages =
        input.routingStages && input.routingStages.length > 0
          ? input.routingStages
          : item.routingStages ?? [];

      const nextOp: SectorOperationState = {
        status: 'aguardando_mp',
        producedQty: Math.max(0, Number(prevOp?.producedQty) || 0),
        reworkQty: Math.max(0, Number(prevOp?.reworkQty) || 0),
        scrapQty: Math.max(0, Number(prevOp?.scrapQty) || 0),
        missingMaterialNote: truncateStr(cleanDesc, 300),
        missingMaterialSector: cleanToSector,
        missingMaterialSectorLabel: toSectorLabel,
        missingMaterialQty: requestedQty,
        missingMaterialRequestId: requestId,
        missingMaterialReportedAt: nowIso,
        missingMaterialReportedBy: actorName,
        mpReleasedAt: '',
        mpReleasedBy: '',
        mpReleasedFromSector: '',
        mpReleasedNote: '',
        occurrence: prevOp?.occurrence,
        logs: Array.isArray(prevOp?.logs) ? prevOp.logs : [],
        updatedAt: nowIso,
        updatedByUid: uid,
        updatedByName: actorName,
      };

      const nextSectorOps: Partial<Record<string, SectorOperationState>> = {
        ...(item.sectorOperations ?? {}),
        [cleanFromSector]: nextOp,
      };

      const nextStageProgress: Record<string, StageStatus> = { ...(item.stageProgress ?? {}) };
      const mappedStageStatus = sectorOpStatusToStageStatus('aguardando_mp');
      for (const st of stages) {
        if (st.sector === fromSector) {
          nextStageProgress[st.key] = mappedStageStatus;
        }
      }

      const itemUpdatePayload: Record<string, unknown> = {
        sectorOperations: sanitizeFirestoreDoc(nextSectorOps as Record<string, unknown>),
        stageProgress: nextStageProgress,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      if (stages.length > 0 && item.queueStatus !== 'pronto_embalado') {
        itemUpdatePayload.queueStatus = 'em_producao';
        if (realRole === 'admin_pcp' || realRole === 'producao') {
          itemUpdatePayload.productionStatus = 'em_fabricacao';
        }
      }

      const pedidoDisplay = truncateStr(getPrimaryOrderNumber(item) || item.pedido || item.id, 64);
      const productionDeadlineISO = truncateStr(input.productionDeadlineISO || '', 24);
      const shippingDeadlineISO = truncateStr(
        input.shippingDeadlineISO || item.dataEntrega || '',
        24,
      );
      const uf = truncateStr(input.uf || item.uf || '', 8);

      const wb = writeBatch(db);
      wb.update(doc(db, 'batch_items', item.id), itemUpdatePayload);

      const reqRef = doc(db, 'inter_sector_requests', requestId);
      if (existingOpen) {
        const currentFulfilled = Math.max(0, Math.round(Number(existingOpen.fulfilledQty) || 0));
        const nextStatus: InterSectorRequestStatus =
          currentFulfilled >= requestedQty
            ? 'concluido'
            : currentFulfilled > 0
              ? 'parcial'
              : 'pendente';
        wb.update(reqRef, {
          toSector: cleanToSector,
          toSectorLabel,
          missingDescription: cleanDesc,
          requestedQty,
          fulfilledQty: Math.min(requestedQty, currentFulfilled),
          status: nextStatus,
          productionDeadlineISO,
          shippingDeadlineISO,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        wb.set(reqRef, {
          itemId: truncateStr(item.id, 128),
          isnItemLote: truncateStr(item.isnItemLote || item.id, 64),
          lote: truncateStr(item.lote || '', 32),
          pedido: pedidoDisplay,
          produto: truncateStr(item.produto || '', 64),
          descricao: truncateStr(item.descricao || '', 240),
          uf,
          productionDeadlineISO,
          shippingDeadlineISO,
          fromSector,
          fromSectorLabel,
          toSector: cleanToSector,
          toSectorLabel,
          missingDescription: cleanDesc,
          requestedQty,
          fulfilledQty: 0,
          status: 'pendente',
          logs: [],
          requestedByUid: truncateStr(uid, 128),
          requestedByName: actorName,
          requestedAt: nowIso,
          completedAt: '',
          completedByUid: '',
          completedByName: '',
          tenantId: TENANT_ID,
          createdBy: truncateStr(uid, 128),
          updatedBy: truncateStr(uid, 128),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      try {
        await wb.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `inter_sector_requests/${requestId}`);
      }
    },
    [uid, realRole, interSectorRequests],
  );

  const fulfillInterSectorRequest = useCallback(
    async (
      request: InterSectorRequest,
      input: {
        qtyNow: number;
        note?: string;
        userName: string;
      },
    ): Promise<{ completed: boolean; fulfilledTotal: number }> => {
      if (!uid) return { completed: false, fulfilledTotal: request.fulfilledQty };
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(input.userName || 'Produção', 120);
      const deltaQty = Math.max(1, Math.round(Number(input.qtyNow) || 0));
      const cleanNote = truncateStr(input.note || '', 300);

      const prevFulfilled = Math.max(0, Math.round(Number(request.fulfilledQty) || 0));
      const requestedQty = Math.max(1, Math.round(Number(request.requestedQty) || 1));
      const nextFulfilled = Math.min(requestedQty, prevFulfilled + deltaQty);
      const isCompleted = nextFulfilled >= requestedQty;
      const nextStatus: InterSectorRequestStatus = isCompleted ? 'concluido' : 'parcial';

      const newLog: InterSectorRequestLogEntry = {
        id: `islog_${Date.now().toString(36)}`,
        at: nowIso,
        qty: deltaQty,
        note: cleanNote,
        userUid: truncateStr(uid, 128),
        userName: actorName,
      };
      const prevLogs = Array.isArray(request.logs) ? request.logs : [];
      const nextLogs = [newLog, ...prevLogs].slice(0, 50);

      const wb = writeBatch(db);
      wb.update(doc(db, 'inter_sector_requests', request.id), {
        fulfilledQty: nextFulfilled,
        status: nextStatus,
        logs: sanitizeFirestoreValue(nextLogs),
        completedAt: isCompleted ? nowIso : '',
        completedByUid: isCompleted ? truncateStr(uid, 128) : '',
        completedByName: isCompleted ? actorName : '',
        updatedBy: truncateStr(uid, 128),
        updatedAt: serverTimestamp(),
      });

      if (isCompleted) {
        const targetItem = batchItems.find((it) => it.id === request.itemId);
        if (targetItem) {
          const prevOp = targetItem.sectorOperations?.[request.fromSector];
          const prevStatus = prevOp?.status;
          const prevOpLogs = Array.isArray(prevOp?.logs) ? prevOp.logs : [];
          const releaseLog: SectorProductionLogEntry = {
            id: `log_mp_${Date.now().toString(36)}`,
            at: nowIso,
            userUid: uid,
            userName: actorName,
            producedQty: 0,
            reworkQty: 0,
            scrapQty: 0,
            reason: truncateStr(
              `Matéria-prima entregue por ${request.toSectorLabel} (${nextFulfilled}/${requestedQty} pçs)${
                cleanNote ? ` — ${cleanNote}` : ''
              }`,
              300,
            ),
            resultingStatus: prevStatus === 'aguardando_mp' ? 'na_fila' : prevStatus ?? 'na_fila',
          };

          const unlockedStatus: SectorOperationStatus =
            !prevStatus || prevStatus === 'aguardando_mp' ? 'na_fila' : prevStatus;

          const nextOp: SectorOperationState = {
            status: unlockedStatus,
            producedQty: Math.max(0, Number(prevOp?.producedQty) || 0),
            reworkQty: Math.max(0, Number(prevOp?.reworkQty) || 0),
            scrapQty: Math.max(0, Number(prevOp?.scrapQty) || 0),
            missingMaterialNote: '',
            missingMaterialSector: '',
            missingMaterialSectorLabel: '',
            missingMaterialQty: 0,
            missingMaterialRequestId: '',
            missingMaterialReportedAt: '',
            missingMaterialReportedBy: '',
            mpReleasedAt: nowIso,
            mpReleasedBy: actorName,
            mpReleasedFromSector: truncateStr(request.toSectorLabel, 64),
            mpReleasedNote: truncateStr(cleanNote || request.missingDescription, 300),
            occurrence: prevOp?.occurrence,
            logs: [releaseLog, ...prevOpLogs].slice(0, 25),
            updatedAt: nowIso,
            updatedByUid: uid,
            updatedByName: actorName,
          };

          const nextSectorOps: Partial<Record<string, SectorOperationState>> = {
            ...(targetItem.sectorOperations ?? {}),
            [request.fromSector]: nextOp,
          };

          const nextStageProgress: Record<string, StageStatus> = {
            ...(targetItem.stageProgress ?? {}),
          };
          const mappedStageStatus = sectorOpStatusToStageStatus(unlockedStatus);
          for (const st of targetItem.routingStages ?? []) {
            if (st.sector === request.fromSector) {
              nextStageProgress[st.key] = mappedStageStatus;
            }
          }

          wb.update(doc(db, 'batch_items', targetItem.id), {
            sectorOperations: sanitizeFirestoreDoc(nextSectorOps as Record<string, unknown>),
            stageProgress: nextStageProgress,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      try {
        await wb.commit();
        return { completed: isCompleted, fulfilledTotal: nextFulfilled };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `inter_sector_requests/${request.id}`);
        return { completed: false, fulfilledTotal: prevFulfilled };
      }
    },
    [uid, batchItems],
  );

  const logSectorProduction = useCallback(
    async (
      item: BatchItem,
      sector: OperationalSectorKey,
      input: {
        producedNow: number;
        reworkQty: number;
        scrapQty: number;
        reason: string;
        completionStatus: SectorOperationStatus;
        userName: string;
        routingStages?: RoutingStage[];
      },
    ) => {
      if (!uid) return;
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(input.userName || 'Produção', 120);
      const prev = item.sectorOperations?.[sector];
      const totalQty = Math.max(0, Number(item.quantidade) || 0);
      const prevProduced = Math.max(0, Number(prev?.producedQty) || 0);
      const deltaProduced = Math.max(0, Math.round(Number(input.producedNow) || 0));
      const deltaRework = Math.max(0, Math.round(Number(input.reworkQty) || 0));
      const deltaScrap = Math.max(0, Math.round(Number(input.scrapQty) || 0));

      const nextProduced = Math.min(totalQty > 0 ? totalQty : prevProduced + deltaProduced, prevProduced + deltaProduced);
      const nextRework = Math.max(0, Number(prev?.reworkQty) || 0) + deltaRework;
      const nextScrap = Math.max(0, Number(prev?.scrapQty) || 0) + deltaScrap;

      let nextStatus: SectorOperationStatus = prev?.status ?? 'na_fila';
      if (totalQty > 0 && nextProduced >= totalQty) {
        nextStatus = isSectorOpCompleted(input.completionStatus)
          ? input.completionStatus
          : sector === 'tampos'
            ? 'enviado_montagem'
            : 'concluido';
      } else if (deltaProduced > 0 || nextProduced > 0) {
        nextStatus = prev?.status === 'aguardando_mp' ? 'aguardando_mp' : 'em_producao';
      }

      const logEntry: SectorProductionLogEntry = {
        id: `log_${Date.now().toString(36)}`,
        at: nowIso,
        userUid: uid,
        userName: actorName,
        producedQty: deltaProduced,
        reworkQty: deltaRework,
        scrapQty: deltaScrap,
        reason: truncateStr(input.reason, 300),
        resultingStatus: nextStatus,
      };

      const prevLogs = Array.isArray(prev?.logs) ? prev.logs : [];
      const nextOp: SectorOperationState = {
        status: nextStatus,
        producedQty: nextProduced,
        reworkQty: nextRework,
        scrapQty: nextScrap,
        missingMaterialNote: nextStatus === 'aguardando_mp' ? prev?.missingMaterialNote || '' : '',
        missingMaterialSector:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialSector || '' : '',
        missingMaterialSectorLabel:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialSectorLabel || '' : '',
        missingMaterialQty:
          nextStatus === 'aguardando_mp' ? Math.max(0, Number(prev?.missingMaterialQty) || 0) : 0,
        missingMaterialRequestId:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialRequestId || '' : '',
        missingMaterialReportedAt:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialReportedAt || '' : '',
        missingMaterialReportedBy:
          nextStatus === 'aguardando_mp' ? prev?.missingMaterialReportedBy || '' : '',
        mpReleasedAt: '',
        mpReleasedBy: '',
        mpReleasedFromSector: '',
        mpReleasedNote: '',
        occurrence: prev?.occurrence,
        logs: [logEntry, ...prevLogs].slice(0, 25),
        updatedAt: nowIso,
        updatedByUid: uid,
        updatedByName: actorName,
      };

      await commitSectorOperationState(item, sector, nextOp, input.routingStages);
    },
    [uid, commitSectorOperationState],
  );

  const reportSectorOccurrence = useCallback(
    async (
      item: BatchItem,
      sector: OperationalSectorKey,
      input: {
        reason: SectorOccurrenceReason;
        notes: string;
        userName: string;
        routingStages?: RoutingStage[];
      },
    ) => {
      if (!uid) return;
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(input.userName || 'Produção', 120);
      const prev = item.sectorOperations?.[sector];
      const reasonMeta = SECTOR_OCCURRENCE_REASONS.find((r) => r.value === input.reason);
      const reasonLabel = reasonMeta?.label ?? 'Outro';

      const nextStatus: SectorOperationStatus =
        input.reason === 'falta_materia_prima' && !isSectorOpCompleted(prev?.status ?? 'na_fila')
          ? 'aguardando_mp'
          : prev?.status ?? 'na_fila';

      const nextOp: SectorOperationState = {
        status: nextStatus,
        producedQty: Math.max(0, Number(prev?.producedQty) || 0),
        reworkQty: Math.max(0, Number(prev?.reworkQty) || 0),
        scrapQty: Math.max(0, Number(prev?.scrapQty) || 0),
        missingMaterialNote:
          nextStatus === 'aguardando_mp'
            ? truncateStr(input.notes || prev?.missingMaterialNote || 'Falta de matéria-prima', 300)
            : prev?.missingMaterialNote || '',
        missingMaterialReportedAt:
          nextStatus === 'aguardando_mp' ? nowIso : prev?.missingMaterialReportedAt || '',
        missingMaterialReportedBy:
          nextStatus === 'aguardando_mp' ? actorName : prev?.missingMaterialReportedBy || '',
        occurrence: {
          active: true,
          reason: input.reason,
          reasonLabel,
          notes: truncateStr(input.notes, 400),
          reportedAt: nowIso,
          reportedByUid: uid,
          reportedByName: actorName,
        },
        logs: Array.isArray(prev?.logs) ? prev.logs : [],
        updatedAt: nowIso,
        updatedByUid: uid,
        updatedByName: actorName,
      };

      await commitSectorOperationState(item, sector, nextOp, input.routingStages);
    },
    [uid, commitSectorOperationState],
  );

  const resolveSectorOccurrence = useCallback(
    async (
      item: BatchItem,
      sector: OperationalSectorKey,
      userName: string,
      routingStages?: RoutingStage[],
    ) => {
      if (!uid) return;
      const nowIso = new Date().toISOString();
      const actorName = truncateStr(userName || 'Produção', 120);
      const prev = item.sectorOperations?.[sector];
      if (!prev?.occurrence) return;

      const nextOp: SectorOperationState = {
        ...prev,
        occurrence: {
          ...prev.occurrence,
          active: false,
          resolvedAt: nowIso,
          resolvedByName: actorName,
        },
        updatedAt: nowIso,
        updatedByUid: uid,
        updatedByName: actorName,
      };

      await commitSectorOperationState(item, sector, nextOp, routingStages);
    },
    [uid, commitSectorOperationState],
  );

  // -------------------------------------------------------------------------
  // RBAC Admin PCP Management
  // -------------------------------------------------------------------------
  const updateUserRole = useCallback(
    async (targetProfile: UserProfile, newRole: UserRole, sectorOverride?: string) => {
      if (!uid) return;
      const sector = truncateStr(
        sectorOverride !== undefined && sectorOverride.trim()
          ? sectorOverride
          : ROLE_META[newRole].sector,
        64,
      );
      try {
        await updateDoc(doc(db, 'user_profiles', targetProfile.uid), {
          role: newRole,
          sector,
          updatedAt: serverTimestamp(),
        });

        const adminRef = doc(db, 'admins', targetProfile.uid);
        if (newRole === 'admin_pcp') {
          await setDoc(adminRef, {
            uid: targetProfile.uid,
            displayName: truncateStr(targetProfile.displayName, 120),
            grantedBy: uid,
            createdAt: serverTimestamp(),
          });
        } else {
          try {
            await deleteDoc(adminRef);
          } catch {
            // Admin record may not exist
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `user_profiles/${targetProfile.uid}`);
      }
    },
    [uid],
  );

  const saveRoleDirectoryEntry = useCallback(
    async (input: {
      memberName: string;
      email: string;
      role: Exclude<UserRole, 'visualizacao'>;
      sector?: string;
    }) => {
      if (!uid) return;
      const slug = emailToSlug(input.email);
      const ref = doc(db, 'role_directory', slug);
      const existing = roleDirectory.find((r) => r.id === slug);
      const sector = truncateStr(
        input.sector && input.sector.trim() ? input.sector : ROLE_META[input.role].sector,
        64,
      );

      try {
        if (existing) {
          await updateDoc(ref, {
            memberName: truncateStr(input.memberName, 120),
            emailSlug: slug,
            role: input.role,
            sector,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            memberName: truncateStr(input.memberName, 120),
            emailSlug: slug,
            role: input.role,
            sector,
            tenantId: TENANT_ID,
            createdBy: uid,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(
          err,
          existing ? OperationType.UPDATE : OperationType.CREATE,
          `role_directory/${slug}`,
        );
      }
    },
    [uid, roleDirectory],
  );

  const deleteRoleDirectoryEntry = useCallback(async (entryId: string) => {
    try {
      await deleteDoc(doc(db, 'role_directory', entryId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `role_directory/${entryId}`);
    }
  }, []);

  const seedDefaultStaffDirectory = useCallback(async () => {
    if (!uid) return;
    const existingIds = new Set(roleDirectory.map((r) => r.id));
    try {
      const wb = writeBatch(db);
      for (const staff of DEFAULT_STAFF_DIRECTORY) {
        const slug = emailToSlug(staff.defaultEmail);
        const ref = doc(db, 'role_directory', slug);
        if (existingIds.has(slug)) {
          wb.update(ref, {
            memberName: staff.memberName,
            emailSlug: slug,
            role: staff.role,
            sector: staff.sector,
            updatedBy: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          wb.set(ref, {
            memberName: staff.memberName,
            emailSlug: slug,
            role: staff.role,
            sector: staff.sector,
            tenantId: TENANT_ID,
            createdBy: uid,
            updatedBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await wb.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'role_directory');
    }
  }, [uid, roleDirectory]);

  return {
    batches,
    specialDeadlines,
    calendarExceptions,
    teamVacations,
    sectorEmployees,
    interSectorRequests,
    batchItems,
    productRoutings,
    goalSettings,
    sectorHeadcounts,
    userProfiles,
    roleDirectory,
    loadingData,
    saveGoalSettings,
    saveSectorHeadcounts,
    saveSectorEmployee,
    deleteSectorEmployee,
    saveBatch,
    updateBatchRealized,
    deleteBatch,
    seedInitialBatches,
    saveSpecialDeadline,
    bulkSaveSpecialDeadlines,
    deleteSpecialDeadline,
    saveCalendarException,
    deleteCalendarException,
    seedDefaultCalendarExceptions,
    saveTeamVacation,
    deleteTeamVacation,
    importBatchItemsChunked,
    refreshScheduleData,
    deleteBatchItem,
    clearAllBatchItems,
    updateSpecialItem,
    updateShippingItem,
    updateQueueItem,
    reorderQueueItems,
    updateItemStageProgress,
    updateItemLaminadoAp,
    updateItemRevestimento,
    updateItemMovementFlags,
    cancelOrderByNumber,
    updateSectorOperationStatus,
    createInterSectorMaterialRequest,
    fulfillInterSectorRequest,
    logSectorProduction,
    reportSectorOccurrence,
    resolveSectorOccurrence,
    updateUserRole,
    saveRoleDirectoryEntry,
    deleteRoleDirectoryEntry,
    seedDefaultStaffDirectory,
  };
}
