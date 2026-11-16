// E-T03 receipts and interruption: F01-F06 for originals and relations, both F04 branches, stand-in storage failures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, MODEL_APPEND, OWNER_ARCHIVE, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, dbPath, openStore, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

type Plan = Record<string, unknown>[];

async function setupWithPlan(label: string, plan: Plan): Promise<{ path: string; c: Child }> {
  const path = dbPath(label);
  const c = Child.start(label + '-create');
  assertStatus(await createStore(c, path), 'created');
  await c.close();
  const c2 = Child.start(label + '-run', plan);
  assertStatus(await openStore(c2, path), 'opened');
  return { path, c: c2 };
}

async function countRecords(path: string, label: string, identityCheck?: { key: Record<string, string | null>; expectEventId: string | null }): Promise<number> {
  const c = Child.start(label + '-verify');
  const opened = await openStore(c, path);
  assertStatus(opened, 'opened');
  const before = await readAll(c, OWNER_HISTORY);
  if (identityCheck !== undefined) {
    const retry = await saveOriginal(c, 'short', identityCheck.key);
    if (identityCheck.expectEventId === null) {
      assert.equal(before.items.length, 0, 'nothing committed before the retry');
      assertStatus(retry, 'saved', 'retry after uncommitted fault must save');
    } else {
      assertStatus(retry, 'duplicate', 'retry after committed fault must reconcile');
      assert.equal(retry['eventId'], identityCheck.expectEventId);
    }
  }
  const after = await readAll(c, OWNER_HISTORY);
  await c.close();
  return after.items.length;
}

for (const hookId of ['F01', 'F02', 'F03']) {
  test('E-T03 original ' + hookId + ': terminate before commit -> no saved, no record, same-identity retry saves normally', async () => {
    const key = sourceKey({ messageId: uniqueMessageId() });
    const { path, c } = await setupWithPlan('t03-orig-' + hookId, [{ hookId, operationClass: 'original', operationIdentity: key.messageId, occurrence: 1 }]);
    const pending = saveOriginal(c, 'short', key);
    pending.catch(() => undefined);
    const hook = await c.nextHook();
    assert.equal(hook.hook.hookId, hookId);
    const exit = await c.terminateAtHook(hook);
    assert.notEqual(exit.code, 0);
    await assert.rejects(pending);
    const n = await countRecords(path, 't03-orig-' + hookId, { key, expectEventId: null });
    assert.equal(n, 0 + 1); // only the retry's record exists
  });
}

test('E-T03 original F04-committed-unknown: commit really happened, upper layer unknown -> reconciliation returns the same id; restart + retry -> duplicate', async () => {
  const key = sourceKey({ messageId: uniqueMessageId() });
  const { path, c } = await setupWithPlan('t03-orig-F04c', [{ hookId: 'F04-committed-unknown', operationClass: 'original', operationIdentity: key.messageId }]);
  const pending = saveOriginal(c, 'short', key);
  const hook = await c.nextHook();
  assert.equal(hook.hook.stage, 'commit-executed-result-treated-unknown');
  c.continueHook(hook);
  const r = await pending;
  assertStatus(r, 'saved');
  assert.equal(r['reconciled'], true);
  await c.close();
  const n = await countRecords(path, 't03-orig-F04c', { key, expectEventId: r['eventId'] as string });
  assert.equal(n, 1);
  // and the terminate variant: crash right after the real commit, restart, same identity -> duplicate
  const key2 = sourceKey({ messageId: uniqueMessageId() });
  const c2 = Child.start('t03-orig-F04c-kill', [{ hookId: 'F04-committed-unknown', operationClass: 'original', operationIdentity: key2.messageId }]);
  assertStatus(await openStore(c2, path), 'opened');
  const p2 = saveOriginal(c2, 'short', key2);
  p2.catch(() => undefined);
  const h2 = await c2.nextHook();
  await c2.terminateAtHook(h2);
  const c3 = Child.start('t03-orig-F04c-after');
  const opened = await openStore(c3, path);
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['previousCloseClean'], false);
  const retry = await saveOriginal(c3, 'short', key2);
  assertStatus(retry, 'duplicate');
  const all = await readAll(c3, OWNER_HISTORY);
  assert.equal(all.items.length, 2);
  await c3.close();
});

test('E-T03 original F04-uncommitted-unknown: nothing committed, upper layer unknown -> no fake saved; retry with the same identity saves once', async () => {
  const key = sourceKey({ messageId: uniqueMessageId() });
  const { path, c } = await setupWithPlan('t03-orig-F04u', [{ hookId: 'F04-uncommitted-unknown', operationClass: 'original', operationIdentity: key.messageId }]);
  const pending = saveOriginal(c, 'short', key);
  const hook = await c.nextHook();
  assert.equal(hook.hook.stage, 'commit-not-executed-result-treated-unknown');
  c.continueHook(hook);
  const r = await pending;
  assertStatus(r, 'error');
  assert.equal(r['code'], 'commit_result_unknown');
  assert.equal(r['knownCommitState'], 'known_not_committed');
  assert.equal(r['retryable'], true);
  const retry = await saveOriginal(c, 'short', key);
  assertStatus(retry, 'saved');
  await c.close();
  assert.equal(await countRecords(path, 't03-orig-F04u'), 1);
});

test('E-T03 original F05: committed but receipt lost (terminate) -> restart reads the record, replay returns duplicate with the same id', async () => {
  const key = sourceKey({ messageId: uniqueMessageId() });
  const { path, c } = await setupWithPlan('t03-orig-F05', [{ hookId: 'F05', operationClass: 'original', operationIdentity: key.messageId }]);
  const pending = saveOriginal(c, 'short', key);
  pending.catch(() => undefined);
  const hook = await c.nextHook();
  assert.equal(hook.hook.hookId, 'F05');
  await c.terminateAtHook(hook);
  const c2 = Child.start('t03-orig-F05-after');
  assertStatus(await openStore(c2, path), 'opened');
  const all = await readAll(c2, OWNER_HISTORY);
  assert.equal(all.items.length, 1);
  const retry = await saveOriginal(c2, 'short', key);
  assertStatus(retry, 'duplicate');
  assert.equal(retry['eventId'], all.items[0]?.['eventId']);
  await c2.close();
});

test('E-T03 original F06: parent kills the process after receiving the receipt -> record readable after restart', async () => {
  const key = sourceKey({ messageId: uniqueMessageId() });
  const { path, c } = await setupWithPlan('t03-orig-F06', [{ hookId: 'F06', operationClass: 'original', operationIdentity: key.messageId }]);
  const r = await saveOriginal(c, 'short', key);
  assertStatus(r, 'saved');
  const hook = await c.nextHook();
  assert.equal(hook.hook.hookId, 'F06');
  await c.kill();
  const c2 = Child.start('t03-orig-F06-after');
  assertStatus(await openStore(c2, path), 'opened');
  const all = await readAll(c2, OWNER_HISTORY);
  assert.equal(all.items.length, 1);
  assert.equal(all.items[0]?.['eventId'], r['eventId']);
  await c2.close();
});

// ---- relation path (M2): the same fault points on a relation record

async function relationSetup(label: string, plan: Plan): Promise<{ path: string; c: Child; target: string }> {
  const path = dbPath(label);
  const c0 = Child.start(label + '-create');
  assertStatus(await createStore(c0, path), 'created');
  const t = await saveOriginal(c0, 'mixed', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(t, 'saved');
  await c0.close();
  const c = Child.start(label + '-run', plan);
  assertStatus(await openStore(c, path), 'opened');
  return { path, c, target: t['eventId'] as string };
}

function relationRecord(target: string): Record<string, unknown> {
  return record('feedback', { kind: 'relation', writer: 'actor-model', speaker: null, subjects: ['actor-owner'], formation: { mode: 'model_inference', basisRefs: [], unknownDimensions: [] }, relation: { relationType: 'interpretation', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: ['fixture'], supersedes: [], chainId: 'chain-model' } });
}

for (const hookId of ['F02', 'F03']) {
  test('M2 relation ' + hookId + ': interrupted before commit -> no relation, retry with the same local operation id saves once', async () => {
    const { path, c, target } = await relationSetup('t03-rel-' + hookId, [{ hookId, operationClass: 'relation', operationIdentity: 'rel-op-1' }]);
    const pending = c.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-1' }, MODEL_APPEND);
    pending.catch(() => undefined);
    const hook = await c.nextHook();
    assert.equal(hook.hook.operationClass, 'relation');
    await c.terminateAtHook(hook);
    const c2 = Child.start('t03-rel-' + hookId + '-after');
    assertStatus(await openStore(c2, path), 'opened');
    const none = await readAll(c2, MODEL_APPEND, { stream: 'relations', order: 'logSeq-asc' });
    assert.equal(none.items.length, 0);
    const retry = await c2.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-1' }, MODEL_APPEND);
    assertStatus(retry, 'saved');
    const again = await c2.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-1' }, MODEL_APPEND);
    assertStatus(again, 'duplicate');
    assert.equal(again['eventId'], retry['eventId']);
    const st = await c2.send('inspectStatus', {}, OWNER_INSPECT);
    assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0');
    await c2.close();
  });
}

test('M2 relation F01 / F06: terminate before BEGIN leaves nothing; kill after the receipt keeps the relation', async () => {
  const { path, c, target } = await relationSetup('t03-rel-F01-F06', [
    { hookId: 'F01', operationClass: 'relation', operationIdentity: 'rel-op-f01' },
    { hookId: 'F06', operationClass: 'relation', operationIdentity: 'rel-op-f06' },
  ]);
  const p1 = c.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-f01' }, MODEL_APPEND);
  p1.catch(() => undefined);
  const h1 = await c.nextHook();
  assert.equal(h1.hook.hookId, 'F01');
  assert.equal(h1.hook.operationClass, 'relation');
  await c.terminateAtHook(h1);
  const c2 = Child.start('t03-rel-F01-F06-b', [{ hookId: 'F06', operationClass: 'relation', operationIdentity: 'rel-op-f06' }]);
  assertStatus(await openStore(c2, path), 'opened');
  assert.equal((await readAll(c2, MODEL_APPEND, { stream: 'relations', order: 'logSeq-asc' })).items.length, 0);
  const r6 = await c2.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-f06' }, MODEL_APPEND);
  assertStatus(r6, 'saved');
  const h6 = await c2.nextHook();
  assert.equal(h6.hook.hookId, 'F06');
  await c2.kill();
  const c3 = Child.start('t03-rel-F01-F06-c');
  assertStatus(await openStore(c3, path), 'opened');
  const rels = await readAll(c3, MODEL_APPEND, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), [r6['eventId']]);
  const retry1 = await c3.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-f01' }, MODEL_APPEND);
  assertStatus(retry1, 'saved');
  await c3.close();
});

test('M2 relation F05: committed, receipt lost -> same identity reconciles to the same relation; F04 both branches on relations', async () => {
  const { path, c, target } = await relationSetup('t03-rel-F05', [
    { hookId: 'F05', operationClass: 'relation', operationIdentity: 'rel-op-5' },
    { hookId: 'F04-committed-unknown', operationClass: 'relation', operationIdentity: 'rel-op-4c' },
    { hookId: 'F04-uncommitted-unknown', operationClass: 'relation', operationIdentity: 'rel-op-4u' },
  ]);
  const p4c = c.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-4c' }, MODEL_APPEND);
  const h4c = await c.nextHook();
  c.continueHook(h4c);
  const r4c = await p4c;
  assertStatus(r4c, 'saved');
  assert.equal(r4c['reconciled'], true);
  const p4u = c.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-4u' }, MODEL_APPEND);
  const h4u = await c.nextHook();
  c.continueHook(h4u);
  const r4u = await p4u;
  assertStatus(r4u, 'error');
  assert.equal(r4u['knownCommitState'], 'known_not_committed');
  const p5 = c.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-5' }, MODEL_APPEND);
  p5.catch(() => undefined);
  const h5 = await c.nextHook();
  await c.terminateAtHook(h5);
  const c2 = Child.start('t03-rel-F05-after');
  assertStatus(await openStore(c2, path), 'opened');
  const rels = await readAll(c2, MODEL_APPEND, { stream: 'relations', order: 'logSeq-asc' });
  assert.equal(rels.items.length, 2); // 4c and 5 committed, 4u not
  const retry5 = await c2.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-5' }, MODEL_APPEND);
  assertStatus(retry5, 'duplicate');
  const retry4u = await c2.send('appendOriginal', { record: relationRecord(target), localOperationId: 'rel-op-4u' }, MODEL_APPEND);
  assertStatus(retry4u, 'saved');
  await c2.close();
});

test('EX-FAILURE-SEMANTICS: stand-in busy / full / permission failures are reported with commit state, never as saved', async () => {
  const key = sourceKey({ messageId: uniqueMessageId() });
  const { path, c } = await setupWithPlan('t03-failures', [
    { hookId: 'F03', operationClass: 'original', operationIdentity: key.messageId, occurrence: 1, action: 'throw', errorCode: 'SQLITE_BUSY' },
    { hookId: 'F03', operationClass: 'original', operationIdentity: key.messageId, occurrence: 2, action: 'throw', errorCode: 'SQLITE_FULL' },
    { hookId: 'F02', operationClass: 'original', operationIdentity: key.messageId, occurrence: 3, action: 'throw', errorCode: 'SQLITE_READONLY' },
  ]);
  const busy = await saveOriginal(c, 'short', key);
  assertStatus(busy, 'error');
  assert.equal(busy['code'], 'sqlite_busy');
  assert.equal(busy['retryable'], true);
  assert.equal(busy['knownCommitState'], 'known_not_committed');
  const full = await saveOriginal(c, 'short', key);
  assertStatus(full, 'error');
  assert.equal(full['code'], 'storage_full');
  const ro = await saveOriginal(c, 'short', key);
  assertStatus(ro, 'error');
  assert.equal(ro['code'], 'storage_permission');
  const ok = await saveOriginal(c, 'short', key);
  assertStatus(ok, 'saved');
  await c.close();
  assert.equal(await countRecords(path, 't03-failures'), 1);
});

test('real SQLITE_BUSY from an external lock holder is surfaced as sqlite_busy and the retry succeeds', async () => {
  const path = dbPath('t03-real-busy');
  const c = Child.start('t03-real-busy');
  assertStatus(await createStore(c, path), 'created');
  const Database = (await import('better-sqlite3')).default;
  const locker = new Database(path);
  locker.exec('BEGIN IMMEDIATE');
  const key = sourceKey({ messageId: uniqueMessageId() });
  const busy = await saveOriginal(c, 'short', key);
  assertStatus(busy, 'error');
  assert.equal(busy['code'], 'sqlite_busy');
  assert.equal(busy['knownCommitState'], 'known_not_committed');
  locker.exec('ROLLBACK');
  locker.close();
  const ok = await saveOriginal(c, 'short', key);
  assertStatus(ok, 'saved');
  await c.close();
});

test('protocol: open on a missing path never creates; create never overwrites', async () => {
  const path = dbPath('t03-lifecycle');
  const c = Child.start('t03-lifecycle');
  const missing = await openStore(c, path);
  assertStatus(missing, 'error');
  assert.equal(missing['code'], 'not_found');
  assertStatus(await createStore(c, path), 'created');
  await c.close();
  const c2 = Child.start('t03-lifecycle-b');
  const again = await createStore(c2, path);
  assertStatus(again, 'error');
  assert.equal(again['code'], 'already_exists');
  await c2.close();
});

test('E-T03: append without an open store and a malformed line are explicit errors', async () => {
  const c = Child.start('t03-noopen');
  const r = await c.send('appendOriginal', { record: record('short'), sourceKey: sourceKey() }, OWNER_ARCHIVE);
  assertStatus(r, 'error');
  assert.equal(r['code'], 'store_not_open');
  await c.endStdin();
});
