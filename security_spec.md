# ORBIT HQ Firestore Security Specification

## 1. Data Invariants
1. Every document across `/directives`, `/agentMemories`, `/approvals`, and `/usageRecords` is strictly owned by a single verified Firebase user (`ownerId == request.auth.uid`, `request.auth.token.email_verified == true`).
2. Document IDs must satisfy `^[a-zA-Z0-9_\-]+$` with length `<= 128` on single-document operations (`get`, `create`, `update`, `delete`).
3. `createdAt` and `ownerId` are immutable once written; `createdAt == request.time` on create and `updatedAt == request.time` on mutable collections.
4. Terminal states (`completed`, `rejected`, `failed` on directives; `approved`, `rejected` on approvals) are locked against further client mutation.
5. `usageRecords` and `agentMemories` are append-only (no client `update`) and bounded in field sizes to prevent resource exhaustion.
6. All `allow list` rules explicitly evaluate `resource.data.ownerId == request.auth.uid` so cross-user scraping is rejected at the rule layer.

## 2. The Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /directives/dir_01` with `auth = null`.
2. **Unverified Email Write**: `CREATE /directives/dir_01` with `email_verified = false`.
3. **Owner Spoofing**: `CREATE /directives/dir_01` where `ownerId != request.auth.uid`.
4. **Shadow Field Injection**: `CREATE /directives/dir_01` with extra field `isAdmin: true`.
5. **Cross-Tenant List**: `LIST /directives` querying another user's `ownerId`.
6. **ID Poisoning**: `CREATE /directives/<200-char-invalid-id$>` violating `isValidId()`.
7. **Oversized Payload**: `CREATE /directives/dir_01` with `prompt` > 4000 chars.
8. **Timestamp Forgery**: `CREATE /directives/dir_01` with client-supplied `createdAt != request.time`.
9. **Owner Reassignment**: `UPDATE /directives/dir_01` attempting to mutate `ownerId`.
10. **Terminal State Tampering**: `UPDATE /approvals/app_01` when `existing().status == 'approved'`.
11. **Value Poisoning on Update**: `UPDATE /directives/dir_01` setting `totalTokens: -5` or `status: 'hacked'`.
12. **Usage Ledger Tampering**: `UPDATE /usageRecords/use_01` attempting to modify historical cost metrics.
