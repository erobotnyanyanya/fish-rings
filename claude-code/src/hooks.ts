// Fault hook plan handling. The kernel reports hook points; the adapter supplies a FaultHooks instance that
// matches them against the plan, emits hook frames, blocks for the parent's decision, injects stand-in storage
// errors, or terminates the process (simulated crash).
import { canonicalJson, isPlainObject } from './canonical.js';
import type { SourceKey } from './types.js';

export type OperationClass = 'original' | 'relation' | 'control' | 'read';

export interface HookIdentity {
  identityKey: string | null;
  sourceKey: SourceKey | null;
  messageId: string | null;
  localOperationId: string | null;
  operationId: string | null;
  eventId: string | null;
  readHandle: string | null;
}

export interface HookPoint {
  hookId: string;
  operationClass: OperationClass;
  identity: HookIdentity;
  stage: string;
}

export interface HookPlanItem {
  hookId: string;
  operationClass: OperationClass | '*';
  operationIdentity: unknown;
  occurrence: number;
  action: 'pause' | 'throw' | 'terminate';
  errorCode: string | null;
}

export interface HookFrame {
  hookId: string;
  operationClass: OperationClass;
  operationIdentity: unknown;
  occurrence: number;
  stage: string;
  action: 'pause' | 'throw' | 'terminate';
}

export interface HookTransport {
  emit(frame: HookFrame): void;
  /** Blocks until the parent answers; returns the chosen action. */
  wait(frame: HookFrame): 'continue' | 'terminate';
  terminate(frame: HookFrame): never;
}

export function parseHookPlan(v: unknown): HookPlanItem[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: HookPlanItem[] = [];
  for (const item of v) {
    if (!isPlainObject(item) || typeof item['hookId'] !== 'string') return null;
    const oc = item['operationClass'];
    const operationClass: OperationClass | '*' =
      oc === 'original' || oc === 'relation' || oc === 'control' || oc === 'read' ? oc : '*';
    const occRaw = item['occurrence'];
    const occurrence = typeof occRaw === 'number' && Number.isInteger(occRaw) && occRaw > 0 ? occRaw : 1;
    const actionRaw = item['action'];
    const action: HookPlanItem['action'] = actionRaw === 'throw' || actionRaw === 'terminate' ? actionRaw : 'pause';
    out.push({
      hookId: item['hookId'],
      operationClass,
      operationIdentity: item['operationIdentity'] ?? '*',
      occurrence,
      action,
      errorCode: typeof item['errorCode'] === 'string' ? item['errorCode'] : null,
    });
  }
  return out;
}

/** CT-17 (2026-11-10): the three stand-in storage failures of the common text. They are reported at the F03 point
 *  (everything written, before COMMIT); a matching plan item - the plain four-field item, no action or errorCode needed -
 *  makes the kernel see the driver error the name stands for. The transaction is rolled back by the caller's failure path
 *  and the process is never terminated here. Stand-ins only (EV1): no real full disk, permission or lock contention. */
export const STAND_IN_FAILURES: Readonly<Record<string, string>> = { 'FAIL-BUSY': 'SQLITE_BUSY', 'FAIL-PERM': 'SQLITE_READONLY', 'FAIL-FULL': 'SQLITE_FULL' };

export class InjectedStorageError extends Error {
  constructor(public readonly code: string) {
    super('injected stand-in storage failure ' + code);
  }
}

export class FaultHooks {
  private readonly counts = new Map<string, number>();

  constructor(
    private plan: HookPlanItem[],
    private readonly transport: HookTransport,
  ) {}

  setPlan(plan: HookPlanItem[]): void {
    this.plan = plan;
    this.counts.clear();
  }

  armed(): boolean {
    return this.plan.length > 0;
  }

  /** Reports a hook point. Returns normally when no plan item fires (or the parent said continue). */
  check(point: HookPoint): void {
    const item = this.match(point);
    if (item === null) return;
    this.fire(item, point);
  }

  /** Reports the F03 point to the stand-in failure hooks (CT-17). Throws the stand-in driver error of the first one whose
   *  plan item fires; returns normally otherwise. The three hooks share this one point, so each arrival is counted for
   *  all of them before any of them fires: an item's occurrence is the n-th time the identity reaches the point,
   *  whichever stand-in fired on the earlier arrivals (Gemini V16-NEW-03, 2026-11-11: counted one after another, the
   *  one that fired left the later ones uncounted, and a plan mixing two of them on one identity depended on their
   *  order here). An arrival that an F03 item ends first (throw / terminate) does not reach the stand-in hooks. */
  standInFailure(operationClass: OperationClass, identity: HookIdentity, stage: string): void {
    const arrivals = Object.entries(STAND_IN_FAILURES).map(([hookId, errorCode]) => ({ hookId, errorCode, item: this.match({ hookId, operationClass, identity, stage }) }));
    for (const { hookId, errorCode, item } of arrivals) {
      if (item === null) continue;
      this.transport.emit({ hookId, operationClass, operationIdentity: item.operationIdentity, occurrence: item.occurrence, stage, action: 'throw' });
      throw new InjectedStorageError(errorCode);
    }
  }

  /** F04 branch selection at the commit boundary. */
  f04Branch(operationClass: OperationClass, identity: HookIdentity): 'none' | 'committed-unknown' | 'uncommitted-unknown' {
    for (const hookId of ['F04-committed-unknown', 'F04-uncommitted-unknown'] as const) {
      const point: HookPoint = { hookId, operationClass, identity, stage: 'commit-boundary' };
      const item = this.match(point);
      if (item !== null) {
        // The pause happens after the real commit decision has been executed by the kernel (see kernel.commitWithReconcile).
        this.pendingF04 = { item, point };
        return hookId === 'F04-committed-unknown' ? 'committed-unknown' : 'uncommitted-unknown';
      }
    }
    return 'none';
  }

  private pendingF04: { item: HookPlanItem; point: HookPoint } | null = null;

  /** Called by the kernel once the chosen F04 branch has been executed, to let the parent observe/terminate. */
  f04Pause(stage: string): void {
    const pending = this.pendingF04;
    this.pendingF04 = null;
    if (pending === null) return;
    this.fire(pending.item, { ...pending.point, stage });
  }

  private match(point: HookPoint): HookPlanItem | null {
    // Count one occurrence per (hookId, class, identity) key per reported point, even when several plan items
    // (different occurrences) share that key; then fire the item whose occurrence equals the new count.
    const counted = new Map<string, number>();
    let fired: HookPlanItem | null = null;
    for (const item of this.plan) {
      if (item.hookId !== point.hookId) continue;
      if (item.operationClass !== '*' && item.operationClass !== point.operationClass) continue;
      if (!identityMatches(item.operationIdentity, point.identity)) continue;
      const key = item.hookId + '|' + item.operationClass + '|' + canonicalJson(item.operationIdentity);
      let n = counted.get(key);
      if (n === undefined) {
        n = (this.counts.get(key) ?? 0) + 1;
        this.counts.set(key, n);
        counted.set(key, n);
      }
      if (n === item.occurrence && fired === null) fired = item;
    }
    return fired;
  }

  private fire(item: HookPlanItem, point: HookPoint): void {
    const frame: HookFrame = {
      hookId: item.hookId,
      operationClass: point.operationClass,
      operationIdentity: item.operationIdentity,
      occurrence: item.occurrence,
      stage: point.stage,
      action: item.action,
    };
    if (item.action === 'throw') {
      this.transport.emit(frame);
      throw new InjectedStorageError(item.errorCode ?? 'SQLITE_IOERR');
    }
    if (item.action === 'terminate') {
      this.transport.emit(frame);
      this.transport.terminate(frame);
    }
    this.transport.emit(frame);
    const decision = this.transport.wait(frame);
    if (decision === 'terminate') this.transport.terminate(frame);
  }
}

function identityMatches(planIdentity: unknown, id: HookIdentity): boolean {
  if (planIdentity === '*' || planIdentity === undefined || planIdentity === null) return true;
  if (typeof planIdentity === 'string') {
    return (
      planIdentity === id.identityKey ||
      planIdentity === id.messageId ||
      planIdentity === id.localOperationId ||
      planIdentity === id.operationId ||
      planIdentity === id.eventId ||
      planIdentity === id.readHandle
    );
  }
  if (isPlainObject(planIdentity)) {
    if (typeof planIdentity['operationId'] === 'string') return planIdentity['operationId'] === id.operationId;
    if (typeof planIdentity['localOperationId'] === 'string') return planIdentity['localOperationId'] === id.localOperationId;
    if (typeof planIdentity['eventId'] === 'string') return planIdentity['eventId'] === id.eventId;
    if (typeof planIdentity['readHandle'] === 'string') return planIdentity['readHandle'] === id.readHandle;
    if (typeof planIdentity['messageId'] === 'string' && Object.keys(planIdentity).length === 1) {
      return planIdentity['messageId'] === id.messageId;
    }
    const sk = planIdentity['sourceKey'] ?? planIdentity;
    if (id.sourceKey === null || !isPlainObject(sk)) return false;
    const normalized = { ...sk };
    if (normalized['editRevision'] === undefined) normalized['editRevision'] = null;
    return canonicalJson(normalized) === canonicalJson(id.sourceKey);
  }
  return false;
}

export function emptyIdentity(): HookIdentity {
  return {
    identityKey: null,
    sourceKey: null,
    messageId: null,
    localOperationId: null,
    operationId: null,
    eventId: null,
    readHandle: null,
  };
}
