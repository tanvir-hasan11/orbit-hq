import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { attachLiveVoiceBridge } from './server/liveVoice.ts';
import { OrbitOfficeOrchestrator } from './server/orchestrator.ts';
import {
  addModelsToProvider,
  assertProviderConfigured,
  fetchRemoteModelsForProvider,
  generateAgentSpeech,
  getProviderCapabilities,
  getSecretSlotStatuses,
  isValidProviderId,
  registerCustomProvider,
  removeCustomProvider,
  removeModelFromProvider,
  testCustomProviderConnection,
} from './server/providers.ts';
import type {
  CustomApiFormat,
  CustomSecretSlotId,
  DepartmentId,
  ExecutiveRole,
  ModelProviderId,
  ScheduleCadence,
  ServerWsMessage,
} from './src/shared/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const VALID_CADENCES = new Set<ScheduleCadence>(['manual', 'every_5m', 'every_15m', 'hourly', 'daily']);
const VALID_ROLES = new Set<ExecutiveRole>(['owner', 'approver', 'observer']);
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

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const liveWss = new WebSocketServer({ noServer: true });

  const broadcast = (message: ServerWsMessage) => {
    const encoded = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(encoded);
      }
    }
  };

  const orchestrator = new OrbitOfficeOrchestrator(broadcast);
  attachLiveVoiceBridge(liveWss, orchestrator);

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (pathname === '/ws/live') {
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        liveWss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (socket) => {
    orchestrator.setConnectedViewers(wss.clients.size);
    const snapshot: ServerWsMessage = {
      type: 'office:snapshot',
      payload: orchestrator.getSnapshot(),
    };
    socket.send(JSON.stringify(snapshot));

    socket.on('close', () => {
      orchestrator.setConnectedViewers(wss.clients.size);
    });

    socket.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as { type?: string };
        if (parsed.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (parsed.type === 'office:sync') {
          socket.send(
            JSON.stringify({
              type: 'office:snapshot',
              payload: orchestrator.getSnapshot(),
            } satisfies ServerWsMessage)
          );
        }
      } catch {
        // Ignore malformed frames
      }
    });
  });

  // Health & State
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'orbit-hq', timestamp: new Date().toISOString() });
  });

  app.get('/api/office/state', (_req, res) => {
    res.json(orchestrator.getSnapshot());
  });

  // Directives
  app.post('/api/directives', (req, res) => {
    try {
      const body = req.body as {
        prompt?: unknown;
        provider?: unknown;
        model?: unknown;
        requireApprovalGate?: unknown;
      };

      if (typeof body.prompt !== 'string' || body.prompt.trim().length < 4 || body.prompt.length > 4000) {
        return res.status(400).json({ error: 'Directive prompt must be between 4 and 4000 characters.' });
      }

      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider)
          ? body.provider
          : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;

      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      assertProviderConfigured(provider);

      const directive = orchestrator.startDirective({
        prompt: body.prompt.trim(),
        provider,
        model,
        requireApprovalGate: Boolean(body.requireApprovalGate),
      });

      return res.status(201).json({ directive });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to start directive.';
      const status = msg.includes('not configured') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  // Autonomous Multi-Turn Meetings (Phase 2)
  app.post('/api/meetings/convene', (req, res) => {
    try {
      const body = req.body as {
        title?: unknown;
        agenda?: unknown;
        location?: unknown;
        participantIds?: unknown;
        rounds?: unknown;
        provider?: unknown;
        model?: unknown;
      };

      if (typeof body.title !== 'string' || body.title.trim().length < 3 || body.title.length > 140) {
        return res.status(400).json({ error: 'Meeting title must be between 3 and 140 characters.' });
      }
      if (typeof body.agenda !== 'string' || body.agenda.trim().length < 4 || body.agenda.length > 1200) {
        return res.status(400).json({ error: 'Meeting agenda must be between 4 and 1200 characters.' });
      }
      if (!Array.isArray(body.participantIds) || body.participantIds.length < 2 || body.participantIds.length > 5) {
        return res.status(400).json({ error: 'Select between 2 and 5 participants.' });
      }
      const participantIds = body.participantIds.filter(
        (id): id is string => typeof id === 'string' && SAFE_ID_RE.test(id)
      );
      if (participantIds.length < 2) {
        return res.status(400).json({ error: 'Provide at least 2 valid employee IDs.' });
      }

      const location =
        typeof body.location === 'string' && VALID_LOCATIONS.has(body.location)
          ? (body.location as 'conference_room' | DepartmentId)
          : 'conference_room';
      const rounds: 1 | 2 = body.rounds === 2 ? 2 : 1;
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider)
          ? body.provider
          : undefined;
      const requestedModel =
        typeof body.model === 'string' && body.model.trim().length > 0 && body.model.length <= 120
          ? body.model.trim()
          : undefined;

      const { provider, model } = orchestrator.resolveExecutionEngine(requestedProvider, requestedModel);
      assertProviderConfigured(provider);

      const meeting = orchestrator.conveneAutonomousMeeting({
        title: body.title,
        agenda: body.agenda,
        location,
        participantIds,
        rounds,
        provider,
        model,
      });

      return res.status(201).json({ meeting });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to convene meeting.';
      const status = msg.includes('not configured') ? 503 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  // Human Approval Decisions
  app.post('/api/approvals/:id/decision', (req, res) => {
    try {
      const approvalId = req.params.id;
      if (!SAFE_ID_RE.test(approvalId)) {
        return res.status(400).json({ error: 'Invalid approval ID.' });
      }
      const body = req.body as { decision?: unknown; note?: unknown };
      if (body.decision !== 'approved' && body.decision !== 'rejected') {
        return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
      }
      const note = typeof body.note === 'string' ? body.note.slice(0, 600) : '';
      const updated = orchestrator.resolveApproval(approvalId, body.decision, note);
      return res.json({ approval: updated });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to resolve approval.';
      return res.status(400).json({ error: msg });
    }
  });

  // Employee Direct Assignment, Config & Memory
  app.post('/api/employees/:id/assign', async (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      const body = req.body as { prompt?: unknown; provider?: unknown; model?: unknown };
      if (typeof body.prompt !== 'string' || body.prompt.trim().length < 2 || body.prompt.length > 3000) {
        return res.status(400).json({ error: 'Task prompt must be between 2 and 3000 characters.' });
      }
      const targetEmployee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
      if (!targetEmployee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider)
          ? body.provider
          : undefined;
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
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to execute direct assignment.';
      const status = msg.includes('not configured') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  // Direct 1-on-1 Multi-Turn Agent Conversation & Voice TTS
  app.post('/api/employees/:id/chat', async (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      const body = req.body as { message?: unknown; provider?: unknown; model?: unknown };
      if (typeof body.message !== 'string' || body.message.trim().length < 1 || body.message.length > 3000) {
        return res.status(400).json({ error: 'Message must be between 1 and 3000 characters.' });
      }
      const targetEmployee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
      if (!targetEmployee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider)
          ? body.provider
          : undefined;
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
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to talk to AI employee.';
      const status = msg.includes('not configured') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/employees/:id/chat', (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      orchestrator.clearEmployeeChat(employeeId);
      return res.json({ cleared: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to clear conversation.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/employees/:id/speak', async (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      const body = req.body as { text?: unknown };
      if (typeof body.text !== 'string' || body.text.trim().length < 1 || body.text.length > 1500) {
        return res.status(400).json({ error: 'Speech text must be between 1 and 1500 characters.' });
      }
      const employee = orchestrator.getSnapshot().employees.find((e) => e.id === employeeId);
      if (!employee) {
        return res.status(404).json({ error: 'Employee not found.' });
      }
      assertProviderConfigured('gemini');

      const speech = await generateAgentSpeech({
        employeeId: employee.id,
        role: employee.role,
        text: body.text.trim(),
      });
      return res.json(speech);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to synthesize agent voice.';
      const status = msg.includes('not configured') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  app.patch('/api/employees/:id/config', (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      const body = req.body as { provider?: unknown; modelId?: unknown };
      if (typeof body.provider !== 'string' || !isValidProviderId(body.provider)) {
        return res.status(400).json({ error: 'Invalid model provider.' });
      }
      if (typeof body.modelId !== 'string' || body.modelId.trim().length < 1 || body.modelId.length > 120) {
        return res.status(400).json({ error: 'Invalid model ID.' });
      }
      const employee = orchestrator.updateEmployeeConfig(
        employeeId,
        body.provider,
        body.modelId.trim()
      );
      return res.json({ employee });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to update employee config.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/employees/:id/memory', (req, res) => {
    try {
      const employeeId = req.params.id;
      if (!SAFE_ID_RE.test(employeeId)) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }
      const body = req.body as { summary?: unknown };
      if (typeof body.summary !== 'string' || body.summary.trim().length < 2 || body.summary.length > 1800) {
        return res.status(400).json({ error: 'Memory entry must be between 2 and 1800 characters.' });
      }
      const memory = orchestrator.addManualMemory(employeeId, body.summary);
      return res.status(201).json({ memory });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to save memory entry.';
      return res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/employees/:id/memory/:memoryId', (req, res) => {
    try {
      const { id, memoryId } = req.params;
      if (!SAFE_ID_RE.test(id) || !SAFE_ID_RE.test(memoryId)) {
        return res.status(400).json({ error: 'Invalid identifier.' });
      }
      const employee = orchestrator.deleteEmployeeMemory(id, memoryId);
      return res.json({ employee });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to remove memory.';
      return res.status(400).json({ error: msg });
    }
  });

  // Scheduled Workflows (Phase 3)
  app.post('/api/workflows', (req, res) => {
    try {
      const body = req.body as {
        name?: unknown;
        prompt?: unknown;
        cadence?: unknown;
        provider?: unknown;
        model?: unknown;
        requireApprovalGate?: unknown;
      };
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.length > 140) {
        return res.status(400).json({ error: 'Workflow name must be between 2 and 140 characters.' });
      }
      if (typeof body.prompt !== 'string' || body.prompt.trim().length < 4 || body.prompt.length > 4000) {
        return res.status(400).json({ error: 'Workflow prompt must be between 4 and 4000 characters.' });
      }
      const cadence: ScheduleCadence =
        typeof body.cadence === 'string' && VALID_CADENCES.has(body.cadence as ScheduleCadence)
          ? (body.cadence as ScheduleCadence)
          : 'manual';
      const requestedProvider =
        typeof body.provider === 'string' && isValidProviderId(body.provider)
          ? body.provider
          : undefined;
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
      });
      return res.status(201).json({ workflow });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to create workflow.';
      return res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/workflows/:id', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid workflow ID.' });
      const body = req.body as { enabled?: unknown };
      if (typeof body.enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean.' });
      }
      const workflow = orchestrator.toggleWorkflow(id, body.enabled);
      return res.json({ workflow });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to update workflow.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/workflows/:id/run', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid workflow ID.' });
      const wf = orchestrator.getSnapshot().workflows.find((w) => w.id === id);
      if (wf) {
        assertProviderConfigured(wf.provider);
      }
      const directive = orchestrator.triggerWorkflow(id, false);
      return res.status(201).json({ directive });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to run workflow.';
      const status = msg.includes('not configured') ? 503 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/workflows/:id', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid workflow ID.' });
      orchestrator.deleteWorkflow(id);
      return res.json({ deleted: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to delete workflow.';
      return res.status(400).json({ error: msg });
    }
  });

  // Universal Custom AI API Provider Management & Workspace-Wide Switching
  app.get('/api/providers', (_req, res) => {
    res.json({
      providers: getProviderCapabilities(),
      secretSlots: getSecretSlotStatuses(),
      governance: orchestrator.getSnapshot().governance,
    });
  });

  app.post('/api/providers/custom', (req, res) => {
    try {
      const body = req.body as {
        id?: unknown;
        name?: unknown;
        baseUrl?: unknown;
        apiFormat?: unknown;
        authEnvVar?: unknown;
        authHeaderName?: unknown;
        authScheme?: unknown;
        models?: unknown;
        inputPer1MUsd?: unknown;
        outputPer1MUsd?: unknown;
      };

      if (typeof body.name !== 'string' || body.name.trim().length < 2) {
        return res.status(400).json({ error: 'Provider display name must be at least 2 characters.' });
      }
      if (typeof body.baseUrl !== 'string' || body.baseUrl.trim().length < 8) {
        return res.status(400).json({ error: 'Provide a valid HTTPS API Base URL.' });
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
        apiFormat: (typeof body.apiFormat === 'string'
          ? body.apiFormat
          : 'openai_compatible') as CustomApiFormat,
        authEnvVar: (typeof body.authEnvVar === 'string'
          ? body.authEnvVar
          : 'CUSTOM_API_KEY') as CustomSecretSlotId,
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

      orchestrator.broadcastProvidersUpdated();
      return res.status(201).json({
        provider: created,
        providers: getProviderCapabilities(),
        secretSlots: getSecretSlotStatuses(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to save custom AI provider.';
      return res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/providers/custom/:id', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id) || !id.startsWith('custom_')) {
        return res.status(400).json({ error: 'Invalid custom provider ID.' });
      }
      const removed = removeCustomProvider(id);
      if (!removed) {
        return res.status(404).json({ error: 'Custom provider not found.' });
      }
      orchestrator.resetDeletedProviderReferences(id as ModelProviderId);
      orchestrator.broadcastProvidersUpdated();
      return res.json({
        deleted: true,
        providers: getProviderCapabilities(),
        secretSlots: getSecretSlotStatuses(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to delete custom provider.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/providers/custom/:id/test', async (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id) || !id.startsWith('custom_')) {
        return res.status(400).json({ error: 'Invalid custom provider ID.' });
      }
      assertProviderConfigured(id as ModelProviderId);
      const result = await testCustomProviderConnection(id as `custom_${string}`);
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Custom API connection test failed.';
      return res.status(400).json({ ok: false, error: msg });
    }
  });

  app.post('/api/providers/apply-all', (req, res) => {
    try {
      const body = req.body as {
        provider?: unknown;
        model?: unknown;
        specialistModel?: unknown;
        scope?: unknown;
      };
      if (typeof body.provider !== 'string' || !isValidProviderId(body.provider)) {
        return res.status(400).json({ error: 'Invalid AI provider.' });
      }
      if (typeof body.model !== 'string' || body.model.trim().length < 1 || body.model.length > 120) {
        return res.status(400).json({ error: 'Valid model ID is required.' });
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

      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to apply provider across workspace.';
      const status = msg.includes('not configured') || msg.includes('not set') ? 503 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  app.post('/api/providers/:id/models', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id) || !isValidProviderId(id)) {
        return res.status(400).json({ error: 'Invalid provider ID.' });
      }
      const body = req.body as { models?: unknown; model?: unknown };
      const list = Array.isArray(body.models)
        ? body.models.filter((m): m is string => typeof m === 'string')
        : typeof body.model === 'string'
          ? body.model.split(/[,\n]+/)
          : typeof body.models === 'string'
            ? body.models.split(/[,\n]+/)
            : [];

      const result = addModelsToProvider(id, list);
      orchestrator.broadcastProvidersUpdated();
      return res.status(201).json({
        ...result,
        providers: getProviderCapabilities(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to add model.';
      return res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/providers/:id/models', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id) || !isValidProviderId(id)) {
        return res.status(400).json({ error: 'Invalid provider ID.' });
      }
      const body = req.body as { model?: unknown };
      if (typeof body.model !== 'string' || !body.model.trim()) {
        return res.status(400).json({ error: 'Model ID is required.' });
      }
      removeModelFromProvider(id, body.model);
      orchestrator.broadcastProvidersUpdated();
      return res.json({
        removed: true,
        providers: getProviderCapabilities(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to remove model.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/providers/:id/fetch-models', async (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id) || !isValidProviderId(id)) {
        return res.status(400).json({ error: 'Invalid provider ID.' });
      }
      const models = await fetchRemoteModelsForProvider(id);
      return res.json({ models });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch models from provider.';
      return res.status(400).json({ error: msg });
    }
  });

  // Governance Policy & Executive Access Roles (Phase 3)
  app.patch('/api/governance/policy', (req, res) => {
    try {
      const body = req.body as {
        budgetCapUsd?: unknown;
        autoGateOverBudget?: unknown;
        autoGateHighRisk?: unknown;
        maxSpecialistsPerDepartment?: unknown;
        defaultProvider?: unknown;
        defaultExecutiveModel?: unknown;
        autoFallbackEnabled?: unknown;
        fallbackProvider?: unknown;
        fallbackModel?: unknown;
      };
      const updated = orchestrator.updateGovernancePolicy({
        budgetCapUsd: typeof body.budgetCapUsd === 'number' ? body.budgetCapUsd : undefined,
        autoGateOverBudget:
          typeof body.autoGateOverBudget === 'boolean' ? body.autoGateOverBudget : undefined,
        autoGateHighRisk:
          typeof body.autoGateHighRisk === 'boolean' ? body.autoGateHighRisk : undefined,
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
        autoFallbackEnabled:
          typeof body.autoFallbackEnabled === 'boolean' ? body.autoFallbackEnabled : undefined,
        fallbackProvider:
          body.fallbackProvider === ''
            ? ''
            : typeof body.fallbackProvider === 'string' && isValidProviderId(body.fallbackProvider)
              ? body.fallbackProvider
              : undefined,
        fallbackModel:
          typeof body.fallbackModel === 'string' ? body.fallbackModel.trim() : undefined,
      });
      return res.json({ governance: updated });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to update governance policy.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/governance/members', (req, res) => {
    try {
      const body = req.body as { name?: unknown; email?: unknown; role?: unknown };
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.length > 80) {
        return res.status(400).json({ error: 'Member name must be 2-80 characters.' });
      }
      if (typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
        return res.status(400).json({ error: 'Valid email address is required.' });
      }
      const role: ExecutiveRole =
        typeof body.role === 'string' && VALID_ROLES.has(body.role as ExecutiveRole) && body.role !== 'owner'
          ? (body.role as ExecutiveRole)
          : 'observer';
      const members = orchestrator.addExecutiveMember(body.name, body.email, role);
      return res.status(201).json({ executiveMembers: members });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to add executive member.';
      return res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/governance/members/:id', (req, res) => {
    try {
      const id = req.params.id;
      if (!SAFE_ID_RE.test(id)) return res.status(400).json({ error: 'Invalid member ID.' });
      const members = orchestrator.removeExecutiveMember(id);
      return res.json({ executiveMembers: members });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to remove member.';
      return res.status(400).json({ error: msg });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ORBIT HQ server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start ORBIT HQ server:', err);
  process.exit(1);
});
