import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CalendarRange,
  Eye,
  EyeOff,
  Factory,
  KeyRound,
  ListOrdered,
  Lock,
  LogIn,
  LogOut,
  Menu,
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
import { FactoryCalendarModule } from './components/modules/FactoryCalendarModule';
import { ImportScheduleModule } from './components/modules/ImportScheduleModule';
import { BiDashboardModule } from './components/modules/BiDashboardModule';
import { AccessControlModal } from './components/AccessControlModal';
import {
  PRODUCTION_SECTOR_LABELS,
  ROLE_META,
  type ProductionSector,
  type UserRole,
} from './types/pcp';

type PrimaryTab =
  | 'batches'
  | 'weekly_queue'
  | 'sector_schedule'
  | 'bi_dashboard'
  | 'calendar_import';
type CalendarImportSubTab = 'import' | 'calendar';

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
];

function LoginScreen() {
  const {
    availableUsers,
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
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!username && availableUsers.length > 0) {
      setUsername(availableUsers[0].username);
    }
  }, [availableUsers, username]);

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    const cleanUser = username.trim();
    const cleanPass = password.trim();
    if (!cleanUser || !cleanPass) {
      setLocalError('Informe o Usuário / Setor e a senha exclusiva.');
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
      setLocalError('Defina uma senha com pelo menos 6 caracteres para Amanda Zellner.');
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

  const selectedQuickOption = availableUsers.some(
    (u) => u.username.toLowerCase() === username.trim().toLowerCase(),
  )
    ? username.trim().toLowerCase()
    : '';

  const formatUserOptionLabel = (u: (typeof availableUsers)[number]) => {
    const roleTag = u.isPrimaryAdmin
      ? 'Admin Principal'
      : u.role === 'admin_pcp'
        ? 'Admin PCP'
        : u.role === 'gerencia'
          ? 'Gerência'
          : u.role === 'producao'
            ? `Setor ${u.sector || 'Produção'}`
            : ROLE_META[u.role].label;
    return `${u.displayName} (${u.username}) · ${roleTag}`;
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Industrial Brand Panel */}
      <div className="lg:w-1/2 bg-slate-900 text-slate-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-white">
            <Factory className="w-5 h-5 text-blue-400" />
            <span>PCP Industrial · Franco Bachot</span>
          </div>
          <h1 className="mt-10 text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight max-w-lg">
            Programação de Lotes, Prazos &amp; Embarques
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Ambiente integrado de Planejamento e Controle da Produção para gestão de lotes por linha, calendário fabril em UPs (42h), apontamento setorial em tempo real e matriz logística de embarques.
          </p>

          <div className="mt-10 border-t border-slate-800 pt-7 space-y-3.5 max-w-md">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Acesso por Usuário / Setor &amp; Senha Exclusiva
            </div>
            <div className="space-y-2.5 text-xs text-slate-300">
              <div>
                <span className="font-semibold text-white">Admin Principal:</span> Amanda Zellner
                (acesso total + gestão exclusiva de senhas).
              </div>
              <div>
                <span className="font-semibold text-white">Admin PCP:</span> Andrieli e Luis
                Gabriel (operação completa do PCP).
              </div>
              <div>
                <span className="font-semibold text-white">Gerência:</span> Josué, Anderson Gomes e
                Ana Maria (visualização somente leitura).
              </div>
              <div>
                <span className="font-semibold text-white">Chão de Fábrica:</span> Setor de Tampos e
                demais setores (apontamento direto sem conta Google).
              </div>
            </div>
          </div>
        </div>

        <div className="mt-12 text-xs text-slate-500">
          Jornada 5x2 · 42h semanais (8,4h/dia) · Linha 1 base +62d · Linha 2 (ZEALL/ENJOY) +69d
        </div>
      </div>

      {/* Right Login Card */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xs p-7 sm:p-8 space-y-6">
          {needsAdminSetup ? (
            <>
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-50 border border-blue-200 text-[11px] font-semibold text-blue-800 mb-3">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Primeiro Acesso · Configuração Inicial
                </div>
                <h2 className="text-xl font-semibold text-slate-900">
                  Definir Senha de Amanda Zellner
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Configure a senha da Administradora Principal para liberar o sistema e definir as senhas individuais dos demais setores no painel <strong>Acessos</strong>.
                </p>
              </div>

              {activeError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                  {activeError}
                </div>
              )}

              <form onSubmit={handleFirstRunSetup} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Administradora Principal
                  </label>
                  <div className="h-10 px-3 flex items-center justify-between bg-slate-50 border border-slate-200 rounded-md text-xs">
                    <span className="font-semibold text-slate-900">Amanda Zellner</span>
                    <span className="font-mono text-slate-500">amanda.zellner</span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-admin-password"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Nova Senha Principal (mín. 6 caracteres)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-admin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      placeholder="Digite a senha exclusiva..."
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full h-10 pl-9 pr-10 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-admin-confirm"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Confirmar Senha Principal
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-admin-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      placeholder="Repita a senha..."
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Salvando...' : 'Definir Senha e Entrar no PCP'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-xl font-semibold text-slate-900">Acesso ao Sistema PCP</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Selecione ou digite seu <strong>Usuário / Setor</strong> e informe sua senha exclusiva.
                </p>
              </div>

              {activeError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                  {activeError}
                </div>
              )}

              <form onSubmit={handleStandardLogin} className="space-y-4">
                {availableUsers.length > 0 && (
                  <div>
                    <label
                      htmlFor="login-sector-select"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Seleção Rápida de Usuário / Setor
                    </label>
                    <select
                      id="login-sector-select"
                      value={selectedQuickOption}
                      onChange={(e) => {
                        if (e.target.value) {
                          setUsername(e.target.value);
                          setLocalError(null);
                          clearAuthError();
                        }
                      }}
                      className="w-full h-10 px-3 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-800 focus:bg-white focus:outline-none focus:border-blue-600"
                    >
                      <option value="">Selecionar usuário ou setor...</option>
                      {availableUsers.map((u) => (
                        <option key={u.id} value={u.username}>
                          {formatUserOptionLabel(u)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-username-input"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Usuário / Setor
                  </label>
                  <div className="relative">
                    <UserRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-username-input"
                      type="text"
                      required
                      autoComplete="username"
                      placeholder="Ex: amanda.zellner, andrieli.pcp, lider.tampos"
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setLocalError(null);
                      }}
                      className="w-full h-10 pl-9 pr-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password-input"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Senha Exclusiva
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      placeholder="Digite sua senha..."
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setLocalError(null);
                      }}
                      className="w-full h-10 pl-9 pr-10 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  <LogIn className="w-4 h-4" />
                  {submitting ? 'Validando acesso...' : 'Entrar no Sistema'}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-100 text-[11px] text-slate-500">
                Esqueceu ou precisa criar a senha do seu setor? Solicite à Administradora Principal (<strong>Amanda Zellner</strong>).
              </div>
            </>
          )}
        </div>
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [importVersion, setImportVersion] = useState(0);

  const pcpData = usePcpData(user && profile ? user.uid : null, realRole);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-600 font-medium">Carregando sistema PCP...</div>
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

  const effectiveRoleDisplayLabel =
    isSectorLeaderView && effectiveSector
      ? `Líder de Setor · ${PRODUCTION_SECTOR_LABELS[effectiveSector]}`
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
      const sec = rawVal.split(':')[1] as ProductionSector;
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

      {/* Navigation: Locked to Sector Operational View for Sector Leaders, Full 5-Tab Navigation for PCP */}
      <nav className="flex-1 px-3 py-5 space-y-1.5" aria-label="Menu Principal PCP">
        {isSectorLeaderView && effectiveSector ? (
          <div className="space-y-3">
            <div className="px-3 text-[11px] font-medium text-slate-400">
              Operação do Setor
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-xs font-medium bg-blue-700 text-white cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Factory className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Setor {PRODUCTION_SECTOR_LABELS[effectiveSector]}
                </span>
              </span>
            </button>
            <div className="px-3 pt-2 text-[11px] text-slate-400 leading-relaxed border-t border-slate-800/80">
              Visão dedicada de apontamento diário conectada em tempo real ao PCP. Edição de lotes, importações e metas permanece restrita ao PCP.
            </div>
          </div>
        ) : (
          SIDEBAR_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;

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
              <option value="producao:tampos">Líder de Setor: Tampos</option>
              <option value="producao:marcenaria">Líder de Setor: Marcenaria</option>
              <option value="producao:montagem">Líder de Setor: Montagem</option>
              <option value="producao:pintura">Líder de Setor: Pintura</option>
              <option value="producao:tapecaria">Líder de Setor: Tapeçaria</option>
              <option value="producao">Produção (Visão Geral)</option>
              <option value="gerencia">Gerência (Somente Leitura)</option>
              <option value="compras">Compras</option>
              <option value="engenharia">Engenharia</option>
              <option value="expedicao">Expedição</option>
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
                  ? `Operação · Setor ${PRODUCTION_SECTOR_LABELS[effectiveSector]}`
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
            <SectorOperationsModule
              sector={effectiveSector}
              batches={pcpData.batches}
              batchItems={pcpData.batchItems}
              specialDeadlines={pcpData.specialDeadlines}
              calendarExceptions={pcpData.calendarExceptions}
              productRoutings={pcpData.productRoutings}
              canEdit={permissions.canEditProduction}
              userName={profile.displayName}
              loading={pcpData.loadingData}
              onUpdateSectorStatus={pcpData.updateSectorOperationStatus}
              onLogSectorProduction={pcpData.logSectorProduction}
              onReportSectorOccurrence={pcpData.reportSectorOccurrence}
              onResolveSectorOccurrence={pcpData.resolveSectorOccurrence}
              onUpdateLaminadoAp={pcpData.updateItemLaminadoAp}
            />
          ) : (
            <>
              {/* TAB 1: Programação de Lotes */}
              {activeTab === 'batches' && (
                <BatchScheduleModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  specialDeadlines={pcpData.specialDeadlines}
                  calendarExceptions={pcpData.calendarExceptions}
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
                  onLogSectorProduction={pcpData.logSectorProduction}
                  onReportSectorOccurrence={pcpData.reportSectorOccurrence}
                  onResolveSectorOccurrence={pcpData.resolveSectorOccurrence}
                />
              )}

          {/* TAB 4: Dashboard BI */}
          {activeTab === 'bi_dashboard' && (
            <BiDashboardModule
              batches={pcpData.batches}
              batchItems={pcpData.batchItems}
              productRoutings={pcpData.productRoutings}
              loading={pcpData.loadingData}
              onGoToImport={handleGoToImport}
            />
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
                    Calendário Fabril &amp; Exceções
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
                  canManage={permissions.canManageCalendar}
                  loading={pcpData.loadingData}
                  onSaveException={pcpData.saveCalendarException}
                  onDeleteException={pcpData.deleteCalendarException}
                  onSeedExceptions={pcpData.seedDefaultCalendarExceptions}
                />
              )}
            </div>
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
