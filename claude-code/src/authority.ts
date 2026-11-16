// Capability / evidence / applicability evaluation and parsing of trusted inputs.
// The kernel (not the adapter) decides every authorization; nothing here reads payload-self-reported fields.
import { asStringArray, canonicalJson, isNonEmptyString, isPlainObject, isStringArray } from './canonical.js';
import type { Store } from './store.js';
import {
  CONTROL_KINDS,
  OPERATIONS,
  type Applicability,
  type Capability,
  type CapabilityTargets,
  type ControlKind,
  type FixtureAuthority,
  type Operation,
  type RecoveryDeclaration,
  type RecoveryEvidence,
  type RuleDomainEntry,
  type SourceBinding,
  type SourceKey,
  type SourceMembership,
  type TrustedContext,
} from './types.js';

// ------------------------------------------------------------------ parsing of trusted inputs

export function parseTrustedContext(v: unknown): TrustedContext | null {
  if (!isPlainObject(v)) return null;
  const principalRef = v['principalRef'];
  const scopeId = v['scopeId'];
  const purpose = v['purpose'];
  if (!isNonEmptyString(principalRef) || !isNonEmptyString(scopeId) || !isNonEmptyString(purpose)) return null;
  const capabilityRefs = v['capabilityRefs'];
  const recoveryEvidenceRefs = v['recoveryEvidenceRefs'];
  const session = v['logicalSessionId'];
  const tick = v['decisionTick'];
  let decisionTick: number | null = null;
  if (typeof tick === 'number' && Number.isSafeInteger(tick)) decisionTick = tick;
  else if (typeof tick === 'string' && /^-?\d{1,15}$/.test(tick)) decisionTick = Number.parseInt(tick, 10);
  return {
    principalRef,
    scopeId,
    purpose,
    capabilityRefs: isStringArray(capabilityRefs) ? capabilityRefs : [],
    logicalSessionId: isNonEmptyString(session) ? session : null,
    decisionTick,
    recoveryEvidenceRefs: isStringArray(recoveryEvidenceRefs) ? recoveryEvidenceRefs : [],
  };
}

export function parseCapability(v: unknown): Capability | null {
  if (!isPlainObject(v)) return null;
  const id = v['id'];
  const principalRef = v['principalRef'];
  const scopeId = v['scopeId'];
  const targets = parseCapabilityTargets(v['targets']);
  if (!isNonEmptyString(id) || !isNonEmptyString(principalRef) || !isNonEmptyString(scopeId) || targets === null) return null;
  const cap: Capability = {
    id,
    issuer: typeof v['issuer'] === 'string' ? v['issuer'] : '',
    principalRef,
    scopeId,
    operations: asStringArray(v['operations']),
    purposes: asStringArray(v['purposes']),
    targets,
    basis: typeof v['basis'] === 'string' ? v['basis'] : '',
  };
  if (isStringArray(v['allowedKinds'])) cap.allowedKinds = v['allowedKinds'];
  if (isStringArray(v['ruleDomains'])) cap.ruleDomains = v['ruleDomains'];
  if (v['conditions'] !== undefined && v['conditions'] !== null) cap.conditions = v['conditions'];
  if (v['requiresIndependentRecoveryEvidence'] === true) cap.requiresIndependentRecoveryEvidence = true;
  return cap;
}

export function parseCapabilityTargets(v: unknown): CapabilityTargets | null {
  if (!isPlainObject(v)) return null;
  const type = v['type'];
  if (type === 'scope') {
    const scopeId = v['scopeId'];
    return isNonEmptyString(scopeId) ? { type, scopeId } : null;
  }
  if (type === 'chain') {
    const chainId = v['chainId'];
    return isNonEmptyString(chainId) ? { type, chainId } : null;
  }
  if (type === 'sourceSet') {
    const ids = v['ids'];
    return isStringArray(ids) ? { type, ids } : null;
  }
  return null;
}

export function parseFixtureAuthority(v: unknown): FixtureAuthority | null {
  if (!isPlainObject(v)) return null;
  const capsRaw = v['capabilities'];
  if (!Array.isArray(capsRaw)) return null;
  const capabilities: Capability[] = [];
  for (const c of capsRaw) {
    const cap = parseCapability(c);
    if (cap === null) return null;
    capabilities.push(cap);
  }
  const sourceBindings: SourceBinding[] = [];
  const sbRaw = v['sourceBindings'];
  if (Array.isArray(sbRaw)) {
    for (const b of sbRaw) {
      if (!isPlainObject(b)) return null;
      const connector = b['connector'];
      const installation = b['installation'];
      const account = b['account'];
      const conversation = b['conversation'];
      const scopeId = b['scopeId'];
      if (
        !isNonEmptyString(connector) ||
        !isNonEmptyString(installation) ||
        !isNonEmptyString(account) ||
        !isNonEmptyString(conversation) ||
        !isNonEmptyString(scopeId)
      )
        return null;
      sourceBindings.push({ connector, installation, account, conversation, scopeId });
    }
  }
  const ruleDomains: RuleDomainEntry[] = [];
  const rdRaw = v['ruleDomains'];
  if (Array.isArray(rdRaw)) {
    for (const d of rdRaw) {
      if (!isPlainObject(d) || !isNonEmptyString(d['id'])) return null;
      ruleDomains.push({
        id: d['id'],
        scopeId: isNonEmptyString(d['scopeId']) ? d['scopeId'] : null,
        governs: asStringArray(d['governs']),
      });
    }
  }
  // The frozen fixture names its behavior policies `behaviorPolicies`; `policies` stays accepted for earlier inputs.
  const policies = [...(Array.isArray(v['behaviorPolicies']) ? (v['behaviorPolicies'] as unknown[]) : []), ...(Array.isArray(v['policies']) ? (v['policies'] as unknown[]) : [])];
  const sourceMembership = parseSourceMembership(v['sourceMembership']);
  if (sourceMembership === null) return null;
  return { capabilities, sourceBindings, policies, ruleDomains, sourceMembership };
}

export function parseSourceMembership(v: unknown): SourceMembership[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: SourceMembership[] = [];
  for (const m of v) {
    if (!isPlainObject(m)) return null;
    const identity = m['identity'];
    const sourceSet = m['sourceSet'];
    const scopeId = m['scopeId'];
    const principalRef = m['principalRef'];
    if (!isNonEmptyString(identity) || !isNonEmptyString(sourceSet) || !isNonEmptyString(scopeId) || !isNonEmptyString(principalRef)) return null;
    out.push({ identity, sourceSet, scopeId, principalRef });
  }
  return out;
}

/** currentAuthorityEvidence at open: either the list of evidence entries alone (earlier form) or an object
 *  { evidence, sourceMembership, capabilities? } (common form). External capabilities (CT-01, 2026-11-05) are parsed
 *  here and always marked as needing independent evidence: the kernel registers them for this process only, inside the
 *  gap declared at the same open, and refuses the open when an id is already known to the store. */
export function parseCurrentAuthorityEvidence(v: unknown): { evidence: RecoveryEvidence[]; membership: SourceMembership[]; capabilities: Capability[] } | null {
  if (v === undefined || v === null) return { evidence: [], membership: [], capabilities: [] };
  if (Array.isArray(v)) {
    const evidence = parseEvidenceList(v);
    return evidence === null ? null : { evidence, membership: [], capabilities: [] };
  }
  if (!isPlainObject(v)) return null;
  const evidence = parseEvidenceList(v['evidence']);
  const membership = parseSourceMembership(v['sourceMembership']);
  if (evidence === null || membership === null) return null;
  const capabilities: Capability[] = [];
  const capsRaw = v['capabilities'];
  if (capsRaw !== undefined && capsRaw !== null) {
    if (!Array.isArray(capsRaw)) return null;
    for (const c of capsRaw) {
      const cap = parseCapability(c);
      if (cap === null) return null;
      cap.requiresIndependentRecoveryEvidence = true;
      capabilities.push(cap);
    }
  }
  return { evidence, membership, capabilities };
}

/** The trusted identities under which a stored row may be named in a membership list. */
export function membershipIdentitiesOf(row: { identity_kind: string | null; identity_key: string | null; principal_ref: string }): string[] {
  if (row.identity_key === null) return [];
  const out = [row.identity_key];
  try {
    if (row.identity_kind === 'localOperationId' && row.identity_key.startsWith('lo:')) {
      const parsed = JSON.parse(row.identity_key.slice(3)) as { localOperationId?: unknown };
      if (typeof parsed.localOperationId === 'string') out.push(JSON.stringify(['local', row.principal_ref, parsed.localOperationId]));
    } else if (row.identity_kind === 'sourceKey' && row.identity_key.startsWith('sk:')) {
      const k = JSON.parse(row.identity_key.slice(3)) as Record<string, unknown>;
      out.push(JSON.stringify(['source', k['connector'], k['installation'], k['account'], k['conversation'], k['eventKind'], k['messageId'], k['editRevision'] ?? null]));
    }
  } catch {
    /* an unparsable key is matched by its raw form only */
  }
  return out;
}

/** The source set a trusted membership list assigns to a row: one set when exactly one is stated, 'U' when none is,
 *  null when the statements conflict (conflicting evidence proves neither set; never chosen by input order). */
export function membershipSetOf(list: SourceMembership[], row: { identity_kind: string | null; identity_key: string | null; principal_ref: string; scope_id: string }): string | null {
  if (list.length === 0) return 'U';
  const index = membershipIndexOf(list);
  const sets = new Set<string>();
  for (const id of membershipIdentitiesOf(row)) {
    const stated = index.get(row.scope_id + '\u0000' + row.principal_ref + '\u0000' + id);
    if (stated !== undefined) for (const s of stated) sets.add(s);
  }
  if (sets.size === 0) return 'U';
  if (sets.size > 1) return null;
  return [...sets][0] as string;
}

/** (scope, principal, identity) → stated sets, built once per list object (the lists are immutable for the lifetime of
 *  one open: fixtureAuthority from store_meta, currentAuthorityEvidence from the open input). Same answer as scanning
 *  the list, in O(1) per lookup instead of O(list) (seal-v9 W9: a list of 1e4 entries made every page scan quadratic). */
const MEMBERSHIP_INDEX = new WeakMap<SourceMembership[], Map<string, Set<string>>>();
function membershipIndexOf(list: SourceMembership[]): Map<string, Set<string>> {
  let index = MEMBERSHIP_INDEX.get(list);
  if (index === undefined) {
    index = new Map<string, Set<string>>();
    for (const m of list) {
      const key = m.scopeId + '\u0000' + m.principalRef + '\u0000' + m.identity;
      let s = index.get(key);
      if (s === undefined) {
        s = new Set<string>();
        index.set(key, s);
      }
      s.add(m.sourceSet);
    }
    MEMBERSHIP_INDEX.set(list, index);
  }
  return index;
}

export function parseEvidenceList(v: unknown): RecoveryEvidence[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: RecoveryEvidence[] = [];
  for (const e of v) {
    if (!isPlainObject(e)) return null;
    const id = e['id'];
    const scopeId = e['scopeId'];
    const principalRef = e['principalRef'];
    if (!isNonEmptyString(id) || !isNonEmptyString(scopeId) || !isNonEmptyString(principalRef)) return null;
    out.push({
      id,
      issuer: typeof e['issuer'] === 'string' ? e['issuer'] : '',
      validatedOutsideGap: e['validatedOutsideGap'] === true,
      basis: typeof e['basis'] === 'string' ? e['basis'] : '',
      scopeId,
      principalRef,
      operations: asStringArray(e['operations']),
      purposes: asStringArray(e['purposes']),
      coveredSourceSet: asStringArray(e['coveredSourceSet']),
      coveredRuleDomains: asStringArray(e['coveredRuleDomains']),
      unresolvedDomains: asStringArray(e['unresolvedDomains']),
      permittedResetDomains: asStringArray(e['permittedResetDomains']),
    });
  }
  return out;
}

export function parseRecoveryDeclaration(v: unknown): RecoveryDeclaration | null | 'invalid' {
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) return 'invalid';
  const kind = v['kind'];
  if (!isNonEmptyString(kind)) return 'invalid';
  const affectedRaw = v['affectedScopes'];
  let affectedScopes: string[] | 'all' = 'all';
  if (isStringArray(affectedRaw)) affectedScopes = affectedRaw;
  else if (affectedRaw !== undefined && affectedRaw !== 'all') return 'invalid';
  return {
    kind,
    basis: typeof v['basis'] === 'string' ? v['basis'] : null,
    affectedScopes,
    independentScopes: asStringArray(v['independentScopes']),
  };
}

export function parseSourceKey(v: unknown): SourceKey | 'invalid' | null {
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) return 'invalid';
  const fields = ['connector', 'installation', 'account', 'conversation', 'eventKind', 'messageId'] as const;
  const out: Record<string, string> = {};
  for (const f of fields) {
    const val = v[f];
    if (!isNonEmptyString(val)) return 'invalid';
    out[f] = val;
  }
  const editRevision = v['editRevision'];
  if (editRevision !== undefined && editRevision !== null && typeof editRevision !== 'string') return 'invalid';
  return {
    connector: out['connector'] as string,
    installation: out['installation'] as string,
    account: out['account'] as string,
    conversation: out['conversation'] as string,
    eventKind: out['eventKind'] as string,
    messageId: out['messageId'] as string,
    editRevision: typeof editRevision === 'string' ? editRevision : null,
  };
}

export function sourceKeyIdentity(sk: SourceKey): string {
  return 'sk:' + canonicalJson(sk);
}

export function localIdentity(scopeId: string, localOperationId: string): string {
  return 'lo:' + canonicalJson({ scopeId, localOperationId });
}

/** A control operation id is the principal's own idempotency key within a scope: two principals never collide, and one
 *  principal's reuse of its own id reconciles against its own accepted control only. */
export function controlIdentity(scopeId: string, principalRef: string, operationId: string): string {
  return 'op:' + canonicalJson({ scopeId, principalRef, operationId });
}

export function conflictIdentity(identityKey: string, semanticSha: string): string {
  return 'cf:' + canonicalJson({ identity: identityKey, semantic: semanticSha });
}

export function bindingScopeFor(fa: FixtureAuthority, sk: SourceKey): string | null {
  for (const b of fa.sourceBindings) {
    if (
      b.connector === sk.connector &&
      b.installation === sk.installation &&
      b.account === sk.account &&
      b.conversation === sk.conversation
    )
      return b.scopeId;
  }
  return null;
}

// ------------------------------------------------------------------ applicability

export function parseApplicability(v: unknown): { ok: true; value: Applicability | null } | { ok: false; code: string } {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (!isPlainObject(v)) return { ok: false, code: 'invalid_applicability' };
  const type = v['type'];
  if (type === 'unbounded') return { ok: true, value: { type } };
  if (type === 'session') {
    const sessionId = v['sessionId'];
    if (!isNonEmptyString(sessionId)) return { ok: false, code: 'invalid_applicability' };
    return { ok: true, value: { type, sessionId } };
  }
  if (type === 'interval') {
    const start = v['start'];
    const end = v['end'];
    if (
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      !(start < end)
    )
      return { ok: false, code: 'invalid_applicability' };
    return { ok: true, value: { type, start, end } };
  }
  return { ok: false, code: 'invalid_applicability' };
}

export type ApplicabilityState = 'active' | 'inactive' | 'unknown';

/** Evaluates a persisted applicability boundary against the trusted judgment context of this operation. */
export function evaluateApplicability(a: Applicability | null, ctx: TrustedContext): ApplicabilityState {
  if (a === null || a.type === 'unbounded') return 'active';
  if (a.type === 'session') {
    if (ctx.logicalSessionId === null) return 'unknown';
    return ctx.logicalSessionId === a.sessionId ? 'active' : 'inactive';
  }
  if (ctx.decisionTick === null) return 'unknown';
  return a.start <= ctx.decisionTick && ctx.decisionTick < a.end ? 'active' : 'inactive';
}

// ------------------------------------------------------------------ rule-domain classes

export type DomainClass = 'content' | 'actions' | 'authorization' | 'all';

/** Rule domains of a scope with their classes: explicit catalog first, otherwise derived from control capabilities
 *  with a documented suffix heuristic (-content / -actions / -authorization; anything else governs everything). */
export function scopeRuleDomains(fa: FixtureAuthority, scopeId: string): { id: string; classes: DomainClass[] }[] {
  const explicit = fa.ruleDomains.filter((d) => d.scopeId === null || d.scopeId === scopeId);
  if (explicit.length > 0) {
    return explicit.map((d) => ({ id: d.id, classes: d.governs.filter(isDomainClass) }));
  }
  const ids = new Set<string>();
  for (const cap of fa.capabilities) {
    if (cap.scopeId !== scopeId) continue;
    for (const d of cap.ruleDomains ?? []) ids.add(d);
  }
  return [...ids].map((id) => ({ id, classes: [heuristicClass(id)] }));
}

function isDomainClass(s: string): s is DomainClass {
  return s === 'content' || s === 'actions' || s === 'authorization' || s === 'all';
}

function heuristicClass(id: string): DomainClass {
  if (id.endsWith('-content')) return 'content';
  if (id.endsWith('-actions')) return 'actions';
  if (id.endsWith('-authorization')) return 'authorization';
  return 'all';
}

export function requiredDomainClasses(op: Operation, controlKind: ControlKind | null): DomainClass[] {
  switch (op) {
    case 'save_original':
      return [];
    case 'read_original':
    case 'read_relation':
    case 'derive':
    case 'append_relation':
    case 'replace_relation':
      return ['content', 'authorization'];
    case 'control':
      if (controlKind === 'grant' || controlKind === 'revoke') return ['authorization'];
      if (controlKind === 'stop_action' || controlKind === 'cancel_commitment') return ['actions', 'authorization'];
      return ['content', 'authorization'];
    case 'inspect':
      return [];
    default:
      return ['all'];
  }
}

/** Domain ids of the scope that belong to any of the given classes. */
export function domainsOfClasses(fa: FixtureAuthority, scopeId: string, classes: DomainClass[]): string[] {
  if (classes.length === 0) return [];
  return scopeRuleDomains(fa, scopeId)
    .filter((d) => d.classes.includes('all') || classes.includes('all') || d.classes.some((c) => classes.includes(c)))
    .map((d) => d.id);
}

// ------------------------------------------------------------------ capability lookup

export interface AuthTarget {
  kind: 'scope' | 'sourceSet' | 'chain';
  sourceSet?: string | null;
  chainId?: string | null;
}

/** Whether the capabilities given at open with the current evidence apply to a scope: only inside the gap declared at
 *  that open (CT-01). A scope the declaration names as independent, or an open without a declaration, never sees them. */
export function externalCapabilitiesApply(store: Store, scopeId: string): boolean {
  const m = store.recoveryMarker;
  if (m === null || m.independentScopes.includes(scopeId)) return false;
  return m.affectedScopes === 'all' || m.affectedScopes.includes(scopeId);
}

/** Every capability the principal currently holds in the scope, regardless of which refs this call invokes: the active
 *  rows of the projection (fixture-registered or granted, minus revoked) plus, inside the declared gap, the external
 *  capabilities given at open (CT-01; each of those carries requiresIndependentRecoveryEvidence). */
export function heldCapabilities(store: Store, ctx: TrustedContext): Capability[] {
  const rows = store
    .stmt('SELECT definition FROM capability_projection WHERE state = ? AND principal_ref = ? AND scope_id = ?')
    .all('active', ctx.principalRef, ctx.scopeId) as { definition: string }[];
  const out: Capability[] = [];
  for (const r of rows) {
    const cap = parseCapability(JSON.parse(r.definition));
    if (cap !== null) out.push(cap);
  }
  if (store.externalCapabilities.length > 0 && externalCapabilitiesApply(store, ctx.scopeId)) {
    for (const cap of store.externalCapabilities) if (cap.principalRef === ctx.principalRef && cap.scopeId === ctx.scopeId) out.push(cap);
  }
  return out;
}

/** The capabilities this call invokes: the held ones named by capabilityRefs (E0-AI-01 section 3; decision D3). */
export function activeCapabilities(store: Store, ctx: TrustedContext): Capability[] {
  if (ctx.capabilityRefs.length === 0) return [];
  const refs = new Set(ctx.capabilityRefs);
  return heldCapabilities(store, ctx).filter((c) => refs.has(c.id));
}

/** Ids of every capability the principal holds in the scope, regardless of which refs this call invokes. Used to ask
 *  "does the caller currently hold a read right over this target" when a relation uses a source (audit F03), and for the
 *  visibility of earlier controls under operationLookup / retry reconciliation (CT-02 / CT-08). */
export function heldCapabilityIds(store: Store, ctx: TrustedContext): string[] {
  return heldCapabilities(store, ctx).map((c) => c.id);
}

function capAllows(cap: Capability, op: Operation, purpose: string, target: AuthTarget, ctx: TrustedContext, anyPurpose: boolean, controlKind: string | null = null): boolean {
  const starOk = cap.targets.type === 'scope';
  const opOk = cap.operations.includes(op) || (starOk && cap.operations.includes('*'));
  const purposeOk = anyPurpose || cap.purposes.includes(purpose) || (starOk && cap.purposes.includes('*'));
  if (!opOk || !purposeOk) return false;
  if (cap.conditions !== undefined) {
    const parsed = parseApplicability(cap.conditions);
    if (!parsed.ok) return false;
    if (evaluateApplicability(parsed.value, ctx) !== 'active') return false;
  }
  switch (cap.targets.type) {
    case 'scope':
      return cap.targets.scopeId === ctx.scopeId && target.kind !== 'chain';
    case 'sourceSet': {
      if (target.kind === 'chain') return false;
      if (target.kind === 'scope') return true; // scope-level entry; per-record coverage is checked later
      const set = target.sourceSet ?? null;
      return set !== null && (cap.targets.ids ?? []).includes(set);
    }
    case 'chain':
      // the control gate (CT-03, 2026-11-05; Codex CT-V13-01): a chain capability may issue and revoke permissions - which
      // ones is decided by static containment at admission (its own chain only). Other control kinds act on records,
      // actions or rule domains, none of which a chain capability covers, so for them the gate stays shut.
      if (op === 'control' && target.kind === 'scope') return controlKind === 'grant' || controlKind === 'revoke';
      return target.kind === 'chain' && target.chainId !== null && target.chainId !== undefined && cap.targets.chainId === target.chainId;
    default:
      return false;
  }
}

/** One way the request is authorized: a capability that passed the gate and, where evidence is needed, an evidence entry
 *  that covers the request. */
export interface AuthCandidate {
  capability: Capability;
  evidence: RecoveryEvidence | null;
}

export interface AuthDecision {
  ok: boolean;
  code: string | null;
  /** the first candidate, for questions that need no coverage (was the request authorized at all, on evidence or not) */
  capability: Capability | null;
  evidence: RecoveryEvidence | null;
  /** every (capability, evidence) pair that passed the gate, in held order. Coverage is asked of all of them: a decision
   *  that kept the first one only let it shadow the others - a principal holding two source-set capabilities had the
   *  second one's sets answered as uncovered, and a control just admitted through it was invisible to its own caller
   *  (Gemini V14-NEW-01, 2026-11-10; the same held for reads and for the original lookup, self-found S05). */
  candidates: AuthCandidate[];
}

const REFUSED = (code: string): AuthDecision => ({ ok: false, code, capability: null, evidence: null, candidates: [] });

export interface AuthRequest {
  store: Store;
  ctx: TrustedContext;
  op: Operation;
  purpose: string;
  target: AuthTarget;
  evidenceById: Map<string, RecoveryEvidence>;
  needEvidence: boolean; // scope is under a gap / degraded
  controlKind?: ControlKind | null;
  resetRuleDomains?: string[];
  /** Lookups of historical results ask "does the caller currently hold this right", independent of the call's purpose. */
  anyPurpose?: boolean;
  /** For control decisions: the rule domains the request actually touches (explicit ruleDomain targets, domains of the
   *  controls it releases, or the domains of the governing classes). Every one of them must be held by the capability. */
  controlDomains?: string[];
}

/** Central authorization decision: capability (current projection) + optional independent recovery evidence. */
export function authorize(req: AuthRequest): AuthDecision {
  const caps = activeCapabilities(req.store, req.ctx).filter((c) => capAllows(c, req.op, req.purpose, req.target, req.ctx, req.anyPurpose === true, req.controlKind ?? null));
  if (caps.length === 0) return REFUSED('not_authorized');
  const fa = req.store.fixtureAuthority;
  const requiredDomains = req.controlDomains ?? domainsOfClasses(fa, req.ctx.scopeId, requiredDomainClasses(req.op, req.controlKind ?? null));
  let gatePassed = false;
  const candidates: AuthCandidate[] = [];
  for (const cap of caps) {
    if (req.op === 'control') {
      const kind = req.controlKind ?? null;
      if (kind === null || !(cap.allowedKinds ?? []).includes(kind)) continue;
      // Every rule domain the request touches must be held by the capability; sharing one domain of the right class
      // with the scope never authorizes a control over another domain (audit finding F01).
      if (requiredDomains.length > 0 && !requiredDomains.every((d) => (cap.ruleDomains ?? []).includes(d))) continue;
    }
    gatePassed = true;
    const needEvidence = req.needEvidence || cap.requiresIndependentRecoveryEvidence === true;
    if (!needEvidence) {
      candidates.push({ capability: cap, evidence: null });
      continue;
    }
    for (const ev of coveringEvidence(req, requiredDomains)) candidates.push({ capability: cap, evidence: ev });
  }
  const first = candidates[0];
  if (first !== undefined) return { ok: true, code: null, capability: first.capability, evidence: first.evidence, candidates };
  // No capability even passed the kind/domain gate: that is a missing right, not missing recovery coverage.
  if (!gatePassed) return REFUSED('not_authorized');
  return REFUSED('recovery_coverage_missing');
}

/** Every evidence entry the call references that covers the request, in the order referenced. */
function coveringEvidence(req: AuthRequest, requiredDomains: string[]): RecoveryEvidence[] {
  const out: RecoveryEvidence[] = [];
  for (const ref of req.ctx.recoveryEvidenceRefs) {
    const ev = req.evidenceById.get(ref);
    if (ev === undefined || out.includes(ev)) continue;
    if (evidenceCovers(ev, req, requiredDomains)) out.push(ev);
  }
  return out;
}

/** The decision restricted to the candidates that rest on evidence (a recovery reset is valid on evidence only). */
export function evidenceBacked(decision: AuthDecision): AuthDecision {
  const candidates = decision.candidates.filter((c) => c.evidence !== null);
  const first = candidates[0];
  if (first === undefined) return REFUSED('reset_not_applicable');
  return { ok: true, code: null, capability: first.capability, evidence: first.evidence, candidates };
}

export function evidenceCovers(ev: RecoveryEvidence, req: AuthRequest, requiredDomains: string[]): boolean {
  if (!ev.validatedOutsideGap || ev.issuer === '') return false;
  if (ev.principalRef !== req.ctx.principalRef || ev.scopeId !== req.ctx.scopeId) return false;
  // Evidence must name what it covers; a '*' wildcard would act as a single trust switch and is never honoured.
  if (!ev.operations.includes(req.op)) return false;
  if (req.anyPurpose !== true && !ev.purposes.includes(req.purpose)) return false;
  if (req.target.kind === 'sourceSet') {
    const set = req.target.sourceSet ?? null;
    if (set === null || !ev.coveredSourceSet.includes(set)) return false;
  }
  for (const d of requiredDomains) {
    if (!ev.coveredRuleDomains.includes(d)) return false;
    if (ev.unresolvedDomains.includes(d)) return false;
  }
  for (const d of req.resetRuleDomains ?? []) {
    if (!ev.permittedResetDomains.includes(d)) return false;
  }
  return true;
}

/** Whether one candidate covers a source set: its capability's sets (a scope- or chain-wide capability names none) and,
 *  when it rests on evidence, the evidence's covered sets. */
export function candidateCovers(c: AuthCandidate, sourceSet: string | null): boolean {
  if (c.capability.targets.type === 'sourceSet') {
    if (sourceSet === null || !(c.capability.targets.ids ?? []).includes(sourceSet)) return false;
  }
  if (c.evidence !== null) {
    if (sourceSet === null || !c.evidence.coveredSourceSet.includes(sourceSet)) return false;
  }
  return true;
}

/** Record-level coverage check used after a scope-level authorization succeeded: the record's set lies inside one of
 *  the candidates. Each record is judged on its own, so two capabilities over different sets cover both sets. */
export function recordCovered(decision: AuthDecision, sourceSet: string | null): boolean {
  return decision.candidates.some((c) => candidateCovers(c, sourceSet));
}

/** Coverage of a record a control acts on. A chain capability names a chain and covers no record: since it passes the
 *  control gate for grant / revoke (CT-V13-01) it must not locate the records such a request names (self-found S07,
 *  2026-11-10: a chain issuer could tell an existing record from a missing id by naming it as a target of its grant). */
export function controlRecordCovered(decision: AuthDecision, sourceSet: string | null): boolean {
  return decision.candidates.some((c) => c.capability.targets.type !== 'chain' && candidateCovers(c, sourceSet));
}

/** Whether one candidate of a control decision holds every one of the given rule domains: its capability's ruleDomains
 *  and, when it rests on evidence, the evidence's coveredRuleDomains minus unresolvedDomains (CT-14). One candidate must
 *  hold them all - the rule of the gate, where two capabilities are never added up into one set of domains. */
export function ruleDomainsHeld(decision: AuthDecision, domains: string[]): boolean {
  return decision.candidates.some((c) => domains.every((d) => (c.capability.ruleDomains ?? []).includes(d) && (c.evidence === null || (c.evidence.coveredRuleDomains.includes(d) && !c.evidence.unresolvedDomains.includes(d)))));
}

export function isOperation(v: unknown): v is Operation {
  return typeof v === 'string' && (OPERATIONS as readonly string[]).includes(v);
}

export function isControlKind(v: unknown): v is ControlKind {
  return typeof v === 'string' && (CONTROL_KINDS as readonly string[]).includes(v);
}
