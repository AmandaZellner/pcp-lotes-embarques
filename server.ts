import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { initializeApp } from 'firebase/app';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TENANT_ID = 'pcp_francobachot';
const PRIMARY_ADMIN_SLUG = 'amanda_zellner';
const VALID_ROLES = new Set([
  'admin_pcp',
  'gerencia',
  'compras',
  'engenharia',
  'producao',
  'expedicao',
]);

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

interface SectorAccessDoc {
  username: string;
  usernameSlug: string;
  displayName: string;
  role: 'admin_pcp' | 'gerencia' | 'compras' | 'engenharia' | 'producao' | 'expedicao';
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

interface SessionPayload {
  uid: string;
  username: string;
  usernameSlug: string;
  displayName: string;
  role: SectorAccessDoc['role'];
  sector: string;
  isPrimaryAdmin: boolean;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  session?: SessionPayload;
}

const DEFAULT_ROSTER: Array<{
  username: string;
  displayName: string;
  role: SectorAccessDoc['role'];
  sector: string;
  isPrimaryAdmin: boolean;
}> = [
  {
    username: 'amanda.zellner',
    displayName: 'Amanda Zellner',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: true,
  },
  {
    username: 'andrieli.pcp',
    displayName: 'Andrieli',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: false,
  },
  {
    username: 'luis.pcp',
    displayName: 'Luis Gabriel',
    role: 'admin_pcp',
    sector: 'PCP',
    isPrimaryAdmin: false,
  },
  {
    username: 'josue',
    displayName: 'Josué',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
  },
  {
    username: 'anderson.fabrica',
    displayName: 'Anderson Gomes',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
  },
  {
    username: 'anamaria',
    displayName: 'Ana Maria',
    role: 'gerencia',
    sector: 'Gerência',
    isPrimaryAdmin: false,
  },
  {
    username: 'lider.tampos',
    displayName: 'Setor de Tampos',
    role: 'producao',
    sector: 'Tampos',
    isPrimaryAdmin: false,
  },
];

// Load Firebase client config without JSON import assertion issues across Node 22 / tsx
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8'),
) as FirebaseAppletConfig;

const firebaseApp = initializeApp(firebaseConfig, 'pcp_server_client');
const db = firebaseConfig.firestoreDatabaseId
  ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
  : getFirestore(firebaseApp);

// Session signing & password preview encryption secrets (never hardcoded)
const IN_MEMORY_FALLBACK_SECRET = crypto.randomBytes(32);

function getSigningSecretBuffer(): Buffer {
  const configured =
    process.env.PCP_SESSION_SECRET?.trim() || process.env.PCP_ADMIN_PASSWORD?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(`pcp-signing:${configured}`).digest();
  }
  return IN_MEMORY_FALLBACK_SECRET;
}

function getCipherKeyBuffer(): Buffer {
  const configured =
    process.env.PCP_SESSION_SECRET?.trim() || process.env.PCP_ADMIN_PASSWORD?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(`pcp-cipher:${configured}`).digest();
  }
  return crypto.createHash('sha256').update(IN_MEMORY_FALLBACK_SECRET).digest();
}

function getEnvAdminPassword(): string {
  const raw = process.env.PCP_ADMIN_PASSWORD;
  return typeof raw === 'string' ? raw.trim() : '';
}

function usernameToSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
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

function safeStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function timingSafeEqualsText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) {
    // Compare dummy buffers to keep timing flat
    crypto.timingSafeEqual(Buffer.alloc(32), Buffer.alloc(32));
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

const PBKDF2_ITERATIONS = 100000;

function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .pbkdf2Sync(plain, salt, PBKDF2_ITERATIONS, 32, 'sha256')
    .toString('hex');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${derived}`;
}

function verifyPassword(plain: string, storedHash: string): boolean {
  if (!storedHash) return false;

  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const salt = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || !salt || !expectedHex) {
      return false;
    }
    try {
      const derived = crypto.pbkdf2Sync(plain, salt, iterations, 32, 'sha256');
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const salt = parts[1];
    const expectedHex = parts[2];
    if (!salt || !expectedHex) return false;
    try {
      const derived = crypto.scryptSync(plain, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  return false;
}

function encryptPasswordPreview(plain: string): string {
  const key = getCipherKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `gcm$${iv.toString('hex')}$${tag.toString('hex')}$${encrypted.toString('hex')}`;
}

function decryptPasswordPreview(storedCipher: string): string | null {
  if (!storedCipher || !storedCipher.startsWith('gcm$')) return null;
  const parts = storedCipher.split('$');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const encrypted = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getCipherKeyBuffer(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf-8');
  } catch {
    return null;
  }
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecretBuffer())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecretBuffer())
    .update(encoded)
    .digest('base64url');
  if (!timingSafeEqualsText(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (!parsed.usernameSlug || !parsed.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Simple in-memory login rate limiter (per IP + username)
const failedAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILED_ATTEMPTS = 15;
const RATE_WINDOW_MS = 5 * 60 * 1000;

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry) return false;
  if (now > entry.resetAt) {
    failedAttempts.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    failedAttempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedAttempts(key: string): void {
  failedAttempts.delete(key);
}

// Firestore Helpers for sector_accesses
async function fetchAllSectorAccessDocs(): Promise<SectorAccessDoc[]> {
  const q = query(collection(db, 'sector_accesses'), where('tenantId', '==', TENANT_ID));
  const snap = await getDocs(q);
  const docs = snap.docs.map((d) => d.data() as SectorAccessDoc);
  return sortAccessDocs(docs);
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

async function ensureDefaultRosterSeeded(options?: {
  amandaHash?: string;
  amandaCipher?: string;
}): Promise<SectorAccessDoc[]> {
  const existing = await fetchAllSectorAccessDocs();
  const bySlug = new Map(existing.map((d) => [d.usernameSlug, d]));

  for (const item of DEFAULT_ROSTER) {
    const slug = usernameToSlug(item.username);
    if (bySlug.has(slug)) continue;

    const isAmanda = slug === PRIMARY_ADMIN_SLUG;
    const hasInitialHash = isAmanda && Boolean(options?.amandaHash);

    await setDoc(doc(db, 'sector_accesses', slug), {
      username: item.username,
      usernameSlug: slug,
      displayName: item.displayName,
      role: item.role,
      sector: item.sector,
      isPrimaryAdmin: item.isPrimaryAdmin,
      active: true,
      passwordHash: hasInitialHash ? options!.amandaHash! : '',
      passwordCipher: hasInitialHash ? options!.amandaCipher ?? '' : '',
      passwordConfigured: hasInitialHash,
      tenantId: TENANT_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  return fetchAllSectorAccessDocs();
}

function toPublicUser(docData: SectorAccessDoc) {
  const envAdminSet = Boolean(getEnvAdminPassword());
  return {
    id: docData.usernameSlug,
    username: docData.username,
    displayName: docData.displayName,
    role: docData.role,
    sector: docData.sector,
    isPrimaryAdmin: Boolean(docData.isPrimaryAdmin),
    active: docData.active !== false,
    passwordConfigured: Boolean(
      docData.passwordConfigured ||
        (docData.usernameSlug === PRIMARY_ADMIN_SLUG && envAdminSet),
    ),
  };
}

function toAdminAccessRecord(docData: SectorAccessDoc) {
  const pub = toPublicUser(docData);
  const decrypted = decryptPasswordPreview(docData.passwordCipher);
  const updatedDate =
    docData.updatedAt && typeof docData.updatedAt.toDate === 'function'
      ? docData.updatedAt.toDate().toISOString()
      : null;
  return {
    ...pub,
    passwordPreview: decrypted,
    updatedAt: updatedDate,
  };
}

function toSessionUser(docData: SectorAccessDoc) {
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

// Express Auth Middlewares
function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login novamente.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
    return;
  }
  req.session = payload;
  next();
}

function requirePrimaryAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.session?.isPrimaryAdmin) {
    res.status(403).json({
      error: 'Acesso restrito exclusivamente à Administradora Principal (Amanda Zellner).',
    });
    return;
  }
  next();
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // 1. Bootstrap status + non-sensitive user/sector list for login selector
  app.get('/api/auth/bootstrap-status', async (_req: Request, res: Response) => {
    try {
      const docs = await fetchAllSectorAccessDocs();
      const amandaDoc = docs.find((d) => d.usernameSlug === PRIMARY_ADMIN_SLUG);
      const envAdminPass = getEnvAdminPassword();
      const amandaHasPassword = Boolean(
        envAdminPass || (amandaDoc && amandaDoc.passwordConfigured && amandaDoc.passwordHash),
      );

      const publicUsers =
        docs.length > 0
          ? docs.filter((d) => d.active !== false).map(toPublicUser)
          : DEFAULT_ROSTER.map((d) => ({
              id: usernameToSlug(d.username),
              username: d.username,
              displayName: d.displayName,
              role: d.role,
              sector: d.sector,
              isPrimaryAdmin: d.isPrimaryAdmin,
              active: true,
              passwordConfigured: d.isPrimaryAdmin && Boolean(envAdminPass),
            }));

      res.json({
        needsAdminSetup: !amandaHasPassword,
        users: publicUsers,
      });
    } catch (err) {
      console.error('[Auth] bootstrap-status error:', err);
      res.status(500).json({
        error: 'Não foi possível consultar os acessos cadastrados no Firestore.',
      });
    }
  });

  // 2. One-time first-run setup for Primary Admin (Amanda Zellner) when no password exists yet
  app.post('/api/auth/setup-admin', async (req: Request, res: Response) => {
    try {
      if (getEnvAdminPassword()) {
        res.status(409).json({
          error: 'A senha da Administradora Principal já está configurada no servidor.',
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({
          error: 'Defina uma senha com pelo menos 6 caracteres para Amanda Zellner.',
        });
        return;
      }

      const amandaRef = doc(db, 'sector_accesses', PRIMARY_ADMIN_SLUG);
      const amandaSnap = await getDoc(amandaRef);
      if (amandaSnap.exists()) {
        const existing = amandaSnap.data() as SectorAccessDoc;
        if (existing.passwordConfigured && existing.passwordHash) {
          res.status(409).json({
            error: 'A senha de Amanda Zellner já foi configurada. Use a tela de login.',
          });
          return;
        }
      }

      const passwordHash = hashPassword(password);
      const passwordCipher = encryptPasswordPreview(password);

      if (amandaSnap.exists()) {
        await updateDoc(amandaRef, {
          passwordHash,
          passwordCipher,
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
          passwordCipher,
          passwordConfigured: true,
          tenantId: TENANT_ID,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Seed the remaining pre-registered team & Tampos sector rows
      await ensureDefaultRosterSeeded({ amandaHash: passwordHash, amandaCipher: passwordCipher });

      const userPayload = {
        uid: `user_${PRIMARY_ADMIN_SLUG}`,
        username: 'amanda.zellner',
        usernameSlug: PRIMARY_ADMIN_SLUG,
        displayName: 'Amanda Zellner',
        role: 'admin_pcp' as const,
        sector: 'PCP',
        isPrimaryAdmin: true,
      };

      const token = signSessionToken(userPayload);
      res.status(201).json({ token, user: userPayload });
    } catch (err) {
      console.error('[Auth] setup-admin error:', err);
      res.status(500).json({
        error: 'Falha ao salvar a senha inicial da Administradora Principal.',
      });
    }
  });

  // 3. Username/Sector + Password Login
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

      if (!rawUsername || !password) {
        res.status(400).json({ error: 'Informe o usuário/setor e a senha.' });
        return;
      }

      const slug = usernameToSlug(rawUsername);
      const rateKey = `${req.ip || 'unknown'}:${slug}`;
      if (isRateLimited(rateKey)) {
        res.status(429).json({
          error: 'Muitas tentativas incorretas. Aguarde alguns minutos e tente novamente.',
        });
        return;
      }

      const envAdminPass = getEnvAdminPassword();
      const targetRef = doc(db, 'sector_accesses', slug);
      let snap = await getDoc(targetRef);

      // Allow matching by displayName if user typed "Amanda Zellner" or "Setor de Tampos"
      let matchedDoc: SectorAccessDoc | null = snap.exists()
        ? (snap.data() as SectorAccessDoc)
        : null;

      if (!matchedDoc) {
        const allDocs = await fetchAllSectorAccessDocs();
        const lowerInput = rawUsername.toLowerCase();
        matchedDoc =
          allDocs.find(
            (d) =>
              d.username.toLowerCase() === lowerInput ||
              d.displayName.toLowerCase() === lowerInput ||
              d.usernameSlug === slug,
          ) ?? null;
      }

      // Env override for Amanda Zellner (works even before Firestore roster is seeded)
      if (
        (slug === PRIMARY_ADMIN_SLUG || matchedDoc?.usernameSlug === PRIMARY_ADMIN_SLUG) &&
        envAdminPass &&
        timingSafeEqualsText(password, envAdminPass)
      ) {
        clearFailedAttempts(rateKey);
        const seeded = await ensureDefaultRosterSeeded();
        const amandaDoc = seeded.find((d) => d.usernameSlug === PRIMARY_ADMIN_SLUG);
        const userPayload = amandaDoc
          ? toSessionUser(amandaDoc)
          : {
              uid: `user_${PRIMARY_ADMIN_SLUG}`,
              username: 'amanda.zellner',
              usernameSlug: PRIMARY_ADMIN_SLUG,
              displayName: 'Amanda Zellner',
              role: 'admin_pcp' as const,
              sector: 'PCP',
              isPrimaryAdmin: true,
            };
        const token = signSessionToken(userPayload);
        res.json({ token, user: userPayload });
        return;
      }

      if (!matchedDoc) {
        recordFailedAttempt(rateKey);
        res.status(401).json({ error: 'Usuário/setor ou senha inválidos.' });
        return;
      }

      if (matchedDoc.active === false) {
        res.status(403).json({
          error: 'Este acesso está desativado. Contate Amanda Zellner (Admin Principal).',
        });
        return;
      }

      if (!matchedDoc.passwordConfigured || !matchedDoc.passwordHash) {
        res.status(401).json({
          error:
            'Senha ainda não definida para este usuário/setor. Solicite à Administradora Principal (Amanda Zellner) no painel Acessos.',
        });
        return;
      }

      if (!verifyPassword(password, matchedDoc.passwordHash)) {
        recordFailedAttempt(rateKey);
        res.status(401).json({ error: 'Usuário/setor ou senha inválidos.' });
        return;
      }

      // Transparently upgrade legacy scrypt hashes to PBKDF2-SHA256 for GitHub Pages compatibility
      if (matchedDoc.passwordHash.startsWith('scrypt$')) {
        try {
          await updateDoc(doc(db, 'sector_accesses', matchedDoc.usernameSlug), {
            passwordHash: hashPassword(password),
            updatedAt: serverTimestamp(),
          });
        } catch (upgradeErr) {
          console.warn('[Auth] Non-blocking hash upgrade warning:', upgradeErr);
        }
      }

      clearFailedAttempts(rateKey);
      const userPayload = toSessionUser(matchedDoc);
      const token = signSessionToken(userPayload);
      res.json({ token, user: userPayload });
    } catch (err) {
      console.error('[Auth] login error:', err);
      res.status(500).json({ error: 'Falha ao autenticar no sistema PCP.' });
    }
  });

  // 4. Verify current Bearer session
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.session });
  });

  // 5. Exclusive Amanda Zellner Password & Sector Access Management API
  app.get(
    '/api/admin/accesses',
    requireAuth,
    requirePrimaryAdmin,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const docs = await ensureDefaultRosterSeeded();
        res.json({
          accesses: docs.map(toAdminAccessRecord),
        });
      } catch (err) {
        console.error('[Admin Accesses] list error:', err);
        res.status(500).json({ error: 'Falha ao carregar lista de acessos por setor.' });
      }
    },
  );

  app.post(
    '/api/admin/accesses/seed',
    requireAuth,
    requirePrimaryAdmin,
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const docs = await ensureDefaultRosterSeeded();
        res.json({
          accesses: docs.map(toAdminAccessRecord),
        });
      } catch (err) {
        console.error('[Admin Accesses] seed error:', err);
        res.status(500).json({ error: 'Falha ao restaurar equipe padrão.' });
      }
    },
  );

  app.post(
    '/api/admin/accesses',
    requireAuth,
    requirePrimaryAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const rawUsername = normalizeUsername(safeStr(req.body?.username, 64));
        const displayName = safeStr(req.body?.displayName, 120);
        const role = safeStr(req.body?.role, 32) as SectorAccessDoc['role'];
        const sector = safeStr(req.body?.sector, 64);
        const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
        const active = req.body?.active !== false;

        if (!rawUsername || rawUsername.length < 2) {
          res.status(400).json({ error: 'Informe um nome de usuário válido (mín. 2 caracteres).' });
          return;
        }
        if (!displayName) {
          res.status(400).json({ error: 'Informe o nome do colaborador ou setor.' });
          return;
        }
        if (!VALID_ROLES.has(role)) {
          res.status(400).json({ error: 'Perfil RBAC inválido.' });
          return;
        }

        const slug = usernameToSlug(rawUsername);
        if (!slug || slug.length < 2) {
          res.status(400).json({ error: 'Nome de usuário inválido.' });
          return;
        }

        if (password && (password.length < 4 || password.length > 128)) {
          res.status(400).json({
            error: 'A senha exclusiva deve ter entre 4 e 128 caracteres.',
          });
          return;
        }

        const docRef = doc(db, 'sector_accesses', slug);
        const snap = await getDoc(docRef);
        const isPrimary = slug === PRIMARY_ADMIN_SLUG;

        const effectiveRole: SectorAccessDoc['role'] = isPrimary ? 'admin_pcp' : role;
        const effectiveSector = isPrimary ? 'PCP' : sector || 'PCP';
        const effectiveActive = isPrimary ? true : active;

        if (snap.exists()) {
          const existing = snap.data() as SectorAccessDoc;
          const nextHash = password ? hashPassword(password) : existing.passwordHash || '';
          const nextCipher = password
            ? encryptPasswordPreview(password)
            : existing.passwordCipher || '';
          const nextConfigured = Boolean(password || existing.passwordConfigured);

          await updateDoc(docRef, {
            username: isPrimary ? 'amanda.zellner' : rawUsername,
            displayName: isPrimary ? 'Amanda Zellner' : displayName,
            role: effectiveRole,
            sector: effectiveSector,
            active: effectiveActive,
            passwordHash: nextHash,
            passwordCipher: nextCipher,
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
            passwordHash: hasPassword ? hashPassword(password) : '',
            passwordCipher: hasPassword ? encryptPasswordPreview(password) : '',
            passwordConfigured: hasPassword,
            tenantId: TENANT_ID,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const updatedSnap = await getDoc(docRef);
        const saved = updatedSnap.data() as SectorAccessDoc;
        res.json({ access: toAdminAccessRecord(saved) });
      } catch (err) {
        console.error('[Admin Accesses] save error:', err);
        res.status(500).json({ error: 'Falha ao salvar acesso e senha no Firestore.' });
      }
    },
  );

  app.delete(
    '/api/admin/accesses/:slug',
    requireAuth,
    requirePrimaryAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const slug = usernameToSlug(String(req.params.slug || ''));
        if (!slug) {
          res.status(400).json({ error: 'Identificador de acesso inválido.' });
          return;
        }
        if (slug === PRIMARY_ADMIN_SLUG) {
          res.status(400).json({
            error: 'Não é permitido excluir o acesso da Administradora Principal (Amanda Zellner).',
          });
          return;
        }

        const docRef = doc(db, 'sector_accesses', slug);
        const snap = await getDoc(docRef);
        if (!snap.exists()) {
          res.status(404).json({ error: 'Acesso não encontrado.' });
          return;
        }

        const data = snap.data() as SectorAccessDoc;
        if (data.isPrimaryAdmin) {
          res.status(400).json({
            error: 'Não é permitido excluir o acesso da Administradora Principal.',
          });
          return;
        }

        await deleteDoc(docRef);
        res.json({ deleted: slug });
      } catch (err) {
        console.error('[Admin Accesses] delete error:', err);
        res.status(500).json({ error: 'Falha ao excluir acesso no Firestore.' });
      }
    },
  );

  // Vite dev middleware or production static assets
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[PCP Server] Running on http://0.0.0.0:${PORT}`);
  });
}

void createServer();
