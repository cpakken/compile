import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import type {
  AccessChangedReason,
  AccessRequestRecord,
  AccessRequestStatus,
  AccessRuleEffect,
  AccessRuleRecord,
  BackupRunRecord,
} from './contracts'

export interface ControlStateOptions {
  onAccessChanged?: (reason: AccessChangedReason) => void
}

interface AccessRequestRow {
  id: string
  address: string
  label: string
  reason: string | null
  status: AccessRequestStatus
  created_at: number
  decided_at: number | null
}

interface AccessRuleRow {
  id: string
  address: string
  label: string
  effect: AccessRuleEffect
  created_at: number
  last_seen_at: number | null
}

interface BackupRunRow {
  id: string
  backup_id: string | null
  started_at: number
  completed_at: number | null
  status: BackupRunRecord['status']
  size: number | null
  error: string | null
}

const LAST_SEEN_WRITE_INTERVAL_MS = 60_000

export class ControlState {
  readonly #database: Database
  readonly #lastSeenWrites = new Map<string, number>()
  readonly #onAccessChanged: ((reason: AccessChangedReason) => void) | undefined

  constructor(databasePath: string, options: ControlStateOptions = {}) {
    this.#onAccessChanged = options.onAccessChanged
    mkdirSync(dirname(databasePath), { recursive: true })
    this.#database = new Database(databasePath, { create: true, strict: true })
    this.#database.run('PRAGMA foreign_keys = ON')
    this.#database.run('PRAGMA journal_mode = WAL')
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS access_rules (
        id TEXT PRIMARY KEY,
        address TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS access_requests (
        id TEXT PRIMARY KEY,
        address TEXT NOT NULL,
        label TEXT NOT NULL,
        reason TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied')),
        created_at INTEGER NOT NULL,
        decided_at INTEGER
      );

      CREATE UNIQUE INDEX IF NOT EXISTS access_requests_pending_address_uidx
        ON access_requests(address)
        WHERE status = 'pending';

      CREATE TABLE IF NOT EXISTS backup_runs (
        id TEXT PRIMARY KEY,
        backup_id TEXT,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
        size INTEGER,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS backup_runs_started_idx
        ON backup_runs(started_at DESC);
    `)
    this.#ensureAccessRuleEffectColumn()
  }

  close(): void {
    this.#database.close()
  }

  getOrCreateAdminToken(): string {
    const existing = this.#database
      .query<{ value: string }, [string]>('SELECT value FROM settings WHERE key = ?')
      .get('admin_token')
    if (existing) return existing.value

    const token = randomBytes(32).toString('base64url')
    this.#database
      .query('INSERT INTO settings (key, value) VALUES (?, ?)')
      .run('admin_token', token)
    return token
  }

  getAddressRuleEffect(address: string): AccessRuleEffect | undefined {
    const rule = this.#database
      .query<{ id: string; effect: AccessRuleEffect }, [string]>(
        'SELECT id, effect FROM access_rules WHERE address = ?'
      )
      .get(address)
    if (!rule) return undefined

    const now = Date.now()
    const previousWrite = this.#lastSeenWrites.get(rule.id) ?? 0
    if (now - previousWrite >= LAST_SEEN_WRITE_INTERVAL_MS) {
      this.#database
        .query('UPDATE access_rules SET last_seen_at = ? WHERE id = ?')
        .run(now, rule.id)
      this.#lastSeenWrites.set(rule.id, now)
    }
    return rule.effect
  }

  requestAccess(address: string, label: string, reason: string | null): AccessRequestRecord {
    const pending = this.#database
      .query<AccessRequestRow, [string]>(
        `SELECT id, address, label, reason, status, created_at, decided_at
         FROM access_requests
         WHERE address = ? AND status = 'pending'`
      )
      .get(address)

    if (pending) {
      this.#database
        .query('UPDATE access_requests SET label = ?, reason = ? WHERE id = ?')
        .run(label, reason, pending.id)
      const request = mapAccessRequest({ ...pending, label, reason })
      this.#onAccessChanged?.('requested')
      return request
    }

    const row: AccessRequestRow = {
      id: crypto.randomUUID(),
      address,
      label,
      reason,
      status: 'pending',
      created_at: Date.now(),
      decided_at: null,
    }
    this.#database
      .query(
        `INSERT INTO access_requests
          (id, address, label, reason, status, created_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.id,
        row.address,
        row.label,
        row.reason,
        row.status,
        row.created_at,
        row.decided_at
      )
    const request = mapAccessRequest(row)
    this.#onAccessChanged?.('requested')
    return request
  }

  listAccess(): { requests: AccessRequestRecord[]; rules: AccessRuleRecord[] } {
    const requests = this.#database
      .query<AccessRequestRow, []>(
        `SELECT id, address, label, reason, status, created_at, decided_at
         FROM access_requests
         ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 200`
      )
      .all()
      .map(mapAccessRequest)
    const rules = this.#database
      .query<AccessRuleRow, []>(
        `SELECT id, address, label, effect, created_at, last_seen_at
         FROM access_rules
         ORDER BY created_at DESC`
      )
      .all()
      .map(mapAccessRule)
    return { requests, rules }
  }

  approveRequest(requestId: string): AccessRuleRecord {
    const rule = this.#decideRequest(requestId, 'approved', 'allow')
    this.#onAccessChanged?.('approved')
    return rule
  }

  denyRequest(requestId: string): AccessRuleRecord {
    const rule = this.#decideRequest(requestId, 'denied', 'deny')
    this.#onAccessChanged?.('denied')
    return rule
  }

  setRuleEffect(ruleId: string, effect: AccessRuleEffect): AccessRuleRecord {
    const rule = this.#database
      .query<AccessRuleRow, [AccessRuleEffect, string]>(
        `UPDATE access_rules SET effect = ? WHERE id = ?
         RETURNING id, address, label, effect, created_at, last_seen_at`
      )
      .get(effect, ruleId)
    if (!rule) throw new Error('Access rule was not found.')
    const mappedRule = mapAccessRule(rule)
    this.#onAccessChanged?.('rule-changed')
    return mappedRule
  }

  removeRule(ruleId: string): void {
    const result = this.#database.query('DELETE FROM access_rules WHERE id = ?').run(ruleId)
    if (result.changes === 0) throw new Error('Access rule was not found.')
    this.#lastSeenWrites.delete(ruleId)
    this.#onAccessChanged?.('rule-removed')
  }

  getAccessCounts(): { allowed: number; denied: number; pending: number } {
    const allowed = this.#database
      .query<{ count: number }, []>(
        "SELECT count(*) AS count FROM access_rules WHERE effect = 'allow'"
      )
      .get()?.count
    const denied = this.#database
      .query<{ count: number }, []>(
        "SELECT count(*) AS count FROM access_rules WHERE effect = 'deny'"
      )
      .get()?.count
    const pending = this.#database
      .query<{ count: number }, []>(
        "SELECT count(*) AS count FROM access_requests WHERE status = 'pending'"
      )
      .get()?.count
    return { allowed: allowed ?? 0, denied: denied ?? 0, pending: pending ?? 0 }
  }

  #decideRequest(
    requestId: string,
    status: Extract<AccessRequestStatus, 'approved' | 'denied'>,
    effect: AccessRuleEffect
  ): AccessRuleRecord {
    return this.#database.transaction(() => {
      const request = this.#database
        .query<AccessRequestRow, [string]>(
          `SELECT id, address, label, reason, status, created_at, decided_at
           FROM access_requests WHERE id = ?`
        )
        .get(requestId)
      if (!request || request.status !== 'pending') {
        throw new Error('Pending access request was not found.')
      }

      const now = Date.now()
      const existing = this.#database
        .query<AccessRuleRow, [string]>(
          `SELECT id, address, label, effect, created_at, last_seen_at
           FROM access_rules WHERE address = ?`
        )
        .get(request.address)
      const rule: AccessRuleRow = existing ?? {
        id: crypto.randomUUID(),
        address: request.address,
        label: request.label,
        effect,
        created_at: now,
        last_seen_at: null,
      }

      if (existing) {
        this.#database
          .query('UPDATE access_rules SET label = ?, effect = ? WHERE id = ?')
          .run(request.label, effect, existing.id)
        rule.label = request.label
        rule.effect = effect
      } else {
        this.#database
          .query(
            `INSERT INTO access_rules (id, address, label, effect, created_at, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            rule.id,
            rule.address,
            rule.label,
            rule.effect,
            rule.created_at,
            rule.last_seen_at
          )
      }

      this.#database
        .query('UPDATE access_requests SET status = ?, decided_at = ? WHERE id = ?')
        .run(status, now, request.id)
      return mapAccessRule(rule)
    })()
  }

  #ensureAccessRuleEffectColumn(): void {
    const columns = this.#database
      .query<{ name: string }, []>('PRAGMA table_info(access_rules)')
      .all()
    if (columns.some((column) => column.name === 'effect')) return
    this.#database.exec(
      "ALTER TABLE access_rules ADD COLUMN effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny'))"
    )
  }

  startBackupRun(): string {
    const id = crypto.randomUUID()
    this.#database
      .query(
        `INSERT INTO backup_runs
          (id, backup_id, started_at, completed_at, status, size, error)
         VALUES (?, NULL, ?, NULL, 'running', NULL, NULL)`
      )
      .run(id, Date.now())
    return id
  }

  finishBackupRun(
    id: string,
    result:
      | { status: 'succeeded'; backupId: string; size: number }
      | { status: 'failed'; error: string }
  ): void {
    if (result.status === 'succeeded') {
      this.#database
        .query(
          `UPDATE backup_runs
           SET backup_id = ?, completed_at = ?, status = 'succeeded', size = ?, error = NULL
           WHERE id = ?`
        )
        .run(result.backupId, Date.now(), result.size, id)
      return
    }

    this.#database
      .query(
        `UPDATE backup_runs
         SET completed_at = ?, status = 'failed', error = ?
         WHERE id = ?`
      )
      .run(Date.now(), result.error, id)
  }

  listBackupRuns(limit = 100): BackupRunRecord[] {
    return this.#database
      .query<BackupRunRow, [number]>(
        `SELECT id, backup_id, started_at, completed_at, status, size, error
         FROM backup_runs ORDER BY started_at DESC LIMIT ?`
      )
      .all(limit)
      .map(mapBackupRun)
  }
}

function mapAccessRequest(row: AccessRequestRow): AccessRequestRecord {
  return {
    id: row.id,
    address: row.address,
    label: row.label,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  }
}

function mapAccessRule(row: AccessRuleRow): AccessRuleRecord {
  return {
    id: row.id,
    address: row.address,
    label: row.label,
    effect: row.effect,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  }
}

function mapBackupRun(row: BackupRunRow): BackupRunRecord {
  return {
    id: row.id,
    backupId: row.backup_id,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    status: row.status,
    size: row.size,
    error: row.error,
  }
}
