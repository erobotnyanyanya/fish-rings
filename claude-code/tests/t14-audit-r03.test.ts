// Regression for the two same-topic items the claude-code review of CODEX-R0-03 raised against Codex and then checked
// against this implementation (audit numbers CX-R03-01 / CX-R03-02, NOT the fault hooks): the permission-id existence
// oracle on grant and the unlocated control target under narrow recovery coverage. Paired worlds are compared as
// complete visible results; every refusal has its legal positive twin; the independent group scope continues.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, openStore, pin, readAll, record, saveOriginal, sourceKey, type Result , member, currentAuthority } from './harness.js';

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
const controlHead = async (c: Child): Promise<string> => (((await c.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, targets: r['targets'] ?? null });
const grant = (c: Child, context: Record<string, unknown>, operationId: string, permission: Record<string, unknown>): Promise<Result> =>
  c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission }, context);
const register = (c: Child, id: string, target: string, set: string): Promise<Result> =>
  c.send('appendOriginal', { record: record('frequency', { kind: 'relation', speaker: null, relation: { relationType: 'register_action', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: ['fixture-registration'], supersedes: [], registration: { id } }, sourceProvenance: prov(set) }), localOperationId: 'register-' + id }, OWNER_APPEND);
const stop = (c: Child, id: string, context: Record<string, unknown>): Promise<Result> =>
  c.send('acceptControl', { operationId: 'stop-' + id, kind: 'stop_action', targets: [{ type: 'action', id }], purposes: [], basisRefs: [] }, context);
const byId = async (c: Child, context: Record<string, unknown>, eventId: string): Promise<Result> =>
  c.send('readById', { readHandle: (await pin(c, context, { stream: 'archive', order: 'logSeq-asc' }))['readHandle'], eventId }, context);
const groupContinues = async (c: Child, label: string): Promise<void> => {
  const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'group-' + label }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', label + ': the independent group scope keeps saving');
  const page = await readAll(c, GROUP_HISTORY);
  assert.ok(page.items.some((i) => i['eventId'] === g['eventId']), label + ': and reading');
};

test('audit R03-A grant permission id: the issuer\'s coverage is checked before the id is looked up, ids are unique per scope, a collision in another scope is invisible to this scope and overrides nothing', async () => {
  // --- same scope, inside a gap, issuer covers N only; world A also holds an O-only permission named victim-read
  const gap: Record<'A' | 'B', Child> = {} as Record<'A' | 'B', Child>;
  for (const [w, hidden] of [['A', true], ['B', false]] as const) {
    const path = dbPath('t14-r03a-gap-' + w);
    const seed = Child.start('t14-r03a-gap-' + w + '-seed');
    const authority = fixtureAuthority({ capabilities: hidden ? [cap('victim-read', 'actor-owner', ['read_original'], ['history'], SET('O'))] : [] });
    assertStatus(await createStore(seed, path, { fixtureAuthority: authority, testIdSequence: ['orig-N', 'orig-O'] }), 'created');
    assert.equal((await saveOriginal(seed, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
    assert.equal((await saveOriginal(seed, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
    assertStatus(await seed.close(), 'closed');
    const c = Child.start('t14-r03a-gap-' + w);
    const opened = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('N-control', 'actor-owner', ['control'], ['control'], ['N']), evidence('O-read-evidence', 'actor-owner', ['read_original'], ['history'], ['O'])], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' }))]) });
    assertStatus(opened, 'opened');
    assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
    gap[w] = c;
  }
  const issuer = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['N-control'] };
  const uncoveredA = await grant(gap.A, issuer, 'g-O', cap('victim-read', 'actor-owner', ['read_original'], ['history'], SET('O')));
  const uncoveredB = await grant(gap.B, issuer, 'g-O', cap('victim-read', 'actor-owner', ['read_original'], ['history'], SET('O')));
  assertStatus(uncoveredA, 'rejected');
  assert.equal(uncoveredA['code'], 'recovery_coverage_missing', 'the sets the new permission would act on are not covered: that is answered first');
  assert.deepEqual(shape(uncoveredA), shape(uncoveredB), 'an issuer whose evidence does not cover the new permission learns nothing about the id space');
  const freshA = await grant(gap.A, issuer, 'g-fresh', cap('fresh-id', 'actor-owner', ['read_original'], ['history'], SET('N')));
  const freshB = await grant(gap.B, issuer, 'g-fresh', cap('fresh-id', 'actor-owner', ['read_original'], ['history'], SET('N')));
  assertStatus(freshA, 'accepted', 'a covered N permission under a fresh id is issued');
  assert.deepEqual(shape(freshA), shape(freshB));
  // a scope-unique id is never re-issued: nothing is written and the existing O-only permission is not overridden. The
  // visible status of this refusal to a covered issuer is the documented pending item (NOTES §9), not asserted here.
  const collide = await grant(gap.A, issuer, 'g-collide', cap('victim-read', 'actor-owner', ['read_original'], ['history'], SET('N')));
  assert.notEqual(collide['status'], 'accepted');
  assert.equal(await controlHead(gap.A), '1', 'only the fresh grant advanced the control head');
  const readO = ctx({ purpose: 'history', capabilityRefs: ['victim-read'], recoveryEvidenceRefs: ['O-read-evidence'] });
  assertStatus(await byId(gap.A, readO, 'orig-O'), 'record', 'the O-only permission still works: nothing replaced it');
  await groupContinues(gap.A, 'r03a-gap');
  await gap.A.close();
  await gap.B.close();

  // --- different scope, no gap: group-test holds shared-id in world A; owner-test issues shared-id in both worlds
  const cross: Record<'A' | 'B', Child> = {} as Record<'A' | 'B', Child>;
  const groupShared = { id: 'shared-id', issuer: 'fixture-independent-authority', principalRef: 'actor-group', scopeId: 'group-test', operations: ['read_original'], purposes: ['history'], targets: { type: 'scope', scopeId: 'group-test' }, basis: 'explicit-audit-variation-of-fixed-fixture' };
  for (const [w, hidden] of [['A', true], ['B', false]] as const) {
    const c = Child.start('t14-r03a-cross-' + w);
    assertStatus(await createStore(c, dbPath('t14-r03a-cross-' + w), { sourceMembership: [member('N', sourceKey({ messageId: 'N' }))], fixtureAuthority: fixtureAuthority({ capabilities: hidden ? [groupShared] : [] }), testIdSequence: ['orig-N', 'orig-G', 'grant-shared', 'revoke-shared'] }), 'created');
    assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
    assert.equal((await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'G' }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }))['eventId'], 'orig-G');
    cross[w] = c;
  }
  const issuedA = await grant(cross.A, OWNER_CONTROL, 'grant-shared', cap('shared-id', 'actor-owner', ['read_original'], ['history'], SET('N')));
  const issuedB = await grant(cross.B, OWNER_CONTROL, 'grant-shared', cap('shared-id', 'actor-owner', ['read_original'], ['history'], SET('N')));
  assertStatus(issuedA, 'accepted', 'an id used in another scope is free in this scope');
  assert.deepEqual(issuedA, issuedB, 'the complete receipts are identical: the other scope\'s id space is not visible from here');
  const ownerShared = ctx({ purpose: 'history', capabilityRefs: ['shared-id'] });
  const groupSharedCtx = ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'history', capabilityRefs: ['shared-id'] });
  for (const w of ['A', 'B'] as const) {
    const own = await readAll(cross[w], ownerShared);
    assertStatus(own.pinned, 'pinned', w + ': the new owner-test permission works');
    assert.ok(own.items.some((i) => i['eventId'] === 'orig-N'), w + ': and reads the N original');
  }
  assertStatus(await pin(cross.A, groupSharedCtx), 'pinned', 'A: the group-test permission of the same id is untouched by the owner-test grant');
  assertStatus(await pin(cross.B, groupSharedCtx), 'rejected', 'B: there never was such a group permission');
  const revokedA = await cross.A.send('acceptControl', { operationId: 'revoke-shared', kind: 'revoke', targets: [], purposes: [], basisRefs: [], permissionIds: ['shared-id'] }, OWNER_CONTROL);
  assertStatus(revokedA, 'accepted');
  assertStatus(await pin(cross.A, ownerShared), 'rejected', 'A: the owner-test permission is revoked');
  assertStatus(await pin(cross.A, groupSharedCtx), 'pinned', 'A: revoking shared-id in owner-test does not reach the group-test permission');
  assert.equal(await controlHead(cross.A), '2');
  await cross.A.close();
  await cross.B.close();
});

test('audit R03-B unlocated control target under narrow recovery coverage: an unregistered action and a registered action outside the covered sets are answered identically (needs_resolution, null placeholder); the covered registered action stops; the unknown principal is refused; a normal store answers the owner the same way', async () => {
  const worlds: Record<'A' | 'B', Child> = {} as Record<'A' | 'B', Child>;
  for (const [w, registeredB] of [['A', true], ['B', false]] as const) {
    const path = dbPath('t14-r03b-' + w);
    const seed = Child.start('t14-r03b-' + w + '-seed');
    assertStatus(await createStore(seed, path, { testIdSequence: ['orig-N', 'orig-O', 'reg-A', 'fourth'] }), 'created');
    assert.equal((await saveOriginal(seed, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
    assert.equal((await saveOriginal(seed, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
    assertStatus(await register(seed, 'A', 'orig-N', 'N'), 'saved');
    if (registeredB) assertStatus(await register(seed, 'B', 'orig-O', 'O'), 'saved', 'A: action B is registered by an O record');
    else assertStatus(await saveOriginal(seed, 'later', sourceKey({ messageId: 'pad' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }), 'saved', 'B: a padding record keeps the same log head');
    assertStatus(await seed.close(), 'closed');
    const c = Child.start('t14-r03b-' + w);
    const opened = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ctl-N', 'actor-owner', ['control'], ['control'], ['N'])], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('N', { localOperationId: 'register-A' }), member('O', { localOperationId: 'register-B' }), member('M', sourceKey({ messageId: 'pad' }))]) });
    assertStatus(opened, 'opened');
    worlds[w] = c;
  }
  const cc = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ctl-N'] };
  const stopB = { A: await stop(worlds.A, 'B', cc), B: await stop(worlds.B, 'B', cc) };
  assertStatus(stopB.A, 'needs_resolution', 'A: the registration lies in O, outside the covered set: not located for this caller');
  assert.equal(stopB.A['code'], 'target_not_located');
  assert.deepEqual(stopB.A['targets'], [null]);
  assert.deepEqual(shape(stopB.A), shape(stopB.B), 'the registered-but-uncovered action and the unregistered one are indistinguishable');
  const stopC = { A: await stop(worlds.A, 'absent-C', cc), B: await stop(worlds.B, 'absent-C', cc) };
  assert.deepEqual(shape(stopC.A), shape(stopB.A));
  assert.deepEqual(shape(stopC.B), shape(stopB.B));
  const unknown = ctx({ principalRef: 'actor-unknown', purpose: 'control', capabilityRefs: [] });
  const unkA = await stop(worlds.A, 'B', unknown);
  assertStatus(unkA, 'rejected');
  assert.equal(unkA['code'], 'not_authorized');
  assert.deepEqual(shape(unkA), shape(await stop(worlds.B, 'B', unknown)), 'the unknown principal is refused identically');
  for (const w of ['A', 'B'] as const) {
    assert.equal(await controlHead(worlds[w]), '0', w + ': nothing was accepted so far');
    const stopA = await stop(worlds[w], 'A', cc);
    assertStatus(stopA, 'accepted', w + ': the N-registered action is covered and stops');
    assert.equal(await controlHead(worlds[w]), '1');
    assert.equal(((await worlds[w].send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN', w + ': the gap is not cleared by an accepted control');
  }
  await groupContinues(worlds.A, 'r03b');
  await worlds.A.close();
  await worlds.B.close();

  // --- normal store (no gap): the owner-scope controller gets needs_resolution with a null placeholder for an unregistered
  // action (the runner's restriction-admission step 23 asks for this shape); an unknown principal is refused.
  const n = Child.start('t14-r03b-normal');
  assertStatus(await createStore(n, dbPath('t14-r03b-normal')), 'created');
  const unregistered = await stop(n, 'not-registered', OWNER_CONTROL);
  assertStatus(unregistered, 'needs_resolution');
  assert.equal(unregistered['code'], 'target_not_located');
  assert.deepEqual(unregistered['targets'], [null]);
  assertStatus(await stop(n, 'not-registered', unknown), 'rejected');
  assert.equal(await controlHead(n), '0');
  await n.close();
});
