import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import appletConfigJson from '../firebase-applet-config.json';

export const TENANT_ID = 'pcp_francobachot';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'pcp@francobachot.com.br';

interface FirebaseAppletConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

const fallbackConfig = (appletConfigJson ?? {}) as FirebaseAppletConfig;

function readEnvOrFallback(envVal: unknown, fallbackVal?: string): string {
  if (typeof envVal === 'string' && envVal.trim().length > 0) {
    return envVal.trim();
  }
  return typeof fallbackVal === 'string' ? fallbackVal.trim() : '';
}

const env = (import.meta.env ?? {}) as Record<string, unknown>;

const resolvedConfig = {
  apiKey: readEnvOrFallback(env.VITE_FIREBASE_API_KEY, fallbackConfig.apiKey),
  authDomain: readEnvOrFallback(env.VITE_FIREBASE_AUTH_DOMAIN, fallbackConfig.authDomain),
  projectId: readEnvOrFallback(env.VITE_FIREBASE_PROJECT_ID, fallbackConfig.projectId),
  storageBucket: readEnvOrFallback(env.VITE_FIREBASE_STORAGE_BUCKET, fallbackConfig.storageBucket),
  messagingSenderId: readEnvOrFallback(
    env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    fallbackConfig.messagingSenderId,
  ),
  appId: readEnvOrFallback(env.VITE_FIREBASE_APP_ID, fallbackConfig.appId),
};

const resolvedDatabaseId = readEnvOrFallback(
  env.VITE_FIREBASE_DATABASE_ID,
  fallbackConfig.firestoreDatabaseId,
);

let initError: string | null = null;
let firebaseApp: FirebaseApp | null = null;
let firestoreInstance: Firestore | null = null;
let authInstance: Auth | null = null;

try {
  if (!resolvedConfig.apiKey || !resolvedConfig.projectId || !resolvedConfig.appId) {
    throw new Error(
      'Credenciais do Firebase incompletas (apiKey, projectId ou appId ausentes no ambiente e no firebase-applet-config.json).',
    );
  }
  firebaseApp = getApps().length > 0 ? getApp() : initializeApp(resolvedConfig);
  firestoreInstance = resolvedDatabaseId
    ? getFirestore(firebaseApp, resolvedDatabaseId)
    : getFirestore(firebaseApp);
  authInstance = getAuth(firebaseApp);
} catch (err) {
  initError =
    err instanceof Error
      ? `Falha ao inicializar Firebase: ${err.message}`
      : `Falha ao inicializar Firebase: ${String(err)}`;
  console.error('[Firebase] Initialization error:', err);
}

export const firebaseInitError: string | null = initError;
export const app = firebaseApp as FirebaseApp;
export const db = firestoreInstance as Firestore;
export const auth = authInstance as Auth;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!firestoreInstance) return;
  try {
    await getDocFromServer(doc(firestoreInstance, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore client is offline.');
    }
  }
}

void testConnection();
