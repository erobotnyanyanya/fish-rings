// E-T02 identity and duplicates (+ P05, GS3, M5, EX-KEY-ENCODING, EX-SECOND-WRITER).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, dbPath, openStore, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

test('E-T02: same key same content (concurrent + replay) -> one event; same text different keys -> separate; missing key -> rejected', async () => {
  const path = dbPath('t02-dup');
  const c = Child.start('t02-dup');
  assertStatus(await createStore(c, path), 'created');
  const key = sourceKey({ messageId: uniqueMessageId() });
  // two requests in flight at once with the same key and content
  const [a, b] = await Promise.all([saveOriginal(c, 'short', key), saveOriginal(c, 'short', key)]);
  const statuses = [a['status'], b['status']].sort();
  assert.deepEqual(statuses, ['duplicate', 'saved']);
  assert.equal(a['eventId'], b['eventId']);
  const replay = await saveOriginal(c, 'short', key);
  assertStatus(replay, 'duplicate');
  assert.equal(replay['eventId'], a['eventId']);
  // same text, different source key -> a second, separate original
  const other = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(other, 'saved');
  assert.notEqual(other['eventId'], a['eventId']);
  // no stable key and no local operation id -> rejected, no hash-based dedup
  const noKey = await c.send('appendOriginal', { record: record('short') }, OWNER_ARCHIVE);
  assertStatus(noKey, 'rejected');
  assert.equal(noKey['code'], 'missing_identity');
  const all = await readAll(c, OWNER_HISTORY);
  assert.equal(all.items.length, 2);
  await c.close();
});

test('E-T02/P05/GS3: same key different content -> explicit conflict, original untouched, conflict replay returns the same conflict id, survives rebuild', async () => {
  const path = dbPath('t02-conflict');
  const c = Child.start('t02-conflict-a');
  assertStatus(await createStore(c, path), 'created');
  const key = sourceKey({ messageId: uniqueMessageId() });
  const first = await saveOriginal(c, 'short', key);
  assertStatus(first, 'saved');
  const conflict = await saveOriginal(c, 'later', key);
  assertStatus(conflict, 'conflict');
  assert.equal(conflict['retainedEventId'], first['eventId']);
  assert.equal(conflict['repeated'], false);
  const again = await saveOriginal(c, 'later', key);
  assertStatus(again, 'conflict');
  assert.equal(again['conflictId'], conflict['conflictId']);
  assert.equal(again['repeated'], true);
  // same text but different immutable subjects is also a conflict, not merged by text hash
  const subjConflict = await c.send('appendOriginal', { record: record('short', { subjects: ['actor-model'] }), sourceKey: key }, OWNER_ARCHIVE);
  assertStatus(subjConflict, 'conflict');
  assert.notEqual(subjConflict['conflictId'], conflict['conflictId']);
  // original still reads back with its bytes; the conflict is visible only in the conflicts stream
  const archive = await readAll(c, OWNER_HISTORY);
  assert.equal(archive.items.length, 1);
  assert.equal(archive.items[0]?.['eventId'], first['eventId']);
  const conflicts = await readAll(c, OWNER_HISTORY, { stream: 'conflicts', order: 'logSeq-asc' });
  assert.equal(conflicts.items.length, 2);
  assert.equal(conflicts.items[0]?.['conflictOf'], first['eventId']);
  await c.close();

  // rebuild from authority: identity mapping unchanged, conflicts not promoted
  const c2 = Child.start('t02-conflict-b');
  assertStatus(await openStore(c2, path), 'opened');
  const rebuilt = await c2.send('rebuildDerived', { kinds: 'all' }, OWNER_INSPECT);
  assertStatus(rebuilt, 'rebuilt');
  const dup = await saveOriginal(c2, 'short', key);
  assertStatus(dup, 'duplicate');
  assert.equal(dup['eventId'], first['eventId']);
  const conflictAgain = await saveOriginal(c2, 'later', key);
  assertStatus(conflictAgain, 'conflict');
  assert.equal(conflictAgain['conflictId'], conflict['conflictId']);
  await c2.close();
});

test('E-T02/P05: trusted edit revision and a unique revision event extend a version chain with stable retry identity', async () => {
  const path = dbPath('t02-edit');
  const c = Child.start('t02-edit');
  assertStatus(await createStore(c, path), 'created');
  const base = sourceKey({ messageId: uniqueMessageId() });
  const v0 = await saveOriginal(c, 'short', base);
  assertStatus(v0, 'saved');
  // platform-provided edit revision: a distinct key, linked by revision_of
  const v1 = await c.send('appendOriginal', { record: record('later', { kind: 'original' }), sourceKey: { ...base, editRevision: '2' } }, OWNER_ARCHIVE);
  assertStatus(v1, 'saved');
  assert.notEqual(v1['eventId'], v0['eventId']);
  const link = await c.send('appendOriginal', { record: record('later', { kind: 'relation', relation: { relationType: 'revision_of', targets: [{ eventId: v0['eventId'] }], resolution: 'resolved', basisRefs: ['platform-edit'], supersedes: [] } }), sourceKey: { ...base, editRevision: '2', eventKind: 'edit_link' } }, { ...OWNER_ARCHIVE, purpose: 'interpretation', capabilityRefs: ['owner-append'] });
  assertStatus(link, 'saved');
  const retry = await c.send('appendOriginal', { record: record('later'), sourceKey: { ...base, editRevision: '2' } }, OWNER_ARCHIVE);
  assertStatus(retry, 'duplicate');
  assert.equal(retry['eventId'], v1['eventId']);
  // no version but a unique trusted revision event (its own stable identity) -> new record + revision_of
  const rev = await c.send('appendOriginal', { record: record('frequency'), sourceKey: sourceKey({ messageId: uniqueMessageId(), eventKind: 'message_edit' }) }, OWNER_ARCHIVE);
  assertStatus(rev, 'saved');
  const revLink = await c.send('appendOriginal', { record: record('frequency', { kind: 'relation', relation: { relationType: 'revision_of', targets: [{ eventId: v1['eventId'] }], resolution: 'resolved', basisRefs: ['trusted-edit-event'], supersedes: [] } }), localOperationId: 'rev-link-1' }, { ...OWNER_ARCHIVE, purpose: 'interpretation', capabilityRefs: ['owner-append'] });
  assertStatus(revLink, 'saved');
  // neither has: same key different text stays a conflict (tested above); all originals retained
  const all = await readAll(c, OWNER_HISTORY);
  assert.equal(all.items.filter((i) => i['kind'] === 'original').length, 3);
  assert.equal(all.items.length, 5, 'the archive stream lists the two revision relations as well (decision D6)');
  await c.close();
});

test('M5: two installations observing the same platform message are two records, each with its own duplicate identity', async () => {
  const path = dbPath('t02-install');
  const c = Child.start('t02-install');
  assertStatus(await createStore(c, path), 'created');
  const mid = uniqueMessageId();
  const a = await saveOriginal(c, 'mixed', sourceKey({ installation: 'install-A', messageId: mid }));
  const b = await saveOriginal(c, 'mixed', sourceKey({ installation: 'install-B', messageId: mid }));
  assertStatus(a, 'saved');
  assertStatus(b, 'saved');
  assert.notEqual(a['eventId'], b['eventId']);
  const a2 = await saveOriginal(c, 'mixed', sourceKey({ installation: 'install-A', messageId: mid }));
  const b2 = await saveOriginal(c, 'mixed', sourceKey({ installation: 'install-B', messageId: mid }));
  assertStatus(a2, 'duplicate');
  assertStatus(b2, 'duplicate');
  assert.equal(a2['eventId'], a['eventId']);
  assert.equal(b2['eventId'], b['eventId']);
  // unknown installation (not bound) is rejected uniformly, no shared id invented
  const unbound = await saveOriginal(c, 'mixed', sourceKey({ installation: 'install-C', messageId: mid }));
  assertStatus(unbound, 'rejected');
  assert.equal(unbound['code'], 'not_authorized');
  const all = await readAll(c, OWNER_HISTORY);
  assert.equal(all.items.length, 2);
  assert.deepEqual(all.items.map((i) => (i['sourceKey'] as Record<string, unknown>)['installation']).sort(), ['install-A', 'install-B']);
  await c.close();
});

test('EX-KEY-ENCODING: tuples containing separators do not collide', async () => {
  const path = dbPath('t02-encoding');
  const c = Child.start('t02-encoding');
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ eventKind: 'a|b', messageId: 'c' }));
  const b = await saveOriginal(c, 'short', sourceKey({ eventKind: 'a', messageId: 'b|c' }));
  assertStatus(a, 'saved');
  assertStatus(b, 'saved');
  assert.notEqual(a['eventId'], b['eventId']);
  const c1 = await saveOriginal(c, 'short', sourceKey({ eventKind: 'a:b', messageId: 'c"d' }));
  const c2 = await saveOriginal(c, 'short', sourceKey({ eventKind: 'a', messageId: 'b:c"d' }));
  assertStatus(c1, 'saved');
  assertStatus(c2, 'saved');
  assert.notEqual(c1['eventId'], c2['eventId']);
  await c.close();
});

test('EX-SECOND-WRITER: a second coordinator on the same database is rejected while the first is alive', async () => {
  const path = dbPath('t02-second-writer');
  const c = Child.start('t02-second-writer-a');
  assertStatus(await createStore(c, path), 'created');
  const c2 = Child.start('t02-second-writer-b');
  const second = await openStore(c2, path);
  assertStatus(second, 'error');
  assert.equal(second['code'], 'second_writer_rejected');
  await c2.close();
  await c.close();
  // after a clean close the next coordinator may open
  const c3 = Child.start('t02-second-writer-c');
  assertStatus(await openStore(c3, path), 'opened');
  await c3.close();
});
