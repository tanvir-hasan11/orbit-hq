export type DepartmentId =
  | 'exec'
  | 'eng'
  | 'product'
  | 'ai'
  | 'growth'
  | 'sales'
  | 'finance'
  | 'ops';

export type EmployeeTier = 'ceo' | 'manager' | 'specialist';

export type AgentActivityState =
  | 'idle'
  | 'walking'
  | 'working'
  | 'meeting'
  | 'awaiting_approval';

export type BuiltInProviderId = 'gemini' | 'openai' | 'anthropic' | 'local';
export type ModelProviderId = BuiltInProviderId | `custom_${string}`;

export type CustomApiFormat = 'openai_compatible' | 'anthropic_compatible' | 'custom_json';

export type BuiltInSecretSlotId =
  | 'GEMINI_API_KEY'
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'OLLAMA_BASE_URL';

export type CustomSecretSlotId =
  | 'NONE'
  | 'CUSTOM_API_KEY'
  | 'CUSTOM_API_KEY_1'
  | 'CUSTOM_API_KEY_2'
  | 'CUSTOM_API_KEY_3'
  | 'OPENROUTER_API_KEY'
  | 'GROQ_API_KEY'
  | 'DEEPSEEK_API_KEY'
  | 'TOGETHER_API_KEY'
  | 'MISTRAL_API_KEY'
  | 'XAI_API_KEY'
  | 'FIREWORKS_API_KEY'
  | 'PERPLEXITY_API_KEY';

export type AnySecretSlotId = BuiltInSecretSlotId | CustomSecretSlotId;

export interface SecretSlotStatus {
  envVar: AnySecretSlotId;
  label: string;
  configured: boolean;
  source?: 'env' | 'vault' | 'none';
  maskedPreview?: string;
}

export interface CustomProviderRecord {
  id: `custom_${string}`;
  name: string;
  baseUrl: string;
  apiFormat: CustomApiFormat;
  authEnvVar: CustomSecretSlotId;
  authHeaderName: 'Authorization' | 'x-api-key' | 'api-key';
  authScheme: 'Bearer' | 'raw';
  models: string[];
  inputPer1MUsd: number;
  outputPer1MUsd: number;
  createdAt: string;
  fromEnv?: boolean;
}

export type ExecutiveRole = 'owner' | 'approver' | 'observer';

export interface GridPoint {
  gx: number;
  gy: number;
}

export interface DepartmentConfig {
  id: DepartmentId;
  name: string;
  shortName: string;
  accentHex: string;
  floorHex: string;
  zoneBounds: { minX: number; minY: number; maxX: number; maxY: number };
  huddleTile: GridPoint;
  managerId: string;
  description: string;
}

export interface EmployeeAppearance {
  skinColor: number;
  hairColor: number;
  shirtColor: number;
  accentColor: number;
  style?: 'feminine' | 'masculine';
}

export interface AgentMemoryEntry {
  id: string;
  employeeId: string;
  directiveId: string;
  summary: string;
  category: 'deliverable' | 'decision' | 'handoff' | 'instruction' | 'meeting';
  createdAt: string;
}

export interface EmployeeTaskHistoryItem {
  id: string;
  directiveId: string;
  title: string;
  status: 'queued' | 'in_progress' | 'completed' | 'rejected' | 'failed';
  outputSummary: string;
  tokensUsed: number;
  costUsd: number;
  completedAt?: string;
}

export interface EmployeeRecord {
  id: string;
  name: string;
  role: string;
  departmentId: DepartmentId;
  tier: EmployeeTier;
  modelProvider: ModelProviderId;
  modelId: string;
  tools: string[];
  deskTile: GridPoint;
  currentTile: GridPoint;
  targetTile: GridPoint | null;
  status: AgentActivityState;
  statusNote: string;
  activeToolName?: string | null;
  currentTaskId: string | null;
  appearance: EmployeeAppearance;
  memory: AgentMemoryEntry[];
  taskHistory: EmployeeTaskHistoryItem[];
}

export interface EmployeeChatMessage {
  id: string;
  employeeId: string;
  role: 'user' | 'assistant';
  text: string;
  provider?: ModelProviderId;
  model?: string;
  tokensUsed?: number;
  costUsd?: number;
  toolUsed?: string;
  createdAt: string;
}

export interface AgentSpeechBubble {
  id: string;
  employeeId: string;
  text: string;
  createdAt: number;
}

export interface ToolExecutionRecord {
  id: string;
  directiveId: string;
  employeeId: string;
  employeeName: string;
  departmentId: DepartmentId;
  toolName: string;
  argsSummary: string;
  resultSummary: string;
  durationMs: number;
  createdAt: string;
}

export type DirectiveScope = 'auto' | 'all' | 'selected';

export interface DepartmentSubmissionReview {
  departmentId: DepartmentId;
  managerId: string;
  managerName: string;
  summary: string;
  verifiedCount: number;
  totalCount: number;
  qaStatus: 'verified' | 'partial' | 'failed';
  reviewedAt: string;
}

export interface SubTaskRecord {
  id: string;
  directiveId: string;
  title: string;
  brief: string;
  departmentId: DepartmentId;
  managerId: string;
  assigneeId: string;
  status: 'queued' | 'in_progress' | 'awaiting_approval' | 'completed' | 'rejected' | 'failed';
  deliverable: string;
  tokensUsed: number;
  costUsd: number;
  qaVerified?: boolean;
  qaNote?: string;
  attempts?: number;
  startedAt?: string;
  completedAt?: string;
}

export interface ApprovalItem {
  id: string;
  directiveId: string;
  requestedByEmployeeId: string;
  requestedByName: string;
  actionTitle: string;
  rationale: string;
  impactSummary: string;
  riskLevel: 'medium' | 'high' | 'critical';
  status: 'pending' | 'approved' | 'rejected';
  decisionNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface UsageLedgerEntry {
  id: string;
  directiveId: string;
  employeeId: string;
  employeeName: string;
  departmentId: DepartmentId;
  provider: ModelProviderId;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  createdAt: string;
}

export interface MeetingSession {
  id: string;
  directiveId: string;
  title: string;
  agenda?: string;
  mode?: 'autonomous' | 'interactive';
  location: 'conference_room' | DepartmentId;
  participantIds: string[];
  active: boolean;
  roundsPlanned?: number;
  provider?: ModelProviderId;
  model?: string;
  minutesSummary?: string;
  actionItems?: string[];
  transcript: Array<{
    employeeId: string;
    employeeName: string;
    role: string;
    message: string;
    timestamp: string;
    isUser?: boolean;
  }>;
  startedAt: string;
  endedAt?: string;
}

export interface DirectiveRecord {
  id: string;
  title: string;
  prompt: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'rejected' | 'failed';
  cancelled?: boolean;
  scope?: DirectiveScope;
  targetDepartments?: DepartmentId[];
  provider: ModelProviderId;
  model: string;
  ceoBrief: string;
  finalSynthesis: string;
  departmentsInvolved: DepartmentId[];
  subtasks: SubTaskRecord[];
  departmentReviews?: DepartmentSubmissionReview[];
  totalTokens: number;
  estimatedCostUsd: number;
  createdAt: string;
  updatedAt: string;
}

export type ScheduleCadence = 'manual' | 'every_5m' | 'every_15m' | 'hourly' | 'daily';

export interface WorkflowRunLog {
  directiveId: string;
  status: string;
  startedAt: string;
  tokens: number;
  costUsd: number;
}

export interface ScheduledWorkflow {
  id: string;
  name: string;
  prompt: string;
  cadence: ScheduleCadence;
  provider: ModelProviderId;
  model: string;
  requireApprovalGate: boolean;
  enabled: boolean;
  followUpMeeting?: boolean;
  runCount: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runHistory?: WorkflowRunLog[];
  createdAt: string;
}

export interface KnowledgeArtifact {
  id: string;
  title: string;
  content: string;
  departmentId: DepartmentId | 'all';
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface GovernancePolicy {
  budgetCapUsd: number;
  autoGateOverBudget: boolean;
  autoGateHighRisk: boolean;
  hardBudgetStop?: boolean;
  notificationWebhookUrl?: string;
  maxSpecialistsPerDepartment: 1 | 2;
  defaultProvider: ModelProviderId;
  defaultExecutiveModel: string;
  autoFallbackEnabled?: boolean;
  fallbackProvider?: ModelProviderId | '';
  fallbackModel?: string;
}

export interface ExecutiveMember {
  id: string;
  name: string;
  email: string;
  role: ExecutiveRole;
  addedAt: string;
}

export interface OfficeActivityEvent {
  id: string;
  type:
    | 'directive_started'
    | 'agent_moved'
    | 'agent_working'
    | 'agent_chat'
    | 'tool_executed'
    | 'meeting_started'
    | 'meeting_ended'
    | 'task_delegated'
    | 'task_completed'
    | 'approval_requested'
    | 'approval_resolved'
    | 'directive_completed'
    | 'workflow_triggered'
    | 'policy_updated'
    | 'error';
  employeeId?: string;
  departmentId?: DepartmentId;
  directiveId?: string;
  message: string;
  timestamp: string;
}

export interface DelegationLink {
  id: string;
  fromEmployeeId: string;
  toEmployeeId: string;
  label: string;
  createdAt: number;
}

export interface ProviderCapability {
  id: ModelProviderId;
  name: string;
  configured: boolean;
  isCustom?: boolean;
  baseUrl?: string;
  apiFormat?: CustomApiFormat;
  authEnvVar?: CustomSecretSlotId;
  authHeaderName?: 'Authorization' | 'x-api-key' | 'api-key';
  authScheme?: 'Bearer' | 'raw';
  fromEnv?: boolean;
  models: Array<{
    id: string;
    label: string;
    inputPer1MUsd: number;
    outputPer1MUsd: number;
    tier: 'standard' | 'fast';
  }>;
}

export interface OfficeStateSnapshot {
  departments: DepartmentConfig[];
  employees: EmployeeRecord[];
  directives: DirectiveRecord[];
  approvals: ApprovalItem[];
  meetings: MeetingSession[];
  usageLedger: UsageLedgerEntry[];
  toolExecutions: ToolExecutionRecord[];
  workflows: ScheduledWorkflow[];
  knowledgeArtifacts: KnowledgeArtifact[];
  governance: GovernancePolicy;
  executiveMembers: ExecutiveMember[];
  connectedViewers: number;
  activityFeed: OfficeActivityEvent[];
  delegationLinks: DelegationLink[];
  agentChats: Record<string, EmployeeChatMessage[]>;
  providers: ProviderCapability[];
  secretSlots: SecretSlotStatus[];
}

export type ServerWsMessage =
  | { type: 'office:snapshot'; payload: OfficeStateSnapshot }
  | { type: 'agent:updated'; payload: EmployeeRecord }
  | { type: 'agent:chat'; payload: EmployeeChatMessage }
  | { type: 'agent:chat_delta'; payload: { employeeId: string; messageId: string; delta: string; done: boolean } }
  | { type: 'agent:chat_cleared'; payload: { employeeId: string } }
  | { type: 'agent:speech'; payload: AgentSpeechBubble }
  | { type: 'directive:updated'; payload: DirectiveRecord }
  | { type: 'directive:synth_delta'; payload: { directiveId: string; delta: string; done: boolean } }
  | { type: 'approval:updated'; payload: ApprovalItem }
  | { type: 'meeting:updated'; payload: MeetingSession }
  | { type: 'usage:recorded'; payload: UsageLedgerEntry }
  | { type: 'tool:executed'; payload: ToolExecutionRecord }
  | { type: 'workflow:updated'; payload: ScheduledWorkflow }
  | { type: 'workflow:deleted'; payload: { id: string } }
  | { type: 'knowledge:updated'; payload: KnowledgeArtifact[] }
  | { type: 'governance:updated'; payload: GovernancePolicy }
  | { type: 'providers:updated'; payload: { providers: ProviderCapability[]; secretSlots: SecretSlotStatus[] } }
  | { type: 'executives:updated'; payload: ExecutiveMember[] }
  | { type: 'presence:updated'; payload: { connectedViewers: number } }
  | { type: 'activity:event'; payload: OfficeActivityEvent }
  | { type: 'delegation:link'; payload: DelegationLink }
  | { type: 'error:notice'; payload: { message: string; directiveId?: string } };
