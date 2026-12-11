import type {
  ApprovalItem,
  CustomProviderRecord,
  DirectiveRecord,
  EmployeeChatMessage,
  EmployeeRecord,
  ExecutiveMember,
  GovernancePolicy,
  KnowledgeArtifact,
  MeetingSession,
  ScheduledWorkflow,
  ToolExecutionRecord,
  UsageLedgerEntry,
} from '../src/shared/types.ts';

export interface PersistedOrbitState {
  employees?: Array<Pick<EmployeeRecord, 'id' | 'modelProvider' | 'modelId' | 'memory' | 'taskHistory'>>;
  directives?: DirectiveRecord[];
  approvals?: ApprovalItem[];
  meetings?: MeetingSession[];
  workflows?: ScheduledWorkflow[];
  knowledgeArtifacts?: KnowledgeArtifact[];
  usageLedger?: UsageLedgerEntry[];
  toolExecutions?: ToolExecutionRecord[];
  agentChats?: Record<string, EmployeeChatMessage[]>;
  governance?: GovernancePolicy;
  executiveMembers?: ExecutiveMember[];
  customProviders?: CustomProviderRecord[];
  extraBuiltInModels?: Record<string, string[]>;
  runtimeSecrets?: Record<string, string>;
}

/**
 * Runtime-agnostic persistence contract for ORBIT HQ state snapshots.
 */
export interface OrbitStateStore {
  loadState(): PersistedOrbitState;
  saveStateImmediate(state: PersistedOrbitState): void;
  scheduleSave(getState: () => PersistedOrbitState, delayMs?: number): void;
  close(): void;
}

/**
 * Lightweight in-memory store fallback when durable disk/DO storage is absent.
 */
export class InMemoryOrbitStore implements OrbitStateStore {
  private snapshot: PersistedOrbitState = {};

  public loadState(): PersistedOrbitState {
    return this.snapshot;
  }

  public saveStateImmediate(state: PersistedOrbitState): void {
    this.snapshot = state;
  }

  public scheduleSave(getState: () => PersistedOrbitState): void {
    this.snapshot = getState();
  }

  public close(): void {
    // Nothing to release for in-memory fallback
  }
}
