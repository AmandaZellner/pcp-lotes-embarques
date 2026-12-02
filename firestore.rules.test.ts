/**
 * Firestore Security Rules Verification Suite — Dirty Dozen Adversarial Payloads
 * Intended for execution with @firebase/rules-unit-testing against the Firestore Emulator.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  docId: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  auth: {
    uid: string;
    email: string;
    email_verified: boolean;
    role?: string;
  };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Shadow Field Injection on ProductionBatch Create',
    collection: 'production_batches',
    docId: '27_0099',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'pcp@francobachot.com.br', email_verified: true },
    payload: {
      batchCode: '27/0099',
      exercise: 2027,
      salesStartDate: '2027-01-01',
      salesEndDate: '2027-01-05',
      pcpScheduleDate: '2027-01-07',
      collectiveVacationDays: 0,
      weeklyPieceGoal: 3000,
      weeklyUpGoal: 4200,
      baseWeeklyHours: 42,
      line1LeadDays: 62,
      line2ExtraDays: 7,
      notes: '',
      status: 'planejado',
      tenantId: 'pcp_francobachot',
      createdBy: 'admin_1',
      updatedBy: 'admin_1',
      isGhostAdminFlag: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-Assigned Admin Role Escalation',
    collection: 'user_profiles',
    docId: 'attacker_uid',
    operation: 'create',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      displayName: 'Attacker',
      role: 'admin_pcp',
      sector: 'PCP',
      active: true,
      tenantId: 'pcp_francobachot',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Admin Email Spoof',
    collection: 'production_batches',
    docId: '27_0001',
    operation: 'delete',
    auth: { uid: 'spoof_uid', email: 'pcp@francobachot.com.br', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII Cross-User Read on user_private',
    collection: 'user_private',
    docId: 'victim_uid',
    operation: 'get',
    auth: { uid: 'other_uid', email: 'compras@francobachot.com.br', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Compras Role Mutating Restricted Fields (valorTotalItem)',
    collection: 'batch_items',
    docId: 'ISN_10001',
    operation: 'update',
    auth: { uid: 'compras_uid', email: 'compras@francobachot.com.br', email_verified: true, role: 'compras' },
    payload: {
      valorTotalItem: 0,
      updatedBy: 'compras_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Gerência Read-Only Role Attempting Write',
    collection: 'batch_items',
    docId: 'ISN_10001',
    operation: 'update',
    auth: { uid: 'gerencia_uid', email: 'anderson@francobachot.com.br', email_verified: true, role: 'gerencia' },
    payload: {
      specialStatus: 'liberado_producao',
      updatedBy: 'gerencia_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Value Poisoning on Allowlisted engineeringNotes (Over-length String)',
    collection: 'batch_items',
    docId: 'ISN_10001',
    operation: 'update',
    auth: { uid: 'eng_uid', email: 'engenharia@francobachot.com.br', email_verified: true, role: 'engenharia' },
    payload: {
      engineeringNotes: 'X'.repeat(1200),
      updatedBy: 'eng_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-Forged Timestamp Bypass',
    collection: 'factory_calendar',
    docId: 'holiday_2027_04_21',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'pcp@francobachot.com.br', email_verified: true },
    payload: {
      date: '2027-04-21',
      endDate: '',
      type: 'feriado',
      workdayWeight: 0,
      title: 'Tiradentes',
      swappedWithDate: '',
      notes: '',
      tenantId: 'pcp_francobachot',
      createdBy: 'admin_1',
      updatedBy: 'admin_1',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable createdBy Tampering on Update',
    collection: 'batch_items',
    docId: 'ISN_10001',
    operation: 'update',
    auth: { uid: 'eng_uid', email: 'engenharia@francobachot.com.br', email_verified: true, role: 'engenharia' },
    payload: {
      createdBy: 'eng_uid',
      engineeringNotes: 'Alterado',
      updatedBy: 'eng_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Path ID Poisoning (Over-length Document ID)',
    collection: 'production_batches',
    docId: 'a'.repeat(180),
    operation: 'create',
    auth: { uid: 'admin_1', email: 'pcp@francobachot.com.br', email_verified: true },
    payload: { batchCode: '27/0001' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unbounded Array Injection in badges',
    collection: 'batch_items',
    docId: 'ISN_99999',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'pcp@francobachot.com.br', email_verified: true },
    payload: {
      badges: Array.from({ length: 15 }, (_, i) => `BADGE_${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Terminal State Lock Bypass on Shipped Item by Non-Admin',
    collection: 'batch_items',
    docId: 'ISN_SHIPPED',
    operation: 'update',
    auth: { uid: 'exp_uid', email: 'expedicao@francobachot.com.br', email_verified: true, role: 'expedicao' },
    payload: {
      shippingStatus: 'pendente',
      updatedBy: 'exp_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
];
