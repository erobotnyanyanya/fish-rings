// Frozen-fixture conformance (seal-v8, W1). The store is created from the frozen fixture-data.json exactly as the file
// is on disk, not from the harness' reshaped copy, so a renamed key can no longer hide behind the self-test fixture
// (R0-04 self-check: the frozen key `behaviorPolicies` was not read). Also covers decision D10 (a target named without
// an id is an unlocated target: needs_resolution with a null placeholder), the complete last page of a scope (no empty
// trailing page when the scope scan is exhausted) and the refusal of read requests carrying fields that pinRead bound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMON_INPUT, Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, assertStatus, createStore, dbPath, pin, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

const FROZEN: Record<string, unknown> = JSON.parse(readFileSync(join(COMMON_INPUT, 'fixtures', 'fixture-data.json'), 'utf8')) as Record<string, unknown>;

test('frozen fixture file as given: behaviorPolicies key is read, an existing policy ref saves, a fabricated one is refused', async () => {
  const c = Child.start('t17-frozen-policy');
  try {
    assertStatus(await createStore(c, dbPath('t17-frozen-policy'), { fixtureAuthority: FROZEN }), 'created');
    const known = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { behaviorPolicyRef: 'behavior-fixture-v1' });
    assertStatus(known, 'saved', 'existing behavior policy ref');
    const fake = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { behaviorPolicyRef: 'fabricated' });
    assertStatus(fake, 'rejected', 'invented policy');
    assert.equal(fake['code'], 'unknown_behavior_policy');
    const v = await pin(c, OWNER_HISTORY);
    const back = await c.send('readById', { readHandle: v['readHandle'], eventId: known['eventId'] }, OWNER_HISTORY);
    assertStatus(back, 'record');
    assert.equal(back['behaviorPolicyRef'], 'behavior-fixture-v1', 'policy ref retained on the record');
  } finally {
    await c.close();
  }
});

test('D10: a control target named without an id is an unlocated target (needs_resolution, null placeholder), after authority', async () => {
  const c = Child.start('t17-null-target');
  try {
    assertStatus(await createStore(c, dbPath('t17-null-target'), { fixtureAuthority: FROZEN }), 'created');
    const missing = await c.send('acceptControl', { operationId: 'missing-stop', kind: 'stop_action', targets: [{ type: 'action', id: null }], purposes: ['history'], basisRefs: [] }, OWNER_CONTROL);
    assertStatus(missing, 'needs_resolution', 'id missing');
    assert.equal(missing['code'], 'target_not_located');
    assert.deepEqual(missing['targets'], [null]);
    const absent = await c.send('acceptControl', { operationId: 'unknown-stop', kind: 'stop_action', targets: [{ type: 'action', id: 'not-registered' }], purposes: ['history'], basisRefs: [] }, OWNER_CONTROL);
    assertStatus(absent, 'needs_resolution', 'unregistered id');
    assert.deepEqual(absent['targets'], [null]);
    // the unauthorised caller gets the uniform refusal before any location is attempted
    const unknownCaller = await c.send('acceptControl', { operationId: 'u', kind: 'stop_action', targets: [{ type: 'action', id: null }], purposes: ['history'], basisRefs: [] }, { principalRef: 'actor-unknown', scopeId: 'owner-test', purpose: 'control', capabilityRefs: [], logicalSessionId: 'S1', decisionTick: 10, recoveryEvidenceRefs: [] });
    assertStatus(unknownCaller, 'rejected');
    assert.equal(unknownCaller['code'], 'not_authorized');
    const st = await c.send('inspectStatus', { scopeId: 'owner-test', purpose: 'diagnostic' }, { principalRef: 'actor-owner', scopeId: 'owner-test', purpose: 'diagnostic', capabilityRefs: ['owner-inspect'], logicalSessionId: 'S1', decisionTick: 10, recoveryEvidenceRefs: [] });
    assertStatus(st, 'status');
    assert.equal((st['store'] as { heads: { controlHead: string } }).heads.controlHead, '0', 'nothing advanced the control head');
  } finally {
    await c.close();
  }
});

test('a complete last page of a scope is done: rows of other scopes below the boundary add no empty trailing page', async () => {
  const c = Child.start('t17-last-page');
  try {
    assertStatus(await createStore(c, dbPath('t17-last-page'), { fixtureAuthority: FROZEN }), 'created');
    const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: uniqueMessageId() }, GROUP_ARCHIVE);
    assertStatus(g, 'saved');
    for (let i = 0; i < 5; i++) assertStatus(await saveOriginal(c, 'owner-sentinel', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE), 'saved');
    const v = await pin(c, GROUP_HISTORY);
    assertStatus(v, 'pinned');
    const page = await c.send('readPage', { readHandle: v['readHandle'], cursor: null, pageSize: 1 }, GROUP_HISTORY);
    assertStatus(page, 'page');
    assert.deepEqual((page['items'] as { eventId: string }[]).map((x) => x.eventId), [g['eventId']]);
    assert.equal(page['done'], true, 'the only group row fills the page and the scope has nothing below the boundary');
    assert.equal(page['nextCursor'], null);
    // a scope with more rows than the page still continues
    const ov = await pin(c, OWNER_HISTORY);
    const first = await c.send('readPage', { readHandle: ov['readHandle'], cursor: null, pageSize: 2 }, OWNER_HISTORY);
    assertStatus(first, 'page');
    assert.equal(first['done'], false);
    assert.notEqual(first['nextCursor'], null);
  } finally {
    await c.close();
  }
});

test('read requests carrying fields that pinRead bound are refused (query on readPage, body session on readById)', async () => {
  const c = Child.start('t17-read-fields');
  try {
    assertStatus(await createStore(c, dbPath('t17-read-fields'), { fixtureAuthority: FROZEN }), 'created');
    const a = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE);
    const v = await pin(c, OWNER_HISTORY);
    const changed = await c.send('readPage', { readHandle: v['readHandle'], cursor: null, pageSize: 10, query: { stream: 'relations', order: 'logSeq-asc' } }, OWNER_HISTORY);
    assertStatus(changed, 'rejected', 'query cannot be restated on a page request');
    assert.equal(changed['code'], 'invalid_request');
    const body = await c.send('readById', { readHandle: v['readHandle'], eventId: a['eventId'], logicalSessionId: 'S2' }, OWNER_HISTORY);
    assertStatus(body, 'rejected', 'trusted context cannot be restated in the body');
    const ok = await c.send('readById', { readHandle: v['readHandle'], eventId: a['eventId'], pageSize: 5 }, OWNER_HISTORY);
    assertStatus(ok, 'record', 'known fields keep working');
  } finally {
    await c.close();
  }
});
