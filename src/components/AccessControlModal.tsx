import React, { useState } from 'react';
import { Database, Plus, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import {
  ROLE_META,
  type RoleDirectoryEntry,
  type UserProfile,
  type UserRole,
} from '../types/pcp';

interface Props {
  open: boolean;
  onClose: () => void;
  userProfiles: UserProfile[];
  roleDirectory: RoleDirectoryEntry[];
  currentUid: string;
  onUpdateUserRole: (profile: UserProfile, role: UserRole) => Promise<void>;
  onSaveDirectoryEntry: (input: {
    memberName: string;
    email: string;
    role: Exclude<UserRole, 'visualizacao'>;
  }) => Promise<void>;
  onDeleteDirectoryEntry: (id: string) => Promise<void>;
  onSeedDefaultDirectory: () => Promise<void>;
}

const ASSIGNABLE_ROLES: Exclude<UserRole, 'visualizacao'>[] = [
  'admin_pcp',
  'gerencia',
  'compras',
  'engenharia',
  'producao',
  'expedicao',
];

export function AccessControlModal({
  open,
  onClose,
  userProfiles,
  roleDirectory,
  currentUid,
  onUpdateUserRole,
  onSaveDirectoryEntry,
  onDeleteDirectoryEntry,
  onSeedDefaultDirectory,
}: Props) {
  const [memberName, setMemberName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<UserRole, 'visualizacao'>>('gerencia');
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);

  if (!open) return null;

  const handleAddDirectory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberName.trim() || !email.trim()) return;
    setSaving(true);
    try {
      await onSaveDirectoryEntry({ memberName, email, role });
      setMemberName('');
      setEmail('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full shadow-lg overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-blue-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Controle de Acesso por Perfis (RBAC)
              </h2>
              <p className="text-xs text-slate-500">
                Admin PCP (PCP, Amanda Zellner, Andrieli, Luis) · Gerência (Anderson Gomes, Ana Maria) · Compras · Engenharia · Produção · Expedição
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[78vh] overflow-y-auto">
          {/* Pre-authorized team directory */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Pré-autorização por E-mail Corporativo
                </h3>
                <p className="text-xs text-slate-500">
                  Ao entrar com Google usando o e-mail listado, o usuário recebe automaticamente o perfil definido.
                </p>
              </div>
              <button
                type="button"
                disabled={seeding}
                onClick={async () => {
                  setSeeding(true);
                  try {
                    await onSeedDefaultDirectory();
                  } finally {
                    setSeeding(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Database className="w-3.5 h-3.5" />
                {seeding ? 'Carregando...' : 'Carregar Equipe Padrão'}
              </button>
            </div>

            <form
              onSubmit={handleAddDirectory}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-slate-50 border border-slate-200 rounded-md p-3"
            >
              <input
                type="text"
                required
                placeholder="Nome (ex: Amanda Zellner)"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
              <input
                type="email"
                required
                placeholder="email@francobachot.com.br"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="sm:col-span-4 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as Exclude<UserRole, 'visualizacao'>)}
                className="sm:col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_META[r].label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={saving}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Salvar
              </button>
            </form>

            {roleDirectory.length > 0 && (
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3">Colaborador / Equipe</th>
                      <th className="py-2 px-3">Chave E-mail</th>
                      <th className="py-2 px-3">Perfil Atribuído</th>
                      <th className="py-2 px-3 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {roleDirectory.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2 px-3 font-medium text-slate-900">{entry.memberName}</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                          {entry.emailSlug}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-700">
                          {ROLE_META[entry.role].label}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteDirectoryEntry(entry.id)}
                            className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            title="Remover pré-autorização"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Active Registered Users */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900">
                Usuários Autenticados no Sistema ({userProfiles.length})
              </h3>
            </div>

            <div className="border border-slate-200 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-3">Usuário</th>
                    <th className="py-2 px-3">Setor</th>
                    <th className="py-2 px-3">Perfil RBAC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {userProfiles.map((u) => (
                    <tr key={u.uid}>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {u.displayName}{' '}
                        {u.uid === currentUid && (
                          <span className="text-[11px] text-slate-400 font-normal">(você)</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{u.sector}</td>
                      <td className="py-2 px-3">
                        <select
                          value={u.role}
                          disabled={u.uid === currentUid}
                          onChange={(e) => onUpdateUserRole(u, e.target.value as UserRole)}
                          className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-50 disabled:text-slate-500"
                        >
                          {(Object.keys(ROLE_META) as UserRole[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_META[r].label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Role Permission Matrix Reference */}
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <h3 className="text-xs font-semibold text-slate-700">Matriz de Permissões</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {ASSIGNABLE_ROLES.map((r) => (
                <div key={r} className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="font-semibold text-slate-900">{ROLE_META[r].label}</div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{ROLE_META[r].summary}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
