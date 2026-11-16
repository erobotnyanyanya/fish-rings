// Common text CT-17 / CT-18 (written into common-input on 2026-11-10 on the owner's decision); scenarios ported
// 2026-11-10 from runner/scenarios/CT-17-18-2026-11-10.mjs, one test per scenario, assertion for assertion.
// CT-17: busy / permission / full storage failures are injected through three stand-in hooks - FAIL-BUSY, FAIL-PERM,
// FAIL-FULL - at the F03 point (everything written, before COMMIT) with the plain four-field plan item
// { hookId, operationClass, operationIdentity, occurrence } - no action, no errorCode. The kernel sees the stand-in driver
// error, rolls back and keeps running. The receipt must not be a success (saved / accepted / duplicate) and must state
// "not committed" (error + known_not_committed, or rejected); retryable, when the receipt carries it, is true for
// FAIL-BUSY and false for the other two; the three codes are distinguishable (the wording of the codes is left to each
// implementation); after a restart the identity has no authoritative row; the same identity then goes through as a normal
// request and exactly one row exists. These receipt checks are kept as the predicates of the common text - they are not
// narrowed to the one shape this implementation answers with. Stand-ins only (EV1): no real lock contention, read-only
// volume or full disk. The older F03 + action / errorCode form of the same stand-ins stays in t03 (EX-FAILURE-SEMANTICS).
//   original: the three failures on three source keys; the process still serves afterwards; after a restart the archive
//     is empty and the original lookup of each key is not_found; each key saves, a further retry is a duplicate with the
//     same eventId; three records in the end.
//   relation: the same on three local operation ids (operationClass relation); after a restart the relations stream is
//     empty; each id saves, a further retry is a duplicate with the same eventId; three relations in the end.
//   control: the same on three operation ids of a hold (operationClass control); after a restart controlHead is 0 and
//     each operation id looks up not_found; each id is accepted, a further retry is a duplicate with the same controlId;
//     controlHead is 3 in the end.
// CT-18: partner "generated" and partner "sent" are two source events, one original record each, told apart by
// sourceKey.eventKind (partner_generated / partner_sent). Under one messageId they are two identities: neither is a
// duplicate of the other, each retried is a duplicate of itself; after a restart both read back in committed order with
// their eventKind and the original bytes; nothing in the receipts or the records speaks of delivery (E0 has no encoding
// of "delivered"). The kernel has stored them this way since the first version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, MODEL_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, type Result, assertStatus, createStore, ctx, dbPath, openStore, payloadMeta, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

// [hook name, the value retryable must have when the receipt carries it]
const FAILS: readonly (readonly [string, boolean])[] = [['FAIL-BUSY', true], ['FAIL-PERM', false], ['FAIL-FULL', false]];
const F03_STAGE = 'after-all-writes-before-commit';
const tag = (hookId: string): string => hookId.toLowerCase();
const brief = (r: Result): string => JSON.stringify({ status: r['status'], code: r['code'] ?? null, retryable: r['retryable'] ?? null, knownCommitState: r['knownCommitState'] ?? null });
const lookupStatus = (r: Result): unknown => ((r['operationLookup'] ?? {}) as Record<string, unknown>)['status'];
const controlHead = (r: Result): unknown => ((r['store'] as Record<string, unknown> | undefined)?.['heads'] as Record<string, unknown> | undefined)?.['controlHead'];

/** The receipt of a request that hit a stand-in failure, and the hook frame the kernel emitted for it (four assertions).
 *  Returns the receipt's code, or null when it carries none. */
async function expectStandIn(c: Child, operationClass: string, hookId: string, retryable: boolean, r: Result): Promise<string | null> {
  const at = hookId + ' (' + operationClass + '): ';
  assert.ok(!['saved', 'accepted', 'duplicate'].includes(r.status), at + 'the receipt is not a success; got ' + brief(r));
  assert.ok((r.status === 'error' && r['knownCommitState'] === 'known_not_committed') || r.status === 'rejected', at + 'the receipt states that nothing was committed (error + known_not_committed, or rejected); got ' + brief(r));
  assert.ok(r['retryable'] === undefined || r['retryable'] === retryable, at + 'retryable, when present, is ' + String(retryable) + '; got ' + brief(r));
  const h = await c.nextHook();
  assert.deepEqual({ hookId: h.hook.hookId, operationClass: h.hook.operationClass, stage: h.hook.stage }, { hookId, operationClass, stage: F03_STAGE }, at + 'the hook fired at the F03 point, by operation class');
  const code = r['code'];
  return typeof code === 'string' ? code : null;
}

function expectDistinctCodes(operationClass: string, codes: (string | null)[]): void {
  assert.ok(codes.every((c) => c !== null) && new Set(codes).size === 3, operationClass + ': the three failures carry three different codes; got ' + JSON.stringify(codes));
}

function relationRecord(target: unknown): Record<string, unknown> {
  return record('feedback', { kind: 'relation', writer: 'actor-model', speaker: null, subjects: ['actor-owner'], formation: { mode: 'model_inference', basisRefs: [], unknownDimensions: [] }, relation: { relationType: 'interpretation', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: ['fixture'], supersedes: [], chainId: 'chain-model' } });
}

test('CT-17 original: FAIL-BUSY / FAIL-PERM / FAIL-FULL injected once each at the F03 point with the four-field plan item -> the receipt is not a success and states not committed, the three codes differ, the process keeps serving; after a restart no original exists and the original lookup of each identity is not_found; the same identity saves, a further retry is a duplicate with the same eventId, one record per identity in the end', async () => {
  const path = dbPath('t27-ct17-original');
  const cases = FAILS.map(([hookId, retryable]) => ({ hookId, retryable, key: sourceKey({ messageId: uniqueMessageId() }) }));
  const c0 = Child.start('t27-ct17-original-create');
  assertStatus(await createStore(c0, path), 'created', 'create');
  await c0.close();
  const c = Child.start('t27-ct17-original-run', cases.map(({ hookId, key }) => ({ hookId, operationClass: 'original', operationIdentity: key['messageId'], occurrence: 1 })));
  assertStatus(await openStore(c, path), 'opened', 'open with the three stand-in plan items');
  const codes: (string | null)[] = [];
  for (const { hookId, retryable, key } of cases) codes.push(await expectStandIn(c, 'original', hookId, retryable, await saveOriginal(c, 'short', key)));
  expectDistinctCodes('original', codes);
  assertStatus(await c.send('inspectStatus', {}, OWNER_INSPECT), 'status', 'the process is still serving after the three stand-in failures');
  await c.close();

  const v = Child.start('t27-ct17-original-verify');
  assertStatus(await openStore(v, path), 'opened', 'reopen without a plan');
  assert.equal((await readAll(v, OWNER_HISTORY)).items.length, 0, 'after the restart no original exists');
  const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-save'] });
  for (const { hookId, key } of cases) {
    const look = await v.send('inspectStatus', { operationLookup: { sourceKey: key } }, inspector);
    assert.equal(lookupStatus(look), 'not_found', hookId + ': the original lookup of the identity is not_found');
    const retry = await saveOriginal(v, 'short', key);
    assertStatus(retry, 'saved', hookId + ': the same identity saves as a normal request');
    const again = await saveOriginal(v, 'short', key);
    assert.deepEqual({ status: again.status, eventId: again['eventId'] ?? null }, { status: 'duplicate', eventId: retry['eventId'] ?? null }, hookId + ': a further retry is a duplicate of that one record');
  }
  assert.equal((await readAll(v, OWNER_HISTORY)).items.length, 3, 'exactly one record per identity');
  await v.close();
});

test('CT-17 relation: the three stand-in failures injected once each on a relation append (operationClass relation) -> the receipt is not a success and states not committed, the three codes differ; after a restart the relations stream is empty; the same local operation id saves, a further retry is a duplicate with the same eventId, one relation per identity in the end', async () => {
  const path = dbPath('t27-ct17-relation');
  const c0 = Child.start('t27-ct17-relation-create');
  assertStatus(await createStore(c0, path), 'created', 'create');
  const t = await saveOriginal(c0, 'mixed', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(t, 'saved', 'target original saved');
  await c0.close();
  const idOf = (hookId: string): string => 'rel-' + tag(hookId);
  const c = Child.start('t27-ct17-relation-run', FAILS.map(([hookId]) => ({ hookId, operationClass: 'relation', operationIdentity: idOf(hookId), occurrence: 1 })));
  assertStatus(await openStore(c, path), 'opened', 'open with the three stand-in plan items');
  const append = (child: Child, hookId: string): Promise<Result> => child.send('appendOriginal', { record: relationRecord(t['eventId']), localOperationId: idOf(hookId) }, MODEL_APPEND);
  const codes: (string | null)[] = [];
  for (const [hookId, retryable] of FAILS) codes.push(await expectStandIn(c, 'relation', hookId, retryable, await append(c, hookId)));
  expectDistinctCodes('relation', codes);
  await c.close();

  const v = Child.start('t27-ct17-relation-verify');
  assertStatus(await openStore(v, path), 'opened', 'reopen without a plan');
  const relations = async (): Promise<number> => (await readAll(v, MODEL_APPEND, { stream: 'relations', order: 'logSeq-asc' })).items.length;
  assert.equal(await relations(), 0, 'after the restart no relation exists');
  for (const [hookId] of FAILS) {
    const retry = await append(v, hookId);
    assertStatus(retry, 'saved', hookId + ': the same identity saves as a normal request');
    const again = await append(v, hookId);
    assert.deepEqual({ status: again.status, eventId: again['eventId'] ?? null }, { status: 'duplicate', eventId: retry['eventId'] ?? null }, hookId + ': a further retry is a duplicate of that one relation');
  }
  assert.equal(await relations(), 3, 'exactly one relation per identity');
  await v.close();
});

test('CT-17 control: the three stand-in failures injected once each on a hold (operationClass control) -> the receipt is not a success and states not committed, the three codes differ; after a restart controlHead is 0 and each operation id looks up not_found; the same operation id is accepted, a further retry is a duplicate with the same controlId, controlHead is 3 in the end', async () => {
  const inspector = { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] };
  const path = dbPath('t27-ct17-control');
  const c0 = Child.start('t27-ct17-control-create');
  assertStatus(await createStore(c0, path), 'created', 'create');
  const original = await saveOriginal(c0, 'short', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(original, 'saved', 'original saved');
  await c0.close();
  const opOf = (hookId: string): string => 'op-' + tag(hookId);
  const hold = (child: Child, hookId: string): Promise<Result> => child.send('acceptControl', { operationId: opOf(hookId), kind: 'hold', targets: [{ type: 'record', id: original['eventId'] }], purposes: [], basisRefs: ['fixture'], holdReason: 'verify' }, OWNER_CONTROL);
  const c = Child.start('t27-ct17-control-run', FAILS.map(([hookId]) => ({ hookId, operationClass: 'control', operationIdentity: opOf(hookId), occurrence: 1 })));
  assertStatus(await openStore(c, path), 'opened', 'open with the three stand-in plan items');
  const codes: (string | null)[] = [];
  for (const [hookId, retryable] of FAILS) codes.push(await expectStandIn(c, 'control', hookId, retryable, await hold(c, hookId)));
  expectDistinctCodes('control', codes);
  await c.close();

  const v = Child.start('t27-ct17-control-verify');
  assertStatus(await openStore(v, path), 'opened', 'reopen without a plan');
  const lookup = (hookId: string): Promise<Result> => v.send('inspectStatus', { operationLookup: { operationId: opOf(hookId) } }, inspector);
  const first = await lookup('FAIL-BUSY');
  assert.equal(controlHead(first), '0', 'after the restart no control was accepted');
  for (const [hookId] of FAILS) {
    assert.equal(lookupStatus(await lookup(hookId)), 'not_found', hookId + ': the operation id is not_found');
    const retry = await hold(v, hookId);
    assertStatus(retry, 'accepted', hookId + ': the same operation id is accepted as a normal request');
    const again = await hold(v, hookId);
    assert.deepEqual({ status: again.status, controlId: again['controlId'] ?? null }, { status: 'duplicate', controlId: retry['controlId'] ?? null }, hookId + ': a further retry is a duplicate of that one control');
  }
  assert.equal(controlHead(await lookup('FAIL-FULL')), '3', 'exactly three controls stand');
  await v.close();
});

test('CT-18: under one messageId partner_generated and partner_sent are saved as one original each, neither a duplicate of the other; each retried is a duplicate of its own record; after a restart both read back in committed order with their eventKind and the original bytes; nothing in the receipts or the records speaks of delivery', async () => {
  const path = dbPath('t27-ct18');
  const c = Child.start('t27-ct18-save');
  assertStatus(await createStore(c, path), 'created', 'create');
  const partner = (): Record<string, unknown> => record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'] });
  const keyOf = (eventKind: string): Record<string, string | null> => sourceKey({ eventKind, messageId: 'ct18-message-1' });
  const save = (child: Child, eventKind: string): Promise<Result> => child.send('appendOriginal', { record: partner(), sourceKey: keyOf(eventKind) }, OWNER_ARCHIVE);
  const gen = await save(c, 'partner_generated');
  const sent = await save(c, 'partner_sent');
  assertStatus(gen, 'saved', 'partner_generated saved');
  assertStatus(sent, 'saved', 'partner_sent saved under the same messageId');
  assert.ok(typeof gen['eventId'] === 'string' && typeof sent['eventId'] === 'string' && gen['eventId'] !== sent['eventId'], 'they are two records; got ' + JSON.stringify({ gen: gen['eventId'], sent: sent['eventId'] }));
  const genAgain = await save(c, 'partner_generated');
  const sentAgain = await save(c, 'partner_sent');
  assert.deepEqual({ status: genAgain.status, eventId: genAgain['eventId'] ?? null }, { status: 'duplicate', eventId: gen['eventId'] ?? null }, 'the generated event retried is a duplicate of the generated record');
  assert.deepEqual({ status: sentAgain.status, eventId: sentAgain['eventId'] ?? null }, { status: 'duplicate', eventId: sent['eventId'] ?? null }, 'the sent event retried is a duplicate of the sent record');
  assertStatus(await c.close(), 'closed', 'close');

  const v = Child.start('t27-ct18-read');
  assertStatus(await openStore(v, path), 'opened', 'reopen');
  const all = await readAll(v, OWNER_HISTORY);
  const meta = payloadMeta('later');
  const keyField = (i: Record<string, unknown>, field: string): unknown => (i['sourceKey'] as Record<string, unknown> | undefined)?.[field] ?? null;
  assert.deepEqual(
    all.items.map((i) => ({ eventId: i['eventId'], kind: i['kind'], eventKind: keyField(i, 'eventKind'), messageId: keyField(i, 'messageId') })),
    [
      { eventId: gen['eventId'], kind: 'original', eventKind: 'partner_generated', messageId: 'ct18-message-1' },
      { eventId: sent['eventId'], kind: 'original', eventKind: 'partner_sent', messageId: 'ct18-message-1' },
    ],
    'two originals are read back, in committed order',
  );
  assert.deepEqual(all.items.map((i) => (i['payload'] as Record<string, unknown> | undefined)?.['bytesBase64'] ?? null), [meta.bytesBase64, meta.bytesBase64], 'both keep the original bytes');
  const text = JSON.stringify([gen, sent, genAgain, sentAgain, all.items]);
  assert.ok(!/deliver|送达/i.test(text), 'nothing in the receipts or the records speaks of delivery (' + String(text.length) + ' characters searched)');
  await v.close();
});
