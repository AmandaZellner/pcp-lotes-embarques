import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  ROLE_META,
  SECTOR_LEADER_OPTIONS,
  type SectorAccessRecord,
  type UserRole,
} from '../types/pcp';

interface Props {
  open: boolean;
  onClose: () => void;
  authToken: string;
  onAccessesChanged?: () => void;
}

const ASSIGNABLE_ROLES: Exclude<UserRole, 'visualizacao'>[] = [
  'admin_pcp',
  'gerencia',
  'producao',
  'compras',
  'engenharia',
  'expedicao',
];

function generateRandomPassword(): string {
  // Unambiguous alphanumeric charset (excludes 0/O, 1/I/l) for easy shop-floor typing
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  window.crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `FB-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

interface RowDraft {
  displayName: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
  password: string;
  showPassword: boolean;
  dirty: boolean;
}

export function AccessControlModal({
  open,
  onClose,
  authToken,
  onAccessesChanged,
}: Props) {
  const [records, setRecords] = useState<SectorAccessRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // New access form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<Exclude<UserRole, 'visualizacao'>>('producao');
  const [newSector, setNewSector] = useState('Tampos');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(true);
  const [creating, setCreating] = useState(false);

  const hydrateDrafts = useCallback((list: SectorAccessRecord[]) => {
    const next: Record<string, RowDraft> = {};
    for (const rec of list) {
      next[rec.id] = {
        displayName: rec.displayName,
        role: rec.role,
        sector: rec.sector || ROLE_META[rec.role].sector,
        password: rec.passwordPreview ?? '',
        showPassword: false,
        dirty: false,
      };
    }
    setDrafts(next);
  }, []);

  const loadAccesses = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/accesses', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${authToken}`,
          Accept: 'application/json',
        },
      });
      const data = (await res.json()) as {
        accesses?: SectorAccessRecord[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.accesses)) {
        setErrorMsg(data.error || 'Não foi possível carregar os acessos cadastrados.');
        return;
      }
      setRecords(data.accesses);
      hydrateDrafts(data.accesses);
    } catch {
      setErrorMsg('Falha de conexão ao carregar acessos por setor.');
    } finally {
      setLoading(false);
    }
  }, [authToken, hydrateDrafts]);

  useEffect(() => {
    if (open) {
      setFeedbackMsg(null);
      setErrorMsg(null);
      setConfirmDeleteId(null);
      void loadAccesses();
    }
  }, [open, loadAccesses]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const updateDraft = (id: string, patch: Partial<RowDraft>) => {
    setDrafts((prev) => {
      const curr = prev[id];
      if (!curr) return prev;
      return {
        ...prev,
        [id]: {
          ...curr,
          ...patch,
          dirty: patch.dirty !== undefined ? patch.dirty : true,
        },
      };
    });
  };

  const handleGenerateForRow = (id: string) => {
    const generated = generateRandomPassword();
    updateDraft(id, {
      password: generated,
      showPassword: true,
      dirty: true,
    });
    setFeedbackMsg(null);
  };

  const handleCopyPassword = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted iframe
    }
  };

  const handleSaveRow = async (rec: SectorAccessRecord) => {
    const draft = drafts[rec.id];
    if (!draft) return;

    const trimmedPass = draft.password.trim();
    if (!rec.passwordConfigured && !trimmedPass) {
      setErrorMsg(`Defina ou gere uma senha exclusiva para ${rec.displayName} antes de salvar.`);
      return;
    }
    if (trimmedPass && trimmedPass.length < 4) {
      setErrorMsg(`A senha de ${rec.displayName} deve ter pelo menos 4 caracteres.`);
      return;
    }

    setSavingId(rec.id);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await fetch('/api/admin/accesses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          username: rec.username,
          displayName: draft.displayName.trim() || rec.displayName,
          role: rec.isPrimaryAdmin ? 'admin_pcp' : draft.role,
          sector: rec.isPrimaryAdmin ? 'PCP' : draft.sector,
          active: true,
          password: trimmedPass || undefined,
        }),
      });
      const data = (await res.json()) as {
        access?: SectorAccessRecord;
        error?: string;
      };
      if (!res.ok || !data.access) {
        setErrorMsg(data.error || 'Falha ao salvar acesso no Firestore.');
        return;
      }

      const saved = data.access;
      setRecords((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
      setDrafts((prev) => ({
        ...prev,
        [saved.id]: {
          displayName: saved.displayName,
          role: saved.role,
          sector: saved.sector,
          password: saved.passwordPreview ?? trimmedPass,
          showPassword: prev[saved.id]?.showPassword ?? false,
          dirty: false,
        },
      }));
      setSavedId(saved.id);
      setFeedbackMsg(`Acesso de ${saved.displayName} (${saved.username}) salvo no Firestore.`);
      onAccessesChanged?.();
      window.setTimeout(() => {
        setSavedId((curr) => (curr === saved.id ? null : curr));
      }, 2200);
    } catch {
      setErrorMsg('Falha de rede ao salvar acesso no Firestore.');
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteRow = async (rec: SectorAccessRecord) => {
    if (rec.isPrimaryAdmin) return;
    setDeletingId(rec.id);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await fetch(`/api/admin/accesses/${encodeURIComponent(rec.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      });
      const data = (await res.json()) as { deleted?: string; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Não foi possível excluir o acesso.');
        return;
      }
      setRecords((prev) => prev.filter((r) => r.id !== rec.id));
      setConfirmDeleteId(null);
      setFeedbackMsg(`Acesso ${rec.displayName} (${rec.username}) excluído.`);
      onAccessesChanged?.();
    } catch {
      setErrorMsg('Falha de rede ao excluir acesso.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreateAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newDisplayName.trim();
    const cleanUser = newUsername.trim().toLowerCase();
    const cleanPass = newPassword.trim();
    if (!cleanName || !cleanUser) return;
    if (cleanPass && cleanPass.length < 4) {
      setErrorMsg('A senha exclusiva deve ter pelo menos 4 caracteres.');
      return;
    }

    setCreating(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await fetch('/api/admin/accesses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          username: cleanUser,
          displayName: cleanName,
          role: newRole,
          sector: newRole === 'producao' ? newSector : ROLE_META[newRole].sector,
          password: cleanPass || undefined,
          active: true,
        }),
      });
      const data = (await res.json()) as {
        access?: SectorAccessRecord;
        error?: string;
      };
      if (!res.ok || !data.access) {
        setErrorMsg(data.error || 'Falha ao cadastrar novo acesso.');
        return;
      }

      setNewDisplayName('');
      setNewUsername('');
      setNewPassword('');
      setShowAddForm(false);
      setFeedbackMsg(`Novo acesso ${data.access.displayName} (${data.access.username}) salvo no Firestore.`);
      await loadAccesses();
      onAccessesChanged?.();
    } catch {
      setErrorMsg('Falha de rede ao cadastrar acesso.');
    } finally {
      setCreating(false);
    }
  };

  const handleSeedDefaults = async () => {
    setSeeding(true);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await fetch('/api/admin/accesses/seed', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      });
      const data = (await res.json()) as {
        accesses?: SectorAccessRecord[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.accesses)) {
        setErrorMsg(data.error || 'Falha ao restaurar equipe padrão.');
        return;
      }
      setRecords(data.accesses);
      hydrateDrafts(data.accesses);
      setFeedbackMsg('Equipe padrão PCP, Gerência e Setor de Tampos sincronizada.');
      onAccessesChanged?.();
    } catch {
      setErrorMsg('Falha de rede ao restaurar equipe padrão.');
    } finally {
      setSeeding(false);
    }
  };

  const roleBadgeStyle = (rec: SectorAccessRecord) => {
    if (rec.isPrimaryAdmin) {
      return 'bg-slate-900 text-white border-slate-900';
    }
    if (rec.role === 'admin_pcp') {
      return 'bg-blue-50 text-blue-800 border-blue-200';
    }
    if (rec.role === 'gerencia') {
      return 'bg-slate-100 text-slate-700 border-slate-300';
    }
    if (rec.role === 'producao') {
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    }
    return 'bg-amber-50 text-amber-800 border-amber-200';
  };

  const roleSummaryText = (rec: SectorAccessRecord, roleVal: Exclude<UserRole, 'visualizacao'>, sectorVal: string) => {
    if (rec.isPrimaryAdmin) {
      return 'Acesso total + exclusivo Gestão de Senhas';
    }
    if (roleVal === 'admin_pcp') {
      return 'Acesso completo de operação no app';
    }
    if (roleVal === 'gerencia') {
      return 'Visualização completa em modo somente leitura';
    }
    if (roleVal === 'producao') {
      return `Acesso exclusivo ao setor ${sectorVal || 'Produção'} (status, apontamento e ocorrências)`;
    }
    return ROLE_META[roleVal].summary;
  };

  const pendingPasswordsCount = records.filter((r) => !r.passwordConfigured).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg max-w-5xl w-full shadow-xl overflow-hidden my-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 bg-slate-900 text-white border-b border-slate-800">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-md bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0 mt-0.5">
              <KeyRound className="w-4 h-4 text-blue-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-white tracking-tight">
                  Gestão de Senhas &amp; Acessos por Setor
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-blue-600/30 text-blue-200 border border-blue-500/40 rounded">
                  <ShieldCheck className="w-3 h-3" />
                  Exclusivo Amanda Zellner
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Defina e gerencie senhas individuais e exclusivas para cada setor da fábrica
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar gestão de senhas"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span>
              <strong className="font-mono text-slate-900">{records.length}</strong> acessos
              cadastrados
            </span>
            {pendingPasswordsCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-medium">
                <Lock className="w-3 h-3" />
                {pendingPasswordsCount}{' '}
                {pendingPasswordsCount === 1
                  ? 'acesso aguardando definição de senha'
                  : 'acessos aguardando definição de senha'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={seeding || loading}
              onClick={handleSeedDefaults}
              className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer disabled:opacity-50"
            >
              <Database className="w-3.5 h-3.5" />
              {seeding ? 'Sincronizando...' : 'Sincronizar Equipe Padrão'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                if (!showAddForm && !newPassword) {
                  setNewPassword(generateRandomPassword());
                }
              }}
              className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Acesso / Setor
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[72vh] overflow-y-auto">
          {errorMsg && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-600 hover:text-red-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {feedbackMsg && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                {feedbackMsg}
              </span>
              <button
                type="button"
                onClick={() => setFeedbackMsg(null)}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Add New Sector / User Form */}
          {showAddForm && (
            <form
              onSubmit={handleCreateAccess}
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Cadastrar Novo Usuário ou Setor Produtivo
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Nome / Setor
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Setor de Marcenaria"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Usuário (Login)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="lider.marcenaria"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className={newRole === 'producao' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Perfil de Acesso
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => {
                      const next = e.target.value as Exclude<UserRole, 'visualizacao'>;
                      setNewRole(next);
                      if (next === 'producao' && !newSector) {
                        setNewSector('Tampos');
                      }
                    }}
                    className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_META[r].label}
                      </option>
                    ))}
                  </select>
                </div>

                {newRole === 'producao' && (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Setor Vinculado
                    </label>
                    <select
                      value={newSector}
                      onChange={(e) => setNewSector(e.target.value)}
                      className="w-full h-8 px-2 text-xs bg-emerald-50/70 border border-emerald-300 text-emerald-950 font-medium rounded-md focus:outline-none focus:border-emerald-600"
                    >
                      {SECTOR_LEADER_OPTIONS.map((opt) => (
                        <option key={opt.sector} value={opt.label}>
                          {opt.label}
                        </option>
                      ))}
                      <option value="Produção">Produção (Geral)</option>
                    </select>
                  </div>
                )}

                <div className={newRole === 'producao' ? 'sm:col-span-3' : 'sm:col-span-4'}>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Senha Exclusiva
                  </label>
                  <div className="flex items-center gap-1">
                    <div className="relative flex-1">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        required
                        minLength={4}
                        placeholder="Mín. 4 caracteres"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full h-8 pl-2.5 pr-7 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        title={showNewPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        {showNewPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNewPassword(generateRandomPassword());
                        setShowNewPassword(true);
                      }}
                      title="Gerar senha aleatória"
                      className="h-8 px-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="h-8 px-3 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {creating ? '...' : 'Criar'}
                    </button>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* Sector Accesses Table */}
          {loading ? (
            <div className="space-y-2 py-6">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 bg-slate-100 rounded-md animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3 min-w-[180px]">Usuário / Setor</th>
                      <th className="py-2.5 px-3 min-w-[210px]">Perfil &amp; Escopo</th>
                      <th className="py-2.5 px-3 min-w-[270px]">Senha Exclusiva</th>
                      <th className="py-2.5 px-3 text-right w-40">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {records.map((rec) => {
                      const draft = drafts[rec.id] ?? {
                        displayName: rec.displayName,
                        role: rec.role,
                        sector: rec.sector,
                        password: rec.passwordPreview ?? '',
                        showPassword: false,
                        dirty: false,
                      };
                      const isSaving = savingId === rec.id;
                      const isSaved = savedId === rec.id;
                      const isDeleting = deletingId === rec.id;
                      const needsPassword = !rec.passwordConfigured;

                      return (
                        <tr
                          key={rec.id}
                          className={
                            rec.isPrimaryAdmin
                              ? 'bg-slate-50/80'
                              : needsPassword
                                ? 'bg-amber-50/30'
                                : 'bg-white hover:bg-slate-50/60'
                          }
                        >
                          {/* Column 1: User / Sector */}
                          <td className="py-2.5 px-3 align-top">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {rec.displayName}
                              </span>
                              {rec.isPrimaryAdmin && (
                                <span className="px-1.5 py-0.2 text-[10px] font-semibold bg-slate-900 text-white rounded-sm">
                                  Principal
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2">
                              <span className="font-mono text-[11px] text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded">
                                {rec.username}
                              </span>
                              {rec.passwordConfigured ? (
                                <span className="text-[10px] font-medium text-emerald-700">
                                  Ativa
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-amber-700">
                                  Definir senha
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Column 2: Role & Linked Sector */}
                          <td className="py-2.5 px-3 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {rec.isPrimaryAdmin ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold border rounded ${roleBadgeStyle(rec)}`}
                                >
                                  Admin Principal (PCP)
                                </span>
                              ) : (
                                <>
                                  <select
                                    value={draft.role}
                                    onChange={(e) => {
                                      const nextRole = e.target.value as Exclude<
                                        UserRole,
                                        'visualizacao'
                                      >;
                                      updateDraft(rec.id, {
                                        role: nextRole,
                                        sector:
                                          nextRole === 'producao'
                                            ? draft.sector && draft.sector !== 'PCP' && draft.sector !== 'Gerência'
                                              ? draft.sector
                                              : 'Tampos'
                                            : ROLE_META[nextRole].sector,
                                      });
                                    }}
                                    aria-label={`Perfil de ${rec.displayName}`}
                                    className="h-7 px-2 text-[11px] font-medium bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600"
                                  >
                                    {ASSIGNABLE_ROLES.map((r) => (
                                      <option key={r} value={r}>
                                        {ROLE_META[r].label}
                                      </option>
                                    ))}
                                  </select>

                                  {draft.role === 'producao' && (
                                    <select
                                      value={draft.sector || 'Tampos'}
                                      onChange={(e) =>
                                        updateDraft(rec.id, { sector: e.target.value })
                                      }
                                      aria-label={`Setor de ${rec.displayName}`}
                                      className="h-7 px-2 text-[11px] font-semibold bg-emerald-50 border border-emerald-300 text-emerald-950 rounded focus:outline-none focus:border-emerald-600"
                                    >
                                      {SECTOR_LEADER_OPTIONS.map((opt) => (
                                        <option key={opt.sector} value={opt.label}>
                                          {opt.label}
                                        </option>
                                      ))}
                                      <option value="Produção">Produção (Geral)</option>
                                    </select>
                                  )}
                                </>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                              {roleSummaryText(rec, draft.role, draft.sector)}
                            </p>
                          </td>

                          {/* Column 3: Exclusive Password Input + Eye + 1-click Generate + Copy */}
                          <td className="py-2.5 px-3 align-top">
                            <div className="flex items-center gap-1">
                              <div className="relative flex-1">
                                <input
                                  type={draft.showPassword ? 'text' : 'password'}
                                  value={draft.password}
                                  onChange={(e) =>
                                    updateDraft(rec.id, { password: e.target.value })
                                  }
                                  placeholder={
                                    rec.passwordConfigured
                                      ? 'Senha salva (digite ou gere nova)'
                                      : 'Digite ou gere uma senha...'
                                  }
                                  aria-label={`Senha exclusiva de ${rec.displayName}`}
                                  className={`w-full h-8 pl-2.5 pr-8 text-xs font-mono rounded-md border focus:outline-none focus:border-blue-600 ${
                                    needsPassword && !draft.password
                                      ? 'bg-amber-50/70 border-amber-300 placeholder:text-amber-700/70'
                                      : 'bg-white border-slate-300'
                                  }`}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(rec.id, {
                                      showPassword: !draft.showPassword,
                                      dirty: draft.dirty,
                                    })
                                  }
                                  title={draft.showPassword ? 'Ocultar senha' : 'Visualizar senha'}
                                  aria-label={
                                    draft.showPassword ? 'Ocultar senha' : 'Visualizar senha'
                                  }
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                >
                                  {draft.showPassword ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleGenerateForRow(rec.id)}
                                title="Gerar senha aleatória com 1 clique"
                                className="h-8 px-2 inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Gerar
                              </button>

                              {draft.password && (
                                <button
                                  type="button"
                                  onClick={() => void handleCopyPassword(rec.id, draft.password)}
                                  title="Copiar senha"
                                  className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
                                >
                                  {copiedId === rec.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </td>

                          {/* Column 4: Save to Firestore & Delete */}
                          <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleSaveRow(rec)}
                                className={`h-8 inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                                  isSaved
                                    ? 'bg-emerald-600 text-white'
                                    : draft.dirty || needsPassword
                                      ? 'bg-blue-700 hover:bg-blue-800 text-white'
                                      : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
                                }`}
                              >
                                {isSaved ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" />
                                    Salvo
                                  </>
                                ) : (
                                  <>
                                    <Save className="w-3.5 h-3.5" />
                                    {isSaving ? 'Salvando...' : 'Salvar'}
                                  </>
                                )}
                              </button>

                              {!rec.isPrimaryAdmin &&
                                (confirmDeleteId === rec.id ? (
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => void handleDeleteRow(rec)}
                                    className="h-8 px-2 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer disabled:opacity-50"
                                  >
                                    {isDeleting ? '...' : 'Confirmar'}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(rec.id)}
                                    title="Excluir acesso"
                                    aria-label={`Excluir acesso de ${rec.displayName}`}
                                    className="h-8 w-8 inline-flex items-center justify-center text-slate-400 hover:text-red-700 hover:bg-red-50 border border-transparent hover:border-red-200 rounded-md cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Footer security note */}
          <div className="pt-2 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>
              As senhas são armazenadas com hash criptográfico no Firestore e validadas exclusivamente no servidor.
            </span>
            <span className="font-mono text-slate-400">
              Acesso ao painel restrito à Amanda Zellner
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
