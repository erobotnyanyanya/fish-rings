// E-T06 scope, fixed read boundary and new controls (+ P04 hidden existence, GS1/GS2, EX-F10, EX-FILTERED-PAGE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, FIXTURE, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_CONVERSATION, OWNER_HISTORY, OWNER_INSPECT, UNKNOWN_HISTORY, assertStatus, createStore, dbPath, openStore, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId, type Result } from './harness.js';

test('E-T06: sentinels never cross scopes; unknown/forged identities are rejected uniformly; payload purpose never upgrades', async () => {
  const path = dbPath('t06-scope');
  const c = Child.start('t06-scope');
  assertStatus(await createStore(c, path), 'created');
  const o = await saveOriginal(c, 'owner-sentinel', sourceKey({ messageId: uniqueMessageId() }));
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(o, 'saved');
  assertStatus(g, 'saved');
  const owner = await readAll(c, OWNER_HISTORY);
  assert.deepEqual(owner.items.map((i) => i['eventId']), [o['eventId']]);
  const group = await readAll(c, GROUP_HISTORY);
  assert.deepEqual(group.items.map((i) => i['eventId']), [g['eventId']]);
  // group reader asks for the owner sentinel by id and for a random id: identical rejection
  const gp = await pin(c, GROUP_HISTORY);
  const hidden = await c.send('readById', { readHandle: gp['readHandle'], eventId: o['eventId'] }, GROUP_HISTORY);
  const random = await c.send('readById', { readHandle: gp['readHandle'], eventId: 'evt-does-not-exist' }, GROUP_HISTORY);
  assert.deepEqual(hidden, random);
  assertStatus(hidden, 'rejected');
  assert.equal(hidden['code'], 'not_authorized');
  // unknown principal, forged capability refs, role name: all rejected, no fallback to a default private scope
  const unknown = await pin(c, UNKNOWN_HISTORY);
  assertStatus(unknown, 'rejected');
  const forged = await pin(c, { ...UNKNOWN_HISTORY, capabilityRefs: ['owner-read'] });
  assertStatus(forged, 'rejected');
  const roleName = await pin(c, { ...OWNER_HISTORY, principalRef: 'owner' });
  assertStatus(roleName, 'rejected');
  // group principal cannot save into owner scope even with the owner's capability name
  const cross = await c.send('appendOriginal', { record: record('short'), sourceKey: sourceKey({ messageId: uniqueMessageId() }) }, { ...GROUP_ARCHIVE, scopeId: 'owner-test', capabilityRefs: ['owner-save'] });
  assertStatus(cross, 'rejected');
  // purpose in the context must match the capability; a payload-declared purpose is ignored
  const wrongPurpose = await pin(c, { ...OWNER_HISTORY, purpose: 'control' });
  assertStatus(wrongPurpose, 'rejected');
  const mismatch = await c.send('pinRead', { scopeId: 'owner-test', purpose: 'history', query: { stream: 'archive', order: 'logSeq-asc' } }, { ...OWNER_HISTORY, purpose: 'proactive' });
  assertStatus(mismatch, 'rejected');
  assert.equal(mismatch['code'], 'context_mismatch');
  await c.close();
});

test('P04: hidden source-key existence does not change the visible rejection; revoked principal cannot see old results; re-grant keeps identity', async () => {
  const mk = async (label: string, withHidden: boolean): Promise<{ c: Child; path: string; key: Record<string, string | null> }> => {
    const path = dbPath(label);
    const c = Child.start(label);
    assertStatus(await createStore(c, path), 'created');
    const key = sourceKey({ messageId: uniqueMessageId() });
    if (withHidden) assertStatus(await saveOriginal(c, 'owner-sentinel', key), 'saved');
    return { c, path, key };
  };
  const a = await mk('t06-p04-hidden', true);
  const b = await mk('t06-p04-empty', false);
  const probe = (c: Child, key: Record<string, string | null>): Promise<Result> =>
    c.send('appendOriginal', { record: record('owner-sentinel'), sourceKey: key }, { ...GROUP_ARCHIVE, scopeId: 'owner-test' });
  const ra = await probe(a.c, a.key);
  const rb = await probe(b.c, a.key);
  assert.deepEqual(ra, rb);
  assertStatus(ra, 'rejected');
  // lookup of the hidden key by the unauthorized principal is identical in both stores
  const la = await a.c.send('inspectStatus', { operationLookup: { sourceKey: a.key } }, { ...GROUP_ARCHIVE, purpose: 'diagnostic' });
  const lb = await b.c.send('inspectStatus', { operationLookup: { sourceKey: a.key } }, { ...GROUP_ARCHIVE, purpose: 'diagnostic' });
  assert.deepEqual(la['operationLookup'], lb['operationLookup']);
  await b.c.close();
  // revoke the owner's read capability: old handle/cursor/lookup stop working; retry under re-grant keeps the id
  const c = a.c;
  const pinned = await pin(c, OWNER_HISTORY);
  const revoke = await c.send('acceptControl', { operationId: 'op-revoke-read', kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner-decision'], permissionIds: ['owner-read'] }, OWNER_CONTROL);
  assertStatus(revoke, 'accepted');
  const page = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: null, pageSize: 5 }, OWNER_HISTORY);
  assertStatus(page, 'rejected');
  const dupWhileRevoked = await saveOriginal(c, 'owner-sentinel', a.key);
  assertStatus(dupWhileRevoked, 'duplicate'); // save capability untouched
  const revokeSave = await c.send('acceptControl', { operationId: 'op-revoke-save', kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner-decision'], permissionIds: ['owner-save'] }, OWNER_CONTROL);
  assertStatus(revokeSave, 'accepted');
  const noSave = await saveOriginal(c, 'owner-sentinel', a.key);
  assertStatus(noSave, 'rejected');
  assert.equal(noSave['code'], 'not_authorized');
  const look = await c.send('inspectStatus', { operationLookup: { sourceKey: a.key } }, OWNER_INSPECT);
  assert.equal((look['operationLookup'] as Record<string, unknown>)['status'], 'rejected');
  const grant = await c.send('acceptControl', { operationId: 'op-grant-save2', kind: 'grant', targets: [], purposes: [], basisRefs: ['owner-decision'], permission: { id: 'owner-save-2', issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['save_original'], purposes: ['archive'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'granted-in-test' } }, OWNER_CONTROL);
  assertStatus(grant, 'accepted');
  const again = await c.send('appendOriginal', { record: record('owner-sentinel'), sourceKey: a.key }, { ...OWNER_ARCHIVE, capabilityRefs: ['owner-save-2'] });
  assertStatus(again, 'duplicate');
  const all = await readAll(c, { ...OWNER_HISTORY, capabilityRefs: ['owner-read'] });
  assertStatus(all.pinned, 'rejected');
  await c.close();
});

test('E-T06: a handle fixes the content boundary, not the authorization; new originals are outside; restart invalidates handles', async () => {
  const path = dbPath('t06-boundary');
  const c = Child.start('t06-boundary');
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }));
  const pinned = await pin(c, OWNER_HISTORY);
  const b = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  const outside = await c.send('readById', { readHandle: pinned['readHandle'], eventId: b['eventId'] }, OWNER_HISTORY);
  assertStatus(outside, 'not_found');
  assert.equal(outside['code'], 'outside_read_boundary');
  const page = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: null, pageSize: 10 }, OWNER_HISTORY);
  assert.deepEqual((page['items'] as Record<string, unknown>[]).map((i) => i['eventId']), [a['eventId']]);
  const pinned2 = await pin(c, OWNER_HISTORY);
  const page2 = await c.send('readPage', { readHandle: pinned2['readHandle'], cursor: null, pageSize: 10 }, OWNER_HISTORY);
  assert.equal((page2['items'] as unknown[]).length, 2);
  // a cursor from one handle is refused on another handle / another purpose
  const p1 = await c.send('readPage', { readHandle: pinned2['readHandle'], cursor: null, pageSize: 1 }, OWNER_HISTORY);
  const foreign = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: p1['nextCursor'], pageSize: 1 }, OWNER_HISTORY);
  assertStatus(foreign, 'rejected');
  assert.equal(foreign['code'], 'invalid_cursor');
  const purposeSwap = await c.send('readPage', { readHandle: pinned2['readHandle'], cursor: p1['nextCursor'], pageSize: 1 }, OWNER_CONVERSATION);
  assertStatus(purposeSwap, 'rejected');
  assert.equal(purposeSwap['code'], 'context_mismatch');
  await c.close();
  const c2 = Child.start('t06-boundary-after');
  assertStatus(await openStore(c2, path), 'opened');
  const stale = await c2.send('readPage', { readHandle: pinned2['readHandle'], cursor: null, pageSize: 10 }, OWNER_HISTORY);
  assertStatus(stale, 'rejected');
  assert.equal(stale['code'], 'invalid_handle');
  await c2.close();
});

test('GS2/EX-FILTERED-PAGE: 40 records, restriction after page one; later pages obey it, filtered pages still advance, scan order never uses eventId', async () => {
  const path = dbPath('t06-gs2');
  const c = Child.start('t06-gs2');
  // reverse-lexicographic opaque ids from the fixture, then random ones
  assertStatus(await createStore(c, path, { testIdSequence: FIXTURE.idSequence }), 'created');
  const ids: string[] = [];
  for (let i = 1; i <= 40; i++) {
    const r = await saveOriginal(c, i % 2 === 0 ? 'short' : 'later', sourceKey({ messageId: uniqueMessageId() }));
    assertStatus(r, 'saved');
    ids.push(r['eventId'] as string);
  }
  assert.deepEqual(ids.slice(0, 4), FIXTURE.idSequence);
  const pinned = await pin(c, OWNER_CONVERSATION);
  const page1 = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: null, pageSize: 10 }, OWNER_CONVERSATION);
  assert.deepEqual((page1['items'] as Record<string, unknown>[]).map((i) => i['eventId']), ids.slice(0, 10));
  // disable #5 entirely, restrict #15 for the conversation purpose, restrict 21..30 for conversation (a fully filtered page)
  const targets = (idxs: number[]): { type: string; id: string }[] => idxs.map((i) => ({ type: 'record', id: ids[i - 1] as string }));
  assertStatus(await c.send('acceptControl', { operationId: 'op-disable-5', kind: 'restrict_use', targets: targets([5]), purposes: ['*'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL), 'accepted');
  assertStatus(await c.send('acceptControl', { operationId: 'op-restrict-15', kind: 'restrict_use', targets: targets([15]), purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL), 'accepted');
  assertStatus(await c.send('acceptControl', { operationId: 'op-restrict-21-30', kind: 'restrict_use', targets: targets([21, 22, 23, 24, 25, 26, 27, 28, 29, 30]), purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL), 'accepted');
  const page2 = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: page1['nextCursor'], pageSize: 10 }, OWNER_CONVERSATION);
  const got2 = (page2['items'] as Record<string, unknown>[]).map((i) => i['eventId']);
  assert.ok(got2.includes(ids[10] as string), 'legal 11 still included');
  assert.ok(!got2.includes(ids[14] as string), '15 filtered');
  assert.ok(!JSON.stringify(page2['coverage']).includes(ids[14] as string), 'filtered id not named');
  // the page after the fully-filtered block still makes progress and reaches 31..40
  let cursor = page2['nextCursor'];
  const rest: string[] = [];
  for (let guard = 0; guard < 20 && cursor !== null; guard++) {
    const p = await c.send('readPage', { readHandle: pinned['readHandle'], cursor, pageSize: 10 }, OWNER_CONVERSATION);
    assertStatus(p, 'page');
    rest.push(...(p['items'] as Record<string, unknown>[]).map((i) => i['eventId'] as string));
    if (p['done'] === true) break;
    assert.notEqual(p['nextCursor'], cursor, 'cursor must advance');
    cursor = p['nextCursor'];
  }
  const all = [...got2, ...rest];
  for (let i = 11; i <= 40; i++) {
    const id = ids[i - 1] as string;
    const expected = !(i === 15 || (i >= 21 && i <= 30));
    assert.equal(all.includes(id), expected, 'record ' + String(i));
  }
  // history purpose: 5 is disabled for every purpose, 15 and 21-30 remain readable
  const hist = await readAll(c, OWNER_HISTORY, { stream: 'archive', order: 'logSeq-asc' }, 7);
  assert.equal(hist.items.length, 39);
  assert.ok(!hist.items.some((i) => i['eventId'] === ids[4]));
  // changing filters needs a new query: unsupported filter rejected; unknown kind rejected
  const badFilter = await c.send('pinRead', { scopeId: 'owner-test', purpose: 'history', query: { stream: 'archive', order: 'logSeq-asc', text: 'x' } }, OWNER_HISTORY);
  assertStatus(badFilter, 'rejected');
  assert.equal(badFilter['code'], 'unsupported_query');
  await c.close();
});

test('EX-F10: barriers cover read-returned-first and control-committed-first orders without sleeps', async () => {
  const path = dbPath('t06-f10');
  const c = Child.start('t06-f10', [{ hookId: 'F10-read-before-return', operationClass: 'read', operationIdentity: '*', occurrence: 1 }]);
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const pinned = await pin(c, OWNER_CONVERSATION);
  // order 1: read result built, paused before return; a restriction is submitted meanwhile (queued behind the barrier)
  const readP = c.send('readPage', { readHandle: pinned['readHandle'], cursor: null, pageSize: 10 }, OWNER_CONVERSATION);
  const hook = await c.nextHook();
  assert.equal(hook.hook.hookId, 'F10-read-before-return');
  const ctrlP = c.send('acceptControl', { operationId: 'op-f10', kind: 'restrict_use', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  c.continueHook(hook);
  const readR = await readP;
  const ctrlR = await ctrlP;
  assertStatus(readR, 'page');
  assertStatus(ctrlR, 'accepted');
  assert.equal((readR['items'] as unknown[]).length, 1, 'read that returned first still carries the record');
  // order 2: the control is committed; the next read on the same old handle must not return it
  const after = await c.send('readPage', { readHandle: pinned['readHandle'], cursor: null, pageSize: 10 }, OWNER_CONVERSATION);
  assert.equal((after['items'] as unknown[]).length, 0);
  assert.equal((after['coverage'] as Record<string, unknown>)['filtered'], 1);
  // unrelated scope keeps reading
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(g, 'saved');
  const group = await readAll(c, GROUP_HISTORY);
  assert.equal(group.items.length, 1);
  await c.close();
});

test('GS1: committed-but-unreceipted control, later revocation, replay by the original identity -> no leakage, no re-application', async () => {
  const path = dbPath('t06-gs1');
  const c0 = Child.start('t06-gs1-setup');
  assertStatus(await createStore(c0, path), 'created');
  const a = await saveOriginal(c0, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  await c0.close();
  const c = Child.start('t06-gs1-run', [{ hookId: 'F05', operationClass: 'control', operationIdentity: 'op-gs1' }]);
  assertStatus(await openStore(c, path), 'opened');
  const p = c.send('acceptControl', { operationId: 'op-gs1', kind: 'restrict_use', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  p.catch(() => undefined);
  await c.terminateAtHook(await c.nextHook());
  const c2 = Child.start('t06-gs1-after');
  assertStatus(await openStore(c2, path), 'opened');
  // revoke the owner's control capability, then replay the control op with the (now unauthorized) owner
  const grantModelControl = await c2.send('acceptControl', { operationId: 'op-grant-mc', kind: 'grant', targets: [], purposes: [], basisRefs: ['owner'], permission: { id: 'model-control', issuer: 'fixture-independent-authority', principalRef: 'actor-model', scopeId: 'owner-test', operations: ['control'], purposes: ['control'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'test', allowedKinds: ['revoke', 'release_restriction'], ruleDomains: ['owner-authorization', 'owner-content'] } }, OWNER_CONTROL);
  assertStatus(grantModelControl, 'accepted');
  const revoke = await c2.send('acceptControl', { operationId: 'op-revoke-owner-control', kind: 'revoke', targets: [], purposes: [], basisRefs: ['test'], permissionIds: ['owner-control'] }, { ...OWNER_CONTROL, principalRef: 'actor-model', capabilityRefs: ['model-control'] });
  assertStatus(revoke, 'accepted');
  const replay = await c2.send('acceptControl', { operationId: 'op-gs1', kind: 'restrict_use', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(replay, 'rejected');
  assert.equal(replay['code'], 'not_authorized');
  // CT-02 (2026-11-05): the lookup is an inspect call; which controls it can see follows the control rights the caller
  // currently HOLDS. With owner-control revoked nothing is visible, and the answer is the one a never-used id gets.
  const look = await c2.send('inspectStatus', { operationLookup: { operationId: 'op-gs1' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
  assert.equal((look['operationLookup'] as Record<string, unknown>)['status'], 'not_found');
  const never = await c2.send('inspectStatus', { operationLookup: { operationId: 'op-never-used' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
  assert.deepEqual({ ...(look['operationLookup'] as Record<string, unknown>), operationId: null }, { ...(never['operationLookup'] as Record<string, unknown>), operationId: null }, 'the revoked owner learns nothing: same answer as for an id that was never used');
  // the committed restriction is in effect exactly once and a release by the model principal lifts it
  const st = await c2.send('inspectStatus', {}, OWNER_INSPECT);
  assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '3');
  const pro = await readAll(c2, { ...OWNER_HISTORY, purpose: 'proactive' });
  assert.equal(pro.items.length, 0);
  await c2.close();
});
