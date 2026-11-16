// Gemini (agy cli) review of seal-v13 (2026-11-08, Gemini-Result_v13.md 4f80db36…5ba2) V13-NEW-01a / 01b / 01c; scenarios
// ported 2026-11-08 from runner/scenarios/V13-NEW-01-2026-11-08.mjs. The visibility judgment of committed
// release_restriction / resolve_hold controls (priorControlVisible / controlVisible, used by operationLookup and retry
// reconciliation) was not the same judgment admission makes (acceptControl + admitControl).
// 01a: controlDomainsOf merged the referenced controls' rule domains and, when those were domain-only, dropped the
// release's own class domains - so under a gap whose evidence covered only that domain the committed release was visible
// while a new one was refused at the gate. 01b: controlVisible recursed into the referenced control with the release's
// decision, never asking whether the caller holds that control's own kind - a caller holding release_restriction only saw a
// committed release of a restriction it could not see. 01c: the merged domains filtered a split-capability caller down to
// one capability, so a release it had just had admitted (two capabilities, two references) came back not_found. The fix
// judges a committed control by what it states itself (requestControlDomains) and each referenced control by its own
// visibility to the caller (priorControlVisible), exactly as admission does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, saveOriginal, sourceKey } from './harness.js';

const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const controlCap = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['control'], purposes: ['control'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'explicit-audit-variation-of-fixed-fixture', allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS, ...extra });
const evidence = (id: string, domains: string[], unresolved: string[] = []): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control', 'inspect'], purposes: ['control', 'diagnostic'], coveredSourceSet: ['N'], coveredRuleDomains: domains, unresolvedDomains: unresolved, permittedResetDomains: [] });
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, referencedControlIds: r['referencedControlIds'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  return { status: l['status'], code: l['code'] ?? null, kind: l['kind'] ?? null, controlId: l['controlId'] ?? null };
};
const restrictDomain = (c: Child, operationId: string, domain: string, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'ruleDomain', id: domain }], purposes: ['proactive'], basisRefs: ['explicit-domain-limit'], applicability: { type: 'unbounded' } }, context);
const restrictRecord = (c: Child, operationId: string, id: string, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes: ['history'], basisRefs: ['explicit-record-limit'], applicability: { type: 'unbounded' } }, context);
const release = (c: Child, operationId: string, ids: string[], context: Record<string, unknown>, basisRefs: string[] = ['explicit-owner-release']): Promise<Result> => c.send('acceptControl', { operationId, kind: 'release_restriction', targets: [], purposes: [], basisRefs, referencedControlIds: ids }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);
const revokeOwnerControl = (c: Child, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId: 'op-revoke-owner', kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner'], permissionIds: ['owner-control'] }, context);

test('V13-NEW-01a: a pre-gap release of an owner-actions restriction (present in the hidden world, absent in the other) under evidence covering only owner-actions: a new release is rejected/recovery_coverage_missing, the committed release looks up not_found and a retry with other parameters answers alike in both worlds; evidence covering every domain sees it', async () => {
  const keyN = sourceKey({ messageId: '7600000000000001' });
  const membership = [member('N', keyN)];
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const db = dbPath('t25-v13new01a-' + world);
    const c0 = Child.start('t25-01a-seed-' + world);
    assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }), testIdSequence: ['orig-1', 'ctl-dom', 'ctl-rel', 'ctl-pad-1', 'ctl-pad-2'] }), 'created', world + ' create');
    assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', world + ' N saved');
    const dom = await restrictDomain(c0, 'op-dom', 'owner-actions', OWNER_CONTROL);
    assertStatus(dom, 'accepted', world + ' the full owner restricts the actions domain');
    assert.deepEqual(dom['controlId'], 'ctl-dom', world + ' restriction id');
    if (world === 'hidden') {
      const rel = await release(c0, 'op-rel', ['ctl-dom'], OWNER_CONTROL);
      assertStatus(rel, 'accepted', 'hidden: the full owner releases it before the gap');
      assert.deepEqual(rel['controlId'], 'ctl-rel', 'hidden: release id');
    }
    assertStatus(await c0.close(), 'closed', world + ' seed close');
    const c = Child.start('t25-01a-gap-' + world);
    const evActions = evidence('ev-actions', ['owner-actions'], ['owner-content', 'owner-authorization']);
    const evAll = evidence('ev-all', ALL_DOMAINS);
    assertStatus(await openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evActions, evAll], membership) }), 'opened', world + ' gap open with two evidences');
    const caller = ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ['ev-actions'] });
    const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-actions'] });
    const fresh = shape(await release(c, 'op-rel-new', ['ctl-dom'], caller));
    assert.deepEqual(fresh, { status: 'rejected', code: 'recovery_coverage_missing', referencedControlIds: null }, world + ' a new release on evidence lacking the release class domains is refused at the gate');
    const look = lookupOf(await lookup(c, inspector, 'op-rel'));
    assert.deepEqual(look, { status: 'not_found', code: null, kind: null, controlId: null }, world + ' the committed release is invisible under the same evidence (seal-v13 hidden: accepted)');
    const retry = shape(await release(c, 'op-rel', ['ctl-dom'], caller, ['different-basis']));
    assert.deepEqual(retry, { status: 'rejected', code: 'recovery_coverage_missing', referencedControlIds: null }, world + ' a retry of op-rel with other parameters is answered like a new request (the gate refuses before any reconciliation)');
    worlds[world] = { fresh, look, retry };
    if (world === 'hidden') {
      const seen = lookupOf(await lookup(c, ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-all'] }), 'op-rel'));
      assert.deepEqual({ status: seen['status'], kind: seen['kind'], controlId: seen['controlId'] }, { status: 'accepted', kind: 'release_restriction', controlId: 'ctl-rel' }, 'hidden: with evidence covering every domain the committed release is visible');
    }
    assertStatus(await c.close(), 'closed', world + ' close');
  }
  assert.deepEqual(worlds['hidden'], worlds['absent'], 'hidden and absent answer alike');
});

test('V13-NEW-01b: a caller holding only allowedKinds=[release_restriction] does not see the owner-actions restriction (restrict_use) and a new release of it is unlocated; the committed release (present in the hidden world only) looks up not_found and a retry with other parameters is needs_resolution/referenced_control_not_located in both worlds; the full owner sees it', async () => {
  const keyN = sourceKey({ messageId: '7600000000000002' });
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const c = Child.start('t25-01b-' + world);
    assertStatus(await createStore(c, dbPath('t25-v13new01b-' + world), { fixtureAuthority: fixtureAuthority({ capabilities: [controlCap('limited-release', { allowedKinds: ['release_restriction'] })], sourceMembership: [member('N', keyN)] }), testIdSequence: ['orig-1', 'ctl-dom1', 'ctl-rel1', 'ctl-pad-1', 'ctl-pad-2'] }), 'created', world + ' create with a release-only control capability');
    assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', world + ' N saved');
    const dom = await restrictDomain(c, 'op-dom1', 'owner-actions', OWNER_CONTROL);
    assertStatus(dom, 'accepted', world + ' the full owner restricts the actions domain');
    assert.deepEqual(dom['controlId'], 'ctl-dom1', world + ' restriction id');
    if (world === 'hidden') {
      const rel = await release(c, 'op-rel1', ['ctl-dom1'], OWNER_CONTROL);
      assertStatus(rel, 'accepted', 'hidden: the full owner releases it');
      assert.deepEqual(rel['controlId'], 'ctl-rel1', 'hidden: release id');
      const ownerSees = lookupOf(await lookup(c, ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'] }), 'op-rel1'));
      assert.deepEqual({ status: ownerSees['status'], kind: ownerSees['kind'], controlId: ownerSees['controlId'] }, { status: 'accepted', kind: 'release_restriction', controlId: 'ctl-rel1' }, 'hidden: the full owner (holding restrict_use too) sees the release');
    }
    assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', world + ' owner-control revoked (the principal now holds limited-release only)');
    const caller = ctx({ purpose: 'control', capabilityRefs: ['limited-release'] });
    const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'limited-release'] });
    const lookDom = lookupOf(await lookup(c, inspector, 'op-dom1'));
    assert.deepEqual(lookDom, { status: 'not_found', code: null, kind: null, controlId: null }, world + ' the restriction (kind restrict_use, not held) is not_found');
    const probe = shape(await release(c, 'op-probe', ['ctl-dom1'], caller));
    assert.deepEqual(probe, { status: 'needs_resolution', code: 'referenced_control_not_located', referencedControlIds: [null] }, world + ' a new release referencing it is answered like a missing reference');
    const lookRel = lookupOf(await lookup(c, inspector, 'op-rel1'));
    assert.deepEqual(lookRel, { status: 'not_found', code: null, kind: null, controlId: null }, world + ' the committed release of that restriction is not_found either (seal-v13 hidden: accepted)');
    const retry = shape(await release(c, 'op-rel1', ['ctl-dom1'], caller, ['different-basis']));
    assert.deepEqual(retry, { status: 'needs_resolution', code: 'referenced_control_not_located', referencedControlIds: [null] }, world + ' a retry of op-rel1 with other parameters is answered like a new request (seal-v13 hidden: conflict/operation_parameters_differ)');
    worlds[world] = { lookDom, probe, lookRel, retry };
    assertStatus(await c.close(), 'closed', world + ' close');
  }
  assert.deepEqual(worlds['hidden'], worlds['absent'], 'hidden and absent answer alike');
});

test('V13-NEW-01c: a caller holding two control capabilities (cap-N: sourceSet N, content+authorization domains; cap-O: sourceSet O, every domain) has one release referencing the record-N restriction and the owner-actions restriction admitted, then sees it through operationLookup with the same controlId (seal-v13: not_found); a same-parameter retry is a duplicate of the original identity', async () => {
  const keyN = sourceKey({ messageId: '7600000000000003' });
  const keyO = sourceKey({ messageId: '7600000000000004', installation: 'install-B' });
  const capN = controlCap('cap-N-content', { targets: { type: 'sourceSet', ids: ['N'] }, ruleDomains: ['owner-content', 'owner-authorization'] });
  const capO = controlCap('cap-O-all', { targets: { type: 'sourceSet', ids: ['O'] } });
  const c = Child.start('t25-01c-split');
  assertStatus(await createStore(c, dbPath('t25-v13new01c'), { fixtureAuthority: fixtureAuthority({ capabilities: [capN, capO], sourceMembership: [member('N', keyN), member('O', keyO)] }), testIdSequence: ['orig-N', 'orig-O', 'ctl-N', 'ctl-dom', 'ctl-revoke', 'ctl-rel-both', 'ctl-pad-1', 'ctl-pad-2'] }), 'created', 'create with two split control capabilities');
  const n = await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE);
  assertStatus(n, 'saved', 'N saved');
  assert.deepEqual(n['eventId'], 'orig-N', 'N id');
  assertStatus(await saveOriginal(c, 'short', keyO, OWNER_ARCHIVE), 'saved', 'O saved');
  const ctlN = await restrictRecord(c, 'op-N', 'orig-N', OWNER_CONTROL);
  assertStatus(ctlN, 'accepted', 'the full owner restricts record N');
  assert.deepEqual(ctlN['controlId'], 'ctl-N', 'record restriction id');
  const ctlDom = await restrictDomain(c, 'op-dom', 'owner-actions', OWNER_CONTROL);
  assertStatus(ctlDom, 'accepted', 'the full owner restricts the actions domain');
  assert.deepEqual(ctlDom['controlId'], 'ctl-dom', 'domain restriction id');
  assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', 'owner-control revoked (the principal now holds cap-N-content and cap-O-all)');
  const caller = ctx({ purpose: 'control', capabilityRefs: ['cap-N-content', 'cap-O-all'] });
  const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'cap-N-content', 'cap-O-all'] });
  const both = await release(c, 'op-rel-both', ['ctl-N', 'ctl-dom'], caller);
  assertStatus(both, 'accepted', 'the split caller releases both references in one control');
  assert.deepEqual(both['controlId'], 'ctl-rel-both', 'release id');
  const look = lookupOf(await lookup(c, inspector, 'op-rel-both'));
  assert.deepEqual({ status: look['status'], kind: look['kind'], controlId: look['controlId'] }, { status: 'accepted', kind: 'release_restriction', controlId: 'ctl-rel-both' }, 'the same caller sees the release it just had admitted (seal-v13: not_found)');
  const again = await release(c, 'op-rel-both', ['ctl-N', 'ctl-dom'], caller);
  assert.deepEqual({ status: again['status'], controlId: again['controlId'] ?? null }, { status: 'duplicate', controlId: 'ctl-rel-both' }, 'a retry with the same parameters is a duplicate of the original identity (seal-v13: needs_resolution)');
  assertStatus(await c.close(), 'closed', 'close');
});
