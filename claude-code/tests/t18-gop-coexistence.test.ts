// G-OP (decision D1, seal-v8): an operation id the principal used earlier for a control that the principal's current
// coverage does not reach takes no part in reconciliation. A legal new request under that id is admitted and written as
// a further control under the same identity, so a world where the id was used invisibly and a world where it is free
// answer byte-for-byte alike (accepted, same position); the same parameters as the invisible control are refused like a
// fresh request; the earlier control is never overwritten; once coverage reaches it, both controls reconcile again,
// operationLookup lists both, and different parameters conflict with the now visible history (ACCEPTANCE M1-6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, readAll, saveOriginal, sourceKey, type Result , member, currentAuthority } from './harness.js';

const SET = (...ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const cap = (id: string, operations: string[], purposes: string[], targets: Record<string, unknown>): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture' });
const evidence = (id: string, operations: string[], purposes: string[], sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations, purposes, coveredSourceSet: sets, coveredRuleDomains: ['owner-content', 'owner-actions', 'owner-authorization'], unresolvedDomains: [], permittedResetDomains: [] });
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const prov = (set: string): Record<string, unknown> => ({ sourceSet: set });
const O_READ = cap('O-read', ['read_original'], ['history'], SET('O'));
const N_NEW = cap('N-new-read', ['read_original'], ['history'], SET('N'));
const N_POS = cap('N-positive-read', ['read_original'], ['history'], SET('N'));
const N_THIRD = cap('N-third-read', ['read_original'], ['history'], SET('N'));
const grant = (c: Child, operationId: string, permission: Record<string, unknown>, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission }, context);
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, controlId: r['controlId'] ?? null, controlPosition: r['controlPosition'] ?? null, kind: r['kind'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => r['operationLookup'] as Record<string, unknown>;
const narrowControl = ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ['ev-control'] });
const narrowInspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-control', 'ev-inspect'] });
const controlHead = async (c: Child, context: Record<string, unknown>): Promise<string> => (((await c.send('inspectStatus', {}, context))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;

/** Two worlds that differ only in whether the owner's O-only grant was accepted under old-op (hidden) or padding-op (absent). */
async function world(label: string, hidden: boolean): Promise<{ path: string; reopen: (full: boolean) => Promise<Child> }> {
  const path = dbPath(label);
  const seed = Child.start(label + '-seed');
  assertStatus(await createStore(seed, path, { testIdSequence: ['orig-N', 'orig-O', 'ctl-seed', 'ctl-new', 'ctl-pos', 'ctl-x'] }), 'created');
  assert.equal((await saveOriginal(seed, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
  assert.equal((await saveOriginal(seed, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
  const seeded = await grant(seed, hidden ? 'old-op' : 'padding-op', O_READ, OWNER_CONTROL);
  assertStatus(seeded, 'accepted', label + ': seed grant');
  assert.equal(seeded['controlId'], 'ctl-seed');
  assertStatus(await seed.close(), 'closed');
  let current: Child | null = null;
  const reopen = async (full: boolean): Promise<Child> => {
    if (current !== null) await current.close();
    current = Child.start(label + (full ? '-full' : '-narrow'));
    const sets = full ? ['N', 'O'] : ['N'];
    // the predetermined ids continue across processes only when given again; ids already in the log are skipped
    const opened = await current.send('open', { databasePath: path, testIdSequence: ['ctl-new', 'ctl-pos', 'ctl-x'], recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-control', ['control'], ['control'], sets), evidence('ev-inspect', ['inspect'], ['diagnostic'], sets)], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' }))]) });
    assertStatus(opened, 'opened');
    return current;
  };
  return { path, reopen };
}

test('G-OP: a legal request under an invisibly used operation id is admitted as a further control and the two worlds answer alike; the invisible control stays intact and reconciles again under full coverage, where differing parameters conflict with the visible history', async () => {
  const H = await world('t18-gop-hidden', true);
  const A = await world('t18-gop-absent', false);
  const h = await H.reopen(false);
  const a = await A.reopen(false);
  // lookup: the invisible old use is answered like a missing id
  for (const [w, c] of [['hidden', h], ['absent', a]] as const) assert.deepEqual(lookupOf(await c.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect)), { status: 'not_found', operationId: 'old-op' }, w + ': not_found under N-only coverage');
  // the invisible seed's own parameters under old-op are refused like any fresh request with an uncovered effect
  const seedParamsH = await grant(h, 'old-op', O_READ, narrowControl);
  const seedParamsA = await grant(a, 'old-op', O_READ, narrowControl);
  assertStatus(seedParamsH, 'rejected', 'hidden: the O effect is outside the coverage, as for any fresh request');
  assert.equal(seedParamsH['code'], 'recovery_coverage_missing');
  assert.deepEqual(shape(seedParamsH), shape(seedParamsA));
  // legal N grant under old-op: accepted in both worlds, same position, new control id
  const rh = await grant(h, 'old-op', N_NEW, narrowControl);
  const ra = await grant(a, 'old-op', N_NEW, narrowControl);
  assertStatus(rh, 'accepted', 'hidden: admitted as a further control under the same identity');
  assert.equal(rh['controlId'], 'ctl-new');
  assert.deepEqual(shape(rh), shape(ra), 'the two worlds are byte-identical');
  // retry of the new control reconciles; the invisible seed's own parameters are refused like a fresh request
  for (const [w, c] of [['hidden', h], ['absent', a]] as const) {
    const dup = await grant(c, 'old-op', N_NEW, narrowControl);
    assertStatus(dup, 'duplicate', w + ': the visible new control reconciles');
    assert.equal(dup['controlId'], 'ctl-new');
    // now that a visible control exists under old-op, other parameters conflict with it in both worlds alike (M1-6)
    const sameAsSeed = await grant(c, 'old-op', O_READ, narrowControl);
    assertStatus(sameAsSeed, 'conflict', w + ': differing parameters conflict with the visible control under this id');
    assert.equal(sameAsSeed['code'], 'operation_parameters_differ');
    const pos = await grant(c, 'fresh-op', N_POS, narrowControl);
    assertStatus(pos, 'accepted', w + ': a free id keeps working');
    assert.equal(pos['controlId'], 'ctl-pos');
    assert.equal(await controlHead(c, narrowInspect), '3', w + ': seed + new + positive');
  }
  assert.deepEqual(lookupOf(await h.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect)), lookupOf(await a.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect)), 'lookup after the admission is identical too');
  // full coverage: the hidden world now reconciles both controls under old-op; the absent world has one
  const hf = await H.reopen(true);
  const af = await A.reopen(true);
  const lh = lookupOf(await hf.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect));
  assert.equal(lh['status'], 'accepted');
  assert.equal(lh['controlId'], 'ctl-new', 'the latest visible control is the result');
  assert.deepEqual((lh['results'] as Record<string, unknown>[]).map((r) => [r['controlId'], r['projectionState']]), [['ctl-seed', 'active'], ['ctl-new', 'active']], 'both controls are listed, the earlier one untouched');
  const la = lookupOf(await af.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect));
  assert.deepEqual((la['results'] as Record<string, unknown>[]).map((r) => r['controlId']), ['ctl-new']);
  assertStatus(await grant(hf, 'old-op', O_READ, narrowControl), 'duplicate', 'hidden/full: the seed reconciles again');
  assert.equal((await grant(hf, 'old-op', O_READ, narrowControl))['controlId'], 'ctl-seed');
  assert.equal((await grant(hf, 'old-op', N_NEW, narrowControl))['controlId'], 'ctl-new');
  const third = await grant(hf, 'old-op', N_THIRD, narrowControl);
  assertStatus(third, 'conflict', 'hidden/full: differing parameters conflict with the visible history (M1-6)');
  assert.equal(third['code'], 'operation_parameters_differ');
  assert.equal(await controlHead(hf, narrowInspect), '3', 'nothing re-applied');
  // the projection rebuilds with two controls under one identity
  assertStatus(await hf.send('rebuildDerived', { kinds: 'all' }, narrowInspect), 'rebuilt');
  assert.deepEqual(((lookupOf(await hf.send('inspectStatus', { operationLookup: { operationId: 'old-op' } }, narrowInspect)))['results'] as Record<string, unknown>[]).map((r) => r['controlId']), ['ctl-seed', 'ctl-new'], 'after rebuild both are still listed');
  const g = await saveOriginal(hf, 'short', { ...GROUP_KEY, messageId: 'group-t18' }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', 'the independent group scope keeps saving');
  assert.ok((await readAll(hf, GROUP_HISTORY)).items.some((i) => i['eventId'] === g['eventId']));
  await hf.close();
  await af.close();
});

test('G-OP: outside any gap the idempotency rule is unchanged: the same id with the same parameters is a duplicate, with different parameters a conflict', async () => {
  const c = Child.start('t18-gop-normal');
  try {
    assertStatus(await createStore(c, dbPath('t18-gop-normal')), 'created');
    assertStatus(await saveOriginal(c, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE), 'saved');
    const first = await grant(c, 'op', N_NEW, OWNER_CONTROL);
    assertStatus(first, 'accepted');
    const dup = await grant(c, 'op', N_NEW, OWNER_CONTROL);
    assertStatus(dup, 'duplicate');
    assert.equal(dup['controlId'], first['controlId']);
    const conflict = await grant(c, 'op', N_POS, OWNER_CONTROL);
    assertStatus(conflict, 'conflict');
    assert.equal(conflict['code'], 'operation_parameters_differ');
    assert.equal(await controlHead(c, OWNER_INSPECT), '1');
  } finally {
    await c.close();
  }
});
