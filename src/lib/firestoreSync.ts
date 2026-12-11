import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import type {
  AgentMemoryEntry,
  ApprovalItem,
  DirectiveRecord,
  ScheduledWorkflow,
  UsageLedgerEntry,
} from '../shared/types.ts';

function sanitizeId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean.length > 0 ? clean : 'rec_default';
}

const knownCreatedDirectives = new Set<string>();
const knownCreatedWorkflows = new Set<string>();
const knownCreatedApprovals = new Set<string>();

export async function persistDirectiveToFirestore(directive: DirectiveRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = sanitizeId(directive.id);
  const path = `directives/${docId}`;
  const docRef = doc(db, 'directives', docId);
  try {
    let exists = knownCreatedDirectives.has(docId);
    if (!exists) {
      try {
        const snap = await getDoc(docRef);
        exists = snap.exists();
        if (exists) knownCreatedDirectives.add(docId);
      } catch {
        exists = false;
      }
    }

    if (!exists) {
      await setDoc(docRef, {
        ownerId: user.uid,
        title: (directive.title || 'Executive Directive').slice(0, 200),
        prompt: (directive.prompt || 'Executive directive').slice(0, 4000),
        status: directive.status,
        provider: (directive.provider || 'gemini').slice(0, 40),
        model: (directive.model || 'gemini-4-hydrogen').slice(0, 80),
        ceoSummary: (directive.finalSynthesis || directive.ceoBrief || '').slice(0, 12000),
        departmentsInvolved: directive.departmentsInvolved.slice(0, 8),
        totalTokens: Math.max(0, Math.min(10_000_000, Math.round(directive.totalTokens))),
        estimatedCostUsd: Math.max(0, Math.min(10_000, Number(directive.estimatedCostUsd.toFixed(6)))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCreatedDirectives.add(docId);
    } else {
      await updateDoc(docRef, {
        status: directive.status,
        ceoSummary: (directive.finalSynthesis || directive.ceoBrief || '').slice(0, 12000),
        departmentsInvolved: directive.departmentsInvolved.slice(0, 8),
        totalTokens: Math.max(0, Math.min(10_000_000, Math.round(directive.totalTokens))),
        estimatedCostUsd: Math.max(0, Math.min(10_000, Number(directive.estimatedCostUsd.toFixed(6)))),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistUsageToFirestore(usage: UsageLedgerEntry): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = sanitizeId(usage.id);
  const path = `usageRecords/${docId}`;
  try {
    await setDoc(doc(db, 'usageRecords', docId), {
      ownerId: user.uid,
      directiveId: sanitizeId(usage.directiveId),
      employeeId: sanitizeId(usage.employeeId).slice(0, 64),
      departmentId: sanitizeId(usage.departmentId).slice(0, 32),
      provider: usage.provider.slice(0, 40),
      model: usage.model.slice(0, 80),
      promptTokens: Math.max(0, Math.min(2_000_000, Math.round(usage.promptTokens))),
      completionTokens: Math.max(0, Math.min(2_000_000, Math.round(usage.completionTokens))),
      totalTokens: Math.max(0, Math.min(4_000_000, Math.round(usage.totalTokens))),
      estimatedCostUsd: Math.max(0, Math.min(500, Number(usage.estimatedCostUsd.toFixed(6)))),
      latencyMs: Math.max(0, Math.min(600_000, Math.round(usage.latencyMs))),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function persistMemoryToFirestore(memory: AgentMemoryEntry): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = sanitizeId(memory.id);
  const path = `agentMemories/${docId}`;
  try {
    await setDoc(doc(db, 'agentMemories', docId), {
      ownerId: user.uid,
      employeeId: sanitizeId(memory.employeeId).slice(0, 64),
      directiveId: sanitizeId(memory.directiveId),
      summary: (memory.summary || 'Episodic memory').slice(0, 2000),
      category: memory.category,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteMemoryFromFirestore(memoryId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const docId = sanitizeId(memoryId);
  const path = `agentMemories/${docId}`;
  try {
    await deleteDoc(doc(db, 'agentMemories', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function persistApprovalToFirestore(approval: ApprovalItem): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = sanitizeId(approval.id);
  const path = `approvals/${docId}`;
  const docRef = doc(db, 'approvals', docId);
  try {
    let exists = knownCreatedApprovals.has(docId);
    if (!exists) {
      try {
        const snap = await getDoc(docRef);
        exists = snap.exists();
        if (exists) knownCreatedApprovals.add(docId);
      } catch {
        exists = false;
      }
    }

    if (!exists) {
      if (approval.status !== 'pending') {
        // Cannot create a non-pending approval under Firestore rules (requires pending on create)
        return;
      }
      await setDoc(docRef, {
        ownerId: user.uid,
        directiveId: sanitizeId(approval.directiveId),
        requestedByEmployeeId: sanitizeId(approval.requestedByEmployeeId).slice(0, 64),
        actionTitle: approval.actionTitle.slice(0, 200),
        rationale: approval.rationale.slice(0, 2000),
        riskLevel: approval.riskLevel,
        status: 'pending',
        decisionNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCreatedApprovals.add(docId);
    } else if (approval.status !== 'pending') {
      await updateDoc(docRef, {
        status: approval.status,
        decisionNote: (approval.decisionNote || '').slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistWorkflowToFirestore(workflow: ScheduledWorkflow): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = sanitizeId(workflow.id);
  const path = `scheduledWorkflows/${docId}`;
  const docRef = doc(db, 'scheduledWorkflows', docId);
  try {
    let exists = knownCreatedWorkflows.has(docId);
    if (!exists) {
      try {
        const snap = await getDoc(docRef);
        exists = snap.exists();
        if (exists) knownCreatedWorkflows.add(docId);
      } catch {
        exists = false;
      }
    }

    if (!exists) {
      await setDoc(docRef, {
        ownerId: user.uid,
        name: workflow.name.slice(0, 140),
        prompt: workflow.prompt.slice(0, 4000),
        cadence: workflow.cadence,
        provider: workflow.provider.slice(0, 40),
        model: workflow.model.slice(0, 80),
        requireApprovalGate: workflow.requireApprovalGate,
        enabled: workflow.enabled,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCreatedWorkflows.add(docId);
    } else {
      await updateDoc(docRef, {
        enabled: workflow.enabled,
        cadence: workflow.cadence,
        requireApprovalGate: workflow.requireApprovalGate,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWorkflowFromFirestore(workflowId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const docId = sanitizeId(workflowId);
  const path = `scheduledWorkflows/${docId}`;
  try {
    await deleteDoc(doc(db, 'scheduledWorkflows', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface SavedCloudHistory {
  directivesCount: number;
  totalCloudTokens: number;
  totalCloudCostUsd: number;
  recentDirectives: Array<{
    id: string;
    title: string;
    status: string;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
}

export async function loadCloudHistorySummary(): Promise<SavedCloudHistory | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  try {
    const dirQ = query(
      collection(db, 'directives'),
      where('ownerId', '==', user.uid),
      limit(50)
    );
    const snap = await getDocs(dirQ);
    let totalCloudTokens = 0;
    let totalCloudCostUsd = 0;
    const rows = snap.docs.map((d) => {
      const data = d.data() as {
        title?: string;
        status?: string;
        totalTokens?: number;
        estimatedCostUsd?: number;
        createdAt?: Timestamp | null;
      };
      totalCloudTokens += data.totalTokens ?? 0;
      totalCloudCostUsd += data.estimatedCostUsd ?? 0;
      const createdMs =
        data.createdAt && typeof data.createdAt.toMillis === 'function'
          ? data.createdAt.toMillis()
          : 0;
      return {
        id: d.id,
        title: data.title ?? 'Directive',
        status: data.status ?? 'completed',
        totalTokens: data.totalTokens ?? 0,
        estimatedCostUsd: data.estimatedCostUsd ?? 0,
        createdMs,
      };
    });
    rows.sort((a, b) => b.createdMs - a.createdMs);
    const recentDirectives = rows.slice(0, 25).map(({ createdMs: _createdMs, ...rest }) => rest);
    return {
      directivesCount: snap.size,
      totalCloudTokens,
      totalCloudCostUsd,
      recentDirectives,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'directives');
  }
}
