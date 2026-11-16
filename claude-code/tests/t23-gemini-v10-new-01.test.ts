// Gemini review of seal-v10 (2026-11-05, Gemini-Result.md 3a0808fc…e2c7) V10-NEW-01a: the authorization gate of
// acceptControl computed the touched rule domains of a release_restriction / resolve_hold by looking up its
// referencedControlIds in the store BEFORE anything was authorized, so a caller lacking the domain of a hidden referenced
// control was refused (rejected/not_authorized) while the same request against a missing id went on to admission
// (needs_resolution/referenced_control_not_located): a hidden control told itself apart from an absent one. V10-NEW-01b:
// a release could be admitted for a referenced control the same caller's operationLookup did not see. Both worlds must
// answer alike; a reference is usable only when it is visible under the judgment operationLookup uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, saveOriginal, sourceKey } from './harness.js';

const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const limited = (id: string, ruleDomains: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['control'], purposes: ['control'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'explicit-audit-variation-of-fixed-fixture', allowedKinds: ALL_KINDS, ruleDomains });
const OWNER_CONTROL_DEF = limited('owner-control', ['owner-content', 'owner-actions', 'owner-authorization']);
const evidence = (id: string, domains: string[], unresolved: string[] = []): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control', 'inspect'], purposes: ['control', 'diagnostic'], coveredSourceSet: ['N'], coveredRuleDomains: domains, unresolvedDomains: unresolved, permittedResetDomains: [] });
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, referencedControlIds: r['referencedControlIds'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  return { status: l['status'], code: l['code'] ?? null, kind: l['kind'] ?? null };
};
const restrictDomain = (c: Child, operationId: string, domain: string, context: Record<string, unknown> = OWNER_CONTROL): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'ruleDomain', id: domain }], purposes: ['proactive'], basisRefs: ['explicit-domain-limit'], applicability: { type: 'unbounded' } }, context);
const release = (c: Child, operationId: string, ids: string[], context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-owner-release'], referencedControlIds: ids }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);

test('V10-NEW-01a: a release referencing a control whose domain the caller does not hold is answered exactly like a release referencing a missing id, in the world where that control exists and in the world where it does not; the full owner releases it; a visible reference is released', async () => {
  const keyN = sourceKey({ messageId: '7400000000000001' });
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const c = Child.start('t23-01a-' + world);
    // the probed id ctl-x is the actions-domain restriction in the hidden world and never issued in the absent world
    assertStatus(await createStore(c, dbPath('t23-01a-' + world), { fixtureAuthority: fixtureAuthority({ capabilities: [limited('limited-release', ['owner-content', 'owner-authorization'])], sourceMembership: [member('N', keyN)] }), testIdSequence: ['orig-1', world === 'hidden' ? 'ctl-x' : 'ctl-pad', 'ctl-content'] }), 'created');
    assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved');
    const actions = await restrictDomain(c, 'op-actions', 'owner-actions');
    assertStatus(actions, 'accepted', world + ': the full owner restricts the actions domain');
    assert.equal(actions['controlId'], world === 'hidden' ? 'ctl-x' : 'ctl-pad');
    const content = await restrictDomain(c, 'op-content', 'owner-content');
    assertStatus(content, 'accepted');
    assert.equal(content['controlId'], 'ctl-content');
    // the wide capability is revoked: from here the principal HOLDS limited-release only (content + authorization domains)
    assertStatus(await c.send('acceptControl', { operationId: 'op-revoke-owner', kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner'], permissionIds: ['owner-control'] }, OWNER_CONTROL), 'accepted', world + ': owner-control revoked');
    const caller = ctx({ purpose: 'control', capabilityRefs: ['limited-release'] });
    const probe = await release(c, 'op-probe', ['ctl-x'], caller);
    assertStatus(probe, 'needs_resolution', world + ': the reference the caller cannot see (actions domain not held) is answered like a missing one');
    assert.equal(probe['code'], 'referenced_control_not_located');
    assert.deepEqual(probe['referencedControlIds'], [null]);
    const visible = await release(c, 'op-release-content', ['ctl-content'], caller);
    assertStatus(visible, 'accepted', world + ': a reference inside the held domains is released');
    worlds[world] = { probe: shape(probe), visible: shape(visible) };
    if (world === 'hidden') {
      const look = lookupOf(await lookup(c, ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'limited-release'] }), 'op-actions'));
      assert.equal(look['status'], 'not_found', 'hidden: the same caller does not see the actions restriction through operationLookup either');
      // positive twin: once the wide capability is held again (re-issued by the limited caller, which holds grant in the
      // authorization domain), the actions restriction is visible and released
      assertStatus(await c.send('acceptControl', { operationId: 'op-regrant-owner', kind: 'grant', targets: [], purposes: [], basisRefs: ['owner'], permission: OWNER_CONTROL_DEF }, caller), 'accepted', 'hidden: owner-control re-issued (decision D2)');
      assertStatus(await release(c, 'op-owner-release', ['ctl-x'], OWNER_CONTROL), 'accepted', 'hidden: the full owner releases it');
    }
    assertStatus(await c.close(), 'closed');
  }
  assert.deepEqual(worlds['hidden'], worlds['absent'], 'the limited caller learns nothing about a control outside its domains');
});

test('V10-NEW-01b: under a gap a release is admitted exactly when the same caller\'s operationLookup sees the referenced control (evidence covering its domain), and refused like a missing reference when it does not (domain unresolved); hidden material outside the evidence\'s sets changes nothing', async () => {
  const keyN = sourceKey({ messageId: '7400000000000002' });
  const keyO = sourceKey({ messageId: '7400000000000003' });
  const membership = [member('N', keyN), member('O', keyO)];
  const worlds: Record<string, unknown> = {};
  for (const world of ['only-N', 'hidden-O']) {
    const path = dbPath('t23-01b-' + world);
    const seed = Child.start('t23-01b-' + world + '-seed');
    assertStatus(await createStore(seed, path, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-O', 'ctl-dom'] }), 'created');
    assertStatus(await saveOriginal(seed, 'short', keyN, OWNER_ARCHIVE), 'saved');
    if (world === 'hidden-O') assertStatus(await saveOriginal(seed, 'mixed', keyO, OWNER_ARCHIVE), 'saved');
    // the referenced restriction acts on the actions domain; a release's own class domains are content + authorization,
    // so evidence covering those two passes the gate whether or not it also covers the actions domain of the reference
    const dom = await restrictDomain(seed, 'op-dom', 'owner-actions');
    assertStatus(dom, 'accepted');
    assertStatus(await seed.close(), 'closed');

    const c = Child.start('t23-01b-' + world);
    const covering = evidence('ev-all', ['owner-content', 'owner-actions', 'owner-authorization']);
    const unresolved = evidence('ev-unresolved', ['owner-content', 'owner-authorization'], ['owner-actions']);
    assertStatus(await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([covering, unresolved], membership) }), 'opened');
    const inspectUnresolved = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-unresolved'] });
    const inspectCovering = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-all'] });
    const unseen = lookupOf(await lookup(c, inspectUnresolved, 'op-dom'));
    assert.equal(unseen['status'], 'not_found', world + ': evidence leaving owner-actions unresolved does not see the domain restriction');
    const refusedRelease = await release(c, 'op-rel-unresolved', [dom['controlId'] as string], { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ev-unresolved'] });
    assertStatus(refusedRelease, 'needs_resolution', world + ': the gate passes (release class domains covered) but the reference is invisible - answered like a missing one');
    assert.equal(refusedRelease['code'], 'referenced_control_not_located');
    const seen = lookupOf(await lookup(c, inspectCovering, 'op-dom'));
    assert.equal(seen['status'], 'accepted', world + ': evidence covering owner-actions sees it');
    const admitted = await release(c, 'op-rel-covered', [dom['controlId'] as string], { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ev-all'] });
    assertStatus(admitted, 'accepted', world + ': and releases it');
    const after = lookupOf(await lookup(c, inspectCovering, 'op-rel-covered'));
    assert.equal(after['status'], 'accepted', world + ': the caller sees its own release afterwards');
    worlds[world] = { unseen, refusedRelease: shape(refusedRelease), seen, admitted: shape(admitted), after };
    assertStatus(await c.close(), 'closed');
  }
  assert.deepEqual(worlds['only-N'], worlds['hidden-O']);
});
