import crypto from 'node:crypto';
import type {
  ApprovalItem,
  DepartmentConfig,
  DepartmentId,
  DirectiveRecord,
  EmployeeRecord,
  MeetingSession,
  ToolExecutionRecord,
  UsageLedgerEntry,
} from '../src/shared/types.ts';
import { PROVIDER_CATALOG } from './providers.ts';

export interface ToolContext {
  directiveId: string;
  employee: EmployeeRecord;
  departments: DepartmentConfig[];
  employees: EmployeeRecord[];
  usageLedger: UsageLedgerEntry[];
  approvals: ApprovalItem[];
  directives?: DirectiveRecord[];
  meetings?: MeetingSession[];
}

export interface ToolExecutionOutcome {
  record: ToolExecutionRecord;
  outputText: string;
}

function makeToolId(): string {
  return `tl_${crypto.randomBytes(5).toString('hex')}`;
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
      const q = String(args.query ?? '').toLowerCase().trim();
      argsSummary = `query="${q.slice(0, 48)}"`;
      const matches: string[] = [];
      for (const emp of ctx.employees) {
        for (const mem of emp.memory) {
          if (!q || mem.summary.toLowerCase().includes(q) || emp.departmentId === ctx.employee.departmentId) {
            matches.push(`[${emp.name}] ${mem.summary.slice(0, 140)}`);
          }
          if (matches.length >= 5) break;
        }
        if (matches.length >= 5) break;
      }
      outputText =
        matches.length > 0
          ? `Found ${matches.length} episodic memory records:\n${matches.join('\n')}`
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
        `Role Tool [${toolName}] executed by ${ctx.employee.name} (${ctx.employee.role}) in ${dept?.name ?? ctx.employee.departmentId}.`,
        `Dept Capacity: ${deptPeers.length} staff (${activePeers} active), Lead: ${mgr?.name ?? 'Aria Vance'}.`,
        `Dept Usage: ${deptSpendRows.length} runs, ${deptTokens.toLocaleString()} tokens ($${deptCost.toFixed(4)}).`,
        `Governance: ${pendingApprovals} pending approval(s).`,
      ];
      if (recentDirs.length > 0) {
        parts.push(
          `Recent Dept Directives: ${recentDirs.map((d) => `"${d.title}" [${d.status}]`).join('; ')}.`
        );
      }
      if (recentWork) {
        parts.push(`Prior Completed Work by ${ctx.employee.name}: ${recentWork}.`);
      }
      outputText = parts.join(' ');
      break;
    }
  }

  const durationMs = Math.max(1, Date.now() - started);
  const record: ToolExecutionRecord = {
    id: makeToolId(),
    directiveId: ctx.directiveId,
    employeeId: ctx.employee.id,
    employeeName: ctx.employee.name,
    departmentId: ctx.employee.departmentId,
    toolName,
    argsSummary,
    resultSummary: outputText.slice(0, 320),
    durationMs,
    createdAt: new Date().toISOString(),
  };

  return { record, outputText };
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
