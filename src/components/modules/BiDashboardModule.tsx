import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDownWideNarrow,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Clock,
  Flame,
  Gauge,
  Layers,
  Package,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  getActiveItemOccurrences,
  getActiveMissingMaterialAlerts,
  PRODUCTION_SECTOR_LABELS,
  type BatchItem,
  type FabricationType,
  type ProductionBatch,
  type ProductRouting,
  type RoutingStage,
  type StageStatus,
} from '../../types/pcp';
import {
  classifyBatchByCode,
  FABRICATION_LABELS,
  FABRICATION_SHORT_LABELS,
  formatDecimal,
  formatInt,
  getItemMovementStatus,
  getPrimaryOrderNumber,
  isBatchItemCompleted,
  normalizeFabricationType,
  normalizeProductRoutingKey,
  normalizeUF,
  parseISODate,
  parseRoutingStages,
} from '../../utils/pcpEngine';
import { normalizeLinhaValue } from '../../utils/spreadsheet';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  productRoutings?: ProductRouting[];
  loading: boolean;
  onGoToImport?: () => void;
}

type GeographicRegion =
  | 'Sul'
  | 'Sudeste'
  | 'Centro-Oeste'
  | 'Nordeste'
  | 'Norte'
  | 'Sem UF';

const REGION_ORDER: GeographicRegion[] = [
  'Sudeste',
  'Sul',
  'Centro-Oeste',
  'Nordeste',
  'Norte',
  'Sem UF',
];

const UF_TO_REGION: Record<string, GeographicRegion> = {
  PR: 'Sul',
  RS: 'Sul',
  SC: 'Sul',
  ES: 'Sudeste',
  MG: 'Sudeste',
  RJ: 'Sudeste',
  SP: 'Sudeste',
  DF: 'Centro-Oeste',
  GO: 'Centro-Oeste',
  MT: 'Centro-Oeste',
  MS: 'Centro-Oeste',
  AL: 'Nordeste',
  BA: 'Nordeste',
  CE: 'Nordeste',
  MA: 'Nordeste',
  PB: 'Nordeste',
  PE: 'Nordeste',
  PI: 'Nordeste',
  RN: 'Nordeste',
  SE: 'Nordeste',
  AC: 'Norte',
  AM: 'Norte',
  AP: 'Norte',
  PA: 'Norte',
  RO: 'Norte',
  RR: 'Norte',
  TO: 'Norte',
};

const STANDARD_BATCH_TYPES = [
  'Regular',
  'Assistência',
  'Est. Mercado',
  'Especiais',
  'Estoque Franquias',
  'Zeall',
] as const;

const BATCH_TYPE_COLOR_MAP: Record<string, string> = {
  Regular: '#2563eb',
  Especiais: '#dc2626',
  'Estoque Franquias': '#0d9488',
  Assistência: '#f59e0b',
  'Est. Mercado': '#7c3aed',
  Zeall: '#db2777',
};

const MONTH_LABELS = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

const FABRICATION_COLORS: Record<FabricationType, string> = {
  INTERNA: '#2563eb',
  TERCEIRIZADA: '#f59e0b',
  MISTA: '#0d9488',
};

const PRODUCT_LINE_COLOR_MAP: Record<string, string> = {
  CLASSIC: '#2563eb',
  TRENDS: '#0d9488',
  "L'AVENIR": '#7c3aed',
  URBAN: '#ea580c',
  ZEALL: '#db2777',
  ENJOY: '#0284c7',
  'ENJOY COLORS': '#06b6d4',
  FRANQUIAS: '#4f46e5',
  'CASA BAUDUCCO': '#ca8a04',
  GIRAFFAS: '#d97706',
  'REI DO MATE': '#15803d',
  OUTBACK: '#b91c1c',
  RASCAL: '#9333ea',
  'QUIERO CAFE': '#92400e',
  'NOVO CONCEITO': '#4338ca',
  OUTDOOR: '#16a34a',
  OFFICE: '#475569',
};

const FALLBACK_PALETTE = [
  '#2563eb',
  '#0d9488',
  '#7c3aed',
  '#ea580c',
  '#db2777',
  '#0284c7',
  '#16a34a',
  '#ca8a04',
  '#4f46e5',
  '#e11d48',
];

const GROUP_BAR_PALETTE = [
  '#1d4ed8',
  '#2563eb',
  '#0284c7',
  '#0d9488',
  '#059669',
  '#4f46e5',
  '#7c3aed',
  '#d97706',
];

// Compact 6-sector bottleneck panel (excludes Lustração & Tapeçaria as requested)
type BiSectorKey =
  | 'marcenaria'
  | 'tampos'
  | 'montagem'
  | 'pintura'
  | 'almoxarifado'
  | 'expedicao';

const BI_SECTOR_KEYS = new Set<string>([
  'marcenaria',
  'tampos',
  'montagem',
  'pintura',
  'almoxarifado',
  'expedicao',
]);

const BI_SECTORS: Array<{
  key: BiSectorKey;
  label: string;
  dotClass: string;
}> = [
  { key: 'marcenaria', label: 'Marcenaria', dotClass: 'bg-amber-600' },
  { key: 'tampos', label: 'Tampos', dotClass: 'bg-sky-600' },
  { key: 'montagem', label: 'Montagem', dotClass: 'bg-blue-600' },
  { key: 'pintura', label: 'Pintura', dotClass: 'bg-violet-600' },
  { key: 'almoxarifado', label: 'Almoxarifado', dotClass: 'bg-teal-600' },
  { key: 'expedicao', label: 'Expedição', dotClass: 'bg-emerald-600' },
];

const BATCH_PIECE_GOAL = 3000;
const WEEKLY_UP_CAPACITY_5X2 = 4200;
const WEEKLY_HOURS_5X2 = 42;

function stripAccentsUpper(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function toTitleCasePt(raw: string): string {
  const lowerWords = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com']);
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) => {
      if (!word) return '';
      if (idx > 0 && lowerWords.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function getGeographicRegion(item: BatchItem): GeographicRegion {
  const uf = normalizeUF(item.uf || item.nomeEstado);
  if (!uf) return 'Sem UF';
  return UF_TO_REGION[uf] ?? 'Sem UF';
}

function normalizeBatchTypeLabel(item: BatchItem): string {
  const raw = String(item.tipoLote || '').trim();
  const norm = stripAccentsUpper(raw);

  if (!norm) {
    const cls = classifyBatchByCode(item.lote);
    if (cls.category === 'assistencia') return 'Assistência';
    if (cls.category === 'estoque') return 'Estoque Franquias';
    if (cls.category === 'especial') return 'Especiais';
    if (cls.category === 'terceirizados_zeall') return 'Zeall';
    return item.productLine === 'LINHA_2' ? 'Zeall' : 'Regular';
  }
  if (norm.includes('ZEALL') || norm.includes('ENJOY')) return 'Zeall';
  if (norm.includes('FRANQUIA')) return 'Estoque Franquias';
  if (
    norm.includes('MERCADO') ||
    norm === 'EST MERCADO' ||
    norm === 'EST. MERCADO' ||
    norm === 'ESTOQUE MERCADO'
  ) {
    return 'Est. Mercado';
  }
  if (norm.includes('ASSIST')) return 'Assistência';
  if (norm.includes('ESPEC')) return 'Especiais';
  if (norm === 'REGULAR' || norm === 'NORMAL' || norm === 'PADRAO' || norm === 'LINHA') {
    return 'Regular';
  }
  return toTitleCasePt(raw);
}

const PRODUCT_GROUP_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Cadeira', regex: /\bCADEIRAS?\b/ },
  { label: 'Poltrona', regex: /\bPOLTRONAS?\b/ },
  { label: 'Banqueta', regex: /\bBANQUETAS?\b/ },
  { label: 'Longarina', regex: /\bLONGARINAS?\b/ },
  { label: 'Booth', regex: /\bBOOTHS?\b/ },
  { label: 'Sofá', regex: /\bSOFAS?\b/ },
  { label: 'Tampo', regex: /\bTAMPOS?\b/ },
  { label: 'Base', regex: /\bBASES?\b|\bPE\s+DE\s+MESA|\bCOLUNA\b/ },
  { label: 'Mesa', regex: /\bMESAS?\b|\bBISTRO\b|\bAPARADOR\b/ },
  { label: 'Banco', regex: /\bBANCOS?\b|\bPUFFS?\b|\bPUFE\b/ },
  { label: 'Balcão', regex: /\bBALC(?:AO|OES)\b|\bCAIXA\b|\bESTACAO\b|\bGONDOLA\b/ },
  { label: 'Armário', regex: /\bARMARIOS?\b|\bGABINETES?\b|\bESTANTES?\b|\bCRISTALEIRA\b/ },
  { label: 'Espreguiçadeira', regex: /\bESPREGUICADEIRAS?\b|\bCHAISE\b/ },
  { label: 'Acessório', regex: /\bACESSORIOS?\b|\bALMOFADAS?\b|\bCAPA\b|\bKIT\b|\bSUPORTE\b/ },
];

function formatIntPtBR(val: number): string {
  return Math.round(Number(val) || 0).toLocaleString('pt-BR');
}

function stripNumericPrefix(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\d+\s*[-–—]+\s*/, '')
    .trim();
}

/**
 * Resolves the commercial product line strictly from the ERP "LINHA" column,
 * stripping ONLY the numeric prefix before the hyphen (e.g. "1 - CLASSIC" -> "CLASSIC",
 * "41 - ENJOY COLORS" -> "ENJOY COLORS", "48 - URBAN" -> "URBAN").
 * NEVER guesses from product description and NEVER replaces with product group (Cadeira, Componente, etc.).
 */
function resolveProductLineName(item: BatchItem): { name: string; missingDedicatedLinha: boolean } {
  const fromLinha = normalizeLinhaValue(item.linha);
  if (fromLinha) {
    return { name: fromLinha, missingDedicatedLinha: false };
  }

  // Legacy compatibility ONLY if an older import stored a numeric-coded line (e.g. "1 - CLASSIC") in grupoProdutos
  const rawGrupo = String(item.grupoProdutos || '').trim();
  if (/^\d+\s*[-–—]+\s*.+$/.test(rawGrupo)) {
    const cleaned = normalizeLinhaValue(rawGrupo);
    if (cleaned) {
      return { name: cleaned, missingDedicatedLinha: false };
    }
  }

  return { name: 'SEM LINHA', missingDedicatedLinha: true };
}

function resolveProductGroup(item: BatchItem): string {
  const candidates = [
    stripAccentsUpper(item.tipoProduto),
    stripAccentsUpper(item.grupoProdutos),
    stripAccentsUpper(item.descricao),
    stripAccentsUpper(item.produto),
  ];

  for (const text of candidates) {
    if (!text) continue;
    for (const rule of PRODUCT_GROUP_PATTERNS) {
      if (rule.regex.test(text)) {
        return rule.label;
      }
    }
  }

  const rawType = stripNumericPrefix(item.tipoProduto);
  if (rawType && rawType !== '-' && rawType !== '—') {
    return toTitleCasePt(rawType);
  }

  const rawGroup = stripNumericPrefix(item.grupoProdutos);
  if (rawGroup && rawGroup !== '-' && rawGroup !== '—' && !/^\d+\s*[-–—]+/.test(item.grupoProdutos || '')) {
    return toTitleCasePt(rawGroup);
  }

  return 'Outros';
}

function isTurboItem(item: BatchItem): boolean {
  const combined = stripAccentsUpper(`${item.observacoes || ''} ${(item.badges || []).join(' ')}`);
  return /ENTREGA\s+TURBO|\bTURBO\b/.test(combined);
}

function getLineColor(lineName: string, index: number): string {
  if (lineName === 'SEM LINHA') return '#94a3b8';
  return PRODUCT_LINE_COLOR_MAP[lineName] ?? FALLBACK_PALETTE[index % FALLBACK_PALETTE.length];
}

function getBatchTypeColor(batchType: string, index: number): string {
  return BATCH_TYPE_COLOR_MAP[batchType] ?? FALLBACK_PALETTE[index % FALLBACK_PALETTE.length];
}

interface NormalizedBiItem {
  raw: BatchItem;
  exercicio: string;
  region: GeographicRegion;
  lote: string;
  tipoLote: string;
  fabricacao: FabricationType;
  productLineName: string;
  missingDedicatedLinha: boolean;
  hasPes: boolean;
  isTurbo: boolean;
  dataEntrega: string;
  monthIndex: number | null;
  orderKey: string;
  productCode: string;
  productDescription: string;
  productKey: string;
  productGroup: string;
  quantidade: number;
  upTotal: number;
  sectorStatuses: Map<BiSectorKey, 'concluido' | 'pendente'>;
}

type ProductSortField = 'upTotal' | 'quantidade' | 'productCode';

export function BiDashboardModule({
  batches,
  batchItems,
  productRoutings = [],
  loading,
  onGoToImport,
}: Props) {
  // Synchronized top filters
  const [exercicioFilter, setExercicioFilter] = useState<string>('ALL');
  const [regionFilter, setRegionFilter] = useState<string>('ALL');
  const [loteFilter, setLoteFilter] = useState<string>('ALL');
  const [tipoLoteFilter, setTipoLoteFilter] = useState<string>('ALL');
  const [fabFilter, setFabFilter] = useState<'ALL' | FabricationType>('ALL');
  const [pesFilter, setPesFilter] = useState<'ALL' | 'WITH_PES' | 'WITHOUT_PES'>('ALL');
  const [lineFilter, setLineFilter] = useState<string>('ALL');
  const [sectorFilter, setSectorFilter] = useState<'ALL' | BiSectorKey>('ALL');
  const [deliveryStart, setDeliveryStart] = useState<string>('');
  const [deliveryEnd, setDeliveryEnd] = useState<string>('');

  // Product ranking controls
  const [productSearch, setProductSearch] = useState<string>('');
  const [productSort, setProductSort] = useState<ProductSortField>('upTotal');
  const [showAllProducts, setShowAllProducts] = useState<boolean>(false);

  const batchExerciseByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of batches) {
      if (b.batchCode && b.exercise) {
        map.set(b.batchCode.trim().toUpperCase(), String(b.exercise));
      }
    }
    return map;
  }, [batches]);

  const routingByProductKey = useMemo(() => {
    const map = new Map<string, ProductRouting>();
    for (const r of productRoutings) {
      const key = normalizeProductRoutingKey(r.productCode);
      if (key) map.set(key, r);
    }
    return map;
  }, [productRoutings]);

  const normalizedItems = useMemo<NormalizedBiItem[]>(() => {
    return batchItems
      .filter((item) => !getItemMovementStatus(item).isCancelled)
      .map((item) => {
      const lote = String(item.lote || '').trim() || 'Sem lote';
      const parsedDate = parseISODate(item.dataEntrega);
      const exercicioFromItem = String(item.exercicio || '').trim();
      const exercicioFromBatch = batchExerciseByCode.get(lote.toUpperCase()) || '';
      const exercicioFromDate = parsedDate ? String(parsedDate.getFullYear()) : '';
      const exercicio =
        exercicioFromItem || exercicioFromBatch || exercicioFromDate || 'Sem exercício';

      const productCode = String(item.produto || '').trim() || 'SEM CÓDIGO';
      const productDescription = String(item.descricao || '').trim() || 'Sem descrição';
      const productKey = `${productCode.toUpperCase()}__${productDescription.toUpperCase()}`;

      const orderNum = getPrimaryOrderNumber(item);
      const orderKey = orderNum ? orderNum.trim().toUpperCase() : item.id;

      // Resolve routing stages (only tracking the 6 active bottleneck sectors)
      const memorized = routingByProductKey.get(normalizeProductRoutingKey(item.produto));
      let stages: RoutingStage[] = [];
      if (item.routingStages && item.routingStages.length > 0) {
        stages = item.routingStages;
      } else if (
        item.etapaA ||
        item.etapaB ||
        item.etapaC ||
        item.etapaD ||
        item.etapaE
      ) {
        stages = parseRoutingStages(
          item.etapaA,
          item.etapaB,
          item.etapaC,
          item.etapaD,
          item.etapaE,
        );
      } else if (memorized && memorized.routingStages && memorized.routingStages.length > 0) {
        stages = memorized.routingStages;
      }

      const itemFullyCompleted = isBatchItemCompleted(item, stages);
      const stageProgress = item.stageProgress ?? {};

      const sectorStatuses = new Map<BiSectorKey, 'concluido' | 'pendente'>();
      for (const st of stages) {
        if (!BI_SECTOR_KEYS.has(st.sector)) continue;
        const secKey = st.sector as BiSectorKey;
        const stStatus: StageStatus = itemFullyCompleted
          ? 'concluido'
          : (stageProgress[st.key] ?? 'pendente');
        const isDone = stStatus === 'concluido';
        const prev = sectorStatuses.get(secKey);
        if (prev === undefined) {
          sectorStatuses.set(secKey, isDone ? 'concluido' : 'pendente');
        } else if (!isDone) {
          sectorStatuses.set(secKey, 'pendente');
        }
      }

      const lineResolved = resolveProductLineName(item);

      return {
        raw: item,
        exercicio,
        region: getGeographicRegion(item),
        lote,
        tipoLote: normalizeBatchTypeLabel(item),
        fabricacao: normalizeFabricationType(item.tipoFabricacao),
        productLineName: lineResolved.name,
        missingDedicatedLinha: lineResolved.missingDedicatedLinha,
        hasPes: Boolean(String(item.pesCode || '').trim()),
        isTurbo: isTurboItem(item),
        dataEntrega: parsedDate ? item.dataEntrega : '',
        monthIndex: parsedDate ? parsedDate.getMonth() : null,
        orderKey,
        productCode,
        productDescription,
        productKey,
        productGroup: resolveProductGroup(item),
        quantidade: Number(item.quantidade) || 0,
        upTotal: Number(item.upTotal) || 0,
        sectorStatuses,
      };
    });
  }, [batchItems, batchExerciseByCode, routingByProductKey]);

  const filterOptions = useMemo(() => {
    const exercicios = new Set<string>();
    const lotes = new Set<string>();
    const tiposLote = new Set<string>(STANDARD_BATCH_TYPES);
    const regionsPresent = new Set<GeographicRegion>();
    const lines = new Set<string>();

    for (const it of normalizedItems) {
      if (it.exercicio) exercicios.add(it.exercicio);
      if (it.lote) lotes.add(it.lote);
      if (it.tipoLote) tiposLote.add(it.tipoLote);
      if (it.productLineName) lines.add(it.productLineName);
      regionsPresent.add(it.region);
    }

    const sortedExercicios = Array.from(exercicios).sort((a, b) => b.localeCompare(a, 'pt-BR'));
    const sortedLotes = Array.from(lotes).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const extraTipos = Array.from(tiposLote)
      .filter((t) => !(STANDARD_BATCH_TYPES as readonly string[]).includes(t))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const sortedTiposLote = [...STANDARD_BATCH_TYPES, ...extraTipos];
    const sortedRegions = REGION_ORDER.filter(
      (r) => r !== 'Sem UF' || regionsPresent.has('Sem UF'),
    );
    const sortedLines = Array.from(lines).sort((a, b) => {
      if (a === 'SEM LINHA') return 1;
      if (b === 'SEM LINHA') return -1;
      return a.localeCompare(b, 'pt-BR');
    });

    return {
      exercicios: sortedExercicios,
      lotes: sortedLotes,
      tiposLote: sortedTiposLote,
      regions: sortedRegions,
      lines: sortedLines,
    };
  }, [normalizedItems]);

  const filteredItems = useMemo(() => {
    const rangeStart =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryEnd : deliveryStart;
    const rangeEnd =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryStart : deliveryEnd;

    return normalizedItems.filter((it) => {
      if (exercicioFilter !== 'ALL' && it.exercicio !== exercicioFilter) return false;
      if (regionFilter !== 'ALL' && it.region !== regionFilter) return false;
      if (loteFilter !== 'ALL' && it.lote !== loteFilter) return false;
      if (tipoLoteFilter !== 'ALL' && it.tipoLote !== tipoLoteFilter) return false;
      if (fabFilter !== 'ALL' && it.fabricacao !== fabFilter) return false;
      if (pesFilter === 'WITH_PES' && !it.hasPes) return false;
      if (pesFilter === 'WITHOUT_PES' && it.hasPes) return false;
      if (lineFilter !== 'ALL' && it.productLineName !== lineFilter) return false;
      if (sectorFilter !== 'ALL' && !it.sectorStatuses.has(sectorFilter)) return false;
      if (rangeStart || rangeEnd) {
        if (!it.dataEntrega) return false;
        if (rangeStart && it.dataEntrega < rangeStart) return false;
        if (rangeEnd && it.dataEntrega > rangeEnd) return false;
      }
      return true;
    });
  }, [
    normalizedItems,
    exercicioFilter,
    regionFilter,
    loteFilter,
    tipoLoteFilter,
    fabFilter,
    pesFilter,
    lineFilter,
    sectorFilter,
    deliveryStart,
    deliveryEnd,
  ]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (exercicioFilter !== 'ALL') count++;
    if (regionFilter !== 'ALL') count++;
    if (loteFilter !== 'ALL') count++;
    if (tipoLoteFilter !== 'ALL') count++;
    if (fabFilter !== 'ALL') count++;
    if (pesFilter !== 'ALL') count++;
    if (lineFilter !== 'ALL') count++;
    if (sectorFilter !== 'ALL') count++;
    if (deliveryStart || deliveryEnd) count++;
    return count;
  }, [
    exercicioFilter,
    regionFilter,
    loteFilter,
    tipoLoteFilter,
    fabFilter,
    pesFilter,
    lineFilter,
    sectorFilter,
    deliveryStart,
    deliveryEnd,
  ]);

  const handleClearFilters = () => {
    setExercicioFilter('ALL');
    setRegionFilter('ALL');
    setLoteFilter('ALL');
    setTipoLoteFilter('ALL');
    setFabFilter('ALL');
    setPesFilter('ALL');
    setLineFilter('ALL');
    setSectorFilter('ALL');
    setDeliveryStart('');
    setDeliveryEnd('');
  };

  // 1. Compact KPIs
  const kpis = useMemo(() => {
    let totalPieces = 0;
    let totalUps = 0;
    const uniqueOrders = new Set<string>();
    const uniquePesOrders = new Set<string>();
    const uniqueTurboOrders = new Set<string>();
    const uniqueSkus = new Set<string>();
    const uniqueGroups = new Set<string>();
    const uniqueLines = new Set<string>();
    const uniqueBatches = new Set<string>();

    for (const it of filteredItems) {
      totalPieces += it.quantidade;
      totalUps += it.upTotal;
      uniqueOrders.add(it.orderKey);
      uniqueSkus.add(it.productCode.toUpperCase());
      uniqueGroups.add(it.productGroup);
      uniqueLines.add(it.productLineName);
      if (it.lote && it.lote !== 'Sem lote') uniqueBatches.add(it.lote);
      if (it.hasPes) uniquePesOrders.add(it.orderKey);
      if (it.isTurbo) uniqueTurboOrders.add(it.orderKey);
    }

    const activeBatchCount = Math.max(1, uniqueBatches.size);
    const piecesGoalTotal = activeBatchCount * BATCH_PIECE_GOAL;
    const piecesGoalPct =
      piecesGoalTotal > 0 ? Math.round((totalPieces / piecesGoalTotal) * 1000) / 10 : 0;

    const equivalentWeeks5x2 = totalUps / WEEKLY_UP_CAPACITY_5X2;
    const equivalentHours5x2 = equivalentWeeks5x2 * WEEKLY_HOURS_5X2;

    return {
      totalPieces,
      totalUps: Math.round(totalUps * 10) / 10,
      uniqueOrdersCount: uniqueOrders.size,
      uniquePesOrdersCount: uniquePesOrders.size,
      uniqueTurboOrdersCount: uniqueTurboOrders.size,
      uniqueSkusCount: uniqueSkus.size,
      uniqueGroupsCount: uniqueGroups.size,
      uniqueLinesCount: uniqueLines.size,
      activeBatchCount,
      piecesGoalTotal,
      piecesGoalPct,
      equivalentWeeks5x2: Math.round(equivalentWeeks5x2 * 10) / 10,
      equivalentHours5x2: Math.round(equivalentHours5x2 * 10) / 10,
    };
  }, [filteredItems]);

  // 2. Compact 6-Sector Bottleneck Strip (+ Real-Time Sector Occurrences & Missing Material)
  const sectorBottlenecks = useMemo(() => {
    const stats = new Map<
      BiSectorKey,
      {
        pendingPieces: number;
        completedPieces: number;
        occurrenceCount: number;
        waitingMpCount: number;
      }
    >();
    for (const s of BI_SECTORS) {
      stats.set(s.key, {
        pendingPieces: 0,
        completedPieces: 0,
        occurrenceCount: 0,
        waitingMpCount: 0,
      });
    }

    let itemsWithRouting = 0;
    const activeOccurrences: Array<{
      itemId: string;
      pedido: string;
      lote: string;
      produto: string;
      sectorLabel: string;
      reasonLabel: string;
      notes: string;
      reportedByName: string;
    }> = [];

    for (const it of filteredItems) {
      if (it.sectorStatuses.size > 0) itemsWithRouting++;
      for (const [sec, status] of it.sectorStatuses.entries()) {
        const bucket = stats.get(sec);
        if (!bucket) continue;
        if (status === 'concluido') {
          bucket.completedPieces += it.quantidade;
        } else {
          bucket.pendingPieces += it.quantidade;
        }
      }

      const itemOccs = getActiveItemOccurrences(it.raw);
      for (const { sector: occSec, occurrence } of itemOccs) {
        const bucket = stats.get(occSec as BiSectorKey);
        if (bucket) bucket.occurrenceCount++;
        activeOccurrences.push({
          itemId: it.raw.id,
          pedido: getPrimaryOrderNumber(it.raw),
          lote: it.lote,
          produto: it.raw.produto,
          sectorLabel: PRODUCTION_SECTOR_LABELS[occSec],
          reasonLabel: occurrence.reasonLabel,
          notes: occurrence.notes,
          reportedByName: occurrence.reportedByName,
        });
      }

      const itemMpAlerts = getActiveMissingMaterialAlerts(it.raw);
      for (const { sector: mpSec } of itemMpAlerts) {
        const bucket = stats.get(mpSec as BiSectorKey);
        if (bucket) bucket.waitingMpCount++;
      }
    }

    const cards = BI_SECTORS.map((sec) => {
      const b = stats.get(sec.key)!;
      const totalPieces = b.pendingPieces + b.completedPieces;
      const completedPct =
        totalPieces > 0 ? Math.round((b.completedPieces / totalPieces) * 100) : 0;
      const pendingPct = totalPieces > 0 ? 100 - completedPct : 0;
      return {
        ...sec,
        pendingPieces: b.pendingPieces,
        completedPieces: b.completedPieces,
        occurrenceCount: b.occurrenceCount,
        waitingMpCount: b.waitingMpCount,
        totalPieces,
        completedPct,
        pendingPct,
      };
    });

    const maxPendingPieces = Math.max(0, ...cards.map((c) => c.pendingPieces));
    return {
      cards,
      itemsWithRouting,
      maxPendingPieces,
      activeOccurrences,
    };
  }, [filteredItems]);

  // 3. Volume by Product Line (interactive — keeps all lines visible when one is selected)
  const productLinesResult = useMemo(() => {
    const rangeStart =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryEnd : deliveryStart;
    const rangeEnd =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryStart : deliveryEnd;

    const baseItems = normalizedItems.filter((it) => {
      if (exercicioFilter !== 'ALL' && it.exercicio !== exercicioFilter) return false;
      if (regionFilter !== 'ALL' && it.region !== regionFilter) return false;
      if (loteFilter !== 'ALL' && it.lote !== loteFilter) return false;
      if (tipoLoteFilter !== 'ALL' && it.tipoLote !== tipoLoteFilter) return false;
      if (fabFilter !== 'ALL' && it.fabricacao !== fabFilter) return false;
      if (pesFilter === 'WITH_PES' && !it.hasPes) return false;
      if (pesFilter === 'WITHOUT_PES' && it.hasPes) return false;
      if (sectorFilter !== 'ALL' && !it.sectorStatuses.has(sectorFilter)) return false;
      if (rangeStart || rangeEnd) {
        if (!it.dataEntrega) return false;
        if (rangeStart && it.dataEntrega < rangeStart) return false;
        if (rangeEnd && it.dataEntrega > rangeEnd) return false;
      }
      return true;
    });

    const map = new Map<
      string,
      { line: string; pieces: number; ups: number; orders: Set<string> }
    >();
    let baseTotalPieces = 0;
    let missingLinhaCount = 0;

    for (const it of baseItems) {
      baseTotalPieces += it.quantidade;
      if (it.productLineName === 'SEM LINHA') missingLinhaCount++;
      const existing = map.get(it.productLineName);
      if (existing) {
        existing.pieces += it.quantidade;
        existing.ups += it.upTotal;
        existing.orders.add(it.orderKey);
      } else {
        map.set(it.productLineName, {
          line: it.productLineName,
          pieces: it.quantidade,
          ups: it.upTotal,
          orders: new Set([it.orderKey]),
        });
      }
    }

    const rows = Array.from(map.values())
      .sort((a, b) => b.pieces - a.pieces || b.ups - a.ups)
      .slice(0, 15)
      .map((entry, idx) => {
        const pct =
          baseTotalPieces > 0 ? Math.round((entry.pieces / baseTotalPieces) * 1000) / 10 : 0;
        return {
          line: entry.line,
          pieces: entry.pieces,
          ups: Math.round(entry.ups * 10) / 10,
          orders: entry.orders.size,
          pct,
          valueLabel: `${formatIntPtBR(entry.pieces)} (${formatDecimal(pct, 1)}%)`,
          color: getLineColor(entry.line, idx),
        };
      });

    return { rows, missingLinhaCount, totalLinesFound: map.size };
  }, [
    normalizedItems,
    exercicioFilter,
    regionFilter,
    loteFilter,
    tipoLoteFilter,
    fabFilter,
    pesFilter,
    sectorFilter,
    deliveryStart,
    deliveryEnd,
  ]);

  // 4. Top Product Groups
  const topGroupsData = useMemo(() => {
    const map = new Map<
      string,
      { group: string; pieces: number; ups: number; skus: Set<string> }
    >();

    for (const it of filteredItems) {
      const existing = map.get(it.productGroup);
      if (existing) {
        existing.pieces += it.quantidade;
        existing.ups += it.upTotal;
        existing.skus.add(it.productCode.toUpperCase());
      } else {
        map.set(it.productGroup, {
          group: it.productGroup,
          pieces: it.quantidade,
          ups: it.upTotal,
          skus: new Set([it.productCode.toUpperCase()]),
        });
      }
    }

    return Array.from(map.values())
      .sort((a, b) => b.pieces - a.pieces || b.ups - a.ups)
      .slice(0, 10)
      .map((entry, idx) => {
        const pct =
          kpis.totalPieces > 0 ? Math.round((entry.pieces / kpis.totalPieces) * 1000) / 10 : 0;
        return {
          group: entry.group,
          pieces: entry.pieces,
          ups: Math.round(entry.ups * 10) / 10,
          skus: entry.skus.size,
          pct,
          valueLabel: `${formatIntPtBR(entry.pieces)} (${formatDecimal(pct, 1)}%)`,
          color: GROUP_BAR_PALETTE[idx % GROUP_BAR_PALETTE.length],
        };
      });
  }, [filteredItems, kpis.totalPieces]);

  // 5. Monthly Volume (Jan - Dez)
  const monthlyData = useMemo(() => {
    const buckets = MONTH_LABELS.map((month, index) => ({
      month,
      index,
      pieces: 0,
      ups: 0,
      orders: new Set<string>(),
    }));
    let undatedPieces = 0;

    for (const it of filteredItems) {
      if (it.monthIndex === null) {
        undatedPieces += it.quantidade;
        continue;
      }
      const b = buckets[it.monthIndex];
      b.pieces += it.quantidade;
      b.ups += it.upTotal;
      b.orders.add(it.orderKey);
    }

    return {
      rows: buckets.map((b) => ({
        month: b.month,
        pieces: b.pieces,
        ups: Math.round(b.ups * 10) / 10,
        orders: b.orders.size,
      })),
      undatedPieces,
    };
  }, [filteredItems]);

  // 6. Fabrication Type Distribution
  const fabricationData = useMemo(() => {
    const types: FabricationType[] = ['INTERNA', 'TERCEIRIZADA', 'MISTA'];
    const totals: Record<FabricationType, { pieces: number; ups: number; items: number }> = {
      INTERNA: { pieces: 0, ups: 0, items: 0 },
      TERCEIRIZADA: { pieces: 0, ups: 0, items: 0 },
      MISTA: { pieces: 0, ups: 0, items: 0 },
    };

    for (const it of filteredItems) {
      totals[it.fabricacao].pieces += it.quantidade;
      totals[it.fabricacao].ups += it.upTotal;
      totals[it.fabricacao].items += 1;
    }

    const totalPieces = types.reduce((acc, t) => acc + totals[t].pieces, 0);

    return types.map((type) => {
      const pieces = totals[type].pieces;
      const pct = totalPieces > 0 ? (pieces / totalPieces) * 100 : 0;
      return {
        type,
        name: FABRICATION_SHORT_LABELS[type],
        fullName: FABRICATION_LABELS[type],
        pieces,
        ups: Math.round(totals[type].ups * 10) / 10,
        items: totals[type].items,
        pct: Math.round(pct * 10) / 10,
        color: FABRICATION_COLORS[type],
      };
    });
  }, [filteredItems]);

  // 7. Resumo por Tipo de Lote (as interactive compact chart — keeps all batch types visible when filtering by tipoLote)
  const batchTypeChartData = useMemo(() => {
    const rangeStart =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryEnd : deliveryStart;
    const rangeEnd =
      deliveryStart && deliveryEnd && deliveryStart > deliveryEnd ? deliveryStart : deliveryEnd;

    const baseItems = normalizedItems.filter((it) => {
      if (exercicioFilter !== 'ALL' && it.exercicio !== exercicioFilter) return false;
      if (regionFilter !== 'ALL' && it.region !== regionFilter) return false;
      if (loteFilter !== 'ALL' && it.lote !== loteFilter) return false;
      if (fabFilter !== 'ALL' && it.fabricacao !== fabFilter) return false;
      if (pesFilter === 'WITH_PES' && !it.hasPes) return false;
      if (pesFilter === 'WITHOUT_PES' && it.hasPes) return false;
      if (lineFilter !== 'ALL' && it.productLineName !== lineFilter) return false;
      if (sectorFilter !== 'ALL' && !it.sectorStatuses.has(sectorFilter)) return false;
      if (rangeStart || rangeEnd) {
        if (!it.dataEntrega) return false;
        if (rangeStart && it.dataEntrega < rangeStart) return false;
        if (rangeEnd && it.dataEntrega > rangeEnd) return false;
      }
      return true;
    });

    const map = new Map<
      string,
      { tipoLote: string; pieces: number; ups: number; orders: Set<string> }
    >();
    let baseTotalPieces = 0;
    let baseTotalUps = 0;
    const allOrders = new Set<string>();

    for (const it of baseItems) {
      baseTotalPieces += it.quantidade;
      baseTotalUps += it.upTotal;
      allOrders.add(it.orderKey);
      const existing = map.get(it.tipoLote);
      if (existing) {
        existing.pieces += it.quantidade;
        existing.ups += it.upTotal;
        existing.orders.add(it.orderKey);
      } else {
        map.set(it.tipoLote, {
          tipoLote: it.tipoLote,
          pieces: it.quantidade,
          ups: it.upTotal,
          orders: new Set([it.orderKey]),
        });
      }
    }

    const rows = Array.from(map.values())
      .sort((a, b) => b.pieces - a.pieces || b.ups - a.ups)
      .slice(0, 7)
      .map((entry, idx) => {
        const pct =
          baseTotalPieces > 0 ? Math.round((entry.pieces / baseTotalPieces) * 1000) / 10 : 0;
        const upsRounded = Math.round(entry.ups * 10) / 10;
        return {
          tipoLote: entry.tipoLote,
          shortLabel:
            entry.tipoLote === 'Estoque Franquias' ? 'Est. Franquias' : entry.tipoLote,
          pieces: entry.pieces,
          ups: upsRounded,
          orders: entry.orders.size,
          pct,
          valueLabel: `${formatIntPtBR(entry.pieces)} pçs · ${formatIntPtBR(upsRounded)} UP (${formatDecimal(pct, 0)}%)`,
          color: getBatchTypeColor(entry.tipoLote, idx),
        };
      });

    return {
      rows,
      totalPieces: baseTotalPieces,
      totalUps: Math.round(baseTotalUps * 10) / 10,
      totalOrders: allOrders.size,
    };
  }, [
    normalizedItems,
    exercicioFilter,
    regionFilter,
    loteFilter,
    fabFilter,
    pesFilter,
    lineFilter,
    sectorFilter,
    deliveryStart,
    deliveryEnd,
  ]);

  // 8. Product Ranking Table
  const productRanking = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        productCode: string;
        description: string;
        group: string;
        line: string;
        quantidade: number;
        upTotal: number;
      }
    >();

    for (const it of filteredItems) {
      const existing = map.get(it.productKey);
      if (existing) {
        existing.quantidade += it.quantidade;
        existing.upTotal += it.upTotal;
      } else {
        map.set(it.productKey, {
          key: it.productKey,
          productCode: it.productCode,
          description: it.productDescription,
          group: it.productGroup,
          line: it.productLineName,
          quantidade: it.quantidade,
          upTotal: it.upTotal,
        });
      }
    }

    const q = stripAccentsUpper(productSearch);
    const list = Array.from(map.values())
      .map((row) => ({
        ...row,
        upTotal: Math.round(row.upTotal * 10) / 10,
      }))
      .filter((row) => {
        if (!q) return true;
        return (
          stripAccentsUpper(row.productCode).includes(q) ||
          stripAccentsUpper(row.description).includes(q) ||
          stripAccentsUpper(row.group).includes(q) ||
          stripAccentsUpper(row.line).includes(q)
        );
      })
      .sort((a, b) => {
        if (productSort === 'quantidade') {
          return b.quantidade - a.quantidade || b.upTotal - a.upTotal;
        }
        if (productSort === 'productCode') {
          return a.productCode.localeCompare(b.productCode, 'pt-BR');
        }
        return b.upTotal - a.upTotal || b.quantidade - a.quantidade;
      });

    const totalQuantidade = list.reduce((acc, r) => acc + r.quantidade, 0);
    const totalUps = Math.round(list.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10;

    return { rows: list, totalQuantidade, totalUps };
  }, [filteredItems, productSearch, productSort]);

  const visibleProducts = showAllProducts
    ? productRanking.rows
    : productRanking.rows.slice(0, 20);

  if (loading) {
    return (
      <div className="space-y-2.5">
        <div className="h-10 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-20 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (batchItems.length === 0) {
    return (
      <div className="space-y-3 -mt-2">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold text-slate-900 tracking-tight">Dashboard BI</h1>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-3">
          <BarChart3 className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">
            Nenhum dado importado para análise gerencial
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Importe a planilha de Programação Geral para alimentar automaticamente os indicadores,
            linhas de produto, gargalos por setor e o ranking de produtos em tempo real.
          </p>
          {onGoToImport && (
            <div className="pt-1">
              <button
                type="button"
                onClick={onGoToImport}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Ir para Importação da Planilha
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const selectBaseClass =
    'h-7 px-1.5 text-[11px] bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600 min-w-0';

  return (
    <div className="space-y-2.5">
      {/* 1. Unified Compact Title + Single-Row Filter Bar */}
      <section
        aria-label="Filtros do Dashboard BI"
        className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
      >
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1.5">
          <div className="flex items-baseline gap-1.5 pr-2 border-r border-slate-200 shrink-0">
            <h1 className="text-sm font-semibold text-slate-900 tracking-tight whitespace-nowrap">
              Dashboard BI
            </h1>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
              ({formatInt(filteredItems.length)}
              {filteredItems.length !== normalizedItems.length
                ? `/${formatInt(normalizedItems.length)}`
                : ''}{' '}
              itens)
            </span>
          </div>

          <select
            aria-label="Exercício"
            title="Exercício"
            value={exercicioFilter}
            onChange={(e) => setExercicioFilter(e.target.value)}
            className={`${selectBaseClass} w-[96px] shrink-0`}
          >
            <option value="ALL">Exerc.: Todos</option>
            {filterOptions.exercicios.map((ex) => (
              <option key={ex} value={ex}>
                {ex}
              </option>
            ))}
          </select>

          <select
            aria-label="Região"
            title="Região"
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            className={`${selectBaseClass} w-[106px] shrink-0`}
          >
            <option value="ALL">Região: Todas</option>
            {filterOptions.regions.map((reg) => (
              <option key={reg} value={reg}>
                {reg}
              </option>
            ))}
          </select>

          <select
            aria-label="Lote"
            title="Lote"
            value={loteFilter}
            onChange={(e) => setLoteFilter(e.target.value)}
            className={`${selectBaseClass} w-[98px] font-mono shrink-0`}
          >
            <option value="ALL">Lote: Todos</option>
            {filterOptions.lotes.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <select
            aria-label="Tipo de Lote"
            title="Tipo de Lote"
            value={tipoLoteFilter}
            onChange={(e) => setTipoLoteFilter(e.target.value)}
            className={`${selectBaseClass} flex-1 min-w-[112px] ${
              tipoLoteFilter !== 'ALL'
                ? 'border-indigo-400 bg-indigo-50/40 text-indigo-900 font-medium'
                : ''
            }`}
          >
            <option value="ALL">Tipo Lote: Todos</option>
            {filterOptions.tiposLote.map((tp) => (
              <option key={tp} value={tp}>
                {tp}
              </option>
            ))}
          </select>

          <select
            aria-label="Linha de Produto"
            title="Linha de Produto"
            value={lineFilter}
            onChange={(e) => setLineFilter(e.target.value)}
            className={`${selectBaseClass} flex-1 min-w-[108px] ${
              lineFilter !== 'ALL'
                ? 'border-blue-400 bg-blue-50/40 text-blue-900 font-medium'
                : ''
            }`}
          >
            <option value="ALL">Linha: Todas</option>
            {filterOptions.lines.map((ln) => (
              <option key={ln} value={ln}>
                {ln}
              </option>
            ))}
          </select>

          <select
            aria-label="Fabricação"
            title="Tipo de Fabricação"
            value={fabFilter}
            onChange={(e) => setFabFilter(e.target.value as 'ALL' | FabricationType)}
            className={`${selectBaseClass} w-[108px] shrink-0`}
          >
            <option value="ALL">Fabr.: Todas</option>
            <option value="INTERNA">Interna</option>
            <option value="TERCEIRIZADA">Terceirizada</option>
            <option value="MISTA">Mista</option>
          </select>

          <select
            aria-label="PES"
            title="Filtro Nº PES"
            value={pesFilter}
            onChange={(e) => setPesFilter(e.target.value as 'ALL' | 'WITH_PES' | 'WITHOUT_PES')}
            className={`${selectBaseClass} w-[100px] shrink-0`}
          >
            <option value="ALL">PES: Todos</option>
            <option value="WITH_PES">Com Nº PES</option>
            <option value="WITHOUT_PES">Sem Nº PES</option>
          </select>

          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[10.5px] text-slate-400 hidden 2xl:inline">Entrega:</span>
            <input
              type="date"
              aria-label="Entrega De"
              title="Data de Entrega Inicial"
              value={deliveryStart}
              onChange={(e) => setDeliveryStart(e.target.value)}
              className="h-7 px-1.5 text-[10.5px] font-mono bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600 w-[108px]"
            />
            <span className="text-[10.5px] text-slate-400">a</span>
            <input
              type="date"
              aria-label="Entrega Até"
              title="Data de Entrega Final"
              value={deliveryEnd}
              onChange={(e) => setDeliveryEnd(e.target.value)}
              className="h-7 px-1.5 text-[10.5px] font-mono bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600 w-[108px]"
            />
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleClearFilters}
              title={`Limpar ${activeFilterCount} filtro(s)`}
              className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{activeFilterCount}</span>
            </button>
          )}
        </div>
      </section>

      {/* 2. Compact Single-Row KPI Strip (4 Cards) */}
      <section
        aria-label="Indicadores Principais"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5"
      >
        {/* KPI 1: Peças */}
        <div className="bg-white border border-slate-200 border-t-[3px] border-t-blue-600 rounded-lg px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <Package className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold text-slate-500 truncate leading-tight">
                  Peças Programadas
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 leading-tight">
                  {formatInt(kpis.totalPieces)}
                </div>
              </div>
            </div>
            <span
              className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded shrink-0 ${
                kpis.piecesGoalPct >= 100
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : kpis.piecesGoalPct >= 75
                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {formatDecimal(kpis.piecesGoalPct, 0)}% meta
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-1 flex-1 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  kpis.piecesGoalPct >= 100
                    ? 'bg-emerald-500'
                    : kpis.piecesGoalPct >= 75
                      ? 'bg-blue-600'
                      : 'bg-amber-500'
                }`}
                style={{ width: `${Math.min(100, kpis.piecesGoalPct)}%` }}
              />
            </div>
            <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
              Meta {formatInt(kpis.piecesGoalTotal)} ({kpis.activeBatchCount}{' '}
              {kpis.activeBatchCount === 1 ? 'lote' : 'lotes'})
            </span>
          </div>
        </div>

        {/* KPI 2: UPs */}
        <div className="bg-white border border-slate-200 border-t-[3px] border-t-indigo-600 rounded-lg px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <Gauge className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold text-slate-500 truncate leading-tight">
                  Total de UPs
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 leading-tight">
                  {formatDecimal(kpis.totalUps, 1)}
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded shrink-0">
              <Clock className="w-2.5 h-2.5" />
              {formatDecimal(kpis.equivalentWeeks5x2, 1)} sem
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
            <span>Escala 5x2 ({WEEKLY_HOURS_5X2}h/sem)</span>
            <span className="font-semibold text-indigo-700">
              {formatDecimal(kpis.equivalentHours5x2, 0)}h fabris
            </span>
          </div>
        </div>

        {/* KPI 3: Pedidos Únicos & Especiais */}
        <div className="bg-white border border-slate-200 border-t-[3px] border-t-amber-500 rounded-lg px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                <ClipboardList className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold text-slate-500 truncate leading-tight">
                  Pedidos Únicos &amp; Especiais
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 leading-tight">
                  {formatInt(kpis.uniqueOrdersCount)}
                </div>
              </div>
            </div>
            {kpis.uniquePesOrdersCount > 0 || kpis.uniqueTurboOrdersCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-red-800 bg-red-50 border border-red-200 rounded shrink-0">
                <AlertTriangle className="w-2.5 h-2.5" />
                Prioritários
              </span>
            ) : (
              <span className="px-1.5 py-0.5 text-[10px] font-medium text-slate-500 bg-slate-100 rounded shrink-0">
                Normal
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums">
            <span className="inline-flex items-center gap-1 px-1.5 py-px rounded bg-amber-50 text-amber-900 border border-amber-200 font-semibold">
              <Sparkles className="w-2.5 h-2.5" />
              PES: {formatInt(kpis.uniquePesOrdersCount)}
            </span>
            <span className="inline-flex items-center gap-1 px-1.5 py-px rounded bg-red-50 text-red-800 border border-red-200 font-semibold">
              <Flame className="w-2.5 h-2.5" />
              Turbo: {formatInt(kpis.uniqueTurboOrdersCount)}
            </span>
          </div>
        </div>

        {/* KPI 4: Produtos Distintos */}
        <div className="bg-white border border-slate-200 border-t-[3px] border-t-emerald-600 rounded-lg px-3 py-2 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Layers className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10.5px] font-semibold text-slate-500 truncate leading-tight">
                  Produtos Distintos (SKUs)
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 leading-tight">
                  {formatInt(kpis.uniqueSkusCount)}
                </div>
              </div>
            </div>
            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded shrink-0">
              {kpis.uniqueGroupsCount} grupos
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 truncate">
            <span className="truncate">
              {topGroupsData[0]
                ? `Líder: ${topGroupsData[0].group} (${formatDecimal(topGroupsData[0].pct, 0)}%)`
                : 'Mix de produtos'}
            </span>
            <span className="font-mono tabular-nums text-slate-600 shrink-0 ml-2">
              {kpis.uniqueLinesCount} linhas
            </span>
          </div>
        </div>
      </section>

      {filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
          <BarChart3 className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">
            Nenhum item corresponde aos filtros selecionados
          </h2>
          <p className="text-xs text-slate-500">
            Ajuste os critérios acima ou limpe os filtros para visualizar a programação completa.
          </p>
          <button
            type="button"
            onClick={handleClearFilters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Limpar todos os filtros
          </button>
        </div>
      ) : (
        <>
          {/* 3. Ultra-Compact Single-Row Sector Bottleneck Strip (6 Sectors Only) */}
          <section
            aria-label="Gargalos por Setor"
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 space-y-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Wrench className="w-3 h-3 text-slate-700" />
                <h2 className="text-[11px] font-semibold text-slate-900">
                  Gargalos por Setor (Etapas A–E)
                </h2>
                <span className="text-[10.5px] text-slate-400 hidden sm:inline">
                  · Clique no setor para filtrar
                </span>
                {sectorFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSectorFilter('ALL')}
                    className="inline-flex items-center gap-1 px-1.5 py-px text-[10px] font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded cursor-pointer"
                  >
                    {BI_SECTORS.find((s) => s.key === sectorFilter)?.label}
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 text-[10.5px] text-slate-500">
                {sectorBottlenecks.activeOccurrences.length > 0 && (
                  <span
                    title={sectorBottlenecks.activeOccurrences
                      .map((o) => `${o.sectorLabel} · Ped. ${o.pedido}: ${o.reasonLabel}`)
                      .join('\n')}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded-sm"
                  >
                    <AlertOctagon className="w-2.5 h-2.5" />
                    Ocorrência registrada ({sectorBottlenecks.activeOccurrences.length})
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                  Concluídas
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-500" />
                  Pendentes
                </span>
                <span className="font-mono tabular-nums text-slate-400">
                  {formatInt(sectorBottlenecks.itemsWithRouting)} roteiros
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {sectorBottlenecks.cards.map((sec) => {
                const isSelected = sectorFilter === sec.key;
                const isTopBottleneck =
                  sec.pendingPieces > 0 &&
                  sectorBottlenecks.maxPendingPieces > 0 &&
                  sec.pendingPieces >= sectorBottlenecks.maxPendingPieces * 0.75;
                const isAllDone = sec.totalPieces > 0 && sec.pendingPieces === 0;

                return (
                  <button
                    key={sec.key}
                    type="button"
                    onClick={() =>
                      setSectorFilter((curr) => (curr === sec.key ? 'ALL' : sec.key))
                    }
                    className={`text-left px-2.5 py-1.5 rounded-md border transition-all cursor-pointer space-y-1 ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-500 ring-1 ring-blue-500'
                        : sec.occurrenceCount > 0 || isTopBottleneck
                          ? 'bg-red-50/35 border-red-200 hover:border-red-300'
                          : isAllDone
                            ? 'bg-emerald-50/30 border-emerald-200 hover:border-emerald-300'
                            : 'bg-slate-50/60 border-slate-200 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className={`w-1.5 h-1.5 rounded-xs shrink-0 ${sec.dotClass}`} />
                        <span className="text-[11px] font-semibold text-slate-900 truncate leading-none">
                          {sec.label}
                        </span>
                      </span>
                      {sec.occurrenceCount > 0 ? (
                        <span className="px-1 py-px text-[9px] font-bold bg-red-600 text-white rounded shrink-0 leading-none">
                          {sec.occurrenceCount} ocorr.
                        </span>
                      ) : sec.waitingMpCount > 0 ? (
                        <span className="px-1 py-px text-[9px] font-semibold bg-amber-100 text-amber-900 rounded shrink-0 leading-none">
                          {sec.waitingMpCount} MP
                        </span>
                      ) : sec.totalPieces === 0 ? (
                        <span className="text-[10px] text-slate-400 shrink-0">—</span>
                      ) : isAllDone ? (
                        <span className="inline-flex items-center gap-0.5 text-[9.5px] font-semibold text-emerald-700 shrink-0">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          100%
                        </span>
                      ) : isTopBottleneck ? (
                        <span className="px-1 py-px text-[9px] font-semibold bg-red-100 text-red-800 rounded shrink-0 leading-none">
                          Gargalo
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono font-semibold tabular-nums text-slate-600 shrink-0 leading-none">
                          {sec.completedPct}%
                        </span>
                      )}
                    </div>

                    <div className="h-1 w-full bg-slate-200/80 rounded-full overflow-hidden flex">
                      {sec.totalPieces > 0 && (
                        <>
                          {sec.completedPct > 0 && (
                            <div
                              className="h-full bg-emerald-500"
                              style={{ width: `${sec.completedPct}%` }}
                            />
                          )}
                          {sec.pendingPct > 0 && (
                            <div
                              className={`h-full ${isTopBottleneck ? 'bg-red-500' : 'bg-amber-500'}`}
                              style={{ width: `${sec.pendingPct}%` }}
                            />
                          )}
                        </>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums leading-none">
                      <span
                        className={
                          sec.pendingPieces > 0
                            ? isTopBottleneck
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-800 font-semibold'
                            : 'text-slate-400'
                        }
                      >
                        P: {formatIntPtBR(sec.pendingPieces)}
                      </span>
                      <span
                        className={
                          sec.completedPieces > 0
                            ? 'text-emerald-700 font-semibold'
                            : 'text-slate-400'
                        }
                      >
                        C: {formatIntPtBR(sec.completedPieces)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Compact Charts Row 1 (2 Columns, ~165px height each) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {/* Volume por Linha de Produto */}
            <section className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col">
              <div className="pb-1.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-baseline gap-2 min-w-0">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Volume por Linha de Produto
                  </h2>
                  <span className="text-[10.5px] text-slate-400 truncate">
                    Coluna LINHA · clique p/ filtrar
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {productLinesResult.missingLinhaCount > 0 && onGoToImport && (
                    <button
                      type="button"
                      onClick={onGoToImport}
                      title="Itens antigos sem a coluna LINHA gravada. Reimporte a planilha para preencher automaticamente sem duplicar."
                      className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 px-1.5 py-px rounded cursor-pointer whitespace-nowrap"
                    >
                      Reimportar p/ coluna LINHA
                    </button>
                  )}
                  <span className="text-[10.5px] font-mono tabular-nums text-slate-500">
                    {productLinesResult.totalLinesFound}{' '}
                    {productLinesResult.totalLinesFound === 1 ? 'linha' : 'linhas'}
                  </span>
                </div>
              </div>

              <div className="pt-1.5 h-[165px] overflow-y-auto w-full">
                <div
                  style={{ height: Math.max(160, productLinesResult.rows.length * 21 + 18) }}
                  className="w-full"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={productLinesResult.rows}
                      layout="vertical"
                      margin={{ top: 0, right: 100, left: 2, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                      <XAxis
                        type="number"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 9.5, fill: '#64748b' }}
                        tickFormatter={(v: number) => formatIntPtBR(v)}
                      />
                      <YAxis
                        type="category"
                        dataKey="line"
                        interval={0}
                        axisLine={false}
                        tickLine={false}
                        width={112}
                        tick={{ fontSize: 10.5, fill: '#0f172a', fontWeight: 600 }}
                      />
                      <Tooltip
                        cursor={{ fill: '#f8fafc' }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0].payload as (typeof productLinesResult.rows)[number];
                          return (
                            <div className="bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-2 text-xs space-y-0.5">
                              <div className="font-semibold text-slate-900">{row.line}</div>
                              <div className="font-mono tabular-nums text-slate-700">
                                Peças: <strong>{formatInt(row.pieces)}</strong> (
                                {formatDecimal(row.pct, 1)}%)
                              </div>
                              <div className="font-mono tabular-nums text-indigo-700">
                                UPs: <strong>{formatDecimal(row.ups, 1)}</strong>
                              </div>
                              <div className="font-mono tabular-nums text-slate-500">
                                Pedidos: {formatInt(row.orders)}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        dataKey="pieces"
                        name="Peças"
                        radius={[0, 4, 4, 0]}
                        barSize={13}
                        className="cursor-pointer"
                        onClick={(data) => {
                          const clickedLine = (data as { line?: string })?.line;
                          if (!clickedLine) return;
                          setLineFilter((curr) => (curr === clickedLine ? 'ALL' : clickedLine));
                        }}
                      >
                        {productLinesResult.rows.map((entry) => {
                          const dimmed = lineFilter !== 'ALL' && lineFilter !== entry.line;
                          return (
                            <Cell
                              key={entry.line}
                              fill={entry.color}
                              fillOpacity={dimmed ? 0.25 : 1}
                            />
                          );
                        })}
                        <LabelList
                          dataKey="valueLabel"
                          position="right"
                          offset={5}
                          style={{
                            fontSize: 9.5,
                            fontWeight: 600,
                            fill: '#1e293b',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>

            {/* Top Grupos de Produtos */}
            <section className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col">
              <div className="pb-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-2 min-w-0">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Top Grupos de Produtos
                  </h2>
                  <span className="text-[10.5px] text-slate-400 truncate">
                    Cadeira, Tampo, Base, Poltrona, Banqueta...
                  </span>
                </div>
                <span className="text-[10.5px] text-slate-500 font-mono tabular-nums shrink-0">
                  Top {topGroupsData.length}
                </span>
              </div>

              <div className="pt-1.5 h-[165px] overflow-y-auto w-full">
                <div
                  style={{ height: Math.max(160, topGroupsData.length * 21 + 18) }}
                  className="w-full"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topGroupsData}
                      layout="vertical"
                      margin={{ top: 0, right: 100, left: 2, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                      <XAxis
                        type="number"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 9.5, fill: '#64748b' }}
                        tickFormatter={(v: number) => formatIntPtBR(v)}
                      />
                      <YAxis
                        type="category"
                        dataKey="group"
                        interval={0}
                        axisLine={false}
                        tickLine={false}
                        width={92}
                        tick={{ fontSize: 10.5, fill: '#0f172a', fontWeight: 600 }}
                      />
                      <Tooltip
                        cursor={{ fill: '#f8fafc' }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0].payload as (typeof topGroupsData)[number];
                          return (
                            <div className="bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-2 text-xs space-y-0.5">
                              <div className="font-semibold text-slate-900">{row.group}</div>
                              <div className="font-mono tabular-nums text-slate-700">
                                Peças: <strong>{formatInt(row.pieces)}</strong> (
                                {formatDecimal(row.pct, 1)}%)
                              </div>
                              <div className="font-mono tabular-nums text-indigo-700">
                                UPs: <strong>{formatDecimal(row.ups, 1)}</strong>
                              </div>
                              <div className="font-mono tabular-nums text-slate-500">
                                SKUs: {formatInt(row.skus)}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="pieces" name="Peças" radius={[0, 4, 4, 0]} barSize={13}>
                        {topGroupsData.map((entry) => (
                          <Cell key={entry.group} fill={entry.color} />
                        ))}
                        <LabelList
                          dataKey="valueLabel"
                          position="right"
                          offset={5}
                          style={{
                            fontSize: 9.5,
                            fontWeight: 600,
                            fill: '#1e293b',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>
          </div>

          {/* 5. Compact Charts Row 2 (3 Columns Side-by-Side, ~155px height each) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
            {/* Col 1: Volume de Peças por Mês (Jan–Dez) */}
            <section className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col">
              <div className="pb-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-900">
                  Volume de Peças por Mês
                </h2>
                {monthlyData.undatedPieces > 0 ? (
                  <span className="text-[10px] font-mono tabular-nums text-amber-700 bg-amber-50 px-1.5 py-px rounded">
                    {formatInt(monthlyData.undatedPieces)} s/ data
                  </span>
                ) : (
                  <span className="text-[10.5px] text-slate-400">Jan–Dez</span>
                )}
              </div>

              <div className="pt-1.5 h-[155px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyData.rows}
                    margin={{ top: 16, right: 6, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="month"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 9.5, fill: '#334155', fontWeight: 500 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      width={48}
                      tick={{ fontSize: 9.5, fill: '#64748b' }}
                      tickFormatter={(v: number) => formatIntPtBR(v)}
                    />
                    <Tooltip
                      cursor={{ fill: '#f8fafc' }}
                      content={({ active, payload, label }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0].payload as {
                          pieces: number;
                          ups: number;
                          orders: number;
                        };
                        return (
                          <div className="bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-2 text-xs space-y-0.5">
                            <div className="font-semibold text-slate-900">{label}</div>
                            <div className="font-mono tabular-nums text-slate-700">
                              Peças: <strong>{formatInt(row.pieces)}</strong>
                            </div>
                            <div className="font-mono tabular-nums text-indigo-700">
                              UPs: <strong>{formatDecimal(row.ups, 1)}</strong>
                            </div>
                            <div className="font-mono tabular-nums text-slate-500">
                              Pedidos: {formatInt(row.orders)}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar
                      dataKey="pieces"
                      name="Peças"
                      fill="#2563eb"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={24}
                    >
                      <LabelList
                        dataKey="pieces"
                        position="top"
                        offset={3}
                        formatter={(val: unknown) => {
                          const n = Math.round(Number(val) || 0);
                          return n > 0 ? formatIntPtBR(n) : '';
                        }}
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          fill: '#1e293b',
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Col 2: Distribuição por Tipo de Fabricação */}
            <section className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col">
              <div className="pb-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-900">
                  Tipo de Fabricação
                </h2>
                <span className="text-[10.5px] text-slate-400">Peças e %</span>
              </div>

              <div className="pt-1.5 h-[155px] grid grid-cols-12 items-center gap-2">
                <div className="col-span-5 relative h-[145px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={fabricationData.filter((d) => d.pieces > 0)}
                        dataKey="pieces"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={34}
                        outerRadius={54}
                        paddingAngle={2}
                        stroke="#ffffff"
                        strokeWidth={2}
                      >
                        {fabricationData
                          .filter((d) => d.pieces > 0)
                          .map((entry) => (
                            <Cell
                              key={entry.type}
                              fill={entry.color}
                              className="cursor-pointer"
                              onClick={() =>
                                setFabFilter((curr) => (curr === entry.type ? 'ALL' : entry.type))
                              }
                            />
                          ))}
                      </Pie>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0].payload as (typeof fabricationData)[number];
                          return (
                            <div className="bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-2 text-xs space-y-0.5">
                              <div className="font-semibold text-slate-900">{row.fullName}</div>
                              <div className="font-mono tabular-nums text-slate-700">
                                {formatInt(row.pieces)} pçs ({formatDecimal(row.pct, 1)}%)
                              </div>
                              <div className="font-mono tabular-nums text-indigo-700">
                                {formatDecimal(row.ups, 1)} UPs
                              </div>
                            </div>
                          );
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[8.5px] font-medium text-slate-400 leading-none">
                      Total
                    </span>
                    <span className="text-[10.5px] font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatIntPtBR(kpis.totalPieces)}
                    </span>
                  </div>
                </div>

                <div className="col-span-7 space-y-1.5">
                  {fabricationData.map((entry) => {
                    const isSelected = fabFilter === entry.type;
                    return (
                      <button
                        key={entry.type}
                        type="button"
                        onClick={() =>
                          setFabFilter((curr) => (curr === entry.type ? 'ALL' : entry.type))
                        }
                        className={`w-full text-left px-2 py-1 rounded border transition-colors cursor-pointer space-y-1 ${
                          isSelected
                            ? 'bg-blue-50/70 border-blue-400'
                            : 'bg-slate-50/50 border-slate-100 hover:bg-slate-50 hover:border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[10.5px] leading-none">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-xs shrink-0"
                              style={{ backgroundColor: entry.color }}
                            />
                            <span className="font-semibold text-slate-800 truncate">
                              {entry.name}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums shrink-0 text-[10px]">
                            <strong className="text-slate-900">{formatInt(entry.pieces)}</strong>
                            <span className="ml-1 text-slate-500">
                              ({formatDecimal(entry.pct, 1)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-1 w-full bg-slate-200/70 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, entry.pct)}%`,
                              backgroundColor: entry.color,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Col 3: Resumo por Tipo de Lote */}
            <section className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col">
              <div className="pb-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <h2 className="text-xs font-semibold text-slate-900 truncate">
                    Resumo por Tipo de Lote
                  </h2>
                  <span className="text-[10px] text-slate-400 shrink-0">Peças · UPs · %</span>
                </div>
                <span className="text-[10px] font-mono tabular-nums text-indigo-700 font-semibold shrink-0">
                  {formatIntPtBR(batchTypeChartData.totalUps)} UP
                </span>
              </div>

              <div className="pt-1.5 h-[155px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={batchTypeChartData.rows}
                    layout="vertical"
                    margin={{ top: 0, right: 144, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                    <XAxis type="number" hide />
                    <YAxis
                      type="category"
                      dataKey="shortLabel"
                      interval={0}
                      axisLine={false}
                      tickLine={false}
                      width={92}
                      tick={{ fontSize: 10.5, fill: '#0f172a', fontWeight: 600 }}
                    />
                    <Tooltip
                      cursor={{ fill: '#f8fafc' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const row = payload[0].payload as (typeof batchTypeChartData.rows)[number];
                        return (
                          <div className="bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-2 text-xs space-y-0.5">
                            <div className="font-semibold text-slate-900">{row.tipoLote}</div>
                            <div className="font-mono tabular-nums text-slate-700">
                              Peças: <strong>{formatInt(row.pieces)}</strong> (
                              {formatDecimal(row.pct, 1)}%)
                            </div>
                            <div className="font-mono tabular-nums text-indigo-700">
                              UPs: <strong>{formatDecimal(row.ups, 1)}</strong>
                            </div>
                            <div className="font-mono tabular-nums text-slate-500">
                              Pedidos: {formatInt(row.orders)}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar
                      dataKey="pieces"
                      name="Peças"
                      radius={[0, 4, 4, 0]}
                      barSize={13}
                      className="cursor-pointer"
                      onClick={(data) => {
                        const clickedType = (data as { tipoLote?: string })?.tipoLote;
                        if (!clickedType) return;
                        setTipoLoteFilter((curr) => (curr === clickedType ? 'ALL' : clickedType));
                      }}
                    >
                      {batchTypeChartData.rows.map((entry) => {
                        const dimmed =
                          tipoLoteFilter !== 'ALL' && tipoLoteFilter !== entry.tipoLote;
                        return (
                          <Cell
                            key={entry.tipoLote}
                            fill={entry.color}
                            fillOpacity={dimmed ? 0.25 : 1}
                          />
                        );
                      })}
                      <LabelList
                        dataKey="valueLabel"
                        position="right"
                        offset={5}
                        style={{
                          fontSize: 9,
                          fontWeight: 600,
                          fill: '#1e293b',
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* 6. Compact Searchable Ranking de Produtos Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h2 className="text-xs font-semibold text-slate-900">Ranking de Produtos</h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {formatInt(productRanking.rows.length)} produtos · ordenado por UP Total
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => {
                      setProductSearch(e.target.value);
                      setShowAllProducts(false);
                    }}
                    placeholder="Buscar código, descrição ou linha..."
                    className="w-full h-7 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
                  />
                  {productSearch && (
                    <button
                      type="button"
                      onClick={() => setProductSearch('')}
                      aria-label="Limpar busca de produto"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="inline-flex items-center gap-1 text-xs text-slate-600">
                  <ArrowDownWideNarrow className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={productSort}
                    onChange={(e) => setProductSort(e.target.value as ProductSortField)}
                    aria-label="Ordenar ranking de produtos"
                    className="h-7 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
                  >
                    <option value="upTotal">Maior UP Total</option>
                    <option value="quantidade">Maior Quantidade</option>
                    <option value="productCode">Código (A–Z)</option>
                  </select>
                </div>
              </div>
            </div>

            {productRanking.rows.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                Nenhum produto encontrado para &ldquo;{productSearch}&rdquo;.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2 px-4 w-32 whitespace-nowrap">Produto</th>
                        <th className="py-2 px-3">Descrição</th>
                        <th className="py-2 px-3 w-28 whitespace-nowrap">Linha</th>
                        <th className="py-2 px-3 w-28 whitespace-nowrap">Grupo</th>
                        <th className="py-2 px-3 text-right w-24 whitespace-nowrap">Quantidade</th>
                        <th className="py-2 px-4 text-right w-28 whitespace-nowrap">UP Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {visibleProducts.map((row) => (
                        <tr key={row.key} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-1.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {row.productCode}
                          </td>
                          <td className="py-1.5 px-3 text-slate-700">{row.description}</td>
                          <td className="py-1.5 px-3 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                            {row.line}
                          </td>
                          <td className="py-1.5 px-3 text-[11px] text-slate-500 whitespace-nowrap">
                            {row.group}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatInt(row.quantidade)}
                          </td>
                          <td className="py-1.5 px-4 text-right font-mono tabular-nums font-semibold text-indigo-700 whitespace-nowrap">
                            {formatDecimal(row.upTotal, 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-semibold text-slate-900">
                        <td className="py-2 px-4" colSpan={4}>
                          Total ({formatInt(productRanking.rows.length)}{' '}
                          {productRanking.rows.length === 1 ? 'produto' : 'produtos'})
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatInt(productRanking.totalQuantidade)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-indigo-800 whitespace-nowrap">
                          {formatDecimal(productRanking.totalUps, 1)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {productRanking.rows.length > 20 && (
                  <div className="px-4 py-2 border-t border-slate-100 bg-white flex items-center justify-between text-xs">
                    <span className="text-slate-500 font-mono tabular-nums">
                      Exibindo {formatInt(visibleProducts.length)} de{' '}
                      {formatInt(productRanking.rows.length)} produtos
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllProducts((v) => !v)}
                      className="font-medium text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
                    >
                      {showAllProducts
                        ? 'Mostrar apenas Top 20'
                        : `Exibir todos (${formatInt(productRanking.rows.length)})`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
