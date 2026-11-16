// Codex baseline review of seal-v9 (2026-11-01), counterexamples BV9-K01 (an earlier control invisible for its own
// kind/domain still made a legal retry conflict) and BV9-K02 (after a permission id was re-issued, the old revoke became
// visible under the id's new definition). Paired worlds: the hidden world used the probed operation id, the absent world
// a padding id; both must answer alike, every refusal has its legal positive twin (STORAGE §4 L70; decisions D1 / D2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, saveOriginal, sourceKey } from './harness.js';

const limitedControl = (allowedKinds: string[], ruleDomains: string[]): Record<string, unknown> => ({ id: 'limited-control', issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['control'], purposes: ['control'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'explicit-audit-variation-of-fixed-fixture', allowedKinds, ruleDomains });
const permission = (id: string, sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['read_original'], purposes: ['history'], targets: { type: 'sourceSet', ids: sets }, basis: 'explicit-audit-variation-of-fixed-fixture' });
const evidence = (id: string, operations: string[], purposes: string[], sets: string[], domains: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations, purposes, coveredSourceSet: sets, coveredRuleDomains: domains, unresolvedDomains: [], permittedResetDomains: [] });
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null });
const lookupShape = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  return { status: l['status'], code: l['code'] ?? null, kind: l['kind'] ?? null, results: Array.isArray(l['results']) ? (l['results'] as unknown[]).length : null };
};
const restrict = (c: Child, operationId: string, id: string): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
const grant = (c: Child, context: Record<string, unknown>, operationId: string, perm: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: ['owner'], permission: perm }, context);
const revoke = (c: Child, context: Record<string, unknown>, operationId: string, ids: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner'], permissionIds: ids }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);

test('BV9-K01 (kind gate): an old restrict_use outside the caller\'s remaining kind gate is invisible to lookup AND to retry reconciliation; the legal grant under its id is admitted alike in both worlds', async () => {
  const key = sourceKey({ messageId: '7100000000000001' });
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const c = Child.start('t20-k01-kind-' + world);
    assertStatus(await createStore(c, dbPath('t20-k01-kind-' + world), { fixtureAuthority: fixtureAuthority({ capabilities: [limitedControl(['grant'], ['owner-authorization'])], sourceMembership: [member('N', key)] }) }), 'created');
    const n = await saveOriginal(c, 'short', key, OWNER_ARCHIVE);
    assertStatus(n, 'saved');
    assertStatus(await restrict(c, world === 'hidden' ? 'old-op' : 'padding-op', n['eventId'] as string), 'accepted');
    assertStatus(await revoke(c, OWNER_CONTROL, 'revoke-wide', ['owner-control']), 'accepted', 'the wide control capability is revoked; only limited-control (grant, authorization domain) remains');
    const limited = ctx({ purpose: 'control', capabilityRefs: ['limited-control'] });
    const inspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'limited-control'] });
    const before = await lookup(c, inspect, 'old-op');
    assert.equal((before['operationLookup'] as Record<string, unknown>)['status'], 'not_found', world + ': the old restrict_use is outside the kind gate');
    const requested = await grant(c, limited, 'old-op', permission('n-read', ['N']));
    assertStatus(requested, 'accepted', world + ': legal N grant under old-op is admitted (invisible history takes no part, decision D1)');
    const after = await lookup(c, inspect, 'old-op');
    const l = after['operationLookup'] as Record<string, unknown>;
    assert.equal(l['status'], 'accepted');
    assert.equal(l['kind'], 'grant');
    assert.equal((l['results'] as unknown[]).length, 1, world + ': lookup lists the grant only');
    assertStatus(await grant(c, limited, 'positive-op', permission('n-read-2', ['N'])), 'accepted', world + ': fresh-op positive');
    worlds[world] = { before: lookupShape(before), requested: shape(requested), after: lookupShape(after) };
    await c.close();
  }
  assert.deepEqual(worlds['hidden'], worlds['absent']);
});

test('BV9-K01 (domain gate): under a declared gap whose evidence covers the authorization domain only, the old restrict_use (content domain) is invisible and the legal grant under its id is admitted alike', async () => {
  const key = sourceKey({ messageId: '7100000000000002' });
  const membership = [member('N', key)];
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const path = dbPath('t20-k01-domain-' + world);
    const c = Child.start('t20-k01-domain-' + world + '-seed');
    assertStatus(await createStore(c, path, { fixtureAuthority: fixtureAuthority({ capabilities: [limitedControl(['grant', 'restrict_use'], ALL_DOMAINS)], sourceMembership: membership }) }), 'created');
    const n = await saveOriginal(c, 'short', key, OWNER_ARCHIVE);
    assertStatus(n, 'saved');
    assertStatus(await restrict(c, world === 'hidden' ? 'old-op' : 'padding-op', n['eventId'] as string), 'accepted');
    assertStatus(await revoke(c, OWNER_CONTROL, 'revoke-wide', ['owner-control']), 'accepted');
    await c.close();
    const r = Child.start('t20-k01-domain-' + world + '-recovered');
    const opened = await openStore(r, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-control', ['control'], ['control'], ['N'], ['owner-authorization']), evidence('ev-inspect', ['inspect'], ['diagnostic'], ['N'], ['owner-authorization'])], membership) });
    assertStatus(opened, 'opened');
    assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
    const limited = ctx({ purpose: 'control', capabilityRefs: ['limited-control'], recoveryEvidenceRefs: ['ev-control'] });
    const inspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'limited-control'], recoveryEvidenceRefs: ['ev-inspect', 'ev-control'] });
    const before = await lookup(r, inspect, 'old-op');
    assert.equal((before['operationLookup'] as Record<string, unknown>)['status'], 'not_found', world + ': content domain not covered');
    const requested = await grant(r, limited, 'old-op', permission('n-read', ['N']));
    assertStatus(requested, 'accepted', world + ': legal N grant under old-op admitted');
    assertStatus(await grant(r, limited, 'positive-op', permission('n-read-2', ['N'])), 'accepted');
    worlds[world] = { before: lookupShape(before), requested: shape(requested) };
    await r.close();
  }
  assert.deepEqual(worlds['hidden'], worlds['absent']);
});

test('BV9-K02: after a permission id was re-issued as N (decision D2), the old O revoke stays invisible to N-only coverage and the legal N revoke under its id is admitted as a new control, never as the old identity', async () => {
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const path = dbPath('t20-k02-' + world);
    const c = Child.start('t20-k02-' + world + '-seed');
    assertStatus(await createStore(c, path), 'created');
    assertStatus(await grant(c, OWNER_CONTROL, 'grant-O', permission('reuse', ['O'])), 'accepted');
    const old = await revoke(c, OWNER_CONTROL, world === 'hidden' ? 'secret-revoke' : 'padding-revoke', ['reuse']);
    assertStatus(old, 'accepted');
    assertStatus(await grant(c, OWNER_CONTROL, 'grant-N', permission('reuse', ['N'])), 'accepted', 're-issue as N');
    await c.close();
    const r = Child.start('t20-k02-' + world + '-recovered');
    const opened = await openStore(r, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-control', ['control'], ['control'], ['N'], ALL_DOMAINS), evidence('ev-inspect', ['inspect'], ['diagnostic'], ['N'], ALL_DOMAINS)], []) });
    assertStatus(opened, 'opened');
    const control = ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ['ev-control'] });
    const inspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ['ev-inspect', 'ev-control'] });
    const before = await lookup(r, inspect, 'secret-revoke');
    assert.equal((before['operationLookup'] as Record<string, unknown>)['status'], 'not_found', world + ': the O revoke is judged by the permission it revoked, outside N coverage');
    const requested = await revoke(r, control, 'secret-revoke', ['reuse']);
    assertStatus(requested, 'accepted', world + ': legal N revoke under secret-revoke is a new control');
    if (world === 'hidden') assert.notEqual(requested['controlId'], old['controlId'], 'the old O revoke identity is never returned');
    assertStatus(await grant(r, control, 'positive-op', permission('n-read-2', ['N'])), 'accepted');
    worlds[world] = { before: lookupShape(before), requested: shape(requested) };
    await r.close();
  }
  assert.deepEqual(worlds['hidden'], worlds['absent']);
});
