// Gemini (agy cli) review of seal-v14 (2026-11-10) V14-NEW-01a / 01b, plus self-found S05 / S06 / S07 of the same class;
// scenarios ported 2026-11-10 from runner/scenarios/V14-NEW-01-2026-11-10.mjs. authorize() answered a scope-level question
// with the FIRST capability (and the first evidence entry) that passed the kind / rule-domain gate, and every later
// coverage check - record targets, the targets of the controls a release references, the permission a grant issues or a
// revoke acts on - was made against that one only, so whatever else the caller held or cited was shadowed by it.
// 01a: a principal holding two control capabilities over different source sets had a restriction admitted through the
// second one, then got not_found on operationLookup and a second control written on the same-parameter retry.
// 01b: the same with a source-set and a chain capability - the same-chain grant / revoke it had just had admitted looked up
// not_found and the retry was refused.
// S05: a reader invoking two source-set read capabilities saw the first one's sets only, the original lookup of an
// inspector invoking two source-set save capabilities found the first one's sets only, and (evidence side) a gap caller
// citing two evidence entries was covered by the first one only.
// S06 (inside the 01a case): a control is not a control target; naming one told an existing control from a missing id.
// S07 (inside the 01b case): a chain capability covers no record; a record named as a target of its grant was accepted
// when the record existed.
// The fix keeps every (capability, evidence) pair that passes the gate as a candidate of the decision. A record is covered
// when one candidate covers its set; a permission is contained when one single candidate contains all of it (CT-03: two
// capabilities, or two evidence entries, are never added up into one permission). The gate itself is unchanged: one
// capability must hold the kind and every rule domain the request touches. parseTargets refuses a control-typed target.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, OWNER_ARCHIVE, OWNER_CONTROL, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, pin, readAll, saveOriginal, sourceKey } from './harness.js';

const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const cap = (id: string, operations: string[], purposes: string[], targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture', ...extra });
const controlCap = (id: string, targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => cap(id, ['control'], ['control'], targets, { allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS, ...extra });
const setOf = (...ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const chainPerm = (id: string, chainId: string): Record<string, unknown> => cap(id, ['read_relation'], ['history'], { type: 'chain', chainId });
const setPerm = (id: string, ...ids: string[]): Record<string, unknown> => cap(id, ['read_original'], ['history'], setOf(...ids));
const evidence = (id: string, sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['read_original', 'read_relation', 'control', 'inspect'], purposes: ['history', 'control', 'diagnostic'], coveredSourceSet: sets, coveredRuleDomains: ALL_DOMAINS, unresolvedDomains: [], permittedResetDomains: [] });
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  const results = l['results'];
  return { status: l['status'], code: l['code'] ?? null, kind: l['kind'] ?? null, controlId: l['controlId'] ?? null, results: Array.isArray(results) ? results.length : null };
};
const outcome = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null });
const targetShape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, targets: r['targets'] ?? null });
const revokeShape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, permissionIds: r['permissionIds'] ?? null });
const idOf = (r: Result): string | null => {
  const id = r['controlId'];
  return typeof id === 'string' ? id : null;
};
const restrictRecord = (c: Child, operationId: string, id: unknown, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes: ['history'], basisRefs: ['explicit-record-limit'], applicability: { type: 'unbounded' } }, context);
const release = (c: Child, operationId: string, ids: unknown[], context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-owner-release'], referencedControlIds: ids }, context);
const grant = (c: Child, context: Record<string, unknown>, operationId: string, permission: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission }, context);
const revoke = (c: Child, context: Record<string, unknown>, operationId: string, ids: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'revoke', targets: [], purposes: [], basisRefs: [], permissionIds: ids }, context);
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);
const revokeOwnerControl = (c: Child, context: Record<string, unknown>): Promise<Result> => revoke(c, context, 'op-revoke-owner', ['owner-control']);

test('V14-NEW-01a: a caller holding two control capabilities (cap-N-content: sourceSet N; cap-O-all: sourceSet O) restricts record O invoking cap-O-all only, then sees it through operationLookup with the same controlId and a same-parameter retry is a duplicate (seal-v14: not_found, then a second control written); invoking both, restrictions on N and on O and one release over both are accepted; a record of set M and a missing id answer alike; two capabilities do not add up to the rule-domain gate; S06: a control named as a target is rejected/invalid_targets whether or not it exists', async () => {
  const keyN = sourceKey({ messageId: '7700000000000001' });
  const keyO = sourceKey({ messageId: '7700000000000002', installation: 'install-B' });
  const keyM = sourceKey({ messageId: '7700000000000003' });
  const capN = controlCap('cap-N-content', setOf('N'), { ruleDomains: ['owner-content', 'owner-authorization'] });
  const capO = controlCap('cap-O-all', setOf('O'));
  // a second principal whose two capabilities each hold one of the two class domains a record restriction needs
  const uContent = controlCap('u-ctl-content', setOf('N'), { principalRef: 'actor-unknown', ruleDomains: ['owner-content'] });
  const uAuth = controlCap('u-ctl-auth', setOf('N'), { principalRef: 'actor-unknown', ruleDomains: ['owner-authorization'] });
  const uSetN = controlCap('u-ctl-N', setOf('N'), { principalRef: 'actor-unknown' });
  const c = Child.start('t26-01a-split');
  assertStatus(await createStore(c, dbPath('t26-v14new01a'), { fixtureAuthority: fixtureAuthority({ capabilities: [capN, capO, uContent, uAuth, uSetN], sourceMembership: [member('N', keyN), member('O', keyO), member('M', keyM)] }) }), 'created', 'create with the split control capabilities added to the frozen table');
  const n = await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE);
  assertStatus(n, 'saved', 'N saved');
  const o = await saveOriginal(c, 'short', keyO, OWNER_ARCHIVE);
  assertStatus(o, 'saved', 'O saved');
  const m = await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE);
  assertStatus(m, 'saved', 'M saved');
  const ownerN = await restrictRecord(c, 'op-owner-N', n['eventId'], OWNER_CONTROL);
  assertStatus(ownerN, 'accepted', 'the full owner restricts record N');
  const ownerO = await restrictRecord(c, 'op-owner-O', o['eventId'], OWNER_CONTROL);
  assertStatus(ownerO, 'accepted', 'the full owner restricts record O');
  assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', 'owner-control revoked (the principal now holds cap-N-content and cap-O-all)');
  const callerO = ctx({ purpose: 'control', capabilityRefs: ['cap-O-all'] });
  const callerBoth = ctx({ purpose: 'control', capabilityRefs: ['cap-N-content', 'cap-O-all'] });
  const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'cap-N-content', 'cap-O-all'] });

  // the reviewer's chain: admitted through the second capability, then lookup and retry
  const first = await restrictRecord(c, 'op-split-O', o['eventId'], callerO);
  assertStatus(first, 'accepted', 'invoking cap-O-all only, the caller restricts record O');
  const seen = lookupOf(await lookup(c, inspector, 'op-split-O'));
  assert.deepEqual({ status: seen['status'], kind: seen['kind'], controlId: seen['controlId'], results: seen['results'] }, { status: 'accepted', kind: 'restrict_use', controlId: idOf(first), results: 1 }, 'the caller sees the restriction it just had admitted (seal-v14: not_found)');
  const again = await restrictRecord(c, 'op-split-O', o['eventId'], callerO);
  assert.deepEqual({ status: again['status'], controlId: idOf(again) }, { status: 'duplicate', controlId: idOf(first) }, 'a retry with the same parameters is a duplicate of the original identity (seal-v14: accepted - a second control written)');
  const after = lookupOf(await lookup(c, inspector, 'op-split-O'));
  assert.deepEqual(after['results'], 1, 'one control stands under the operation id after the retry (seal-v14: lookup still not_found)');

  // both capabilities invoked: neither shadows the other, whichever is listed first
  const bothO = await restrictRecord(c, 'op-both-O', o['eventId'], callerBoth);
  assertStatus(bothO, 'accepted', 'invoking both, a restriction on record O is accepted (seal-v14: needs_resolution/target_not_located)');
  const bothN = await restrictRecord(c, 'op-both-N', n['eventId'], callerBoth);
  assertStatus(bothN, 'accepted', 'invoking both, a restriction on record N is accepted');

  // releases: the referenced restriction on O is visible to the holder; one release over N and O is covered target by target
  const relO = await release(c, 'op-rel-O', [idOf(first) ?? 'ctl-missing'], callerO);
  assertStatus(relO, 'accepted', 'invoking cap-O-all only, the caller releases its restriction on O (seal-v14: needs_resolution/referenced_control_not_located)');
  const relBoth = await release(c, 'op-rel-NO', [idOf(ownerN), idOf(ownerO)], callerBoth);
  assertStatus(relBoth, 'accepted', 'invoking both, one release over the restrictions on N and on O is accepted (seal-v14: needs_resolution/referenced_control_not_located)');
  const relSeen = lookupOf(await lookup(c, inspector, 'op-rel-NO'));
  assert.deepEqual({ status: relSeen['status'], kind: relSeen['kind'], controlId: relSeen['controlId'] }, { status: 'accepted', kind: 'release_restriction', controlId: idOf(relBoth) }, 'the caller sees that release');
  const relAgain = await release(c, 'op-rel-NO', [idOf(ownerN), idOf(ownerO)], callerBoth);
  assert.deepEqual({ status: relAgain['status'], controlId: idOf(relAgain) }, { status: 'duplicate', controlId: idOf(relBoth) }, 'its retry is a duplicate of the original identity');

  // what stays refused
  const hiddenM = targetShape(await restrictRecord(c, 'op-neg-M', m['eventId'], callerBoth));
  const absent = targetShape(await restrictRecord(c, 'op-neg-X', 'evt-does-not-exist', callerBoth));
  assert.deepEqual(hiddenM, { status: 'needs_resolution', code: 'target_not_located', targets: [null] }, 'a record of set M (inside neither capability) is answered as unlocated');
  assert.deepEqual(hiddenM, absent, '... exactly like an id that does not exist');
  const spanM = await release(c, 'op-neg-rel', [idOf(ownerN), 'ctl-does-not-exist'], callerBoth);
  assert.deepEqual(outcome(spanM), { status: 'needs_resolution', code: 'referenced_control_not_located' }, 'a release naming a visible restriction and a missing one is unlocated');
  const stitched = await restrictRecord(c, 'op-neg-domains', n['eventId'], ctx({ principalRef: 'actor-unknown', purpose: 'control', capabilityRefs: ['u-ctl-content', 'u-ctl-auth'] }));
  assert.deepEqual(outcome(stitched), { status: 'rejected', code: 'not_authorized' }, 'two capabilities each holding one of the two class domains do not add up to the gate');

  // S06 (self-found): a control is not a control target (E0-AI-01 names record / anchor / action / commitment /
  // ruleDomain); naming one must not tell a control the caller cannot see from an id that does not exist
  const viewer = ctx({ principalRef: 'actor-unknown', purpose: 'control', capabilityRefs: ['u-ctl-N'] });
  const onControl = (operationId: string, id: unknown): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'control', id }], purposes: ['history'], basisRefs: ['probe'], applicability: { type: 'unbounded' } }, viewer);
  const viaHidden = outcome(await onControl('op-probe-hidden', idOf(ownerO)));
  const viaAbsent = outcome(await onControl('op-probe-absent', 'ctl-does-not-exist'));
  assert.deepEqual(viaHidden, { status: 'rejected', code: 'invalid_targets' }, 'a control named as a target is refused as an invalid target (seal-v14: accepted when the control exists)');
  assert.deepEqual(viaHidden, viaAbsent, '... whether or not that control exists (seal-v14: needs_resolution/target_not_located when it does not)');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V14-NEW-01b: a caller holding sourceSet N, sourceSet O and chain-model control capabilities (owner-control revoked) issues a same-chain permission invoking the chain capability only, then sees the grant through operationLookup and a same-parameter retry is a duplicate (seal-v14: not_found, then rejected); the revoke likewise; invoking all three, permissions on N, on O and on the same chain are accepted; one permission over N and O, set M, another chain and scope-wide stay refused; a revoke outside the three and a missing id answer alike; S07: a record named as a target of the chain issuer\'s grant is unlocated whether or not it exists', async () => {
  const keyO = sourceKey({ messageId: '7700000000000021', installation: 'install-B' });
  const capSetN = controlCap('cap-set-N', setOf('N'));
  const capSetO = controlCap('cap-set-O', setOf('O'));
  const chainControl = controlCap('ct-chain-control', { type: 'chain', chainId: 'chain-model' });
  const c = Child.start('t26-01b-issuers');
  assertStatus(await createStore(c, dbPath('t26-v14new01b'), { fixtureAuthority: fixtureAuthority({ capabilities: [capSetN, capSetO, chainControl], sourceMembership: [member('O', keyO)] }) }), 'created', 'create with the synthetic issuer capabilities added to the frozen table');
  const o = await saveOriginal(c, 'short', keyO, OWNER_ARCHIVE);
  assertStatus(o, 'saved', 'a record of set O saved');
  assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', 'owner-control revoked (no scope-wide control capability is left to this principal)');
  const chainIssuer = ctx({ purpose: 'control', capabilityRefs: ['ct-chain-control'] });
  const all = ctx({ purpose: 'control', capabilityRefs: ['cap-set-N', 'cap-set-O', 'ct-chain-control'] });
  const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'cap-set-N', 'cap-set-O', 'ct-chain-control'] });

  // the reviewer's chain: a same-chain grant and its revoke, each followed by lookup and retry
  const g = await grant(c, chainIssuer, 'op-same-chain', chainPerm('ct-same-chain', 'chain-model'));
  assertStatus(g, 'accepted', 'invoking the chain capability only, the same-chain grant is accepted');
  const gSeen = lookupOf(await lookup(c, inspector, 'op-same-chain'));
  assert.deepEqual({ status: gSeen['status'], kind: gSeen['kind'], controlId: gSeen['controlId'] }, { status: 'accepted', kind: 'grant', controlId: idOf(g) }, 'the issuer sees the grant it just had admitted (seal-v14: not_found)');
  const gAgain = await grant(c, chainIssuer, 'op-same-chain', chainPerm('ct-same-chain', 'chain-model'));
  assert.deepEqual({ status: gAgain['status'], controlId: idOf(gAgain) }, { status: 'duplicate', controlId: idOf(g) }, 'the grant retried with the same parameters is a duplicate of the original identity (seal-v14: rejected)');
  const r = await revoke(c, chainIssuer, 'op-rev-chain', ['ct-same-chain']);
  assertStatus(r, 'accepted', 'the same-chain revoke is accepted');
  const rSeen = lookupOf(await lookup(c, inspector, 'op-rev-chain'));
  assert.deepEqual({ status: rSeen['status'], kind: rSeen['kind'], controlId: rSeen['controlId'] }, { status: 'accepted', kind: 'revoke', controlId: idOf(r) }, 'the issuer sees the revoke it just had admitted (seal-v14: not_found)');
  const rAgain = await revoke(c, chainIssuer, 'op-rev-chain', ['ct-same-chain']);
  assert.deepEqual({ status: rAgain['status'], controlId: idOf(rAgain) }, { status: 'duplicate', controlId: idOf(r) }, 'the revoke retried with the same parameters is a duplicate of the original identity (seal-v14: needs_resolution)');

  // all three invoked: each permission is contained in one of them, none shadows another
  assertStatus(await grant(c, all, 'op-perm-N', setPerm('ct-perm-N', 'N')), 'accepted', 'invoking all three, a permission on set N is accepted');
  assertStatus(await grant(c, all, 'op-perm-O', setPerm('ct-perm-O', 'O')), 'accepted', 'invoking all three, a permission on set O is accepted (seal-v14: rejected/recovery_coverage_missing)');
  assertStatus(await grant(c, all, 'op-perm-chain', chainPerm('ct-perm-chain', 'chain-model')), 'accepted', 'invoking all three, a permission on the same chain is accepted (seal-v14: rejected/recovery_coverage_missing)');

  // what stays refused: containment is in ONE capability, and nothing outside the three
  const refused = { status: 'rejected', code: 'recovery_coverage_missing' };
  assert.deepEqual(outcome(await grant(c, all, 'op-neg-NO', setPerm('ct-perm-NO', 'N', 'O'))), refused, 'one permission over N and O is contained in no single capability');
  assert.deepEqual(outcome(await grant(c, all, 'op-neg-M', setPerm('ct-perm-M', 'M'))), refused, 'a permission on set M is refused');
  assert.deepEqual(outcome(await grant(c, all, 'op-neg-chain', chainPerm('ct-perm-other', 'chain-owner'))), refused, 'a permission on another chain is refused');
  assert.deepEqual(outcome(await grant(c, all, 'op-neg-scope', cap('ct-perm-scope', ['read_original'], ['history'], { type: 'scope', scopeId: 'owner-test' }))), refused, 'a scope-wide permission is refused');
  const outside = revokeShape(await revoke(c, all, 'op-neg-rev-scope', ['owner-read']));
  const missing = revokeShape(await revoke(c, all, 'op-neg-rev-missing', ['ct-does-not-exist']));
  assert.deepEqual(outside, { status: 'needs_resolution', code: 'permission_not_located', permissionIds: [null] }, 'revoking a scope-wide fixture permission is answered as unlocated');
  assert.deepEqual(outside, missing, '... exactly like an id that does not exist');

  // S07 (self-found): a chain capability covers no record - a record named as a target of its grant is unlocated
  // whether or not it exists (since seal-v14 a chain capability passes the gate for grant / revoke)
  const withTarget = (operationId: string, permId: string, id: unknown): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [{ type: 'record', id }], purposes: [], basisRefs: [], permission: chainPerm(permId, 'chain-model') }, chainIssuer);
  const existing = targetShape(await withTarget('op-probe-record', 'ct-probe-1', o['eventId']));
  const absentRecord = targetShape(await withTarget('op-probe-absent', 'ct-probe-2', 'evt-does-not-exist'));
  assert.deepEqual(existing, { status: 'needs_resolution', code: 'target_not_located', targets: [null] }, 'a record named as a target of a chain issuer\'s grant is unlocated (seal-v14: accepted when the record exists)');
  assert.deepEqual(existing, absentRecord, '... exactly like a record that does not exist');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V14-NEW-01 S05: a reader invoking two source-set read capabilities (N, O) reads both sets by page and by id, in either listing order (seal-v14: N only), and one set when invoking one; a record of set M and a missing id are refused alike; an inspector invoking two source-set save capabilities finds the originals of both sets (seal-v14: O not_found), a set-M original and a never-saved source key are not_found alike', async () => {
  const keyN = sourceKey({ messageId: '7700000000000011' });
  const keyO = sourceKey({ messageId: '7700000000000012', installation: 'install-B' });
  const keyM = sourceKey({ messageId: '7700000000000013' });
  const keyX = sourceKey({ messageId: '7700000000000019' });
  const u = { principalRef: 'actor-unknown' };
  const caps = [
    cap('u-read-N', ['read_original', 'read_relation'], ['history'], setOf('N'), u),
    cap('u-read-O', ['read_original', 'read_relation'], ['history'], setOf('O'), u),
    cap('u-inspect', ['inspect'], ['diagnostic'], { type: 'scope', scopeId: 'owner-test' }, u),
    cap('u-save-N', ['save_original'], ['archive'], setOf('N'), u),
    cap('u-save-O', ['save_original'], ['archive'], setOf('O'), u),
  ];
  const c = Child.start('t26-s05-reader');
  assertStatus(await createStore(c, dbPath('t26-v14new01s05'), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: [member('N', keyN), member('O', keyO), member('M', keyM)] }), testIdSequence: ['orig-N', 'orig-O', 'orig-M'] }), 'created', 'create with split read / save capabilities for a second principal');
  assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c, 'short', keyO, OWNER_ARCHIVE), 'saved', 'O saved');
  assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  const reader = (...refs: string[]): Record<string, unknown> => ctx({ principalRef: 'actor-unknown', purpose: 'history', capabilityRefs: refs });
  const ids = async (context: Record<string, unknown>): Promise<unknown[]> => (await readAll(c, context)).items.map((i) => i['eventId']);
  assert.deepEqual(await ids(reader('u-read-N', 'u-read-O')), ['orig-N', 'orig-O'], 'invoking both read capabilities, the page lists N and O (seal-v14: N only)');
  assert.deepEqual(await ids(reader('u-read-O', 'u-read-N')), ['orig-N', 'orig-O'], 'listed the other way round, the page is the same (seal-v14: N only)');
  assert.deepEqual(await ids(reader('u-read-N')), ['orig-N'], 'invoking the N capability only, the page lists N');
  assert.deepEqual(await ids(reader('u-read-O')), ['orig-O'], 'invoking the O capability only, the page lists O');
  const both = reader('u-read-N', 'u-read-O');
  const pinned = await pin(c, both);
  assertStatus(pinned, 'pinned', 'pin with both read capabilities');
  const byId = async (eventId: string): Promise<Record<string, unknown>> => {
    const r = await c.send('readById', { readHandle: pinned['readHandle'], eventId }, both);
    return { status: r['status'], code: r['code'] ?? null, eventId: r['eventId'] ?? null };
  };
  assert.deepEqual(await byId('orig-N'), { status: 'record', code: null, eventId: 'orig-N' }, 'readById of the N record');
  assert.deepEqual(await byId('orig-O'), { status: 'record', code: null, eventId: 'orig-O' }, 'readById of the O record (seal-v14: rejected/not_authorized)');
  const hiddenM = await byId('orig-M');
  assert.deepEqual(hiddenM, { status: 'rejected', code: 'not_authorized', eventId: null }, 'readById of the M record is refused');
  assert.deepEqual(hiddenM, await byId('evt-does-not-exist'), '... exactly like an id that does not exist');

  const inspector = ctx({ principalRef: 'actor-unknown', purpose: 'diagnostic', capabilityRefs: ['u-inspect', 'u-save-N', 'u-save-O'] });
  const original = async (key: Record<string, string | null>): Promise<Record<string, unknown>> => {
    const r = await c.send('inspectStatus', { operationLookup: { sourceKey: key } }, inspector);
    const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
    return { status: l['status'] ?? null, eventId: l['eventId'] ?? null };
  };
  assert.deepEqual(await original(keyN), { status: 'saved', eventId: 'orig-N' }, 'original lookup of the N record');
  assert.deepEqual(await original(keyO), { status: 'saved', eventId: 'orig-O' }, 'original lookup of the O record (seal-v14: not_found)');
  const lookM = await original(keyM);
  assert.deepEqual(lookM, { status: 'not_found', eventId: null }, 'original lookup of the M record is not_found');
  assert.deepEqual(lookM, await original(keyX), '... exactly like a source key never saved');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V14-NEW-01 S05 (evidence side): under a gap a caller citing two evidence entries (ev-N covers N only, ev-O covers O only) reads both sets in either citing order (seal-v14: the first cited only) and one set when citing one; a restriction on record O is accepted (seal-v14: needs_resolution/target_not_located); a record of set M and a missing id are unlocated alike; a permission on set O is accepted, one permission over N and O is contained in no single evidence entry (rejected/recovery_coverage_missing)', async () => {
  const keyN = sourceKey({ messageId: '7700000000000031' });
  const keyO = sourceKey({ messageId: '7700000000000032', installation: 'install-B' });
  const keyM = sourceKey({ messageId: '7700000000000033' });
  const membership = [member('N', keyN), member('O', keyO), member('M', keyM)];
  const db = dbPath('t26-v14new01s05gap');
  const c0 = Child.start('t26-s05gap-seed');
  assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-O', 'orig-M'] }), 'created', 'create');
  assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c0, 'short', keyO, OWNER_ARCHIVE), 'saved', 'O saved');
  assertStatus(await saveOriginal(c0, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  assertStatus(await c0.close(), 'closed', 'seed close');
  const c = Child.start('t26-s05gap-gap');
  assertStatus(await openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-N', ['N']), evidence('ev-O', ['O'])], membership) }), 'opened', 'gap open with two evidence entries, one per set');
  const reader = (...refs: string[]): Record<string, unknown> => ctx({ purpose: 'history', capabilityRefs: ['owner-read'], recoveryEvidenceRefs: refs });
  const ids = async (context: Record<string, unknown>): Promise<unknown[]> => (await readAll(c, context)).items.map((i) => i['eventId']);
  assert.deepEqual(await ids(reader('ev-N', 'ev-O')), ['orig-N', 'orig-O'], 'citing both evidence entries, the page lists N and O (seal-v14: N only)');
  assert.deepEqual(await ids(reader('ev-O', 'ev-N')), ['orig-N', 'orig-O'], 'cited the other way round, the page is the same (seal-v14: O only)');
  assert.deepEqual(await ids(reader('ev-N')), ['orig-N'], 'citing ev-N only, the page lists N');
  assert.deepEqual(await ids(reader('ev-O')), ['orig-O'], 'citing ev-O only, the page lists O');
  const controller = ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ['ev-N', 'ev-O'] });
  assertStatus(await restrictRecord(c, 'op-gap-O', 'orig-O', controller), 'accepted', 'citing both, a restriction on record O is accepted (seal-v14: needs_resolution/target_not_located)');
  const hiddenM = targetShape(await restrictRecord(c, 'op-gap-M', 'orig-M', controller));
  assert.deepEqual(hiddenM, { status: 'needs_resolution', code: 'target_not_located', targets: [null] }, 'a record of set M (inside neither evidence entry) is answered as unlocated');
  assert.deepEqual(hiddenM, targetShape(await restrictRecord(c, 'op-gap-X', 'evt-does-not-exist', controller)), '... exactly like an id that does not exist');
  assertStatus(await grant(c, controller, 'op-gap-perm-O', setPerm('ct-gap-perm-O', 'O')), 'accepted', 'citing both, a permission on set O is accepted (seal-v14: rejected/recovery_coverage_missing)');
  assert.deepEqual(outcome(await grant(c, controller, 'op-gap-perm-NO', setPerm('ct-gap-perm-NO', 'N', 'O'))), { status: 'rejected', code: 'recovery_coverage_missing' }, 'one permission over N and O is contained in no single evidence entry');
  assertStatus(await c.close(), 'closed', 'close');
});
