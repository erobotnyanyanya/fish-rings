// Regression for the three findings of Gemini's external audit of seal-v5 (V5-NEW-01/02/03; audit numbers, NOT the
// fault hooks), each reproduced on the sealed seal-v6 dist before the repair: control operation ids are the principal's
// own idempotency keys within a scope (no cross-scope collision, no cross-principal collision); an accepted control is
// reconciled on retry only when the caller's current rights cover everything it acted on, otherwise the retry is admitted
// as if nothing had been accepted; operationLookup applies the same visibility to grant / revoke / release / rule-domain
// controls. Paired worlds are compared as complete visible results; every refusal has its legal positive twin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, readAll, record, saveOriginal, sourceKey, type Result , member, currentAuthority } from './harness.js';

const SET = (...ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const cap = (id: string, principalRef: string, operations: string[], purposes: string[], targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  issuer: 'fixture-independent-authority',
  principalRef,
  scopeId: 'owner-test',
  operations,
  purposes,
  targets,
  basis: 'explicit-audit-variation-of-fixed-fixture',
  ...extra,
});
const evidence = (id: string, principalRef: string, operations: string[], purposes: string[], sets: string[]): Record<string, unknown> => ({
  id,
  issuer: 'fixture-independent-authority',
  validatedOutsideGap: true,
  basis: 'external-audit-fixture',
  scopeId: 'owner-test',
  principalRef,
  operations,
  purposes,
  coveredSourceSet: sets,
  coveredRuleDomains: ['owner-content', 'owner-actions', 'owner-authorization'],
  unresolvedDomains: [],
  permittedResetDomains: [],
});
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const prov = (set: string): Record<string, unknown> => ({ sourceSet: set });
const GROUP_CONTROL_CAP = { id: 'group-control', issuer: 'fixture-independent-authority', principalRef: 'actor-group', scopeId: 'group-test', operations: ['control'], purposes: ['control'], targets: { type: 'scope', scopeId: 'group-test' }, basis: 'explicit-audit-variation-of-fixed-fixture', allowedKinds: ['restrict_use'], ruleDomains: ['group-content', 'group-actions', 'group-authorization'] };
const GROUP_CONTROL = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'control', capabilityRefs: ['group-control'] });
const GROUP_INSPECT_CONTROL = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'diagnostic', capabilityRefs: ['group-normal', 'group-control'] });
const VICTIM_O = cap('victim-read', 'actor-owner', ['read_original'], ['history'], SET('O'));
const READ_N = cap('read-N', 'actor-owner', ['read_original'], ['history'], SET('N'));
const READ_N2 = cap('read-N-2', 'actor-owner', ['read_original'], ['history'], SET('N'));
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, targets: r['targets'] ?? null, controlId: r['controlId'] ?? null, controlPosition: r['controlPosition'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => r['operationLookup'] as Record<string, unknown>;
const restrictDomain = (c: Child, operationId: string, domain: string, context: Record<string, unknown>, purposes = ['proactive']): Promise<Result> =>
  c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'ruleDomain', id: domain }], purposes, basisRefs: ['explicit-domain-limit'], applicability: { type: 'unbounded' } }, context);
const grant = (c: Child, operationId: string, permission: Record<string, unknown>, context: Record<string, unknown> = OWNER_CONTROL): Promise<Result> =>
  c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission }, context);
const controlHead = async (c: Child, context: Record<string, unknown> = OWNER_INSPECT): Promise<string> => (((await c.send('inspectStatus', {}, context))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
const groupContinues = async (c: Child, label: string): Promise<void> => {
  const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'group-' + label }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', label + ': the independent group scope keeps saving');
  const page = await readAll(c, GROUP_HISTORY);
  assert.ok(page.items.some((i) => i['eventId'] === g['eventId']), label + ': and reading');
};

test('audit Gemini V5-NEW-01: a control operation id is the principal\'s own key within its scope; the same id used in another scope is not a collision, the store stays usable, the projection rebuilds and both controls remain reconcilable by their own principals', async () => {
  const worlds: Record<'A' | 'B', Child> = {} as Record<'A' | 'B', Child>;
  const receipts: Record<'A' | 'B', Result> = {} as Record<'A' | 'B', Result>;
  for (const [w, shared] of [['A', true], ['B', false]] as const) {
    const c = Child.start('t16-g5-01-' + w);
    assertStatus(await createStore(c, dbPath('t16-g5-01-' + w), { fixtureAuthority: fixtureAuthority({ capabilities: [GROUP_CONTROL_CAP] }), testIdSequence: ['g-ctl', 'o-ctl', 'o-next'] }), 'created');
    const g = await restrictDomain(c, shared ? 'shared-op-id' : 'other-group-op', 'group-content', GROUP_CONTROL);
    assertStatus(g, 'accepted', w + ': the group control is accepted');
    const o = await restrictDomain(c, 'shared-op-id', 'owner-content', OWNER_CONTROL);
    assertStatus(o, 'accepted', w + ': the owner may use the same operation id in its own scope');
    receipts[w] = o;
    assertStatus(await restrictDomain(c, 'owner-next', 'owner-content', OWNER_CONTROL, ['history']), 'accepted', w + ': the store keeps accepting controls');
    worlds[w] = c;
  }
  assert.deepEqual(shape(receipts.A), shape(receipts.B), 'the owner receipts are identical: another scope\'s operation ids are not observable');
  for (const w of ['A', 'B'] as const) {
    const c = worlds[w];
    assertStatus(await c.send('rebuildDerived', { kinds: 'all' }, OWNER_INSPECT), 'rebuilt', w + ': the derived tables rebuild with both controls');
    const own = await c.send('inspectStatus', { operationLookup: { operationId: 'shared-op-id' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
    assert.equal(lookupOf(own)['status'], 'accepted', w + ': the owner reconciles its own operation id');
    assert.equal(lookupOf(own)['controlId'], 'o-ctl');
    const retry = await restrictDomain(c, 'shared-op-id', 'owner-content', OWNER_CONTROL);
    assertStatus(retry, 'duplicate', w + ': the owner\'s retry reconciles against the owner\'s control only');
    assert.equal(retry['controlId'], 'o-ctl');
    const theirs = await c.send('inspectStatus', { operationLookup: { operationId: 'shared-op-id' } }, GROUP_INSPECT_CONTROL);
    assert.equal(lookupOf(theirs)['status'], w === 'A' ? 'accepted' : 'not_found', w + ': the group sees exactly its own use of the id');
    if (w === 'A') assert.equal(lookupOf(theirs)['controlId'], 'g-ctl');
    assert.equal(await controlHead(c), '3');
    await groupContinues(c, 'g5-01-' + w);
    await c.close();
  }
});

/** Two recovered worlds that differ only in whether the owner once granted an O-only permission under op-grant-O; both
 *  hold an N permission granted under op-grant-N, a rule-domain restriction under op-domain and its release under
 *  op-release; the caller's current evidence covers N only (narrow) or N and O (full). */
async function recoveredWorld(label: string, withO: boolean): Promise<{ c: Child; path: string; reopen: (full: boolean) => Promise<Child> }> {
  const path = dbPath(label);
  const seed = Child.start(label + '-seed');
  assertStatus(await createStore(seed, path, { testIdSequence: ['orig-N', 'orig-O', 'ctl-N', 'ctl-second', 'ctl-domain', 'ctl-release'] }), 'created');
  assert.equal((await saveOriginal(seed, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
  assert.equal((await saveOriginal(seed, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
  assertStatus(await grant(seed, 'op-grant-N', READ_N), 'accepted');
  assertStatus(await (withO ? grant(seed, 'op-grant-O', VICTIM_O) : grant(seed, 'op-grant-N-2', READ_N2)), 'accepted', label + ': the second seed control');
  const domain = await restrictDomain(seed, 'op-domain', 'owner-content', OWNER_CONTROL);
  assertStatus(domain, 'accepted');
  assertStatus(await seed.send('acceptControl', { operationId: 'op-release', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-owner-release'], referencedControlIds: [domain['controlId']] }, OWNER_CONTROL), 'accepted');
  assertStatus(await seed.close(), 'closed');
  let current: Child | null = null;
  const reopen = async (full: boolean): Promise<Child> => {
    if (current !== null) await current.close();
    current = Child.start(label + (full ? '-full' : '-narrow'));
    const sets = full ? ['N', 'O'] : ['N'];
    const opened = await current.send('open', { databasePath: path, recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-control', 'actor-owner', ['control'], ['control'], sets), evidence('ev-inspect', 'actor-owner', ['inspect'], ['diagnostic'], sets)], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' }))]) });
    assertStatus(opened, 'opened');
    assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
    return current;
  };
  const c = await reopen(false);
  return { c, path, reopen };
}
const narrowControl = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ev-control'] };
const narrowInspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-control', 'ev-inspect'] });

test('audit Gemini V5-NEW-02: a retry under an operation id whose accepted control the caller cannot currently see is admitted as if nothing had been accepted: the same parameters are refused like a new request, different parameters get the admission answer; a covered control still reconciles as duplicate; full coverage restores reconciliation', async () => {
  const A = await recoveredWorld('t16-g5-02-A', true);
  const B = await recoveredWorld('t16-g5-02-B', false);
  const probe1 = { A: await A.c.send('acceptControl', { operationId: 'op-grant-O', kind: 'stop_action', targets: [{ type: 'action', id: 'unregistered-dummy' }], purposes: [], basisRefs: [] }, narrowControl), B: await B.c.send('acceptControl', { operationId: 'op-grant-O', kind: 'stop_action', targets: [{ type: 'action', id: 'unregistered-dummy' }], purposes: [], basisRefs: [] }, narrowControl) };
  assertStatus(probe1.A, 'needs_resolution', 'A: different parameters under an invisible accepted control get the admission answer');
  assert.equal(probe1.A['code'], 'target_not_located');
  assert.deepEqual(shape(probe1.A), shape(probe1.B), 'and the two worlds are indistinguishable');
  const probe2 = { A: await grant(A.c, 'op-grant-O', VICTIM_O, narrowControl), B: await grant(B.c, 'op-grant-O', VICTIM_O, narrowControl) };
  assertStatus(probe2.A, 'rejected', 'A: the same parameters are refused for the uncovered O effect, not reconciled');
  assert.equal(probe2.A['code'], 'recovery_coverage_missing');
  assert.deepEqual(shape(probe2.A), shape(probe2.B));
  for (const [w, world] of [['A', A], ['B', B]] as const) {
    const dup = await grant(world.c, 'op-grant-N', READ_N, narrowControl);
    assertStatus(dup, 'duplicate', w + ': a covered control still reconciles');
    assert.equal(dup['controlId'], 'ctl-N');
    assert.equal(await controlHead(world.c, narrowInspect), '4', w + ': nothing was re-applied or added');
  }
  const fullA = await A.reopen(true);
  const again = await grant(fullA, 'op-grant-O', VICTIM_O, narrowControl);
  assertStatus(again, 'duplicate', 'A: with evidence covering O the same retry reconciles');
  assert.equal(again['controlId'], 'ctl-second');
  assert.equal(await controlHead(fullA, narrowInspect), '4');
  await groupContinues(fullA, 'g5-02');
  await fullA.close();
  await B.c.close();
});

test('audit Gemini V5-NEW-03: operationLookup answers a historical control exactly like a missing one unless the caller\'s current coverage reaches everything it acted on: a grant of an uncovered permission, while a rule-domain restriction and its release are judged by the covered rule domains, not by the sets present (CT-14); covered controls stay visible; full coverage restores all', async () => {
  const A = await recoveredWorld('t16-g5-03-A', true);
  const B = await recoveredWorld('t16-g5-03-B', false);
  const look = (c: Child, operationId: string, context: Record<string, unknown> = narrowInspect): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);
  for (const op of ['op-grant-O']) {
    const a = lookupOf(await look(A.c, op));
    const b = lookupOf(await look(B.c, op));
    assert.deepEqual(a, { status: 'not_found', operationId: op }, 'A: ' + op + ' is not visible to N-only coverage');
    assert.deepEqual(a, b, op + ': the two worlds answer identically');
  }
  // CT-14 (2026-11-05): the rule-domain restriction and its release are judged by the rule domains the evidence covers
  // (owner-content is covered here), never by the sets present, so N-only coverage sees them in both worlds alike
  for (const [op, id] of [['op-domain', 'ctl-domain'], ['op-release', 'ctl-release']] as const) {
    const a = lookupOf(await look(A.c, op));
    const b = lookupOf(await look(B.c, op));
    assert.equal(a['status'], 'accepted', 'A: ' + op + ' is visible: the evidence covers the owner-content domain');
    assert.equal(a['controlId'], id);
    assert.deepEqual(a, b, op + ': the two worlds answer identically');
  }
  for (const [w, world] of [['A', A], ['B', B]] as const) {
    const n = lookupOf(await look(world.c, 'op-grant-N'));
    assert.equal(n['status'], 'accepted', w + ': the covered N grant stays visible');
    assert.equal(n['controlId'], 'ctl-N');
  }
  const fullA = await A.reopen(true);
  for (const [op, id] of [['op-grant-O', 'ctl-second'], ['op-domain', 'ctl-domain'], ['op-release', 'ctl-release']] as const) {
    const r = lookupOf(await look(fullA, op));
    assert.equal(r['status'], 'accepted', op + ': visible again with evidence covering every set present');
    assert.equal(r['controlId'], id);
  }
  await fullA.close();
  await B.c.close();
});
