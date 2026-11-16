// CT-14 (S04), decided by the user on 2026-11-05 18:3x (records/DECISIONS-2026-11-05.md): a rule-domain-targeted control
// is judged by the rule domains the caller holds - the capability's ruleDomains, and under a gap the evidence's
// coveredRuleDomains / unresolvedDomains - never by the source sets present in the scope. The earlier present-set rule let
// an issuer with N-only coverage tell a scope holding only N (accepted) from one that also held hidden O (rejected), on
// admission and on lookup alike. Paired worlds must answer alike; every refusal has its legal twin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, saveOriginal, sourceKey } from './harness.js';

const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const evidence = (id: string, domains: string[], unresolved: string[] = []): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control', 'inspect'], purposes: ['control', 'diagnostic'], coveredSourceSet: ['N'], coveredRuleDomains: domains, unresolvedDomains: unresolved, permittedResetDomains: [] });
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, controlPosition: r['controlPosition'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  return { status: l['status'], code: l['code'] ?? null, controlPosition: l['controlPosition'] ?? null, kind: l['kind'] ?? null, results: Array.isArray(l['results']) ? (l['results'] as unknown[]).length : null };
};
const restrictDomain = (c: Child, operationId: string, domain: string, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'ruleDomain', id: domain }], purposes: ['proactive'], basisRefs: ['explicit-domain-limit'], applicability: { type: 'unbounded' } }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);

test('CT-14: under a gap a rule-domain restriction is admitted when the evidence covers the domain and refused when it does not, and both answers are the same whether or not the scope holds material outside the evidence\'s sets; lookup of the domain control follows the same rule', async () => {
  const keyN = sourceKey({ messageId: '7300000000000001' });
  const keyO = sourceKey({ messageId: '7300000000000002' });
  const membership = [member('N', keyN), member('O', keyO)];
  const worlds: Record<string, unknown> = {};
  for (const world of ['only-N', 'hidden-O']) {
    const path = dbPath('t22-ct14-' + world);
    const seed = Child.start('t22-ct14-' + world + '-seed');
    assertStatus(await createStore(seed, path, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }) }), 'created');
    assertStatus(await saveOriginal(seed, 'short', keyN, OWNER_ARCHIVE), 'saved');
    if (world === 'hidden-O') assertStatus(await saveOriginal(seed, 'mixed', keyO, OWNER_ARCHIVE), 'saved', 'material outside the N coverage, invisible to the recovered caller');
    // a domain restriction accepted before the gap, for the lookup half
    assertStatus(await restrictDomain(seed, 'op-domain-before', 'owner-content', OWNER_CONTROL), 'accepted');
    assertStatus(await seed.close(), 'closed');

    const c = Child.start('t22-ct14-' + world);
    const covering = evidence('ev-domain', ['owner-content', 'owner-authorization']);
    const unresolved = evidence('ev-unresolved', ['owner-authorization'], ['owner-content']);
    assertStatus(await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([covering, unresolved], membership) }), 'opened');
    const withCovering = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ev-domain'] };
    const withUnresolved = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['ev-unresolved'] };
    const admitted = await restrictDomain(c, 'op-domain-covered', 'owner-content', withCovering);
    assertStatus(admitted, 'accepted', world + ': the evidence covers the owner-content domain; what sets the scope holds is not asked');
    const refused = await restrictDomain(c, 'op-domain-unresolved', 'owner-content', withUnresolved);
    assertStatus(refused, 'rejected', world + ': owner-content is unresolved in this evidence');
    assert.equal(refused['code'], 'recovery_coverage_missing');
    const inspectCovering = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-domain'] });
    const inspectUnresolved = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-unresolved'] });
    const seen = lookupOf(await lookup(c, inspectCovering, 'op-domain-before'));
    assert.equal(seen['status'], 'accepted', world + ': the earlier domain restriction is visible to evidence covering its domain');
    assert.equal(seen['kind'], 'restrict_use');
    const unseen = lookupOf(await lookup(c, inspectUnresolved, 'op-domain-before'));
    assert.equal(unseen['status'], 'not_found', world + ': invisible to evidence that leaves the domain unresolved, like a never-used id');
    assert.deepEqual(unseen, lookupOf(await lookup(c, inspectUnresolved, 'op-never-used')));
    worlds[world] = { admitted: shape(admitted), refused: shape(refused), seen, unseen };
    assertStatus(await c.close(), 'closed');
  }
  assert.deepEqual(worlds['only-N'], worlds['hidden-O'], 'the recovered caller learns nothing about material outside its sets (S04 closed)');
});

test('CT-14: outside a gap a rule-domain restriction needs the domain in the capability\'s ruleDomains, whatever the capability\'s source-set targets; a capability without the domain is refused', async () => {
  const keyN = sourceKey({ messageId: '7300000000000003' });
  const keyO = sourceKey({ messageId: '7300000000000004' });
  const limited = { id: 'limited-control', issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['control'], purposes: ['control'], targets: { type: 'sourceSet', ids: ['N'] }, basis: 'explicit-audit-variation-of-fixed-fixture', allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS };
  const noContent = { ...limited, id: 'limited-control-no-content', ruleDomains: ['owner-authorization'] };
  const c = Child.start('t22-ct14-normal');
  assertStatus(await createStore(c, dbPath('t22-ct14-normal'), { fixtureAuthority: fixtureAuthority({ capabilities: [limited, noContent], sourceMembership: [member('N', keyN), member('O', keyO)] }) }), 'created');
  assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved');
  assertStatus(await saveOriginal(c, 'mixed', keyO, OWNER_ARCHIVE), 'saved');
  const held = await restrictDomain(c, 'op-held', 'owner-content', ctx({ purpose: 'control', capabilityRefs: ['limited-control'] }));
  assertStatus(held, 'accepted', 'the capability holds the owner-content domain: the domain-wide effect is admitted although O material is present');
  const missing = await restrictDomain(c, 'op-missing', 'owner-content', ctx({ purpose: 'control', capabilityRefs: ['limited-control-no-content'] }));
  assertStatus(missing, 'rejected', 'the capability does not hold the owner-content domain (audit F01 gate)');
  assert.equal(missing['code'], 'not_authorized');
  assertStatus(await c.close(), 'closed');
});
