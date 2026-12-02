# PCP Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Identity & Verification**: Every read and write requires an authenticated user with `request.auth.token.email_verified == true`.
2. **No Self-Assigned Privileges**: Users creating their own `user_profiles/{uid}` document can only assign `role: 'visualizacao'` unless they match the bootstrapped admin email (`pcp@francobachot.com.br`) or an Admin-created `role_directory/{emailSlug}` entry. Users can never mutate their own `role` or write to `admins/{uid}` unless authorized.
3. **Strict PII Isolation**: Emails are isolated inside `user_private/{uid}` (readable/writable only by owner or Admin PCP) and `role_directory/{entryId}` (readable only by Admin PCP or the single verified user matching `entryId`).
4. **Tiered Operational Updates**:
   - `production_batches` and `factory_calendar`: Writable exclusively by Admin PCP (`isAdmin()`). Terminal status `encerrado` on `production_batches` blocks non-admin mutation (and all writes are already Admin-only).
   - `batch_items`: Created and deleted exclusively by Admin PCP (via Excel/CSV import or item management). Sectoral updates are strictly allowlisted via `affectedKeys().hasOnly(...)`:
     - `compras`: can only update `specialStatus`, `purchaseNotes`, `updatedBy`, `updatedAt`.
     - `engenharia`: can only update `specialStatus`, `engineeringNotes`, `updatedBy`, `updatedAt`.
     - `producao`: can only update `productionStatus`, `specialStatus`, `updatedBy`, `updatedAt`.
     - `expedicao`: can only update `shippingStatus`, `shippingNotes`, `uf`, `nomeEstado`, `updatedBy`, `updatedAt`.
     - `gerencia` & `visualizacao`: strictly read-only.
5. **Immutable & Server-Enforced Timestamps**: `createdAt` and `createdBy` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
6. **Path & Size Hardening**: Every document ID matches `^[a-zA-Z0-9_\-]+$` with length `<= 128`. Every string field has explicit `.size()` constraints and `badges` array is strictly bounded (`<= 10` items).
7. **Secure List Queries**: No `get()` or `exists()` calls inside `allow list`; all list rules explicitly constrain `resource.data.tenantId == 'pcp_francobachot'` (or `resource.data.uid == request.auth.uid` for user-scoped collections).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Shadow Field Injection on Batch Create**: Creating `production_batches/27_0099` with an extra ghost key `isApproved: true`. -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Role Escalation**: Non-admin user creating `user_profiles/{uid}` with `role: "admin_pcp"` without a `role_directory` match. -> `PERMISSION_DENIED`.
3. **Unverified Admin Email Spoof**: Request with `email: "pcp@francobachot.com.br"` and `email_verified: false`. -> `PERMISSION_DENIED`.
4. **PII Cross-User Read**: Authenticated non-admin user attempting `get` on `user_private/{otherUid}`. -> `PERMISSION_DENIED`.
5. **Sectoral Over-Privilege (Compras modifying price/quantity)**: User with `role: "compras"` attempting to update `valorTotalItem` or `quantidade` on `batch_items/{id}`. -> `PERMISSION_DENIED`.
6. **Gerência Write Attempt**: User with `role: "gerencia"` attempting to update `specialStatus` on `batch_items/{id}`. -> `PERMISSION_DENIED`.
7. **Value Poisoning on Allowlisted Sector Field**: User with `role: "engenharia"` updating `engineeringNotes` with a 2,000-character string or boolean. -> `PERMISSION_DENIED`.
8. **Client-Forged Timestamp**: Admin creating a batch with `createdAt` set to a past client timestamp instead of `serverTimestamp()`. -> `PERMISSION_DENIED`.
9. **Immutable `createdBy` Tampering**: Updating a `batch_items` doc while changing `createdBy` to another UID. -> `PERMISSION_DENIED`.
10. **Path ID Poisoning**: Creating a document at `production_batches/` with a 200-char ID or invalid characters (`27/0001`). -> `PERMISSION_DENIED`.
11. **Unbounded Array Injection**: Creating `batch_items/{id}` with 25 entries in `badges` or non-string first element. -> `PERMISSION_DENIED`.
12. **Terminal Shipping Lock Bypass**: Sector user `expedicao` attempting to modify an item whose `shippingStatus` is already `'embarcado'` (terminal state locked for non-admins). -> `PERMISSION_DENIED`.
