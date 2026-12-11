import { DurableObject } from 'cloudflare:workers';
import { handleOrbitApiRequest } from '../server/apiRouter.ts';
import { authenticateTokenOrDev } from '../server/auth.ts';
import { type LiveClientSocket, startLiveVoiceBridgeSession } from '../server/liveVoice.ts';
import { OrbitOfficeOrchestrator } from '../server/orchestrator.ts';
import type { OrbitStateStore, PersistedOrbitState } from '../server/storageTypes.ts';
import type { ServerWsMessage } from '../src/shared/types.ts';

function syncEnvToProcess(env: Env): void {
  const record = env as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string' && value.length > 0 && !process.env[key]) {
      process.env[key] = value;
    }
  }
}

/**
 * Persists ORBIT HQ snapshots inside Durable Object SQLite storage.
 */
class DurableObjectSqliteStore implements OrbitStateStore {
  private readonly ctx: DurableObjectState;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFlush: Promise<void> | null = null;
  private resolvePendingFlush: (() => void) | null = null;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  public initSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS directives_log (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_docs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        department_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        directive_id TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        latency_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  public loadState(): PersistedOrbitState {
    try {
      const rows = this.ctx.storage.sql
        .exec<{ value: string }>('SELECT value FROM kv_state WHERE key = ?', 'orbit_snapshot_v1')
        .toArray();
      const raw = rows[0]?.value;
      if (!raw) return {};
      return JSON.parse(raw) as PersistedOrbitState;
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'do_sqlite_load_error',
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return {};
    }
  }

  public saveStateImmediate(state: PersistedOrbitState): void {
    try {
      const encoded = JSON.stringify(state);
      const nowIso = new Date().toISOString();
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          `INSERT INTO kv_state (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          'orbit_snapshot_v1',
          encoded,
          nowIso
        );

        if (Array.isArray(state.directives)) {
          for (const d of state.directives.slice(-60)) {
            this.ctx.storage.sql.exec(
              `INSERT INTO directives_log (id, title, status, provider, model, total_tokens, estimated_cost_usd, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET status=excluded.status, total_tokens=excluded.total_tokens, estimated_cost_usd=excluded.estimated_cost_usd, updated_at=excluded.updated_at`,
              d.id,
              d.title,
              d.status,
              d.provider,
              d.model,
              d.totalTokens,
              d.estimatedCostUsd,
              d.createdAt,
              d.updatedAt
            );
          }
        }

        if (Array.isArray(state.knowledgeArtifacts)) {
          this.ctx.storage.sql.exec('DELETE FROM knowledge_docs');
          for (const k of state.knowledgeArtifacts) {
            this.ctx.storage.sql.exec(
              `INSERT INTO knowledge_docs (id, title, department_id, content, created_by, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              k.id,
              k.title,
              k.departmentId,
              k.content,
              k.createdBy,
              k.updatedAt
            );
          }
        }

        if (Array.isArray(state.usageLedger)) {
          for (const u of state.usageLedger.slice(0, 120)) {
            this.ctx.storage.sql.exec(
              `INSERT OR IGNORE INTO usage_events (id, directive_id, employee_id, department_id, provider, model, total_tokens, estimated_cost_usd, latency_ms, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              u.id,
              u.directiveId,
              u.employeeId,
              u.departmentId,
              u.provider,
              u.model,
              u.totalTokens,
              u.estimatedCostUsd,
              u.latencyMs,
              u.createdAt
            );
          }
        }
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'do_sqlite_save_error',
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  public scheduleSave(getState: () => PersistedOrbitState, delayMs = 200): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    if (!this.pendingFlush) {
      this.pendingFlush = new Promise<void>((resolve) => {
        this.resolvePendingFlush = resolve;
      });
      this.ctx.waitUntil(this.pendingFlush);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this.saveStateImmediate(getState());
      } finally {
        const done = this.resolvePendingFlush;
        this.pendingFlush = null;
        this.resolvePendingFlush = null;
        done?.();
      }
    }, Math.min(delayMs, 250));
  }

  public close(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const done = this.resolvePendingFlush;
    this.pendingFlush = null;
    this.resolvePendingFlush = null;
    done?.();
  }
}

function adaptStandardWebSocket(ws: WebSocket): LiveClientSocket {
  let open = true;
  return {
    isOpen: () => open && ws.readyState === WebSocket.OPEN,
    send: (data) => {
      if (open && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    },
    close: () => {
      open = false;
      try {
        ws.close();
      } catch {
        // Ignore close errors
      }
    },
    onMessage: (handler) => {
      ws.addEventListener('message', (event) => {
        handler(typeof event.data === 'string' ? event.data : String(event.data));
      });
    },
    onClose: (handler) => {
      const done = () => {
        open = false;
        handler();
      };
      ws.addEventListener('close', done);
      ws.addEventListener('error', done);
    },
  };
}

/**
 * Stateful ORBIT HQ coordinator Durable Object holding SQLite state and WebSocket sessions.
 */
export class OrbitHqDO extends DurableObject<Env> {
  private readonly store: DurableObjectSqliteStore;
  private orchestrator!: OrbitOfficeOrchestrator;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    syncEnvToProcess(env);
    this.store = new DurableObjectSqliteStore(ctx);

    ctx.blockConcurrencyWhile(async () => {
      this.store.initSchema();
      this.orchestrator = new OrbitOfficeOrchestrator(
        (message: ServerWsMessage) => this.broadcast(message),
        this.store
      );
      this.orchestrator.setConnectedViewers(this.ctx.getWebSockets('office').length);
      await this.syncWorkflowAlarm();
    });
  }

  private broadcast(message: ServerWsMessage): void {
    const encoded = JSON.stringify(message);
    for (const client of this.ctx.getWebSockets('office')) {
      try {
        client.send(encoded);
      } catch {
        // Ignore closed socket during broadcast
      }
    }
  }

  private async syncWorkflowAlarm(): Promise<void> {
    const activeTimes = this.orchestrator
      .getSnapshot()
      .workflows.filter((w) => w.enabled && w.cadence !== 'manual' && w.nextRunAt)
      .map((w) => new Date(w.nextRunAt as string).getTime())
      .filter((ts) => Number.isFinite(ts));

    if (activeTimes.length === 0) {
      return;
    }
    const nextRun = Math.max(Date.now() + 5_000, Math.min(...activeTimes));
    await this.ctx.storage.setAlarm(nextRun);
  }

  public override async alarm(): Promise<void> {
    syncEnvToProcess(this.env);
    this.orchestrator.runWorkflowSchedulerTick();
    await this.syncWorkflowAlarm();
  }

  public override async fetch(request: Request): Promise<Response> {
    syncEnvToProcess(this.env);
    const url = new URL(request.url);

    if (url.pathname === '/ws' || url.pathname === '/ws/live') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade request.', { status: 426 });
      }

      try {
        const token = url.searchParams.get('token') ?? undefined;
        await authenticateTokenOrDev(token, this.orchestrator.getExecutiveMembers());
      } catch {
        return new Response('Unauthorized', { status: 401 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      if (url.pathname === '/ws') {
        this.ctx.acceptWebSocket(server, ['office']);
        this.orchestrator.setConnectedViewers(this.ctx.getWebSockets('office').length);
        const snapshotMsg: ServerWsMessage = {
          type: 'office:snapshot',
          payload: this.orchestrator.getSnapshot(),
        };
        server.send(JSON.stringify(snapshotMsg));
      } else {
        server.accept();
        const employeeId = (url.searchParams.get('employeeId') ?? '').trim();
        this.ctx.waitUntil(
          startLiveVoiceBridgeSession(adaptStandardWebSocket(server), this.orchestrator, employeeId)
        );
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.startsWith('/api/')) {
      const response = await handleOrbitApiRequest(request, this.orchestrator);
      if (url.pathname.startsWith('/api/workflows')) {
        this.ctx.waitUntil(this.syncWorkflowAlarm());
      }
      return response;
    }

    return new Response('Not found', { status: 404 });
  }

  public override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    try {
      const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
      const parsed = JSON.parse(text) as { type?: string };
      if (parsed.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } else if (parsed.type === 'office:sync') {
        ws.send(
          JSON.stringify({
            type: 'office:snapshot',
            payload: this.orchestrator.getSnapshot(),
          } satisfies ServerWsMessage)
        );
      }
    } catch {
      // Ignore malformed frames
    }
  }

  public override webSocketClose(ws: WebSocket): void {
    try {
      ws.close();
    } catch {
      // Ignore close error
    }
    const remaining = Math.max(0, this.ctx.getWebSockets('office').length - 1);
    this.orchestrator.setConnectedViewers(remaining);
  }

  public override webSocketError(ws: WebSocket): void {
    try {
      ws.close();
    } catch {
      // Ignore close error
    }
    this.orchestrator.setConnectedViewers(this.ctx.getWebSockets('office').length);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname === '/ws/live') {
      const stub = env.ORBIT_HQ_DO.getByName('default-hq');
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
