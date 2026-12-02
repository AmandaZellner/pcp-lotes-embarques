import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, TENANT_ID } from '../firebase';
import {
  DEFAULT_STAFF_DIRECTORY,
  emailToSlug,
  ROLE_META,
  sanitizeDocId,
  truncateStr,
  type BatchItem,
  type BatchStatus,
  type CalendarExceptionType,
  type FactoryCalendarException,
  type ProductionBatch,
  type ProductionStatus,
  type RoleDirectoryEntry,
  type ShippingStatus,
  type SpecialStatus,
  type UserProfile,
  type UserRole,
} from '../types/pcp';
import type { ParsedSpreadsheetRow } from '../utils/spreadsheet';
import { normalizeUF } from '../utils/pcpEngine';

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
  line1PieceGoal: number;
  line1UpGoal: number;
  line2ExpStart: string;
  line2ExpEnd: string;
  line2PieceGoal: number;
  line2UpGoal: number;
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
  swappedWithDate: string;
  notes: string;
}

export function usePcpData(uid: string | null, realRole: UserRole) {
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [calendarExceptions, setCalendarExceptions] = useState<FactoryCalendarException[]>([]);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [userProfiles, setUserProfiles] = useState<UserProfile[]>([]);
  const [roleDirectory, setRoleDirectory] = useState<RoleDirectoryEntry[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!uid) {
      setBatches([]);
      setCalendarExceptions([]);
      setBatchItems([]);
      setUserProfiles([]);
      setRoleDirectory([]);
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    let loadedBatches = false;
    let loadedCalendar = false;
    let loadedItems = false;

    const markReady = () => {
      if (loadedBatches && loadedCalendar && loadedItems) {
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

    const qItems = query(
      collection(db, 'batch_items'),
      where('tenantId', '==', TENANT_ID),
    );
    const unsubItems = onSnapshot(
      qItems,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<BatchItem, 'id'>) }))
          .sort((a, b) => a.lote.localeCompare(b.lote) || a.pedido.localeCompare(b.pedido));
        setBatchItems(list);
        loadedItems = true;
        markReady();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'batch_items'),
    );

    let unsubProfiles: (() => void) | null = null;
    let unsubDir: (() => void) | null = null;

    if (realRole === 'admin_pcp') {
      const qProfiles = query(
        collection(db, 'user_profiles'),
        where('tenantId', '==', TENANT_ID),
      );
      unsubProfiles = onSnapshot(
        qProfiles,
        (snap) => {
          setUserProfiles(snap.docs.map((d) => d.data() as UserProfile));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'user_profiles'),
      );

      const qDir = query(
        collection(db, 'role_directory'),
        where('tenantId', '==', TENANT_ID),
      );
      unsubDir = onSnapshot(
        qDir,
        (snap) => {
          setRoleDirectory(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<RoleDirectoryEntry, 'id'>) }))
              .sort((a, b) => a.memberName.localeCompare(b.memberName)),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'role_directory'),
      );
    }

    return () => {
      unsubBatches();
      unsubCal();
      unsubItems();
      if (unsubProfiles) unsubProfiles();
      if (unsubDir) unsubDir();
    };
  }, [uid, realRole]);

  // -------------------------------------------------------------------------
  // Module 1: Production Batches CRUD
  // -------------------------------------------------------------------------
  const saveBatch = useCallback(
    async (input: BatchFormInput) => {
      if (!uid) return;
      const docId = input.id ? sanitizeDocId(input.id) : sanitizeDocId(input.batchCode);
      const ref = doc(db, 'production_batches', docId);
      const existing = batches.find((b) => b.id === docId);

      const l1Pieces = Math.min(500000, Math.max(0, Number(input.line1PieceGoal) || 0));
      const l2Pieces = Math.min(500000, Math.max(0, Number(input.line2PieceGoal) || 0));
      const l1Ups = Math.min(500000, Math.max(0, Number(input.line1UpGoal) || 0));
      const l2Ups = Math.min(500000, Math.max(0, Number(input.line2UpGoal) || 0));
      const totalPieces = Math.min(500000, l1Pieces + l2Pieces);
      const totalUps = Math.min(500000, Math.round((l1Ups + l2Ups) * 10) / 10);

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
        line2ExtraDays: Math.min(120, Math.max(0, Number(input.line2ExtraDays) || 7)),
        line1ExpStart: input.line1ExpStart || '',
        line1ExpEnd: input.line1ExpEnd || '',
        line1PieceGoal: l1Pieces,
        line1UpGoal: l1Ups,
        line2ExpStart: input.line2ExpStart || '',
        line2ExpEnd: input.line2ExpEnd || '',
        line2PieceGoal: l2Pieces,
        line2UpGoal: l2Ups,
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

  const deleteBatch = useCallback(async (batchId: string) => {
    try {
      await deleteDoc(doc(db, 'production_batches', batchId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `production_batches/${batchId}`);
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
  // Module 2: Factory Calendar Exceptions CRUD
  // -------------------------------------------------------------------------
  const saveCalendarException = useCallback(
    async (input: CalendarExceptionInput) => {
      if (!uid) return;
      const docId = input.id
        ? sanitizeDocId(input.id)
        : sanitizeDocId(`${input.type}_${input.date}_${Date.now().toString(36)}`);
      const ref = doc(db, 'factory_calendar', docId);
      const existing = calendarExceptions.find((c) => c.id === docId);

      const weight =
        input.type === 'meio_turno'
          ? 0.5
          : input.type === 'feriado' || input.type === 'ferias_coletivas'
            ? 0
            : input.workdayWeight === 0 || input.workdayWeight === 0.5 || input.workdayWeight === 1
              ? input.workdayWeight
              : 1;

      const baseFields = {
        date: input.date,
        endDate: input.type === 'ferias_coletivas' ? input.endDate : '',
        type: input.type,
        workdayWeight: weight,
        title: truncateStr(input.title, 120),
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
    [uid, calendarExceptions],
  );

  const deleteCalendarException = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, 'factory_calendar', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `factory_calendar/${id}`);
    }
  }, []);

  const seedDefaultCalendarExceptions = useCallback(
    async (year: number) => {
      if (!uid) return;
      const defaults: Array<Omit<CalendarExceptionInput, 'id'> & { slug: string }> = [
        {
          slug: `ferias_coletivas_${year - 1}_12_21`,
          date: `${year - 1}-12-21`,
          endDate: `${year}-01-09`,
          type: 'ferias_coletivas',
          workdayWeight: 0,
          title: `Férias Coletivas (${year - 1}/${year})`,
          swappedWithDate: '',
          notes: '20 dias corridos de parada coletiva de fim de ano.',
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
  // Module 3: Importação Geral (Upsert by ISN Item Lote)
  // -------------------------------------------------------------------------
  const importBatchItemsChunked = useCallback(
    async (
      rows: ParsedSpreadsheetRow[],
      onProgress?: (done: number, total: number) => void,
    ): Promise<{ created: number; updated: number }> => {
      if (!uid) return { created: 0, updated: 0 };

      const existingById = new Map(batchItems.map((it) => [it.id, it]));
      // Deduplicate rows inside the same spreadsheet by ISN Item Lote (last row wins)
      const dedupedMap = new Map<string, ParsedSpreadsheetRow>();
      for (const r of rows) {
        dedupedMap.set(r.docId, r);
      }
      const uniqueRows = Array.from(dedupedMap.values());

      const CHUNK_SIZE = 350;
      let created = 0;
      let updated = 0;
      let processed = 0;

      for (let i = 0; i < uniqueRows.length; i += CHUNK_SIZE) {
        const chunk = uniqueRows.slice(i, i + CHUNK_SIZE);
        const wb = writeBatch(db);

        for (const row of chunk) {
          const existing = existingById.get(row.docId);
          const ref = doc(db, 'batch_items', row.docId);

          if (existing) {
            updated++;
            wb.update(ref, {
              isnItemPedido: row.isnItemPedido,
              exercicio: row.exercicio,
              tipoLote: row.tipoLote,
              tipoProduto: row.tipoProduto,
              grupoProdutos: row.grupoProdutos,
              tipoFabricacao: row.tipoFabricacao,
              quantidade: row.quantidade,
              pedidoClienteRep: row.pedidoClienteRep,
              pedido: row.pedido,
              dataEntrega: row.dataEntrega,
              codCliente: row.codCliente,
              lote: row.lote,
              produto: row.produto,
              descricao: row.descricao,
              observacoes: row.observacoes,
              descricaoPintura: row.descricaoPintura,
              opcionais: row.opcionais,
              valorTotalItem: row.valorTotalItem,
              upUnitaria: row.upUnitaria,
              upTotal: row.upTotal,
              especiais: row.especiais,
              nomeEstado: row.nomeEstado,
              uf: row.uf,
              productLine: row.productLine,
              isSpecial: row.isSpecial,
              pesCode: row.pesCode,
              badges: row.badges,
              // Preserve sectoral progress if already set
              specialStatus:
                existing.specialStatus !== 'nao_aplicavel'
                  ? existing.specialStatus
                  : row.defaultSpecialStatus,
              updatedBy: uid,
              updatedAt: serverTimestamp(),
            });
          } else {
            created++;
            wb.set(ref, {
              isnItemLote: row.isnItemLote,
              isnItemPedido: row.isnItemPedido,
              exercicio: row.exercicio,
              tipoLote: row.tipoLote,
              tipoProduto: row.tipoProduto,
              grupoProdutos: row.grupoProdutos,
              tipoFabricacao: row.tipoFabricacao,
              quantidade: row.quantidade,
              pedidoClienteRep: row.pedidoClienteRep,
              pedido: row.pedido,
              dataEntrega: row.dataEntrega,
              codCliente: row.codCliente,
              lote: row.lote,
              produto: row.produto,
              descricao: row.descricao,
              observacoes: row.observacoes,
              descricaoPintura: row.descricaoPintura,
              opcionais: row.opcionais,
              valorTotalItem: row.valorTotalItem,
              upUnitaria: row.upUnitaria,
              upTotal: row.upTotal,
              especiais: row.especiais,
              nomeEstado: row.nomeEstado,
              uf: row.uf,
              productLine: row.productLine,
              isSpecial: row.isSpecial,
              pesCode: row.pesCode,
              badges: row.badges,
              specialStatus: row.defaultSpecialStatus,
              engineeringNotes: '',
              purchaseNotes: '',
              productionStatus: 'pendente',
              shippingStatus: 'pendente',
              shippingNotes: '',
              tenantId: TENANT_ID,
              createdBy: uid,
              updatedBy: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        try {
          await wb.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'batch_items');
        }

        processed += chunk.length;
        onProgress?.(processed, uniqueRows.length);
      }

      return { created, updated };
    },
    [uid, batchItems],
  );

  const deleteBatchItem = useCallback(async (itemId: string) => {
    try {
      await deleteDoc(doc(db, 'batch_items', itemId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `batch_items/${itemId}`);
    }
  }, []);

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

  // -------------------------------------------------------------------------
  // RBAC Admin PCP Management
  // -------------------------------------------------------------------------
  const updateUserRole = useCallback(
    async (targetProfile: UserProfile, newRole: UserRole) => {
      if (!uid) return;
      const sector = ROLE_META[newRole].sector;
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
    }) => {
      if (!uid) return;
      const slug = emailToSlug(input.email);
      const ref = doc(db, 'role_directory', slug);
      const existing = roleDirectory.find((r) => r.id === slug);
      const sector = ROLE_META[input.role].sector;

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
    calendarExceptions,
    batchItems,
    userProfiles,
    roleDirectory,
    loadingData,
    saveBatch,
    deleteBatch,
    seedInitialBatches,
    saveCalendarException,
    deleteCalendarException,
    seedDefaultCalendarExceptions,
    importBatchItemsChunked,
    deleteBatchItem,
    updateSpecialItem,
    updateShippingItem,
    updateUserRole,
    saveRoleDirectoryEntry,
    deleteRoleDirectoryEntry,
    seedDefaultStaffDirectory,
  };
}
