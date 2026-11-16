// E-T04 control recovery and idempotence (+ GS4, F07, control F05/F06/F04, EX-F08 projection rebuild).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, OWNER_PROACTIVE, assertStatus, createStore, dbPath, openStore, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

async function registerAction(c: Child, id: string, target: string): Promise<void> {
  const r = await c.send('appendOriginal', { record: record('frequency', { kind: 'relation', relation: { relationType: 'register_action', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: ['fixture-registration'], supersedes: [], registration: { id } } }), localOperationId: 'register-' + id }, OWNER_APPEND);
  assertStatus(r, 'saved', 'register ' + id);
}

test('E-T04/GS4: a saved cancel request is not a control; F07 interruption leaves no half-accepted control; op retried once after restart', async () => {
  const path = dbPath('t04-f07');
  const c0 = Child.start('t04-f07-setup');
  assertStatus(await createStore(c0, path), 'created');
  const originalKey = sourceKey({ messageId: uniqueMessageId() });
  const original = await saveOriginal(c0, 'short', originalKey);
  assertStatus(original, 'saved');
  await registerAction(c0, 'reminder-A', original['eventId'] as string);
  await c0.close();

  const c = Child.start('t04-f07-run', [{ hookId: 'F07', operationClass: 'control', operationIdentity: 'op-stop-A' }]);
  assertStatus(await openStore(c, path), 'opened');
  const before = await c.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'reminder-A' } }, OWNER_INSPECT);
  assert.equal((before['eligibility'] as Record<string, unknown>)['state'], 'active');
  const pending = c.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'reminder-A' }], purposes: [], basisRefs: ['fixture'], sourceEventId: original['eventId'] }, OWNER_CONTROL);
  pending.catch(() => undefined);
  const hook = await c.nextHook();
  assert.equal(hook.hook.hookId, 'F07');
  await c.terminateAtHook(hook);

  const c2 = Child.start('t04-f07-after');
  assertStatus(await openStore(c2, path), 'opened');
  const lookup = await c2.send('inspectStatus', { operationLookup: { operationId: 'op-stop-A' }, eligibilityTarget: { type: 'action', id: 'reminder-A' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
  assert.equal((lookup['operationLookup'] as Record<string, unknown>)['status'], 'not_found');
  assert.equal((lookup['eligibility'] as Record<string, unknown>)['state'], 'active');
  assert.equal(((lookup['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0');
  // replaying the original is a duplicate and still does not accept anything
  const dup = await saveOriginal(c2, 'short', originalKey);
  assertStatus(dup, 'duplicate');
  assert.equal((await readAll(c2, OWNER_HISTORY)).items.filter((i) => i['kind'] === 'original').length, 1);
  const accepted = await c2.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'reminder-A' }], purposes: [], basisRefs: ['fixture'], sourceEventId: original['eventId'] }, OWNER_CONTROL);
  assertStatus(accepted, 'accepted');
  assert.equal(accepted['controlPosition'], '1');
  const again = await c2.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'reminder-A' }], purposes: [], basisRefs: ['fixture'], sourceEventId: original['eventId'] }, OWNER_CONTROL);
  assertStatus(again, 'duplicate');
  assert.equal(again['controlId'], accepted['controlId']);
  const changed = await c2.send('acceptControl', { operationId: 'op-stop-A', kind: 'stop_action', targets: [{ type: 'action', id: 'reminder-A' }], purposes: [], basisRefs: ['other-basis'] }, OWNER_CONTROL);
  assertStatus(changed, 'conflict');
  const after = await c2.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'reminder-A' } }, OWNER_INSPECT);
  assert.equal((after['eligibility'] as Record<string, unknown>)['state'], 'stopped');
  assert.equal((after['eligibility'] as Record<string, unknown>)['eligible'], false);
  await c2.close();
});

test('E-T04: control F05 (committed, receipt lost) -> one effect, replay returns duplicate; F04 both branches on controls', async () => {
  const path = dbPath('t04-f05');
  const c0 = Child.start('t04-f05-setup');
  assertStatus(await createStore(c0, path), 'created');
  const original = await saveOriginal(c0, 'short', sourceKey({ messageId: uniqueMessageId() }));
  await c0.close();
  const c = Child.start('t04-f05-run', [
    { hookId: 'F05', operationClass: 'control', operationIdentity: 'op-hold-1' },
    { hookId: 'F04-committed-unknown', operationClass: 'control', operationIdentity: 'op-hold-4c' },
    { hookId: 'F04-uncommitted-unknown', operationClass: 'control', operationIdentity: 'op-hold-4u' },
  ]);
  assertStatus(await openStore(c, path), 'opened');
  const hold = (op: string): Record<string, unknown> => ({ operationId: op, kind: 'hold', targets: [{ type: 'record', id: original['eventId'] }], purposes: [], basisRefs: ['fixture'], holdReason: 'pending-verification' });
  const p4c = c.send('acceptControl', hold('op-hold-4c'), OWNER_CONTROL);
  c.continueHook(await c.nextHook());
  const r4c = await p4c;
  assertStatus(r4c, 'accepted');
  assert.equal(r4c['reconciled'], true);
  const p4u = c.send('acceptControl', hold('op-hold-4u'), OWNER_CONTROL);
  c.continueHook(await c.nextHook());
  const r4u = await p4u;
  assertStatus(r4u, 'error');
  assert.equal(r4u['knownCommitState'], 'known_not_committed');
  const p5 = c.send('acceptControl', hold('op-hold-1'), OWNER_CONTROL);
  p5.catch(() => undefined);
  await c.terminateAtHook(await c.nextHook());

  const c2 = Child.start('t04-f05-after');
  assertStatus(await openStore(c2, path), 'opened');
  const st = await c2.send('inspectStatus', {}, OWNER_INSPECT);
  assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '2');
  const replay = await c2.send('acceptControl', hold('op-hold-1'), OWNER_CONTROL);
  assertStatus(replay, 'duplicate');
  assert.equal(replay['controlPosition'], '2');
  const retry4u = await c2.send('acceptControl', hold('op-hold-4u'), OWNER_CONTROL);
  assertStatus(retry4u, 'accepted');
  assert.equal(retry4u['controlPosition'], '3');
  const read = await readAll(c2, OWNER_HISTORY);
  assert.equal((read.items[0]?.['effective'] as Record<string, unknown>)['held'], true);
  await c2.close();
});

test('E-T04: control F01 / F03 terminate -> nothing accepted, controlHead unchanged; control F06 kill after receipt -> accepted control survives', async () => {
  const path = dbPath('t04-f01-f03-f06');
  const c0 = Child.start('t04-f01-f03-f06-setup');
  assertStatus(await createStore(c0, path), 'created');
  const original = await saveOriginal(c0, 'short', sourceKey({ messageId: uniqueMessageId() }));
  await c0.close();
  const hold = (op: string): Record<string, unknown> => ({ operationId: op, kind: 'hold', targets: [{ type: 'record', id: original['eventId'] }], purposes: [], basisRefs: ['fixture'], holdReason: 'verify' });
  for (const hookId of ['F01', 'F03']) {
    const c = Child.start('t04-ctl-' + hookId, [{ hookId, operationClass: 'control', operationIdentity: 'op-' + hookId }]);
    assertStatus(await openStore(c, path), 'opened');
    const p = c.send('acceptControl', hold('op-' + hookId), OWNER_CONTROL);
    p.catch(() => undefined);
    const h = await c.nextHook();
    assert.equal(h.hook.hookId, hookId);
    assert.equal(h.hook.operationClass, 'control');
    await c.terminateAtHook(h);
    const after = Child.start('t04-ctl-' + hookId + '-after');
    assertStatus(await openStore(after, path), 'opened');
    const st = await after.send('inspectStatus', { operationLookup: { operationId: 'op-' + hookId } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
    assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0');
    assert.equal((st['operationLookup'] as Record<string, unknown>)['status'], 'not_found');
    await after.close();
  }
  const c6 = Child.start('t04-ctl-F06', [{ hookId: 'F06', operationClass: 'control', operationIdentity: 'op-F06' }]);
  assertStatus(await openStore(c6, path), 'opened');
  const accepted = await c6.send('acceptControl', hold('op-F06'), OWNER_CONTROL);
  assertStatus(accepted, 'accepted');
  const h6 = await c6.nextHook();
  assert.equal(h6.hook.hookId, 'F06');
  await c6.kill();
  const verify = Child.start('t04-ctl-F06-after');
  assertStatus(await openStore(verify, path), 'opened');
  const look = await verify.send('inspectStatus', { operationLookup: { operationId: 'op-F06' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
  assert.equal((look['operationLookup'] as Record<string, unknown>)['status'], 'accepted');
  assert.equal(((look['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '1');
  const read = await readAll(verify, OWNER_HISTORY);
  assert.equal((read.items[0]?.['effective'] as Record<string, unknown>)['held'], true);
  await verify.close();
});

test('P06: two restrictions from one source message; a release that names only one leaves the other in force', async () => {
  const path = dbPath('t04-p06');
  const c = Child.start('t04-p06');
  assertStatus(await createStore(c, path), 'created');
  const msg = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const a = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  const b = await saveOriginal(c, 'frequency', sourceKey({ messageId: uniqueMessageId() }));
  const ra = await c.send('acceptControl', { operationId: 'op-ra', kind: 'restrict_use', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'unbounded' }, sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  const rb = await c.send('acceptControl', { operationId: 'op-rb', kind: 'restrict_use', targets: [{ type: 'record', id: b['eventId'] }], purposes: ['conversation'], basisRefs: ['owner'], applicability: { type: 'unbounded' }, sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(ra, 'accepted');
  assertStatus(rb, 'accepted');
  const release = await c.send('acceptControl', { operationId: 'op-release-a', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['owner-explicit'], referencedControlIds: [ra['controlId']], sourceEventId: msg['eventId'] }, OWNER_CONTROL);
  assertStatus(release, 'accepted');
  const visible = await readAll(c, { ...OWNER_HISTORY, purpose: 'conversation' });
  assert.deepEqual(visible.items.map((i) => i['eventId']).sort(), [msg['eventId'], a['eventId']].sort());
  await c.close();
});

test('EX-F08/E-T04: deleting derived projections on a closed copy -> rebuilt from authority; a released restriction stays released, a stop stays stopped', async () => {
  const path = dbPath('t04-f08');
  const c = Child.start('t04-f08');
  assertStatus(await createStore(c, path), 'created');
  const original = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const other = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  await registerAction(c, 'ask-throat', original['eventId'] as string);
  const restrict = await c.send('acceptControl', { operationId: 'op-r1', kind: 'restrict_use', targets: [{ type: 'record', id: original['eventId'] }], purposes: ['proactive'], basisRefs: ['fixture'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(restrict, 'accepted');
  const restrictOther = await c.send('acceptControl', { operationId: 'op-r2', kind: 'restrict_use', targets: [{ type: 'record', id: other['eventId'] }], purposes: ['proactive'], basisRefs: ['fixture'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(restrictOther, 'accepted');
  const release = await c.send('acceptControl', { operationId: 'op-rel1', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['owner-explicit-release'], referencedControlIds: [restrict['controlId']] }, OWNER_CONTROL);
  assertStatus(release, 'accepted');
  const stop = await c.send('acceptControl', { operationId: 'op-stop', kind: 'stop_action', targets: [{ type: 'action', id: 'ask-throat' }], purposes: [], basisRefs: ['fixture'] }, OWNER_CONTROL);
  assertStatus(stop, 'accepted');
  const beforeRead = await readAll(c, OWNER_PROACTIVE);
  assert.deepEqual(beforeRead.items.filter((i) => i['kind'] === 'original').map((i) => i['eventId']), [original['eventId']]);
  await c.close();

  // external deletion of actual derived tables on the closed copy
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(path);
  const layout = JSON.parse((await import('node:fs')).readFileSync(new URL('../../storage-layout.json', import.meta.url), 'utf8')) as { derivedTables: { table: string }[] };
  for (const t of layout.derivedTables) db.exec('DROP TABLE IF EXISTS ' + t.table);
  const remaining = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name).sort();
  db.close();
  assert.deepEqual(remaining, ['archive_log', 'store_meta']);

  const c2 = Child.start('t04-f08-after');
  const opened = await openStore(c2, path);
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'READY');
  const afterRead = await readAll(c2, OWNER_PROACTIVE);
  assert.deepEqual(afterRead.items.filter((i) => i['kind'] === 'original').map((i) => i['eventId']), [original['eventId']]); // released stays released, r2 still filters
  const elig = await c2.send('inspectStatus', { eligibilityTarget: { type: 'action', id: 'ask-throat' } }, OWNER_INSPECT);
  assert.equal((elig['eligibility'] as Record<string, unknown>)['state'], 'stopped');
  const dupStop = await c2.send('acceptControl', { operationId: 'op-stop', kind: 'stop_action', targets: [{ type: 'action', id: 'ask-throat' }], purposes: [], basisRefs: ['fixture'] }, OWNER_CONTROL);
  assertStatus(dupStop, 'duplicate');
  assert.equal(dupStop['controlId'], stop['controlId']);
  const dupOrig = await c2.send('appendOriginal', { record: record('feedback'), sourceKey: (await readAll(c2, OWNER_HISTORY)).items[0]?.['sourceKey'] as Record<string, string> }, OWNER_ARCHIVE);
  assertStatus(dupOrig, 'duplicate');
  assert.equal(dupOrig['eventId'], original['eventId']);
  await c2.close();
});

test('E-T04: release needs a located referenced control (the control is its basis, decision D7); out-of-order replay of history does not re-apply effects', async () => {
  const path = dbPath('t04-release');
  const c = Child.start('t04-release');
  assertStatus(await createStore(c, path), 'created');
  const original = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }));
  const r1 = await c.send('acceptControl', { operationId: 'op-r1', kind: 'restrict_use', targets: [{ type: 'record', id: original['eventId'] }], purposes: ['conversation'], basisRefs: ['fixture'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(r1, 'accepted');
  const unknownRef = await c.send('acceptControl', { operationId: 'op-rel-ur', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['x'], referencedControlIds: ['ctl-does-not-exist'] }, OWNER_CONTROL);
  assertStatus(unknownRef, 'needs_resolution');
  assert.deepEqual(unknownRef['referencedControlIds'], [null]);
  const rel = await c.send('acceptControl', { operationId: 'op-rel', kind: 'release_restriction', targets: [], purposes: [], basisRefs: [], referencedControlIds: [r1['controlId']] }, OWNER_CONTROL);
  assertStatus(rel, 'accepted', 'the referenced control is the basis of the release; no further basis record is required (decision D7)');
  const alreadyReleased = await c.send('acceptControl', { operationId: 'op-rel-again', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['owner-explicit'], referencedControlIds: [r1['controlId']] }, OWNER_CONTROL);
  assertStatus(alreadyReleased, 'needs_resolution', 'a control that is no longer active is not located for a second release');
  assert.deepEqual(alreadyReleased['referencedControlIds'], [null]);
  const visible = await readAll(c, { ...OWNER_HISTORY, purpose: 'conversation' });
  assert.equal(visible.items.length, 1);
  // replaying the earlier restriction (same op, same params) after the release only reconciles: it does not re-restrict
  const replay = await c.send('acceptControl', { operationId: 'op-r1', kind: 'restrict_use', targets: [{ type: 'record', id: original['eventId'] }], purposes: ['conversation'], basisRefs: ['fixture'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(replay, 'duplicate');
  const stillVisible = await readAll(c, { ...OWNER_HISTORY, purpose: 'conversation' });
  assert.equal(stillVisible.items.length, 1);
  const st = await c.send('inspectStatus', { operationLookup: { operationId: 'op-r1' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
  const look = st['operationLookup'] as Record<string, unknown>;
  assert.equal(look['status'], 'accepted');
  assert.equal(look['projectionState'], 'released');
  assert.equal(look['historicalOnly'], true);
  await c.close();
});

test('E-T04: correct overlays revision state without touching the original; expectedTargetRevision mismatch is a conflict', async () => {
  const path = dbPath('t04-correct');
  const c = Child.start('t04-correct');
  assertStatus(await createStore(c, path), 'created');
  const claim = await saveOriginal(c, 'feedback', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { writer: 'actor-model', speaker: 'actor-model', formation: { mode: 'model_inference', basisRefs: [], unknownDimensions: [] } });
  const fix = await saveOriginal(c, 'disagreement', sourceKey({ messageId: uniqueMessageId() }));
  const correct = await c.send('acceptControl', { operationId: 'op-c1', kind: 'correct', targets: [{ type: 'record', id: claim['eventId'] }], purposes: [], basisRefs: ['owner-statement'], replacementRefs: [fix['eventId']], expectedTargetRevision: '0' }, OWNER_CONTROL);
  assertStatus(correct, 'accepted');
  const stale = await c.send('acceptControl', { operationId: 'op-c2', kind: 'correct', targets: [{ type: 'record', id: claim['eventId'] }], purposes: [], basisRefs: ['owner-statement'], replacementRefs: [fix['eventId']], expectedTargetRevision: '0' }, OWNER_CONTROL);
  assertStatus(stale, 'conflict');
  assert.equal(stale['code'], 'revision_mismatch');
  const read = await readAll(c, OWNER_HISTORY);
  const item = read.items.find((i) => i['eventId'] === claim['eventId']);
  assert.equal((item?.['payload'] as { bytesBase64: string }).bytesBase64, record('feedback')['payload'] !== undefined ? (record('feedback')['payload'] as { bytesBase64: string }).bytesBase64 : '');
  const eff = item?.['effective'] as Record<string, unknown>;
  assert.equal(eff['corrected'], true);
  assert.deepEqual(eff['replacementRefs'], [fix['eventId']]);
  await c.close();
});
