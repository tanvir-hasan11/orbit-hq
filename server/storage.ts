import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { OrbitStateStore, PersistedOrbitState } from './storageTypes.ts';

export type { OrbitStateStore, PersistedOrbitState };

export class OrbitSqliteStore implements OrbitStateStore {
  private db: DatabaseSync | null = null;
  private dbPath: string;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dbPath = path.resolve(process.cwd(), 'data', 'orbit-state.db')) {
    this.dbPath = dbPath;
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.db = new DatabaseSync(dbPath);
      this.db.exec(`
        PRAGMA journal_mode = WAL;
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
    } catch (err) {
      console.warn(`OrbitSqliteStore falling back to memory-only (${this.dbPath}):`, err);
      this.db = null;
    }
  }

  public loadState(): PersistedOrbitState {
    if (!this.db) return {};
    try {
      const row = this.db
        .prepare('SELECT value FROM kv_state WHERE key = ?')
        .get('orbit_snapshot_v1') as { value?: string } | undefined;
      if (!row?.value) return {};
      return JSON.parse(row.value) as PersistedOrbitState;
    } catch (err) {
      console.warn('OrbitSqliteStore could not parse saved state:', err);
      return {};
    }
  }

  public saveStateImmediate(state: PersistedOrbitState): void {
    if (!this.db) return;
    try {
      const encoded = JSON.stringify(state);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db
          .prepare(
            `INSERT INTO kv_state (key, value, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
          .run('orbit_snapshot_v1', encoded, new Date().toISOString());

        if (Array.isArray(state.directives)) {
          const stmt = this.db.prepare(
            `INSERT INTO directives_log (id, title, status, provider, model, total_tokens, estimated_cost_usd, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET status=excluded.status, total_tokens=excluded.total_tokens, estimated_cost_usd=excluded.estimated_cost_usd, updated_at=excluded.updated_at`
          );
          for (const d of state.directives.slice(-60)) {
            stmt.run(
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
          this.db.exec('DELETE FROM knowledge_docs');
          const stmt = this.db.prepare(
            `INSERT INTO knowledge_docs (id, title, department_id, content, created_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          );
          for (const k of state.knowledgeArtifacts) {
            stmt.run(k.id, k.title, k.departmentId, k.content, k.createdBy, k.updatedAt);
          }
        }

        if (Array.isArray(state.usageLedger)) {
          const stmt = this.db.prepare(
            `INSERT OR IGNORE INTO usage_events (id, directive_id, employee_id, department_id, provider, model, total_tokens, estimated_cost_usd, latency_ms, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const u of state.usageLedger.slice(0, 120)) {
            stmt.run(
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

        this.db.exec('COMMIT');
      } catch (innerErr) {
        this.db.exec('ROLLBACK');
        throw innerErr;
      }
    } catch (err) {
      console.warn('OrbitSqliteStore failed to persist state:', err);
    }
  }

  public scheduleSave(getState: () => PersistedOrbitState, delayMs = 450): void {
    if (!this.db) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveStateImmediate(getState());
    }, delayMs);
    this.saveTimer.unref?.();
  }

  public close(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      this.db?.close();
    } catch {
      // Ignore close error
    }
    this.db = null;
  }
}
