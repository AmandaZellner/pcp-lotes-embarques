import type { Timestamp } from 'firebase/firestore';

export type UserRole =
  | 'admin_pcp'
  | 'gerencia'
  | 'compras'
  | 'engenharia'
  | 'producao'
  | 'expedicao'
  | 'visualizacao';

export type BatchStatus = 'planejado' | 'programado' | 'em_producao' | 'expedido' | 'encerrado';

export type BatchCategory =
  | 'regular'
  | 'estoque'
  | 'especial'
  | 'terceirizados_zeall'
  | 'assistencia';

export type CalendarExceptionType =
  | 'feriado'
  | 'ponte'
  | 'ferias_coletivas'
  | 'troca_feriado'
  | 'meio_turno';

export type StandardCalendarScope =
  | 'fabrica_geral'
  | ProductionSector
  | 'preparacao'
  | 'usinagem'
  | 'serraria_corte'
  | 'lixacao'
  | 'embalagem'
  | 'manutencao'
  | 'ferramentaria'
  | 'qualidade'
  | 'pcp_engenharia'
  | 'administrativo';

export type CalendarScope = StandardCalendarScope | (string & {});

export type TeamVacationKind =
  | 'coletiva'
  | 'setor'
  | 'individual'
  | 'atestado'
  | 'afastamento'
  | 'falta_justificada';

export const TEAM_ABSENCE_KIND_LABELS: Record<TeamVacationKind, string> = {
  coletiva: 'Férias Coletivas (Fábrica)',
  setor: 'Férias Coletivas (Setor)',
  individual: 'Férias Individuais',
  atestado: 'Atestado Médico',
  afastamento: 'Afastamento (INSS / Licença)',
  falta_justificada: 'Falta Justificada / Outra',
};

export const TEAM_ABSENCE_SHORT_LABELS: Record<TeamVacationKind, string> = {
  coletiva: 'Férias Coletivas',
  setor: 'Férias do Setor',
  individual: 'Férias',
  atestado: 'Atestado Médico',
  afastamento: 'Afastamento INSS / Licença',
  falta_justificada: 'Falta / Ocorrência',
};

export function isCollectiveVacationKind(kind: TeamVacationKind): boolean {
  return kind === 'coletiva' || kind === 'setor';
}

export function isIndividualAbsenceKind(kind: TeamVacationKind): boolean {
  return !isCollectiveVacationKind(kind);
}

export function isAbsenceActiveOnDate(
  vac: { startDate: string; endDate: string },
  dateISO: string,
): boolean {
  if (!vac.startDate || !dateISO) return false;
  if (vac.startDate > dateISO) return false;
  if (!vac.endDate) return true; // Indeterminado
  return vac.endDate >= dateISO;
}

export function doesAbsenceOverlapRange(
  vac: { startDate: string; endDate: string },
  startISO: string,
  endISO: string,
): boolean {
  if (!vac.startDate) return false;
  if (vac.startDate > endISO) return false;
  if (!vac.endDate) return true; // Indeterminado
  return vac.endDate >= startISO;
}

export type FabricationType = 'INTERNA' | 'TERCEIRIZADA' | 'MISTA';

export type ProductLine = 'LINHA_1' | 'LINHA_2';

export type SpecialStatus =
  | 'nao_aplicavel'
  | 'aguardando_projeto'
  | 'aguardando_compra'
  | 'em_terceiros'
  | 'liberado_producao';

export type ProductionStatus = 'pendente' | 'em_fabricacao' | 'concluido';

export type ShippingStatus = 'pendente' | 'separado' | 'carregado' | 'embarcado';

export type ShippingDay = 'SEGUNDA' | 'TERCA' | 'QUINTA' | 'SEM_UF';

export type QueueStatus = 'na_fila' | 'em_producao' | 'pronto_embalado' | 'embarcado';

export type SpecialDeadlineSource = 'manual' | 'planilha';

export type ProductionSector =
  | 'marcenaria'
  | 'tampos'
  | 'montagem'
  | 'pintura'
  | 'tapecaria'
  | 'expedicao'
  | 'almoxarifado';

/**
 * Operational sector identifier covering both the 7 core routing stages
 * and all extended factory sectors (Usinagem, Preparação, Serraria / Corte, etc.)
 * as well as custom sector names registered in Access Control or Calendar.
 */
export type OperationalSectorKey = ProductionSector | (string & {});

export type RoutingStepCode = 'A' | 'B' | 'C' | 'D' | 'E';

export type StageStatus = 'pendente' | 'em_andamento' | 'concluido';

export type SectorOperationStatus =
  | 'na_fila'
  | 'em_producao'
  | 'aguardando_mp'
  | 'enviado_pintura'
  | 'enviado_montagem'
  | 'concluido';

export type SectorOccurrenceReason =
  | 'falta_materia_prima'
  | 'manutencao_maquina'
  | 'material_especial_gabarito'
  | 'capacidade_operador'
  | 'outro';

export interface SectorProductionLogEntry {
  id: string;
  at: string; // ISO datetime
  userUid: string;
  userName: string;
  producedQty: number;
  reworkQty: number;
  scrapQty: number;
  reason: string;
  resultingStatus: SectorOperationStatus;
}

export interface SectorOccurrenceRecord {
  active: boolean;
  reason: SectorOccurrenceReason;
  reasonLabel: string;
  notes: string;
  reportedAt: string; // ISO datetime
  reportedByUid: string;
  reportedByName: string;
  resolvedAt?: string;
  resolvedByName?: string;
}

export interface SectorOperationState {
  status: SectorOperationStatus;
  producedQty: number;
  reworkQty: number;
  scrapQty: number;
  missingMaterialNote?: string;
  missingMaterialSector?: string;
  missingMaterialSectorLabel?: string;
  missingMaterialQty?: number;
  missingMaterialRequestId?: string;
  missingMaterialReportedAt?: string;
  missingMaterialReportedBy?: string;
  mpReleasedAt?: string;
  mpReleasedBy?: string;
  mpReleasedFromSector?: string;
  mpReleasedNote?: string;
  occurrence?: SectorOccurrenceRecord;
  logs?: SectorProductionLogEntry[];
  updatedAt?: string;
  updatedByUid?: string;
  updatedByName?: string;
}

export type InterSectorRequestStatus = 'pendente' | 'parcial' | 'concluido';

export interface InterSectorRequestLogEntry {
  id: string;
  at: string; // ISO datetime
  qty: number;
  note: string;
  userUid: string;
  userName: string;
}

export interface InterSectorRequest {
  id: string;
  itemId: string;
  isnItemLote: string;
  lote: string;
  pedido: string;
  produto: string;
  descricao: string;
  uf: string;
  productionDeadlineISO: string;
  shippingDeadlineISO: string;
  fromSector: OperationalSectorKey;
  fromSectorLabel: string;
  toSector: string;
  toSectorLabel: string;
  missingDescription: string;
  requestedQty: number;
  fulfilledQty: number;
  status: InterSectorRequestStatus;
  logs: InterSectorRequestLogEntry[];
  requestedByUid: string;
  requestedByName: string;
  requestedAt: string; // ISO datetime
  completedAt: string; // ISO datetime or ""
  completedByUid: string;
  completedByName: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RoutingStage {
  key: string; // e.g. 'A_tampos', 'A_montagem', 'B_pintura', 'C_expedicao'
  etapa: RoutingStepCode;
  sector: ProductionSector;
  subAssembly: string; // e.g. 'Tampo', 'Base Montagem', 'Caixa Marcenaria'
  parallel: boolean;
}

export interface ProductRouting {
  id: string; // sanitized uppercase productCode
  productCode: string;
  description: string;
  etapaA: string;
  etapaB: string;
  etapaC: string;
  etapaD: string;
  etapaE?: string;
  routingStages: RoutingStage[];
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProductionBatch {
  id: string;
  batchCode: string;
  exercise: number;
  salesStartDate: string; // YYYY-MM-DD
  salesEndDate: string; // YYYY-MM-DD
  pcpScheduleDate: string; // YYYY-MM-DD (Terça-feira)
  collectiveVacationDays: number;
  weeklyPieceGoal: number;
  weeklyUpGoal: number;
  baseWeeklyHours: number; // default 42
  line1LeadDays: number; // default 62
  line2ExtraDays: number; // default 7 (+69 total)
  line1ExpStart?: string; // YYYY-MM-DD (optional override)
  line1ExpEnd?: string; // YYYY-MM-DD (optional override)
  line1PieceGoal?: number;
  line1UpGoal?: number;
  line2ExpStart?: string; // YYYY-MM-DD (optional override)
  line2ExpEnd?: string; // YYYY-MM-DD (optional override)
  line2PieceGoal?: number;
  line2UpGoal?: number;
  realizedPieces?: number;
  realizedUps?: number;
  linkedMainBatchCode?: string; // Final 4 (Especial) e Final 6 (Terc. Zeall) -> Lote Principal Final 1
  notes: string;
  status: BatchStatus;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PcpGoalSettings {
  regularPieceGoal: number;
  regularUpGoal: number;
  assistancePieceGoal: number;
  assistanceUpGoal: number;
}

export const DEFAULT_PCP_GOAL_SETTINGS: PcpGoalSettings = {
  regularPieceGoal: 3000,
  regularUpGoal: 4200,
  assistancePieceGoal: 0,
  assistanceUpGoal: 0,
};

export type SectorHeadcountMap = Record<string, number>;

export interface BatchSpecialDeadline {
  id: string;
  batchCode: string;
  pedido: string;
  specialLoadDate: string; // YYYY-MM-DD
  specialLoadWeekLabel: string; // e.g. Semana 23/11
  category: string; // e.g. LINHA TURBO – NOVO CONCEITO
  productionBookPage: string; // e.g. 5, 18, 13
  source: SpecialDeadlineSource;
  notes: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FactoryCalendarException {
  id: string;
  date: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD or ''
  type: CalendarExceptionType;
  workdayWeight: number; // 0 | 0.5 | 1
  title: string;
  scope?: CalendarScope; // 'fabrica_geral' | ProductionSector
  swappedWithDate: string; // YYYY-MM-DD or ''
  notes: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeamVacationRecord {
  id: string;
  kind: TeamVacationKind; // 'coletiva' | 'setor' | 'individual'
  employeeName: string; // Collaborator name or 'Toda a Fábrica' / 'Equipe Tampos'
  sector: CalendarScope; // 'fabrica_geral' | ProductionSector
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  notes: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SectorEmployee {
  id: string;
  name: string; // Nome completo do funcionário (1..120)
  sector: CalendarScope; // Setor vinculado (padrão ou personalizado)
  roleTitle: string; // Função / Cargo opcional (0..100)
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const CUSTOM_SECTOR_SENTINEL = '__custom_sector__';
export const CUSTOM_SECTOR_OPTION_LABEL = '+ Outro setor (digitar)...';

export const CALENDAR_SCOPE_LABELS: Record<StandardCalendarScope, string> = {
  fabrica_geral: 'Fábrica Geral',
  marcenaria: 'Marcenaria',
  tampos: 'Tampos',
  montagem: 'Montagem',
  pintura: 'Retoque / Pintura',
  tapecaria: 'Tapeçaria',
  preparacao: 'Preparação',
  usinagem: 'Usinagem',
  serraria_corte: 'Serraria / Corte',
  lixacao: 'Lixação',
  embalagem: 'Embalagem',
  expedicao: 'Expedição',
  almoxarifado: 'Almoxarifado',
  manutencao: 'Manutenção',
  ferramentaria: 'Ferramentaria',
  qualidade: 'Qualidade',
  pcp_engenharia: 'PCP / Engenharia',
  administrativo: 'Administrativo',
};

export const INDIVIDUAL_VACATION_SECTORS: Exclude<StandardCalendarScope, 'fabrica_geral'>[] = [
  'marcenaria',
  'tampos',
  'montagem',
  'pintura',
  'tapecaria',
  'preparacao',
  'usinagem',
  'serraria_corte',
  'lixacao',
  'embalagem',
  'expedicao',
  'almoxarifado',
  'manutencao',
  'ferramentaria',
  'qualidade',
  'pcp_engenharia',
  'administrativo',
];

export const CALENDAR_SCOPE_OPTIONS: StandardCalendarScope[] = [
  'fabrica_geral',
  ...INDIVIDUAL_VACATION_SECTORS,
];

export function isStandardCalendarScope(value?: string | null): value is StandardCalendarScope {
  if (!value) return false;
  return Object.prototype.hasOwnProperty.call(CALENDAR_SCOPE_LABELS, value);
}

export function getCalendarScopeLabel(scope?: string | null): string {
  const trimmed = String(scope || '').trim();
  if (!trimmed) return CALENDAR_SCOPE_LABELS.fabrica_geral;
  if (trimmed === 'retoque_acabamento') return CALENDAR_SCOPE_LABELS.pintura;
  if (isStandardCalendarScope(trimmed)) {
    return CALENDAR_SCOPE_LABELS[trimmed];
  }
  return trimmed;
}

export interface BatchItem {
  id: string; // sanitized ISN Item Lote
  isnItemLote: string;
  isnItemPedido: string;
  exercicio: string;
  tipoLote: string;
  tipoProduto: string;
  grupoProdutos: string;
  linha?: string;
  tipoFabricacao: FabricationType;
  quantidade: number;
  pedidoClienteRep: string;
  pedido: string;
  dataEntrega: string; // YYYY-MM-DD or ''
  codCliente: string;
  lote: string;
  produto: string;
  descricao: string;
  observacoes: string;
  descricaoPintura: string;
  opcionais: string;
  opcionalDescricao?: string;
  laminadoAp?: string;
  revestimento?: string;
  revestimentoManual?: boolean;
  statusPlanilha?: string;
  isAnticipated?: boolean;
  isCancelled?: boolean;
  replacesOrder?: string;
  cancellationNote?: string;
  valorTotalItem: number;
  upUnitaria: number;
  upTotal: number;
  especiais: string;
  nomeEstado: string;
  uf: string;
  productLine: ProductLine;
  isSpecial: boolean;
  pesCode: string;
  badges: string[];
  specialStatus: SpecialStatus;
  engineeringNotes: string;
  purchaseNotes: string;
  productionStatus: ProductionStatus;
  shippingStatus: ShippingStatus;
  shippingNotes: string;
  queueOrder?: number;
  queueStatus?: QueueStatus;
  etapaA?: string;
  etapaB?: string;
  etapaC?: string;
  etapaD?: string;
  etapaE?: string;
  routingStages?: RoutingStage[];
  stageProgress?: Record<string, StageStatus>;
  sectorOperations?: Partial<Record<string, SectorOperationState>>;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  username?: string;
  displayName: string;
  role: UserRole;
  sector: string;
  isPrimaryAdmin?: boolean;
  active: boolean;
  tenantId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PublicSectorUser {
  id: string;
  username: string;
  displayName: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
  isPrimaryAdmin: boolean;
  active: boolean;
  passwordConfigured: boolean;
}

export interface SectorAccessRecord extends PublicSectorUser {
  passwordPreview?: string | null;
  updatedAt?: string | null;
}

export interface RoleDirectoryEntry {
  id: string;
  memberName: string;
  emailSlug: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const ROLE_META: Record<
  UserRole,
  {
    label: string;
    sector: string;
    summary: string;
    canManageBatches: boolean;
    canManageCalendar: boolean;
    canImportSpreadsheet: boolean;
    canEditSpecialsEngenharia: boolean;
    canEditSpecialsCompras: boolean;
    canEditProduction: boolean;
    canEditShipping: boolean;
    canManageAccess: boolean;
  }
> = {
  admin_pcp: {
    label: 'Admin PCP',
    sector: 'PCP',
    summary: 'Acesso total: lotes, calendário, importações, especiais, expedição e gestão de acessos.',
    canManageBatches: true,
    canManageCalendar: true,
    canImportSpreadsheet: true,
    canEditSpecialsEngenharia: true,
    canEditSpecialsCompras: true,
    canEditProduction: true,
    canEditShipping: true,
    canManageAccess: true,
  },
  gerencia: {
    label: 'Gerência',
    sector: 'Gerência',
    summary: 'Visualização gerencial completa em modo somente leitura em todos os módulos.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: false,
    canEditSpecialsCompras: false,
    canEditProduction: false,
    canEditShipping: false,
    canManageAccess: false,
  },
  compras: {
    label: 'Compras',
    sector: 'Compras',
    summary: 'Visualização geral + atualização de status de insumos e observações de compras em Especiais.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: false,
    canEditSpecialsCompras: true,
    canEditProduction: false,
    canEditShipping: false,
    canManageAccess: false,
  },
  engenharia: {
    label: 'Engenharia',
    sector: 'Engenharia',
    summary: 'Visualização geral + atualização de status de projeto/PES e notas de engenharia em Especiais.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: true,
    canEditSpecialsCompras: false,
    canEditProduction: false,
    canEditShipping: false,
    canManageAccess: false,
  },
  producao: {
    label: 'Produção / Líder de Setor',
    sector: 'Produção',
    summary: 'Visão operacional dedicada do setor vinculado (ex: Tampos) com apontamento diário, status e ocorrências.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: false,
    canEditSpecialsCompras: false,
    canEditProduction: true,
    canEditShipping: false,
    canManageAccess: false,
  },
  expedicao: {
    label: 'Expedição',
    sector: 'Expedição',
    summary: 'Visualização geral + atualização de status de embarque, observações logísticas e correção de UF.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: false,
    canEditSpecialsCompras: false,
    canEditProduction: false,
    canEditShipping: true,
    canManageAccess: false,
  },
  visualizacao: {
    label: 'Visualização',
    sector: 'Consulta',
    summary: 'Acesso somente leitura aguardando atribuição de perfil setorial pelo Admin PCP.',
    canManageBatches: false,
    canManageCalendar: false,
    canImportSpreadsheet: false,
    canEditSpecialsEngenharia: false,
    canEditSpecialsCompras: false,
    canEditProduction: false,
    canEditShipping: false,
    canManageAccess: false,
  },
};

export const SPECIAL_STATUS_LABELS: Record<SpecialStatus, string> = {
  nao_aplicavel: 'Padrão',
  aguardando_projeto: 'Aguardando Projeto/Engenharia',
  aguardando_compra: 'Aguardando Compra Insumo',
  em_terceiros: 'Em Terceiros',
  liberado_producao: 'Liberado para Produção',
};

export const SHIPPING_STATUS_LABELS: Record<ShippingStatus, string> = {
  pendente: 'Pendente',
  separado: 'Separado',
  carregado: 'Carregado',
  embarcado: 'Embarcado',
};

export const BATCH_STATUS_LABELS: Record<BatchStatus, string> = {
  planejado: 'Planejado',
  programado: 'Programado',
  em_producao: 'Em Produção',
  expedido: 'Expedido',
  encerrado: 'Encerrado',
};

export const QUEUE_STATUS_LABELS: Record<QueueStatus, string> = {
  na_fila: 'Na Fila',
  em_producao: 'Em Produção',
  pronto_embalado: 'Pronto / Embalado',
  embarcado: 'Concluído / Expedido',
};

export const PRODUCTION_SECTORS: ProductionSector[] = [
  'marcenaria',
  'tampos',
  'montagem',
  'pintura',
  'tapecaria',
  'expedicao',
];

export const ALL_ROUTING_SECTORS: ProductionSector[] = [
  ...PRODUCTION_SECTORS,
  'almoxarifado',
];

export const PRODUCTION_SECTOR_LABELS: Record<ProductionSector, string> = {
  marcenaria: 'Marcenaria',
  tampos: 'Tampos',
  montagem: 'Montagem',
  pintura: 'Retoque / Pintura',
  tapecaria: 'Tapeçaria',
  expedicao: 'Expedição',
  almoxarifado: 'Almoxarifado',
};

export const PRODUCTION_SECTOR_SHORT_LABELS: Record<ProductionSector, string> = {
  marcenaria: 'Marc.',
  tampos: 'Tampos',
  montagem: 'Mont.',
  pintura: 'Pint.',
  tapecaria: 'Tapeç.',
  expedicao: 'Exped.',
  almoxarifado: 'Almox.',
};

export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  pendente: 'Pendente',
  em_andamento: 'Em Andamento',
  concluido: 'Concluído',
};

export const SPECIAL_DEADLINE_CATEGORIES: string[] = [
  'LINHA TURBO – NOVO CONCEITO',
  'LINHA TURBO – ZEALL',
  'PEDIDO SR. ALBERTO',
  'SUBSTITUIÇÃO DE PEDIDO CANCELADO',
  'EMBARQUE ANTECIPADO',
];

export const PRIMARY_ADMIN_USERNAME = 'amanda.zellner';

export const DEFAULT_SECTOR_ACCESSES: Array<{
  username: string;
  displayName: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
  isPrimaryAdmin: boolean;
  description: string;
}> = [
  {
    username: 'amanda.zellner',
    displayName: 'Amanda Zellner',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: true,
    description: 'Administradora Principal · Acesso total e exclusiva gestão de senhas',
  },
  {
    username: 'andrieli.pcp',
    displayName: 'Andrieli',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: false,
    description: 'Admin PCP · Acesso completo de operação no app',
  },
  {
    username: 'luis.pcp',
    displayName: 'Luis Gabriel',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: false,
    description: 'Admin PCP · Acesso completo de operação no app',
  },
  {
    username: 'josue',
    displayName: 'Josué',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
    description: 'Gerência · Visualização completa em modo somente leitura',
  },
  {
    username: 'anderson.fabrica',
    displayName: 'Anderson Gomes',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
    description: 'Gerência · Visualização completa em modo somente leitura',
  },
  {
    username: 'anamaria',
    displayName: 'Ana Maria',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
    description: 'Gerência · Visualização completa em modo somente leitura',
  },
  {
    username: 'lider.tampos',
    displayName: 'Setor de Tampos',
    role: 'producao',
    sector: 'Tampos',
    isPrimaryAdmin: false,
    description: 'Líder de Setor: Tampos · Programação exclusiva do setor, status, apontamento e ocorrências',
  },
];

export const DEFAULT_STAFF_DIRECTORY: Array<{
  memberName: string;
  defaultEmail: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
}> = [
  { memberName: 'PCP', defaultEmail: 'pcp@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Amanda Zellner', defaultEmail: 'amanda.zellner@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Andrieli', defaultEmail: 'andrieli@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Luis Gabriel', defaultEmail: 'luis@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Josué', defaultEmail: 'josue@francobachot.com.br', role: 'gerencia', sector: 'Gerência' },
  { memberName: 'Anderson Gomes', defaultEmail: 'anderson.gomes@francobachot.com.br', role: 'gerencia', sector: 'Gerência' },
  { memberName: 'Ana Maria', defaultEmail: 'ana.maria@francobachot.com.br', role: 'gerencia', sector: 'Gerência' },
  { memberName: 'Líder Tampos', defaultEmail: 'tampos@francobachot.com.br', role: 'producao', sector: 'Tampos' },
];

export const SECTOR_LEADER_OPTIONS: Array<{
  sector: OperationalSectorKey;
  label: string;
}> = [
  { sector: 'tampos', label: 'Tampos' },
  { sector: 'marcenaria', label: 'Marcenaria' },
  { sector: 'usinagem', label: 'Usinagem' },
  { sector: 'preparacao', label: 'Preparação' },
  { sector: 'serraria_corte', label: 'Serraria / Corte' },
  { sector: 'lixacao', label: 'Lixação' },
  { sector: 'montagem', label: 'Montagem' },
  { sector: 'pintura', label: 'Retoque / Pintura' },
  { sector: 'tapecaria', label: 'Tapeçaria' },
  { sector: 'embalagem', label: 'Embalagem' },
  { sector: 'almoxarifado', label: 'Almoxarifado' },
  { sector: 'expedicao', label: 'Expedição' },
  { sector: 'manutencao', label: 'Manutenção' },
  { sector: 'ferramentaria', label: 'Ferramentaria' },
  { sector: 'qualidade', label: 'Qualidade' },
];

/**
 * Normalizes any raw sector name, label, username, or key into its canonical operational sector key.
 * E.g. "Usinagem" / "lider.usinagem" -> "usinagem", "Retoque / Pintura" -> "pintura",
 * "Tampos" -> "tampos", custom sector -> preserved trimmed string.
 */
export function canonicalizeSectorKey(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const norm = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (!norm || norm === 'producao' || norm === 'todos' || norm === 'geral' || norm === 'pcp') {
    return '';
  }
  if (norm.includes('tampo')) return 'tampos';
  if (norm.includes('usinag')) return 'usinagem';
  if (norm.includes('marcen')) return 'marcenaria';
  if (norm.includes('montag')) return 'montagem';
  if (norm.includes('pintur') || norm.includes('retoque') || norm.includes('lustra')) return 'pintura';
  if (norm.includes('tapec')) return 'tapecaria';
  if (norm.includes('prepar')) return 'preparacao';
  if (norm.includes('serrar') || norm.includes('corte')) return 'serraria_corte';
  if (norm.includes('lixac')) return 'lixacao';
  if (norm.includes('embalag')) return 'embalagem';
  if (norm.includes('almox')) return 'almoxarifado';
  if (norm.includes('exped')) return 'expedicao';
  if (norm.includes('manut')) return 'manutencao';
  if (norm.includes('ferram')) return 'ferramentaria';
  if (norm.includes('qualid')) return 'qualidade';
  if (norm.includes('compra') || norm.includes('suprim')) return 'compras_suprimentos';
  if (norm.includes('engenh')) return 'pcp_engenharia';
  if (norm.includes('admin')) return 'administrativo';
  return trimmed;
}

export function getSectorDisplayName(sectorKey?: string | null): string {
  const raw = String(sectorKey ?? '').trim();
  if (!raw) return 'Setor';
  const canonical = canonicalizeSectorKey(raw) || raw;
  const fromLeader = SECTOR_LEADER_OPTIONS.find((s) => s.sector === canonical);
  if (fromLeader) return fromLeader.label;
  if (canonical in PRODUCTION_SECTOR_LABELS) {
    return PRODUCTION_SECTOR_LABELS[canonical as ProductionSector];
  }
  if (canonical in CALENDAR_SCOPE_LABELS) {
    return CALENDAR_SCOPE_LABELS[canonical as StandardCalendarScope];
  }
  return getSupplySectorLabel(canonical);
}

export function resolveLinkedProductionSector(
  role: UserRole,
  sectorRaw?: string | null,
  fallbackHints?: Array<string | null | undefined>,
): OperationalSectorKey | null {
  if (role !== 'producao') return null;

  const fromSector = canonicalizeSectorKey(sectorRaw);
  if (fromSector) return fromSector;

  // Fallback for accounts created with generic sector "Produção" whose username/displayName identifies the sector (e.g. "lider.usinagem")
  if (fallbackHints && fallbackHints.length > 0) {
    for (const hint of fallbackHints) {
      const norm = String(hint || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      if (!norm) continue;
      if (norm.includes('tampo')) return 'tampos';
      if (norm.includes('usinag')) return 'usinagem';
      if (norm.includes('marcen')) return 'marcenaria';
      if (norm.includes('montag')) return 'montagem';
      if (norm.includes('pintur') || norm.includes('retoque') || norm.includes('lustra')) return 'pintura';
      if (norm.includes('tapec')) return 'tapecaria';
      if (norm.includes('prepar')) return 'preparacao';
      if (norm.includes('serrar') || norm.includes('corte')) return 'serraria_corte';
      if (norm.includes('lixac')) return 'lixacao';
      if (norm.includes('embalag')) return 'embalagem';
      if (norm.includes('almox')) return 'almoxarifado';
      if (norm.includes('exped')) return 'expedicao';
      if (norm.includes('manut')) return 'manutencao';
      if (norm.includes('ferram')) return 'ferramentaria';
      if (norm.includes('qualid')) return 'qualidade';
    }
  }

  return null;
}

export const SECTOR_OPERATION_STATUS_LABELS: Record<SectorOperationStatus, string> = {
  na_fila: 'Na Fila',
  em_producao: 'Em Produção',
  aguardando_mp: 'Aguardando Matéria-Prima',
  enviado_pintura: 'Concluído / Disponível',
  enviado_montagem: 'Enviado para Montagem',
  concluido: 'Concluído / Disponível',
};

export const SECTOR_OPERATION_STATUS_SHORT_LABELS: Record<SectorOperationStatus, string> = {
  na_fila: 'Na Fila',
  em_producao: 'Em Produção',
  aguardando_mp: 'Aguardando MP',
  enviado_pintura: 'Concluído',
  enviado_montagem: 'Env. Montagem',
  concluido: 'Concluído / Disp.',
};

export function getSectorStatusOptions(sector: OperationalSectorKey): SectorOperationStatus[] {
  if (sector === 'tampos') {
    return ['na_fila', 'em_producao', 'enviado_montagem', 'aguardando_mp', 'concluido'];
  }
  return ['na_fila', 'em_producao', 'aguardando_mp', 'concluido'];
}

export function normalizeSectorOpStatus(
  status: SectorOperationStatus | undefined,
  sector: OperationalSectorKey,
): SectorOperationStatus {
  if (!status) return 'na_fila';
  if (status === 'enviado_pintura') return 'concluido';
  if (status === 'enviado_montagem' && sector !== 'tampos') return 'concluido';
  return status;
}

export function isSectorOpCompleted(status: SectorOperationStatus): boolean {
  return status === 'enviado_pintura' || status === 'enviado_montagem' || status === 'concluido';
}

export function sectorOpStatusToStageStatus(status: SectorOperationStatus): StageStatus {
  if (isSectorOpCompleted(status)) return 'concluido';
  if (status === 'em_producao' || status === 'aguardando_mp') return 'em_andamento';
  return 'pendente';
}

export const SECTOR_OCCURRENCE_REASONS: Array<{
  value: SectorOccurrenceReason;
  label: string;
}> = [
  { value: 'falta_materia_prima', label: 'Falta de matéria-prima' },
  { value: 'manutencao_maquina', label: 'Manutenção / Máquina parada' },
  { value: 'material_especial_gabarito', label: 'Material especial / Gabarito pendente' },
  { value: 'capacidade_operador', label: 'Capacidade / Falta de operador' },
  { value: 'outro', label: 'Outro' },
];

export interface SupplyResponsibleSectorOption {
  key: string;
  label: string;
  group: 'producao' | 'apoio';
}

export const SUPPLY_RESPONSIBLE_SECTORS: SupplyResponsibleSectorOption[] = [
  { key: 'marcenaria', label: 'Marcenaria', group: 'producao' },
  { key: 'usinagem', label: 'Usinagem', group: 'producao' },
  { key: 'preparacao', label: 'Preparação', group: 'producao' },
  { key: 'serraria_corte', label: 'Serraria / Corte', group: 'producao' },
  { key: 'tampos', label: 'Tampos', group: 'producao' },
  { key: 'montagem', label: 'Montagem', group: 'producao' },
  { key: 'pintura', label: 'Retoque / Pintura', group: 'producao' },
  { key: 'tapecaria', label: 'Tapeçaria', group: 'producao' },
  { key: 'embalagem', label: 'Embalagem', group: 'producao' },
  { key: 'expedicao', label: 'Expedição', group: 'producao' },
  { key: 'almoxarifado', label: 'Almoxarifado', group: 'apoio' },
  { key: 'compras_suprimentos', label: 'Compra / Suprimentos', group: 'apoio' },
  { key: 'manutencao', label: 'Manutenção', group: 'apoio' },
  { key: 'ferramentaria', label: 'Ferramentaria', group: 'apoio' },
  { key: 'pcp_engenharia', label: 'PCP / Engenharia', group: 'apoio' },
];

export function getSupplySectorLabel(sectorKey: string | undefined | null): string {
  const key = String(sectorKey ?? '').trim();
  if (!key) return 'Não definido';
  const found = SUPPLY_RESPONSIBLE_SECTORS.find((s) => s.key === key);
  if (found) return found.label;
  if (key in PRODUCTION_SECTOR_LABELS) {
    return PRODUCTION_SECTOR_LABELS[key as ProductionSector];
  }
  return key;
}

export function getActiveItemOccurrences(
  item?: BatchItem | null,
): Array<{ sector: OperationalSectorKey; occurrence: SectorOccurrenceRecord }> {
  if (!item?.sectorOperations) return [];
  const list: Array<{ sector: OperationalSectorKey; occurrence: SectorOccurrenceRecord }> = [];
  for (const [sec, op] of Object.entries(item.sectorOperations) as Array<
    [OperationalSectorKey, SectorOperationState | undefined]
  >) {
    if (op?.occurrence?.active) {
      list.push({ sector: sec, occurrence: op.occurrence });
    }
  }
  return list;
}

export function getActiveMissingMaterialAlerts(
  item?: BatchItem | null,
): Array<{
  sector: OperationalSectorKey;
  note: string;
  responsibleSector?: string;
  responsibleSectorLabel?: string;
  missingQty?: number;
  requestId?: string;
  reportedAt?: string;
  reportedBy?: string;
}> {
  if (!item?.sectorOperations) return [];
  const list: Array<{
    sector: OperationalSectorKey;
    note: string;
    responsibleSector?: string;
    responsibleSectorLabel?: string;
    missingQty?: number;
    requestId?: string;
    reportedAt?: string;
    reportedBy?: string;
  }> = [];
  for (const [sec, op] of Object.entries(item.sectorOperations) as Array<
    [OperationalSectorKey, SectorOperationState | undefined]
  >) {
    if (op?.status === 'aguardando_mp') {
      list.push({
        sector: sec,
        note: op.missingMaterialNote?.trim() || 'Matéria-prima pendente',
        responsibleSector: op.missingMaterialSector,
        responsibleSectorLabel:
          op.missingMaterialSectorLabel ||
          (op.missingMaterialSector ? getSupplySectorLabel(op.missingMaterialSector) : undefined),
        missingQty: op.missingMaterialQty,
        requestId: op.missingMaterialRequestId,
        reportedAt: op.missingMaterialReportedAt,
        reportedBy: op.missingMaterialReportedBy,
      });
    }
  }
  return list;
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

export function emailToSlug(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 128);
}

export function usernameToSlug(username: string): string {
  return username
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function truncateStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}
