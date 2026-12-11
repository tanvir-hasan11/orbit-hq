import {
  authenticateTokenOrDev,
  authorizeWebRequest,
  createSlidingRateLimiter,
  extractBearerTokenFromHeader,
  isAuthRequired,
} from './auth.ts';
import type { OrbitOfficeOrchestrator } from './orchestrator.ts';
import {
  addModelsToProvider,
  assertProviderConfigured,
  deleteRuntimeSecret,
  fetchRemoteModelsForProvider,
  generateAgentSpeech,
  getProviderCapabilities,
  getSecretSlotStatuses,
  isValidProviderId,
  registerCustomProvider,
  removeCustomProvider,
  removeModelFromProvider,
  setRuntimeSecret,
  testCustomProviderConnection,
  validateSafeCustomBaseUrl,
} from './providers.ts';
import type {
  AgentMemoryEntry,
  CustomApiFormat,
  CustomSecretSlotId,
  DepartmentId,
  DirectiveScope,
  ExecutiveRole,
  ModelProviderId,
  ScheduleCadence,
} from '../src/shared/types.ts';

const VALID_CADENCES = new Set<ScheduleCadence>(['manual', 'every_5m', 'every_15m', 'hourly', 'daily']);
const VALID_ROLES = new Set<ExecutiveRole>(['owner', 'approver', 'observer']);
const VALID_MEMORY_CATEGORIES = new Set<AgentMemoryEntry['category']>([
  'deliverable',
  'decision',
  'handoff',
  'instruction',
  'meeting',
]);
const VALID_LOCATIONS = new Set<string>([
  'conference_room',
  'exec',
  'eng',
  'product',
  'ai',
  'growth',
  'sales',
  'finance',
  'ops',
]);
const SAFE_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const MAX_JSON_BODY_BYTES = 256 * 1024;

const checkLlmLimit = createSlidingRateLimiter(30, 60_000);

export interface ApiRequestContext {
  clientIp?: string;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const lenHeader = request.headers.get('content-length');
  if (lenHeader && Number(lenHeader) > MAX_JSON_BODY_BYTES) {
    throw Object.assign(new Error('Request payload exceeds 256kb limit.'), { httpStatus: 413 });
  }
  const raw = await request.text();
  if (raw.length > MAX_JSON_BODY_BYTES) {
    throw Object.assign(new Error('Request payload exceeds 256kb limit.'), { httpStatus: 413 });
  }
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON request body.'), { httpStatus: 400 });
  }
}

function errorJson(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function checkRate(ctx: ApiRequestContext, request: Request): Response | null {
  const ip =
    ctx.clientIp ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'global';
  if (!checkLlmLimit(ip)) {
    return errorJson('Rate limit exceeded for AI orchestration requests. Please wait a few seconds.', 429);
  }
  return null;
}

/**
 * Shared runtime-agnostic HTTP API router for ORBIT HQ (/api/*).
 * Runs identically in Express (Node.js) and Cloudflare Workers / Durable Objects.
 */
export async function handleOrbitApiRequest(
  request: Request,
  orchestrator: OrbitOfficeOrchestrator,
  ctx: ApiRequestContext = {}
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  // Health & Auth Status
  if (method === 'GET' && path === '/api/health') {
    return Response.json({ ok: true, service: 'orbit-hq', timestamp: new Date().toISOString() });
  }

  if (method === 'GET' && path === '/api/auth/status') {
    const authRequired = isAuthRequired();
    const token = extractBearerTokenFromHeader(request.headers.get('authorization'));
    try {
      const actor = await authenticateTokenOrDev(token, orchestrator.getExecutiveMembers());
      return Response.json({ authRequired, authenticated: true, actor });
    } catch {
      return Response.json({ authRequired, authenticated: false, actor: null });
    }
  }

  if (method === 'GET' && path === '/api/office/state') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver', 'observer'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    return Response.json(orchestrator.getSnapshot());
  }

  // Directives
  if (method === 'POST' && path === '/api/directives') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    const limited = checkRate(ctx, request);
    if (limited) return limited;

    try {
      const body = await readJsonBody(request);
      if (typeof body.prompt !== 'string' || body.prompt.trim().length < 4 || body.prompt.length > 4000) {
        return errorJson('Directive prompt must be between 4 and 4000 characters.', 400);
      }
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;
      const scope: DirectiveScope =
        body.scope === 'all' || body.scope === 'selected' ? body.scope : 'auto';
      const targetDepartments = Array.isArray(body.targetDepartments)
        ? body.targetDepartments.filter(
            (d): d is DepartmentId =>
              typeof d === 'string' && VALID_LOCATIONS.has(d) && d !== 'conference_room' && d !== 'exec'
          )
        : undefined;

      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      assertProviderConfigured(provider);

      const directive = orchestrator.startDirective({
        prompt: body.prompt.trim(),
        provider,
        model,
        requireApprovalGate: Boolean(body.requireApprovalGate),
        scope,
        targetDepartments,
      });
      return Response.json({ directive }, { status: 201 });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to start directive.';
      const status =
        typeof (err as { httpStatus?: unknown })?.httpStatus === 'number'
          ? (err as { httpStatus: number }).httpStatus
          : msg.includes('not configured')
            ? 503
            : msg.includes('Budget cap')
              ? 402
              : 500;
      return errorJson(msg, status);
    }
  }

  const subtaskRetryMatch = path.match(/^\/api\/directives\/([^/]+)\/subtasks\/([^/]+)\/retry$/);
  if (method === 'POST' && subtaskRetryMatch) {
    const [, directiveId, subtaskId] = subtaskRetryMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    const limited = checkRate(ctx, request);
    if (limited) return limited;
    try {
      if (!SAFE_ID_RE.test(directiveId) || !SAFE_ID_RE.test(subtaskId)) {
        return errorJson('Invalid identifier.', 400);
      }
      const directive = await orchestrator.retrySingleSubtask(directiveId, subtaskId);
      return Response.json({ directive });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to retry department task.', 400);
    }
  }

  const directiveActionMatch = path.match(/^\/api\/directives\/([^/]+)\/(cancel|retry)$/);
  if (method === 'POST' && directiveActionMatch) {
    const [, directiveId, action] = directiveActionMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    if (action === 'retry') {
      const limited = checkRate(ctx, request);
      if (limited) return limited;
    }
    try {
      if (!SAFE_ID_RE.test(directiveId)) {
        return errorJson('Invalid directive ID.', 400);
      }
      if (action === 'cancel') {
        const directive = orchestrator.cancelDirective(directiveId);
        return Response.json({ directive });
      }
      const directive = orchestrator.retryDirective(directiveId);
      return Response.json({ directive }, { status: 201 });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : `Unable to ${action} directive.`, 400);
    }
  }

  // Autonomous & Interactive Multi-Participant Meetings
  if (method === 'POST' && path === '/api/meetings/convene') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    const limited = checkRate(ctx, request);
    if (limited) return limited;

    try {
      const body = await readJsonBody(request);
      if (typeof body.title !== 'string' || body.title.trim().length < 3 || body.title.length > 140) {
        return errorJson('Meeting title must be between 3 and 140 characters.', 400);
      }
      const mode: 'autonomous' | 'interactive' =
        body.mode === 'interactive' ? 'interactive' : 'autonomous';
      const agendaText = typeof body.agenda === 'string' ? body.agenda.trim() : '';
      if (mode === 'autonomous' && (agendaText.length < 4 || agendaText.length > 1200)) {
        return errorJson('Meeting agenda must be between 4 and 1200 characters.', 400);
      }
      if (agendaText.length > 1200) {
        return errorJson('Meeting agenda must be under 1200 characters.', 400);
      }
      if (!Array.isArray(body.participantIds) || body.participantIds.length < 2 || body.participantIds.length > 10) {
        return errorJson('Select between 2 and 10 participants.', 400);
      }
      const participantIds = body.participantIds.filter(
        (id): id is string => typeof id === 'string' && SAFE_ID_RE.test(id)
      );
      if (participantIds.length < 2) {
        return errorJson('Provide at least 2 valid employee IDs.', 400);
      }

      const location =
        typeof body.location === 'string' && VALID_LOCATIONS.has(body.location)
          ? (body.location as 'conference_room' | DepartmentId)
          : 'conference_room';
      const rounds: 1 | 2 = body.rounds === 2 ? 2 : 1;
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;

      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      if (mode === 'autonomous') {
        assertProviderConfigured(provider);
      }

      const meeting = orchestrator.conveneAutonomousMeeting({
        title: body.title,
        agenda: agendaText,
        location,
        participantIds,
        rounds,
        mode,
        provider,
        model,
      });
      return Response.json({ meeting }, { status: 201 });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to convene meeting.';
      return errorJson(msg, msg.includes('not configured') ? 503 : 400);
    }
  }

  const meetingMsgMatch = path.match(/^\/api\/meetings\/([^/]+)\/message$/);
  if (method === 'POST' && meetingMsgMatch) {
    const [, meetingId] = meetingMsgMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    const limited = checkRate(ctx, request);
    if (limited) return limited;

    try {
      if (!SAFE_ID_RE.test(meetingId)) return errorJson('Invalid meeting ID.', 400);
      const body = await readJsonBody(request);
      if (typeof body.message !== 'string' || body.message.trim().length === 0 || body.message.length > 2000) {
        return errorJson('Message must be between 1 and 2000 characters.', 400);
      }
      const targetEmployeeIds = Array.isArray(body.targetEmployeeIds)
        ? body.targetEmployeeIds.filter((id): id is string => typeof id === 'string' && SAFE_ID_RE.test(id))
        : undefined;
      const replyMode: 'all' | 'relevant' = body.replyMode === 'relevant' ? 'relevant' : 'all';
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;

      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      assertProviderConfigured(provider);

      const result = await orchestrator.sendMeetingMessage({
        meetingId,
        message: body.message,
        targetEmployeeIds,
        replyMode,
        provider,
        model,
      });
      return Response.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to send meeting message.';
      return errorJson(msg, msg.includes('not configured') ? 503 : 400);
    }
  }

  const meetingConcludeMatch = path.match(/^\/api\/meetings\/([^/]+)\/conclude$/);
  if (method === 'POST' && meetingConcludeMatch) {
    const [, meetingId] = meetingConcludeMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;

    try {
      if (!SAFE_ID_RE.test(meetingId)) return errorJson('Invalid meeting ID.', 400);
      const body = await readJsonBody(request);
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;

      const meeting = await orchestrator.concludeInteractiveMeeting(
        meetingId,
        requestedProvider,
        requestedModel
      );
      return Response.json({ meeting });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to conclude meeting.', 400);
    }
  }

  // Human Approval Decisions
  const approvalMatch = path.match(/^\/api\/approvals\/([^/]+)\/decision$/);
  if (method === 'POST' && approvalMatch) {
    const [, approvalId] = approvalMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(approvalId)) return errorJson('Invalid approval ID.', 400);
      const body = await readJsonBody(request);
      if (body.decision !== 'approved' && body.decision !== 'rejected') {
        return errorJson('Decision must be "approved" or "rejected".', 400);
      }
      const note = typeof body.note === 'string' ? body.note.slice(0, 600) : '';
      const updated = orchestrator.resolveApproval(approvalId, body.decision, note);
      return Response.json({ approval: updated });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to resolve approval.', 400);
    }
  }

  // Employee Direct Assignment, Chat, Voice, Config & Memory
  const empMemoryDeleteMatch = path.match(/^\/api\/employees\/([^/]+)\/memory\/([^/]+)$/);
  if (method === 'DELETE' && empMemoryDeleteMatch) {
    const [, id, memoryId] = empMemoryDeleteMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(id) || !SAFE_ID_RE.test(memoryId)) {
        return errorJson('Invalid identifier.', 400);
      }
      const employee = orchestrator.deleteEmployeeMemory(id, memoryId);
      return Response.json({ employee });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to remove memory.', 400);
    }
  }

  const empRouteMatch = path.match(/^\/api\/employees\/([^/]+)\/(assign|chat|speak|config|memory)$/);
  if (empRouteMatch) {
    const [, employeeId, subroute] = empRouteMatch;

    if (subroute === 'assign' && method === 'POST') {
      const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      const limited = checkRate(ctx, request);
      if (limited) return limited;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        const body = await readJsonBody(request);
        if (typeof body.prompt !== 'string' || body.prompt.trim().length < 2 || body.prompt.length > 3000) {
          return errorJson('Task prompt must be between 2 and 3000 characters.', 400);
        }
        const targetEmployee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
        if (!targetEmployee) return errorJson('Employee not found.', 404);
        const requestedProvider =
          typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
        const requestedModel =
          typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
            ? body.model.trim()
            : undefined;
        const { provider, model } = orchestrator.resolveExecutionEngine(
          requestedProvider,
          requestedModel,
          targetEmployee
        );
        assertProviderConfigured(provider);
        const result = await orchestrator.assignDirectEmployeeTask({
          employeeId,
          prompt: body.prompt.trim(),
          provider,
          model,
        });
        return Response.json(result);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to execute direct assignment.';
        return errorJson(msg, msg.includes('not configured') ? 503 : 500);
      }
    }

    if (subroute === 'chat' && method === 'POST') {
      const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      const limited = checkRate(ctx, request);
      if (limited) return limited;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        const body = await readJsonBody(request);
        if (typeof body.message !== 'string' || body.message.trim().length < 1 || body.message.length > 3000) {
          return errorJson('Message must be between 1 and 3000 characters.', 400);
        }
        const targetEmployee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
        if (!targetEmployee) return errorJson('Employee not found.', 404);
        const requestedProvider =
          typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
        const requestedModel =
          typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
            ? body.model.trim()
            : undefined;
        const { provider, model } = orchestrator.resolveExecutionEngine(
          requestedProvider,
          requestedModel,
          targetEmployee
        );
        assertProviderConfigured(provider);
        const result = await orchestrator.chatWithEmployee({
          employeeId,
          message: body.message.trim(),
          provider,
          model,
        });
        return Response.json(result);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to talk to AI employee.';
        return errorJson(msg, msg.includes('not configured') ? 503 : 500);
      }
    }

    if (subroute === 'chat' && method === 'DELETE') {
      const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        orchestrator.clearEmployeeChat(employeeId);
        return Response.json({ cleared: true });
      } catch (err: unknown) {
        return errorJson(err instanceof Error ? err.message : 'Unable to clear conversation.', 400);
      }
    }

    if (subroute === 'speak' && method === 'POST') {
      const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      const limited = checkRate(ctx, request);
      if (limited) return limited;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        const body = await readJsonBody(request);
        if (typeof body.text !== 'string' || body.text.trim().length < 1 || body.text.length > 1500) {
          return errorJson('Speech text must be between 1 and 1500 characters.', 400);
        }
        const employee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
        if (!employee) return errorJson('Employee not found.', 404);
        assertProviderConfigured('gemini');
        const speech = await generateAgentSpeech({
          employeeId: employee.id,
          role: employee.role,
          text: body.text.trim(),
        });
        return Response.json(speech);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to synthesize agent voice.';
        return errorJson(msg, msg.includes('not configured') ? 503 : 500);
      }
    }

    if (subroute === 'config' && method === 'PATCH') {
      const auth = await authorizeWebRequest(request, ['owner'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        const body = await readJsonBody(request);
        if (typeof body.provider !== 'string' || !isValidProviderId(body.provider)) {
          return errorJson('Invalid model provider.', 400);
        }
        if (typeof body.modelId !== 'string' || body.modelId.trim().length < 1 || body.modelId.length > 120) {
          return errorJson('Invalid model ID.', 400);
        }
        const employee = orchestrator.updateEmployeeConfig(employeeId, body.provider, body.modelId.trim());
        return Response.json({ employee });
      } catch (err: unknown) {
        return errorJson(err instanceof Error ? err.message : 'Unable to update employee config.', 400);
      }
    }

    if (subroute === 'memory' && method === 'POST') {
      const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
        orchestrator.getExecutiveMembers()
      );
      if ('errorResponse' in auth) return auth.errorResponse;
      try {
        if (!SAFE_ID_RE.test(employeeId)) return errorJson('Invalid employee ID.', 400);
        const body = await readJsonBody(request);
        if (typeof body.summary !== 'string' || body.summary.trim().length < 2 || body.summary.length > 1800) {
          return errorJson('Memory entry must be between 2 and 1800 characters.', 400);
        }
        const category: AgentMemoryEntry['category'] =
          typeof body.category === 'string' && VALID_MEMORY_CATEGORIES.has(body.category as AgentMemoryEntry['category'])
            ? (body.category as AgentMemoryEntry['category'])
            : 'instruction';
        const memory = orchestrator.addManualMemory(employeeId, body.summary, category);
        return Response.json({ memory }, { status: 201 });
      } catch (err: unknown) {
        return errorJson(err instanceof Error ? err.message : 'Unable to save memory entry.', 400);
      }
    }
  }

  // Scheduled Workflows & Webhooks
  if (method === 'POST' && path === '/api/workflows') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.length > 140) {
        return errorJson('Workflow name must be between 2 and 140 characters.', 400);
      }
      if (typeof body.prompt !== 'string' || body.prompt.trim().length < 4 || body.prompt.length > 4000) {
        return errorJson('Workflow prompt must be between 4 and 4000 characters.', 400);
      }
      const cadence: ScheduleCadence =
        typeof body.cadence === 'string' && VALID_CADENCES.has(body.cadence as ScheduleCadence)
          ? (body.cadence as ScheduleCadence)
          : 'manual';
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider) ? body.provider : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;
      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      const workflow = orchestrator.createWorkflow({
        name: body.name,
        prompt: body.prompt,
        cadence,
        provider,
        model,
        requireApprovalGate: Boolean(body.requireApprovalGate),
        followUpMeeting: Boolean(body.followUpMeeting),
      });
      return Response.json({ workflow }, { status: 201 });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to create workflow.', 400);
    }
  }

  const wfRunMatch = path.match(/^\/api\/workflows\/([^/]+)\/run$/);
  if (method === 'POST' && wfRunMatch) {
    const [, id] = wfRunMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    const limited = checkRate(ctx, request);
    if (limited) return limited;
    try {
      if (!SAFE_ID_RE.test(id)) return errorJson('Invalid workflow ID.', 400);
      const wf = orchestrator.getSnapshot().workflows.find((w) => w.id === id);
      if (wf) assertProviderConfigured(wf.provider);
      const directive = orchestrator.triggerWorkflow(id, false);
      return Response.json({ directive }, { status: 201 });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to run workflow.';
      return errorJson(msg, msg.includes('not configured') ? 503 : 400);
    }
  }

  const wfItemMatch = path.match(/^\/api\/workflows\/([^/]+)$/);
  if (wfItemMatch && (method === 'PATCH' || method === 'DELETE')) {
    const [, id] = wfItemMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(id)) return errorJson('Invalid workflow ID.', 400);
      if (method === 'PATCH') {
        const body = await readJsonBody(request);
        if (typeof body.enabled !== 'boolean') return errorJson('enabled must be a boolean.', 400);
        const workflow = orchestrator.toggleWorkflow(id, body.enabled);
        return Response.json({ workflow });
      }
      orchestrator.deleteWorkflow(id);
      return Response.json({ deleted: true });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to update workflow.', 400);
    }
  }

  const webhookMatch = path.match(/^\/api\/webhooks\/workflows\/([^/]+)$/);
  if (method === 'POST' && webhookMatch) {
    const [, id] = webhookMatch;
    const limited = checkRate(ctx, request);
    if (limited) return limited;
    try {
      const expectedSecret = process.env.ORBIT_WEBHOOK_SECRET?.trim();
      if (expectedSecret) {
        const provided =
          request.headers.get('x-webhook-secret') || url.searchParams.get('secret') || '';
        if (provided !== expectedSecret) {
          return errorJson('Invalid webhook secret.', 401);
        }
      }
      if (!SAFE_ID_RE.test(id)) return errorJson('Invalid workflow ID.', 400);
      const wf = orchestrator.getSnapshot().workflows.find((w) => w.id === id);
      if (!wf) return errorJson('Workflow not found.', 404);
      assertProviderConfigured(wf.provider);
      const directive = orchestrator.triggerWorkflow(id, true);
      return Response.json({ triggered: true, directiveId: directive.id }, { status: 202 });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Webhook trigger failed.', 400);
    }
  }

  // Knowledge Vault
  if (method === 'POST' && path === '/api/knowledge') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.title !== 'string' || body.title.trim().length < 2 || body.title.length > 140) {
        return errorJson('Knowledge document title must be 2-140 characters.', 400);
      }
      if (typeof body.content !== 'string' || body.content.trim().length < 4 || body.content.length > 8000) {
        return errorJson('Knowledge document content must be 4-8000 characters.', 400);
      }
      const departmentId =
        body.departmentId === 'all' ||
        (typeof body.departmentId === 'string' && VALID_LOCATIONS.has(body.departmentId) && body.departmentId !== 'conference_room')
          ? (body.departmentId as DepartmentId | 'all')
          : 'all';
      const tags = Array.isArray(body.tags)
        ? body.tags.filter((t): t is string => typeof t === 'string')
        : typeof body.tags === 'string'
          ? body.tags.split(',')
          : [];
      const artifact = orchestrator.createKnowledgeArtifact({
        title: body.title,
        content: body.content,
        departmentId,
        tags,
        createdBy: auth.actor.email || 'Executive',
      });
      return Response.json({ artifact }, { status: 201 });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to save knowledge document.', 400);
    }
  }

  const knowledgeDeleteMatch = path.match(/^\/api\/knowledge\/([^/]+)$/);
  if (method === 'DELETE' && knowledgeDeleteMatch) {
    const [, id] = knowledgeDeleteMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(id)) return errorJson('Invalid knowledge ID.', 400);
      orchestrator.deleteKnowledgeArtifact(id);
      return Response.json({ deleted: true });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to remove knowledge document.', 400);
    }
  }

  // Providers & In-App Server Secret Slots
  if (method === 'GET' && path === '/api/providers') {
    const auth = await authorizeWebRequest(request, ['owner', 'approver', 'observer'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    return Response.json({
      providers: getProviderCapabilities(),
      secretSlots: getSecretSlotStatuses(),
      governance: orchestrator.getSnapshot().governance,
    });
  }

  if (method === 'POST' && path === '/api/secrets') {
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.slot !== 'string' || typeof body.value !== 'string') {
        return errorJson('Both slot name and API key value are required.', 400);
      }
      const updated = setRuntimeSecret(body.slot.trim(), body.value);
      const slotMap: Record<string, ModelProviderId> = {
        GEMINI_API_KEY: 'gemini',
        OPENAI_API_KEY: 'openai',
        ANTHROPIC_API_KEY: 'anthropic',
        OLLAMA_BASE_URL: 'local',
        OPENROUTER_API_KEY: 'custom_openrouter',
        GROQ_API_KEY: 'custom_groq',
        DEEPSEEK_API_KEY: 'custom_deepseek',
        TOGETHER_API_KEY: 'custom_together',
        MISTRAL_API_KEY: 'custom_mistral',
        XAI_API_KEY: 'custom_xai',
        FIREWORKS_API_KEY: 'custom_fireworks',
        PERPLEXITY_API_KEY: 'custom_perplexity',
      };
      orchestrator.ensureActiveDefaultProvider(slotMap[updated.envVar]);
      orchestrator.persistNow();
      orchestrator.broadcastProvidersUpdated();
      return Response.json({
        saved: true,
        slot: updated,
        providers: getProviderCapabilities(),
        secretSlots: getSecretSlotStatuses(),
        governance: orchestrator.getSnapshot().governance,
      });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to save API key.', 400);
    }
  }

  const deleteSecretMatch = path.match(/^\/api\/secrets\/([^/]+)$/);
  if (method === 'DELETE' && deleteSecretMatch) {
    const [, slot] = deleteSecretMatch;
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const removed = deleteRuntimeSecret(slot.trim());
      orchestrator.persistNow();
      orchestrator.broadcastProvidersUpdated();
      return Response.json({
        deleted: removed,
        providers: getProviderCapabilities(),
        secretSlots: getSecretSlotStatuses(),
      });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to delete API key.', 400);
    }
  }

  if (method === 'POST' && path === '/api/providers/custom') {
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.name !== 'string' || body.name.trim().length < 2) {
        return errorJson('Provider display name must be at least 2 characters.', 400);
      }
      if (typeof body.baseUrl !== 'string' || body.baseUrl.trim().length < 8) {
        return errorJson('Provide a valid HTTPS API Base URL.', 400);
      }
      const modelsArray = Array.isArray(body.models)
        ? body.models.filter((m): m is string => typeof m === 'string')
        : typeof body.models === 'string'
          ? body.models.split(/[,\n]+/)
          : [];
      const created = registerCustomProvider({
        id: typeof body.id === 'string' ? body.id : undefined,
        name: body.name,
        baseUrl: body.baseUrl,
        apiFormat: (typeof body.apiFormat === 'string' ? body.apiFormat : 'openai_compatible') as CustomApiFormat,
        authEnvVar: (typeof body.authEnvVar === 'string' ? body.authEnvVar : 'CUSTOM_API_KEY') as CustomSecretSlotId,
        authHeaderName:
          body.authHeaderName === 'Authorization' ||
          body.authHeaderName === 'x-api-key' ||
          body.authHeaderName === 'api-key'
            ? body.authHeaderName
            : undefined,
        authScheme: body.authScheme === 'raw' ? 'raw' : 'Bearer',
        models: modelsArray,
        inputPer1MUsd: typeof body.inputPer1MUsd === 'number' ? body.inputPer1MUsd : undefined,
        outputPer1MUsd: typeof body.outputPer1MUsd === 'number' ? body.outputPer1MUsd : undefined,
      });
      orchestrator.ensureActiveDefaultProvider(created.id);
      orchestrator.persistNow();
      orchestrator.broadcastProvidersUpdated();
      return Response.json(
        {
          provider: created,
          providers: getProviderCapabilities(),
          secretSlots: getSecretSlotStatuses(),
        },
        { status: 201 }
      );
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to save custom AI provider.', 400);
    }
  }

  const customProvMatch = path.match(/^\/api\/providers\/custom\/([^/]+)(\/test)?$/);
  if (customProvMatch) {
    const [, id, testSuffix] = customProvMatch;
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    if (!SAFE_ID_RE.test(id) || !id.startsWith('custom_')) {
      return errorJson('Invalid custom provider ID.', 400);
    }
    if (method === 'DELETE' && !testSuffix) {
      try {
        const removed = removeCustomProvider(id);
        if (!removed) return errorJson('Custom provider not found.', 404);
        orchestrator.resetDeletedProviderReferences(id as ModelProviderId);
        orchestrator.broadcastProvidersUpdated();
        return Response.json({
          deleted: true,
          providers: getProviderCapabilities(),
          secretSlots: getSecretSlotStatuses(),
        });
      } catch (err: unknown) {
        return errorJson(err instanceof Error ? err.message : 'Unable to delete custom provider.', 400);
      }
    }
    if (method === 'POST' && testSuffix === '/test') {
      try {
        assertProviderConfigured(id as ModelProviderId);
        const result = await testCustomProviderConnection(id as `custom_${string}`);
        return Response.json(result);
      } catch (err: unknown) {
        return Response.json(
          { ok: false, error: err instanceof Error ? err.message : 'Custom API connection test failed.' },
          { status: 400 }
        );
      }
    }
  }

  if (method === 'POST' && path === '/api/providers/apply-all') {
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.provider !== 'string' || !isValidProviderId(body.provider)) {
        return errorJson('Invalid AI provider.', 400);
      }
      if (typeof body.model !== 'string' || body.model.trim().length < 1 || body.model.length > 120) {
        return errorJson('Valid model ID is required.', 400);
      }
      assertProviderConfigured(body.provider);
      const scope =
        body.scope === 'all' ||
        (typeof body.scope === 'string' && VALID_LOCATIONS.has(body.scope) && body.scope !== 'conference_room')
          ? (body.scope as 'all' | DepartmentId)
          : 'all';
      const result = orchestrator.applyProviderToWorkspace({
        provider: body.provider,
        model: body.model.trim(),
        specialistModel: typeof body.specialistModel === 'string' ? body.specialistModel.trim() : undefined,
        scope,
      });
      return Response.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to apply provider across workspace.';
      return errorJson(msg, msg.includes('not configured') || msg.includes('not set') ? 503 : 400);
    }
  }

  const provModelsMatch = path.match(/^\/api\/providers\/([^/]+)\/models$/);
  if (provModelsMatch && (method === 'POST' || method === 'DELETE')) {
    const [, id] = provModelsMatch;
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    if (!SAFE_ID_RE.test(id) || !isValidProviderId(id)) {
      return errorJson('Invalid provider ID.', 400);
    }
    try {
      const body = await readJsonBody(request);
      if (method === 'POST') {
        const list = Array.isArray(body.models)
          ? body.models.filter((m): m is string => typeof m === 'string')
          : typeof body.model === 'string'
            ? body.model.split(/[,\n]+/)
            : typeof body.models === 'string'
              ? body.models.split(/[,\n]+/)
              : [];
        const result = addModelsToProvider(id, list);
        orchestrator.broadcastProvidersUpdated();
        return Response.json({ ...result, providers: getProviderCapabilities() }, { status: 201 });
      }
      if (typeof body.model !== 'string' || !body.model.trim()) {
        return errorJson('Model ID is required.', 400);
      }
      removeModelFromProvider(id, body.model);
      orchestrator.broadcastProvidersUpdated();
      return Response.json({ removed: true, providers: getProviderCapabilities() });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to update models.', 400);
    }
  }

  const provFetchMatch = path.match(/^\/api\/providers\/([^/]+)\/fetch-models$/);
  if (method === 'POST' && provFetchMatch) {
    const [, id] = provFetchMatch;
    const auth = await authorizeWebRequest(request, ['owner', 'approver'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(id) || !isValidProviderId(id)) {
        return errorJson('Invalid provider ID.', 400);
      }
      const models = await fetchRemoteModelsForProvider(id);
      return Response.json({ models });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to fetch models from provider.', 400);
    }
  }

  // Governance Policy & Executive Access Roles
  if (method === 'PATCH' && path === '/api/governance/policy') {
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      let cleanWebhookUrl: string | undefined;
      if (typeof body.notificationWebhookUrl === 'string') {
        const trimmed = body.notificationWebhookUrl.trim();
        if (trimmed.length > 0) validateSafeCustomBaseUrl(trimmed);
        cleanWebhookUrl = trimmed;
      }
      const updated = orchestrator.updateGovernancePolicy({
        budgetCapUsd: typeof body.budgetCapUsd === 'number' ? body.budgetCapUsd : undefined,
        autoGateOverBudget: typeof body.autoGateOverBudget === 'boolean' ? body.autoGateOverBudget : undefined,
        autoGateHighRisk: typeof body.autoGateHighRisk === 'boolean' ? body.autoGateHighRisk : undefined,
        maxSpecialistsPerDepartment:
          body.maxSpecialistsPerDepartment === 1 || body.maxSpecialistsPerDepartment === 2
            ? body.maxSpecialistsPerDepartment
            : undefined,
        defaultProvider:
          typeof body.defaultProvider === 'string' && isValidProviderId(body.defaultProvider)
            ? body.defaultProvider
            : undefined,
        defaultExecutiveModel:
          typeof body.defaultExecutiveModel === 'string' && body.defaultExecutiveModel.trim().length > 0
            ? body.defaultExecutiveModel.trim()
            : undefined,
        autoFallbackEnabled: typeof body.autoFallbackEnabled === 'boolean' ? body.autoFallbackEnabled : undefined,
        fallbackProvider:
          body.fallbackProvider === ''
            ? ''
            : typeof body.fallbackProvider === 'string' && isValidProviderId(body.fallbackProvider)
              ? body.fallbackProvider
              : undefined,
        fallbackModel: typeof body.fallbackModel === 'string' ? body.fallbackModel.trim() : undefined,
        hardBudgetStop: typeof body.hardBudgetStop === 'boolean' ? body.hardBudgetStop : undefined,
        notificationWebhookUrl: cleanWebhookUrl,
      });
      return Response.json({ governance: updated });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to update governance policy.', 400);
    }
  }

  if (method === 'POST' && path === '/api/governance/members') {
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      const body = await readJsonBody(request);
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.length > 80) {
        return errorJson('Member name must be 2-80 characters.', 400);
      }
      if (typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
        return errorJson('Valid email address is required.', 400);
      }
      const role: ExecutiveRole =
        typeof body.role === 'string' && VALID_ROLES.has(body.role as ExecutiveRole) && body.role !== 'owner'
          ? (body.role as ExecutiveRole)
          : 'observer';
      const members = orchestrator.addExecutiveMember(body.name, body.email, role);
      return Response.json({ executiveMembers: members }, { status: 201 });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to add executive member.', 400);
    }
  }

  const govMemberDeleteMatch = path.match(/^\/api\/governance\/members\/([^/]+)$/);
  if (method === 'DELETE' && govMemberDeleteMatch) {
    const [, id] = govMemberDeleteMatch;
    const auth = await authorizeWebRequest(request, ['owner'], () =>
      orchestrator.getExecutiveMembers()
    );
    if ('errorResponse' in auth) return auth.errorResponse;
    try {
      if (!SAFE_ID_RE.test(id)) return errorJson('Invalid member ID.', 400);
      const members = orchestrator.removeExecutiveMember(id);
      return Response.json({ executiveMembers: members });
    } catch (err: unknown) {
      return errorJson(err instanceof Error ? err.message : 'Unable to remove member.', 400);
    }
  }

  return errorJson(`API route not found: ${method} ${path}`, 404);
}
