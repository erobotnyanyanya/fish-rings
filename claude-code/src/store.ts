// SQLite-backed authoritative log + rebuildable derived tables, single-coordinator lock,
// integrity verification. Layout is declared in storage-layout.json (kept in sync with this file).
import Database from 'better-sqlite3';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { canonicalJson, sha256Hex, sha256Json } from './canonical.js';
import {
  CONTROL_KINDS,
  CONTROL_VERSION,
  ENVELOPE_VERSION,
  KernelError,
  STORE_FORMAT_VERSION,
  type Capability,
  type ControlSemantics,
  type FixtureAuthority,
  type IntegrityReport,
  type LogRow,
  type RecoveryDeclaration,
  type RowDamage,
} from './types.js';

export const AUTHORITATIVE_TABLES = ['store_meta', 'archive_log'] as const;
export const DERIVED_TABLES = [
  'source_index',
  'conflict_index',
  'operation_result',
  'control_projection',
  'capability_projection',
  'registry_projection',
  'relation_index',
  'relation_target',
  'relation_supersedes',
  'derived_meta',
] as const;

/** Rows replayed per batch when derived tables are rebuilt: memory stays bounded whatever the log size (W9). */
const REBUILD_BATCH = 1000;

const SCHEMA_AUTHORITATIVE = `
CREATE TABLE IF NOT EXISTS store_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archive_log (
  log_seq INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  identity_kind TEXT,
  identity_key TEXT,
  principal_ref TEXT NOT NULL,
  purpose TEXT NOT NULL,
  capability_refs TEXT NOT NULL,
  writer TEXT,
  speaker TEXT,
  subjects TEXT,
  formation TEXT,
  payload_encoding TEXT,
  payload_bytes BLOB,
  payload_length INTEGER,
  payload_sha256 TEXT,
  display_time TEXT,
  media TEXT,
  relation TEXT,
  behavior_policy_ref TEXT,
  source_provenance TEXT,
  extension TEXT,
  control TEXT,
  control_version INTEGER,
  control_position INTEGER,
  conflict_of TEXT,
  reported_source_key TEXT,
  semantic_sha256 TEXT NOT NULL,
  envelope_version INTEGER NOT NULL,
  envelope_sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS archive_log_identity ON archive_log(identity_key);
CREATE INDEX IF NOT EXISTS archive_log_scope_seq ON archive_log(scope_id, log_seq);
`;

const SCHEMA_DERIVED = `
CREATE TABLE IF NOT EXISTS source_index (
  identity_key TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conflict_index (
  conflict_identity TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  conflict_of TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS operation_result (
  operation_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  principal_ref TEXT NOT NULL,
  control_id TEXT NOT NULL,
  control_position INTEGER NOT NULL,
  semantic_sha256 TEXT NOT NULL,
  log_seq INTEGER NOT NULL,
  -- one operation id of one principal may carry several accepted controls when an earlier one was outside the
  -- caller's coverage at the time of the later request (decision D1, seal-v8): the row is keyed by control as well
  PRIMARY KEY (scope_id, principal_ref, operation_id, control_id)
);
CREATE TABLE IF NOT EXISTS control_projection (
  control_id TEXT PRIMARY KEY,
  control_position INTEGER NOT NULL UNIQUE,
  operation_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  control TEXT NOT NULL,
  state TEXT NOT NULL,
  state_changed_by TEXT,
  log_seq INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS capability_projection (
  capability_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  principal_ref TEXT NOT NULL,
  definition TEXT NOT NULL,
  state TEXT NOT NULL,
  granted_by TEXT,
  revoked_by TEXT,
  PRIMARY KEY (scope_id, capability_id)
);
CREATE TABLE IF NOT EXISTS registry_projection (
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  state TEXT NOT NULL,
  changed_by TEXT,
  PRIMARY KEY (target_type, target_id, scope_id)
);
CREATE TABLE IF NOT EXISTS relation_index (
  event_id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  log_seq INTEGER NOT NULL,
  relation_type TEXT NOT NULL,
  resolution TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS relation_index_scope_seq ON relation_index(scope_id, log_seq);
CREATE TABLE IF NOT EXISTS relation_target (
  event_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  target_event_id TEXT NOT NULL,
  log_seq INTEGER NOT NULL,
  PRIMARY KEY (event_id, target_event_id)
);
CREATE INDEX IF NOT EXISTS relation_target_lookup ON relation_target(scope_id, target_event_id, log_seq);
CREATE TABLE IF NOT EXISTS relation_supersedes (
  event_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  superseded_event_id TEXT NOT NULL,
  log_seq INTEGER NOT NULL,
  PRIMARY KEY (event_id, superseded_event_id)
);
CREATE INDEX IF NOT EXISTS relation_supersedes_lookup ON relation_supersedes(scope_id, superseded_event_id, log_seq);
CREATE INDEX IF NOT EXISTS control_projection_scope_kind_state ON control_projection(scope_id, kind, state);
CREATE TABLE IF NOT EXISTS derived_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export const NORMAL_KINDS = new Set(['original', 'relation', 'observation', 'extension']);
export const ALL_KINDS = new Set(['original', 'relation', 'observation', 'extension', 'control', 'conflict']);

export interface LogInsert {
  event_id: string;
  kind: string;
  scope_id: string;
  identity_kind: string | null;
  identity_key: string | null;
  principal_ref: string;
  purpose: string;
  capability_refs: string;
  writer: string | null;
  speaker: string | null;
  subjects: string | null;
  formation: string | null;
  payload_encoding: string | null;
  payload_bytes: Buffer | null;
  payload_length: number | null;
  payload_sha256: string | null;
  display_time: string | null;
  media: string | null;
  relation: string | null;
  behavior_policy_ref: string | null;
  source_provenance: string | null;
  extension: string | null;
  control: string | null;
  control_version: number | null;
  control_position: number | null;
  conflict_of: string | null;
  reported_source_key: string | null;
}

/** Hash of the immutable content of a row (dedup / conflict comparison, content integrity). */
export function semanticSha(c: {
  kind: string;
  scope_id: string;
  writer: string | null;
  speaker: string | null;
  subjects: string | null;
  formation: string | null;
  payload_encoding: string | null;
  payload_length: number | null;
  payload_sha256: string | null;
  display_time: string | null;
  media: string | null;
  relation: string | null;
  behavior_policy_ref: string | null;
  source_provenance: string | null;
  extension: string | null;
  control: string | null;
  reported_source_key: string | null;
}): string {
  return sha256Json({
    kind: c.kind,
    scope_id: c.scope_id,
    writer: c.writer,
    speaker: c.speaker,
    subjects: c.subjects,
    formation: c.formation,
    payload_encoding: c.payload_encoding,
    payload_length: c.payload_length,
    payload_sha256: c.payload_sha256,
    display_time: c.display_time,
    media: c.media,
    relation: c.relation,
    behavior_policy_ref: c.behavior_policy_ref,
    source_provenance: c.source_provenance,
    extension: c.extension,
    control: c.control,
    reported_source_key: c.reported_source_key,
  });
}

/** Hash of the row metadata (identity, placement, classification) binding it to the content hashes. */
export function envelopeSha(
  storeId: string,
  streamId: string,
  r: {
    log_seq: number;
    event_id: string;
    kind: string;
    scope_id: string;
    identity_kind: string | null;
    identity_key: string | null;
    principal_ref: string;
    purpose: string;
    capability_refs: string;
    conflict_of: string | null;
    control_version: number | null;
    control_position: number | null;
    semantic_sha256: string;
    payload_sha256: string | null;
    payload_length: number | null;
  },
): string {
  return sha256Json({
    v: ENVELOPE_VERSION,
    storeId,
    streamId,
    log_seq: r.log_seq,
    event_id: r.event_id,
    kind: r.kind,
    scope_id: r.scope_id,
    identity_kind: r.identity_kind,
    identity_key: r.identity_key,
    principal_ref: r.principal_ref,
    purpose: r.purpose,
    capability_refs: r.capability_refs,
    conflict_of: r.conflict_of,
    control_version: r.control_version,
    control_position: r.control_position,
    semantic_sha256: r.semantic_sha256,
    payload_sha256: r.payload_sha256,
    payload_length: r.payload_length,
  });
}

interface LockInfo {
  pid: number;
  token: string;
  // Windows can recycle a PID while an old lock file still exists.
  processStart?: string;
}

type ProcessIdentity = { state: 'alive'; start: string } | { state: 'gone' | 'unknown' };
let selfIdentity: ProcessIdentity | undefined;
function windowsIdentity(pid: number): ProcessIdentity {
  if (pid === process.pid && selfIdentity !== undefined) return selfIdentity;
  const script = "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';try{$p=[Diagnostics.Process]::GetProcessById(" + String(pid) + ");try{if($p.HasExited){'gone'}else{'alive:'+$p.StartTime.ToUniversalTime().Ticks}}finally{$p.Dispose()}}catch [ArgumentException]{'gone'}catch{'unknown'}";
  const result = spawnSync(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096 });
  const value = result.status === 0 ? result.stdout.trim() : 'unknown';
  const identity: ProcessIdentity = /^alive:[0-9]+$/.test(value) ? { state: 'alive', start: value.slice(6) } : { state: value === 'gone' ? 'gone' : 'unknown' };
  if (pid === process.pid && identity.state === 'alive') selfIdentity = identity;
  return identity;
}
function pidAlive(info: LockInfo): boolean {
  const pid = info.pid;
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === 'win32') {
    const identity = windowsIdentity(pid);
    if (identity.state === 'alive') return info.processStart === undefined || info.processStart === identity.start;
    return identity.state === 'unknown'; // Cannot prove stale: never steal.
  }
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export class Store {
  readonly db: Database.Database;
  readonly path: string;
  readonly lockPath: string;
  private lockToken: string | null = null;
  storeId = '';
  streamId = '';
  fixtureAuthority: FixtureAuthority = { capabilities: [], sourceBindings: [], policies: [], ruleDomains: [], sourceMembership: [] };
  recoveryMarker: RecoveryDeclaration | null = null;
  /** Capabilities given at open with the current evidence (CT-01, 2026-11-05): process-local, never written to the
   *  store or its projections, usable only inside the gap declared at that open (authority.heldCapabilities). */
  externalCapabilities: Capability[] = [];
  previousCloseClean: boolean | null = null;
  staleLockRecovered = false;
  integrityLogHead: number | null = null;
  integrity: IntegrityReport;
  structuralError: string | null = null;
  pragmas: { journal_mode: string; synchronous: number; foreign_keys: number } = {
    journal_mode: '',
    synchronous: -1,
    foreign_keys: -1,
  };

  private constructor(db: Database.Database, path: string) {
    this.db = db;
    this.path = path;
    this.lockPath = path + '.coordinator.lock';
    this.integrity = emptyIntegrity();
  }

  // ---------------------------------------------------------------- lifecycle

  static create(path: string, storeId: string, streamId: string, fixtureAuthority: FixtureAuthority): Store {
    if (existsSync(path) || existsSync(path + '-journal')) {
      throw new KernelError('already_exists', 'database path already exists; create never overwrites');
    }
    const store = new Store(new Database(path), path);
    try {
      store.acquireLock();
      store.applyPragmas();
      store.db.exec(SCHEMA_AUTHORITATIVE);
      store.db.exec(SCHEMA_DERIVED);
      store.storeId = storeId;
      store.streamId = streamId;
      store.fixtureAuthority = fixtureAuthority;
      const tx = store.db.transaction(() => {
        store.setMeta('storeId', storeId);
        store.setMeta('streamId', streamId);
        store.setMeta('schemaVersion', '1');
        store.setMeta('formatVersion', String(STORE_FORMAT_VERSION));
        store.setMeta('logHead', '0');
        store.setMeta('controlHead', '0');
        store.setMeta('cleanClose', 'false');
        store.setMeta('fixtureAuthority', canonicalJson(fixtureAuthority));
        store.rebuildDerivedInTx('all');
      });
      tx();
      store.integrity = store.verifyIntegrity();
      return store;
    } catch (e) {
      store.releaseLock();
      try {
        store.db.close();
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  static open(path: string): Store {
    if (!existsSync(path)) {
      throw new KernelError('not_found', 'database path does not exist; open never creates');
    }
    let db: Database.Database;
    try {
      db = new Database(path, { fileMustExist: true });
    } catch (e) {
      throw new KernelError('store_corrupt', 'database could not be opened: ' + describeSqliteError(e));
    }
    const store = new Store(db, path);
    store.acquireLock();
    try {
      store.applyPragmas();
    } catch (e) {
      store.structuralError = 'pragma: ' + describeSqliteError(e);
      store.integrity = structuralFailure(store.structuralError);
      return store;
    }
    // Structural checks: integrity_check + required tables + readable meta.
    try {
      const ic = store.db.pragma('integrity_check', { simple: true }) as unknown;
      if (ic !== 'ok') {
        store.structuralError = 'integrity_check: ' + String(ic);
      }
    } catch (e) {
      store.structuralError = 'integrity_check failed: ' + describeSqliteError(e);
    }
    if (store.structuralError === null) {
      try {
        const tables = new Set(
          (store.stmt("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
            (r) => r.name,
          ),
        );
        for (const t of AUTHORITATIVE_TABLES) {
          if (!tables.has(t)) store.structuralError = 'missing authoritative table ' + t;
        }
      } catch (e) {
        store.structuralError = 'schema read failed: ' + describeSqliteError(e);
      }
    }
    if (store.structuralError !== null) {
      store.integrity = structuralFailure(store.structuralError);
      return store;
    }
    try {
      store.storeId = store.meta('storeId') ?? '';
      store.streamId = store.meta('streamId') ?? '';
      const format = store.meta('formatVersion');
      if (format !== String(STORE_FORMAT_VERSION)) {
        throw new KernelError('unsupported_store_format', 'store format version ' + String(format) + ' is not understood');
      }
      const fa = store.meta('fixtureAuthority');
      store.fixtureAuthority = fa === null ? store.fixtureAuthority : (JSON.parse(fa) as FixtureAuthority);
      store.previousCloseClean = store.meta('cleanClose') === 'true';
      const marker = store.meta('recoveryMarker');
      store.recoveryMarker = marker === null ? null : (JSON.parse(marker) as RecoveryDeclaration);
      if (store.storeId === '' || store.streamId === '') {
        throw new KernelError('store_corrupt', 'store identity missing from metadata');
      }
    } catch (e) {
      if (e instanceof KernelError && e.code === 'unsupported_store_format') {
        store.releaseLock();
        store.db.close();
        throw e;
      }
      store.structuralError = 'metadata: ' + (e instanceof Error ? e.message : String(e));
      store.integrity = structuralFailure(store.structuralError);
      return store;
    }
    // Derived tables are always rebuilt from the authoritative log at open (atomic replacement).
    try {
      store.db.exec(SCHEMA_DERIVED);
      const tx = store.db.transaction(() => {
        store.setMeta('cleanClose', 'false');
        store.rebuildDerivedInTx('all');
      });
      tx();
    } catch (e) {
      store.structuralError = 'derived rebuild: ' + describeSqliteError(e);
      store.integrity = structuralFailure(store.structuralError);
      return store;
    }
    store.integrity = store.verifyIntegrity();
    return store;
  }

  get usable(): boolean {
    return this.structuralError === null;
  }

  close(clean: boolean): void {
    try {
      if (clean && this.usable && !this.db.inTransaction) {
        this.setMeta('cleanClose', 'true');
      }
    } catch {
      /* keep closing */
    }
    try {
      this.db.close();
    } finally {
      this.releaseLock();
    }
  }

  // ---------------------------------------------------------------- single coordinator lock

  private acquireLock(): void {
    const token = randomUUID();
    const identity = process.platform === 'win32' ? windowsIdentity(process.pid) : undefined;
    const lock: LockInfo = { pid: process.pid, token, ...(identity?.state === 'alive' ? { processStart: identity.start } : {}) };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(this.lockPath, 'wx');
        writeSync(fd, JSON.stringify(lock));
        closeSync(fd);
        this.lockToken = token;
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        let info: LockInfo | null = null;
        try {
          info = JSON.parse(readFileSync(this.lockPath, 'utf8')) as LockInfo;
        } catch {
          info = null;
        }
        // A live holder is a live holder whether it is another process or another Store instance inside this process;
        // On Windows compare creation time as well: a recycled PID is a different owner.
        // Legacy PID-only locks remain conservative when the PID is still live.
        if (info !== null && pidAlive(info)) {
          throw new KernelError(
            'second_writer_rejected',
            info.pid === process.pid
              ? 'this process already holds a coordinator for this database (close it before opening it again)'
              : 'another coordinator currently holds this database (lock file present, holder alive)',
          );
        }
        // Stale lock from a terminated coordinator: take over once.
        try {
          unlinkSync(this.lockPath);
          this.staleLockRecovered = true;
        } catch (e2) {
          if ((e2 as NodeJS.ErrnoException).code !== 'ENOENT') throw e2;
        }
      }
    }
    throw new KernelError('second_writer_rejected', 'could not acquire coordinator lock');
  }

  private releaseLock(): void {
    if (this.lockToken === null) return;
    try {
      const info = JSON.parse(readFileSync(this.lockPath, 'utf8')) as LockInfo;
      if (info.token === this.lockToken) unlinkSync(this.lockPath);
    } catch {
      /* already gone */
    }
    this.lockToken = null;
  }

  // ---------------------------------------------------------------- pragmas

  private applyPragmas(): void {
    this.db.pragma('journal_mode = DELETE');
    this.db.pragma('synchronous = EXTRA');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 1500');
    const journal_mode = String(this.db.pragma('journal_mode', { simple: true }));
    const synchronous = Number(this.db.pragma('synchronous', { simple: true }));
    const foreign_keys = Number(this.db.pragma('foreign_keys', { simple: true }));
    this.pragmas = { journal_mode, synchronous, foreign_keys };
    if (journal_mode !== 'delete' || synchronous !== 3 || foreign_keys !== 1) {
      throw new KernelError('pragma_mismatch', 'required pragmas were not applied: ' + JSON.stringify(this.pragmas));
    }
  }

  // ---------------------------------------------------------------- meta

  meta(key: string): string | null {
    const row = this.stmt('SELECT value FROM store_meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row === undefined ? null : row.value;
  }

  setMeta(key: string, value: string): void {
    this.stmt('INSERT INTO store_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  logHead(): number {
    return Number(this.meta('logHead') ?? '0');
  }

  controlHead(): number {
    return Number(this.meta('controlHead') ?? '0');
  }

  // ---------------------------------------------------------------- transactions (explicit, so fault hooks can sit between statements)

  begin(): void {
    this.db.exec('BEGIN IMMEDIATE');
  }

  commit(): void {
    this.db.exec('COMMIT');
  }

  rollback(): void {
    if (this.db.inTransaction) this.db.exec('ROLLBACK');
  }

  get inTransaction(): boolean {
    return this.db.inTransaction;
  }

  // ---------------------------------------------------------------- authoritative writes

  /** Inserts one authoritative row at the given log_seq without touching heads/derived tables (fault point F02/F07 sits
   *  between this and advanceHeads). Caller owns the transaction. */
  insertRowOnly(ins: LogInsert, logSeq: number): LogRow {
    const semantic = semanticSha(ins);
    const envelope = envelopeSha(this.storeId, this.streamId, {
      log_seq: logSeq,
      event_id: ins.event_id,
      kind: ins.kind,
      scope_id: ins.scope_id,
      identity_kind: ins.identity_kind,
      identity_key: ins.identity_key,
      principal_ref: ins.principal_ref,
      purpose: ins.purpose,
      capability_refs: ins.capability_refs,
      conflict_of: ins.conflict_of,
      control_version: ins.control_version,
      control_position: ins.control_position,
      semantic_sha256: semantic,
      payload_sha256: ins.payload_sha256,
      payload_length: ins.payload_length,
    });
    this
      .stmt(
        `INSERT INTO archive_log (log_seq, event_id, kind, scope_id, identity_kind, identity_key, principal_ref, purpose,
          capability_refs, writer, speaker, subjects, formation, payload_encoding, payload_bytes, payload_length,
          payload_sha256, display_time, media, relation, behavior_policy_ref, source_provenance, extension, control,
          control_version, control_position, conflict_of, reported_source_key, semantic_sha256, envelope_version, envelope_sha256)
         VALUES (@log_seq, @event_id, @kind, @scope_id, @identity_kind, @identity_key, @principal_ref, @purpose,
          @capability_refs, @writer, @speaker, @subjects, @formation, @payload_encoding, @payload_bytes, @payload_length,
          @payload_sha256, @display_time, @media, @relation, @behavior_policy_ref, @source_provenance, @extension, @control,
          @control_version, @control_position, @conflict_of, @reported_source_key, @semantic_sha256, @envelope_version, @envelope_sha256)`,
      )
      .run({ ...ins, log_seq: logSeq, semantic_sha256: semantic, envelope_version: ENVELOPE_VERSION, envelope_sha256: envelope });
    return this.rowBySeq(logSeq) as LogRow;
  }

  /** Advances the committed heads for a row written by insertRowOnly. Caller owns the transaction. */
  advanceHeads(row: LogRow): void {
    this.setMeta('logHead', String(row.log_seq));
    if (row.kind === 'control') this.setMeta('controlHead', String(row.control_position ?? 0));
    this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('appliedLogHead', String(row.log_seq));
    if (row.kind === 'control') {
      this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('appliedControlHead', String(row.control_position ?? 0));
    }
  }

  /** Envelope + semantic hashes of a stored row recompute correctly (metadata and content both trusted). */
  rowTrusted(row: LogRow): boolean {
    try {
      if (row.envelope_version !== ENVELOPE_VERSION) return false;
      if (envelopeSha(this.storeId, this.streamId, row) !== row.envelope_sha256) return false;
      if (semanticSha(row) !== row.semantic_sha256) return false;
      if (row.payload_bytes !== null || row.payload_sha256 !== null) {
        const bytes = row.payload_bytes ?? Buffer.alloc(0);
        if (sha256Hex(bytes) !== row.payload_sha256 || bytes.length !== row.payload_length) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  rowBySeq(logSeq: number): LogRow | null {
    return (this.stmt('SELECT * FROM archive_log WHERE log_seq = ?').get(logSeq) as LogRow | undefined) ?? null;
  }

  rowByEventId(eventId: string): LogRow | null {
    return (this.stmt('SELECT * FROM archive_log WHERE event_id = ?').get(eventId) as LogRow | undefined) ?? null;
  }

  /** Authoritative identity lookup (does not depend on the derived source_index). */
  rowsByIdentity(identityKey: string): LogRow[] {
    return this.stmt('SELECT * FROM archive_log WHERE identity_key = ? ORDER BY log_seq ASC').all(identityKey) as LogRow[];
  }

  eventIdExists(eventId: string): boolean {
    return this.stmt('SELECT 1 FROM archive_log WHERE event_id = ?').get(eventId) !== undefined;
  }

  // ---------------------------------------------------------------- derived projections

  /** Applies one committed row to the derived tables. Used both live (inside the write transaction) and in rebuild. */
  projectRow(row: LogRow, anomalies?: { duplicates: Map<string, string[]> }): void {
    if (row.kind === 'relation' && row.relation !== null) this.projectRelationIndex(row);
    if (NORMAL_KINDS.has(row.kind) && row.identity_key !== null) {
      const existing = this.stmt('SELECT event_id FROM source_index WHERE identity_key = ?').get(row.identity_key) as
        | { event_id: string }
        | undefined;
      if (existing !== undefined) {
        if (anomalies !== undefined) {
          const list = anomalies.duplicates.get(row.identity_key) ?? [existing.event_id];
          list.push(row.event_id);
          anomalies.duplicates.set(row.identity_key, list);
        }
      } else {
        this
          .stmt('INSERT INTO source_index(identity_key, event_id, scope_id, kind) VALUES (?, ?, ?, ?)')
          .run(row.identity_key, row.event_id, row.scope_id, row.kind);
      }
      if (row.kind === 'relation' && row.relation !== null) {
        this.projectRegistration(row);
      }
      return;
    }
    if (row.kind === 'conflict' && row.identity_key !== null) {
      this
        .stmt('INSERT OR IGNORE INTO conflict_index(conflict_identity, event_id, scope_id, conflict_of) VALUES (?, ?, ?, ?)')
        .run(row.identity_key, row.event_id, row.scope_id, row.conflict_of ?? '');
      return;
    }
    if (row.kind === 'control' && row.control !== null) {
      this.projectControl(row);
    }
  }

  private projectRegistration(row: LogRow): void {
    let rel: Record<string, unknown>;
    try {
      rel = JSON.parse(row.relation ?? 'null') as Record<string, unknown>;
    } catch {
      return;
    }
    if (rel === null || typeof rel !== 'object') return;
    const relationType = rel['relationType'];
    const targetType = relationType === 'register_action' ? 'action' : relationType === 'register_commitment' ? 'commitment' : null;
    if (targetType === null) return;
    // the registered identity: actionId / commitmentId (common encoding, decision D5) or the earlier registration.id
    const direct = relationType === 'register_action' ? rel['actionId'] : rel['commitmentId'];
    const registration = rel['registration'];
    let targetId = row.event_id;
    if (typeof direct === 'string' && direct.length > 0) targetId = direct;
    else if (registration !== null && typeof registration === 'object' && typeof (registration as Record<string, unknown>)['id'] === 'string') {
      targetId = (registration as Record<string, unknown>)['id'] as string;
    }
    this
      .stmt(
        'INSERT OR IGNORE INTO registry_projection(target_type, target_id, scope_id, event_id, state, changed_by) VALUES (?, ?, ?, ?, ?, NULL)',
      )
      .run(targetType, targetId, row.scope_id, row.event_id, 'active');
  }

  /** Structural index of one relation row (W9 capacity): its type and resolution, every named target, every relation it
   *  supersedes. Only trusted rows are projected; the kernel still authorizes every use of the rows found through it. */
  private projectRelationIndex(row: LogRow): void {
    let rel: Record<string, unknown>;
    try {
      rel = JSON.parse(row.relation ?? 'null') as Record<string, unknown>;
    } catch {
      return;
    }
    if (rel === null || typeof rel !== 'object') return;
    const relationType = typeof rel['relationType'] === 'string' ? (rel['relationType'] as string) : '';
    const resolution = typeof rel['resolution'] === 'string' ? (rel['resolution'] as string) : '';
    this.stmt('INSERT OR REPLACE INTO relation_index(event_id, scope_id, log_seq, relation_type, resolution) VALUES (?, ?, ?, ?, ?)').run(row.event_id, row.scope_id, row.log_seq, relationType, resolution);
    const targets = rel['targets'];
    if (Array.isArray(targets)) {
      for (const t of targets) {
        const id = t !== null && typeof t === 'object' ? (t as Record<string, unknown>)['eventId'] : null;
        if (typeof id === 'string') this.stmt('INSERT OR IGNORE INTO relation_target(event_id, scope_id, target_event_id, log_seq) VALUES (?, ?, ?, ?)').run(row.event_id, row.scope_id, id, row.log_seq);
      }
    }
    const supersedes = rel['supersedes'];
    if (Array.isArray(supersedes)) {
      for (const s of supersedes) {
        if (typeof s === 'string') this.stmt('INSERT OR IGNORE INTO relation_supersedes(event_id, scope_id, superseded_event_id, log_seq) VALUES (?, ?, ?, ?)').run(row.event_id, row.scope_id, s, row.log_seq);
      }
    }
  }

  /** Prepared-statement memo for the projection hot path (SQLite re-prepares automatically after a schema change). */
  private readonly stmts = new Map<string, Database.Statement>();
  stmt(sql: string): Database.Statement {
    let s = this.stmts.get(sql);
    if (s === undefined) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  private projectControl(row: LogRow): void {
    let control: ControlSemantics;
    try {
      control = JSON.parse(row.control ?? 'null') as ControlSemantics;
    } catch {
      return; // damaged control rows are reported by verifyIntegrity, never applied
    }
    if (control === null || typeof control !== 'object' || typeof control.operationId !== 'string' || typeof control.kind !== 'string' || !Array.isArray(control.targets)) return;
    if (row.control_version !== CONTROL_VERSION || !(CONTROL_KINDS as readonly string[]).includes(control.kind)) return;
    const position = row.control_position ?? 0;
    this
      .stmt(
        'INSERT INTO operation_result(operation_id, scope_id, principal_ref, control_id, control_position, semantic_sha256, log_seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(control.operationId, row.scope_id, row.principal_ref, row.event_id, position, row.semantic_sha256, row.log_seq);
    this
      .stmt(
        'INSERT INTO control_projection(control_id, control_position, operation_id, scope_id, kind, control, state, state_changed_by, log_seq) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)',
      )
      .run(row.event_id, position, control.operationId, row.scope_id, control.kind, row.control, 'active', row.log_seq);
    const params = control.params;
    switch (control.kind) {
      case 'resolve_hold':
      case 'release_restriction': {
        const refs = params['referencedControlIds'];
        const newState = control.kind === 'resolve_hold' ? 'resolved' : 'released';
        if (Array.isArray(refs)) {
          for (const ref of refs) {
            if (typeof ref !== 'string') continue;
            this
              .stmt('UPDATE control_projection SET state = ?, state_changed_by = ? WHERE control_id = ? AND scope_id = ?')
              .run(newState, row.event_id, ref, row.scope_id);
          }
        }
        break;
      }
      case 'grant': {
        const permission = params['permission'] as Capability | undefined;
        if (permission !== undefined && typeof permission.id === 'string') {
          this
            .stmt(
              'INSERT OR REPLACE INTO capability_projection(capability_id, origin, scope_id, principal_ref, definition, state, granted_by, revoked_by) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
            )
            .run(permission.id, 'grant', permission.scopeId, permission.principalRef, canonicalJson(permission), 'active', row.event_id);
        }
        break;
      }
      case 'revoke': {
        const ids = params['permissionIds'];
        if (Array.isArray(ids)) {
          for (const id of ids) {
            if (typeof id !== 'string') continue;
            this
              .stmt('UPDATE capability_projection SET state = ?, revoked_by = ? WHERE capability_id = ? AND scope_id = ?')
              .run('revoked', row.event_id, id, row.scope_id);
          }
        }
        break;
      }
      case 'stop_action':
      case 'cancel_commitment': {
        const newState = control.kind === 'stop_action' ? 'stopped' : 'cancelled';
        const targetType = control.kind === 'stop_action' ? 'action' : 'commitment';
        for (const t of control.targets) {
          if (t.type !== targetType) continue;
          this
            .stmt('UPDATE registry_projection SET state = ?, changed_by = ? WHERE target_type = ? AND target_id = ? AND scope_id = ?')
            .run(newState, row.event_id, targetType, t.id, row.scope_id);
        }
        break;
      }
      default:
        break;
    }
  }

  /** Drops and rebuilds derived tables from archive_log. Caller owns the transaction (atomic replacement). */
  rebuildDerivedInTx(kinds: 'all' | 'source' | 'control' | 'relations'): { duplicates: Map<string, string[]>; rows: number } {
    this.stmts.clear();
    for (const t of DERIVED_TABLES) this.db.exec('DROP TABLE IF EXISTS ' + t);
    this.db.exec(SCHEMA_DERIVED);
    for (const cap of this.fixtureAuthority.capabilities) {
      this
        .stmt(
          'INSERT OR REPLACE INTO capability_projection(capability_id, origin, scope_id, principal_ref, definition, state, granted_by, revoked_by) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)',
        )
        .run(cap.id, 'fixture', cap.scopeId, cap.principalRef, canonicalJson(cap), 'active');
    }
    const anomalies = { duplicates: new Map<string, string[]>() };
    // replayed in bounded batches (W9 capacity): the log is never held in memory as a whole, and no read cursor stays
    // open while the derived tables are written (the binding refuses writes during an open cursor)
    const batch = this.stmt('SELECT * FROM archive_log WHERE log_seq > ? ORDER BY log_seq ASC LIMIT ?');
    let after = 0;
    let count = 0;
    for (;;) {
      const rows = batch.all(after, REBUILD_BATCH) as LogRow[];
      if (rows.length === 0) break;
      for (const row of rows) {
        // Rows whose metadata or content hashes do not verify are never projected; verifyIntegrity reports them and
        // the kernel restricts the affected scope(s) instead of applying guessed semantics.
        if (!this.rowTrusted(row)) continue;
        this.projectRow(row, anomalies);
      }
      after = rows[rows.length - 1]?.log_seq ?? after;
      count += rows.length;
      if (rows.length < REBUILD_BATCH) break;
    }
    this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('appliedLogHead', String(after));
    this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('appliedControlHead', String(this.controlHead()));
    this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('projectionVersion', String(CONTROL_VERSION));
    this.stmt('INSERT OR REPLACE INTO derived_meta(key, value) VALUES (?, ?)').run('lastRebuildKinds', kinds);
    return { duplicates: anomalies.duplicates, rows: count };
  }

  // ---------------------------------------------------------------- integrity verification

  verifyIntegrity(): IntegrityReport {
    const report = emptyIntegrity();
    if (!this.usable) return structuralFailure(this.structuralError ?? 'unusable');
    this.integrityLogHead = this.logHead();
    // streamed row by row (W9 capacity): memory does not grow with the log; damaged rows are the only per-row state kept
    let rowsChecked = 0;
    let maxSeq = 0;
    let controlCount = 0;
    let maxControlPos = 0;
    const affectedScopes = new Set<string>();
    for (const row of this.stmt('SELECT * FROM archive_log ORDER BY log_seq ASC').iterate() as IterableIterator<LogRow>) {
      rowsChecked++;
      maxSeq = Math.max(maxSeq, row.log_seq);
      let envelopeOk = false;
      try {
        envelopeOk =
          row.envelope_version === ENVELOPE_VERSION &&
          envelopeSha(this.storeId, this.streamId, row) === row.envelope_sha256;
      } catch {
        envelopeOk = false;
      }
      if (!envelopeOk) {
        report.damagedRows.push(damage(row, 'envelope_mismatch'));
        report.affectedAll = true;
        continue;
      }
      let semanticOk = false;
      try {
        semanticOk = semanticSha(row) === row.semantic_sha256;
      } catch {
        semanticOk = false;
      }
      let payloadOk = true;
      if (row.payload_bytes !== null || row.payload_sha256 !== null) {
        const bytes = row.payload_bytes ?? Buffer.alloc(0);
        payloadOk = sha256Hex(bytes) === row.payload_sha256 && bytes.length === row.payload_length;
      }
      if (row.kind === 'control') {
        controlCount++;
        maxControlPos = Math.max(maxControlPos, row.control_position ?? 0);
        let parsed: ControlSemantics | null = null;
        if (semanticOk) {
          try {
            parsed = JSON.parse(row.control ?? 'null') as ControlSemantics;
          } catch {
            parsed = null;
          }
        }
        if (!semanticOk || parsed === null) {
          report.damagedRows.push(damage(row, semanticOk ? 'unparsable' : 'semantic_mismatch'));
          affectedScopes.add(row.scope_id);
          continue;
        }
        if (row.control_version !== CONTROL_VERSION || !(CONTROL_KINDS as readonly string[]).includes(parsed.kind)) {
          report.damagedRows.push(damage(row, 'unknown_control_version'));
          affectedScopes.add(row.scope_id);
          continue;
        }
        continue;
      }
      if (!semanticOk || !payloadOk) {
        report.damagedRows.push(damage(row, semanticOk ? 'payload_mismatch' : 'semantic_mismatch'));
        report.corruptedRecords.push(row.event_id);
        if (row.kind === 'relation') affectedScopes.add(row.scope_id + '#relations');
        continue;
      }
    }
    report.rowsChecked = rowsChecked;
    // duplicate normal identities among trusted rows, found in SQL instead of a per-row map (W9 capacity)
    const damagedIds = new Set(report.damagedRows.map((d) => d.eventId));
    const dupRows = this
      .stmt(
        "SELECT identity_key, event_id, scope_id FROM archive_log WHERE identity_key IS NOT NULL AND kind IN ('original', 'relation', 'observation', 'extension') AND identity_key IN (SELECT identity_key FROM archive_log WHERE identity_key IS NOT NULL AND kind IN ('original', 'relation', 'observation', 'extension') GROUP BY identity_key HAVING COUNT(*) > 1) ORDER BY identity_key ASC, log_seq ASC",
      )
      .all() as { identity_key: string; event_id: string; scope_id: string }[];
    const groups = new Map<string, { eventIds: string[]; scopes: string[] }>();
    for (const d of dupRows) {
      if (damagedIds.has(d.event_id)) continue;
      const g = groups.get(d.identity_key) ?? { eventIds: [], scopes: [] };
      g.eventIds.push(d.event_id);
      g.scopes.push(d.scope_id);
      groups.set(d.identity_key, g);
    }
    for (const [identityKey, g] of groups) {
      if (g.eventIds.length > 1) {
        report.duplicateNormalIdentities.push({ identityKey, eventIds: g.eventIds });
        for (const s of g.scopes) affectedScopes.add(s);
      }
    }
    const logHead = this.logHead();
    const controlHead = this.controlHead();
    if (logHead !== maxSeq) {
      report.headsConsistent = false;
      report.headsDetail = 'logHead ' + String(logHead) + ' != max log_seq ' + String(maxSeq);
      report.affectedAll = true;
    } else if (controlHead !== controlCount || controlHead !== maxControlPos) {
      report.headsConsistent = false;
      report.headsDetail = 'controlHead ' + String(controlHead) + ' != controls ' + String(controlCount) + '/' + String(maxControlPos);
      report.affectedAll = true;
    }
    report.affectedScopes = [...affectedScopes].sort();
    return report;
  }

  setRecoveryMarker(decl: RecoveryDeclaration): void {
    this.recoveryMarker = decl;
    this.setMeta('recoveryMarker', canonicalJson(decl));
  }
}

function damage(row: LogRow, problem: RowDamage['problem']): RowDamage {
  return { logSeq: row.log_seq, eventId: row.event_id, kind: row.kind, scopeId: row.scope_id, problem };
}

function emptyIntegrity(): IntegrityReport {
  return {
    structural: true,
    structuralDetail: null,
    rowsChecked: 0,
    damagedRows: [],
    duplicateNormalIdentities: [],
    headsConsistent: true,
    headsDetail: null,
    affectedAll: false,
    affectedScopes: [],
    corruptedRecords: [],
  };
}

function structuralFailure(detail: string): IntegrityReport {
  const r = emptyIntegrity();
  r.structural = false;
  r.structuralDetail = detail;
  r.affectedAll = true;
  return r;
}

export function describeSqliteError(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: string }).code;
    return (code !== undefined ? code + ': ' : '') + e.message;
  }
  return String(e);
}

export function sqliteErrorCode(e: unknown): string | null {
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}
