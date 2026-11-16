// Shared type definitions for the E0 kernel. E0-AI-01 request shapes are validated at runtime;
// these are the kernel-internal normalized forms.

export const PROTOCOL = 'E0-AI-01';
export const RECORD_SCHEMA_VERSION = 1;
export const STORE_FORMAT_VERSION = 1;
export const CONTROL_VERSION = 1;
export const ENVELOPE_VERSION = 1;

export const RECORD_KINDS = ['original', 'relation', 'observation', 'extension'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const OPERATIONS = [
  'save_original',
  'read_original',
  'read_relation',
  'append_relation',
  'derive',
  'replace_relation',
  'control',
  'inspect',
] as const;
export type Operation = (typeof OPERATIONS)[number];

export const CONTROL_KINDS = [
  'correct',
  'hold',
  'resolve_hold',
  'restrict_use',
  'release_restriction',
  'grant',
  'revoke',
  'cancel_commitment',
  'stop_action',
] as const;
export type ControlKind = (typeof CONTROL_KINDS)[number];

export const TARGET_TYPES = ['record', 'anchor', 'action', 'commitment', 'ruleDomain', 'control'] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export interface TrustedContext {
  principalRef: string;
  scopeId: string;
  purpose: string;
  capabilityRefs: string[];
  logicalSessionId: string | null;
  decisionTick: number | null;
  recoveryEvidenceRefs: string[];
}

export interface SourceKey {
  connector: string;
  installation: string;
  account: string;
  conversation: string;
  eventKind: string;
  messageId: string;
  editRevision: string | null;
}

export interface CapabilityTargets {
  type: 'scope' | 'chain' | 'sourceSet';
  scopeId?: string;
  chainId?: string;
  ids?: string[];
}

export interface Capability {
  id: string;
  issuer: string;
  principalRef: string;
  scopeId: string;
  operations: string[];
  purposes: string[];
  targets: CapabilityTargets;
  basis: string;
  allowedKinds?: string[];
  ruleDomains?: string[];
  conditions?: unknown;
  requiresIndependentRecoveryEvidence?: boolean;
}

export interface SourceBinding {
  connector: string;
  installation: string;
  account: string;
  conversation: string;
  scopeId: string;
}

export interface RuleDomainEntry {
  id: string;
  scopeId: string | null;
  governs: string[]; // classes: content | actions | authorization | all
}

/** Trusted statement that one record identity belongs to one source set (N / M / O / U / N-no-time). The identity is
 *  the record's stable identity as the trusted entry names it: JSON.stringify(['local', principalRef, localOperationId])
 *  or JSON.stringify(['source', connector, installation, account, conversation, eventKind, messageId, editRevision]);
 *  this kernel's own identity keys ('lo:…' / 'sk:…') are accepted as well. Never taken from record content (R-06). */
export interface SourceMembership {
  identity: string;
  sourceSet: string;
  scopeId: string;
  principalRef: string;
}

export interface FixtureAuthority {
  capabilities: Capability[];
  sourceBindings: SourceBinding[];
  policies: unknown[];
  ruleDomains: RuleDomainEntry[];
  sourceMembership: SourceMembership[];
}

export interface RecoveryEvidence {
  id: string;
  issuer: string;
  validatedOutsideGap: boolean;
  basis: string;
  scopeId: string;
  principalRef: string;
  operations: string[];
  purposes: string[];
  coveredSourceSet: string[];
  coveredRuleDomains: string[];
  unresolvedDomains: string[];
  permittedResetDomains: string[];
}

export interface RecoveryDeclaration {
  kind: string; // e.g. restored_from_old_backup, known_control_gap
  basis: string | null;
  affectedScopes: string[] | 'all';
  independentScopes: string[];
}

export type Applicability =
  | { type: 'unbounded' }
  | { type: 'session'; sessionId: string }
  | { type: 'interval'; start: number; end: number };

export interface ControlTarget {
  type: TargetType;
  id: string;
  anchor?: string;
}

export interface ControlSemantics {
  operationId: string;
  kind: ControlKind;
  targets: ControlTarget[];
  purposes: string[];
  basisRefs: string[];
  applicability: Applicability | null;
  expectedTargetRevision: string | null;
  params: Record<string, unknown>;
  sourceEventId: string | null;
  controlVersion: number;
}

export interface LogRow {
  log_seq: number;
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
  semantic_sha256: string;
  envelope_version: number;
  envelope_sha256: string;
}

export type StoreState = 'READY' | 'RECOVERING' | 'DEGRADED' | 'CORRUPT' | 'RECOVERY_UNKNOWN';

export interface RowDamage {
  logSeq: number;
  eventId: string | null;
  kind: string | null;
  scopeId: string | null;
  problem: 'envelope_mismatch' | 'semantic_mismatch' | 'payload_mismatch' | 'unknown_control_version' | 'unparsable';
}

export interface IntegrityReport {
  structural: boolean; // false when the database structure itself is unusable
  structuralDetail: string | null;
  rowsChecked: number;
  damagedRows: RowDamage[];
  duplicateNormalIdentities: { identityKey: string; eventIds: string[] }[];
  headsConsistent: boolean;
  headsDetail: string | null;
  affectedAll: boolean; // metadata of some row cannot be trusted -> every scope affected
  affectedScopes: string[]; // scopes with control-level damage / anomalies
  corruptedRecords: string[]; // eventIds whose content is damaged but metadata is trusted
}

export class KernelError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean = false,
    public readonly knownCommitState: 'known_committed' | 'known_not_committed' | 'unknown' = 'known_not_committed',
  ) {
    super(message);
  }
}
