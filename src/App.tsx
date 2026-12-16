import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarDays,
  CalendarRange,
  Eye,
  EyeOff,
  Factory,
  Info,
  KeyRound,
  ListOrdered,
  Lock,
  LogOut,
  Menu,
  PackageCheck,
  PackageX,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { usePcpData } from './hooks/usePcpData';
import { BatchScheduleModule } from './components/modules/BatchScheduleModule';
import { WeeklyQueueModule } from './components/modules/WeeklyQueueModule';
import { SectorScheduleModule } from './components/modules/SectorScheduleModule';
import { SectorOperationsModule } from './components/modules/SectorOperationsModule';
import { SectorDashboardModule } from './components/modules/SectorDashboardModule';
import { InterSectorOccurrencesModule } from './components/modules/InterSectorOccurrencesModule';
import { FactoryCalendarModule } from './components/modules/FactoryCalendarModule';
import { ImportScheduleModule } from './components/modules/ImportScheduleModule';
import { BiDashboardModule } from './components/modules/BiDashboardModule';
import { AccessControlModal } from './components/AccessControlModal';
import { CalendarVacationModal } from './components/CalendarVacationModal';
import { FulfillInterSectorModal } from './components/InterSectorPendenciesPanel';
import {
  canonicalizeSectorKey,
  getActiveMissingMaterialAlerts,
  getSectorDisplayName,
  ROLE_META,
  SECTOR_LEADER_OPTIONS,
  type InterSectorRequest,
  type OperationalSectorKey,
  type UserRole,
} from './types/pcp';
import {
  formatBRShortDate,
  formatInt,
  getItemMovementStatus,
  getPrimaryOrderNumber,
} from './utils/pcpEngine';

type PrimaryTab =
  | 'batches'
  | 'weekly_queue'
  | 'sector_schedule'
  | 'bi_dashboard'
  | 'calendar_import'
  | 'occurrences';
type CalendarImportSubTab = 'import' | 'calendar';
type SectorLeaderTab = 'operations' | 'dashboard' | 'occurrences';

const SIDEBAR_TABS: Array<{
  key: PrimaryTab;
  number: string;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'batches',
    number: '1.',
    label: 'Programação de Lotes',
    breadcrumb: 'Programação de Lotes',
    icon: CalendarRange,
  },
  {
    key: 'weekly_queue',
    number: '2.',
    label: 'Fila Semanal & Escala 5x2',
    breadcrumb: 'Fila Semanal & Escala 5x2',
    icon: ListOrdered,
  },
  {
    key: 'sector_schedule',
    number: '3.',
    label: 'Programação por Setor',
    breadcrumb: 'Programação por Setor',
    icon: Factory,
  },
  {
    key: 'bi_dashboard',
    number: '4.',
    label: 'Dashboard BI',
    breadcrumb: 'Dashboard BI',
    icon: BarChart3,
  },
  {
    key: 'calendar_import',
    number: '5.',
    label: 'Calendário & Importação',
    breadcrumb: 'Calendário & Importação',
    icon: CalendarDays,
  },
  {
    key: 'occurrences',
    number: '6.',
    label: 'Ocorrências & Pendências',
    breadcrumb: 'Ocorrências & Pendências',
    icon: AlertOctagon,
  },
];

function LoginScreen() {
  const {
    needsAdminSetup,
    authError,
    clearAuthError,
    loginWithCredentials,
    setupPrimaryAdmin,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    const cleanUser = username.trim();
    const cleanPass = password.trim();
    if (!cleanUser || !cleanPass) {
      setLocalError('Informe seu usuário e senha de acesso.');
      return;
    }
    setSubmitting(true);
    try {
      await loginWithCredentials(cleanUser, cleanPass);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    const cleanPass = password.trim();
    if (cleanPass.length < 6) {
      setLocalError('Defina uma senha com pelo menos 6 caracteres para a Administradora Principal.');
      return;
    }
    if (cleanPass !== confirmPassword.trim()) {
      setLocalError('A confirmação da senha não confere.');
      return;
    }
    setSubmitting(true);
    try {
      await setupPrimaryAdmin(cleanPass);
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-[#0b132b] flex flex-col items-center justify-center px-4 py-10">
      {/* Brand Header Above Card */}
      <div className="flex flex-col items-center text-center mb-7">
        <div className="w-12 h-12 rounded-xl bg-blue-600/20 border border-blue-500/35 flex items-center justify-center shadow-sm mb-3">
          <Factory className="w-6 h-6 text-blue-400" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white">PCP Industrial</h1>
        <p className="text-xs font-medium text-slate-400 tracking-wide mt-0.5">Franco Bachot</p>
      </div>

      {/* Centered White Authentication Card */}
      <div className="w-full max-w-[420px] bg-white rounded-2xl shadow-2xl border border-slate-200/80 p-7 sm:p-8">
        {needsAdminSetup ? (
          <div className="space-y-5">
            <div className="text-center">
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center mx-auto mb-3.5">
                <ShieldCheck className="w-6 h-6 text-blue-600" />
              </div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Configuração Inicial
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Defina a senha da Administradora Principal (<strong>Amanda Zellner</strong>) para liberar o acesso ao sistema.
              </p>
            </div>

            {activeError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {activeError}
              </div>
            )}

            <form onSubmit={handleFirstRunSetup} className="space-y-4">
              <div>
                <label
                  htmlFor="setup-admin-password"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  NOVA SENHA PRINCIPAL
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="setup-admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Mínimo 6 caracteres"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full h-11 pl-10 pr-10 text-sm text-slate-900 bg-slate-50/70 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="setup-admin-confirm"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  CONFIRMAR SENHA
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="setup-admin-confirm"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Repita a senha"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-11 pl-10 pr-3.5 text-sm text-slate-900 bg-slate-50/70 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? 'Salvando...' : 'Definir Senha e Entrar'}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="text-center">
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center mx-auto mb-3.5">
                <ShieldCheck className="w-6 h-6 text-blue-600" />
              </div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Autenticação de Usuário
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Informe seu usuário e senha de acesso
              </p>
            </div>

            {activeError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {activeError}
              </div>
            )}

            <form onSubmit={handleStandardLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="login-username-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  USUÁRIO
                </label>
                <div className="relative">
                  <UserRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-username-input"
                    type="text"
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="digite seu usuário"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setLocalError(null);
                      clearAuthError();
                    }}
                    className="w-full h-11 pl-10 pr-3.5 text-sm text-slate-900 bg-slate-50/70 border border-slate-300 rounded-lg placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="login-password-input"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600"
                  >
                    SENHA DE ACESSO
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowForgotHelp((v) => !v)}
                    className="text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                  >
                    Esqueci minha senha
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="Sua senha"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setLocalError(null);
                      clearAuthError();
                    }}
                    className="w-full h-11 pl-10 pr-10 text-sm text-slate-900 bg-slate-50/70 border border-slate-300 rounded-lg placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {showForgotHelp && (
                <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-start gap-2.5 leading-relaxed">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>
                    Para redefinir ou criar sua senha de acesso, solicite à Administradora Principal <strong>Amanda Zellner</strong> no painel de gestão de acessos do PCP.
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50 mt-1"
              >
                <span>{submitting ? 'Validando acesso...' : 'Entrar no Sistema'}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

function WorkspaceShell() {
  const {
    user,
    profile,
    authToken,
    isPrimaryAdmin,
    realRole,
    effectiveRole,
    effectiveSector,
    isSectorLeaderView,
    permissions,
    previewRole,
    previewSector,
    setPreviewRole,
    loading: authLoading,
    refreshBootstrapStatus,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<PrimaryTab>('batches');
  const [calendarSubTab, setCalendarSubTab] = useState<CalendarImportSubTab>('import');
  const [sectorLeaderTab, setSectorLeaderTab] = useState<SectorLeaderTab>('operations');
  const [biSubTab, setBiSubTab] = useState<'overview' | 'sector'>('overview');
  const [biDashboardSector, setBiDashboardSector] = useState<OperationalSectorKey>('tampos');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [calendarModalTab, setCalendarModalTab] = useState<'holidays' | 'vacations' | 'headcount'>(
    'holidays',
  );
  const [showAllMpAlerts, setShowAllMpAlerts] = useState(false);
  const [pcpFulfillTarget, setPcpFulfillTarget] = useState<InterSectorRequest | null>(null);
  const [importVersion, setImportVersion] = useState(0);

  useEffect(() => {
    setSectorLeaderTab('operations');
  }, [effectiveSector]);

  const pcpData = usePcpData(user && profile ? user.uid : null, realRole);

  // Real-time PCP alerts combining structured inter-sector pendencies + any legacy aguardando_mp flags
  const pcpMissingMaterialAlerts = useMemo(() => {
    const list: Array<{
      id: string;
      pedido: string;
      lote: string;
      produto: string;
      descricao: string;
      fromSectorLabel: string;
      toSectorLabel?: string;
      material: string;
      requestedQty?: number;
      fulfilledQty?: number;
      productionDeadlineISO?: string;
      shippingDeadlineISO?: string;
      uf?: string;
      reportedBy?: string;
      request?: InterSectorRequest;
    }> = [];

    const openRequests = pcpData.interSectorRequests.filter((r) => r.status !== 'concluido');
    const coveredItemSectors = new Set<string>();

    for (const req of openRequests) {
      coveredItemSectors.add(`${req.itemId}__${req.fromSector}`);
      list.push({
        id: req.id,
        pedido: req.pedido,
        lote: req.lote,
        produto: req.produto,
        descricao: req.descricao,
        fromSectorLabel: req.fromSectorLabel,
        toSectorLabel: req.toSectorLabel,
        material: req.missingDescription,
        requestedQty: req.requestedQty,
        fulfilledQty: req.fulfilledQty,
        productionDeadlineISO: req.productionDeadlineISO,
        shippingDeadlineISO: req.shippingDeadlineISO,
        uf: req.uf,
        reportedBy: req.requestedByName,
        request: req,
      });
    }

    for (const item of pcpData.batchItems) {
      if (getItemMovementStatus(item).isCancelled) continue;
      const alerts = getActiveMissingMaterialAlerts(item);
      if (alerts.length === 0) continue;
      const pedido = getPrimaryOrderNumber(item) || item.pedido || '—';
      for (const al of alerts) {
        if (coveredItemSectors.has(`${item.id}__${al.sector}`)) continue;
        list.push({
          id: `${item.id}_${al.sector}`,
          pedido,
          lote: item.lote,
          produto: item.produto,
          descricao: item.descricao,
          fromSectorLabel: getSectorDisplayName(al.sector),
          toSectorLabel: al.responsibleSectorLabel,
          material: al.note || 'Matéria-prima não especificada',
          requestedQty: al.missingQty,
          fulfilledQty: 0,
          reportedBy: al.reportedBy,
        });
      }
    }
    return list;
  }, [pcpData.interSectorRequests, pcpData.batchItems]);

  // Live count of open inter-sector requests waiting for THIS Sector Leader's sector to fulfill
  const sectorIncomingOpenCount = useMemo(() => {
    if (!effectiveSector) return 0;
    const secCanon = canonicalizeSectorKey(effectiveSector) || effectiveSector;
    return pcpData.interSectorRequests.filter(
      (r) =>
        r.status !== 'concluido' &&
        (canonicalizeSectorKey(r.toSector) || r.toSector) === secCanon,
    ).length;
  }, [effectiveSector, pcpData.interSectorRequests]);

  const openCalendarModalOn = (tab: 'holidays' | 'vacations' | 'headcount' = 'holidays') => {
    setCalendarModalTab(tab);
    setCalendarModalOpen(true);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#0b132b] flex items-center justify-center p-6">
        <div className="text-sm text-slate-300 font-medium">Carregando sistema PCP...</div>
      </div>
    );
  }

  if (!user || !profile) {
    return <LoginScreen />;
  }

  const currentTabMeta = SIDEBAR_TABS.find((t) => t.key === activeTab) ?? SIDEBAR_TABS[0];

  const handleGoToImport = () => {
    setCalendarSubTab('import');
    setActiveTab('calendar_import');
  };

  const effectiveSectorLabel = effectiveSector ? getSectorDisplayName(effectiveSector) : '';

  const effectiveRoleDisplayLabel =
    isSectorLeaderView && effectiveSector
      ? `Líder de Setor · ${effectiveSectorLabel}`
      : ROLE_META[effectiveRole].label;

  const previewSelectValue = previewRole
    ? previewRole === 'producao' && previewSector
      ? `producao:${previewSector}`
      : previewRole
    : 'admin_pcp';

  const handlePreviewSelectChange = (rawVal: string) => {
    if (rawVal === 'admin_pcp') {
      setPreviewRole(null, null);
      return;
    }
    if (rawVal.startsWith('producao:')) {
      const sec = rawVal.slice('producao:'.length) as OperationalSectorKey;
      setPreviewRole('producao', sec);
      return;
    }
    setPreviewRole(rawVal as UserRole, null);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
        <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
          PCP Industrial
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer"
          aria-label="Fechar menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation: Locked to 3-Tab Sector View for ALL Sector Leaders, Full 6-Tab Navigation for PCP */}
      <nav className="flex-1 px-3 py-5 space-y-1.5 overflow-y-auto" aria-label="Menu Principal PCP">
        {isSectorLeaderView && effectiveSector ? (
          <div className="space-y-1.5">
            <div className="px-3 pb-1 text-[11px] font-medium text-slate-400">
              Operação do Setor
            </div>
            <button
              type="button"
              onClick={() => {
                setSectorLeaderTab('operations');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                sectorLeaderTab === 'operations'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Factory className="w-4 h-4 shrink-0" />
                <span className="truncate">Operação {effectiveSectorLabel}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSectorLeaderTab('dashboard');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                sectorLeaderTab === 'dashboard'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span className="truncate">Dashboard {effectiveSectorLabel}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSectorLeaderTab('occurrences');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                sectorLeaderTab === 'occurrences'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <AlertOctagon className="w-4 h-4 shrink-0" />
                <span className="truncate">Ocorrências &amp; Pendências</span>
              </span>
              {sectorIncomingOpenCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-orange-600 text-white rounded-sm tabular-nums shrink-0">
                  {sectorIncomingOpenCount}
                </span>
              )}
            </button>
            <div className="px-3 pt-2.5 mt-2 text-[11px] text-slate-400 leading-relaxed border-t border-slate-800/80">
              Visão dedicada de operação, indicadores e atendimento de ocorrências do setor{' '}
              <strong className="text-slate-300">{effectiveSectorLabel}</strong> conectada em tempo real ao PCP.
            </div>
          </div>
        ) : (
          SIDEBAR_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            const showOpenBadge = tab.key === 'occurrences' && pcpMissingMaterialAlerts.length > 0;

            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {tab.number} {tab.label}
                  </span>
                </span>
                {showOpenBadge && (
                  <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-orange-600 text-white rounded-sm tabular-nums shrink-0">
                    {pcpMissingMaterialAlerts.length}
                  </span>
                )}
              </button>
            );
          })
        )}
      </nav>

      {/* Profile & RBAC Footer */}
      <div className="p-4 border-t border-slate-800 space-y-3 text-xs">
        {realRole === 'admin_pcp' && (
          <div className="space-y-1.5">
            <label
              htmlFor="role-preview-select"
              className="flex items-center gap-1.5 text-[11px] text-slate-400"
            >
              <Eye className="w-3.5 h-3.5" />
              Simular visão de perfil
            </label>
            <select
              id="role-preview-select"
              value={previewSelectValue}
              onChange={(e) => handlePreviewSelectChange(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 text-slate-100 rounded-md focus:outline-none focus:border-blue-500"
            >
              <option value="admin_pcp">Admin PCP (Real)</option>
              <optgroup label="Líderes de Setor">
                {SECTOR_LEADER_OPTIONS.map((opt) => (
                  <option key={opt.sector} value={`producao:${opt.sector}`}>
                    Líder: {opt.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Outros Perfis">
                <option value="gerencia">Gerência (Somente Leitura)</option>
                <option value="compras">Compras</option>
                <option value="engenharia">Engenharia</option>
                <option value="expedicao">Expedição</option>
              </optgroup>
            </select>
          </div>
        )}

        <div className="pt-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-medium text-white truncate">{profile.displayName}</span>
            {isPrimaryAdmin && (
              <span className="px-1.5 py-0.2 text-[9px] font-semibold uppercase tracking-wide bg-blue-600/30 text-blue-200 border border-blue-500/40 rounded shrink-0">
                Principal
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {effectiveRoleDisplayLabel}
            {previewRole ? ' (simulação)' : ''}
          </div>
        </div>

        {permissions.canManageCalendar && !isSectorLeaderView && (
          <button
            type="button"
            onClick={() => {
              openCalendarModalOn('holidays');
              setMobileMenuOpen(false);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <CalendarDays className="w-3.5 h-3.5 text-blue-400" />
            Calendário &amp; Férias (PCP)
          </button>
        )}

        <div className="flex items-center gap-2 pt-1">
          {isPrimaryAdmin && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 bg-blue-700/80 hover:bg-blue-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Acessos
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className={`${
              isPrimaryAdmin ? '' : 'flex-1'
            } inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap`}
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="no-print hidden lg:block w-64 shrink-0 bg-slate-900 text-slate-100 fixed inset-y-0 left-0 z-30">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-slate-900 text-slate-100 z-50">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 print:pl-0 flex flex-col min-w-0">
        {/* Clean Minimal Top Bar (hidden on desktop for Dashboard BI and Programação de Lotes to maximize viewport density) */}
        <header
          className={`no-print sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4 ${
            !isSectorLeaderView && (activeTab === 'bi_dashboard' || activeTab === 'batches')
              ? 'lg:hidden h-12'
              : ''
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
              aria-label="Abrir menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span>{isSectorLeaderView ? 'Produção' : 'PCP'}</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-medium truncate">
                {isSectorLeaderView && effectiveSector
                  ? sectorLeaderTab === 'dashboard'
                    ? `Dashboard · Setor ${effectiveSectorLabel}`
                    : sectorLeaderTab === 'occurrences'
                      ? `Ocorrências & Pendências · Setor ${effectiveSectorLabel}`
                      : `Operação · Setor ${effectiveSectorLabel}`
                  : currentTabMeta.breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {previewRole && (
              <button
                type="button"
                onClick={() => setPreviewRole(null, null)}
                className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer whitespace-nowrap"
              >
                Sair da simulação ({effectiveRoleDisplayLabel})
              </button>
            )}
            <span className="hidden sm:inline text-xs text-slate-500">
              {profile.displayName} · {effectiveRoleDisplayLabel}
            </span>
          </div>
        </header>

        {/* Main Viewport */}
        <main
          className={`flex-1 print:p-0 w-full mx-auto ${
            isSectorLeaderView
              ? 'px-4 py-4 sm:px-6 lg:px-7 lg:py-5 max-w-[1620px]'
              : activeTab === 'bi_dashboard'
                ? 'px-3.5 py-2.5 sm:px-4 sm:py-3 lg:px-5 lg:py-3 max-w-[1680px]'
                : activeTab === 'batches'
                  ? 'px-4 py-3.5 sm:px-6 lg:px-7 lg:py-4 max-w-[1560px]'
                  : 'p-5 sm:p-7 lg:p-8 max-w-[1520px]'
          }`}
        >
          {isSectorLeaderView && effectiveSector ? (
            sectorLeaderTab === 'dashboard' ? (
              <SectorDashboardModule
                sector={effectiveSector}
                batches={pcpData.batches}
                batchItems={pcpData.batchItems}
                specialDeadlines={pcpData.specialDeadlines}
                calendarExceptions={pcpData.calendarExceptions}
                teamVacations={pcpData.teamVacations}
                sectorEmployees={pcpData.sectorEmployees}
                sectorHeadcounts={pcpData.sectorHeadcounts}
                productRoutings={pcpData.productRoutings}
                canManageCalendar={false}
                onOpenCalendarModal={() => openCalendarModalOn('vacations')}
                loading={pcpData.loadingData}
              />
            ) : sectorLeaderTab === 'occurrences' ? (
              <InterSectorOccurrencesModule
                mode="sector"
                sector={effectiveSector}
                interSectorRequests={pcpData.interSectorRequests}
                batchItems={pcpData.batchItems}
                canFulfill={permissions.canEditProduction}
                userName={profile.displayName}
                loading={pcpData.loadingData}
                onFulfillRequest={pcpData.fulfillInterSectorRequest}
                onGoToSectorOperations={() => setSectorLeaderTab('operations')}
              />
            ) : (
              <SectorOperationsModule
                sector={effectiveSector}
                batches={pcpData.batches}
                batchItems={pcpData.batchItems}
                specialDeadlines={pcpData.specialDeadlines}
                calendarExceptions={pcpData.calendarExceptions}
                teamVacations={pcpData.teamVacations}
                productRoutings={pcpData.productRoutings}
                interSectorRequests={pcpData.interSectorRequests}
                canEdit={permissions.canEditProduction}
                userName={profile.displayName}
                loading={pcpData.loadingData}
                onUpdateSectorStatus={pcpData.updateSectorOperationStatus}
                onCreateInterSectorRequest={pcpData.createInterSectorMaterialRequest}
                onFulfillInterSectorRequest={pcpData.fulfillInterSectorRequest}
                onLogSectorProduction={pcpData.logSectorProduction}
                onReportSectorOccurrence={pcpData.reportSectorOccurrence}
                onResolveSectorOccurrence={pcpData.resolveSectorOccurrence}
                onUpdateLaminadoAp={pcpData.updateItemLaminadoAp}
                onOpenOccurrencesTab={() => setSectorLeaderTab('occurrences')}
              />
            )
          ) : (
            <>
              {/* Real-Time PCP Alert Panel: Pendências Intersetoriais & Falta de Matéria-Prima */}
              {pcpMissingMaterialAlerts.length > 0 && activeTab !== 'occurrences' && (
                <div className="no-print mb-4 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 rounded-lg p-3.5 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200/80">
                    <div className="flex items-center gap-2 min-w-0">
                      <PackageX className="w-4 h-4 text-amber-700 shrink-0" />
                      <h2 className="text-xs font-bold uppercase tracking-wide text-amber-950">
                        Alerta PCP — Falta de Matéria-Prima &amp; Pendências Intersetoriais (
                        {pcpMissingMaterialAlerts.length}{' '}
                        {pcpMissingMaterialAlerts.length === 1 ? 'ocorrência ativa' : 'ocorrências ativas'})
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {pcpMissingMaterialAlerts.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setShowAllMpAlerts((v) => !v)}
                          className="text-[11px] font-semibold text-amber-900 hover:underline cursor-pointer"
                        >
                          {showAllMpAlerts
                            ? 'Mostrar menos'
                            : `Ver todos (${pcpMissingMaterialAlerts.length})`}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveTab('occurrences')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-amber-200/70 hover:bg-amber-200 rounded cursor-pointer whitespace-nowrap"
                      >
                        Abrir Ocorrências &amp; Pendências
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {(showAllMpAlerts
                      ? pcpMissingMaterialAlerts
                      : pcpMissingMaterialAlerts.slice(0, 3)
                    ).map((al) => (
                      <div
                        key={al.id}
                        className="bg-white/95 border border-amber-200 rounded-md px-3 py-2 text-xs flex flex-col justify-between gap-1.5"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <div className="min-w-0 space-y-0.5 flex-1">
                            <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
                              <strong className="text-slate-900">Pedido {al.pedido}</strong>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600">Lote {al.lote}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[11px]">
                              <span className="font-semibold text-slate-800">
                                {al.fromSectorLabel}
                              </span>
                              {al.toSectorLabel && (
                                <>
                                  <ArrowRight className="w-3 h-3 text-amber-700 shrink-0" />
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950 font-semibold text-[10.5px]">
                                    Resp.: {al.toSectorLabel}
                                  </span>
                                </>
                              )}
                            </div>
                            <div
                              className="text-[11px] text-slate-700 truncate"
                              title={`${al.produto} ${al.descricao}`}
                            >
                              <span className="font-semibold text-slate-800">{al.produto}</span>
                              {al.descricao ? ` — ${al.descricao}` : ''}
                            </div>
                            <div className="text-[11px] text-amber-950 leading-snug">
                              <strong>Falta:</strong> {al.material}
                            </div>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-amber-100 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-mono text-slate-600 tabular-nums">
                            {al.requestedQty
                              ? `${formatInt(al.fulfilledQty ?? 0)}/${formatInt(al.requestedQty)} pçs`
                              : ''}
                            {al.productionDeadlineISO
                              ? ` · Prod. ${formatBRShortDate(al.productionDeadlineISO)}`
                              : ''}
                            {al.shippingDeadlineISO
                              ? ` · Emb. ${formatBRShortDate(al.shippingDeadlineISO)}${al.uf ? ` (${al.uf})` : ''}`
                              : ''}
                          </span>
                          {al.request &&
                            (permissions.canManageBatches || permissions.canEditProduction) && (
                              <button
                                type="button"
                                onClick={() => setPcpFulfillTarget(al.request ?? null)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer whitespace-nowrap"
                              >
                                <PackageCheck className="w-3 h-3" />
                                Apontar / Concluir
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 1: Programação de Lotes */}
              {activeTab === 'batches' && (
                <BatchScheduleModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  specialDeadlines={pcpData.specialDeadlines}
                  calendarExceptions={pcpData.calendarExceptions}
                  teamVacations={pcpData.teamVacations}
                  goalSettings={pcpData.goalSettings}
                  canManage={permissions.canManageBatches}
                  canEditRealized={permissions.canManageBatches || permissions.canEditProduction}
                  loading={pcpData.loadingData}
                  onSaveGoalSettings={pcpData.saveGoalSettings}
                  onSaveBatch={pcpData.saveBatch}
                  onUpdateBatchRealized={pcpData.updateBatchRealized}
                  onDeleteBatch={pcpData.deleteBatch}
                  onSeedBatches={pcpData.seedInitialBatches}
                  onSaveSpecialDeadline={pcpData.saveSpecialDeadline}
                  onBulkSaveSpecialDeadlines={pcpData.bulkSaveSpecialDeadlines}
                  onDeleteSpecialDeadline={pcpData.deleteSpecialDeadline}
                  onGoToImport={handleGoToImport}
                  onOpenCalendarModal={() => openCalendarModalOn('holidays')}
                />
              )}

              {/* TAB 2: Fila Semanal & Escala 5x2 */}
              {activeTab === 'weekly_queue' && (
                <WeeklyQueueModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  specialDeadlines={pcpData.specialDeadlines}
                  calendarExceptions={pcpData.calendarExceptions}
                  productRoutings={pcpData.productRoutings}
                  importVersion={importVersion}
                  canReorder={permissions.canManageBatches || permissions.canEditProduction}
                  canUpdateStatus={
                    permissions.canManageBatches ||
                    permissions.canEditProduction ||
                    permissions.canEditShipping
                  }
                  canEditLaminado={
                    permissions.canManageBatches ||
                    permissions.canEditProduction ||
                    permissions.canEditSpecialsEngenharia ||
                    permissions.canEditSpecialsCompras ||
                    permissions.canEditShipping
                  }
                  isAdmin={effectiveRole === 'admin_pcp'}
                  loading={pcpData.loadingData}
                  onUpdateQueueItem={pcpData.updateQueueItem}
                  onReorderQueueItems={pcpData.reorderQueueItems}
                  onUpdateStageProgress={pcpData.updateItemStageProgress}
                  onUpdateLaminadoAp={pcpData.updateItemLaminadoAp}
                  onUpdateItemMovement={pcpData.updateItemMovementFlags}
                  onCancelOrderByNumber={pcpData.cancelOrderByNumber}
                />
              )}

              {/* TAB 3: Programação por Setor */}
              {activeTab === 'sector_schedule' && (
                <SectorScheduleModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  specialDeadlines={pcpData.specialDeadlines}
                  calendarExceptions={pcpData.calendarExceptions}
                  productRoutings={pcpData.productRoutings}
                  interSectorRequests={pcpData.interSectorRequests}
                  importVersion={importVersion}
                  canUpdateStatus={
                    permissions.canManageBatches ||
                    permissions.canEditProduction ||
                    permissions.canEditShipping
                  }
                  canEditLaminado={
                    permissions.canManageBatches ||
                    permissions.canEditProduction ||
                    permissions.canEditSpecialsEngenharia ||
                    permissions.canEditSpecialsCompras ||
                    permissions.canEditShipping
                  }
                  isAdmin={effectiveRole === 'admin_pcp'}
                  userName={profile.displayName}
                  loading={pcpData.loadingData}
                  onUpdateStageProgress={pcpData.updateItemStageProgress}
                  onUpdateLaminadoAp={pcpData.updateItemLaminadoAp}
                  onUpdateItemMovement={pcpData.updateItemMovementFlags}
                  onCancelOrderByNumber={pcpData.cancelOrderByNumber}
                  onUpdateSectorStatus={pcpData.updateSectorOperationStatus}
                  onCreateInterSectorRequest={pcpData.createInterSectorMaterialRequest}
                  onFulfillInterSectorRequest={pcpData.fulfillInterSectorRequest}
                  onLogSectorProduction={pcpData.logSectorProduction}
                  onReportSectorOccurrence={pcpData.reportSectorOccurrence}
                  onResolveSectorOccurrence={pcpData.resolveSectorOccurrence}
                />
              )}

          {/* TAB 4: Dashboard BI (Visão Geral PCP + Dashboard do Setor) */}
          {activeTab === 'bi_dashboard' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3.5 py-2">
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                  <button
                    type="button"
                    onClick={() => setBiSubTab('overview')}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      biSubTab === 'overview'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Visão Geral PCP
                  </button>
                  <button
                    type="button"
                    onClick={() => setBiSubTab('sector')}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      biSubTab === 'sector'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dashboard do Setor ({getSectorDisplayName(biDashboardSector)})
                  </button>
                </div>

                {permissions.canManageCalendar && (
                  <button
                    type="button"
                    onClick={() => openCalendarModalOn('holidays')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    Gerenciar Feriados &amp; Férias
                  </button>
                )}
              </div>

              {biSubTab === 'overview' ? (
                <BiDashboardModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  productRoutings={pcpData.productRoutings}
                  loading={pcpData.loadingData}
                  onGoToImport={handleGoToImport}
                />
              ) : (
                <SectorDashboardModule
                  sector={biDashboardSector}
                  onChangeSector={setBiDashboardSector}
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  specialDeadlines={pcpData.specialDeadlines}
                  calendarExceptions={pcpData.calendarExceptions}
                  teamVacations={pcpData.teamVacations}
                  sectorEmployees={pcpData.sectorEmployees}
                  sectorHeadcounts={pcpData.sectorHeadcounts}
                  productRoutings={pcpData.productRoutings}
                  canManageCalendar={permissions.canManageCalendar}
                  onOpenCalendarModal={() => openCalendarModalOn('vacations')}
                  onOpenHeadcountModal={() => openCalendarModalOn('headcount')}
                  loading={pcpData.loadingData}
                />
              )}
            </div>
          )}

          {/* TAB 5: Calendário & Importação (2 internal sub-tabs) */}
          {activeTab === 'calendar_import' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                  Calendário &amp; Importação
                </h1>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setCalendarSubTab('import')}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      calendarSubTab === 'import'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Importar Programação Geral (Excel/CSV)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarSubTab('calendar')}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      calendarSubTab === 'calendar'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Calendário Fabril &amp; Férias
                  </button>
                </div>
              </div>

              {calendarSubTab === 'import' ? (
                <ImportScheduleModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  calendarExceptions={pcpData.calendarExceptions}
                  goalSettings={pcpData.goalSettings}
                  canImport={permissions.canImportSpreadsheet}
                  loading={pcpData.loadingData}
                  onImportRows={pcpData.importBatchItemsChunked}
                  onImportSuccess={() => setImportVersion((v) => v + 1)}
                  onGoToWeeklyQueue={() => setActiveTab('weekly_queue')}
                  onDeleteItem={pcpData.deleteBatchItem}
                  onClearAllItems={pcpData.clearAllBatchItems}
                />
              ) : (
                <FactoryCalendarModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  calendarExceptions={pcpData.calendarExceptions}
                  teamVacations={pcpData.teamVacations}
                  sectorEmployees={pcpData.sectorEmployees}
                  sectorHeadcounts={pcpData.sectorHeadcounts}
                  canManage={permissions.canManageCalendar}
                  loading={pcpData.loadingData}
                  onSaveException={pcpData.saveCalendarException}
                  onDeleteException={pcpData.deleteCalendarException}
                  onSaveTeamVacation={pcpData.saveTeamVacation}
                  onDeleteTeamVacation={pcpData.deleteTeamVacation}
                  onSaveSectorEmployee={pcpData.saveSectorEmployee}
                  onDeleteSectorEmployee={pcpData.deleteSectorEmployee}
                  onSaveSectorHeadcounts={pcpData.saveSectorHeadcounts}
                  onSeedExceptions={pcpData.seedDefaultCalendarExceptions}
                />
              )}
            </div>
          )}

          {/* TAB 6: Ocorrências & Pendências (Consolidado PCP / Gerência) */}
          {activeTab === 'occurrences' && (
            <InterSectorOccurrencesModule
              mode="pcp"
              interSectorRequests={pcpData.interSectorRequests}
              batchItems={pcpData.batchItems}
              canFulfill={permissions.canManageBatches || permissions.canEditProduction}
              userName={profile.displayName}
              loading={pcpData.loadingData}
              onFulfillRequest={pcpData.fulfillInterSectorRequest}
            />
          )}
            </>
          )}
        </main>
      </div>

      {/* Gestão de Senhas & Acessos por Setor (Exclusivo Amanda Zellner) */}
      {isPrimaryAdmin && authToken && (
        <AccessControlModal
          open={accessModalOpen}
          onClose={() => setAccessModalOpen(false)}
          authToken={authToken}
          onAccessesChanged={() => {
            void refreshBootstrapStatus();
          }}
        />
      )}

      {/* Calendário Fabril & Férias da Equipe (Edição exclusiva PCP · Somente leitura para Líderes e Gerência) */}
      <CalendarVacationModal
        open={calendarModalOpen}
        onClose={() => setCalendarModalOpen(false)}
        canManage={permissions.canManageCalendar}
        scopedSector={isSectorLeaderView ? effectiveSector : null}
        calendarExceptions={pcpData.calendarExceptions}
        teamVacations={pcpData.teamVacations}
        sectorEmployees={pcpData.sectorEmployees}
        sectorHeadcounts={pcpData.sectorHeadcounts}
        onSaveException={pcpData.saveCalendarException}
        onDeleteException={pcpData.deleteCalendarException}
        onSaveTeamVacation={pcpData.saveTeamVacation}
        onDeleteTeamVacation={pcpData.deleteTeamVacation}
        onSaveSectorEmployee={pcpData.saveSectorEmployee}
        onDeleteSectorEmployee={pcpData.deleteSectorEmployee}
        onSaveSectorHeadcounts={pcpData.saveSectorHeadcounts}
        initialTab={calendarModalTab}
      />

      {/* Apontamento / Conclusão de Pendência Intersetorial (via Alerta PCP) */}
      <FulfillInterSectorModal
        open={Boolean(pcpFulfillTarget)}
        request={pcpFulfillTarget}
        userName={profile.displayName}
        onClose={() => setPcpFulfillTarget(null)}
        onSubmit={pcpData.fulfillInterSectorRequest}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <WorkspaceShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
