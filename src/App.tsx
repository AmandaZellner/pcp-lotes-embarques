import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarRange,
  Eye,
  LogOut,
  Menu,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { usePcpData } from './hooks/usePcpData';
import { BatchScheduleModule } from './components/modules/BatchScheduleModule';
import { FactoryCalendarModule } from './components/modules/FactoryCalendarModule';
import { ImportScheduleModule } from './components/modules/ImportScheduleModule';
import { SpecialsControlModule } from './components/modules/SpecialsControlModule';
import { LogisticsMatrixModule } from './components/modules/LogisticsMatrixModule';
import { AccessControlModal } from './components/AccessControlModal';
import { ROLE_META, type UserRole } from './types/pcp';
import {
  buildCalendarWeightMap,
  classifyUfLogistics,
  computeBatchMetrics,
  computeSpecialDeadline,
  type ComputedBatchMetrics,
} from './utils/pcpEngine';

type PrimaryTab = 'batches' | 'specials_logistics' | 'calendar_import';
type SpecialsSubTab = 'specials' | 'logistics';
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
    key: 'specials_logistics',
    number: '2.',
    label: 'Especiais (Nº PES) & Embarques',
    breadcrumb: 'Especiais (Nº PES) & Embarques',
    icon: Truck,
  },
  {
    key: 'calendar_import',
    number: '3.',
    label: 'Calendário & Importação',
    breadcrumb: 'Calendário & Importação',
    icon: CalendarDays,
  },
];

function LoginScreen() {
  const { signInWithGoogle, authError } = useAuth();
  const [signingIn, setSigningIn] = useState(false);

  const handleLogin = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      <div className="lg:w-1/2 bg-slate-900 text-slate-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="text-lg font-bold tracking-tight text-white">PCP Industrial</div>
          <h1 className="mt-10 text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight max-w-lg">
            Programação de Lotes, Prazos &amp; Embarques
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Ambiente integrado de Planejamento e Controle da Produção para gestão de lotes por linha, calendário fabril em UPs (42h), itens especiais (Nº PES) e matriz logística de embarques.
          </p>

          <div className="mt-10 border-t border-slate-800 pt-8 space-y-4 max-w-md">
            <div className="text-xs font-semibold text-slate-400">Perfis de Acesso</div>
            <div className="space-y-2.5 text-xs text-slate-300">
              <div>
                <span className="font-semibold text-white">Admin PCP:</span> PCP, Amanda Zellner,
                Andrieli e Luis.
              </div>
              <div>
                <span className="font-semibold text-white">Gerência:</span> Anderson Gomes e Ana
                Maria.
              </div>
              <div>
                <span className="font-semibold text-white">Operação Setorial:</span> Compras,
                Engenharia, Produção e Expedição.
              </div>
            </div>
          </div>
        </div>

        <div className="mt-12 text-xs text-slate-500">
          Jornada 5x2 · 42h semanais (8,4h/dia) · Linha 1 base +62d · Linha 2 (ZEALL/ENJOY) +69d
        </div>
      </div>

      <div className="lg:w-1/2 flex items-center justify-center p-8 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8 space-y-6">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Acesso ao Sistema PCP</h2>
            <p className="text-sm text-slate-500 mt-1">
              Entre com sua conta Google corporativa para acessar o sistema em tempo real.
            </p>
          </div>

          {authError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={signingIn}
            onClick={handleLogin}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.92 2.29-1.97 3v2.49h3.18c1.86-1.71 2.93-4.24 2.93-7.24 0-.42-.04-.83-.23-1.23z"
              />
              <path
                fill="currentColor"
                d="M12.17 21c2.65 0 4.88-.88 6.5-2.38l-3.18-2.49c-.88.59-2 .94-3.32.94-2.55 0-4.72-1.72-5.49-4.04H3.39v2.56C5.01 18.81 8.33 21 12.17 21z"
              />
              <path
                fill="currentColor"
                d="M6.68 13.03a5.88 5.88 0 0 1 0-3.78V6.69H3.39a9.83 9.83 0 0 0 0 8.9l3.29-2.56z"
              />
              <path
                fill="currentColor"
                d="M12.17 5.21c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.04 2.27 14.82 1.28 12.17 1.28 8.33 1.28 5.01 3.47 3.39 6.69l3.29 2.56c.77-2.32 2.94-4.04 5.49-4.04z"
              />
            </svg>
            {signingIn ? 'Autenticando...' : 'Entrar com Google'}
          </button>

          <div className="pt-4 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
            <div>1. Programação de Lotes</div>
            <div>2. Especiais (Nº PES) &amp; Embarques</div>
            <div>3. Calendário &amp; Importação</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkspaceShell() {
  const {
    user,
    profile,
    realRole,
    effectiveRole,
    permissions,
    previewRole,
    setPreviewRole,
    loading: authLoading,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<PrimaryTab>('batches');
  const [specialsSubTab, setSpecialsSubTab] = useState<SpecialsSubTab>('specials');
  const [calendarSubTab, setCalendarSubTab] = useState<CalendarImportSubTab>('import');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);

  const pcpData = usePcpData(user && profile ? user.uid : null, realRole);

  const navAlerts = useMemo(() => {
    const weightMap = buildCalendarWeightMap(pcpData.calendarExceptions);
    const batchByCode = new Map<
      string,
      { batch: (typeof pcpData.batches)[number]; metrics: ComputedBatchMetrics }
    >();
    for (const b of pcpData.batches) {
      batchByCode.set(b.batchCode.trim().toUpperCase(), {
        batch: b,
        metrics: computeBatchMetrics(b, weightMap),
      });
    }

    let urgentSpecials = 0;
    let missingUf = 0;

    for (const it of pcpData.batchItems) {
      if (it.isSpecial || it.pesCode || it.tipoFabricacao !== 'INTERNA') {
        const d = computeSpecialDeadline(it, batchByCode);
        if (d.urgency === 'vencido' || d.urgency === 'critico') {
          urgentSpecials++;
        }
      }
      const log = classifyUfLogistics(it.uf || it.nomeEstado);
      if (log.shippingDay === 'SEM_UF') {
        missingUf++;
      }
    }
    return {
      urgentSpecials,
      missingUf,
      totalSpecialsLogistics: urgentSpecials + missingUf,
    };
  }, [pcpData.batches, pcpData.batchItems, pcpData.calendarExceptions]);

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

      {/* Lean 3-Tab Navigation */}
      <nav className="flex-1 px-3 py-5 space-y-1.5" aria-label="Menu Principal PCP">
        {SIDEBAR_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          const badgeCount =
            tab.key === 'specials_logistics' ? navAlerts.totalSpecialsLogistics : 0;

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
              {badgeCount > 0 && (
                <span
                  className={`font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-sm shrink-0 ${
                    isActive ? 'bg-blue-900 text-white' : 'bg-red-900/70 text-red-200'
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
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
              value={previewRole || 'admin_pcp'}
              onChange={(e) => {
                const v = e.target.value as UserRole;
                setPreviewRole(v === 'admin_pcp' ? null : v);
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 text-slate-100 rounded-md focus:outline-none focus:border-blue-500"
            >
              <option value="admin_pcp">Admin PCP (Real)</option>
              <option value="gerencia">Gerência (Somente Leitura)</option>
              <option value="compras">Compras</option>
              <option value="engenharia">Engenharia</option>
              <option value="producao">Produção</option>
              <option value="expedicao">Expedição</option>
            </select>
          </div>
        )}

        <div className="pt-1 space-y-0.5">
          <div className="font-medium text-white truncate">{profile.displayName}</div>
          <div className="text-[11px] text-slate-400">
            {ROLE_META[effectiveRole].label}
            {previewRole ? ' (simulação)' : ''}
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          {realRole === 'admin_pcp' && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Acessos
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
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
      <aside className="hidden lg:block w-64 shrink-0 bg-slate-900 text-slate-100 fixed inset-y-0 left-0 z-30">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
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
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Clean Minimal Top Bar */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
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
              <span>PCP</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-medium truncate">
                {currentTabMeta.breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {previewRole && (
              <button
                type="button"
                onClick={() => setPreviewRole(null)}
                className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer whitespace-nowrap"
              >
                Sair da simulação ({ROLE_META[previewRole].label})
              </button>
            )}
            <span className="hidden sm:inline text-xs text-slate-500">
              {profile.displayName} · {ROLE_META[effectiveRole].label}
            </span>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-5 sm:p-7 lg:p-8 max-w-[1520px] w-full mx-auto">
          {/* TAB 1: Programação de Lotes */}
          {activeTab === 'batches' && (
            <BatchScheduleModule
              batches={pcpData.batches}
              batchItems={pcpData.batchItems}
              calendarExceptions={pcpData.calendarExceptions}
              canManage={permissions.canManageBatches}
              loading={pcpData.loadingData}
              onSaveBatch={pcpData.saveBatch}
              onDeleteBatch={pcpData.deleteBatch}
              onSeedBatches={pcpData.seedInitialBatches}
              onGoToImport={handleGoToImport}
            />
          )}

          {/* TAB 2: Especiais (Nº PES) & Embarques (2 internal sub-tabs) */}
          {activeTab === 'specials_logistics' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                  Especiais (Nº PES) &amp; Embarques
                </h1>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSpecialsSubTab('specials')}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      specialsSubTab === 'specials'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Itens Nº PES &amp; Terceiros
                    {navAlerts.urgentSpecials > 0 && (
                      <span className="ml-1.5 font-mono text-[11px] text-red-700">
                        ({navAlerts.urgentSpecials})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpecialsSubTab('logistics')}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      specialsSubTab === 'logistics'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Matriz de Embarque (Seg / Ter / Qui)
                    {navAlerts.missingUf > 0 && (
                      <span className="ml-1.5 font-mono text-[11px] text-red-700">
                        ({navAlerts.missingUf} sem UF)
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {specialsSubTab === 'specials' ? (
                <SpecialsControlModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  calendarExceptions={pcpData.calendarExceptions}
                  effectiveRole={effectiveRole}
                  canEditEngenharia={permissions.canEditSpecialsEngenharia}
                  canEditCompras={permissions.canEditSpecialsCompras}
                  canEditProduction={permissions.canEditProduction}
                  loading={pcpData.loadingData}
                  onUpdateSpecial={pcpData.updateSpecialItem}
                />
              ) : (
                <LogisticsMatrixModule
                  batches={pcpData.batches}
                  batchItems={pcpData.batchItems}
                  calendarExceptions={pcpData.calendarExceptions}
                  effectiveRole={effectiveRole}
                  canEditShipping={permissions.canEditShipping}
                  loading={pcpData.loadingData}
                  onUpdateShipping={pcpData.updateShippingItem}
                />
              )}
            </div>
          )}

          {/* TAB 3: Calendário & Importação (2 internal sub-tabs) */}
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
                  canImport={permissions.canImportSpreadsheet}
                  loading={pcpData.loadingData}
                  onImportRows={pcpData.importBatchItemsChunked}
                  onDeleteItem={pcpData.deleteBatchItem}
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
        </main>
      </div>

      {/* RBAC Access Control Modal */}
      <AccessControlModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        userProfiles={pcpData.userProfiles}
        roleDirectory={pcpData.roleDirectory}
        currentUid={user.uid}
        onUpdateUserRole={pcpData.updateUserRole}
        onSaveDirectoryEntry={pcpData.saveRoleDirectoryEntry}
        onDeleteDirectoryEntry={pcpData.deleteRoleDirectoryEntry}
        onSeedDefaultDirectory={pcpData.seedDefaultStaffDirectory}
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
