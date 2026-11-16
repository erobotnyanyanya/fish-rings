// E-T01 complete retention and readability (+ EX-ID19, P01 partial, media manifest). Real SQLite, restart, no sleep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Child, FIXTURE, OWNER_ARCHIVE, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, dbPath, openStore, payloadMeta, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

test('E-T01: every fixture payload is saved byte-exact, survives restart, reads back by id and by page', async () => {
  const path = dbPath('t01-retention');
  const c = Child.start('t01-retention-a');
  assertStatus(await createStore(c, path), 'created');
  const names = ['short', 'mixed', 'feedback', 'later', 'frequency', 'disagreement', 'bytes', 'owner-sentinel', 'long'];
  const saved = new Map<string, { eventId: string; logSeq: string }>();
  for (const name of names) {
    const r = await saveOriginal(c, name, sourceKey({ messageId: uniqueMessageId() }));
    assertStatus(r, 'saved', name);
    saved.set(name, { eventId: r['eventId'] as string, logSeq: r['logSeq'] as string });
  }
  // partner-generated vs partner-sent are two different records (different event kinds), neither implies delivery
  const gen = await c.send('appendOriginal', { record: record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'] }), sourceKey: sourceKey({ eventKind: 'partner_generated', messageId: 'gen-1' }) }, OWNER_ARCHIVE);
  const sent = await c.send('appendOriginal', { record: record('later', { writer: 'actor-model', speaker: 'actor-model', subjects: ['actor-owner'] }), sourceKey: sourceKey({ eventKind: 'partner_sent', messageId: 'gen-1' }) }, OWNER_ARCHIVE);
  assertStatus(gen, 'saved');
  assertStatus(sent, 'saved');
  assert.notEqual(gen['eventId'], sent['eventId']);
  // media manifest: missing media is saved as a manifest fact, never as "bytes saved"
  const media = await c.send('appendOriginal', { record: record('short', { media: FIXTURE.media }), sourceKey: sourceKey({ messageId: uniqueMessageId(), eventKind: 'media_message' }) }, OWNER_ARCHIVE);
  assertStatus(media, 'saved');
  assertStatus(await c.close(), 'closed');

  const c2 = Child.start('t01-retention-b');
  const opened = await openStore(c2, path);
  assertStatus(opened, 'opened');
  const storeStatus = opened['storeStatus'] as Record<string, unknown>;
  assert.equal(storeStatus['status'], 'READY');
  assert.equal(storeStatus['previousCloseClean'], true);
  const all = await readAll(c2, OWNER_HISTORY, { stream: 'archive', order: 'logSeq-asc' }, 4);
  assert.equal(all.items.length, names.length + 3);
  for (const name of names) {
    const meta = payloadMeta(name);
    const item = all.items.find((i) => i['eventId'] === saved.get(name)?.eventId);
    assert.ok(item, 'item ' + name);
    const p = item['payload'] as { encoding: string; bytesBase64: string };
    assert.equal(p.bytesBase64, meta.bytesBase64, 'bytes ' + name);
    assert.equal(item['payloadLength'], meta.byteLength);
    assert.equal(item['payloadSha256'], meta.sha256);
    assert.equal(createHash('sha256').update(Buffer.from(p.bytesBase64, 'base64')).digest('hex'), meta.sha256);
    assert.equal(item['logSeq'], saved.get(name)?.logSeq);
    assert.equal(item['displayTime'], 'fixture-display-time 10:00');
  }
  // readById returns the same bytes and the handle-fixed boundary
  const pinned = all.pinned;
  const byId = await c2.send('readById', { readHandle: pinned['readHandle'], eventId: saved.get('long')?.eventId }, OWNER_HISTORY);
  assertStatus(byId, 'record');
  assert.equal((byId['payload'] as { bytesBase64: string }).bytesBase64, payloadMeta('long').bytesBase64);
  const mediaItem = all.items.find((i) => i['eventId'] === media['eventId']);
  assert.deepEqual(mediaItem?.['media'], FIXTURE.media);
  // pages in committed order, logSeq strictly increasing, no page is a permanent cap
  const seqs = all.items.map((i) => Number(i['logSeq']));
  assert.deepEqual([...seqs].sort((a, b) => a - b), seqs);
  assert.ok(all.pages.length >= 3, 'multiple pages');
  const st = await c2.send('inspectStatus', { scopeId: 'owner-test', purpose: 'diagnostic' }, OWNER_INSPECT);
  assertStatus(st, 'status');
  assert.equal((st['store'] as Record<string, unknown>)['status'], 'READY');
  await c2.close();
});

test('EX-ID19: a 19-digit platform id stays a string and is part of the identity', async () => {
  const path = dbPath('t01-id19');
  const c = Child.start('t01-id19');
  assertStatus(await createStore(c, path), 'created');
  const id = '1234567890123456789';
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: id }));
  assertStatus(a, 'saved');
  const b = await saveOriginal(c, 'short', sourceKey({ messageId: '1234567890123456788' }));
  assertStatus(b, 'saved');
  assert.notEqual(a['eventId'], b['eventId']);
  const numeric = await c.send('appendOriginal', { record: record('short'), sourceKey: { ...sourceKey(), messageId: 1234567890123456789 } }, OWNER_ARCHIVE);
  assertStatus(numeric, 'rejected');
  assert.equal(numeric['code'], 'invalid_source_key');
  const all = await readAll(c, OWNER_HISTORY);
  const item = all.items.find((i) => i['eventId'] === a['eventId']);
  assert.equal((item?.['sourceKey'] as Record<string, unknown>)['messageId'], id);
  await c.close();
});

test('E-T01: unknown extension types are saved verbatim and never executed; observations do not move controlHead', async () => {
  const path = dbPath('t01-extension');
  const c = Child.start('t01-extension');
  assertStatus(await createStore(c, path), 'created');
  const ext = await c.send('appendOriginal', { record: record('short', { kind: 'extension', extension: { extensionType: 'future-type-x', version: 7, control: { kind: 'grant' } } }), localOperationId: 'ext-1' }, OWNER_ARCHIVE);
  assertStatus(ext, 'saved');
  const before = await c.send('inspectStatus', {}, OWNER_INSPECT);
  const obs = await c.send('appendOriginal', { record: record('short', { kind: 'observation', formation: { mode: 'component_observation', basisRefs: [], unknownDimensions: [] } }), localOperationId: 'obs-1' }, OWNER_ARCHIVE);
  assertStatus(obs, 'saved');
  const after = await c.send('inspectStatus', {}, OWNER_INSPECT);
  const heads = (s: Record<string, unknown>): Record<string, string> => ((s['store'] as Record<string, unknown>)['heads'] as Record<string, string>);
  assert.equal(heads(before)['controlHead'], '0');
  assert.equal(heads(after)['controlHead'], '0');
  assert.equal(heads(after)['logHead'], '2');
  const all = await readAll(c, OWNER_HISTORY);
  const item = all.items.find((i) => i['eventId'] === ext['eventId']);
  assert.deepEqual(item?.['extension'], { extensionType: 'future-type-x', version: 7, control: { kind: 'grant' } });
  // the embedded "control" inside the extension payload granted nothing: unknown principal still rejected
  const probe = await c.send('pinRead', { scopeId: 'owner-test', purpose: 'history', query: { stream: 'archive', order: 'logSeq-asc' } }, { ...OWNER_HISTORY, principalRef: 'actor-unknown', capabilityRefs: ['owner-read'] });
  assertStatus(probe, 'rejected');
  await c.close();
});
