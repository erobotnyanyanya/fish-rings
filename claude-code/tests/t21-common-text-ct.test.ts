// Common text CT-01 / CT-02 / CT-03 as decided by the user on 2026-11-05 (records/DECISIONS-2026-11-05.md; the paired
// cases of records/COMMON-TEXT-PROPOSAL-seal-v10.md appendix B). CT-01: capabilities given at open ride only on the
// declared gap, need evidence on every call, leave no trace and may not reuse a known id. CT-02: operationLookup is an
// inspect call whose visibility follows the control rights the caller currently holds. CT-03: a permission may only be
// issued inside the issuer's own targets, judged statically (S03: the earlier present-set rule told the two worlds apart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_HISTORY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_INSPECT, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, pin, record, saveOriginal, sourceKey } from './harness.js';

const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const cap = (id: string, operations: string[], purposes: string[], targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture', ...extra });
const evidence = (id: string, operations: string[], purposes: string[], sets: string[], domains: string[] = ALL_DOMAINS): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations, purposes, coveredSourceSet: sets, coveredRuleDomains: domains, unresolvedDomains: [], permittedResetDomains: [] });
const SCOPE = { type: 'scope', scopeId: 'owner-test' };
const SETS = (ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = r['operationLookup'] as Record<string, unknown> | undefined;
  if (l === undefined) return { call: r['status'], code: r['code'] ?? null };
  return { status: l['status'], code: l['code'] ?? null, controlId: l['controlId'] ?? null, results: Array.isArray(l['results']) ? (l['results'] as unknown[]).length : null };
};
const grant = (c: Child, context: Record<string, unknown>, operationId: string, perm: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: ['owner'], permission: perm }, context);
const revoke = (c: Child, context: Record<string, unknown>, operationId: string, ids: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'revoke', targets: [], purposes: [], basisRefs: ['owner'], permissionIds: ids }, context);
const hold = (c: Child, operationId: string, id: string): Promise<Result> => c.send('acceptControl', { operationId, kind: 'hold', targets: [{ type: 'record', id }], purposes: ['history'], basisRefs: ['owner'], holdReason: 'fixture' }, OWNER_CONTROL);
const restrict = (c: Child, operationId: string, id: string, purposes: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes, basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);
const relationOn = (eventId: string): Record<string, unknown> => record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId }], resolution: 'resolved', basisRefs: [], supersedes: [], chainId: 'chain-owner' } });
const FIXTURE_OWNER_SAVE = cap('owner-save', ['save_original'], ['archive'], SCOPE);
const FIXTURE_OWNER_READ = cap('owner-read', ['read_original', 'read_relation'], ['history', 'conversation', 'proactive'], SCOPE);
const FIXTURE_OWNER_INSPECT = cap('owner-inspect', ['inspect'], ['diagnostic'], SCOPE);

// ------------------------------------------------------------------ CT-01

test('CT-01: an external capability given at open authorizes inside the declared gap only together with covering evidence, is listed by the open, and leaves no trace in the store', async () => {
  const keyN = sourceKey({ messageId: '7200000000000001' });
  const keyR1 = sourceKey({ messageId: '7200000000000002' });
  const keyR2 = sourceKey({ messageId: '7200000000000003' });
  const membership = [member('N', keyN), member('N', keyR1), member('N', keyR2)];
  const path = dbPath('t21-ct01-a');
  const c0 = Child.start('t21-ct01-a-seed');
  assertStatus(await createStore(c0, path, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }) }), 'created');
  const n = await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE);
  assertStatus(n, 'saved');
  assertStatus(await c0.close(), 'closed');

  const external = cap('ext-derive', ['derive', 'append_relation', 'read_original', 'read_relation'], ['interpretation'], SETS(['N']));
  const deriveEv = evidence('derive-ev', ['derive', 'append_relation', 'read_original', 'read_relation'], ['interpretation'], ['N']);
  const c = Child.start('t21-ct01-a-gap');
  const opened = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: { ...currentAuthority([deriveEv], membership), capabilities: [external] } });
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  assert.deepEqual(opened['externalCapabilityIds'], ['ext-derive'], 'the open lists the external capabilities it registered for this process');
  const withEvidence = ctx({ purpose: 'interpretation', capabilityRefs: ['ext-derive'], recoveryEvidenceRefs: ['derive-ev'] });
  const r1 = await c.send('appendOriginal', { record: relationOn(n['eventId'] as string), sourceKey: keyR1 }, withEvidence);
  assertStatus(r1, 'saved', 'external capability + covering evidence: the relation on N is saved');
  const withoutEvidence = ctx({ purpose: 'interpretation', capabilityRefs: ['ext-derive'], recoveryEvidenceRefs: [] });
  const r2 = await c.send('appendOriginal', { record: relationOn(n['eventId'] as string), sourceKey: keyR2 }, withoutEvidence);
  assertStatus(r2, 'rejected', 'the same external capability without the evidence authorizes nothing');
  assert.equal(r2['code'], 'recovery_coverage_missing');
  assertStatus(await c.close(), 'closed');

  // no trace: a later open without the capability does not know it, evidence or not
  const c2 = Child.start('t21-ct01-a-later');
  assertStatus(await openStore(c2, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([deriveEv], membership) }), 'opened');
  const r3 = await c2.send('appendOriginal', { record: relationOn(n['eventId'] as string), sourceKey: keyR2 }, withEvidence);
  assertStatus(r3, 'rejected', 'the external capability was never written: the next open does not know it');
  assert.equal(r3['code'], 'not_authorized');
  const look = await c2.send('inspectStatus', {}, OWNER_INSPECT);
  assert.equal(((look['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0', 'registering external capabilities never advances the control head');
  assertStatus(await c2.close(), 'closed');
});

test('CT-01: without a recoveryDeclaration the open refuses external capabilities; an id already known to the store (or repeated in the list) refuses the open; the store stays openable afterwards', async () => {
  const path = dbPath('t21-ct01-b');
  const c0 = Child.start('t21-ct01-b-seed');
  assertStatus(await createStore(c0, path), 'created');
  assertStatus(await c0.close(), 'closed');
  const external = cap('ext-read', ['read_original'], ['history'], SETS(['N']));
  const c = Child.start('t21-ct01-b');
  const noDecl = await openStore(c, path, { currentAuthorityEvidence: { ...currentAuthority([], []), capabilities: [external] } });
  assertStatus(noDecl, 'error', 'no declared gap: external capabilities would be a second authorization channel');
  assert.equal(noDecl['code'], 'external_capabilities_without_declaration');
  const knownId = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: { ...currentAuthority([], []), capabilities: [cap('owner-read', ['read_original'], ['history'], SETS(['N']))] } });
  assertStatus(knownId, 'error', 'owner-read is registered by the fixture: the open does not choose between two definitions');
  assert.equal(knownId['code'], 'external_capability_id_conflict');
  const repeated = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: { ...currentAuthority([], []), capabilities: [external, { ...external, purposes: ['conversation'] }] } });
  assertStatus(repeated, 'error');
  assert.equal(repeated['code'], 'external_capability_id_conflict');
  const plain = await openStore(c, path, { recoveryDeclaration: DECL });
  assertStatus(plain, 'opened', 'the refused opens left the store closed and unlocked');
  assert.equal(plain['externalCapabilityIds'], undefined, 'no external capabilities, no field');
  assertStatus(await c.close(), 'closed');
});

test('CT-01: an external capability for a scope the declaration lists as independent takes no part, exactly like a capability that does not exist; the fixture capability of that scope keeps working', async () => {
  const path = dbPath('t21-ct01-c');
  const c0 = Child.start('t21-ct01-c-seed');
  assertStatus(await createStore(c0, path), 'created');
  assertStatus(await c0.close(), 'closed');
  const groupExternal = { id: 'ext-group-read', issuer: 'fixture-independent-authority', principalRef: 'actor-group', scopeId: 'group-test', operations: ['read_original', 'read_relation'], purposes: ['history'], targets: { type: 'scope', scopeId: 'group-test' }, basis: 'explicit-audit-variation-of-fixed-fixture' };
  const c = Child.start('t21-ct01-c');
  const opened = await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: { ...currentAuthority([], []), capabilities: [groupExternal] } });
  assertStatus(opened, 'opened');
  assert.deepEqual(opened['externalCapabilityIds'], ['ext-group-read']);
  const viaExternal = await pin(c, ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'history', capabilityRefs: ['ext-group-read'] }));
  assertStatus(viaExternal, 'rejected', 'group-test is independent of the declared gap: the external capability does not apply there');
  assert.equal(viaExternal['code'], 'not_authorized');
  const viaGhost = await pin(c, ctx({ principalRef: 'actor-group', scopeId: 'group-test', purpose: 'history', capabilityRefs: ['ext-ghost'] }));
  assert.deepEqual(shape(viaExternal), shape(viaGhost), 'same answer as for a capability that does not exist');
  assertStatus(await pin(c, GROUP_HISTORY), 'pinned', 'the fixture capability of the independent scope works as before');
  assertStatus(await c.close(), 'closed');
});

test('CT-01: committed controls act on operations under an external capability as on any other: a restrict_use accepted before the gap still restricts the external reader for that purpose', async () => {
  const keyN = sourceKey({ messageId: '7200000000000004' });
  const membership = [member('N', keyN)];
  const path = dbPath('t21-ct01-d');
  const c0 = Child.start('t21-ct01-d-seed');
  assertStatus(await createStore(c0, path, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }) }), 'created');
  const n = await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE);
  assertStatus(n, 'saved');
  assertStatus(await restrict(c0, 'op-restrict-history', n['eventId'] as string, ['history']), 'accepted');
  assertStatus(await c0.close(), 'closed');
  const external = cap('ext-read', ['read_original', 'read_relation'], ['history', 'conversation'], SETS(['N']));
  const readEv = evidence('read-ev', ['read_original', 'read_relation'], ['history', 'conversation'], ['N']);
  const c = Child.start('t21-ct01-d');
  assertStatus(await openStore(c, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: { ...currentAuthority([readEv], membership), capabilities: [external] } }), 'opened');
  const history = ctx({ purpose: 'history', capabilityRefs: ['ext-read'], recoveryEvidenceRefs: ['read-ev'] });
  const pinned = await pin(c, history);
  assertStatus(pinned, 'pinned');
  const restricted = await c.send('readById', { readHandle: pinned['readHandle'], eventId: n['eventId'] }, history);
  assertStatus(restricted, 'restricted', 'the committed restrict_use for history applies to the external reader');
  assert.equal(restricted['code'], 'restricted_by_control');
  const conversation = ctx({ purpose: 'conversation', capabilityRefs: ['ext-read'], recoveryEvidenceRefs: ['read-ev'] });
  const pinned2 = await pin(c, conversation);
  assertStatus(pinned2, 'pinned');
  assertStatus(await c.send('readById', { readHandle: pinned2['readHandle'], eventId: n['eventId'] }, conversation), 'record', 'the unrestricted purpose reads');
  assertStatus(await c.close(), 'closed');
});

// ------------------------------------------------------------------ CT-02

test('CT-02: operationLookup is an inspect call; a control the caller still HOLDS a control right over is visible even when the call invokes owner-inspect only', async () => {
  const path = dbPath('t21-ct02-a');
  const c = Child.start('t21-ct02-a');
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: '7200000000000005' }), OWNER_ARCHIVE);
  assertStatus(a, 'saved');
  const h = await hold(c, 'H', a['eventId'] as string);
  assertStatus(h, 'accepted');
  assertStatus(await revoke(c, OWNER_CONTROL, 'V', ['owner-save', 'owner-read', 'owner-inspect']), 'accepted');
  const whileRevoked = await lookup(c, OWNER_INSPECT, 'H');
  assertStatus(whileRevoked, 'rejected', 'inspect itself is revoked: the call is refused');
  assert.equal(whileRevoked['code'], 'not_authorized');
  assertStatus(await grant(c, OWNER_CONTROL, 'g-save', FIXTURE_OWNER_SAVE), 'accepted');
  assertStatus(await grant(c, OWNER_CONTROL, 'g-read', FIXTURE_OWNER_READ), 'accepted');
  assertStatus(await grant(c, OWNER_CONTROL, 'g-inspect', FIXTURE_OWNER_INSPECT), 'accepted');
  const after = await lookup(c, ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect'] }), 'H');
  assertStatus(after, 'status');
  const l = after['operationLookup'] as Record<string, unknown>;
  assert.equal(l['status'], 'accepted', 'owner-control is held (never revoked): the hold is visible to the inspect-only call');
  assert.equal(l['controlId'], h['controlId']);
  assert.equal((l['results'] as unknown[]).length, 1);
  assertStatus(await c.close(), 'closed');
});

test('CT-02: once the control right is revoked the own earlier control is answered exactly like a never-used id, in the world where it exists and in the world where it does not', async () => {
  const worlds: Record<string, unknown> = {};
  for (const world of ['hidden', 'absent']) {
    const c = Child.start('t21-ct02-b-' + world);
    assertStatus(await createStore(c, dbPath('t21-ct02-b-' + world)), 'created');
    const a = await saveOriginal(c, 'short', sourceKey({ messageId: '7200000000000006' }), OWNER_ARCHIVE);
    assertStatus(a, 'saved');
    if (world === 'hidden') assertStatus(await hold(c, 'H', a['eventId'] as string), 'accepted');
    assertStatus(await revoke(c, OWNER_CONTROL, 'V', ['owner-control']), 'accepted', 'the owner revokes its own control capability');
    const inspect = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'] });
    const probed = lookupOf(await lookup(c, inspect, 'H'));
    const never = lookupOf(await lookup(c, inspect, 'never-used'));
    assert.deepEqual(probed, { status: 'not_found', code: null, controlId: null, results: null }, world + ': no held control right, nothing visible');
    assert.deepEqual(probed, never, world + ': same answer as for an id that was never used');
    worlds[world] = probed;
    assertStatus(await c.close(), 'closed');
  }
  assert.deepEqual(worlds['hidden'], worlds['absent']);
});

// ------------------------------------------------------------------ CT-03

test('CT-03 / S03: a source-set issuer cannot issue a scope-wide permission, and the answer does not depend on whether the scope holds material outside the issuer\'s sets; subsets are issued, supersets refused, a revoke of a scope-wide permission is unlocated like a nonexistent id', async () => {
  const keyN = sourceKey({ messageId: '7200000000000007' });
  const keyO = sourceKey({ messageId: '7200000000000008' });
  const limited = cap('limited-control', ['control'], ['control'], SETS(['N']), { allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS });
  const issuer = ctx({ purpose: 'control', capabilityRefs: ['limited-control'] });
  const worlds: Record<string, unknown> = {};
  for (const world of ['only-N', 'hidden-O']) {
    const c = Child.start('t21-ct03-a-' + world);
    assertStatus(await createStore(c, dbPath('t21-ct03-a-' + world), { fixtureAuthority: fixtureAuthority({ capabilities: [limited], sourceMembership: [member('N', keyN), member('O', keyO)] }) }), 'created');
    assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved');
    if (world === 'hidden-O') assertStatus(await saveOriginal(c, 'mixed', keyO, OWNER_ARCHIVE), 'saved', 'material outside the issuer\'s sets, which the issuer cannot read');
    const scopeWide = await grant(c, issuer, 'g-scope', cap('wider-scope', ['read_original', 'read_relation'], ['history'], SCOPE));
    assertStatus(scopeWide, 'rejected', world + ': an N-only issuer cannot issue a scope-wide permission');
    assert.equal(scopeWide['code'], 'recovery_coverage_missing');
    const chainWide = await grant(c, issuer, 'g-chain', cap('wider-chain', ['replace_relation'], ['interpretation'], { type: 'chain', chainId: 'chain-owner' }));
    assertStatus(chainWide, 'rejected', world + ': nor a chain-wide one');
    const superset = await grant(c, issuer, 'g-super', cap('n-and-o', ['read_original'], ['history'], SETS(['N', 'O'])));
    assertStatus(superset, 'rejected', world + ': nor a superset of its sets');
    const subset = await grant(c, issuer, 'g-sub', cap('n-only', ['read_original'], ['history'], SETS(['N'])));
    assertStatus(subset, 'accepted', world + ': a subset is issued');
    const revokeWide = await revoke(c, issuer, 'r-wide', ['owner-read']);
    assertStatus(revokeWide, 'needs_resolution', world + ': the scope-wide fixture permission is outside the issuer\'s targets');
    assert.equal(revokeWide['code'], 'permission_not_located');
    const revokeGhost = await revoke(c, issuer, 'r-ghost', ['no-such-permission']);
    assert.deepEqual({ ...revokeWide, operationId: null }, { ...revokeGhost, operationId: null }, world + ': unlocated like a nonexistent id');
    worlds[world] = { scopeWide: shape(scopeWide), chainWide: shape(chainWide), superset: shape(superset), subset: shape(subset), revokeWide: shape(revokeWide) };
    assertStatus(await c.close(), 'closed');
  }
  assert.deepEqual(worlds['only-N'], worlds['hidden-O'], 'the issuer learns nothing about material outside its sets');
});

test('CT-03: a scope-wide issuer issues a scope-wide permission outside a gap, and the permission works', async () => {
  const path = dbPath('t21-ct03-b');
  const c = Child.start('t21-ct03-b');
  assertStatus(await createStore(c, path), 'created');
  assertStatus(await saveOriginal(c, 'short', sourceKey({ messageId: '7200000000000009' }), OWNER_ARCHIVE), 'saved');
  assertStatus(await grant(c, OWNER_CONTROL, 'g-wide', cap('wide-read', ['read_original', 'read_relation'], ['history'], SCOPE)), 'accepted');
  assertStatus(await pin(c, ctx({ purpose: 'history', capabilityRefs: ['wide-read'] })), 'pinned');
  assertStatus(await c.close(), 'closed');
});
