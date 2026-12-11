import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyFirestoreRulesInvariants } from '../firestore.rules.test.ts';
import { DEPARTMENTS, buildInitialEmployees } from '../src/shared/orgData.ts';
import { handleOrbitApiRequest } from './apiRouter.ts';
import { authenticateTokenOrDev, createRateLimiter } from './auth.ts';
import { OrbitOfficeOrchestrator } from './orchestrator.ts';
import {
  parseJsonLenient,
  registerCustomProvider,
  removeCustomProvider,
  validateSafeCustomBaseUrl,
  wrapPcm16AsWav,
} from './providers.ts';
import { searchKnowledgeSemantic } from './rag.ts';
import { OrbitSqliteStore } from './storage.ts';
import { runAgentToolAsync } from './tools.ts';

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-test-'));
  return path.join(dir, 'orbit-state.db');
}

test('OrbitSqliteStore saves and loads workspace state snapshot cleanly', () => {
  const dbPath = makeTempDbPath();
  const store = new OrbitSqliteStore(dbPath);
  const sample = {
    governance: {
      budgetCapUsd: 9.5,
      autoGateOverBudget: false,
      autoGateHighRisk: true,
      maxSpecialistsPerDepartment: 2 as const,
      defaultProvider: 'gemini' as const,
      defaultExecutiveModel: 'gemini-4-hydrogen',
      hardBudgetStop: true,
    },
    executiveMembers: [],
    workflows: [],
    directives: [],
    approvals: [],
    meetings: [],
    usageLedger: [],
    toolExecutions: [],
    knowledgeArtifacts: [],
    agentChats: {},
    customProviders: [],
    employees: [
      {
        id: 'emp-ceo-01',
        modelProvider: 'gemini' as const,
        modelId: 'gemini-4-hydrogen',
        memory: [],
        taskHistory: [],
      },
    ],
  };

  store.saveStateImmediate(sample);
  const loaded = store.loadState();
  assert.ok(loaded);
  assert.equal(loaded.governance?.budgetCapUsd, 9.5);
  assert.equal(loaded.governance?.hardBudgetStop, true);
  assert.equal(loaded.employees?.[0]?.id, 'emp-ceo-01');
  store.close();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test('Orchestrator persists manual memory category, Knowledge Vault CRUD, and workflow provider cleanup', () => {
  const dbPath = makeTempDbPath();
  const orchestrator = new OrbitOfficeOrchestrator(() => {}, new OrbitSqliteStore(dbPath));

  const mem = orchestrator.addManualMemory(
    'emp-ceo-01',
    'Prioritize SOC-2 deliverables before public launch.',
    'decision'
  );
  assert.equal(mem.category, 'decision');
  const ceo = orchestrator.getSnapshot().employees.find((e) => e.id === 'emp-ceo-01');
  assert.equal(ceo?.memory[0]?.category, 'decision');

  const doc = orchestrator.createKnowledgeArtifact({
    title: 'Q4 Pricing Policy',
    content: 'Enterprise tier starts at $1,200/mo with dedicated SLA.',
    departmentId: 'sales',
    tags: ['pricing', 'sla'],
    createdBy: 'owner@orbit.test',
  });
  assert.equal(orchestrator.getSnapshot().knowledgeArtifacts.length, 1);
  assert.equal(doc.tags[0], 'pricing');
  orchestrator.deleteKnowledgeArtifact(doc.id);
  assert.equal(orchestrator.getSnapshot().knowledgeArtifacts.length, 0);

  const custom = registerCustomProvider({
    name: 'Test Custom Gateway',
    baseUrl: 'https://api.example.com/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'CUSTOM_API_KEY',
    models: ['test-model-alpha'],
  });
  const wf = orchestrator.createWorkflow({
    name: 'Custom Route Check',
    prompt: 'Summarize weekly revenue pacing.',
    cadence: 'manual',
    provider: custom.id,
    model: 'test-model-alpha',
    requireApprovalGate: false,
    followUpMeeting: true,
  });
  assert.equal(wf.provider, custom.id);

  removeCustomProvider(custom.id);
  orchestrator.resetDeletedProviderReferences(custom.id);
  const updatedWf = orchestrator.getSnapshot().workflows.find((w) => w.id === wf.id);
  assert.ok(updatedWf);
  assert.notEqual(updatedWf.provider, custom.id);

  orchestrator.close();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test('wrapPcm16AsWav writes valid 44-byte RIFF/WAVE header around PCM samples', () => {
  const pcm = Buffer.alloc(64, 0x1a);
  const wav = wrapPcm16AsWav(pcm, 24000, 1);
  assert.equal(wav.length, 44 + 64);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 64);
});

test('validateSafeCustomBaseUrl blocks SSRF private/loopback/metadata targets and non-HTTPS URLs', () => {
  assert.throws(() => validateSafeCustomBaseUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(() => validateSafeCustomBaseUrl('https://127.0.0.1:8080/v1'));
  assert.throws(() => validateSafeCustomBaseUrl('https://10.0.0.4/v1'));
  assert.throws(() => validateSafeCustomBaseUrl('http://api.openai.com/v1'));
  const ok = validateSafeCustomBaseUrl('https://api.openai.com/v1');
  assert.equal(ok.hostname, 'api.openai.com');
});

test('authenticateTokenOrDev and createRateLimiter enforce access and request limits', async () => {
  const actor = await authenticateTokenOrDev(undefined, [
    {
      id: 'exec-owner',
      name: 'Founder',
      email: 'founder@orbit.test',
      role: 'owner',
      addedAt: new Date().toISOString(),
    },
  ]);
  assert.equal(actor.role, 'owner');
  assert.equal(actor.isDevBypass, true);

  const limiter = createRateLimiter(2, 10_000);
  let nextCount = 0;
  let lastStatus = 200;
  const fakeReq = { ip: '1.2.3.4', socket: { remoteAddress: '1.2.3.4' } } as never;
  const fakeRes = {
    status(code: number) {
      lastStatus = code;
      return { json: () => null };
    },
  } as never;

  limiter(fakeReq, fakeRes, () => {
    nextCount += 1;
  });
  limiter(fakeReq, fakeRes, () => {
    nextCount += 1;
  });
  limiter(fakeReq, fakeRes, () => {
    nextCount += 1;
  });

  assert.equal(nextCount, 2);
  assert.equal(lastStatus, 429);
});

test('firestore.rules satisfies Dirty Dozen security invariants', () => {
  verifyFirestoreRulesInvariants();
});

test('Semantic RAG ranks matching Knowledge Vault entries and consult_colleague delegates cleanly', async () => {
  const hits = searchKnowledgeSemantic(
    'enterprise kubernetes security sla compliance',
    [
      {
        id: 'k1',
        title: 'Holiday Lunch Menu',
        content: 'Catering tacos and salads on Friday.',
        departmentId: 'ops',
        tags: ['office'],
        createdBy: 'Admin',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'k2',
        title: 'Enterprise SOC-2 & Kubernetes SLA Policy',
        content: 'All multi-tenant clusters require zero-trust RBAC and 99.98% uptime SLAs.',
        departmentId: 'eng',
        tags: ['security', 'sla'],
        createdBy: 'CISO',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    'eng',
    2
  );
  assert.equal(hits[0]?.id, 'k2');

  const employees = buildInitialEmployees();
  const res = await runAgentToolAsync(
    'consult_colleague',
    { targetQuery: 'finance', question: 'Confirm enterprise discount threshold' },
    {
      directiveId: 'dir-test',
      employee: employees[0],
      departments: DEPARTMENTS,
      employees,
      usageLedger: [],
      approvals: [],
      onConsultColleague: async ({ targetQuery, question }) =>
        `Consulted ${targetQuery}: approved up to 15% for "${question}"`,
    }
  );
  assert.match(res.outputText, /15%/);
});

test('In-app API secret vault masks previews, configures OpenRouter automatically, and cleans up', async () => {
  const dbPath = makeTempDbPath();
  const orchestrator = new OrbitOfficeOrchestrator(() => {}, new OrbitSqliteStore(dbPath));

  const saveRes = await handleOrbitApiRequest(
    new Request('http://localhost/api/secrets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slot: 'OPENROUTER_API_KEY', value: 'sk-or-v1-testsecret9876' }),
    }),
    orchestrator
  );
  assert.equal(saveRes.status, 200);
  const saveJson = (await saveRes.json()) as {
    saved: boolean;
    slot: { envVar: string; configured: boolean; maskedPreview?: string };
    providers: Array<{ id: string; configured: boolean }>;
  };
  assert.equal(saveJson.saved, true);
  assert.equal(saveJson.slot.configured, true);
  assert.equal(saveJson.slot.maskedPreview, '••••9876');
  assert.equal(JSON.stringify(saveJson).includes('sk-or-v1-testsecret9876'), false);
  assert.equal(saveJson.providers.find((p) => p.id === 'custom_openrouter')?.configured, true);

  const delRes = await handleOrbitApiRequest(
    new Request('http://localhost/api/secrets/OPENROUTER_API_KEY', { method: 'DELETE' }),
    orchestrator
  );
  assert.equal(delRes.status, 200);
  const delJson = (await delRes.json()) as {
    deleted: boolean;
    secretSlots: Array<{ envVar: string; configured: boolean }>;
  };
  assert.equal(delJson.deleted, true);
  assert.equal(
    delJson.secretSlots.find((s) => s.envVar === 'OPENROUTER_API_KEY')?.configured,
    false
  );

  orchestrator.close();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test('parseJsonLenient strips reasoning tags, code fences, and trailing commas', () => {
  const raw = `<think>Reasoning about departments...\n{"wrong": true}</think>\n\`\`\`json\n{\n  "title": "All Dept Launch",\n  "departmentAssignments": [{"departmentId": "eng",},],\n}\n\`\`\``;
  const parsed = parseJsonLenient<{ title: string; departmentAssignments: Array<{ departmentId: string }> }>(raw);
  assert.equal(parsed.title, 'All Dept Launch');
  assert.equal(parsed.departmentAssignments[0]?.departmentId, 'eng');
});

test('Interactive boardroom convenes all 8 department leads, keeps room open, and concludes cleanly', async () => {
  const dbPath = makeTempDbPath();
  const store = new OrbitSqliteStore(dbPath);
  const orchestrator = new OrbitOfficeOrchestrator(() => {}, store);
  const allHeads = orchestrator.getSnapshot().departments.map((d) => d.managerId);
  assert.equal(allHeads.length, 8);

  const conveneRes = await handleOrbitApiRequest(
    new Request('http://localhost/api/meetings/convene', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'All 8 Dept Leads Interactive Boardroom',
        agenda: '',
        location: 'conference_room',
        participantIds: allHeads,
        rounds: 1,
        mode: 'interactive',
      }),
    }),
    orchestrator
  );
  assert.equal(conveneRes.status, 201);
  const conveneJson = (await conveneRes.json()) as {
    meeting: { id: string; mode: string; active: boolean; participantIds: string[] };
  };
  assert.equal(conveneJson.meeting.mode, 'interactive');
  assert.equal(conveneJson.meeting.active, true);
  assert.equal(conveneJson.meeting.participantIds.length, 8);

  const concludeRes = await handleOrbitApiRequest(
    new Request(`http://localhost/api/meetings/${conveneJson.meeting.id}/conclude`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
    orchestrator
  );
  assert.equal(concludeRes.status, 200);
  const concludeJson = (await concludeRes.json()) as {
    meeting: { active: boolean; minutesSummary?: string };
  };
  assert.equal(concludeJson.meeting.active, false);
  assert.ok((concludeJson.meeting.minutesSummary ?? '').length > 0);

  orchestrator.close();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});
