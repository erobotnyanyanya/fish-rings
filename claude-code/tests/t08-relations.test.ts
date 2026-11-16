// E-T08 relations, feedback and versions (+ P02, M4, EX-RELATION-PAGES, behavior policy refs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_KEY, MODEL_APPEND, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, assertStatus, createStore, dbPath, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

function rel(targetIds: string[], o: { writer?: string; type?: string; resolution?: 'resolved' | 'unresolved'; supersedes?: string[]; chainId?: string; anchorOnly?: boolean; policy?: string } = {}): Record<string, unknown> {
  const targets = o.anchorOnly === true ? [{ anchor: 'unlocated-feedback' }] : targetIds.map((eventId) => ({ eventId }));
  return record('feedback', {
    kind: 'relation',
    writer: o.writer ?? 'actor-owner',
    speaker: null,
    subjects: ['actor-owner'],
    formation: { mode: o.writer === 'actor-model' ? 'model_inference' : 'statement', basisRefs: [], unknownDimensions: [] },
    relation: { relationType: o.type ?? 'feedback_on', targets, resolution: o.resolution ?? 'resolved', basisRefs: ['fixture'], supersedes: o.supersedes ?? [], chainId: o.chainId ?? (o.writer === 'actor-model' ? 'chain-model' : 'chain-owner') },
    ...(o.policy !== undefined ? { behaviorPolicyRef: o.policy } : {}),
  });
}

test('P02/E-T08: feedback over two responses, unlocated feedback, owner link vs model guess coexist; old handle does not see new relations', async () => {
  const path = dbPath('t08-p02');
  const c = Child.start('t08-p02');
  assertStatus(await createStore(c, path), 'created');
  const r1 = await c.send('appendOriginal', { record: record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'] }), sourceKey: sourceKey({ eventKind: 'partner_sent', messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  const r2 = await c.send('appendOriginal', { record: record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'] }), sourceKey: sourceKey({ eventKind: 'partner_sent', messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  const feedback = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const h0 = await pin(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  // unlocated at first: unresolved with no event target
  const unlocated = await c.send('appendOriginal', { record: rel([], { anchorOnly: true, resolution: 'unresolved' }), localOperationId: 'fb-unlocated' }, OWNER_APPEND);
  assertStatus(unlocated, 'saved');
  // the owner later links the feedback to both responses (multi-valued), then the model guesses differently
  const ownerLink = await c.send('appendOriginal', { record: rel([r1['eventId'] as string, r2['eventId'] as string]), localOperationId: 'fb-owner-link' }, OWNER_APPEND);
  assertStatus(ownerLink, 'saved');
  const modelGuess = await c.send('appendOriginal', { record: rel([r2['eventId'] as string], { writer: 'actor-model' }), localOperationId: 'fb-model-guess' }, MODEL_APPEND);
  assertStatus(modelGuess, 'saved');
  const dup = await c.send('appendOriginal', { record: rel([r1['eventId'] as string, r2['eventId'] as string]), localOperationId: 'fb-owner-link' }, OWNER_APPEND);
  assertStatus(dup, 'duplicate');
  assert.equal(dup['eventId'], ownerLink['eventId']);
  // H0 sees none of the new relations; a fresh handle sees all three, model guess does not replace the owner link
  const old = await c.send('readPage', { readHandle: h0['readHandle'], cursor: null, pageSize: 10 }, OWNER_HISTORY);
  assert.equal((old['items'] as unknown[]).length, 0);
  const fresh = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  assert.equal(fresh.items.length, 3);
  const states = Object.fromEntries(fresh.items.map((i) => [i['eventId'], (i['relationState'] as Record<string, unknown>)['state']]));
  assert.equal(states[unlocated['eventId'] as string], 'unresolved');
  assert.equal(states[ownerLink['eventId'] as string], 'coexisting');
  assert.equal(states[modelGuess['eventId'] as string], 'coexisting');
  assert.equal(feedback['status'], 'saved');
  // a relation referencing a record in the other scope is rejected uniformly and never saved
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  const cross = await c.send('appendOriginal', { record: rel([g['eventId'] as string]), localOperationId: 'fb-cross' }, OWNER_APPEND);
  const ghost = await c.send('appendOriginal', { record: rel(['evt-ghost']), localOperationId: 'fb-ghost' }, OWNER_APPEND);
  assertStatus(cross, 'rejected');
  assert.deepEqual({ ...cross }, { ...ghost });
  await c.close();
});

test('M4/T2b-4: replacement needs the chain capability; author identity alone never replaces; history is kept', async () => {
  const path = dbPath('t08-m4');
  const c = Child.start('t08-m4');
  assertStatus(await createStore(c, path), 'created');
  const target = await saveOriginal(c, 'mixed', sourceKey({ messageId: uniqueMessageId() }));
  const modelR1 = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { writer: 'actor-model', type: 'interpretation' }), localOperationId: 'm-r1' }, MODEL_APPEND);
  const ownerR1 = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { type: 'interpretation' }), localOperationId: 'o-r1' }, OWNER_APPEND);
  assertStatus(modelR1, 'saved');
  assertStatus(ownerR1, 'saved');
  // model with only append capability cannot replace its own chain; with model-replace-own it can
  const noCap = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { writer: 'actor-model', type: 'interpretation', supersedes: [modelR1['eventId'] as string] }), localOperationId: 'm-r2' }, MODEL_APPEND);
  assertStatus(noCap, 'rejected');
  const withCap = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { writer: 'actor-model', type: 'interpretation', supersedes: [modelR1['eventId'] as string] }), localOperationId: 'm-r2' }, { ...MODEL_APPEND, capabilityRefs: ['model-append', 'model-replace-own'] });
  assertStatus(withCap, 'saved');
  // model may never replace the owner's explicit chain, even with its chain capability
  const modelVsOwner = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { writer: 'actor-model', type: 'interpretation', supersedes: [ownerR1['eventId'] as string] }), localOperationId: 'm-r3' }, { ...MODEL_APPEND, capabilityRefs: ['model-append', 'model-replace-own'] });
  assertStatus(modelVsOwner, 'rejected');
  // owner may replace the model chain only with the explicit owner-replace-model capability
  const ownerNo = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { type: 'interpretation', supersedes: [withCap['eventId'] as string] }), localOperationId: 'o-r2' }, OWNER_APPEND);
  assertStatus(ownerNo, 'rejected');
  const ownerYes = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { type: 'interpretation', supersedes: [withCap['eventId'] as string] }), localOperationId: 'o-r2' }, { ...OWNER_APPEND, capabilityRefs: ['owner-append', 'owner-replace-model'] });
  assertStatus(ownerYes, 'saved');
  const rels = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  const state = (id: unknown): Record<string, unknown> => rels.items.find((i) => i['eventId'] === id)?.['relationState'] as Record<string, unknown>;
  assert.equal(state(modelR1['eventId'])['state'], 'superseded');
  assert.deepEqual(state(modelR1['eventId'])['supersededBy'], [withCap['eventId']]);
  assert.equal(state(withCap['eventId'])['state'], 'superseded');
  assert.equal(state(ownerR1['eventId'])['state'], 'coexisting');
  assert.equal(rels.items.length, 4, 'history kept');
  // relations never move controlHead
  const st = await c.send('inspectStatus', {}, { ...OWNER_HISTORY, purpose: 'diagnostic', capabilityRefs: ['owner-inspect'] });
  assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0');
  await c.close();
});

test('EX-RELATION-PAGES: relations spread over several pages, boundary fixed per handle, latest control still applies', async () => {
  const path = dbPath('t08-pages');
  const c = Child.start('t08-pages');
  assertStatus(await createStore(c, path), 'created');
  const target = await saveOriginal(c, 'mixed', sourceKey({ messageId: uniqueMessageId() }));
  const ids: string[] = [];
  for (let i = 0; i < 25; i++) {
    const r = await c.send('appendOriginal', { record: rel([target['eventId'] as string], { type: 'interpretation' }), localOperationId: 'rel-' + String(i) }, OWNER_APPEND);
    assertStatus(r, 'saved');
    ids.push(r['eventId'] as string);
  }
  const pinned = await pin(c, OWNER_HISTORY);
  const first = await c.send('readById', { readHandle: pinned['readHandle'], eventId: target['eventId'], pageSize: 10 }, OWNER_HISTORY);
  assertStatus(first, 'record');
  const relPage = first['relations'] as Record<string, unknown>;
  assert.equal((relPage['items'] as unknown[]).length, 10);
  assert.equal(relPage['done'], false);
  const collected = [...(relPage['items'] as Record<string, unknown>[]).map((i) => i['eventId'])];
  let cursor = relPage['nextCursor'];
  while (cursor !== null) {
    const next = await c.send('readById', { readHandle: pinned['readHandle'], eventId: target['eventId'], pageSize: 10, relationCursor: cursor }, OWNER_HISTORY);
    const p = next['relations'] as Record<string, unknown>;
    collected.push(...(p['items'] as Record<string, unknown>[]).map((i) => i['eventId']));
    cursor = p['done'] === true ? null : p['nextCursor'];
  }
  assert.deepEqual(collected, ids);
  // a restriction on the target applies to the old handle immediately
  const restrict = await c.send('acceptControl', { operationId: 'op-hide', kind: 'restrict_use', targets: [{ type: 'record', id: target['eventId'] }], purposes: ['history'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(restrict, 'accepted');
  const after = await c.send('readById', { readHandle: pinned['readHandle'], eventId: target['eventId'], pageSize: 10 }, OWNER_HISTORY);
  assertStatus(after, 'restricted');
  const relsAfter = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc', targetIds: [target['eventId'] as string] });
  assert.equal(relsAfter.items.length, 0, 'relations to a restricted target are not listed');
  await c.close();
});

test('E-T08: behavior policy references must exist; silence creates nothing; timeout observation is an observation', async () => {
  const path = dbPath('t08-policy');
  const c = Child.start('t08-policy');
  assertStatus(await createStore(c, path), 'created');
  const ok = await c.send('appendOriginal', { record: record('later', { kind: 'observation', writer: 'actor-model', speaker: null, subjects: null, formation: { mode: 'component_observation', basisRefs: [], unknownDimensions: [] }, behaviorPolicyRef: 'behavior-fixture-v1', extension: { observationType: 'timeout_observed' } }), localOperationId: 'obs-timeout' }, OWNER_ARCHIVE);
  assertStatus(ok, 'saved');
  const missing = await c.send('appendOriginal', { record: record('later', { kind: 'observation', behaviorPolicyRef: 'behavior-fixture-v9' }), localOperationId: 'obs-bad' }, OWNER_ARCHIVE);
  assertStatus(missing, 'rejected');
  assert.equal(missing['code'], 'unknown_behavior_policy');
  const all = await readAll(c, OWNER_HISTORY);
  assert.equal(all.items.length, 1);
  assert.equal(all.items[0]?.['behaviorPolicyRef'], 'behavior-fixture-v1');
  await c.close();
});
