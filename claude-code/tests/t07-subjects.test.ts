// E-T07 sources and subjects (+ P01, M3): formation vs content attribution, explanations with their own writer/basis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, MODEL_APPEND, OWNER_APPEND, OWNER_ARCHIVE, OWNER_HISTORY, assertStatus, createStore, dbPath, openStore, payloadMeta, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId, type Result } from './harness.js';

test('P01/M3: one mixed statement stays one original; owner, component and model explanations read back with their own writer, basis and unknown dimensions', async () => {
  const path = dbPath('t07-p01');
  const c = Child.start('t07-p01');
  assertStatus(await createStore(c, path), 'created');
  const mixed = await saveOriginal(c, 'mixed', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { subjects: null });
  assertStatus(mixed, 'saved');
  const explain = (writer: string, mode: string, about: string[], basis: string[], unknown: string[], ctx: Record<string, unknown>, op: string): Promise<Result> =>
    c.send('appendOriginal', { record: record('short', { kind: 'relation', writer, speaker: null, subjects: about, formation: { mode, basisRefs: basis, unknownDimensions: unknown }, relation: { relationType: 'content_attribution', targets: [{ eventId: mixed['eventId'] }], resolution: 'resolved', basisRefs: basis, supersedes: [], chainId: writer === 'actor-model' ? 'chain-model' : 'chain-' + writer } }), localOperationId: op }, ctx);
  const ownerExpl = await explain('actor-owner', 'statement', ['actor-owner'], ['owner-interface-selection'], [], OWNER_APPEND, 'expl-owner');
  const componentExpl = await explain('fixture-component', 'component_observation', ['her'], ['component-rule-v1'], ['speaker-mood'], { ...OWNER_APPEND, principalRef: 'actor-owner' }, 'expl-component');
  const modelExpl = await explain('actor-model', 'model_inference', ['her'], ['model-guess'], ['certainty'], MODEL_APPEND, 'expl-model');
  assertStatus(ownerExpl, 'saved');
  assertStatus(componentExpl, 'saved');
  assertStatus(modelExpl, 'saved');
  const archive = await readAll(c, OWNER_HISTORY);
  assert.equal(archive.items.filter((i) => i['kind'] === 'original').length, 1, 'one original; the three explanations are listed as relations of the same stream (decision D6)');
  assert.equal(archive.items.length, 4);
  const orig = archive.items.find((i) => i['kind'] === 'original') as Record<string, unknown>;
  assert.equal((orig['payload'] as { bytesBase64: string }).bytesBase64, payloadMeta('mixed').bytesBase64);
  assert.equal(orig['subjects'], null, 'unknown subjects stay null, not an empty set');
  assert.equal((orig['formation'] as Record<string, unknown>)['mode'], 'statement');
  const rels = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  assert.equal(rels.items.length, 3);
  const byWriter = new Map(rels.items.map((r) => [r['writer'], r]));
  assert.deepEqual((byWriter.get('actor-owner')?.['formation'] as Record<string, unknown>)['basisRefs'], ['owner-interface-selection']);
  assert.deepEqual((byWriter.get('fixture-component')?.['formation'] as Record<string, unknown>)['unknownDimensions'], ['speaker-mood']);
  assert.equal((byWriter.get('actor-model')?.['formation'] as Record<string, unknown>)['mode'], 'model_inference');
  assert.equal((byWriter.get('actor-model')?.['relationState'] as Record<string, unknown>)['state'], 'coexisting');
  // readById returns the original plus its relations page; none of them changed the original
  const pinned = await pin(c, OWNER_HISTORY);
  const byId = await c.send('readById', { readHandle: pinned['readHandle'], eventId: mixed['eventId'] }, OWNER_HISTORY);
  assertStatus(byId, 'record');
  assert.equal(((byId['relations'] as Record<string, unknown>)['items'] as unknown[]).length, 3);
  await c.close();
});

test('E-T07: "我难过" / "她难过" / partner judgment: writer, speaker, subjects and formation never mix; unknown stays unknown after restart', async () => {
  const path = dbPath('t07-subjects');
  const c = Child.start('t07-subjects');
  assertStatus(await createStore(c, path), 'created');
  const me = await saveOriginal(c, 'disagreement', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { subjects: ['actor-owner'] });
  const her = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { subjects: ['her'] });
  const partner = await c.send('appendOriginal', { record: record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'], formation: { mode: 'model_inference', basisRefs: [], unknownDimensions: ['evidence'] } }), sourceKey: sourceKey({ eventKind: 'partner_sent', messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  const unknownSubject = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { speaker: null, subjects: null, formation: { mode: 'unknown', basisRefs: [], unknownDimensions: ['speaker', 'subjects'] } });
  for (const r of [me, her, partner, unknownSubject]) assertStatus(r, 'saved');
  await c.close();
  const c2 = Child.start('t07-subjects-after');
  assertStatus(await openStore(c2, path), 'opened');
  const all = await readAll(c2, OWNER_HISTORY);
  const get = (id: unknown): Record<string, unknown> => all.items.find((i) => i['eventId'] === id) as Record<string, unknown>;
  assert.deepEqual(get(me['eventId'])['subjects'], ['actor-owner']);
  assert.deepEqual(get(her['eventId'])['subjects'], ['her']);
  assert.equal(get(her['eventId'])['speaker'], 'actor-owner');
  assert.equal(get(partner['eventId'])['writer'], 'actor-model');
  assert.equal((get(partner['eventId'])['formation'] as Record<string, unknown>)['mode'], 'model_inference', 'partner judgment about the owner is inference, not an owner statement');
  assert.equal(get(unknownSubject['eventId'])['speaker'], null);
  assert.equal(get(unknownSubject['eventId'])['subjects'], null);
  // an inference added later about "me" is a separate relation; the original text is untouched
  const inference = await c2.send('appendOriginal', { record: record('later', { kind: 'relation', writer: 'actor-model', speaker: null, subjects: ['actor-owner'], formation: { mode: 'model_inference', basisRefs: ['pattern'], unknownDimensions: [] }, relation: { relationType: 'interpretation', targets: [{ eventId: me['eventId'] }], resolution: 'resolved', basisRefs: ['pattern'], supersedes: [], chainId: 'chain-model' } }), localOperationId: 'inf-1' }, MODEL_APPEND);
  assertStatus(inference, 'saved');
  const again = await readAll(c2, OWNER_HISTORY);
  assert.equal((get(me['eventId'])['payload'] as { bytesBase64: string }).bytesBase64, (again.items.find((i) => i['eventId'] === me['eventId'])?.['payload'] as { bytesBase64: string }).bytesBase64);
  // formation with an unsupported mode or a payload with wrong encoding is rejected explicitly
  const badMode = await c2.send('appendOriginal', { record: record('short', { formation: { mode: 'certainly_true', basisRefs: [], unknownDimensions: [] } }), sourceKey: sourceKey({ messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  assertStatus(badMode, 'rejected');
  assert.equal(badMode['code'], 'invalid_formation');
  const badEnc = await c2.send('appendOriginal', { record: record('short', { payload: { encoding: 'latin1', bytesBase64: 'AA==' } }), sourceKey: sourceKey({ messageId: uniqueMessageId() }) }, OWNER_ARCHIVE);
  assertStatus(badEnc, 'rejected');
  assert.equal(badEnc['code'], 'invalid_payload');
  await c2.close();
});
