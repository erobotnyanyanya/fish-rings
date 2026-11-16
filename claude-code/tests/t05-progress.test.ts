// E-T05 ordinary progress vs effective controls (+ P03 ordinary feedback, P06 silence/timeout).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, FIXTURE, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, OWNER_PROACTIVE, assertStatus, createStore, dbPath, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

async function controlHead(c: Child): Promise<string> {
  const st = await c.send('inspectStatus', {}, OWNER_INSPECT);
  return ((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
}

test('E-T05/P03/P06: drafts, estimates, transport-unknown, timeout observations, "现在好了", "少问点嗓子" persist without moving controlHead or invalidating reads', async () => {
  const path = dbPath('t05-progress');
  const c = Child.start('t05-progress');
  assertStatus(await createStore(c, path), 'created');
  const base = await saveOriginal(c, 'mixed', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(base, 'saved');
  for (const kind of FIXTURE.normalObservations ?? ['draft', 'usage_estimate', 'transport_unknown', 'timeout_observed']) {
    const r = await c.send('appendOriginal', { record: record('short', { kind: 'observation', writer: 'actor-model', speaker: null, subjects: null, formation: { mode: 'component_observation', basisRefs: [], unknownDimensions: ['delivery'] }, extension: { observationType: kind } }), localOperationId: 'obs-' + kind }, OWNER_ARCHIVE);
    assertStatus(r, 'saved', kind);
  }
  const later = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  const freq = await saveOriginal(c, 'frequency', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(later, 'saved');
  assertStatus(freq, 'saved');
  assert.equal(await controlHead(c), '0');
  const read = await readAll(c, OWNER_HISTORY);
  assert.equal(read.items.length, 7);
  assert.equal((read.items[0]?.['effective'] as Record<string, unknown>)['restrictedPurposes'] !== undefined, true);
  // silence produced nothing: no record exists that nobody wrote
  assert.ok(read.items.every((i) => i['writer'] !== undefined));
  await c.close();
});

test('E-T05: a real hold / restriction projects only onto its target; the other scope keeps working; pending stays pending', async () => {
  const path = dbPath('t05-control');
  const c = Child.start('t05-control');
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const b = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(g, 'saved');
  const hold = await c.send('acceptControl', { operationId: 'op-hold', kind: 'hold', targets: [{ type: 'record', id: a['eventId'] }], purposes: [], basisRefs: ['owner-doubt'], holdReason: 'to-verify' }, OWNER_CONTROL);
  assertStatus(hold, 'accepted');
  const restrict = await c.send('acceptControl', { operationId: 'op-restrict', kind: 'restrict_use', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['proactive'], basisRefs: ['owner-explicit'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(restrict, 'accepted');
  assert.equal(await controlHead(c), '2');
  const hist = await readAll(c, OWNER_HISTORY);
  assert.equal(hist.items.length, 2);
  const held = hist.items.find((i) => i['eventId'] === a['eventId']);
  assert.equal((held?.['effective'] as Record<string, unknown>)['held'], true);
  assert.deepEqual((held?.['effective'] as Record<string, unknown>)['restrictedPurposes'], ['proactive']);
  const pro = await readAll(c, OWNER_PROACTIVE);
  assert.deepEqual(pro.items.map((i) => i['eventId']), [b['eventId']]);
  assert.equal((pro.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 1);
  const group = await readAll(c, GROUP_HISTORY);
  assert.deepEqual(group.items.map((i) => i['eventId']), [g['eventId']]);
  // resolving the hold needs the referenced control and a basis; afterwards the marker is gone, restriction unchanged
  const resolve = await c.send('acceptControl', { operationId: 'op-resolve', kind: 'resolve_hold', targets: [], purposes: [], basisRefs: ['verified-by-owner'], referencedControlIds: [hold['controlId']] }, OWNER_CONTROL);
  assertStatus(resolve, 'accepted');
  const hist2 = await readAll(c, OWNER_HISTORY);
  assert.equal((hist2.items.find((i) => i['eventId'] === a['eventId'])?.['effective'] as Record<string, unknown>)['held'], false);
  const pro2 = await readAll(c, OWNER_PROACTIVE);
  assert.equal(pro2.items.length, 1);
  await c.close();
});
