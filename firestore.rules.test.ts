/**
 * Security Rules Verification Spec for ORBIT HQ (Dirty Dozen Adversarial Suite)
 * Validates schema boundaries and invariants defined in security_spec.md against firestore.rules.
 */

export interface AdversarialTestCase {
  id: number;
  name: string;
  collection: 'directives' | 'agentMemories' | 'approvals' | 'usageRecords';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_TESTS: AdversarialTestCase[] = [
  { id: 1, name: 'Unauthenticated Read', collection: 'directives', operation: 'get', expected: 'PERMISSION_DENIED', rationale: 'isVerifiedUser() requires non-null auth.' },
  { id: 2, name: 'Unverified Email Write', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'request.auth.token.email_verified == true enforced.' },
  { id: 3, name: 'Owner Spoofing', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'isValidDirective checks incoming().ownerId == request.auth.uid.' },
  { id: 4, name: 'Shadow Field Injection', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'hasOnly() rejects undeclared ghost keys such as isAdmin.' },
  { id: 5, name: 'Cross-Tenant List', collection: 'directives', operation: 'list', expected: 'PERMISSION_DENIED', rationale: 'allow list checks existing().ownerId == request.auth.uid.' },
  { id: 6, name: 'ID Poisoning', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'isValidId() enforces regex ^[a-zA-Z0-9_\\-]+$ and <= 128 chars.' },
  { id: 7, name: 'Oversized Prompt Payload', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'data.prompt.size() <= 4000 blocks resource exhaustion.' },
  { id: 8, name: 'Timestamp Forgery', collection: 'directives', operation: 'create', expected: 'PERMISSION_DENIED', rationale: 'incoming().createdAt == request.time prevents backdating.' },
  { id: 9, name: 'Owner Reassignment', collection: 'directives', operation: 'update', expected: 'PERMISSION_DENIED', rationale: 'ownerId is excluded from affectedKeys().hasOnly() and checked immutable.' },
  { id: 10, name: 'Terminal State Tampering', collection: 'approvals', operation: 'update', expected: 'PERMISSION_DENIED', rationale: 'existing().status == "pending" locks approved/rejected records.' },
  { id: 11, name: 'Value Poisoning on Update', collection: 'directives', operation: 'update', expected: 'PERMISSION_DENIED', rationale: 'isValidDirective(incoming()) wraps every update and rejects invalid enum/bounds.' },
  { id: 12, name: 'Usage Ledger Tampering', collection: 'usageRecords', operation: 'update', expected: 'PERMISSION_DENIED', rationale: 'usageRecords enforces allow update: if false; allow delete: if false;.' },
];
