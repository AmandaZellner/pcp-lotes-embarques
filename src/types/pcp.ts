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

export type CalendarExceptionType =
  | 'feriado'
  | 'ferias_coletivas'
  | 'troca_feriado'
  | 'meio_turno';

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
  notes: string;
  status: BatchStatus;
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
  swappedWithDate: string; // YYYY-MM-DD or ''
  notes: string;
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BatchItem {
  id: string; // sanitized ISN Item Lote
  isnItemLote: string;
  isnItemPedido: string;
  exercicio: string;
  tipoLote: string;
  tipoProduto: string;
  grupoProdutos: string;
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
  tenantId: string;
  createdBy: string;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  sector: string;
  active: boolean;
  tenantId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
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
    label: 'Produção',
    sector: 'Produção',
    summary: 'Visualização geral + atualização de liberação e andamento fabril dos itens.',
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

export const DEFAULT_STAFF_DIRECTORY: Array<{
  memberName: string;
  defaultEmail: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
}> = [
  { memberName: 'PCP', defaultEmail: 'pcp@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Amanda Zellner', defaultEmail: 'amanda.zellner@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Andrieli', defaultEmail: 'andrieli@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Luis', defaultEmail: 'luis@francobachot.com.br', role: 'admin_pcp', sector: 'PCP' },
  { memberName: 'Anderson Gomes', defaultEmail: 'anderson.gomes@francobachot.com.br', role: 'gerencia', sector: 'Gerência' },
  { memberName: 'Ana Maria', defaultEmail: 'ana.maria@francobachot.com.br', role: 'gerencia', sector: 'Gerência' },
  { memberName: 'Equipe Compras', defaultEmail: 'compras@francobachot.com.br', role: 'compras', sector: 'Compras' },
  { memberName: 'Equipe Engenharia', defaultEmail: 'engenharia@francobachot.com.br', role: 'engenharia', sector: 'Engenharia' },
  { memberName: 'Equipe Produção', defaultEmail: 'producao@francobachot.com.br', role: 'producao', sector: 'Produção' },
  { memberName: 'Equipe Expedição', defaultEmail: 'expedicao@francobachot.com.br', role: 'expedicao', sector: 'Expedição' },
];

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

export function truncateStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, maxLen);
}
