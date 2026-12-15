import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, TENANT_ID } from '../firebase';
import {
  DEFAULT_SECTOR_ACCESSES,
  usernameToSlug,
  type PublicSectorUser,
  type SectorAccessRecord,
  type UserRole,
} from '../types/pcp';

const PRIMARY_ADMIN_SLUG = 'amanda_zellner';

export type AssignableRole = Exclude<UserRole, 'visualizacao'>;

export interface AuthenticatedSessionUser {
  uid: string;
  username: string;
  usernameSlug: string;
  displayName: string;
  role: AssignableRole;
  sector: string;
  isPrimaryAdmin: boolean;
}

interface SectorAccessDoc {
  username: string;
  usernameSlug: string;
  displayName: string;
  role: AssignableRole;
  sector: string;
  isPrimaryAdmin: boolean;
  active: boolean;
  passwordHash: string;
  passwordCipher: string;
  passwordConfigured: boolean;
  tenantId: string;
  createdAt?: { toDate?: () => Date } | null;
  updatedAt?: { toDate?: () => Date } | null;
}

const VALID_ROLES = new Set<AssignableRole>([
  'admin_pcp',
  'gerencia',
  'compras',
  'engenharia',
  'producao',
  'expedicao',
]);

const PBKDF2_ITERATIONS = 100000;

let backendMode: 'unknown' | 'server' | 'static' = 'unknown';

// In-memory only session registry for static hosting mode (GitHub Pages)
let activeStaticSession: { token: string; user: AuthenticatedSessionUser } | null = null;

export function clearStaticSession(): void {
  activeStaticSession = null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  window.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPasswordWebCrypto(plain: string): Promise<string> {
  if (!window.crypto?.subtle) {
    throw new Error(
      'Web Crypto indisponível neste navegador/contexto (requer HTTPS para autenticação estática).',
    );
  }
  const saltHex = randomHex(16);
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(plain),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${hashHex}`;
}

async function verifyPasswordWebCrypto(
  plain: string,
  storedHash: string,
): Promise<'valid' | 'invalid' | 'legacy_scrypt'> {
  if (!storedHash) return 'invalid';
  if (storedHash.startsWith('scrypt$')) {
    return 'legacy_scrypt';
  }
  if (!storedHash.startsWith('pbkdf2$')) return 'invalid';
  const parts = storedHash.split('$');
  if (parts.length !== 4) return 'invalid';
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHex) {
    return 'invalid';
  }
  if (!window.crypto?.subtle) return 'invalid';

  try {
    const enc = new TextEncoder();
    const baseKey = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(plain),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const derivedBits = await window.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(saltHex),
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      256,
    );
    const derivedHex = bytesToHex(new Uint8Array(derivedBits));
    return constantTimeEqualHex(derivedHex, expectedHex) ? 'valid' : 'invalid';
  } catch {
    return 'invalid';
  }
}

function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '')
    .slice(0, 64);
}

function sortAccessDocs(docs: SectorAccessDoc[]): SectorAccessDoc[] {
  const roleOrder: Record<string, number> = {
    admin_pcp: 1,
    gerencia: 2,
    producao: 3,
    compras: 4,
    engenharia: 5,
    expedicao: 6,
  };
  return [...docs].sort((a, b) => {
    if (a.isPrimaryAdmin !== b.isPrimaryAdmin) return a.isPrimaryAdmin ? -1 : 1;
    const ra = roleOrder[a.role] ?? 99;
    const rb = roleOrder[b.role] ?? 99;
    if (ra !== rb) return ra - rb;
    return a.displayName.localeCompare(b.displayName, 'pt-BR');
  });
}

function toPublicUser(docData: SectorAccessDoc): PublicSectorUser {
  return {
    id: docData.usernameSlug,
    username: docData.username,
    displayName: docData.displayName,
    role: docData.role,
    sector: docData.sector,
    isPrimaryAdmin: Boolean(docData.isPrimaryAdmin),
    active: docData.active !== false,
    passwordConfigured: Boolean(docData.passwordConfigured && docData.passwordHash),
  };
}

function toAdminRecord(docData: SectorAccessDoc): SectorAccessRecord {
  const updatedDate =
    docData.updatedAt && typeof docData.updatedAt.toDate === 'function'
      ? docData.updatedAt.toDate().toISOString()
      : null;
  return {
    ...toPublicUser(docData),
    passwordPreview: null,
    updatedAt: updatedDate,
  };
}

function toSessionUser(docData: SectorAccessDoc): AuthenticatedSessionUser {
  return {
    uid: `user_${docData.usernameSlug}`,
    username: docData.username,
    usernameSlug: docData.usernameSlug,
    displayName: docData.displayName,
    role: docData.role,
    sector: docData.sector,
    isPrimaryAdmin: Boolean(docData.isPrimaryAdmin),
  };
}

async function fetchAllSectorAccessDocsStatic(): Promise<SectorAccessDoc[]> {
  if (!db) {
    throw new Error('Firestore não inicializado.');
  }
  const q = query(collection(db, 'sector_accesses'), where('tenantId', '==', TENANT_ID));
  const snap = await getDocs(q);
  return sortAccessDocs(snap.docs.map((d) => d.data() as SectorAccessDoc));
}

async function ensureDefaultRosterSeededStatic(amandaHash?: string): Promise<SectorAccessDoc[]> {
  const existing = await fetchAllSectorAccessDocsStatic();
  const bySlug = new Map(existing.map((d) => [d.usernameSlug, d]));

  for (const item of DEFAULT_SECTOR_ACCESSES) {
    const slug = usernameToSlug(item.username);
    if (bySlug.has(slug)) continue;

    const isAmanda = slug === PRIMARY_ADMIN_SLUG;
    const hasInitialHash = isAmanda && Boolean(amandaHash);

    await setDoc(doc(db, 'sector_accesses', slug), {
      username: item.username,
      usernameSlug: slug,
      displayName: item.displayName,
      role: item.role,
      sector: item.sector,
      isPrimaryAdmin: item.isPrimaryAdmin,
      active: true,
      passwordHash: hasInitialHash ? amandaHash! : '',
      passwordCipher: '',
      passwordConfigured: hasInitialHash,
      tenantId: TENANT_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  return fetchAllSectorAccessDocsStatic();
}

function requireStaticPrimaryAdmin(authToken: string): void {
  if (
    !activeStaticSession ||
    activeStaticSession.token !== authToken ||
    !activeStaticSession.user.isPrimaryAdmin
  ) {
    throw new Error(
      'Acesso restrito exclusivamente à Administradora Principal (Amanda Zellner).',
    );
  }
}

async function tryApiJson<T>(
  url: string,
  init: RequestInit,
): Promise<{ fallbackToStatic: true } | { fallbackToStatic: false; ok: boolean; data: T }> {
  if (backendMode === 'static') {
    return { fallbackToStatic: true };
  }

  try {
    const res = await fetch(url, init);
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.toLowerCase().includes('application/json');

    // GitHub Pages / static hosts return 404/405 HTML pages for /api/* routes
    if (res.status === 404 || res.status === 405 || !isJson) {
      backendMode = 'static';
      return { fallbackToStatic: true };
    }

    backendMode = 'server';
    const data = (await res.json()) as T;
    return { fallbackToStatic: false, ok: res.ok, data };
  } catch {
    if (backendMode === 'unknown') {
      backendMode = 'static';
      return { fallbackToStatic: true };
    }
    throw new Error('Não foi possível conectar ao servidor de autenticação.');
  }
}

export async function fetchBootstrapStatus(): Promise<{
  needsAdminSetup: boolean;
  users: PublicSectorUser[];
}> {
  const apiRes = await tryApiJson<{
    needsAdminSetup?: boolean;
    users?: PublicSectorUser[];
    error?: string;
  }>('/api/auth/bootstrap-status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok) {
      throw new Error(apiRes.data.error || 'Não foi possível carregar os usuários cadastrados.');
    }
    return {
      needsAdminSetup: Boolean(apiRes.data.needsAdminSetup),
      users: Array.isArray(apiRes.data.users) ? apiRes.data.users : [],
    };
  }

  // Static hosting (GitHub Pages): read sector_accesses directly from Firestore
  const docs = await fetchAllSectorAccessDocsStatic();
  const amandaDoc = docs.find((d) => d.usernameSlug === PRIMARY_ADMIN_SLUG);
  const amandaHasPassword = Boolean(
    amandaDoc && amandaDoc.passwordConfigured && amandaDoc.passwordHash,
  );
  const publicUsers =
    docs.length > 0
      ? docs.filter((d) => d.active !== false).map(toPublicUser)
      : DEFAULT_SECTOR_ACCESSES.map((d) => ({
          id: usernameToSlug(d.username),
          username: d.username,
          displayName: d.displayName,
          role: d.role,
          sector: d.sector,
          isPrimaryAdmin: d.isPrimaryAdmin,
          active: true,
          passwordConfigured: false,
        }));

  return {
    needsAdminSetup: !amandaHasPassword,
    users: publicUsers,
  };
}

export async function setupPrimaryAdminAccount(
  password: string,
): Promise<{ ok: true; token: string; user: AuthenticatedSessionUser } | { ok: false; error: string }> {
  const apiRes = await tryApiJson<{
    token?: string;
    user?: AuthenticatedSessionUser;
    error?: string;
  }>('/api/auth/setup-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok || !apiRes.data.token || !apiRes.data.user) {
      return {
        ok: false,
        error: apiRes.data.error || 'Não foi possível configurar a senha inicial.',
      };
    }
    return { ok: true, token: apiRes.data.token, user: apiRes.data.user };
  }

  // Static hosting fallback
  const cleanPass = password.trim();
  if (cleanPass.length < 6 || cleanPass.length > 128) {
    return {
      ok: false,
      error: 'Defina uma senha com pelo menos 6 caracteres para Amanda Zellner.',
    };
  }

  try {
    const amandaRef = doc(db, 'sector_accesses', PRIMARY_ADMIN_SLUG);
    const amandaSnap = await getDoc(amandaRef);
    if (amandaSnap.exists()) {
      const existing = amandaSnap.data() as SectorAccessDoc;
      if (existing.passwordConfigured && existing.passwordHash) {
        return {
          ok: false,
          error: 'A senha de Amanda Zellner já foi configurada. Use a tela de login.',
        };
      }
    }

    const passwordHash = await hashPasswordWebCrypto(cleanPass);
    if (amandaSnap.exists()) {
      await updateDoc(amandaRef, {
        passwordHash,
        passwordCipher: '',
        passwordConfigured: true,
        active: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(amandaRef, {
        username: 'amanda.zellner',
        usernameSlug: PRIMARY_ADMIN_SLUG,
        displayName: 'Amanda Zellner',
        role: 'admin_pcp',
        sector: 'PCP',
        isPrimaryAdmin: true,
        active: true,
        passwordHash,
        passwordCipher: '',
        passwordConfigured: true,
        tenantId: TENANT_ID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await ensureDefaultRosterSeededStatic(passwordHash);

    const user: AuthenticatedSessionUser = {
      uid: `user_${PRIMARY_ADMIN_SLUG}`,
      username: 'amanda.zellner',
      usernameSlug: PRIMARY_ADMIN_SLUG,
      displayName: 'Amanda Zellner',
      role: 'admin_pcp',
      sector: 'PCP',
      isPrimaryAdmin: true,
    };
    const token = `static_session_${randomHex(24)}`;
    activeStaticSession = { token, user };
    return { ok: true, token, user };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Falha ao salvar a senha inicial da Administradora Principal.',
    };
  }
}

export async function loginWithSectorCredentials(
  username: string,
  password: string,
): Promise<{ ok: true; token: string; user: AuthenticatedSessionUser } | { ok: false; error: string }> {
  const apiRes = await tryApiJson<{
    token?: string;
    user?: AuthenticatedSessionUser;
    error?: string;
  }>('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok || !apiRes.data.token || !apiRes.data.user) {
      return {
        ok: false,
        error: apiRes.data.error || 'Usuário/setor ou senha inválidos.',
      };
    }
    return { ok: true, token: apiRes.data.token, user: apiRes.data.user };
  }

  // Static hosting fallback (GitHub Pages)
  const rawUsername = username.trim();
  const cleanPass = password.trim();
  if (!rawUsername || !cleanPass) {
    return { ok: false, error: 'Informe o usuário/setor e a senha.' };
  }

  try {
    const slug = usernameToSlug(rawUsername);
    const targetRef = doc(db, 'sector_accesses', slug);
    const snap = await getDoc(targetRef);
    let matchedDoc: SectorAccessDoc | null = snap.exists()
      ? (snap.data() as SectorAccessDoc)
      : null;

    if (!matchedDoc) {
      const allDocs = await fetchAllSectorAccessDocsStatic();
      const lowerInput = rawUsername.toLowerCase();
      matchedDoc =
        allDocs.find(
          (d) =>
            d.username.toLowerCase() === lowerInput ||
            d.displayName.toLowerCase() === lowerInput ||
            d.usernameSlug === slug,
        ) ?? null;
    }

    if (!matchedDoc) {
      return { ok: false, error: 'Usuário/setor ou senha inválidos.' };
    }
    if (matchedDoc.active === false) {
      return {
        ok: false,
        error: 'Este acesso está desativado. Contate Amanda Zellner (Admin Principal).',
      };
    }
    if (!matchedDoc.passwordConfigured || !matchedDoc.passwordHash) {
      return {
        ok: false,
        error:
          'Senha ainda não definida para este usuário/setor. Solicite à Administradora Principal (Amanda Zellner) no painel Acessos.',
      };
    }

    const check = await verifyPasswordWebCrypto(cleanPass, matchedDoc.passwordHash);
    if (check === 'legacy_scrypt') {
      return {
        ok: false,
        error:
          'Esta senha foi salva em formato anterior do servidor. Faça login uma vez pelo ambiente principal ou peça à Amanda Zellner para redefinir a senha no painel Acessos.',
      };
    }
    if (check !== 'valid') {
      return { ok: false, error: 'Usuário/setor ou senha inválidos.' };
    }

    const user = toSessionUser(matchedDoc);
    const token = `static_session_${randomHex(24)}`;
    activeStaticSession = { token, user };
    return { ok: true, token, user };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao autenticar no Firestore.',
    };
  }
}

export async function listSectorAccesses(authToken: string): Promise<SectorAccessRecord[]> {
  const apiRes = await tryApiJson<{
    accesses?: SectorAccessRecord[];
    error?: string;
  }>('/api/admin/accesses', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${authToken}`,
      Accept: 'application/json',
    },
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok || !Array.isArray(apiRes.data.accesses)) {
      throw new Error(apiRes.data.error || 'Não foi possível carregar os acessos cadastrados.');
    }
    return apiRes.data.accesses;
  }

  requireStaticPrimaryAdmin(authToken);
  const docs = await ensureDefaultRosterSeededStatic();
  return docs.map(toAdminRecord);
}

export async function seedDefaultSectorAccesses(authToken: string): Promise<SectorAccessRecord[]> {
  const apiRes = await tryApiJson<{
    accesses?: SectorAccessRecord[];
    error?: string;
  }>('/api/admin/accesses/seed', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken}`,
    },
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok || !Array.isArray(apiRes.data.accesses)) {
      throw new Error(apiRes.data.error || 'Falha ao restaurar equipe padrão.');
    }
    return apiRes.data.accesses;
  }

  requireStaticPrimaryAdmin(authToken);
  const docs = await ensureDefaultRosterSeededStatic();
  return docs.map(toAdminRecord);
}

export async function saveSectorAccess(
  authToken: string,
  payload: {
    username: string;
    displayName: string;
    role: AssignableRole;
    sector: string;
    active: boolean;
    password?: string;
  },
): Promise<SectorAccessRecord> {
  const apiRes = await tryApiJson<{
    access?: SectorAccessRecord;
    error?: string;
  }>('/api/admin/accesses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok || !apiRes.data.access) {
      throw new Error(apiRes.data.error || 'Falha ao salvar acesso no Firestore.');
    }
    return apiRes.data.access;
  }

  requireStaticPrimaryAdmin(authToken);

  const rawUsername = normalizeUsername(payload.username);
  const displayName = payload.displayName.trim().slice(0, 120);
  const role = payload.role;
  const sector = payload.sector.trim().slice(0, 64);
  const password = payload.password?.trim() || '';

  if (!rawUsername || rawUsername.length < 2) {
    throw new Error('Informe um nome de usuário válido (mín. 2 caracteres).');
  }
  if (!displayName) {
    throw new Error('Informe o nome do colaborador ou setor.');
  }
  if (!VALID_ROLES.has(role)) {
    throw new Error('Perfil RBAC inválido.');
  }
  if (password && (password.length < 4 || password.length > 128)) {
    throw new Error('A senha exclusiva deve ter entre 4 e 128 caracteres.');
  }

  const slug = usernameToSlug(rawUsername);
  if (!slug || slug.length < 2) {
    throw new Error('Nome de usuário inválido.');
  }

  const docRef = doc(db, 'sector_accesses', slug);
  const snap = await getDoc(docRef);
  const isPrimary = slug === PRIMARY_ADMIN_SLUG;

  const effectiveRole: AssignableRole = isPrimary ? 'admin_pcp' : role;
  const effectiveSector = isPrimary ? 'PCP' : sector || 'PCP';
  const effectiveActive = isPrimary ? true : payload.active !== false;

  const newHash = password ? await hashPasswordWebCrypto(password) : '';

  if (snap.exists()) {
    const existing = snap.data() as SectorAccessDoc;
    const nextHash = password ? newHash : existing.passwordHash || '';
    const nextConfigured = Boolean(password || existing.passwordConfigured);

    await updateDoc(docRef, {
      username: isPrimary ? 'amanda.zellner' : rawUsername,
      displayName: isPrimary ? 'Amanda Zellner' : displayName,
      role: effectiveRole,
      sector: effectiveSector,
      active: effectiveActive,
      passwordHash: nextHash,
      passwordCipher: password ? '' : existing.passwordCipher || '',
      passwordConfigured: nextConfigured,
      updatedAt: serverTimestamp(),
    });
  } else {
    const hasPassword = Boolean(password);
    await setDoc(docRef, {
      username: rawUsername,
      usernameSlug: slug,
      displayName,
      role: effectiveRole,
      sector: effectiveSector,
      isPrimaryAdmin: isPrimary,
      active: effectiveActive,
      passwordHash: hasPassword ? newHash : '',
      passwordCipher: '',
      passwordConfigured: hasPassword,
      tenantId: TENANT_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const updatedSnap = await getDoc(docRef);
  return toAdminRecord(updatedSnap.data() as SectorAccessDoc);
}

export async function deleteSectorAccess(authToken: string, slugInput: string): Promise<void> {
  const apiRes = await tryApiJson<{ deleted?: string; error?: string }>(
    `/api/admin/accesses/${encodeURIComponent(slugInput)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    },
  );

  if (!apiRes.fallbackToStatic) {
    if (!apiRes.ok) {
      throw new Error(apiRes.data.error || 'Não foi possível excluir o acesso.');
    }
    return;
  }

  requireStaticPrimaryAdmin(authToken);
  const slug = usernameToSlug(slugInput);
  if (!slug || slug === PRIMARY_ADMIN_SLUG) {
    throw new Error(
      'Não é permitido excluir o acesso da Administradora Principal (Amanda Zellner).',
    );
  }
  await deleteDoc(doc(db, 'sector_accesses', slug));
}
