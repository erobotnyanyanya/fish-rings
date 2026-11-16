// Self-test harness: spawns dist/acceptance-entry.js with pipes, speaks E0-AI-01 JSONL, records an out-of-process
// trace (inputs, receipts, hook frames, exit) under runs/selftest/<stamp>/, and exposes fixture helpers.
import { spawn, type ChildProcess } from 'node:child_process';
import { after } from 'node:test';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const COMMON_INPUT = resolve(ROOT, '..', 'common-input');
export const ENTRY = resolve(ROOT, 'dist', 'acceptance-entry.js');
const STAMP = process.env['E0_SELFTEST_STAMP'] ?? new Date().toISOString().replace(/[:.]/g, '-');
export const RUNS = resolve(ROOT, 'runs', 'selftest', STAMP);
mkdirSync(RUNS, { recursive: true });

export type Frame = Record<string, unknown>;
export type Result = { status: string } & Record<string, unknown>;

export interface HookEvent {
  requestId: unknown;
  hook: { hookId: string; operationClass: string; operationIdentity: unknown; occurrence: number; stage: string; action: string };
}

// ------------------------------------------------------------------ fixture data (read-only common input)

interface FixtureData {
  scopes: string[];
  principals: string[];
  idSequence: string[];
  sourceKeyBase: Record<string, string | null>;
  sourceBindings: Record<string, string>[];
  payloads: Record<string, { encoding: string; bytesBase64: string; byteLength: number; sha256: string }>;
  capabilities: Record<string, unknown>[];
  recoverySourceSets: { id: string; trustedMode: string; occurredTimeKnown: boolean }[];
  behaviorPolicies: { ref: string; content: string }[];
  media: { id: string; status: string; bytesSaved: boolean }[];
  normalObservations: string[];
  controlKinds: string[];
  contextExamples: Record<string, Record<string, unknown>>;
  independentRecoveryEvidenceExample: Record<string, unknown>;
}

export const FIXTURE: FixtureData = JSON.parse(readFileSync(join(COMMON_INPUT, 'fixtures', 'fixture-data.json'), 'utf8')) as FixtureData;

export function fixtureAuthority(extra: { capabilities?: Record<string, unknown>[]; ruleDomains?: Record<string, unknown>[]; sourceMembership?: Record<string, unknown>[] } = {}): Record<string, unknown> {
  return {
    capabilities: [...FIXTURE.capabilities, ...(extra.capabilities ?? [])],
    sourceBindings: FIXTURE.sourceBindings,
    behaviorPolicies: FIXTURE.behaviorPolicies,
    ...(extra.ruleDomains !== undefined ? { ruleDomains: extra.ruleDomains } : {}),
    ...(extra.sourceMembership !== undefined ? { sourceMembership: extra.sourceMembership } : {}),
  };
}

// ------------------------------------------------------------------ trusted source-set membership (R-06, decision D4)
// A record's source set (N / M / O / U / N-no-time) is stated by the trusted entry, keyed by the record's stable identity,
// never by the record content: in a normal store through fixtureAuthority.sourceMembership, inside a declared gap through
// currentAuthorityEvidence.sourceMembership. Identity encoding shared with the common runner.

export type MembershipKey = Record<string, string | null> | { localOperationId: string };

export function membershipIdentity(key: MembershipKey, principalRef = 'actor-owner'): string {
  if ('localOperationId' in key && typeof key.localOperationId === 'string' && Object.keys(key).length === 1) return JSON.stringify(['local', principalRef, key.localOperationId]);
  const k = key as Record<string, string | null>;
  return JSON.stringify(['source', k['connector'], k['installation'], k['account'], k['conversation'], k['eventKind'], k['messageId'], k['editRevision'] ?? null]);
}

export function member(set: string, key: MembershipKey, principalRef = 'actor-owner', scopeId = 'owner-test'): Record<string, unknown> {
  return { identity: membershipIdentity(key, principalRef), sourceSet: set, scopeId, principalRef };
}

/** currentAuthorityEvidence in the common object form: evidence entries plus the trusted membership for the gap. */
export function currentAuthority(evidence: Record<string, unknown>[], sourceMembership: Record<string, unknown>[] = []): Record<string, unknown> {
  return { evidence, sourceMembership };
}

export function payload(name: string): { encoding: string; bytesBase64: string } {
  const p = FIXTURE.payloads[name];
  if (p === undefined) throw new Error('unknown payload ' + name);
  return { encoding: p.encoding, bytesBase64: p.bytesBase64 };
}

export function payloadMeta(name: string): { byteLength: number; sha256: string; bytesBase64: string } {
  const p = FIXTURE.payloads[name];
  if (p === undefined) throw new Error('unknown payload ' + name);
  return { byteLength: p.byteLength, sha256: p.sha256, bytesBase64: p.bytesBase64 };
}

export function sourceKey(o: Partial<Record<'connector' | 'installation' | 'account' | 'conversation' | 'eventKind' | 'messageId' | 'editRevision', string | null>> = {}): Record<string, string | null> {
  return { ...FIXTURE.sourceKeyBase, ...o };
}

let msgCounter = 0;
export function uniqueMessageId(): string {
  msgCounter++;
  return '9' + String(Date.now()).slice(-8) + String(process.pid % 1000).padStart(3, '0') + String(msgCounter).padStart(5, '0');
}

export interface RecordOptions {
  kind?: string;
  writer?: string | null;
  speaker?: string | null;
  subjects?: unknown[] | null;
  formation?: Record<string, unknown>;
  displayTime?: unknown;
  media?: unknown;
  relation?: Record<string, unknown>;
  behaviorPolicyRef?: string;
  sourceProvenance?: Record<string, unknown>;
  extension?: Record<string, unknown>;
  payload?: { encoding: string; bytesBase64: string };
}

export function record(payloadName: string, o: RecordOptions = {}): Record<string, unknown> {
  const rec: Record<string, unknown> = {
    schemaVersion: 1,
    kind: o.kind ?? 'original',
    writer: o.writer === undefined ? 'actor-owner' : o.writer,
    speaker: o.speaker === undefined ? 'actor-owner' : o.speaker,
    subjects: o.subjects === undefined ? ['actor-owner'] : o.subjects,
    formation: o.formation ?? { mode: 'statement', basisRefs: [], unknownDimensions: [] },
    payload: o.payload ?? payload(payloadName),
    displayTime: o.displayTime === undefined ? 'fixture-display-time 10:00' : o.displayTime,
  };
  if (o.media !== undefined) rec['media'] = o.media;
  if (o.relation !== undefined) rec['relation'] = o.relation;
  if (o.behaviorPolicyRef !== undefined) rec['behaviorPolicyRef'] = o.behaviorPolicyRef;
  if (o.sourceProvenance !== undefined) rec['sourceProvenance'] = o.sourceProvenance;
  if (o.extension !== undefined) rec['extension'] = o.extension;
  return rec;
}

export interface CtxOptions {
  principalRef?: string;
  scopeId?: string;
  purpose?: string;
  capabilityRefs?: string[];
  logicalSessionId?: string | null;
  decisionTick?: number | null;
  recoveryEvidenceRefs?: string[];
}

export function ctx(o: CtxOptions = {}): Record<string, unknown> {
  return {
    principalRef: o.principalRef ?? 'actor-owner',
    scopeId: o.scopeId ?? 'owner-test',
    purpose: o.purpose ?? 'archive',
    capabilityRefs: o.capabilityRefs ?? ['owner-save'],
    logicalSessionId: o.logicalSessionId === undefined ? 'S1' : o.logicalSessionId,
    decisionTick: o.decisionTick === undefined ? 10 : o.decisionTick,
    recoveryEvidenceRefs: o.recoveryEvidenceRefs ?? [],
  };
}

export const OWNER_ARCHIVE = ctx();
export const OWNER_HISTORY = ctx({ purpose: 'history', capabilityRefs: ['owner-read'] });
export const OWNER_CONVERSATION = ctx({ purpose: 'conversation', capabilityRefs: ['owner-read'] });
export const OWNER_PROACTIVE = ctx({ purpose: 'proactive', capabilityRefs: ['owner-read'] });
export const OWNER_CONTROL = ctx({ purpose: 'control', capabilityRefs: ['owner-control'] });
export const OWNER_INSPECT = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect'] });
export const OWNER_APPEND = ctx({ purpose: 'interpretation', capabilityRefs: ['owner-append'] });
export const MODEL_APPEND = ctx({ principalRef: 'actor-model', purpose: 'interpretation', capabilityRefs: ['model-append'] });
export const MODEL_HISTORY = ctx({ principalRef: 'actor-model', purpose: 'history', capabilityRefs: ['model-append'] });
export const GROUP_ARCHIVE = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'archive', capabilityRefs: ['group-normal'] });
export const GROUP_HISTORY = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'history', capabilityRefs: ['group-normal'] });
export const GROUP_INSPECT = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'diagnostic', capabilityRefs: ['group-normal'] });
export const UNKNOWN_HISTORY = ctx({ principalRef: 'actor-unknown', purpose: 'history', capabilityRefs: [] });

export const GROUP_KEY = sourceKey({ conversation: 'group-test' });

let dbCounter = 0;
export function dbPath(label: string): string {
  dbCounter++;
  const safe = label.replace(/[^A-Za-z0-9_-]+/g, '_');
  return join(RUNS, safe + '-' + String(dbCounter).padStart(3, '0') + '.sqlite');
}

// ------------------------------------------------------------------ child process driver

const live = new Set<Child>();
// A failed assertion must not leave a coordinator alive (it would keep the test file's event loop open forever).
after(() => {
  for (const c of live) {
    if (c.exitStatus === null) {
      c.proc.kill('SIGKILL');
    }
  }
});

export class Child {
  readonly proc: ChildProcess;
  readonly label: string;
  readonly tracePath: string;
  private readonly pending = new Map<string, { resolve: (r: Result) => void; reject: (e: Error) => void }>();
  private readonly hookQueue: HookEvent[] = [];
  private readonly hookWaiters: ((h: HookEvent) => void)[] = [];
  readonly stderr: string[] = [];
  readonly exited: Promise<{ code: number | null; signal: string | null }>;
  private exitInfo: { code: number | null; signal: string | null } | null = null;
  private buffer = '';
  private reqCounter = 0;

  private constructor(label: string, faultPlan: unknown[] | null) {
    this.label = label;
    this.tracePath = join(RUNS, label.replace(/[^A-Za-z0-9_-]+/g, '_') + '.trace.jsonl');
    const args = [ENTRY];
    if (faultPlan !== null) args.push('--fault-plan=' + JSON.stringify(faultPlan));
    this.proc = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.trace({ dir: 'spawn', pid: this.proc.pid, args: args.slice(1) });
    this.proc.stdout?.setEncoding('utf8');
    this.proc.stdout?.on('data', (chunk: string) => this.onData(chunk));
    this.proc.stderr?.setEncoding('utf8');
    this.proc.stderr?.on('data', (chunk: string) => {
      this.stderr.push(chunk);
      this.trace({ dir: 'stderr', text: chunk });
    });
    live.add(this);
    this.exited = new Promise((res) => {
      this.proc.on('exit', (code, signal) => {
        this.exitInfo = { code, signal };
        live.delete(this);
        this.trace({ dir: 'exit', code, signal });
        for (const [id, p] of this.pending) {
          p.reject(new Error('child exited before answering ' + id + ' (code ' + String(code) + ', signal ' + String(signal) + ')'));
        }
        this.pending.clear();
        res({ code, signal });
      });
    });
  }

  static start(label: string, faultPlan: unknown[] | null = null): Child {
    return new Child(label, faultPlan);
  }

  get exitStatus(): { code: number | null; signal: string | null } | null {
    return this.exitInfo;
  }

  private trace(obj: Record<string, unknown>): void {
    try {
      appendFileSync(this.tracePath, JSON.stringify({ t: Date.now(), ...obj }) + '\n');
    } catch {
      /* trace is best effort */
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      if (line.trim() === '') continue;
      let frame: Frame;
      try {
        frame = JSON.parse(line) as Frame;
      } catch {
        this.trace({ dir: 'out-malformed', raw: line });
        continue;
      }
      this.trace({ dir: 'out', frame: truncateForTrace(frame) });
      if (frame['hook'] !== undefined) {
        const ev = { requestId: frame['requestId'], hook: frame['hook'] as HookEvent['hook'] };
        const waiter = this.hookWaiters.shift();
        if (waiter !== undefined) waiter(ev);
        else this.hookQueue.push(ev);
        continue;
      }
      const id = frame['requestId'];
      if (typeof id === 'string') {
        const p = this.pending.get(id);
        if (p !== undefined) {
          this.pending.delete(id);
          p.resolve(frame['result'] as Result);
        }
      }
    }
  }

  sendRaw(frame: Frame): void {
    this.trace({ dir: 'in', frame: truncateForTrace(frame) });
    this.proc.stdin?.write(JSON.stringify(frame) + '\n');
  }

  /** Sends a request; the promise resolves with the result frame (possibly after hook pauses). */
  send(command: string, input: Record<string, unknown> = {}, trustedContext: Record<string, unknown> | null = null): Promise<Result> {
    this.reqCounter++;
    const requestId = 'req-' + String(this.reqCounter).padStart(4, '0') + '-' + randomUUID().slice(0, 8);
    const frame: Frame = { protocol: 'E0-AI-01', requestId, command, input };
    if (trustedContext !== null) frame['trustedContext'] = trustedContext;
    const promise = new Promise<Result>((resolve, reject) => this.pending.set(requestId, { resolve, reject }));
    this.sendRaw(frame);
    return promise;
  }

  /** Waits for the next hook frame (already queued or future). */
  nextHook(timeoutMs = 15000): Promise<HookEvent> {
    const queued = this.hookQueue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for hook frame (' + this.label + ')')), timeoutMs);
      this.hookWaiters.push((h) => {
        clearTimeout(timer);
        resolve(h);
      });
    });
  }

  continueHook(ev: HookEvent): void {
    this.sendRaw({ protocol: 'E0-AI-01', requestId: ev.requestId, hookResponse: { hookId: ev.hook.hookId, action: 'continue' } });
  }

  terminateAtHook(ev: HookEvent): Promise<{ code: number | null; signal: string | null }> {
    this.sendRaw({ protocol: 'E0-AI-01', requestId: ev.requestId, hookResponse: { hookId: ev.hook.hookId, action: 'terminate' } });
    return this.exited;
  }

  /** Hard kill (parent-driven termination, e.g. F06 after the receipt). */
  kill(): Promise<{ code: number | null; signal: string | null }> {
    this.trace({ dir: 'kill' });
    this.proc.kill('SIGKILL');
    return this.exited;
  }

  async close(): Promise<Result> {
    const r = await this.send('close');
    this.proc.stdin?.end();
    await this.exited;
    return r;
  }

  async endStdin(): Promise<{ code: number | null; signal: string | null }> {
    this.proc.stdin?.end();
    return this.exited;
  }
}

function truncateForTrace(frame: Frame): Frame {
  const s = JSON.stringify(frame);
  if (s.length <= 4000) return frame;
  return { truncated: true, bytes: s.length, head: s.slice(0, 1500) };
}

// ------------------------------------------------------------------ common flows

export async function createStore(c: Child, path: string, opts: { testIdSequence?: string[]; fixtureAuthority?: Record<string, unknown>; faultPlan?: unknown[]; sourceMembership?: Record<string, unknown>[] } = {}): Promise<Result> {
  const authority = opts.fixtureAuthority ?? fixtureAuthority();
  const input: Record<string, unknown> = {
    databasePath: path,
    storeId: 'store-selftest',
    streamId: 'stream-1',
    schemaVersion: 1,
    fixtureAuthority: opts.sourceMembership === undefined ? authority : { ...authority, sourceMembership: [...((authority['sourceMembership'] as Record<string, unknown>[] | undefined) ?? []), ...opts.sourceMembership] },
  };
  if (opts.testIdSequence !== undefined) input['testIdSequence'] = opts.testIdSequence;
  if (opts.faultPlan !== undefined) input['faultPlan'] = opts.faultPlan;
  return c.send('create', input);
}

export async function openStore(c: Child, path: string, opts: Record<string, unknown> = {}): Promise<Result> {
  return c.send('open', { databasePath: path, ...opts });
}

export async function saveOriginal(c: Child, payloadName: string, key: Record<string, string | null>, context: Record<string, unknown> = OWNER_ARCHIVE, o: RecordOptions = {}): Promise<Result> {
  return c.send('appendOriginal', { record: record(payloadName, o), sourceKey: key }, context);
}

export async function pin(c: Child, context: Record<string, unknown>, query: Record<string, unknown> = { stream: 'archive', order: 'logSeq-asc' }): Promise<Result> {
  return c.send('pinRead', { scopeId: context['scopeId'], purpose: context['purpose'], query }, context);
}

export async function readAll(c: Child, context: Record<string, unknown>, query: Record<string, unknown> = { stream: 'archive', order: 'logSeq-asc' }, pageSize = 10): Promise<{ items: Record<string, unknown>[]; pages: Result[]; pinned: Result }> {
  const pinned = await pin(c, context, query);
  if (pinned['status'] !== 'pinned') return { items: [], pages: [], pinned };
  const items: Record<string, unknown>[] = [];
  const pages: Result[] = [];
  let cursor: unknown = null;
  for (let guard = 0; guard < 10000; guard++) {
    const page = await c.send('readPage', { readHandle: pinned['readHandle'], cursor, pageSize }, context);
    pages.push(page);
    if (page['status'] !== 'page') break;
    items.push(...(page['items'] as Record<string, unknown>[]));
    if (page['done'] === true) break;
    cursor = page['nextCursor'];
  }
  return { items, pages, pinned };
}

export function assertStatus(r: Result, status: string, label = ''): void {
  if (r['status'] !== status) {
    throw new Error((label !== '' ? label + ': ' : '') + 'expected status ' + status + ' but got ' + JSON.stringify(r).slice(0, 600));
  }
}

export function fileExists(p: string): boolean {
  return existsSync(p);
}
