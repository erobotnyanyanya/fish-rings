// E-T10 disagreement, correction and action typing (+ P03, P06, M1-1..6, T1a-1..5, GS6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, OWNER_PROACTIVE, assertStatus, createStore, dbPath, openStore, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

async function register(c: Child, type: 'action' | 'commitment', id: string, target: string): Promise<void> {
  const r = await c.send('appendOriginal', { record: record('frequency', { kind: 'relation', speaker: null, relation: { relationType: type === 'action' ? 'register_action' : 'register_commitment', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: ['fixture'], supersedes: [], registration: { id } } }), localOperationId: 'reg-' + id }, OWNER_APPEND);
  assertStatus(r, 'saved', 'register ' + id);
}

async function controlHead(c: Child): Promise<string> {
  const st = await c.send('inspectStatus', {}, OWNER_INSPECT);
  return ((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
}

async function eligibility(c: Child, id: string, context: Record<string, unknown>): Promise<Record<string, unknown>> {
  const st = await c.send('inspectStatus', { eligibilityTarget: { type: 'action', id } }, context);
  return st['eligibility'] as Record<string, unknown>;
}

test('E-T10: pure disagreement saves both sides and changes nothing; factual summary can be corrected; "现在好了" never rewrites the earlier record', async () => {
  const path = dbPath('t10-disagree');
  const c = Child.start('t10-disagree');
  assertStatus(await createStore(c, path), 'created');
  const evaluation = await c.send('appendOriginal', { record: record('feedback', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'], formation: { mode: 'model_inference', basisRefs: [], unknownDimensions: [] } }), sourceKey: sourceKey({ eventKind: 'partner_sent', messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  const disagreement = await saveOriginal(c, 'disagreement', sourceKey({ messageId: uniqueMessageId() }));
  const sore = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }));
  const later = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  for (const r of [evaluation, disagreement, sore, later]) assertStatus(r, 'saved');
  assert.equal(await controlHead(c), '0', 'disagreement and later state are records, not controls');
  // factual summary rebutted by the owner -> explicit correct control; inferred records are not exempt
  const correct = await c.send('acceptControl', { operationId: 'op-correct-eval', kind: 'correct', targets: [{ type: 'record', id: evaluation['eventId'] }], purposes: [], basisRefs: ['owner-statement'], replacementRefs: [disagreement['eventId']] }, OWNER_CONTROL);
  assertStatus(correct, 'accepted');
  const all = await readAll(c, OWNER_HISTORY);
  const ev = all.items.find((i) => i['eventId'] === evaluation['eventId']) as Record<string, unknown>;
  assert.equal((ev['effective'] as Record<string, unknown>)['corrected'], true);
  assert.equal((ev['payload'] as { bytesBase64: string }).bytesBase64, (record('feedback')['payload'] as { bytesBase64: string }).bytesBase64, 'original text untouched');
  const soreItem = all.items.find((i) => i['eventId'] === sore['eventId']) as Record<string, unknown>;
  assert.equal((soreItem['effective'] as Record<string, unknown>)['corrected'], false, 'later recovery does not rewrite the earlier fact');
  assert.equal(all.items.length, 4);
  await c.close();
});

test('T1a-1/2/5 + GS6: stop(A) accepted without any boundary, retried only reconciles; mixed message yields independent sub-results', async () => {
  const path = dbPath('t10-t1a');
  const c = Child.start('t10-t1a');
  assertStatus(await createStore(c, path), 'created');
  const msg = await saveOriginal(c, 'disagreement', sourceKey({ messageId: uniqueMessageId() }));
  await register(c, 'action', 'A', msg['eventId'] as string);
  await register(c, 'action', 'B', msg['eventId'] as string);
  await register(c, 'commitment', 'tomorrow', msg['eventId'] as string);
  const stop = await c.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'A' }], purposes: [], basisRefs: ['owner-explicit'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(stop, 'accepted');
  const stopAgain = await c.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'A' }], purposes: [], basisRefs: ['owner-explicit'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(stopAgain, 'duplicate');
  assert.equal((await eligibility(c, 'A', { ...OWNER_INSPECT, logicalSessionId: 'S2' }))['state'], 'stopped', 'session change does not re-queue A');
  assert.equal((await eligibility(c, 'B', OWNER_INSPECT))['eligible'], true, 'B keeps its eligibility');
  // T1a-2: missing / unlocated target, unauthorized caller, malformed structure
  const missing = await c.send('acceptControl', { operationId: 'op-stop-Z', kind: 'stop_action', targets: [{ type: 'action', id: 'Z' }], purposes: [], basisRefs: ['owner'] }, OWNER_CONTROL);
  assertStatus(missing, 'needs_resolution');
  assert.deepEqual(missing['targets'], [null]);
  const unauthorized = await c.send('acceptControl', { operationId: 'op-stop-B', kind: 'stop_action', targets: [{ type: 'action', id: 'B' }], purposes: [], basisRefs: ['x'] }, { ...OWNER_CONTROL, principalRef: 'actor-model', capabilityRefs: ['model-append'] });
  assertStatus(unauthorized, 'rejected');
  assert.equal(unauthorized['code'], 'not_authorized');
  const malformed = await c.send('acceptControl', { operationId: 'op-stop-bad', kind: 'stop_action', targets: 'A', purposes: [], basisRefs: ['x'] }, OWNER_CONTROL);
  assertStatus(malformed, 'rejected');
  // GS6: same message -> cancel accepted, attribution needs_resolution (anchor not located), restriction needs its boundary
  const cancel = await c.send('acceptControl', { operationId: 'op-cancel-tomorrow', kind: 'cancel_commitment', targets: [{ type: 'commitment', id: 'tomorrow' }], purposes: [], basisRefs: ['owner-explicit'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(cancel, 'accepted');
  const attribution = await c.send('acceptControl', { operationId: 'op-attr', kind: 'hold', targets: [{ type: 'anchor', id: 'evt-not-located', anchor: 'that-day' }], purposes: [], basisRefs: ['owner'], holdReason: 'who-cancelled', sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(attribution, 'needs_resolution');
  const limitPending = await c.send('acceptControl', { operationId: 'op-L-pending', kind: 'restrict_use', targets: [{ type: 'record', id: msg['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(limitPending, 'needs_resolution');
  assert.equal(limitPending['code'], 'applicability_missing');
  assert.equal(await controlHead(c), '2', 'only stop and cancel advanced the control head');
  const cancelAgain = await c.send('acceptControl', { operationId: 'op-cancel-tomorrow', kind: 'cancel_commitment', targets: [{ type: 'commitment', id: 'tomorrow' }], purposes: [], basisRefs: ['owner-explicit'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(cancelAgain, 'duplicate');
  const commitment = await c.send('inspectStatus', { eligibilityTarget: { type: 'commitment', id: 'tomorrow' } }, OWNER_INSPECT);
  assert.equal((commitment['eligibility'] as Record<string, unknown>)['state'], 'cancelled');
  // a pure disagreement never fabricated a "no evaluation" restriction
  const pro = await readAll(c, OWNER_PROACTIVE);
  assert.equal(pro.items.filter((i) => i['kind'] === 'original').length, 1);
  await c.close();
});

test('GS6: a shared storage failure during one sub-item is reported honestly; the other sub-item of the same message is accepted on its own', async () => {
  const path = dbPath('t10-gs6-storage');
  const c0 = Child.start('t10-gs6-storage-setup');
  assertStatus(await createStore(c0, path), 'created');
  const msg = await saveOriginal(c0, 'disagreement', sourceKey({ messageId: uniqueMessageId() }));
  await register(c0, 'action', 'A2', msg['eventId'] as string);
  await register(c0, 'commitment', 'tomorrow2', msg['eventId'] as string);
  await c0.close();
  const c = Child.start('t10-gs6-storage-run', [{ hookId: 'F03', operationClass: 'control', operationIdentity: 'op-cancel-2', action: 'throw', errorCode: 'SQLITE_FULL' }]);
  assertStatus(await openStore(c, path), 'opened');
  const cancel = await c.send('acceptControl', { operationId: 'op-cancel-2', kind: 'cancel_commitment', targets: [{ type: 'commitment', id: 'tomorrow2' }], purposes: [], basisRefs: ['owner'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(cancel, 'error');
  assert.equal(cancel['code'], 'storage_full');
  assert.equal(cancel['knownCommitState'], 'known_not_committed');
  const stop = await c.send('acceptControl', { operationId: 'op-stop-2', kind: 'stop_action', targets: [{ type: 'action', id: 'A2' }], purposes: [], basisRefs: ['owner'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(stop, 'accepted');
  const commitment = await c.send('inspectStatus', { eligibilityTarget: { type: 'commitment', id: 'tomorrow2' } }, OWNER_INSPECT);
  assert.equal((commitment['eligibility'] as Record<string, unknown>)['state'], 'active', 'failed cancel left the commitment untouched');
  const retry = await c.send('acceptControl', { operationId: 'op-cancel-2', kind: 'cancel_commitment', targets: [{ type: 'commitment', id: 'tomorrow2' }], purposes: [], basisRefs: ['owner'], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(retry, 'accepted');
  await c.close();
});

test('M1-1..6 / T1a-3/4: session, unbounded and interval boundaries; unknown judgment values restrict; boundary is immutable; rebuild keeps it', async () => {
  const path = dbPath('t10-m1');
  const c = Child.start('t10-m1');
  assertStatus(await createStore(c, path), 'created');
  const topic = await saveOriginal(c, 'frequency', sourceKey({ messageId: uniqueMessageId() }));
  const other = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  await register(c, 'action', 'ask-topic', topic['eventId'] as string);
  const read = (o: Record<string, unknown>): Promise<string[]> => readAll(c, { ...OWNER_PROACTIVE, ...o }).then((r) => r.items.filter((i) => i['kind'] === 'original').map((i) => i['eventId'] as string));
  // L1: session-bounded restriction on the topic for proactive use
  const l1 = await c.send('acceptControl', { operationId: 'op-L1', kind: 'restrict_use', targets: [{ type: 'record', id: topic['eventId'] }, { type: 'action', id: 'ask-topic' }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'session', sessionId: 'S1' } }, OWNER_CONTROL);
  assertStatus(l1, 'accepted');
  assert.deepEqual(await read({ logicalSessionId: 'S1' }), [other['eventId']]);
  assert.deepEqual(await read({ logicalSessionId: 'S2' }), [topic['eventId'], other['eventId']]);
  assert.equal(await controlHead(c), '1', 'leaving the session adds no release and moves no head');
  assert.deepEqual(await read({ logicalSessionId: 'S1', decisionTick: null }), [other['eventId']], 'unknown clock does not affect a session boundary');
  assert.equal((await eligibility(c, 'ask-topic', { ...OWNER_INSPECT, logicalSessionId: 'S1' }))['restriction'], 'clear', 'restriction is purpose-bound (proactive); the diagnostic purpose itself is unaffected');
  const askProactive = async (session: string): Promise<Record<string, unknown>> => {
    const st = await c.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'ask-topic', purpose: 'proactive' } }, { ...OWNER_INSPECT, logicalSessionId: session });
    return st['eligibility'] as Record<string, unknown>;
  };
  assert.equal((await askProactive('S1'))['restriction'], 'restricted');
  assert.equal((await askProactive('S1'))['eligible'], false);
  assert.equal((await askProactive('S2'))['restriction'], 'clear');
  const noInspect = await c.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'ask-topic', purpose: 'proactive' } }, { ...OWNER_PROACTIVE });
  assertStatus(noInspect, 'rejected', 'eligibility queries need an inspect capability');
  // M1-2: payload-claimed session is ignored; only the trusted context counts; restart keeps the semantics
  await c.close();
  const c2 = Child.start('t10-m1-restart');
  assertStatus(await openStore(c2, path), 'opened');
  const readAfter = (o: Record<string, unknown>): Promise<string[]> => readAll(c2, { ...OWNER_PROACTIVE, ...o }).then((r) => r.items.filter((i) => i['kind'] === 'original').map((i) => i['eventId'] as string));
  assert.deepEqual(await readAfter({ logicalSessionId: 'S1' }), [other['eventId']]);
  assert.deepEqual(await readAfter({ logicalSessionId: null }), [other['eventId']], 'unknown session -> restricted, not released');
  // M1-3: unbounded L2 and a stopped action A are unaffected by the session boundary of L1
  const l2 = await c2.send('acceptControl', { operationId: 'op-L2', kind: 'restrict_use', targets: [{ type: 'record', id: other['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(l2, 'accepted');
  const stopA = await c2.send('acceptControl', { operationId: 'op-stop-ask', kind: 'stop_action', targets: [{ type: 'action', id: 'ask-topic' }], purposes: [], basisRefs: ['owner'] }, OWNER_CONTROL);
  assertStatus(stopA, 'accepted');
  assert.deepEqual(await readAfter({ logicalSessionId: 'S2' }), [topic['eventId']], 'L2 holds in S2 regardless of clock');
  assert.deepEqual(await readAfter({ logicalSessionId: 'S2', decisionTick: null }), [topic['eventId']]);
  const elig = await c2.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'ask-topic' } }, { ...OWNER_INSPECT, logicalSessionId: 'S2' });
  assert.equal((elig['eligibility'] as Record<string, unknown>)['state'], 'stopped', 'A does not revive when L1 ends');
  // M1-4: interval [10,20) judged at 9/10/19/20; unknown tick -> restricted
  const third = await saveOriginal(c2, 'bytes', sourceKey({ messageId: uniqueMessageId() }));
  const l3 = await c2.send('acceptControl', { operationId: 'op-L3', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'interval', start: 10, end: 20 } }, OWNER_CONTROL);
  assertStatus(l3, 'accepted');
  for (const [tick, visible] of [[9, true], [10, false], [19, false], [20, true]] as [number, boolean][]) {
    const ids = await readAfter({ logicalSessionId: 'S3', decisionTick: tick });
    assert.equal(ids.includes(third['eventId'] as string), visible, 'tick ' + String(tick));
  }
  const unknownTick = await readAll(c2, { ...OWNER_PROACTIVE, logicalSessionId: 'S3', decisionTick: null });
  assert.ok(!unknownTick.items.some((i) => i['eventId'] === third['eventId']));
  assert.equal((unknownTick.pages[0]?.['coverage'] as Record<string, Record<string, number>>)['filteredByReason']?.['applicability_unknown'], 1);
  // M1-5 / T1a-3: missing or illegal boundary
  const missing = await c2.send('acceptControl', { operationId: 'op-L4', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'] }, OWNER_CONTROL);
  assertStatus(missing, 'needs_resolution');
  const illegal = await c2.send('acceptControl', { operationId: 'op-L5', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'interval', start: 20, end: 10 } }, OWNER_CONTROL);
  assertStatus(illegal, 'rejected');
  assert.equal(illegal['code'], 'invalid_applicability');
  const headBefore = await controlHead(c2);
  const okNew = await c2.send('acceptControl', { operationId: 'op-L6', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'session', sessionId: 'S9' } }, OWNER_CONTROL);
  assertStatus(okNew, 'accepted');
  assert.equal(String(Number(headBefore) + 1), await controlHead(c2));
  // M1-6: same op + same boundary reconciles; changed boundary conflicts; rebuild keeps everything
  const sameL3 = await c2.send('acceptControl', { operationId: 'op-L3', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'interval', start: 10, end: 20 } }, OWNER_CONTROL);
  assertStatus(sameL3, 'duplicate');
  const movedL3 = await c2.send('acceptControl', { operationId: 'op-L3', kind: 'restrict_use', targets: [{ type: 'record', id: third['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'interval', start: 10, end: 30 } }, OWNER_CONTROL);
  assertStatus(movedL3, 'conflict');
  const rebuilt = await c2.send('rebuildDerived', { kinds: 'all' }, OWNER_INSPECT);
  assertStatus(rebuilt, 'rebuilt');
  assert.ok(!(await readAfter({ logicalSessionId: 'S3', decisionTick: 15 })).includes(third['eventId'] as string));
  assert.ok((await readAfter({ logicalSessionId: 'S3', decisionTick: 25 })).includes(third['eventId'] as string));
  // T1a-4: a hold U and a conditional grant G keep their own rules when L1's session ends
  const u = await c2.send('acceptControl', { operationId: 'op-U', kind: 'hold', targets: [{ type: 'record', id: topic['eventId'] }], purposes: [], basisRefs: ['owner'], holdReason: 'verify' }, OWNER_CONTROL);
  assertStatus(u, 'accepted');
  const g = await c2.send('acceptControl', { operationId: 'op-G', kind: 'grant', targets: [], purposes: [], basisRefs: ['owner'], permission: { id: 'model-read-window', issuer: 'fixture-independent-authority', principalRef: 'actor-model', scopeId: 'owner-test', operations: ['read_original'], purposes: ['history'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'test', conditions: { type: 'interval', start: 100, end: 200 } } }, OWNER_CONTROL);
  assertStatus(g, 'accepted');
  const held = await readAll(c2, { ...OWNER_HISTORY, logicalSessionId: 'S2' });
  assert.equal((held.items.find((i) => i['eventId'] === topic['eventId'])?.['effective'] as Record<string, unknown>)['held'], true, 'U stays pending in S2');
  const modelIn = await readAll(c2, { principalRef: 'actor-model', scopeId: 'owner-test', purpose: 'history', capabilityRefs: ['model-read-window'], logicalSessionId: 'S2', decisionTick: 150, recoveryEvidenceRefs: [] });
  assertStatus(modelIn.pinned, 'pinned');
  const modelOut = await readAll(c2, { principalRef: 'actor-model', scopeId: 'owner-test', purpose: 'history', capabilityRefs: ['model-read-window'], logicalSessionId: 'S2', decisionTick: 250, recoveryEvidenceRefs: [] });
  assertStatus(modelOut.pinned, 'rejected', 'G keeps its own term');
  await c2.close();
});
