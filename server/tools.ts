import crypto from 'node:crypto';
import type {
  ApprovalItem,
  DepartmentConfig,
  DepartmentId,
  DirectiveRecord,
  EmployeeRecord,
  KnowledgeArtifact,
  MeetingSession,
  ToolExecutionRecord,
  UsageLedgerEntry,
} from '../src/shared/types.ts';
import {
  type AgentToolDef,
  assertSafePublicUrl,
  fetchWithoutRedirects,
  PROVIDER_CATALOG,
} from './providers.ts';
import {
  searchKnowledgeSemantic,
  searchOrgMemoriesSemantic,
} from './rag.ts';

export interface ToolContext {
  directiveId: string;
  employee: EmployeeRecord;
  departments: DepartmentConfig[];
  employees: EmployeeRecord[];
  usageLedger: UsageLedgerEntry[];
  approvals: ApprovalItem[];
  directives?: DirectiveRecord[];
  meetings?: MeetingSession[];
  knowledgeArtifacts?: KnowledgeArtifact[];
  onSaveArtifact?: (input: {
    title: string;
    content: string;
    departmentId: DepartmentId | 'all';
    tags: string[];
    createdBy: string;
  }) => KnowledgeArtifact;
  onConsultColleague?: (input: {
    targetQuery: string;
    question: string;
  }) => Promise<string>;
}

export interface ToolExecutionOutcome {
  record: ToolExecutionRecord;
  outputText: string;
}

export const AGENT_TOOL_DECLARATIONS: AgentToolDef[] = [
  {
    name: 'inspect_department_roster',
    description: 'Inspect AI staff headcount, active status, and lead for a department.',
    parameters: {
      type: 'object',
      properties: {
        departmentId: {
          type: 'string',
          description: 'Department ID (exec, eng, product, ai, growth, sales, finance, ops).',
        },
      },
    },
  },
  {
    name: 'query_api_spend_ledger',
    description: 'Query live LLM API token usage, USD cost, and average latency across HQ or one department.',
    parameters: {
      type: 'object',
      properties: {
        departmentId: { type: 'string', description: 'Optional department ID filter.' },
      },
    },
  },
  {
    name: 'search_org_memories',
    description: 'Search episodic memories recorded by AI employees from prior tasks and meetings.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keyword or topic.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_knowledge_vault',
    description: 'Search pinned company specs, brand guidelines, architecture docs, and saved artifacts in the Knowledge Vault.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic or keyword to search in company knowledge.' },
      },
    },
  },
  {
    name: 'save_knowledge_artifact',
    description: 'Save an important specification, guideline, or reusable brief into the shared Company Knowledge Vault.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short artifact title.' },
        content: { type: 'string', description: 'Structured content to store.' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'check_open_approvals',
    description: 'Check pending, approved, and rejected human-in-the-loop governance approvals.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'compute_budget_projection',
    description: 'Project 30-day token consumption and USD spend for a target directives/day volume.',
    parameters: {
      type: 'object',
      properties: {
        directivesPerDay: { type: 'number', description: 'Expected directives per day (1-500).' },
      },
    },
  },
  {
    name: 'web_fetch_public',
    description: 'Fetch and extract readable text from a public HTTPS documentation or reference URL.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public https:// URL to read.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'consult_colleague',
    description: 'Consult another department lead or specialist across ORBIT HQ for peer domain expertise.',
    parameters: {
      type: 'object',
      properties: {
        targetQuery: {
          type: 'string',
          description: 'Department ID (eng, product, ai, growth, sales, finance, ops, exec) or colleague name.',
        },
        question: {
          type: 'string',
          description: 'Specific question or consultation request for the colleague.',
        },
      },
      required: ['targetQuery', 'question'],
    },
  },
];

function makeToolId(): string {
  return `tl_${crypto.randomBytes(5).toString('hex')}`;
}

function makeToolOutcome(
  ctx: ToolContext,
  toolName: string,
  argsSummary: string,
  outputText: string,
  started: number
): ToolExecutionOutcome {
  return {
    record: {
      id: makeToolId(),
      directiveId: ctx.directiveId,
      employeeId: ctx.employee.id,
      employeeName: ctx.employee.name,
      departmentId: ctx.employee.departmentId,
      toolName,
      argsSummary,
      resultSummary: outputText.slice(0, 320),
      durationMs: Math.max(1, Date.now() - started),
      createdAt: new Date().toISOString(),
    },
    outputText,
  };
}

export function runAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): ToolExecutionOutcome {
  const started = Date.now();
  let outputText = '';
  let argsSummary = '';

  switch (toolName) {
    case 'inspect_department_roster': {
      const deptId = String(args.departmentId ?? ctx.employee.departmentId) as DepartmentId;
      argsSummary = `departmentId=${deptId}`;
      const dept = ctx.departments.find((d) => d.id === deptId);
      const members = ctx.employees.filter((e) => e.departmentId === deptId);
      const active = members.filter((e) => e.status !== 'idle').length;
      const mgr = members.find((e) => e.tier === 'manager' || e.tier === 'ceo');
      outputText = `${dept?.name ?? deptId}: ${members.length} total AI staff (${active} currently active). Lead: ${mgr?.name ?? 'None'} (${mgr?.role ?? ''}). Specialists available: ${members
        .filter((m) => m.id !== mgr?.id)
        .map((m) => `${m.name} (${m.role})`)
        .join(', ')}.`;
      break;
    }

    case 'query_api_spend_ledger': {
      const deptFilter = typeof args.departmentId === 'string' ? args.departmentId : null;
      argsSummary = deptFilter ? `departmentId=${deptFilter}` : 'scope=all_departments';
      const rows = deptFilter
        ? ctx.usageLedger.filter((u) => u.departmentId === deptFilter)
        : ctx.usageLedger;
      const totalCalls = rows.length;
      const totalTokens = rows.reduce((s, r) => s + r.totalTokens, 0);
      const totalCost = rows.reduce((s, r) => s + r.estimatedCostUsd, 0);
      const avgLatency =
        totalCalls > 0 ? Math.round(rows.reduce((s, r) => s + r.latencyMs, 0) / totalCalls) : 0;
      outputText = `Live Ledger (${deptFilter ?? 'HQ'}): ${totalCalls} invocations, ${totalTokens.toLocaleString()} tokens, $${totalCost.toFixed(5)} USD spend, ${avgLatency}ms avg latency.`;
      break;
    }

    case 'search_org_memories': {
      const q = String(args.query ?? '').trim();
      argsSummary = `query="${q.slice(0, 48)}"`;
      const ranked = searchOrgMemoriesSemantic(q, ctx.employees, ctx.employee.departmentId, 5);
      outputText =
        ranked.length > 0
          ? `Found ${ranked.length} semantically relevant memory records:\n${ranked
              .map((r) => `[${r.sourceLabel} · score ${r.score}] ${r.content.slice(0, 160)}`)
              .join('\n')}`
          : 'No prior episodic memory records match this topic yet.';
      break;
    }

    case 'check_open_approvals': {
      argsSummary = 'scope=governance_queue';
      const pending = ctx.approvals.filter((a) => a.status === 'pending');
      const approved = ctx.approvals.filter((a) => a.status === 'approved').length;
      const rejected = ctx.approvals.filter((a) => a.status === 'rejected').length;
      outputText = `Governance Queue: ${pending.length} pending, ${approved} approved, ${rejected} rejected.${
        pending.length > 0
          ? ` Latest pending: "${pending[0].actionTitle}" (${pending[0].riskLevel} risk).`
          : ''
      }`;
      break;
    }

    case 'compute_budget_projection': {
      const directivesPerDay = Math.max(1, Math.min(500, Number(args.directivesPerDay ?? 25)));
      const avgTokensPerDirective = 4500;
      argsSummary = `directivesPerDay=${directivesPerDay}`;
      const geminiStd = PROVIDER_CATALOG[0].models[0];
      const geminiFast = PROVIDER_CATALOG[0].models[1];
      const monthlyTokens = directivesPerDay * 30 * avgTokensPerDirective;
      const blendedCost =
        (monthlyTokens * 0.4 * ((geminiStd.inputPer1MUsd + geminiStd.outputPer1MUsd) / 2) +
          monthlyTokens * 0.6 * ((geminiFast.inputPer1MUsd + geminiFast.outputPer1MUsd) / 2)) /
        1_000_000;
      outputText = `30-Day Projection @ ${directivesPerDay} directives/day: ~${(monthlyTokens / 1_000_000).toFixed(2)}M tokens, estimated $${blendedCost.toFixed(2)}/mo using blended Gemini 4 Hydrogen (40%) + Gemini 3.5 Flash Lite (60%).`;
      break;
    }

    default: {
      // Domain role tool grounded in live ORBIT HQ department, directive, spend & memory telemetry
      const dept = ctx.departments.find((d) => d.id === ctx.employee.departmentId);
      const deptPeers = ctx.employees.filter((e) => e.departmentId === ctx.employee.departmentId);
      const activePeers = deptPeers.filter((e) => e.status !== 'idle').length;
      const mgr = deptPeers.find((e) => e.tier === 'manager' || e.tier === 'ceo');
      const deptSpendRows = ctx.usageLedger.filter((u) => u.departmentId === ctx.employee.departmentId);
      const deptTokens = deptSpendRows.reduce((s, r) => s + r.totalTokens, 0);
      const deptCost = deptSpendRows.reduce((s, r) => s + r.estimatedCostUsd, 0);
      const recentDirs = (ctx.directives ?? [])
        .filter((d) => d.departmentsInvolved.includes(ctx.employee.departmentId) || ctx.employee.departmentId === 'exec')
        .slice(0, 3);
      const pendingApprovals = ctx.approvals.filter((a) => a.status === 'pending').length;
      const recentWork = ctx.employee.taskHistory
        .slice(0, 2)
        .map((t) => `"${t.title}"`)
        .join(', ');

      const topicHint = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim().slice(0, 60) : '';
      argsSummary = topicHint ? `roleTool=${toolName}, topic="${topicHint}"` : `roleTool=${toolName}`;

      const parts = [
        `INTERNAL TELEMETRY ONLY (no external GitHub/Figma/CRM/analytics API connected unless provided via Knowledge Vault or web_fetch_public). Lens "${toolName}" checked by ${ctx.employee.name} (${ctx.employee.role}) for ${dept?.name ?? ctx.employee.departmentId}:`,
        `Dept Capacity: ${deptPeers.length} staff (${activePeers} active), Lead: ${mgr?.name ?? 'Aria Vance'}.`,
        `Dept Usage: ${deptSpendRows.length} runs, ${deptTokens.toLocaleString()} tokens ($${deptCost.toFixed(4)}).`,
        `Governance: ${pendingApprovals} pending approval(s).`,
        `Knowledge Docs Available: ${(ctx.knowledgeArtifacts ?? []).filter((k) => k.departmentId === 'all' || k.departmentId === ctx.employee.departmentId).length}.`,
      ];
      if (recentDirs.length > 0) {
        parts.push(
          `Recent Dept Directives (${recentDirs.length}): ${recentDirs.map((d) => `"${d.title}" [${d.status}]`).join('; ')}.`
        );
      } else {
        parts.push('Recent Dept Directives: NONE (0 directives executed for this department yet).');
      }
      if (recentWork) {
        parts.push(`Prior Completed Work by ${ctx.employee.name}: ${recentWork}.`);
      } else {
        parts.push(`Prior Completed Work by ${ctx.employee.name}: NONE (0 tasks assigned yet).`);
      }
      outputText = parts.join(' ');
      break;
    }
  }

  return makeToolOutcome(ctx, toolName, argsSummary, outputText, started);
}

export async function runAgentToolAsync(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolExecutionOutcome> {
  const started = Date.now();

  if (toolName === 'search_knowledge_vault') {
    const q = String(args.query ?? '').trim();
    const argsSummary = `query="${q.slice(0, 48)}"`;
    const artifacts = ctx.knowledgeArtifacts ?? [];
    const ranked = searchKnowledgeSemantic(q, artifacts, ctx.employee.departmentId, 4);
    const outputText =
      ranked.length > 0
        ? ranked
            .map((k) => `[${k.title}] (${k.sourceLabel} · score ${k.score}): ${k.content.slice(0, 420)}`)
            .join('\n\n')
        : 'No matching entries in Company Knowledge Vault.';
    return makeToolOutcome(ctx, toolName, argsSummary, outputText, started);
  }

  if (toolName === 'save_knowledge_artifact') {
    const title = String(args.title ?? '').trim().slice(0, 120);
    const content = String(args.content ?? '').trim().slice(0, 6000);
    const argsSummary = `title="${title.slice(0, 48)}"`;
    let outputText = 'Knowledge Vault write is not available in this context.';
    if (title && content && ctx.onSaveArtifact) {
      const saved = ctx.onSaveArtifact({
        title,
        content,
        departmentId: ctx.employee.departmentId,
        tags: [ctx.employee.departmentId, 'agent-generated'],
        createdBy: ctx.employee.name,
      });
      outputText = `Saved artifact "${saved.title}" (${saved.id}) to Company Knowledge Vault.`;
    }
    return makeToolOutcome(ctx, toolName, argsSummary, outputText, started);
  }

  if (toolName === 'consult_colleague') {
    const targetQuery = String(args.targetQuery ?? '').trim().slice(0, 80);
    const question = String(args.question ?? '').trim().slice(0, 600);
    const argsSummary = `target="${targetQuery}"`;
    let outputText = 'Cross-department colleague consultation is unavailable right now.';
    if (targetQuery && question && ctx.onConsultColleague) {
      outputText = await ctx.onConsultColleague({ targetQuery, question });
    }
    return makeToolOutcome(ctx, toolName, argsSummary, outputText, started);
  }

  if (toolName === 'web_fetch_public') {
    const rawUrl = String(args.url ?? '').trim();
    const argsSummary = `url="${rawUrl.slice(0, 64)}"`;
    let outputText = '';
    try {
      const safeUrl = await assertSafePublicUrl(rawUrl);
      const res = await fetchWithoutRedirects(safeUrl.toString(), {
        method: 'GET',
        headers: { 'User-Agent': 'orbit-hq-agent-reader/1.0', Accept: 'text/plain,text/html,application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        outputText = `Public URL returned HTTP ${res.status}.`;
      } else {
        const rawBody = await res.text();
        const cleaned = rawBody
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2600);
        outputText = cleaned || 'URL returned empty body.';
      }
    } catch (err: unknown) {
      outputText = `Blocked or unreachable URL: ${err instanceof Error ? err.message : 'Fetch error'}`;
    }
    return makeToolOutcome(ctx, toolName, argsSummary, outputText, started);
  }

  return runAgentTool(toolName, args, ctx);
}

export async function dispatchWebhookNotification(
  webhookUrl: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    const safeUrl = await assertSafePublicUrl(webhookUrl);
    const res = await fetchWithoutRedirects(safeUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'orbit-hq-webhook/1.0' },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function selectContextToolForDepartment(
  deptId: DepartmentId,
  promptText: string
): { toolName: string; args: Record<string, unknown> } {
  const lower = promptText.toLowerCase();
  if (deptId === 'finance' || lower.includes('cost') || lower.includes('budget') || lower.includes('finops')) {
    return { toolName: 'query_api_spend_ledger', args: {} };
  }
  if (lower.includes('pricing') || lower.includes('scale') || lower.includes('forecast')) {
    return { toolName: 'compute_budget_projection', args: { directivesPerDay: 40 } };
  }
  if (deptId === 'exec' || lower.includes('approval') || lower.includes('security') || lower.includes('governance')) {
    return { toolName: 'check_open_approvals', args: {} };
  }
  if (deptId === 'ai' || lower.includes('memory') || lower.includes('history')) {
    return { toolName: 'search_org_memories', args: { query: promptText.slice(0, 40) } };
  }
  return { toolName: 'inspect_department_roster', args: { departmentId: deptId } };
}

export function selectBestRoleToolForEmployee(
  employee: EmployeeRecord,
  promptText: string
): { toolName: string; args: Record<string, unknown> } {
  const lower = promptText.toLowerCase();
  if (Array.isArray(employee.tools) && employee.tools.length > 0) {
    let bestTool = employee.tools[0];
    let bestScore = -1;
    for (const tool of employee.tools) {
      const tokens = tool.toLowerCase().split(/[_\-\s]+/).filter((w) => w.length >= 3);
      let score = 0;
      for (const tok of tokens) {
        if (lower.includes(tok)) score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestTool = tool;
      }
    }
    if (bestScore > 0 || employee.tier === 'specialist') {
      return { toolName: bestTool, args: { topic: promptText.slice(0, 60) } };
    }
  }
  return selectContextToolForDepartment(employee.departmentId, promptText);
}
