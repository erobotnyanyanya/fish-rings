// Codex review of seal-v13 (2026-11-05, common-runner/audit/ct-seal-v13-review-20261105, CT-V13-01; scenarios ported
// 2026-11-08 from runner/scenarios/CT-V13-01-2026-11-08.mjs): the common text CT-03 (ACCEPTANCE-INTERFACE.md L66) lets a
// chain issuer issue permissions on its own chain, judged by static containment and never by the records the scope holds.
// seal-v13 fixed the control gate's target to `scope`, which no chain capability matched, and permissionEffectCovered
// accepted scope capabilities only - so a legitimate same-chain grant was refused (rejected/not_authorized) while the scope
// issuer's identical grant was accepted. Fix: the gate and the containment check accept a chain capability for permissions
// on its own chain. Paired regression: same-chain grant allowed / other-chain grant refused / scope issuer still allowed /
// same-chain revoke allowed / revoke outside the issuer's chain or of a missing id answered alike (needs_resolution with a
// null placeholder). The chain issuer's gap-period grant stays refused (finite evidence never covers a whole chain), and a
// chain capability still passes no gate for record-level control kinds (CT-03 defines issuance only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, saveOriginal, sourceKey } from './harness.js';

const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const cap = (id: string, operations: string[], purposes: string[], targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture', ...extra });
// the reviewer's synthetic capability: owner-control with its targets changed to the model chain (everything else equal)
const CHAIN_CONTROL = cap('ct-chain-control', ['control'], ['control'], { type: 'chain', chainId: 'chain-model' }, { allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS });
const chainPerm = (id: string, chainId: string): Record<string, unknown> => cap(id, ['read_relation'], ['history'], { type: 'chain', chainId });
const evidence = (id: string, sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control', 'inspect'], purposes: ['control', 'diagnostic'], coveredSourceSet: sets, coveredRuleDomains: ALL_DOMAINS, unresolvedDomains: [], permittedResetDomains: [] });
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, permissionIds: r['permissionIds'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  return { status: l['status'], code: l['code'] ?? null, kind: l['kind'] ?? null, controlId: l['controlId'] ?? null };
};
const grant = (c: Child, context: Record<string, unknown>, operationId: string, perm: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission: perm }, context);
const revoke = (c: Child, context: Record<string, unknown>, operationId: string, ids: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'revoke', targets: [], purposes: [], basisRefs: [], permissionIds: ids }, context);
const hold = (c: Child, context: Record<string, unknown>, operationId: string, id: unknown): Promise<Result> => c.send('acceptControl', { operationId, kind: 'hold', targets: [{ type: 'record', id }], purposes: ['history'], basisRefs: [], holdReason: 'fixture' }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);

test('CT-V13-01: a chain-model issuer is refused a chain-owner permission and granted a chain-model one; the scope issuer stays allowed; source-set / scope-wide permissions by the chain issuer are refused; same-chain revoke is accepted; revoking a scope-wide fixture permission, another chain\'s permission or a missing id answer alike (needs_resolution/permission_not_located, [null])', async () => {
  const c = Child.start('t24-chain');
  assertStatus(await createStore(c, dbPath('t24-ct-v13-01'), { fixtureAuthority: fixtureAuthority({ capabilities: [CHAIN_CONTROL] }) }), 'created', 'create with the synthetic chain control capability added to the frozen table');
  const chainIssuer = ctx({ purpose: 'control', capabilityRefs: ['ct-chain-control'] });
  // the reviewer's three requests, in its order
  const other = await grant(c, chainIssuer, 'other-chain', chainPerm('ct-other-chain', 'chain-owner'));
  assertStatus(other, 'rejected', 'chain-model issuer → chain-owner permission is refused');
  const same = await grant(c, chainIssuer, 'same-chain', chainPerm('ct-same-chain', 'chain-model'));
  assertStatus(same, 'accepted', 'chain-model issuer → chain-model permission is accepted (CT-V13-01: seal-v13 answered rejected/not_authorized)');
  const sameId = same['controlId'];
  assert.ok(typeof sameId === 'string' && sameId.length > 0, 'the accepted same-chain grant carries a controlId');
  const scopePositive = await grant(c, OWNER_CONTROL, 'scope-positive', chainPerm('ct-scope-chain', 'chain-model'));
  assertStatus(scopePositive, 'accepted', 'scope issuer → chain-model permission stays accepted');
  // the chain issuer sees its own grant through operationLookup (visibility follows held control rights, CT-02)
  const seen = lookupOf(await lookup(c, ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'ct-chain-control'] }), 'same-chain'));
  assert.deepEqual({ status: seen['status'], kind: seen['kind'], controlId: seen['controlId'] }, { status: 'accepted', kind: 'grant', controlId: sameId ?? null }, 'the chain issuer sees its own same-chain grant');
  // containment negatives: nothing outside the chain
  const setPerm = await grant(c, chainIssuer, 'chain-to-set', cap('ct-chain-to-set', ['read_original'], ['history'], { type: 'sourceSet', ids: ['N'] }));
  assertStatus(setPerm, 'rejected', 'chain issuer → source-set permission is refused');
  const scopePerm = await grant(c, chainIssuer, 'chain-to-scope', cap('ct-chain-to-scope', ['read_original'], ['history'], { type: 'scope', scopeId: 'owner-test' }));
  assertStatus(scopePerm, 'rejected', 'chain issuer → scope-wide permission is refused');
  // revoke pairs: inside the chain located, outside / missing alike
  const revokeSame = await revoke(c, chainIssuer, 'revoke-same-chain', ['ct-same-chain']);
  assertStatus(revokeSame, 'accepted', 'chain issuer revokes its same-chain permission');
  const otherByScope = await grant(c, OWNER_CONTROL, 'scope-other-chain', chainPerm('ct-other-by-scope', 'chain-owner'));
  assertStatus(otherByScope, 'accepted', 'scope issuer issues a chain-owner permission (to be probed by the chain issuer)');
  const revokeOther = shape(await revoke(c, chainIssuer, 'revoke-other-chain', ['ct-other-by-scope']));
  const revokeScopeWide = shape(await revoke(c, chainIssuer, 'revoke-scope-wide', ['owner-read']));
  const revokeMissing = shape(await revoke(c, chainIssuer, 'revoke-missing', ['no-such-permission']));
  assert.deepEqual(revokeOther, { status: 'needs_resolution', code: 'permission_not_located', permissionIds: [null] }, 'revoke of a permission on another chain is unlocated');
  assert.deepEqual(revokeScopeWide, { status: 'needs_resolution', code: 'permission_not_located', permissionIds: [null] }, 'revoke of a scope-wide fixture permission is unlocated');
  assert.deepEqual(revokeMissing, revokeOther, 'revoke of a missing id has the same shape');
  // the other-chain permission is still in force: the scope issuer revokes it
  assertStatus(await revoke(c, OWNER_CONTROL, 'scope-revoke-other', ['ct-other-by-scope']), 'accepted', 'the scope issuer revokes the chain-owner permission the chain issuer could not locate');
  assertStatus(await c.close(), 'closed', 'close');
});

test('CT-V13-01 adjacent: under a gap the chain issuer citing control evidence that covers a finite source set is refused a same-chain permission (rejected/recovery_coverage_missing), as is the scope issuer, alike whether or not material outside the evidence\'s set exists; on a normal store a chain capability still fails the gate for a record-level hold (rejected/not_authorized)', async () => {
  const keyN = sourceKey({ messageId: '7500000000000001' });
  const keyO = sourceKey({ messageId: '7500000000000002', installation: 'install-B' });
  const worlds: Record<string, unknown> = {};
  for (const world of ['only-N', 'hidden-O']) {
    const membership = [member('N', keyN), member('O', keyO)];
    const db = dbPath('t24-ct-v13-01-gap-' + world);
    const c0 = Child.start('t24-seed-' + world);
    assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ capabilities: [CHAIN_CONTROL], sourceMembership: membership }) }), 'created', world + ' create');
    const n = await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE);
    assertStatus(n, 'saved', world + ' N saved');
    if (world === 'hidden-O') assertStatus(await saveOriginal(c0, 'short', keyO, OWNER_ARCHIVE), 'saved', world + ' O saved');
    // normal store: a chain control capability covers no record, so a record-level hold passes no gate (unchanged)
    const holdByChain = await hold(c0, ctx({ purpose: 'control', capabilityRefs: ['ct-chain-control'] }), 'chain-hold', n['eventId']);
    assert.deepEqual({ status: holdByChain['status'], code: holdByChain['code'] ?? null }, { status: 'rejected', code: 'not_authorized' }, world + ' a record-level hold by the chain capability is refused at the gate');
    assertStatus(await c0.close(), 'closed', world + ' seed close');
    const c = Child.start('t24-gap-' + world);
    assertStatus(await openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-N', ['N'])], membership) }), 'opened', world + ' gap open');
    const chainIssuerGap = ctx({ purpose: 'control', capabilityRefs: ['ct-chain-control'], recoveryEvidenceRefs: ['ev-N'] });
    const sameGap = await grant(c, chainIssuerGap, 'same-chain-gap', chainPerm('ct-same-chain-gap', 'chain-model'));
    assert.deepEqual({ status: sameGap['status'], code: sameGap['code'] ?? null }, { status: 'rejected', code: 'recovery_coverage_missing' }, world + ' same-chain grant under a gap on finite evidence is refused');
    const scopeGap = await grant(c, ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ['ev-N'] }), 'scope-chain-gap', chainPerm('ct-scope-chain-gap', 'chain-model'));
    assert.deepEqual({ status: scopeGap['status'], code: scopeGap['code'] ?? null }, { status: 'rejected', code: 'recovery_coverage_missing' }, world + ' the scope issuer cannot issue a chain-wide permission on finite evidence either');
    worlds[world] = { hold: { status: holdByChain['status'], code: holdByChain['code'] ?? null }, sameGap: { status: sameGap['status'], code: sameGap['code'] ?? null }, scopeGap: { status: scopeGap['status'], code: scopeGap['code'] ?? null } };
    assertStatus(await c.close(), 'closed', world + ' close');
  }
  assert.deepEqual(worlds['only-N'], worlds['hidden-O'], 'only-N and hidden-O answer alike');
});
