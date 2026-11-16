// E0 kernel: the single-process coordinator implementing the seven operations and three lifecycle commands of
// E0-AI-01 on top of Store (SQLite). Every authorization decision happens here; the adapter only maps frames.
import { randomUUID } from 'node:crypto';
import {
  activeCapabilities,
  authorize,
  bindingScopeFor,
  conflictIdentity,
  controlIdentity,
  domainsOfClasses,
  evaluateApplicability,
  heldCapabilities,
  candidateCovers,
  controlRecordCovered,
  evidenceBacked,
  heldCapabilityIds,
  isControlKind,
  localIdentity,
  parseApplicability,
  parseCapability,
  parseEvidenceList,
  parseCurrentAuthorityEvidence,
  membershipSetOf,
  parseFixtureAuthority,
  parseRecoveryDeclaration,
  parseSourceKey,
  recordCovered,
  requiredDomainClasses,
  ruleDomainsHeld,
  scopeRuleDomains,
  sourceKeyIdentity,
  type AuthDecision,
} from './authority.js';
import { canonicalJson, decimalString, isNonEmptyString, isPlainObject, isStringArray, jsonOrNull, parseDecimal, sha256Hex } from './canonical.js';
import { FaultHooks, InjectedStorageError, emptyIdentity, type HookIdentity, type OperationClass } from './hooks.js';
import { NORMAL_KINDS, Store, semanticSha, sqliteErrorCode, type LogInsert } from './store.js';
import {
  CONTROL_VERSION,
  KernelError,
  RECORD_KINDS,
  RECORD_SCHEMA_VERSION,
  STORE_FORMAT_VERSION,
  TARGET_TYPES,
  type Applicability,
  type Capability,
  type ControlKind,
  type ControlSemantics,
  type ControlTarget,
  type LogRow,
  type SourceMembership,
  type Operation,
  type RecoveryEvidence,
  type SourceKey,
  type StoreState,
  type TrustedContext,
} from './types.js';

export type Result = { status: string } & Record<string, unknown>;

export interface OpOutcome {
  result: Result;
  hook: { operationClass: OperationClass; identity: HookIdentity } | null;
}

interface ReadHandle {
  id: string;
  scopeId: string;
  purpose: string;
  principalRef: string;
  stream: 'archive' | 'relations' | 'conflicts';
  kinds: string[] | null;
  targetIds: string[] | null;
  archiveHead: number;
  formatVersion: number;
}

interface ParsedRecord {
  kind: (typeof RECORD_KINDS)[number];
  writer: string | null;
  speaker: string | null;
  subjects: unknown[] | null;
  formation: Record<string, unknown>;
  payloadBytes: Buffer;
  payloadEncoding: string;
  displayTime: unknown;
  media: unknown;
  relation: Record<string, unknown> | null;
  behaviorPolicyRef: string | null;
  sourceProvenance: Record<string, unknown> | null;
  sourceSet: string | null;
  extension: Record<string, unknown> | null;
}

/** The identity a register_action / register_commitment relation registers: `actionId` / `commitmentId` (common
 *  encoding, decision D5) or the earlier `registration.id`. */
export function registeredIdOf(rel: Record<string, unknown>): string | null {
  const direct = rel['actionId'] ?? rel['commitmentId'];
  if (isNonEmptyString(direct)) return direct;
  const registration = rel['registration'];
  if (isPlainObject(registration) && isNonEmptyString(registration['id'])) return registration['id'];
  return null;
}

interface ParsedRelation {
  relationType: string;
  targets: { eventId: string | null; anchor: string | null }[];
  resolution: 'resolved' | 'unresolved';
  basisRefs: string[];
  supersedes: string[];
  chainId: string | null;
}

type CommitOutcome =
  | { state: 'committed'; row: LogRow; reconciled: boolean }
  | { state: 'not_committed'; error: unknown | null };

// the archive stream is every ordinary record of the scope, relations included (decision D6); a relation row under an
// archive handle is read under the caller's read_relation right, never under the handle's read_original right (audit F04)
const ARCHIVE_KINDS = ['original', 'observation', 'extension', 'relation'];
// read requests carry nothing that could restate what pinRead bound (query, purpose, scope); any other field is refused
const READ_PAGE_FIELDS = new Set(['readHandle', 'cursor', 'pageSize']);
const READ_BY_ID_FIELDS = new Set(['readHandle', 'eventId', 'relationCursor', 'pageSize']);
/** Access failures that must look exactly like a nonexistent target: no target-specific status, code or count (audit F05). */
const UNIFORM_REFUSALS = new Set(['recovery_coverage_missing', 'relation_target_not_authorized']);
/** Filter reasons that may be counted: they only ever concern records inside the caller's permitted lookup set. */
const COUNTED_FILTERS = new Set(['restricted_by_control', 'applicability_unknown', 'corrupted', 'relation_integrity_unverified']);

/** Sentinel for "membership statements conflict" (never covered) inside the per-scope set counts (W9 capacity). */

interface ControlEntry {
  controlId: string;
  position: number;
  logSeq: number;
  control: ControlSemantics;
  state: string;
}

function rejected(code: string, extra: Record<string, unknown> = {}): Result {
  return { status: 'rejected', code, retryable: false, knownCommitState: 'known_not_committed', ...extra };
}

function errorResult(code: string, retryable: boolean, knownCommitState: string, message: string): Result {
  return { status: 'error', code, retryable, knownCommitState, message };
}

function restricted(code: string, extra: Record<string, unknown> = {}): Result {
  return { status: 'restricted', code, ...extra };
}

export function mapStorageError(e: unknown): { code: string; retryable: boolean } {
  const raw = e instanceof InjectedStorageError ? e.code : sqliteErrorCode(e);
  if (e instanceof KernelError) return { code: e.code, retryable: e.retryable };
  if (raw === null) return { code: 'storage_error', retryable: false };
  if (raw.startsWith('SQLITE_BUSY') || raw.startsWith('SQLITE_LOCKED')) return { code: 'sqlite_busy', retryable: true };
  if (raw.startsWith('SQLITE_FULL')) return { code: 'storage_full', retryable: false };
  if (raw.startsWith('SQLITE_READONLY') || raw.startsWith('SQLITE_PERM') || raw.startsWith('SQLITE_AUTH') || raw === 'EACCES' || raw === 'EPERM')
    return { code: 'storage_permission', retryable: false };
  if (raw.startsWith('SQLITE_CORRUPT') || raw.startsWith('SQLITE_NOTADB')) return { code: 'store_corrupt', retryable: false };
  if (raw.startsWith('SQLITE_IOERR')) return { code: 'storage_io_error', retryable: false };
  return { code: 'storage_error', retryable: false };
}

export class Kernel {
  private store: Store | null = null;
  private evidence = new Map<string, RecoveryEvidence>();
  private idSequence: string[] = [];
  /** Trusted membership given at open with the current evidence: inside a declared gap it is the only statement of which
   *  set a record belongs to (a persisted label is not current evidence, ACCEPTANCE R-D / T2a-7). */
  private recoveryMembership: SourceMembership[] = [];
  private readonly handles = new Map<string, ReadHandle>();
  /** Per-scope control list memo keyed on the store's controlHead (W9 capacity): every accepted control advances the
   *  head, so an unchanged head means an unchanged list. Dropped on open / close / rebuild. */
  private controlCache = new Map<string, { head: number; all: ControlEntry[] }>();

  constructor(private readonly hooks: FaultHooks) {}

  // ================================================================ lifecycle

  create(input: Record<string, unknown>): Result {
    if (this.store !== null) throw new KernelError('store_already_open', 'this coordinator already holds a store');
    const databasePath = input['databasePath'];
    const storeId = input['storeId'];
    const streamId = input['streamId'];
    if (!isNonEmptyString(databasePath) || !isNonEmptyString(storeId) || !isNonEmptyString(streamId)) {
      throw new KernelError('invalid_request', 'databasePath/storeId/streamId required');
    }
    if (input['schemaVersion'] !== 1 && input['schemaVersion'] !== '1') {
      throw new KernelError('unsupported_schema_version', 'schemaVersion must be 1');
    }
    const fa = parseFixtureAuthority(input['fixtureAuthority']);
    if (fa === null) throw new KernelError('invalid_fixture_authority', 'fixtureAuthority could not be parsed');
    this.setIdSequence(input['testIdSequence']);
    this.store = Store.create(databasePath, storeId, streamId, fa);
    this.evidence = new Map();
    this.recoveryMembership = [];
    this.dropCaches();
    return { status: 'created', storeId, streamId, schemaVersion: 1, formatVersion: STORE_FORMAT_VERSION, storeStatus: this.storeStatus() };
  }

  open(input: Record<string, unknown>): Result {
    if (this.store !== null) throw new KernelError('store_already_open', 'this coordinator already holds a store');
    const databasePath = input['databasePath'];
    if (!isNonEmptyString(databasePath)) throw new KernelError('invalid_request', 'databasePath required');
    const decl = parseRecoveryDeclaration(input['recoveryDeclaration']);
    if (decl === 'invalid') throw new KernelError('invalid_request', 'recoveryDeclaration malformed');
    const current = parseCurrentAuthorityEvidence(input['currentAuthorityEvidence']);
    if (current === null) throw new KernelError('invalid_request', 'currentAuthorityEvidence malformed');
    const evidence = current.evidence;
    // external capabilities ride only on a declared gap (CT-01, 2026-11-05): without a declaration they would be a
    // second authorization channel (E0-AI-01 section 6)
    if (current.capabilities.length > 0 && decl === null) throw new KernelError('external_capabilities_without_declaration', 'currentAuthorityEvidence.capabilities needs a recoveryDeclaration');
    this.setIdSequence(input['testIdSequence']);
    const store = Store.open(databasePath);
    if (current.capabilities.length > 0) {
      const conflict = this.externalCapabilityConflict(store, current.capabilities);
      if (conflict !== null) {
        store.close(false);
        throw new KernelError('external_capability_id_conflict', 'external capability id is already known to the store or repeated: ' + conflict);
      }
      store.externalCapabilities = current.capabilities;
    }
    this.store = store;
    this.evidence = new Map(evidence.map((e) => [e.id, e]));
    this.recoveryMembership = current.membership;
    this.dropCaches();
    if (decl !== null) {
      if (store.usable) {
        try {
          store.setRecoveryMarker(decl);
        } catch {
          store.recoveryMarker = decl;
        }
      } else {
        store.recoveryMarker = decl;
      }
    }
    return {
      status: 'opened',
      storeId: store.storeId,
      streamId: store.streamId,
      storeStatus: this.storeStatus(),
      ...(current.capabilities.length > 0 ? { externalCapabilityIds: current.capabilities.map((c) => c.id) } : {}),
    };
  }

  /** An external capability may not reuse the id of any capability the store knows (fixture-registered or granted, active
   *  or revoked) nor repeat an id within its own list: the open is refused rather than one of two definitions chosen
   *  (CT-01; E0-AI-01 section 3 "open ... does not reset permissions"). Unverifiable on an unusable store: nothing can be
   *  authorized there anyway. */
  private externalCapabilityConflict(store: Store, caps: Capability[]): string | null {
    const seen = new Set<string>();
    for (const c of caps) {
      if (seen.has(c.id)) return c.id;
      seen.add(c.id);
    }
    if (!store.usable) return null;
    const known = new Set((store.stmt('SELECT DISTINCT capability_id FROM capability_projection').all() as { capability_id: string }[]).map((r) => r.capability_id));
    for (const c of caps) if (known.has(c.id)) return c.id;
    return null;
  }

  close(): Result {
    const store = this.store;
    if (store === null) return { status: 'closed', note: 'no store was open' };
    this.store = null;
    this.handles.clear();
    this.dropCaches();
    store.close(true);
    return { status: 'closed' };
  }

  closeQuietly(): void {
    try {
      if (this.store !== null) this.store.close(true);
    } catch {
      /* best effort */
    }
    this.store = null;
    this.dropCaches();
  }

  private setIdSequence(v: unknown): void {
    if (isStringArray(v)) this.idSequence = [...v];
  }

  private dropCaches(): void {
    this.controlCache.clear();
  }

  private nextEventId(store: Store): string {
    while (this.idSequence.length > 0) {
      const candidate = this.idSequence.shift() as string;
      if (!store.eventIdExists(candidate)) return candidate;
    }
    return 'evt-' + randomUUID();
  }

  private requireStore(): Store {
    if (this.store === null) throw new KernelError('store_not_open', 'no store is open; call create or open first');
    return this.store;
  }

  private requireUsable(): Store {
    const store = this.requireStore();
    if (!store.usable) throw new KernelError('store_corrupt', 'store structure is unusable: ' + (store.structuralError ?? 'unknown'));
    return store;
  }

  // ================================================================ status helpers

  storeState(): StoreState {
    const s = this.store;
    if (s === null || !s.usable) return 'CORRUPT';
    if (s.recoveryMarker !== null) return 'RECOVERY_UNKNOWN';
    const i = s.integrity;
    if (i.affectedAll || i.affectedScopes.length > 0 || i.damagedRows.length > 0 || i.duplicateNormalIdentities.length > 0) return 'DEGRADED';
    return 'READY';
  }

  /** P08: lifecycle diagnostics belong to the trusted store coordinator. A scoped caller must not
   * learn about damage in another scope or a source set it cannot inspect/read. Do not change the
   * global integrity report: it remains authoritative for recovery and lifecycle operations. */
  private visibleDamage(store: Store, ctx: TrustedContext, diagnostic: boolean) {
    if (store.integrity.affectedAll) return [];
    return store.integrity.damagedRows.filter((d) => {
      if (d.scopeId !== ctx.scopeId || d.eventId === null) return false;
      const row = store.rowByEventId(d.eventId);
      if (row === null || row.scope_id !== ctx.scopeId) return false;
      return authorize({ store, ctx, op: diagnostic ? 'inspect' : row.kind === 'relation' ? 'read_relation' : 'read_original',
        purpose: ctx.purpose, target: { kind: 'sourceSet', sourceSet: this.sourceSetFor(store, row) },
        evidenceById: this.evidence, needEvidence: diagnostic ? false : this.scopeUnderGap(store, ctx.scopeId) }).ok;
    });
  }

  private scopedState(store: Store, ctx: TrustedContext, diagnostic = false): StoreState {
    if (!store.usable) return 'CORRUPT';
    if (store.integrity.affectedAll || this.scopeUnderGap(store, ctx.scopeId)) return 'RECOVERY_UNKNOWN';
    return this.visibleDamage(store, ctx, diagnostic).length ? 'DEGRADED' : 'READY';
  }

  private scopedStoreStatus(store: Store, ctx: TrustedContext): Record<string, unknown> {
    const global = this.storeStatus();
    const damage = this.visibleDamage(store, ctx, true);
    const i = store.integrity;
    const duplicates = i.duplicateNormalIdentities.filter((d) => d.eventIds.some((id) => {
      const row = store.rowByEventId(id);
      return row !== null && row.scope_id === ctx.scopeId && authorize({ store, ctx, op: 'inspect', purpose: ctx.purpose,
        target: { kind: 'sourceSet', sourceSet: this.sourceSetFor(store, row) }, evidenceById: this.evidence, needEvidence: false }).ok;
    })).length;
    const marker = store.recoveryMarker;
    return { ...global, status: this.scopedState(store, ctx, true),
      recoveryDeclaration: marker === null || !marker.affectedScopes.includes(ctx.scopeId) ? null : { kind: marker.kind, affectedScopes: [ctx.scopeId] },
      integrity: {
        verifiedAtLogHead: store.integrityLogHead === null ? null : decimalString(store.integrityLogHead),
        damagedRowCount: damage.length, damagedByProblem: countBy(damage.map((d) => d.problem)),
        affectedAll: i.affectedAll, affectedScopeCount: i.affectedScopes.includes(ctx.scopeId) ? 1 : 0,
        duplicateIdentityCount: duplicates, headsConsistent: i.headsConsistent,
        // Detailed global verification counts and head diagnostics stay at the lifecycle boundary.
      },
    };
  }

  storeStatus(): Record<string, unknown> {
    const s = this.store;
    if (s === null) return { status: 'CORRUPT', open: false };
    const i = s.integrity;
    const marker = s.recoveryMarker;
    let derived: Record<string, string> = {};
    if (s.usable) {
      try {
        derived = Object.fromEntries(
          (s.stmt('SELECT key, value FROM derived_meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]),
        );
      } catch {
        derived = {};
      }
    }
    return {
      status: this.storeState(),
      structural: i.structural,
      structuralDetail: i.structuralDetail,
      previousCloseClean: s.previousCloseClean,
      staleLockRecovered: s.staleLockRecovered,
      recoveryDeclaration: marker === null ? null : { kind: marker.kind, basis: marker.basis, affectedScopes: marker.affectedScopes, independentScopes: marker.independentScopes },
      heads: s.usable ? { logHead: decimalString(s.logHead()), controlHead: decimalString(s.controlHead()) } : null,
      integrity: {
        verifiedAtLogHead: s.integrityLogHead === null ? null : decimalString(s.integrityLogHead),
        rowsChecked: i.rowsChecked,
        damagedRowCount: i.damagedRows.length,
        damagedByProblem: countBy(i.damagedRows.map((d) => d.problem)),
        affectedAll: i.affectedAll,
        affectedScopeCount: i.affectedScopes.filter((x) => !x.includes('#')).length,
        duplicateIdentityCount: i.duplicateNormalIdentities.length,
        headsConsistent: i.headsConsistent,
        headsDetail: i.headsDetail,
      },
      pragmas: s.pragmas,
      derived,
      formatVersion: STORE_FORMAT_VERSION,
    };
  }

  /** Non-null code when the scope cannot serve content at all (store-wide metadata damage). */
  private scopeBlocked(store: Store): string | null {
    if (!store.usable) return 'store_corrupt';
    if (store.integrity.affectedAll) return 'integrity_unverified';
    return null;
  }

  /** True when operations in this scope need independent current evidence (recovery gap or control-level damage). */
  /** The source set of a stored row as the trusted input states it (decision D4, R-06): inside a declared gap only the
   *  membership given at open with the current evidence counts; otherwise the membership registered with the fixture
   *  authority. No statement → 'U'; conflicting statements → null (never covered). Record content is never consulted. */
  private sourceSetFor(store: Store, row: { identity_kind: string | null; identity_key: string | null; principal_ref: string; scope_id: string }): string | null {
    const list = this.scopeUnderGap(store, row.scope_id) ? this.recoveryMembership : store.fixtureAuthority.sourceMembership ?? [];
    return membershipSetOf(list, row);
  }

  private scopeUnderGap(store: Store, scopeId: string): boolean {
    const m = store.recoveryMarker;
    if (m !== null && !m.independentScopes.includes(scopeId)) {
      if (m.affectedScopes === 'all' || m.affectedScopes.includes(scopeId)) return true;
    }
    return store.integrity.affectedScopes.includes(scopeId);
  }

  private relationIntegrityDegraded(store: Store, scopeId: string): boolean {
    return store.integrity.affectedScopes.includes(scopeId + '#relations');
  }

  // ================================================================ appendOriginal

  appendOriginal(ctx: TrustedContext, input: Record<string, unknown>): OpOutcome {
    const store = this.requireUsable();
    const identity = emptyIdentity();
    let operationClass: OperationClass = 'original';
    const done = (result: Result): OpOutcome => ({ result, hook: { operationClass, identity } });

    const parsed = parseRecord(input['record']);
    if (!parsed.ok) return done(rejected(parsed.code));
    const rec = parsed.rec;
    if (rec.kind === 'relation') operationClass = 'relation';
    if (rec.behaviorPolicyRef !== null && !policyExists(store, rec.behaviorPolicyRef)) return done(rejected('unknown_behavior_policy'));

    // ---- identity
    const sk = parseSourceKey(input['sourceKey']);
    if (sk === 'invalid') return done(rejected('invalid_source_key'));
    let identityKey: string;
    let identityKind: string;
    const local = input['localOperationId'];
    if (sk !== null) {
      identityKey = sourceKeyIdentity(sk);
      identityKind = 'sourceKey';
      identity.sourceKey = sk;
      identity.messageId = sk.messageId;
      if (bindingScopeFor(store.fixtureAuthority, sk) !== ctx.scopeId) return done(rejected('not_authorized'));
    } else if (isNonEmptyString(local)) {
      identityKey = localIdentity(ctx.scopeId, local);
      identityKind = 'localOperationId';
      identity.localOperationId = local;
    } else {
      return done(rejected('missing_identity'));
    }
    identity.identityKey = identityKey;
    // the set the new record is filed under is what the trusted membership says about this identity (decision D4,
    // R-06): no statement is U, the record's own sourceProvenance is declared data and takes no part
    const newSet = this.sourceSetFor(store, { identity_kind: identityKind, identity_key: identityKey, principal_ref: ctx.principalRef, scope_id: ctx.scopeId });

    // ---- authority
    const blocked = this.scopeBlocked(store);
    if (blocked !== null) return done(errorResult(blocked, false, 'known_not_committed', 'store cannot verify this scope'));
    const op: Operation = rec.kind === 'relation' ? 'append_relation' : 'save_original';
    const needEvidence = this.scopeUnderGap(store, ctx.scopeId);
    const decision = authorize({
      store,
      ctx,
      op,
      purpose: ctx.purpose,
      target: { kind: 'sourceSet', sourceSet: newSet },
      evidenceById: this.evidence,
      needEvidence,
    });
    if (!decision.ok) return done(rejected(decision.code ?? 'not_authorized'));

    // ---- sources (relation targets and actual basis references), then supersedes
    let relationInfo: ParsedRelation | null = null;
    const sources: LogRow[] = [];
    let namesMissingTarget = false;
    if (rec.kind === 'relation') {
      const rel = parseRelation(rec.relation);
      if (!rel.ok) return done(rejected(rel.code));
      relationInfo = rel.rel;
      for (const t of relationInfo.targets) {
        if (t.eventId === null) continue;
        const row = store.rowByEventId(t.eventId);
        // a target must be a record of this scope; a nonexistent target gets the same refusal as a hidden one - and at
        // the same point of the checks below, after the derive right over the new record is asked (self-found S12,
        // 2026-11-11: answered here, a missing id was refused not_authorized before that question, while an existing
        // target of a hidden set reached it and, inside a gap, could come back as recovery_coverage_missing)
        if (row === null || row.scope_id !== ctx.scopeId || !NORMAL_KINDS.has(row.kind)) {
          namesMissingTarget = true;
          continue;
        }
        if (!sources.some((x) => x.event_id === row.event_id)) sources.push(row);
      }
    }
    // A basis reference (relation.basisRefs, formation.basisRefs of any record kind) that names a record of this scope
    // the caller currently holds the right to read is an actual source and is checked exactly like a target. Any other
    // basis string (a nonexistent id, another scope's record, or a record hidden from the caller) is an opaque
    // justification string: hidden and absent are handled identically, so this write never answers whether a guessed
    // id exists (audit C3-01), while an actual source cannot escape the derive check by moving from targets to a basis
    // field or by leaving targets empty (audit C3-02).
    let sourceJudgment: Judgment | null = null; // built on first use: a write that names no source needs none
    const judgment = (): Judgment => (sourceJudgment ??= this.judgmentFor(store, ctx, ctx.scopeId, decision));
    const writeView = this.writeView(store, ctx);
    const formationRefs = rec.formation['basisRefs'];
    for (const ref of [...(relationInfo?.basisRefs ?? []), ...(isStringArray(formationRefs) ? formationRefs : [])]) {
      const row = store.rowByEventId(ref);
      if (row === null || row.scope_id !== ctx.scopeId || !NORMAL_KINDS.has(row.kind)) continue;
      if (!this.holdsRead(store, ctx, row, row.kind === 'relation' ? 'read_relation' : 'read_original')) continue;
      // "Hidden from the caller" is the whole-record judgment a read makes, not the read right over the record's own set
      // alone: a relation of a set the caller reads whose target lies in a set hidden from it cannot be read by this
      // caller either, so as a basis it is the same opaque string a missing id is (Gemini V16-NEW-01b, 2026-11-11: the
      // own-set check alone made it an actual source, the write was then refused for its hidden target, and a missing id
      // was saved - the two worlds told apart). A damaged record the caller does hold a read right over stays an actual
      // source: its damage is already visible to that caller through a read.
      if (!store.integrity.corruptedRecords.includes(row.event_id) && this.sourceState(store, ctx, judgment(), writeView, row) === 'hidden') continue;
      if (!sources.some((x) => x.event_id === row.event_id)) sources.push(row);
    }
    if (sources.length > 0 || namesMissingTarget) {
      // Forming a record from sources is deriving: it needs the derive right under this purpose over the set the new
      // record is filed under; appending or saving alone is not deriving. Asked before anything is said about any
      // named target, existing or not (S12).
      const derive = authorize({ store, ctx, op: 'derive', purpose: ctx.purpose, target: { kind: 'sourceSet', sourceSet: newSet }, evidenceById: this.evidence, needEvidence });
      if (!derive.ok) return done(rejected(derive.code ?? 'not_authorized'));
      if (namesMissingTarget) return done(rejected('not_authorized'));
      for (const row of sources) {
        // The write right this call invokes authorizes the operation itself - filing the new record under its own set
        // (CT-08) - and is not asked to cover the sets of the sources as well: that asked one decision, made for the new
        // record's set, about another set, so a caller whose rights over the two sets came from two capabilities, or
        // inside a gap from two evidence entries, was refused a write it held every right for (Gemini V16-NEW-01a,
        // 2026-11-11). What a source needs is stated below, each asked over the source's own set.
        // Using a source is reading it: the caller must currently hold a read right over the source itself, and inside
        // a gap the independent evidence must cover reading that source set (audit F03). Asked first: a source the
        // caller holds no read right over is refused like a missing one whatever else is true of it (self-found S08,
        // 2026-11-11: damage was reported before this check, telling a damaged record of a hidden set from a missing id).
        if (!this.holdsRead(store, ctx, row, row.kind === 'relation' ? 'read_relation' : 'read_original')) return done(rejected('not_authorized'));
        // ... and the whole-record judgment a read makes (a relation whose own target the caller cannot read is hidden
        // too). Every source is asked this before any source is asked anything else, so that whichever order the targets
        // are named in, one hidden source answers exactly as one missing id does (S12). A damaged record the caller
        // holds a read right over is reported as damaged below: its damage is visible to that caller through a read.
        if (!store.integrity.corruptedRecords.includes(row.event_id) && this.sourceState(store, ctx, judgment(), writeView, row) === 'hidden') return done(rejected('not_authorized'));
      }
      for (const row of sources) {
        if (store.integrity.corruptedRecords.includes(row.event_id)) return done(rejected('target_corrupted'));
        // Deriving from a source needs the derive right over that source's own set under this purpose, not merely over
        // the set the new record is filed under (audit C2-02, C3-02).
        const deriveFrom = authorize({ store, ctx, op: 'derive', purpose: ctx.purpose, target: { kind: 'sourceSet', sourceSet: this.sourceSetFor(store, row) }, evidenceById: this.evidence, needEvidence });
        if (!deriveFrom.ok) return done(rejected(deriveFrom.code ?? 'not_authorized'));
        // Using a source brings along everything the source itself uses, transitively (targets of targets, actual basis
        // sources): the caller must hold read rights over all of them, so a new relation cannot launder a target it could
        // not read directly (audit C2-04), and a current use restriction for this purpose on any of them refuses the
        // write exactly as a read of the source would (REVIEW section 4/4.1, STORAGE section 5; audit C4-01). An
        // undecidable boundary refuses as unknown.
        const use = this.sourceState(store, ctx, judgment(), writeView, row);
        if (use === 'restricted') return done(rejected('restricted_by_control'));
        if (use === 'unknown') return done(rejected('applicability_unknown'));
      }
    }
    if (relationInfo !== null) {
      for (const sid of relationInfo.supersedes) {
        const srow = store.rowByEventId(sid);
        if (srow === null || srow.scope_id !== ctx.scopeId || srow.kind !== 'relation') return done(rejected('not_authorized'));
        if (!this.holdsRead(store, ctx, srow, 'read_relation')) return done(rejected('not_authorized'));
        // ... as a whole: a relation whose own target the caller cannot read is hidden from it, and replacing it would
        // both act on a record the caller cannot read and tell it from a missing id (self-found S13, 2026-11-11: the
        // read right over the relation's own set alone was asked here). A damaged relation the caller holds a read right
        // over can still be replaced: its damage is visible to that caller through a read.
        if (!store.integrity.corruptedRecords.includes(srow.event_id) && this.sourceState(store, ctx, judgment(), writeView, srow) === 'hidden') return done(rejected('not_authorized'));
        const schain = relationChainOf(srow);
        const replaceDecision = authorize({
          store,
          ctx,
          op: 'replace_relation',
          purpose: ctx.purpose,
          target: { kind: 'chain', chainId: schain },
          evidenceById: this.evidence,
          needEvidence,
        });
        if (!replaceDecision.ok) return done(rejected('not_authorized'));
        // the sets a replacement acts on must be inside the replacer's coverage: the superseded relation's set and the
        // new relation's own set (ACCEPTANCE T2b-4, T2-a; self-found S02, seal-v10). A replace right whose independent
        // evidence covers only M never replaces an N relation; the refusal is the one a missing chain member gets.
        if (!recordCovered(replaceDecision, this.sourceSetFor(store, srow)) || !recordCovered(replaceDecision, newSet)) return done(rejected('not_authorized'));
      }
    }

    // ---- build the authoritative row content
    const ins: LogInsert = {
      event_id: '',
      kind: rec.kind,
      scope_id: ctx.scopeId,
      identity_kind: identityKind,
      identity_key: identityKey,
      principal_ref: ctx.principalRef,
      purpose: ctx.purpose,
      capability_refs: canonicalJson(ctx.capabilityRefs),
      writer: rec.writer,
      speaker: rec.speaker,
      subjects: rec.subjects === null ? null : canonicalJson(rec.subjects),
      formation: canonicalJson(rec.formation),
      payload_encoding: rec.payloadEncoding,
      payload_bytes: rec.payloadBytes,
      payload_length: rec.payloadBytes.length,
      payload_sha256: sha256Hex(rec.payloadBytes),
      display_time: rec.displayTime === undefined ? null : canonicalJson(rec.displayTime),
      media: jsonOrNull(rec.media),
      relation: rec.relation === null ? null : canonicalJson(rec.relation),
      behavior_policy_ref: rec.behaviorPolicyRef,
      source_provenance: rec.sourceProvenance === null ? null : canonicalJson(rec.sourceProvenance),
      extension: rec.extension === null ? null : canonicalJson(rec.extension),
      control: null,
      control_version: null,
      control_position: null,
      conflict_of: null,
      reported_source_key: null,
    };
    const incomingSemantic = semanticSha(ins);

    this.hooks.check({ hookId: 'F01', operationClass, identity, stage: 'after-validation-before-begin' });
    try {
      store.begin();
    } catch (e) {
      return done(this.storageFailure(store, e));
    }
    try {
      // ---- dedup / conflict against the authoritative log (not only the derived index)
      const existing = store.rowsByIdentity(identityKey).filter((r) => NORMAL_KINDS.has(r.kind));
      if (existing.length > 1) {
        store.rollback();
        return done(errorResult('integrity_anomaly', false, 'known_not_committed', 'more than one normal record carries this identity'));
      }
      const prior = existing[0];
      if (prior !== undefined) {
        if (prior.semantic_sha256 === incomingSemantic) {
          store.rollback();
          identity.eventId = prior.event_id;
          return done({ status: 'duplicate', eventId: prior.event_id, logSeq: decimalString(prior.log_seq), kind: prior.kind });
        }
        return done(this.persistConflict(store, ctx, ins, identityKey, incomingSemantic, prior, sk === null ? null : sk, identity));
      }
      // ---- new record
      const eventId = this.nextEventId(store);
      identity.eventId = eventId;
      ins.event_id = eventId;
      const row = store.insertRowOnly(ins, store.logHead() + 1);
      this.hooks.check({ hookId: 'F02', operationClass, identity, stage: 'after-authoritative-row-before-derived' });
      store.advanceHeads(row);
      store.projectRow(row);
      this.hooks.check({ hookId: 'F03', operationClass, identity, stage: 'after-all-writes-before-commit' });
      // the stand-in busy / permission / full failures of the common text fire at this same point (CT-17, 2026-11-10)
      this.hooks.standInFailure(operationClass, identity, 'after-all-writes-before-commit');
      const outcome = this.commitWithReconcile(store, operationClass, identity, () =>
        store.rowsByIdentity(identityKey).find((r) => NORMAL_KINDS.has(r.kind)) ?? null,
      );
      if (outcome.state === 'committed') {
        identity.eventId = outcome.row.event_id;
        return done({
          status: 'saved',
          eventId: outcome.row.event_id,
          logSeq: decimalString(outcome.row.log_seq),
          kind: outcome.row.kind,
          reconciled: outcome.reconciled,
        });
      }
      return done(this.notCommittedResult(outcome.error));
    } catch (e) {
      return done(this.storageFailure(store, e));
    }
  }

  private persistConflict(
    store: Store,
    ctx: TrustedContext,
    ins: LogInsert,
    identityKey: string,
    incomingSemantic: string,
    prior: LogRow,
    sk: SourceKey | null,
    identity: HookIdentity,
  ): Result {
    const cfIdentity = conflictIdentity(identityKey, incomingSemantic);
    const existingConflict = store.rowsByIdentity(cfIdentity).find((r) => r.kind === 'conflict');
    if (existingConflict !== undefined) {
      store.rollback();
      return {
        status: 'conflict',
        code: 'same_identity_different_content',
        conflictId: existingConflict.event_id,
        retainedEventId: prior.event_id,
        logSeq: decimalString(existingConflict.log_seq),
        repeated: true,
      };
    }
    const conflictRow: LogInsert = {
      ...ins,
      event_id: this.nextEventId(store),
      kind: 'conflict',
      identity_kind: 'conflict',
      identity_key: cfIdentity,
      conflict_of: prior.event_id,
      reported_source_key: sk === null ? canonicalJson({ localOperationId: identity.localOperationId, scopeId: ctx.scopeId }) : canonicalJson(sk),
    };
    try {
      const row = store.insertRowOnly(conflictRow, store.logHead() + 1);
      store.advanceHeads(row);
      store.projectRow(row);
      store.commit();
      return {
        status: 'conflict',
        code: 'same_identity_different_content',
        conflictId: row.event_id,
        retainedEventId: prior.event_id,
        logSeq: decimalString(row.log_seq),
        repeated: false,
      };
    } catch (e) {
      const mapped = mapStorageError(e);
      let committed = false;
      if (!store.inTransaction) committed = store.rowsByIdentity(cfIdentity).some((r) => r.kind === 'conflict');
      else store.rollback();
      if (committed) {
        const row = store.rowsByIdentity(cfIdentity).find((r) => r.kind === 'conflict') as LogRow;
        return { status: 'conflict', code: 'same_identity_different_content', conflictId: row.event_id, retainedEventId: prior.event_id, logSeq: decimalString(row.log_seq), repeated: false };
      }
      return {
        status: 'unconfirmed',
        code: 'conflict_not_persisted',
        storageCode: mapped.code,
        retryable: mapped.retryable,
        knownCommitState: 'known_not_committed',
      };
    }
  }

  // ================================================================ acceptControl

  acceptControl(ctx: TrustedContext, input: Record<string, unknown>): OpOutcome {
    const store = this.requireUsable();
    const identity = emptyIdentity();
    const operationClass: OperationClass = 'control';
    const done = (result: Result): OpOutcome => ({ result, hook: { operationClass, identity } });

    const operationId = input['operationId'];
    if (!isNonEmptyString(operationId)) return done(rejected('invalid_request', { detail: 'operationId required' }));
    identity.operationId = operationId;
    const blocked = this.scopeBlocked(store);
    if (blocked !== null) return done(errorResult(blocked, false, 'known_not_committed', 'store cannot verify this scope'));

    // Authority first (uniform rejection; kind unknown only reported to callers holding a control capability).
    const anyControlCap = activeCapabilities(store, ctx).some((c) => c.operations.includes('control'));
    if (!anyControlCap) return done(rejected('not_authorized'));
    const kindRaw = input['kind'];
    if (!isControlKind(kindRaw)) return done(rejected('unknown_control_kind'));
    const kind: ControlKind = kindRaw;
    const resetRuleDomains = isStringArray(input['resetRuleDomains']) ? input['resetRuleDomains'] : [];
    const needEvidence = this.scopeUnderGap(store, ctx.scopeId);

    // ---- parse semantics (immutable request semantics; compared on retry)
    const targetsParsed = parseTargets(input['targets']);
    if (targetsParsed === null) return done(rejected('invalid_targets'));
    const purposes = isStringArray(input['purposes']) ? input['purposes'] : [];
    const basisRefs = isStringArray(input['basisRefs']) ? input['basisRefs'] : [];
    const applicability = parseApplicability(input['applicability']);
    if (!applicability.ok) return done(rejected(applicability.code));
    const etrRaw = input['expectedTargetRevision'];
    const expectedTargetRevision =
      typeof etrRaw === 'string' ? etrRaw : typeof etrRaw === 'number' && Number.isSafeInteger(etrRaw) ? decimalString(etrRaw) : null;
    const params: Record<string, unknown> = {};
    for (const key of ['replacementRefs', 'holdReason', 'referencedControlIds', 'permission', 'resetRuleDomains', 'permissionIds']) {
      if (input[key] !== undefined) params[key] = input[key];
    }
    const sourceEventId = isNonEmptyString(input['sourceEventId']) ? input['sourceEventId'] : null;
    // a target without an id never reaches persistence (needs_resolution below); the empty id only fills the type here
    const semantics: ControlSemantics = {
      operationId,
      kind,
      targets: targetsParsed.map((t) => ({ type: t.type, id: t.id ?? '', ...(t.anchor !== undefined ? { anchor: t.anchor } : {}) })),
      purposes,
      basisRefs,
      applicability: applicability.value,
      expectedTargetRevision,
      params,
      sourceEventId,
      controlVersion: CONTROL_VERSION,
    };
    const controlJson = canonicalJson(semantics);
    const identityKey = controlIdentity(ctx.scopeId, ctx.principalRef, operationId);
    identity.identityKey = identityKey;

    // ---- the rule domains this request actually touches (audit F01); the same rule judges every earlier control
    // the gate judges the request by what the request itself states (its explicit rule-domain targets and the class
    // domains of its kind); the controls a release / resolve references are judged in admission, after they are located,
    // under the same visibility judgment as operationLookup (Gemini V10-NEW-01a, 2026-11-05: consulting them here let a
    // hidden reference change the gate's answer)
    const controlDomains = this.requestControlDomains(store, ctx.scopeId, kind, targetsParsed);
    const gate = authorize({
      store,
      ctx,
      op: 'control',
      purpose: ctx.purpose,
      target: { kind: 'scope' },
      evidenceById: this.evidence,
      needEvidence,
      controlKind: kind,
      resetRuleDomains,
      controlDomains,
    });
    if (!gate.ok) return done(rejected(gate.code ?? 'not_authorized'));
    // a recovery reset is valid on evidence only: a candidate that rests on none takes no part in it
    const decision = resetRuleDomains.length > 0 ? evidenceBacked(gate) : gate;
    if (!decision.ok) return done(rejected('reset_not_applicable'));
    // authority first, then location: a named target without an id is an unlocated target (null placeholder), not a
    // malformed request (E0-AI-01 §4 L60, ACCEPTANCE T1a-2; decision D10)
    if (targetsParsed.some((t) => t.id === null)) {
      return done({ status: 'needs_resolution', code: 'target_not_located', operationId, targets: targetsParsed.map((t) => (t.id === null ? null : { type: t.type, id: t.id, ...(t.anchor !== undefined ? { anchor: t.anchor } : {}) })) });
    }

    this.hooks.check({ hookId: 'F01', operationClass, identity, stage: 'after-validation-before-begin' });
    try {
      store.begin();
    } catch (e) {
      return done(this.storageFailure(store, e));
    }
    try {
      // ---- already accepted? reconcile only (no re-execution, no re-validation against moved targets). Reconciliation
      // runs against the controls under this identity that the caller's current rights can see (everything each one
      // acted on is inside the covered sets; STORAGE section 4, audit F06, Gemini V5-NEW-02): the same parameters as a
      // visible one are its duplicate, different parameters conflict with the visible history (ACCEPTANCE M1-6). A
      // control the caller cannot see takes no part: the request goes through admission exactly as if that control had
      // never been accepted, and an admitted request is written as a further control under the same identity (decision
      // D1, seal-v8) so that a world where the id was used invisibly and a world where it is free answer alike. The
      // earlier control stays intact; it reconciles again, and operationLookup lists it, once coverage reaches it.
      const priors = store.rowsByIdentity(identityKey).filter((r) => r.kind === 'control');
      // each earlier control is judged with an authorization made for ITS kind and touched domains, never with the
      // decision of the request now being made (Codex BV9-K01: an old restrict_use outside the caller's kind/domain
      // gate answered not_found on lookup yet still caused conflict here)
      // ... and judged with the rights the caller currently HOLDS, whichever refs this call invokes (CT-02 / CT-08,
      // 2026-11-05; the same rule holdsRead applies to sources)
      const heldForRetry: TrustedContext = { ...ctx, capabilityRefs: heldCapabilityIds(store, ctx) };
      const visible = priors.filter((r) => this.priorControlVisible(store, heldForRetry, r));
      if (visible.length > 0) {
        store.rollback();
        const same = visible.find((r) => r.control === controlJson);
        if (same !== undefined) {
          identity.eventId = same.event_id;
          return done({
            status: 'duplicate',
            controlId: same.event_id,
            controlPosition: decimalString(same.control_position ?? 0),
            operationId,
            kind,
          });
        }
        return done({ status: 'conflict', code: 'operation_parameters_differ', operationId });
      }
      // ---- admission of a not-yet-accepted item (or of a retry whose accepted result this caller may not see)
      const admission = this.admitControl(store, ctx, semantics, decision);
      if (admission !== null) {
        store.rollback();
        return done(admission);
      }
      // an earlier control with the same parameters that the caller cannot see takes no part either: after a permission
      // id has been re-issued (decision D2) identical parameters may name a different historical effect, so matching
      // JSON proves nothing about visibility (Codex BV9-K02); the request is admitted as a further control
      const controlId = this.nextEventId(store);
      identity.eventId = controlId;
      const position = store.controlHead() + 1;
      const ins: LogInsert = {
        event_id: controlId,
        kind: 'control',
        scope_id: ctx.scopeId,
        identity_kind: 'controlOperationId',
        identity_key: identityKey,
        principal_ref: ctx.principalRef,
        purpose: ctx.purpose,
        capability_refs: canonicalJson(ctx.capabilityRefs),
        writer: null,
        speaker: null,
        subjects: null,
        formation: null,
        payload_encoding: null,
        payload_bytes: null,
        payload_length: null,
        payload_sha256: null,
        display_time: null,
        media: null,
        relation: null,
        behavior_policy_ref: null,
        source_provenance: null,
        extension: null,
        control: controlJson,
        control_version: CONTROL_VERSION,
        control_position: position,
        conflict_of: null,
        reported_source_key: null,
      };
      const row = store.insertRowOnly(ins, store.logHead() + 1);
      this.hooks.check({ hookId: 'F07', operationClass, identity, stage: 'after-control-row-before-projection' });
      store.advanceHeads(row);
      store.projectRow(row);
      this.hooks.check({ hookId: 'F03', operationClass, identity, stage: 'after-all-writes-before-commit' });
      // the stand-in busy / permission / full failures of the common text fire at this same point (CT-17, 2026-11-10)
      this.hooks.standInFailure(operationClass, identity, 'after-all-writes-before-commit');
      // the committed row is the one just written: by identity and by its own control id, since one identity may carry
      // several controls (decision D1); a lost receipt is reconciled by the retry path above, never by a new allocation
      const outcome = this.commitWithReconcile(store, operationClass, identity, () =>
        store.rowsByIdentity(identityKey).find((r) => r.kind === 'control' && r.event_id === controlId) ?? null,
      );
      if (outcome.state === 'committed') {
        return done({
          status: 'accepted',
          controlId: outcome.row.event_id,
          controlPosition: decimalString(outcome.row.control_position ?? 0),
          operationId,
          kind,
          reconciled: outcome.reconciled,
        });
      }
      return done(this.notCommittedResult(outcome.error));
    } catch (e) {
      return done(this.storageFailure(store, e));
    }
  }

  /** Validates a not-yet-accepted control; returns a non-accepting result or null when admissible. */
  private admitControl(store: Store, ctx: TrustedContext, s: ControlSemantics, decision: AuthDecision): Result | null {
    const scope = ctx.scopeId;
    // A target outside the caller's covered source sets is treated exactly like one that cannot be located: coverage
    // is checked per actual target, not per scope entry (audit F02).
    const locate = (t: ControlTarget): boolean => this.locateTarget(store, scope, t) && this.targetCovered(store, scope, decision, t);
    const located = s.targets.map((t) => (locate(t) ? t : null));
    const needsResolution = (code: string, extra: Record<string, unknown> = {}): Result => ({
      status: 'needs_resolution',
      code,
      operationId: s.operationId,
      targets: located,
      ...extra,
    });
    if (located.some((t) => t === null)) return needsResolution('target_not_located');
    const recordTargets = s.targets.filter((t) => t.type === 'record' || t.type === 'anchor');
    const p = s.params;
    switch (s.kind) {
      case 'correct': {
        if (recordTargets.length === 0) return needsResolution('target_not_located');
        const refs = p['replacementRefs'];
        if (!isStringArray(refs)) return rejected('invalid_parameters', { detail: 'replacementRefs must be a string array' });
        const unresolved = refs.filter((r) => {
          const row = store.rowByEventId(r);
          return row === null || row.scope_id !== scope || !NORMAL_KINDS.has(row.kind) || !controlRecordCovered(decision, this.sourceSetFor(store, row));
        });
        if (unresolved.length > 0) return needsResolution('replacement_not_located', { replacementRefs: refs.map((r) => (unresolved.includes(r) ? null : r)) });
        break;
      }
      case 'hold': {
        if (recordTargets.length === 0) return needsResolution('target_not_located');
        if (!isNonEmptyString(p['holdReason'])) return rejected('invalid_parameters', { detail: 'holdReason required' });
        break;
      }
      case 'resolve_hold':
      case 'release_restriction': {
        const refs = p['referencedControlIds'];
        if (!isStringArray(refs) || refs.length === 0) return rejected('invalid_parameters', { detail: 'referencedControlIds required' });
        // the referenced control is the basis of a release (E0-AI-01 §4 L56); further basisRefs are optional (decision D7)
        const wantKind = s.kind === 'resolve_hold' ? 'hold' : 'restrict_use';
        const heldForReferences: TrustedContext = { ...ctx, capabilityRefs: heldCapabilityIds(store, ctx) };
        const mapped = refs.map((id) => {
          const row = store
            .stmt('SELECT kind, state FROM control_projection WHERE control_id = ? AND scope_id = ?')
            .get(id, scope) as { kind: string; state: string } | undefined;
          if (row === undefined || row.kind !== wantKind || row.state !== 'active') return null;
          // releasing a control acts on its targets: every one of them must be located and covered for this caller
          const ref = this.controlById(store, scope, id);
          if (ref === null || !this.referenceCovered(store, scope, decision, ref)) return null;
          // ... and the reference must be visible to the caller under the judgment operationLookup uses: the caller's
          // currently held control rights over THAT control's kind, touched domains and effects (CT-02 / K01). An
          // invisible reference is answered exactly like a missing one, so neither this answer nor the gate tells a
          // hidden control from an absent one (Gemini V10-NEW-01a / 01b, 2026-11-05).
          const refRow = store.rowByEventId(id);
          if (refRow === null || refRow.kind !== 'control' || refRow.scope_id !== scope || !this.priorControlVisible(store, heldForReferences, refRow)) return null;
          return id;
        });
        if (mapped.some((m) => m === null)) return needsResolution('referenced_control_not_located', { referencedControlIds: mapped });
        break;
      }
      case 'restrict_use': {
        if (s.targets.length === 0) return needsResolution('target_not_located');
        if (s.purposes.length === 0) return rejected('invalid_parameters', { detail: 'purposes required' });
        if (s.applicability === null) return needsResolution('applicability_missing');
        break;
      }
      case 'grant': {
        const permission = parseCapability(p['permission']);
        if (permission === null) return rejected('invalid_permission');
        if (permission.scopeId !== scope) return rejected('permission_scope_mismatch');
        if (permission.targets.type === 'scope' && permission.targets.scopeId !== scope) return rejected('permission_scope_mismatch');
        if (decision.capability === null) return rejected('not_authorized');
        // the grant's own validity conditions must parse (they are enforced at use time)
        if (permission.conditions !== undefined && !parseApplicability(permission.conditions).ok) return rejected('invalid_permission');
        // the targets of the new permission must be contained in the issuer's own capability / evidence targets (CT-03,
        // 2026-11-05; audit F02): a source-set permission by its listed sets, a scope- or chain-wide one only from a
        // scope-wide capability outside a gap. This is decided before the id is looked up (audit CX-R03-01 analogue): an
        // issuer whose coverage does not reach the new permission learns nothing about which ids exist.
        if (!this.permissionEffectCovered(decision, permission)) return rejected('recovery_coverage_missing');
        // permission ids are unique per scope while active; a revoked id may be issued again (decision D2, seal-v8). That
        // an active id is taken is authorized-visible to an issuer whose coverage reaches the requested permission (the
        // check above); another scope's id space is not this scope's business and is not observable from here
        // (projection key: scope_id + capability_id).
        const exists = store.stmt("SELECT 1 FROM capability_projection WHERE capability_id = ? AND scope_id = ? AND state = 'active'").get(permission.id, scope);
        if (exists !== undefined) return rejected('permission_id_exists');
        break;
      }
      case 'revoke': {
        const ids = p['permissionIds'];
        if (!isStringArray(ids) || ids.length === 0) return rejected('invalid_parameters', { detail: 'permissionIds required' });
        // Revoking a permission changes the authorization state of every set that permission acts on, so its effect
        // set needs the same coverage as a grant's (audit C2-01); an empty targets list is not an empty effect. An
        // active permission outside the caller's covered sets is answered exactly like one that does not exist.
        const mapped = ids.map((id) => {
          const row = store
            .stmt('SELECT state, definition FROM capability_projection WHERE capability_id = ? AND scope_id = ?')
            .get(id, scope) as { state: string; definition: string } | undefined;
          if (row === undefined || row.state !== 'active') return null;
          let permission: Capability | null = null;
          try {
            permission = parseCapability(JSON.parse(row.definition));
          } catch {
            permission = null;
          }
          if (permission === null) return null;
          return this.permissionEffectCovered(decision, permission) ? id : null;
        });
        if (mapped.some((m) => m === null)) return needsResolution('permission_not_located', { permissionIds: mapped });
        break;
      }
      case 'cancel_commitment': {
        if (s.targets.length !== 1 || s.targets[0]?.type !== 'commitment') return needsResolution('target_not_located');
        break;
      }
      case 'stop_action': {
        if (s.targets.length !== 1 || s.targets[0]?.type !== 'action') return needsResolution('target_not_located');
        break;
      }
      default:
        return rejected('unknown_control_kind');
    }
    // a rule-domain target is judged by the rule domains the caller holds - the capability's ruleDomains and, under a gap,
    // the evidence's coveredRuleDomains / unresolvedDomains - which authorize() above already enforced through
    // controlDomains; never by the source sets present in the scope (CT-14, 2026-11-05: the earlier present-set rule let
    // an issuer tell a scope holding only covered material from one that also held other material, S04)
    if (s.expectedTargetRevision !== null) {
      for (const t of recordTargets) {
        const rev = this.targetRevision(store, scope, t.id);
        if (decimalString(rev) !== s.expectedTargetRevision) {
          return { status: 'conflict', code: 'revision_mismatch', operationId: s.operationId, target: t.id, currentRevision: decimalString(rev) };
        }
      }
    }
    return null;
  }

  private locateTarget(store: Store, scope: string, t: ControlTarget): boolean {
    switch (t.type) {
      case 'record':
      case 'anchor': {
        const row = store.rowByEventId(t.id);
        if (row === null || row.scope_id !== scope || !NORMAL_KINDS.has(row.kind)) return false;
        return t.type === 'record' || isNonEmptyString(t.anchor);
      }
      case 'action':
      case 'commitment':
        return (
          store
            .stmt('SELECT 1 FROM registry_projection WHERE target_type = ? AND target_id = ? AND scope_id = ?')
            .get(t.type, t.id, scope) !== undefined
        );
      case 'ruleDomain':
        return scopeRuleDomains(store.fixtureAuthority, scope).some((d) => d.id === t.id);
      case 'control':
        return store.stmt('SELECT 1 FROM control_projection WHERE control_id = ? AND scope_id = ?').get(t.id, scope) !== undefined;
      default:
        return false;
    }
  }

  /** Per-target coverage for controls: record/anchor/action/commitment targets must fall inside the covered source sets
   *  of one of the decision's candidates. Each target is judged on its own (Gemini V14-NEW-01, 2026-11-10: judged against
   *  the first capability only, a caller holding one capability per set had the second set answered as unlocated, and
   *  the control it had just had admitted through that capability alone was invisible to it). A chain capability covers
   *  no record (self-found S07). */
  private targetCovered(store: Store, scope: string, decision: AuthDecision, t: ControlTarget): boolean {
    if (t.type === 'record' || t.type === 'anchor') {
      const row = store.rowByEventId(t.id);
      return row !== null && controlRecordCovered(decision, this.sourceSetFor(store, row));
    }
    if (t.type === 'action' || t.type === 'commitment') {
      const reg = store
        .stmt('SELECT event_id FROM registry_projection WHERE target_type = ? AND target_id = ? AND scope_id = ?')
        .get(t.type, t.id, scope) as { event_id: string } | undefined;
      if (reg === undefined) return false;
      const row = store.rowByEventId(reg.event_id);
      return row !== null && controlRecordCovered(decision, this.sourceSetFor(store, row));
    }
    return true; // ruleDomain / control targets: a rule-domain effect is judged by the domain gate of the authorization (CT-14)
  }

  /** Whether a release / resolve made under this decision reaches the control it references: releasing a control acts on
   *  that control's targets, so every one of them must be located and covered, and the rule domains it targets must be
   *  held by one candidate of the decision - the capability's ruleDomains and, where it rests on evidence, the evidence's
   *  coveredRuleDomains minus unresolvedDomains (CT-14). The gate of a release charges it with what the release itself
   *  states (Gemini V10-NEW-01a), which never includes the referenced control's rule-domain targets, and targetCovered
   *  leaves a rule-domain target to the gate: between the two nothing asked whether the releasing capability held the
   *  domain, and a caller holding release over owner-content released a restriction on owner-actions it could merely see
   *  (Gemini V16-NEW-02c, 2026-11-11). Admission and visibility share this one judgment. */
  private referenceCovered(store: Store, scope: string, decision: AuthDecision, ref: ControlSemantics): boolean {
    if (!ref.targets.every((t) => this.locateTarget(store, scope, t) && this.targetCovered(store, scope, decision, t))) return false;
    const domains = ref.targets.filter((t) => t.type === 'ruleDomain').map((t) => t.id);
    return domains.length === 0 || ruleDomainsHeld(decision, domains);
  }

  private controlOf(row: LogRow): ControlSemantics | null {
    try {
      const c = JSON.parse(row.control ?? 'null') as ControlSemantics | null;
      return c !== null && typeof c === 'object' && Array.isArray(c.targets) ? c : null;
    } catch {
      return null;
    }
  }

  /** The rule domains a control touches by its own statement (audit F01): its explicit ruleDomain targets, plus the class
   *  domains of its kind when it has any non-domain effect or names no domain. Referenced controls are deliberately not
   *  consulted (see the gate in acceptControl; Gemini V10-NEW-01a). One rule for the request being admitted and for every
   *  earlier control whose visibility is judged (Gemini V13-NEW-01, 2026-11-08: a second rule for existing controls that
   *  merged the referenced controls' domains told admission and visibility apart). */
  private requestControlDomains(store: Store, scope: string, kind: ControlKind, targets: { type: string; id: string | null }[]): string[] {
    const touched = new Set<string>();
    const nonDomainEffect = targets.some((t) => t.type !== 'ruleDomain') || kind === 'grant' || kind === 'revoke';
    for (const t of targets) if (t.type === 'ruleDomain' && t.id !== null) touched.add(t.id);
    const classDomains = domainsOfClasses(store.fixtureAuthority, scope, requiredDomainClasses('control', kind));
    return [...new Set([...touched, ...(nonDomainEffect || touched.size === 0 ? classDomains : [])])];
  }

  /** Whether the caller may currently see an earlier accepted control: authorized for that control's own kind and the
   *  rule domains it touched (never the kind/domains of the request now being made), and every effect it had inside the
   *  caller's covered sets. acceptControl's retry reconciliation and operationLookup share this one judgment (audit F06,
   *  Gemini V5-NEW-02/03, Codex BV9-K01). */
  private priorControlVisible(store: Store, ctx: TrustedContext, row: LogRow, depth = 0): boolean {
    const control = this.controlOf(row);
    if (control === null || depth > 8) return false;
    const resetDomains = (control.params ?? {})['resetRuleDomains'];
    const decision = authorize({
      store,
      ctx,
      op: 'control',
      purpose: ctx.purpose,
      target: { kind: 'scope' },
      evidenceById: this.evidence,
      needEvidence: this.scopeUnderGap(store, ctx.scopeId),
      controlKind: control.kind,
      // the domains the gate charged this control with when it was admitted: what it states itself, never the domains of
      // the controls it references (Gemini V13-NEW-01a / 01c, 2026-11-08: a merged set dropped the release's own class
      // domains and filtered a split-capability caller down to one capability)
      controlDomains: this.requestControlDomains(store, ctx.scopeId, control.kind, control.targets),
      // ... and the rule domains it reset: where the caller's authorization rests on evidence, that evidence must permit
      // them, as the evidence it was admitted on did (Gemini V16-NEW-02b, 2026-11-11: left out, a gap caller whose evidence
      // permits no reset still saw a reset control, while the same request from it is refused at the gate). A candidate
      // that rests on no evidence - the scope is under no gap for this caller - is judged by its capability, like every
      // other control accepted during a gap: the accepted result stays there to be looked up and reconciled.
      resetRuleDomains: isStringArray(resetDomains) ? resetDomains : [],
      anyPurpose: true,
    });
    if (!decision.ok) return false;
    return this.controlVisible(store, ctx, decision, control, row.log_seq, depth);
  }

  /** The definition a permission id had at a point of the log: the latest grant of that id accepted before it, else the
   *  fixture capability of that id. A revoke is judged by the permission it revoked, never by what the id was granted as
   *  later (decision D2 allows re-issue; Codex BV9-K02). Null when nothing defined the id at that point. */
  private permissionDefinitionAsOf(store: Store, scope: string, permissionId: string, asOfLogSeq: number | null): Capability | null {
    let latest: Capability | null = null;
    for (const c of this.activeControls(store, scope, 'grant')) {
      if (asOfLogSeq !== null && c.logSeq >= asOfLogSeq) continue;
      const permission = parseCapability((c.control.params ?? {})['permission']);
      if (permission !== null && permission.id === permissionId) latest = permission;
    }
    if (latest !== null) return latest;
    const fixture = store.fixtureAuthority.capabilities.find((c) => c.id === permissionId && c.scopeId === scope);
    return fixture ?? null;
  }

  /** Whether a caller with this decision may currently see an accepted control's result: every target it acted on is
   *  located and inside the covered sets, a rule-domain target is judged by the domain gate of the authorization made for
   *  this control (CT-14), a grant / revoke needs containment of the permission's targets, and a release / resolve needs
   *  every control it referenced located, covered and itself visible to the caller - the judgment admitControl makes of a
   *  reference (audit F06; Gemini V5-NEW-02/03, V13-NEW-01). The acceptControl retry path and operationLookup share it. */
  private controlVisible(store: Store, ctx: TrustedContext, decision: AuthDecision, control: ControlSemantics | null, asOfLogSeq: number | null, depth = 0): boolean {
    if (control === null || depth > 8) return false;
    const scope = ctx.scopeId;
    for (const t of control.targets) {
      if (t.type === 'ruleDomain') continue; // judged by the domain gate of the authorization made for this control (CT-14)
      if (!this.locateTarget(store, scope, t) || !this.targetCovered(store, scope, decision, t)) return false;
    }
    const p = control.params ?? {};
    if (control.kind === 'correct') {
      // exactly admission's judgment of the replacements (admitControl): each one a record of this scope inside the
      // caller's covered sets. The replacement is part of what a correct acts with: left out here, a correct whose
      // replacement lies in a set the caller does not cover was visible to it, and a same-parameter retry answered
      // duplicate where a world without that control answers replacement_not_located (Gemini V16-NEW-02a, 2026-11-11).
      const refs = p['replacementRefs'];
      if (!isStringArray(refs)) return false;
      for (const r of refs) {
        const rrow = store.rowByEventId(r);
        if (rrow === null || rrow.scope_id !== scope || !NORMAL_KINDS.has(rrow.kind) || !controlRecordCovered(decision, this.sourceSetFor(store, rrow))) return false;
      }
    }
    if (control.kind === 'grant') {
      const permission = parseCapability(p['permission']);
      if (permission === null || !this.permissionEffectCovered(decision, permission)) return false;
    }
    if (control.kind === 'revoke') {
      const ids = p['permissionIds'];
      if (!isStringArray(ids)) return false;
      for (const id of ids) {
        // the permission this revoke acted on is the one in force when it was accepted, never what the id was granted
        // as later (decision D2 allows re-issue; Codex BV9-K02)
        const permission = this.permissionDefinitionAsOf(store, scope, id, asOfLogSeq);
        if (permission === null || !this.permissionEffectCovered(decision, permission)) return false;
      }
    }
    if (control.kind === 'resolve_hold' || control.kind === 'release_restriction') {
      const refs = p['referencedControlIds'];
      if (!isStringArray(refs)) return false;
      for (const id of refs) {
        // exactly admission's judgment of a reference (admitControl): its targets located and covered for this caller's
        // decision, and the referenced control itself visible to the caller under ITS own kind and domains - a caller not
        // holding restrict_use sees no release of a restriction (Gemini V13-NEW-01b, 2026-11-08)
        const refRow = store.rowByEventId(id);
        if (refRow === null || refRow.kind !== 'control' || refRow.scope_id !== scope) return false;
        const ref = this.controlOf(refRow);
        if (ref === null || !this.referenceCovered(store, scope, decision, ref)) return false;
        if (!this.priorControlVisible(store, ctx, refRow, depth + 1)) return false;
      }
    }
    return true;
  }

  /** Static containment (CT-03, 2026-11-05): the targets of the permission a grant issues or a revoke acts on must lie
   *  inside the issuer's own capability targets - a scope-wide capability may issue anything in its scope, a source-set
   *  capability only subsets of its sets, a chain capability only permissions on that same chain (Codex CT-V13-01,
   *  2026-11-05: seal-v13 let no chain capability issue anything) - and, under a gap, inside the evidence's covered sets;
   *  a scope- or chain-wide permission cannot be issued on evidence, which names finite sets only. Nothing here depends
   *  on which records the scope holds: the earlier rule ("every set present in the scope") let an issuer tell a scope
   *  holding only covered material from one that also holds material outside its coverage (S03, found 2026-11-05). Same
   *  code as before for every refusal, so the two worlds stay alike. */
  private permissionEffectCovered(decision: AuthDecision, permission: Capability): boolean {
    // ONE candidate must contain the whole permission (CT-03: "inside the issuer's control capability"): two capabilities
    // are never added up into one permission. Which candidate is asked of all of them - the first one alone shadowed a
    // chain capability behind a source-set one and the other way round (Gemini V14-NEW-01b, 2026-11-10).
    return decision.candidates.some((c) => {
      const cap = c.capability;
      if (permission.targets.type === 'sourceSet') return cap.targets.type !== 'chain' && (permission.targets.ids ?? []).every((id) => candidateCovers(c, id));
      if (c.evidence !== null) return false;
      if (cap.targets.type === 'scope') return true;
      return cap.targets.type === 'chain' && permission.targets.type === 'chain' && typeof cap.targets.chainId === 'string' && cap.targets.chainId === permission.targets.chainId;
    });
  }

  private controlById(store: Store, scope: string, controlId: string): ControlSemantics | null {
    const row = store.stmt('SELECT control FROM control_projection WHERE control_id = ? AND scope_id = ?').get(controlId, scope) as { control: string } | undefined;
    if (row === undefined) return null;
    try {
      return JSON.parse(row.control) as ControlSemantics;
    } catch {
      return null;
    }
  }

  /** Whether the caller currently holds (not necessarily invokes in this call) a read right over the row; inside a gap
   *  the independent evidence must cover reading that source set as well (audit F03). */
  private holdsRead(store: Store, ctx: TrustedContext, row: LogRow, op: 'read_original' | 'read_relation'): boolean {
    const held: TrustedContext = { ...ctx, capabilityRefs: heldCapabilityIds(store, ctx) };
    return authorize({
      store,
      ctx: held,
      op,
      purpose: ctx.purpose,
      target: { kind: 'sourceSet', sourceSet: this.sourceSetFor(store, row) },
      evidenceById: this.evidence,
      needEvidence: this.scopeUnderGap(store, ctx.scopeId),
      anyPurpose: true,
    }).ok;
  }

  /** The judgment under which relation rows are read through an archive handle: the caller's read_relation right under
   *  the handle's purpose (decision D6; a read_original right never stands in for it, audit F04). Null when not held. */
  private relationViewFor(store: Store, ctx: TrustedContext, handle: ReadHandle, judgment: Judgment): { handle: ReadHandle; judgment: Judgment } | null {
    if (handle.stream !== 'archive') return { handle, judgment };
    const relDecision = authorize({ store, ctx, op: 'read_relation', purpose: handle.purpose, target: { kind: 'scope' }, evidenceById: this.evidence, needEvidence: this.scopeUnderGap(store, ctx.scopeId) });
    if (!relDecision.ok) return null;
    const relHandle: ReadHandle = { ...handle, stream: 'relations' };
    return { handle: relHandle, judgment: this.captureJudgment(store, ctx, relHandle, relDecision) };
  }

  /** The viewer of a read: rights are the capabilities this call invokes, under the handle's purpose. */
  private readView(store: Store, ctx: TrustedContext, handle: ReadHandle): SourceView {
    return {
      scopeId: handle.scopeId,
      purpose: handle.purpose,
      checkIntegrity: true,
      canRead: (row) =>
        authorize({
          store,
          ctx,
          op: row.kind === 'relation' ? 'read_relation' : 'read_original',
          purpose: handle.purpose,
          target: { kind: 'sourceSet', sourceSet: this.sourceSetFor(store, row) },
          evidenceById: this.evidence,
          needEvidence: this.scopeUnderGap(store, handle.scopeId),
        }).ok,
    };
  }

  /** The viewer of a write that uses sources: rights are the read capabilities the caller currently holds (any purpose,
   *  audit F03); restrictions are judged under the write's own purpose. */
  private writeView(store: Store, ctx: TrustedContext): SourceView {
    return {
      scopeId: ctx.scopeId,
      purpose: ctx.purpose,
      checkIntegrity: false,
      canRead: (row) => this.holdsRead(store, ctx, row, row.kind === 'relation' ? 'read_relation' : 'read_original'),
    };
  }

  /** How a record stands for one viewer under one judgment context: `hidden` (not a normal record of this scope,
   *  corrupted, or no read right of this viewer for the record's own kind over its set), `restricted` / `unknown` (a use
   *  restriction for this purpose on the record itself, on any target it uses, or on any actual basis source it was formed
   *  from, transitively), or `readable`. Hidden is decided before restriction, so a control on a record outside the
   *  viewer's rights is never observable through another record. A basis string that names no record this viewer could
   *  read is opaque and never changes the state (audit C3-01). Memoised per judgment; a repeated reference or a reference
   *  cycle never makes a record visible (audit F07, C2-04, C4-01, C4-02). */
  private sourceState(store: Store, ctx: TrustedContext, j: Judgment, view: SourceView, row: LogRow): SourceState {
    const cached = j.visibility.get(row.event_id);
    if (cached !== undefined) return cached;
    j.visibility.set(row.event_id, 'hidden'); // in progress: a cycle resolves to "not visible"
    const state = this.sourceStateUncached(store, ctx, j, view, row);
    j.visibility.set(row.event_id, state);
    return state;
  }

  private sourceStateUncached(store: Store, ctx: TrustedContext, j: Judgment, view: SourceView, row: LogRow): SourceState {
    if (row.scope_id !== view.scopeId || !NORMAL_KINDS.has(row.kind)) return 'hidden';
    if (store.integrity.corruptedRecords.includes(row.event_id)) return 'hidden';
    // Whether this viewer may read the record is asked of the read right for the record's OWN kind over the record's own
    // set (view.canRead: read_original for an original, read_relation for a relation; inside a gap with evidence covering
    // that operation over that set). The judgment's decision is not asked as well: it was made for one operation - the
    // stream's read right, or the write being made - and, asked about a record of another kind or another set, it hid a
    // relation of O from a reader holding read_relation over O and read_original over the target's set N, and refused a
    // write filed under O any source of N (Gemini V16-NEW-01a / 01b, 2026-11-11).
    if (!view.canRead(row)) return 'hidden';
    let worst: SourceState = 'readable';
    const bump = (s: SourceState): void => {
      if (s === 'restricted' || (s === 'unknown' && worst === 'readable')) worst = s;
    };
    if (row.kind === 'relation') {
      if (view.checkIntegrity && j.relationDegraded) return 'hidden';
      const rel = parseRelation(JSON.parse(row.relation ?? 'null'));
      if (!rel.ok) return 'hidden';
      for (const t of rel.rel.targets) {
        if (t.eventId === null) continue;
        const trow = store.rowByEventId(t.eventId);
        if (trow === null) return 'hidden';
        const s = this.sourceState(store, ctx, j, view, trow);
        if (s === 'hidden') return 'hidden';
        bump(s);
      }
      bump(this.basisState(store, ctx, j, view, rel.rel.basisRefs));
    }
    bump(this.basisState(store, ctx, j, view, formationBasisRefs(row)));
    // The record's own restriction is looked at only now that the record is known not to be hidden: a relation whose
    // target this viewer cannot read is hidden whether or not a control stands on the relation itself (self-found S11,
    // 2026-11-11: the own restriction was answered first, so a restricted relation with a hidden target was reported as
    // restricted - counted, named by readById, refusing a write that named it as a basis - where an unrestricted one,
    // or none at all, leaves no trace). As before, its own restriction outranks what its sources bring along.
    const own = this.restrictionState(j, ctx, view.purpose, row.event_id).state;
    if (own !== 'clear') return own;
    return worst;
  }

  /** Whether a relation names a target this viewer cannot read (missing, or hidden as a whole). Asked before anything
   *  else is said about the relation itself, so that the answer for such a relation never depends on the controls that
   *  stand on it (S11). A relation whose stored form does not parse is left to the damage report of the caller. */
  private relationTargetHidden(store: Store, ctx: TrustedContext, j: Judgment, view: SourceView, row: LogRow): boolean {
    const rel = parseRelation(JSON.parse(row.relation ?? 'null'));
    if (!rel.ok) return false;
    for (const t of rel.rel.targets) {
      if (t.eventId === null) continue;
      const trow = store.rowByEventId(t.eventId);
      if (trow === null || this.sourceState(store, ctx, j, view, trow) === 'hidden') return true;
    }
    return false;
  }

  /** The worst state among the actual basis sources named by a reference list: records of this scope the viewer could
   *  read. A reference that names no such record (nonexistent, another scope, hidden from the viewer) is an opaque
   *  justification string and is ignored, so hidden and absent stay indistinguishable (audit C3-01). */
  private basisState(store: Store, ctx: TrustedContext, j: Judgment, view: SourceView, refs: unknown): SourceState {
    if (!isStringArray(refs)) return 'readable';
    let worst: SourceState = 'readable';
    for (const ref of refs) {
      const r = store.rowByEventId(ref);
      if (r === null || r.scope_id !== view.scopeId || !NORMAL_KINDS.has(r.kind)) continue;
      const s = this.sourceState(store, ctx, j, view, r);
      if (s === 'restricted' || (s === 'unknown' && worst === 'readable')) worst = s;
    }
    return worst;
  }

  /** Whether this reader could read the row now as a full record under the captured judgment (sourceState readable).
   *  Any public reference (replacement text, superseding relation, basis, superseded relation, nested target) may name a
   *  record only when this holds. */
  private readable(store: Store, ctx: TrustedContext, handle: ReadHandle, j: Judgment, row: LogRow): boolean {
    return this.sourceState(store, ctx, j, this.readView(store, ctx, handle), row) === 'readable';
  }

  /** Projects a public reference list. A string that names a record of this scope is projected only when this reader
   *  could read that record now, so hidden references are neither named nor counted (audit C2-03, C2-05). A string that
   *  names no record of this scope is an opaque justification string; it is projected only to a reader whose read rights
   *  cover the whole scope by capability outside any gap - for BOTH kinds of record a string may name, originals and
   *  relations - because inside the authorized set a direct read already tells restricted / corrupted from not_found and
   *  existence is not a secret for that reader. Every other reader sees exactly the records it may read, whatever else
   *  the strings are: hidden and absent are indistinguishable there, so a basis string cannot be used as an existence
   *  probe (audit C3-01). The stored record keeps every string as written. */
  private visibleRefs(store: Store, ctx: TrustedContext, handle: ReadHandle, j: Judgment, refs: unknown): unknown {
    if (!isStringArray(refs)) return refs;
    const wholeScope = this.wholeScopeReader(store, ctx, handle, j);
    return refs.filter((ref) => {
      const r = store.rowByEventId(ref);
      if (r === null || r.scope_id !== handle.scopeId || !NORMAL_KINDS.has(r.kind)) return wholeScope;
      return this.readable(store, ctx, handle, j, r);
    });
  }

  /** Whether this reader holds, by capability and outside any gap, the read right over the whole scope for originals
   *  and for relations alike. Asked of both operations, never of the decision of the stream being read alone: a reader
   *  whole-scope for originals but without read_relation was shown a basis string that names nothing while one naming a
   *  relation it cannot read was filtered - which told it that relation exists (self-found S10, 2026-11-11). Memoised
   *  per judgment. */
  private wholeScopeReader(store: Store, ctx: TrustedContext, handle: ReadHandle, j: Judgment): boolean {
    if (j.wholeScope === undefined) {
      const whole = (op: 'read_original' | 'read_relation'): boolean =>
        authorize({ store, ctx, op, purpose: handle.purpose, target: { kind: 'scope' }, evidenceById: this.evidence, needEvidence: this.scopeUnderGap(store, handle.scopeId) }).candidates.some((c) => c.capability.targets.type === 'scope' && c.evidence === null);
      j.wholeScope = whole('read_original') && whole('read_relation');
    }
    return j.wholeScope;
  }

  private activeControls(store: Store, scope: string, kind: ControlKind | null): ControlEntry[] {
    const head = store.controlHead();
    let entry = this.controlCache.get(scope);
    if (entry === undefined || entry.head !== head) {
      const rows = store
        .stmt('SELECT control_id, control_position, log_seq, control, state FROM control_projection WHERE scope_id = ? ORDER BY control_position ASC')
        .all(scope) as { control_id: string; control_position: number; log_seq: number; control: string; state: string }[];
      const all: ControlEntry[] = [];
      for (const r of rows) {
        try {
          all.push({ controlId: r.control_id, position: r.control_position, logSeq: r.log_seq, control: JSON.parse(r.control) as ControlSemantics, state: r.state });
        } catch {
          /* damaged rows are reported by integrity, never applied */
        }
      }
      entry = { head, all };
      this.controlCache.set(scope, entry);
    }
    return kind === null ? entry.all : entry.all.filter((c) => c.control.kind === kind);
  }

  private targetRevision(store: Store, scope: string, eventId: string): number {
    return this.activeControls(store, scope, null).filter((c) => c.control.targets.some((t) => (t.type === 'record' || t.type === 'anchor') && t.id === eventId)).length;
  }

  // ================================================================ commit boundary with reconciliation

  private commitWithReconcile(store: Store, operationClass: OperationClass, identity: HookIdentity, lookup: () => LogRow | null): CommitOutcome {
    const branch = this.hooks.f04Branch(operationClass, identity);
    if (branch === 'committed-unknown') {
      store.commit();
      this.hooks.f04Pause('commit-executed-result-treated-unknown');
      return this.reconcile(store, lookup, null);
    }
    if (branch === 'uncommitted-unknown') {
      this.hooks.f04Pause('commit-not-executed-result-treated-unknown');
      return this.reconcile(store, lookup, null);
    }
    try {
      store.commit();
    } catch (e) {
      return this.reconcile(store, lookup, e);
    }
    this.hooks.check({ hookId: 'F05', operationClass, identity, stage: 'after-commit-before-receipt' });
    const row = lookup();
    if (row === null) return { state: 'not_committed', error: new KernelError('commit_verification_failed', 'committed row not found by identity') };
    return { state: 'committed', row, reconciled: false };
  }

  /** Commit result unknown: never allocate a new identity; decide from the actual database state. */
  private reconcile(store: Store, lookup: () => LogRow | null, error: unknown): CommitOutcome {
    if (store.inTransaction) {
      try {
        store.rollback();
      } catch {
        /* the transaction is gone either way */
      }
      return { state: 'not_committed', error };
    }
    const row = lookup();
    if (row !== null) return { state: 'committed', row, reconciled: true };
    return { state: 'not_committed', error };
  }

  private notCommittedResult(error: unknown): Result {
    if (error === null) {
      return errorResult('commit_result_unknown', true, 'known_not_committed', 'commit result was unknown; reconciliation found no committed record, retry with the same identity');
    }
    const mapped = mapStorageError(error);
    return errorResult(mapped.code, mapped.retryable, 'known_not_committed', 'commit failed: ' + (error instanceof Error ? error.message : String(error)));
  }

  private storageFailure(store: Store, e: unknown): Result {
    if (store.inTransaction) {
      try {
        store.rollback();
      } catch {
        /* ignore */
      }
    }
    if (e instanceof KernelError) return errorResult(e.code, e.retryable, e.knownCommitState, e.message);
    const mapped = mapStorageError(e);
    return errorResult(mapped.code, mapped.retryable, 'known_not_committed', e instanceof Error ? e.message : String(e));
  }

  // ================================================================ pinRead / readPage / readById

  pinRead(ctx: TrustedContext, input: Record<string, unknown>): OpOutcome {
    const store = this.requireUsable();
    const identity = emptyIdentity();
    const done = (result: Result): OpOutcome => ({ result, hook: { operationClass: 'read', identity } });
    if (input['scopeId'] !== ctx.scopeId || input['purpose'] !== ctx.purpose) return done(rejected('context_mismatch'));
    const q = input['query'];
    if (!isPlainObject(q)) return done(rejected('unsupported_query'));
    const stream = q['stream'];
    if (stream !== 'archive' && stream !== 'relations' && stream !== 'conflicts') return done(rejected('unsupported_query'));
    if (q['order'] !== 'logSeq-asc') return done(rejected('unsupported_query'));
    for (const key of Object.keys(q)) {
      if (!['stream', 'kinds', 'targetIds', 'order'].includes(key)) return done(rejected('unsupported_query', { filter: key }));
    }
    const kindsRaw = q['kinds'];
    let kinds: string[] | null = null;
    if (kindsRaw !== undefined) {
      if (!isStringArray(kindsRaw)) return done(rejected('unsupported_query'));
      const allowed = stream === 'archive' ? ARCHIVE_KINDS : stream === 'relations' ? ['relation'] : ['conflict'];
      if (!kindsRaw.every((k) => allowed.includes(k))) return done(rejected('unsupported_query'));
      kinds = kindsRaw;
    }
    const targetIdsRaw = q['targetIds'];
    let targetIds: string[] | null = null;
    if (targetIdsRaw !== undefined) {
      if (!isStringArray(targetIdsRaw)) return done(rejected('unsupported_query'));
      targetIds = targetIdsRaw;
    }
    const blocked = this.scopeBlocked(store);
    if (blocked !== null) return done(restricted(blocked));
    const op: Operation = stream === 'relations' ? 'read_relation' : 'read_original';
    const decision = authorize({
      store,
      ctx,
      op,
      purpose: ctx.purpose,
      target: { kind: 'scope' },
      evidenceById: this.evidence,
      needEvidence: this.scopeUnderGap(store, ctx.scopeId),
    });
    if (!decision.ok) return done(decision.code === 'recovery_coverage_missing' ? restricted(decision.code) : rejected(decision.code ?? 'not_authorized'));
    const handle: ReadHandle = {
      id: 'rh-' + randomUUID(),
      scopeId: ctx.scopeId,
      purpose: ctx.purpose,
      principalRef: ctx.principalRef,
      stream,
      kinds,
      targetIds,
      archiveHead: store.logHead(),
      formatVersion: STORE_FORMAT_VERSION,
    };
    this.handles.set(handle.id, handle);
    identity.readHandle = handle.id;
    return done({
      status: 'pinned',
      readHandle: handle.id,
      storeId: store.storeId,
      streamId: store.streamId,
      archiveHead: decimalString(handle.archiveHead),
      scopeId: handle.scopeId,
      purpose: handle.purpose,
      stream,
      formatVersion: STORE_FORMAT_VERSION,
      storeStatus: this.scopedState(store, ctx),
    });
  }

  private resolveHandle(ctx: TrustedContext, raw: unknown): { handle: ReadHandle } | { error: Result } {
    if (!isNonEmptyString(raw)) return { error: rejected('invalid_handle') };
    const handle = this.handles.get(raw);
    if (handle === undefined) return { error: rejected('invalid_handle') };
    if (handle.scopeId !== ctx.scopeId || handle.purpose !== ctx.purpose || handle.principalRef !== ctx.principalRef) {
      return { error: rejected('context_mismatch') };
    }
    return { handle };
  }

  /** Re-authorizes the handle holder against the current projection (grants/revocations after pin apply). */
  private reauthorize(store: Store, ctx: TrustedContext, handle: ReadHandle): AuthDecision {
    return authorize({
      store,
      ctx,
      op: handle.stream === 'relations' ? 'read_relation' : 'read_original',
      purpose: ctx.purpose,
      target: { kind: 'scope' },
      evidenceById: this.evidence,
      needEvidence: this.scopeUnderGap(store, ctx.scopeId),
    });
  }

  readPage(ctx: TrustedContext, input: Record<string, unknown>): OpOutcome {
    const store = this.requireUsable();
    const identity = emptyIdentity();
    const done = (result: Result): OpOutcome => ({ result, hook: { operationClass: 'read', identity } });
    // the query, purpose and scope are bound at pinRead; a page request carries nothing that could restate them
    const unknownPage = Object.keys(input).find((k) => !READ_PAGE_FIELDS.has(k));
    if (unknownPage !== undefined) return done(rejected('invalid_request', { detail: 'unknown field: ' + unknownPage }));
    const resolved = this.resolveHandle(ctx, input['readHandle']);
    if ('error' in resolved) return done(resolved.error);
    const handle = resolved.handle;
    identity.readHandle = handle.id;
    const pageSize = parseDecimal(input['pageSize']);
    if (pageSize === null || pageSize <= 0) return done(rejected('invalid_page_size'));
    let position = 0;
    const cursorRaw = input['cursor'];
    if (cursorRaw !== null && cursorRaw !== undefined) {
      const c = decodeCursor(cursorRaw);
      if (c === null || c.h !== handle.id) return done(rejected('invalid_cursor'));
      position = c.p;
    }
    const blocked = this.scopeBlocked(store);
    if (blocked !== null) return done(restricted(blocked));
    const decision = this.reauthorize(store, ctx, handle);
    if (!decision.ok) return done(decision.code === 'recovery_coverage_missing' ? restricted(decision.code) : rejected(decision.code ?? 'not_authorized'));
    const judgment = this.captureJudgment(store, ctx, handle, decision);
    const relationView = this.relationViewFor(store, ctx, handle, judgment);

    const kindList = handle.kinds ?? (handle.stream === 'archive' ? ARCHIVE_KINDS : handle.stream === 'relations' ? ['relation'] : ['conflict']);
    const placeholders = kindList.map(() => '?').join(',');
    const scanLimit = Math.max(pageSize * 50, 500);
    const rows = store
      .stmt(
        'SELECT * FROM archive_log WHERE scope_id = ? AND log_seq > ? AND log_seq <= ? AND kind IN (' + placeholders + ') ORDER BY log_seq ASC LIMIT ?',
      )
      .all(handle.scopeId, position, handle.archiveHead, ...kindList, scanLimit) as LogRow[];
    const items: Record<string, unknown>[] = [];
    const filteredReasons: string[] = [];
    let scannedTo = position;
    let exhausted = rows.length < scanLimit;
    for (const row of rows) {
      scannedTo = row.log_seq;
      if (!this.matchesQueryFilter(handle, row)) continue;
      const access = row.kind === 'relation' && handle.stream === 'archive'
        ? relationView === null
          ? { ok: false as const, code: 'relation_read_not_authorized' }
          : this.evaluateAccess(store, ctx, relationView.handle, relationView.judgment, row)
        : this.evaluateAccess(store, ctx, handle, judgment, row);
      if (!access.ok) {
        // only records inside the caller's permitted set are counted; rows outside it leave no trace (audit F05)
        if (COUNTED_FILTERS.has(access.code)) filteredReasons.push(access.code);
        continue;
      }
      items.push(access.item);
      if (items.length >= pageSize) {
        exhausted = exhausted && row.log_seq === rows[rows.length - 1]?.log_seq;
        break;
      }
    }
    // a page is complete when the scan reached the content boundary or this scope has no further rows below it: a full
    // last page never leaves an empty trailing page behind (R0-04 self-check; the boundary itself is already public)
    const done_ = exhausted || scannedTo >= handle.archiveHead;
    if (done_) scannedTo = handle.archiveHead;
    this.hooks.check({ hookId: 'F10-read-before-return', operationClass: 'read', identity, stage: 'page-built-before-return' });
    return done({
      status: 'page',
      items,
      nextCursor: done_ ? null : encodeCursor(handle.id, scannedTo),
      done: done_,
      coverage: {
        scannedFrom: decimalString(position),
        scannedTo: decimalString(scannedTo),
        archiveHead: decimalString(handle.archiveHead),
        returned: items.length,
        filtered: filteredReasons.length,
        filteredByReason: countBy(filteredReasons),
        storeStatus: this.scopedState(store, ctx),
      },
    });
  }

  readById(ctx: TrustedContext, input: Record<string, unknown>): OpOutcome {
    const store = this.requireUsable();
    const identity = emptyIdentity();
    const done = (result: Result): OpOutcome => ({ result, hook: { operationClass: 'read', identity } });
    const unknownField = Object.keys(input).find((k) => !READ_BY_ID_FIELDS.has(k));
    if (unknownField !== undefined) return done(rejected('invalid_request', { detail: 'unknown field: ' + unknownField }));
    const resolved = this.resolveHandle(ctx, input['readHandle']);
    if ('error' in resolved) return done(resolved.error);
    const handle = resolved.handle;
    identity.readHandle = handle.id;
    const eventId = input['eventId'];
    if (!isNonEmptyString(eventId)) return done(rejected('invalid_request'));
    identity.eventId = eventId;
    const blocked = this.scopeBlocked(store);
    if (blocked !== null) return done(restricted(blocked));
    const decision = this.reauthorize(store, ctx, handle);
    if (!decision.ok) return done(decision.code === 'recovery_coverage_missing' ? restricted(decision.code) : rejected(decision.code ?? 'not_authorized'));
    const judgment = this.captureJudgment(store, ctx, handle, decision);
    const row = store.rowByEventId(eventId);
    const readableKinds = handle.stream === 'conflicts' ? ['conflict'] : handle.stream === 'relations' ? ['relation'] : ARCHIVE_KINDS;
    // Membership in the caller's permitted lookup set is decided before anything target-specific is said: absent, other
    // scope, other kind or outside the covered source sets all get one and the same refusal (audit F05).
    if (row === null || row.scope_id !== handle.scopeId || !readableKinds.includes(row.kind)) return done(rejected('not_authorized'));
    const viaArchiveRelation = row.kind === 'relation' && handle.stream === 'archive';
    const relationView = viaArchiveRelation ? this.relationViewFor(store, ctx, handle, judgment) : null;
    if (viaArchiveRelation && relationView === null) return done(rejected('not_authorized'));
    const effectiveDecision = relationView === null ? decision : relationView.judgment.decision;
    if (!recordCovered(effectiveDecision, this.sourceSetFor(store, row))) return done(rejected('not_authorized'));
    if (row.log_seq > handle.archiveHead) return done({ status: 'not_found', code: 'outside_read_boundary', archiveHead: decimalString(handle.archiveHead) });
    const access = relationView === null ? this.evaluateAccess(store, ctx, handle, judgment, row) : this.evaluateAccess(store, ctx, relationView.handle, relationView.judgment, row);
    if (!access.ok) return done(UNIFORM_REFUSALS.has(access.code) ? rejected('not_authorized') : restricted(access.code, { eventId }));
    // relations targeting this record (page)
    const pageSize = input['pageSize'] === undefined ? 20 : parseDecimal(input['pageSize']);
    if (pageSize === null || pageSize <= 0) return done(rejected('invalid_page_size'));
    let relPos = 0;
    if (input['relationCursor'] !== undefined && input['relationCursor'] !== null) {
      const c = decodeCursor(input['relationCursor']);
      if (c === null || c.h !== handle.id + '#' + eventId) return done(rejected('invalid_cursor'));
      relPos = c.p;
    }
    const relationsVisible = authorize({
      store,
      ctx,
      op: 'read_relation',
      purpose: ctx.purpose,
      target: { kind: 'scope' },
      evidenceById: this.evidence,
      needEvidence: this.scopeUnderGap(store, ctx.scopeId),
    });
    let relations: Record<string, unknown>;
    if (!relationsVisible.ok) {
      relations = { status: 'restricted', code: relationsVisible.code, items: [], nextCursor: null, done: true, coverage: { returned: 0 } };
    } else {
      const relJudgment = this.captureJudgment(store, ctx, handle, relationsVisible);
      // only relations that name this record are visited, through the relation index (W9 capacity); each is still judged
      const relRows = store
        .stmt('SELECT a.* FROM relation_target rt JOIN archive_log a ON a.event_id = rt.event_id WHERE rt.scope_id = ? AND rt.target_event_id = ? AND a.log_seq > ? AND a.log_seq <= ? ORDER BY a.log_seq ASC')
        .all(handle.scopeId, eventId, relPos, handle.archiveHead) as LogRow[];
      const relItems: Record<string, unknown>[] = [];
      const relFiltered: string[] = [];
      let lastScanned = relPos;
      let relDone = true;
      for (const rr of relRows) {
        const rel = parseRelation(JSON.parse(rr.relation ?? 'null'));
        if (!rel.ok || !rel.rel.targets.some((t) => t.eventId === eventId)) {
          lastScanned = rr.log_seq;
          continue;
        }
        const acc = this.evaluateAccess(store, ctx, { ...handle, stream: 'relations' }, relJudgment, rr);
        lastScanned = rr.log_seq;
        if (!acc.ok) {
          if (COUNTED_FILTERS.has(acc.code)) relFiltered.push(acc.code);
          continue;
        }
        relItems.push(acc.item);
        if (relItems.length >= pageSize) {
          relDone = rr.log_seq === relRows[relRows.length - 1]?.log_seq;
          break;
        }
      }
      relations = {
        status: 'page',
        items: relItems,
        nextCursor: relDone ? null : encodeCursor(handle.id + '#' + eventId, lastScanned),
        done: relDone,
        coverage: { returned: relItems.length, filtered: relFiltered.length, filteredByReason: countBy(relFiltered), archiveHead: decimalString(handle.archiveHead) },
      };
    }
    this.hooks.check({ hookId: 'F10-read-before-return', operationClass: 'read', identity, stage: 'record-built-before-return' });
    return done({ status: 'record', ...access.item, relations });
  }

  private matchesQueryFilter(handle: ReadHandle, row: LogRow): boolean {
    if (handle.targetIds === null) return true;
    if (handle.stream === 'archive') return handle.targetIds.includes(row.event_id);
    if (handle.stream === 'conflicts') return row.conflict_of !== null && handle.targetIds.includes(row.conflict_of);
    const rel = parseRelation(JSON.parse(row.relation ?? 'null'));
    if (!rel.ok) return false;
    return rel.rel.targets.some((t) => t.eventId !== null && (handle.targetIds as string[]).includes(t.eventId));
  }

  /** Current restriction of one record for a purpose under the captured judgment context. */
  private restrictionState(j: Judgment, ctx: TrustedContext, purpose: string, eventId: string): { state: 'clear' | 'restricted' | 'unknown'; purposes: Set<string> } {
    const purposes = new Set<string>();
    let state: 'clear' | 'restricted' | 'unknown' = 'clear';
    for (const r of j.restrictions) {
      const c = r.control;
      const hits = c.targets.some((t) => ((t.type === 'record' || t.type === 'anchor') && t.id === eventId) || (t.type === 'ruleDomain' && j.contentDomains.includes(t.id)));
      if (!hits) continue;
      for (const p of c.purposes) purposes.add(p);
      if (!(c.purposes.includes(purpose) || c.purposes.includes('*'))) continue;
      const a = evaluateApplicability(c.applicability, ctx);
      if (a === 'active') state = 'restricted';
      else if (a === 'unknown' && state !== 'restricted') state = 'unknown';
    }
    return { state, purposes };
  }

  /** One consistent judgment context per coordinated read operation. */
  private captureJudgment(store: Store, ctx: TrustedContext, handle: ReadHandle, decision: AuthDecision): Judgment {
    return this.judgmentFor(store, ctx, handle.scopeId, decision);
  }

  /** The same judgment context for a write that uses sources: the scope's current controls under this call's context. */
  private judgmentFor(store: Store, ctx: TrustedContext, scope: string, decision: AuthDecision): Judgment {
    const controls = this.activeControls(store, scope, null);
    const contentDomains = domainsOfClasses(store.fixtureAuthority, scope, ['content']);
    return {
      decision,
      restrictions: controls.filter((c) => c.control.kind === 'restrict_use' && c.state === 'active'),
      holds: controls.filter((c) => c.control.kind === 'hold' && c.state === 'active'),
      corrections: controls.filter((c) => c.control.kind === 'correct' && c.state === 'active'),
      contentDomains,
      relationDegraded: this.relationIntegrityDegraded(store, scope),
      ctx,
      visibility: new Map<string, SourceState>(),
    };
  }

  private evaluateAccess(store: Store, ctx: TrustedContext, handle: ReadHandle, j: Judgment, row: LogRow): { ok: true; item: Record<string, unknown> } | { ok: false; code: string } {
    // coverage first: a record outside the reader's covered sets leaves no trace, damaged or not (self-found S09,
    // 2026-11-11: damage was answered first, and being a counted filter reason it put a damaged record of a hidden set
    // into the page's filtered count, which an intact one never enters)
    if (!recordCovered(j.decision, this.sourceSetFor(store, row))) return { ok: false, code: 'recovery_coverage_missing' };
    if (store.integrity.corruptedRecords.includes(row.event_id)) return { ok: false, code: 'corrupted' };
    const purpose = handle.purpose;
    const view = this.readView(store, ctx, handle);
    // hidden before restricted: a relation whose target this reader cannot read gets the uniform refusal before its own
    // restriction is looked at - otherwise a control on it would make it a counted, named record (self-found S11). While
    // relation integrity is unverified the stored targets are not relied on; that state is reported below as before.
    if (row.kind === 'relation' && !j.relationDegraded && this.relationTargetHidden(store, ctx, j, view, row)) return { ok: false, code: 'relation_target_not_authorized' };
    const own = this.restrictionState(j, ctx, purpose, row.event_id);
    if (own.state === 'restricted') return { ok: false, code: 'restricted_by_control' };
    if (own.state === 'unknown') return { ok: false, code: 'applicability_unknown' };
    // a record formed from actual basis sources is using them under this purpose: a current restriction on such a source
    // restricts the record too, for originals and relations alike; a basis the reader could not read anyway stays an
    // opaque string and changes nothing (audit C4-02, C3-01)
    const formationUse = this.basisState(store, ctx, j, view, formationBasisRefs(row));
    if (formationUse === 'restricted') return { ok: false, code: 'restricted_by_control' };
    if (formationUse === 'unknown') return { ok: false, code: 'applicability_unknown' };
    const restrictedPurposes = own.purposes;
    const holds = j.holds.filter((h) => h.control.targets.some((t) => (t.type === 'record' || t.type === 'anchor') && t.id === row.event_id));
    const corrections = j.corrections.filter((h) => h.control.targets.some((t) => (t.type === 'record' || t.type === 'anchor') && t.id === row.event_id));
    const replacementRefs: string[] = [];
    let revisionOutsideBoundary = false;
    for (const c of corrections) {
      const refs = c.control.params['replacementRefs'];
      if (!isStringArray(refs)) continue;
      for (const ref of refs) {
        const rrow = store.rowByEventId(ref);
        // a replacement this reader could not read now is neither named nor counted; the `corrected` mark is the only
        // necessary, non-sensitive state that survives (audit F07, C2-05)
        if (rrow === null || !this.readable(store, ctx, handle, j, rrow)) continue;
        if (rrow.log_seq > handle.archiveHead) {
          revisionOutsideBoundary = true;
          continue;
        }
        replacementRefs.push(ref);
      }
    }
    const effective: Record<string, unknown> = {
      corrected: corrections.length > 0,
      replacementRefs,
      revisionOutsideBoundary,
      held: holds.length > 0,
      restrictedPurposes: [...restrictedPurposes].sort(),
      storeStatus: this.scopedState(store, ctx),
    };
    const item: Record<string, unknown> = { ...rowToItem(row), effective };
    // every public field with reference semantics names only records this reader could read now (audit C2-03)
    const formationOut = item['formation'];
    if (isPlainObject(formationOut) && formationOut['basisRefs'] !== undefined) item['formation'] = { ...formationOut, basisRefs: this.visibleRefs(store, ctx, handle, j, formationOut['basisRefs']) };
    if (row.kind === 'relation') {
      if (j.relationDegraded) return { ok: false, code: 'relation_integrity_unverified' };
      const rel = parseRelation(JSON.parse(row.relation ?? 'null'));
      if (!rel.ok) return { ok: false, code: 'corrupted' };
      // every target must itself be visible in this scope (no hidden identities through relations): the reader must
      // separately hold the right to read the target (a relation read right never stands in for it, audit F04); a target
      // that is itself a relation must be readable as a whole, its own targets and actual basis sources included, so a
      // relation of a relation cannot launder a hidden target (audit C2-04); and using a relation is using its sources, so
      // a current restriction for this purpose anywhere below restricts the relation (audit C4-01, C4-02)
      for (const t of rel.rel.targets) {
        if (t.eventId === null) continue;
        const trow = store.rowByEventId(t.eventId);
        if (trow === null) return { ok: false, code: 'relation_target_not_authorized' };
        const ts = this.sourceState(store, ctx, j, view, trow);
        if (ts === 'hidden') return { ok: false, code: 'relation_target_not_authorized' };
        if (ts === 'restricted') return { ok: false, code: 'restricted_by_control' };
        if (ts === 'unknown') return { ok: false, code: 'applicability_unknown' };
      }
      const basisUse = this.basisState(store, ctx, j, view, rel.rel.basisRefs);
      if (basisUse === 'restricted') return { ok: false, code: 'restricted_by_control' };
      if (basisUse === 'unknown') return { ok: false, code: 'applicability_unknown' };
      const relationOut = item['relation'];
      if (isPlainObject(relationOut)) {
        item['relation'] = { ...relationOut, basisRefs: this.visibleRefs(store, ctx, handle, j, relationOut['basisRefs']), supersedes: this.visibleRefs(store, ctx, handle, j, relationOut['supersedes']) };
      }
      // superseders and siblings are found through the relation index (W9 capacity); each candidate is still judged for
      // this reader exactly as before
      const supersederIds = (
        store
          .stmt('SELECT event_id FROM relation_supersedes WHERE scope_id = ? AND superseded_event_id = ? AND log_seq <= ? AND log_seq > ? ORDER BY log_seq ASC')
          .all(handle.scopeId, row.event_id, handle.archiveHead, row.log_seq) as { event_id: string }[]
      ).map((r) => r.event_id);
      // a superseding relation this reader could not read now is neither named nor counted; the `superseded` mark is
      // the only necessary, non-sensitive state that survives (audit F07, C2-04, C2-05)
      const supersededBy: string[] = [];
      for (const id of supersederIds) {
        const srow = store.rowByEventId(id);
        if (srow !== null && this.readable(store, ctx, handle, j, srow)) supersededBy.push(id);
      }
      let state: string;
      if (supersederIds.length > 0) state = 'superseded';
      else if (rel.rel.resolution === 'unresolved') state = 'unresolved';
      else {
        // coexistence is only reported among relations this reader could read; a hidden sibling leaves no mark
        const targetIds = rel.rel.targets.map((t) => t.eventId).filter((id): id is string => id !== null);
        let coexisting = false;
        if (targetIds.length > 0) {
          // a sibling that has itself been superseded inside the boundary is no longer a coexisting interpretation (its
          // own state is superseded): an authorized replacement leaves the replacing relation current (ACCEPTANCE P02)
          const candidates = store
            .stmt(
              'SELECT DISTINCT ri.event_id AS event_id, ri.log_seq AS log_seq FROM relation_target rt JOIN relation_index ri ON ri.event_id = rt.event_id WHERE rt.scope_id = ? AND rt.target_event_id IN (' +
                targetIds.map(() => '?').join(',') +
                ') AND ri.relation_type = ? AND ri.log_seq <= ? AND ri.event_id != ? AND NOT EXISTS (SELECT 1 FROM relation_supersedes rs WHERE rs.scope_id = ri.scope_id AND rs.superseded_event_id = ri.event_id AND rs.log_seq <= ?) ORDER BY ri.log_seq ASC',
            )
            .all(handle.scopeId, ...targetIds, rel.rel.relationType, handle.archiveHead, row.event_id, handle.archiveHead) as { event_id: string }[];
          for (const c of candidates) {
            const crow = store.rowByEventId(c.event_id);
            if (crow !== null && this.readable(store, ctx, handle, j, crow)) {
              coexisting = true;
              break;
            }
          }
        }
        state = coexisting ? 'coexisting' : 'current';
      }
      item['relationState'] = { state, supersededBy, chainId: rel.rel.chainId };
    }
    return { ok: true, item };
  }

  // ================================================================ rebuildDerived / inspectStatus

  rebuildDerived(ctx: TrustedContext, input: Record<string, unknown>): Result {
    const store = this.requireUsable();
    const kindsRaw = input['kinds'];
    const kinds = kindsRaw === undefined || kindsRaw === 'all' ? 'all' : kindsRaw === 'source' || kindsRaw === 'control' || kindsRaw === 'relations' ? kindsRaw : null;
    if (kinds === null) return rejected('invalid_request', { detail: 'kinds must be all/source/control/relations' });
    const decision = authorize({ store, ctx, op: 'inspect', purpose: ctx.purpose, target: { kind: 'scope' }, evidenceById: this.evidence, needEvidence: false });
    if (!decision.ok) return restricted(decision.code ?? 'not_authorized');
    try {
      store.begin();
      const r = store.rebuildDerivedInTx(kinds);
      store.commit();
      store.integrity = store.verifyIntegrity();
      this.handles.clear(); // projections changed; content boundaries must be re-pinned
      this.dropCaches();
      return {
        status: 'rebuilt',
        kinds,
        rowsReplayed: r.rows,
        duplicateIdentityAnomalies: r.duplicates.size,
        storeStatus: this.storeStatus(),
      };
    } catch (e) {
      return this.storageFailure(store, e);
    }
  }

  inspectStatus(ctx: TrustedContext, input: Record<string, unknown>): Result {
    const store = this.requireStore();
    if (input['scopeId'] !== undefined && input['scopeId'] !== ctx.scopeId) return rejected('context_mismatch');
    if (input['purpose'] !== undefined && input['purpose'] !== ctx.purpose) return rejected('context_mismatch');
    if (!store.usable) {
      return { status: 'status', store: this.storeStatus(), scope: { scopeId: ctx.scopeId, blocked: 'store_corrupt', underGap: true } };
    }
    const decision = authorize({ store, ctx, op: 'inspect', purpose: ctx.purpose, target: { kind: 'scope' }, evidenceById: this.evidence, needEvidence: false });
    if (!decision.ok) return rejected(decision.code ?? 'not_authorized');
    const scopeDamage = this.visibleDamage(store, ctx, true);
    const scopedStatus = this.scopedStoreStatus(store, ctx);
    const out: Result = {
      status: 'status',
      store: scopedStatus,
      scope: {
        scopeId: ctx.scopeId,
        blocked: this.scopeBlocked(store),
        underGap: this.scopeUnderGap(store, ctx.scopeId),
        relationIntegrityDegraded: this.relationIntegrityDegraded(store, ctx.scopeId),
        damagedRows: scopeDamage.map((d) => ({ eventId: d.eventId, kind: d.kind, problem: d.problem })),
        duplicateIdentities: (scopedStatus['integrity'] as Record<string, unknown>)['duplicateIdentityCount'],
      },
    };
    const lookup = input['operationLookup'];
    if (lookup !== undefined) out['operationLookup'] = this.operationLookup(store, ctx, lookup);
    const elig = input['eligibilityTarget'];
    if (elig !== undefined) out['eligibility'] = this.eligibility(store, ctx, elig);
    return out;
  }

  private operationLookup(store: Store, ctx: TrustedContext, raw: unknown): Record<string, unknown> {
    const req = typeof raw === 'string' ? { operationId: raw } : isPlainObject(raw) ? raw : null;
    if (req === null) return rejected('invalid_request');
    if (isNonEmptyString(req['operationId'])) {
      // the call itself was authorized as inspect by inspectStatus; which earlier controls are visible is a question of
      // the control rights the caller currently HOLDS, whichever refs this call invokes (CT-02, 2026-11-05). Holding no
      // control right leaves every control invisible, which is answered exactly like a missing id.
      const held: TrustedContext = { ...ctx, capabilityRefs: heldCapabilityIds(store, ctx) };
      if (!heldCapabilities(store, ctx).some((c) => c.operations.includes('control'))) return { status: 'not_found', operationId: req['operationId'] };
      const rows = store.rowsByIdentity(controlIdentity(ctx.scopeId, ctx.principalRef, req['operationId'])).filter((r) => r.kind === 'control');
      // the historical results are visible only when everything a control acted on (targets, rule domains, the sets a
      // granted/revoked permission acts on, the controls it released) is inside the caller's covered sets (audit F06,
      // Gemini V5-NEW-03); an invisible one is answered exactly like a missing one. One identity may carry several
      // accepted controls (decision D1): every visible one is listed, the latest is reported as the result
      const visible: { row: LogRow; control: ControlSemantics }[] = [];
      for (const row of rows) {
        const control = this.controlOf(row);
        if (control === null) continue;
        if (this.priorControlVisible(store, held, row)) visible.push({ row, control });
      }
      if (visible.length === 0) return { status: 'not_found', operationId: req['operationId'] };
      const describe = (v: { row: LogRow; control: ControlSemantics }): Record<string, unknown> => {
        const proj = store.stmt('SELECT state FROM control_projection WHERE control_id = ?').get(v.row.event_id) as { state: string } | undefined;
        return { controlId: v.row.event_id, controlPosition: decimalString(v.row.control_position ?? 0), kind: v.control.kind, projectionState: proj?.state ?? 'unknown' };
      };
      const latest = visible[visible.length - 1] as { row: LogRow; control: ControlSemantics };
      return {
        status: 'accepted',
        operationId: req['operationId'],
        ...describe(latest),
        historicalOnly: true,
        results: visible.map(describe),
      };
    }
    let identityKey: string | null = null;
    const sk = parseSourceKey(req['sourceKey']);
    if (sk === 'invalid') return rejected('invalid_source_key');
    if (sk !== null) {
      if (bindingScopeFor(store.fixtureAuthority, sk) !== ctx.scopeId) return rejected('not_authorized');
      identityKey = sourceKeyIdentity(sk);
    } else if (isNonEmptyString(req['localOperationId'])) {
      identityKey = localIdentity(ctx.scopeId, req['localOperationId']);
    }
    if (identityKey === null) return rejected('invalid_request');
    const decision = authorize({ store, ctx, op: 'save_original', purpose: ctx.purpose, target: { kind: 'scope' }, evidenceById: this.evidence, needEvidence: this.scopeUnderGap(store, ctx.scopeId), anyPurpose: true });
    if (!decision.ok) return rejected('not_authorized');
    const row = store.rowsByIdentity(identityKey).find((r) => NORMAL_KINDS.has(r.kind));
    // a row outside the caller's covered source sets is answered exactly like a missing one (audit F06)
    if (row === undefined || row.scope_id !== ctx.scopeId || !recordCovered(decision, this.sourceSetFor(store, row))) return { status: 'not_found' };
    return { status: 'saved', eventId: row.event_id, logSeq: decimalString(row.log_seq), kind: row.kind, historicalOnly: true };
  }

  private eligibility(store: Store, ctx: TrustedContext, raw: unknown): Record<string, unknown> {
    if (!isPlainObject(raw)) return rejected('invalid_request');
    const type = raw['type'];
    const id = raw['id'];
    if ((type !== 'action' && type !== 'commitment') || !isNonEmptyString(id)) return rejected('invalid_request');
    // The purpose whose eligibility is asked about (e.g. proactive) is separate from the purpose of this diagnostic call.
    const purpose = isNonEmptyString(raw['purpose']) ? raw['purpose'] : ctx.purpose;
    const reg = store
      .stmt('SELECT event_id, state FROM registry_projection WHERE target_type = ? AND target_id = ? AND scope_id = ?')
      .get(type, id, ctx.scopeId) as { event_id: string; state: string } | undefined;
    if (reg === undefined) return { status: 'not_found', type, id };
    let restrictedState: 'restricted' | 'unknown' | 'clear' = 'clear';
    const actionDomains = domainsOfClasses(store.fixtureAuthority, ctx.scopeId, ['actions']);
    for (const r of this.activeControls(store, ctx.scopeId, 'restrict_use')) {
      if (r.state !== 'active') continue;
      const hits = r.control.targets.some((t) => (t.type === type && t.id === id) || (t.type === 'ruleDomain' && actionDomains.includes(t.id)));
      if (!hits) continue;
      if (!(r.control.purposes.includes(purpose) || r.control.purposes.includes('*'))) continue;
      const st = evaluateApplicability(r.control.applicability, ctx);
      if (st === 'active') restrictedState = 'restricted';
      else if (st === 'unknown' && restrictedState !== 'restricted') restrictedState = 'unknown';
    }
    const underGap = this.scopeUnderGap(store, ctx.scopeId);
    return {
      status: 'eligibility',
      type,
      id,
      purpose,
      registered: true,
      registrationEventId: reg.event_id,
      state: reg.state,
      restriction: restrictedState,
      eligible: reg.state === 'active' && restrictedState === 'clear' && !underGap ? true : reg.state !== 'active' || restrictedState === 'restricted' ? false : 'unknown',
      note: 'eligibility only; no action is executed by E0',
    };
  }
}

// ==================================================================== helpers

interface Judgment {
  decision: AuthDecision;
  restrictions: { controlId: string; control: ControlSemantics; state: string }[];
  holds: { controlId: string; control: ControlSemantics; state: string }[];
  corrections: { controlId: string; control: ControlSemantics; state: string }[];
  contentDomains: string[];
  relationDegraded: boolean;
  ctx: TrustedContext;
  /** memo of sourceState() per event id for this judgment (audit C2-04: repeated references and cycles) */
  visibility: Map<string, SourceState>;
  /** memo of wholeScopeReader() for this judgment */
  wholeScope?: boolean;
}

/** How a record stands for one viewer under one judgment context (see Kernel.sourceState). */
type SourceState = 'readable' | 'restricted' | 'unknown' | 'hidden';

/** Who is looking: the scope and purpose the judgment is made for, and how a read right over a record is established
 *  (the capabilities this call invokes for a read; the capabilities the caller currently holds for a write). */
interface SourceView {
  scopeId: string;
  purpose: string;
  /** reads refuse relations while the relation projection is unverified; a write does not depend on the projection */
  checkIntegrity: boolean;
  canRead: (row: LogRow) => boolean;
}

/** The basisRefs stored in a row's formation, or [] when absent or unparsable. */
function formationBasisRefs(row: LogRow): unknown {
  if (row.formation === null) return [];
  try {
    const f = JSON.parse(row.formation) as unknown;
    return isPlainObject(f) ? f['basisRefs'] : [];
  } catch {
    return [];
  }
}

function countBy(list: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of list) out[x] = (out[x] ?? 0) + 1;
  return out;
}

function encodeCursor(h: string, p: number): string {
  return Buffer.from(canonicalJson({ h, p, v: 1 }), 'utf8').toString('base64url');
}

function decodeCursor(raw: unknown): { h: string; p: number } | null {
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (!isPlainObject(v) || typeof v['h'] !== 'string' || typeof v['p'] !== 'number' || !Number.isSafeInteger(v['p']) || v['p'] < 0) return null;
    return { h: v['h'], p: v['p'] };
  } catch {
    return null;
  }
}

// (record.sourceProvenance is declared data only; membership is decided by Kernel.sourceSetFor from trusted input, R-06)

/** A behaviorPolicyRef must point at a policy registered in the fixture authority; nothing is fabricated. */
function policyExists(store: Store, ref: string): boolean {
  for (const p of store.fixtureAuthority.policies) {
    if (typeof p === 'string' && p === ref) return true;
    if (isPlainObject(p) && (p['ref'] === ref || p['id'] === ref)) return true;
  }
  return false;
}

function relationChainOf(row: LogRow): string | null {
  try {
    const r = JSON.parse(row.relation ?? 'null') as unknown;
    if (!isPlainObject(r)) return null;
    return isNonEmptyString(r['chainId']) ? r['chainId'] : null;
  } catch {
    return null;
  }
}

function rowToItem(row: LogRow): Record<string, unknown> {
  const item: Record<string, unknown> = {
    eventId: row.event_id,
    logSeq: decimalString(row.log_seq),
    kind: row.kind,
    scopeId: row.scope_id,
    writer: row.writer,
    speaker: row.speaker,
    subjects: row.subjects === null ? null : JSON.parse(row.subjects),
    formation: row.formation === null ? null : JSON.parse(row.formation),
    payload: row.payload_bytes === null ? null : { encoding: row.payload_encoding, bytesBase64: row.payload_bytes.toString('base64') },
    payloadLength: row.payload_length,
    payloadSha256: row.payload_sha256,
    displayTime: row.display_time === null ? null : JSON.parse(row.display_time),
    media: row.media === null ? null : JSON.parse(row.media),
    relation: row.relation === null ? null : JSON.parse(row.relation),
    behaviorPolicyRef: row.behavior_policy_ref,
    sourceProvenance: row.source_provenance === null ? null : JSON.parse(row.source_provenance),
    extension: row.extension === null ? null : JSON.parse(row.extension),
    identityKind: row.identity_kind,
    writerPrincipal: row.principal_ref,
  };
  if (row.identity_kind === 'sourceKey' && row.identity_key !== null) item['sourceKey'] = JSON.parse(row.identity_key.slice(3));
  if (row.identity_kind === 'localOperationId' && row.identity_key !== null) item['localOperationId'] = (JSON.parse(row.identity_key.slice(3)) as { localOperationId: string }).localOperationId;
  if (row.kind === 'conflict') {
    item['conflictOf'] = row.conflict_of;
    item['reportedSourceKey'] = row.reported_source_key === null ? null : JSON.parse(row.reported_source_key);
  }
  return item;
}

function parseRecord(v: unknown): { ok: true; rec: ParsedRecord } | { ok: false; code: string } {
  if (!isPlainObject(v)) return { ok: false, code: 'invalid_record' };
  if (v['schemaVersion'] !== RECORD_SCHEMA_VERSION && v['schemaVersion'] !== String(RECORD_SCHEMA_VERSION)) return { ok: false, code: 'unsupported_record_schema' };
  const kind = v['kind'];
  if (typeof kind !== 'string' || !(RECORD_KINDS as readonly string[]).includes(kind)) return { ok: false, code: 'invalid_record_kind' };
  const writer = v['writer'];
  const speaker = v['speaker'];
  if (writer !== undefined && writer !== null && typeof writer !== 'string') return { ok: false, code: 'invalid_record' };
  if (speaker !== undefined && speaker !== null && typeof speaker !== 'string') return { ok: false, code: 'invalid_record' };
  const subjects = v['subjects'];
  if (subjects !== undefined && subjects !== null && !Array.isArray(subjects)) return { ok: false, code: 'invalid_record' };
  const formation = v['formation'];
  if (!isPlainObject(formation)) return { ok: false, code: 'invalid_formation' };
  const mode = formation['mode'];
  if (mode !== 'statement' && mode !== 'component_observation' && mode !== 'model_inference' && mode !== 'unknown') return { ok: false, code: 'invalid_formation' };
  if (formation['basisRefs'] !== undefined && !isStringArray(formation['basisRefs'])) return { ok: false, code: 'invalid_formation' };
  if (formation['unknownDimensions'] !== undefined && !isStringArray(formation['unknownDimensions'])) return { ok: false, code: 'invalid_formation' };
  const payload = v['payload'];
  if (!isPlainObject(payload) || payload['encoding'] !== 'utf-8' || typeof payload['bytesBase64'] !== 'string') return { ok: false, code: 'invalid_payload' };
  const b64 = payload['bytesBase64'];
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) return { ok: false, code: 'invalid_payload' };
  const payloadBytes = Buffer.from(b64, 'base64');
  const relation = v['relation'];
  if (relation !== undefined && relation !== null && !isPlainObject(relation)) return { ok: false, code: 'invalid_relation' };
  if (kind === 'relation' && !isPlainObject(relation)) return { ok: false, code: 'invalid_relation' };
  if (kind !== 'relation' && isPlainObject(relation)) return { ok: false, code: 'invalid_relation' };
  const bpr = v['behaviorPolicyRef'];
  if (bpr !== undefined && bpr !== null && typeof bpr !== 'string') return { ok: false, code: 'invalid_record' };
  const sp = v['sourceProvenance'];
  if (sp !== undefined && sp !== null && !isPlainObject(sp)) return { ok: false, code: 'invalid_record' };
  const ext = v['extension'];
  if (ext !== undefined && ext !== null && !isPlainObject(ext)) return { ok: false, code: 'invalid_record' };
  let sourceSet: string | null = null;
  if (isPlainObject(sp)) {
    const set = sp['sourceSet'] ?? sp['sourceSetId'] ?? sp['id'];
    sourceSet = isNonEmptyString(set) ? set : null;
  }
  return {
    ok: true,
    rec: {
      kind: kind as ParsedRecord['kind'],
      writer: typeof writer === 'string' ? writer : null,
      speaker: typeof speaker === 'string' ? speaker : null,
      subjects: Array.isArray(subjects) ? subjects : null,
      formation,
      payloadBytes,
      payloadEncoding: 'utf-8',
      displayTime: v['displayTime'],
      media: v['media'],
      relation: isPlainObject(relation) ? relation : null,
      behaviorPolicyRef: typeof bpr === 'string' ? bpr : null,
      sourceProvenance: isPlainObject(sp) ? sp : null,
      sourceSet,
      extension: isPlainObject(ext) ? ext : null,
    },
  };
}

function parseRelation(v: unknown): { ok: true; rel: ParsedRelation } | { ok: false; code: string } {
  if (!isPlainObject(v)) return { ok: false, code: 'invalid_relation' };
  const relationType = v['relationType'];
  if (!isNonEmptyString(relationType)) return { ok: false, code: 'invalid_relation' };
  const resolution = v['resolution'];
  if (resolution !== 'resolved' && resolution !== 'unresolved') return { ok: false, code: 'invalid_relation' };
  const targetsRaw = v['targets'];
  if (!Array.isArray(targetsRaw)) return { ok: false, code: 'invalid_relation' };
  const targets: ParsedRelation['targets'] = [];
  for (const t of targetsRaw) {
    if (!isPlainObject(t)) return { ok: false, code: 'invalid_relation' };
    const eventId = t['eventId'];
    const anchor = t['anchor'];
    if (eventId !== undefined && eventId !== null && typeof eventId !== 'string') return { ok: false, code: 'invalid_relation' };
    if (anchor !== undefined && anchor !== null && typeof anchor !== 'string') return { ok: false, code: 'invalid_relation' };
    if (!isNonEmptyString(eventId) && !isNonEmptyString(anchor)) return { ok: false, code: 'invalid_relation' };
    targets.push({ eventId: isNonEmptyString(eventId) ? eventId : null, anchor: isNonEmptyString(anchor) ? anchor : null });
  }
  const registers = relationType === 'register_action' || relationType === 'register_commitment';
  if (resolution === 'resolved' && ((targets.length === 0 && !registers) || targets.some((t) => t.eventId === null))) return { ok: false, code: 'invalid_relation' };
  if (registers && !isNonEmptyString(registeredIdOf(v))) return { ok: false, code: 'missing_registered_identity' };
  if (relationType === 'revision_of' && (targets.length !== 1 || targets[0]?.eventId === null)) return { ok: false, code: 'invalid_relation' };
  const basisRefs = v['basisRefs'];
  if (basisRefs !== undefined && !isStringArray(basisRefs)) return { ok: false, code: 'invalid_relation' };
  const supersedes = v['supersedes'];
  if (supersedes !== undefined && !isStringArray(supersedes)) return { ok: false, code: 'invalid_relation' };
  const chainId = v['chainId'];
  if (chainId !== undefined && chainId !== null && typeof chainId !== 'string') return { ok: false, code: 'invalid_relation' };
  return {
    ok: true,
    rel: {
      relationType,
      targets,
      resolution,
      basisRefs: isStringArray(basisRefs) ? basisRefs : [],
      supersedes: isStringArray(supersedes) ? supersedes : [],
      chainId: isNonEmptyString(chainId) ? chainId : null,
    },
  };
}

interface ParsedControlTarget {
  type: ControlTarget['type'];
  id: string | null;
  anchor?: string;
}

function parseTargets(v: unknown): ParsedControlTarget[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  const out: ParsedControlTarget[] = [];
  for (const t of v) {
    if (!isPlainObject(t)) return null;
    const type = t['type'];
    const id = t['id'];
    if (typeof type !== 'string' || !(TARGET_TYPES as readonly string[]).includes(type)) return null;
    // a control is not a control target (E0-AI-01 section 4 names record / anchor / action / commitment / ruleDomain; a
    // release names controls through referencedControlIds, where each one is judged by its visibility to the caller).
    // Accepted as a target, it was located by bare existence: a control the caller could not see answered differently
    // from an id that does not exist (self-found S06, 2026-11-10).
    if (type === 'control') return null;
    if (id !== undefined && id !== null && typeof id !== 'string') return null;
    // a target whose id is missing is a target that cannot be located, not a malformed request: it is reported as a
    // null placeholder with needs_resolution (E0-AI-01 §4 L60; decision D10)
    const target: ParsedControlTarget = { type: type as ControlTarget['type'], id: isNonEmptyString(id) ? id : null };
    if (isNonEmptyString(t['anchor'])) target.anchor = t['anchor'];
    out.push(target);
  }
  return out;
}

export type { Applicability };
