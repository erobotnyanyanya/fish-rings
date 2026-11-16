// Gemini (agy cli) review of seal-v16 (report dated 2026-11-10, received 2026-11-11) V16-NEW-01 / 02 / 03, plus self-found
// S08 / S09 / S10 / S11 / S12 / S13 of the same classes; scenarios ported 2026-11-11 from runner/scenarios/V16-NEW-2026-11-11.mjs.
// 01a: a write that uses a source of another set was refused whenever the caller's rights over the two sets came from two
//      capabilities, or inside a gap from two evidence entries: the write decision, made for the new record's set, was
//      asked to cover the source's set as well. The write right authorizes the operation itself (CT-08); a source needs a
//      held read right and the derive right, each asked over the source's own set.
// 01b: on the read side a record's visibility was first asked of the decision of the stream being read, which hid a
//      relation of O from a reader holding read_relation over O and read_original over the target's set N; on the write
//      side a basis reference naming a relation the caller cannot read as a whole refused the write, a missing id did not.
// 02a: a correct whose replacement lies outside the caller's coverage stayed visible to that caller.
// 02b: a control accepted with resetRuleDomains stayed visible to a gap caller whose evidence permits no reset.
// 02c: a release was accepted although its capability did not hold the rule domain of the restriction it referenced.
// 03:  the three stand-in failure hooks were counted one after another; the one that fired left the later ones uncounted.
// S08: a damaged record named as a relation target answered target_corrupted before the caller's read right was asked.
// S09: a damaged record outside the reader's covered sets was counted in the page's filtered count.
// S10: an opaque basis string was shown to a reader whole-scope for originals only, while one naming a relation that
//      reader cannot read was filtered - which told it the relation exists.
// S11: a restricted relation whose target is hidden from the caller was answered as restricted (counted, named) instead of
//      as hidden: the record's own restriction was looked at before its targets.
// S12: inside a gap a relation naming an existing target outside the caller's coverage could be refused with the code
//      for missing derive coverage where one naming a missing id was refused not_authorized, or the other way round.
// S13: a relation whose own target is hidden from the caller could be superseded by that caller (saved), where naming a
//      missing id in supersedes is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { Child, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, type Result, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, openStore, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId } from './harness.js';

const ALL_KINDS = ['correct', 'hold', 'resolve_hold', 'restrict_use', 'release_restriction', 'grant', 'revoke', 'cancel_commitment', 'stop_action'];
const ALL_DOMAINS = ['owner-content', 'owner-actions', 'owner-authorization'];
const SCOPE = { type: 'scope', scopeId: 'owner-test' };
const U = 'actor-unknown';
const WRITE_OPS = ['save_original', 'append_relation', 'derive', 'read_original', 'read_relation'];
const WRITE_PURPOSES = ['archive', 'interpretation', 'history'];
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const cap = (id: string, principalRef: string, operations: string[], purposes: string[], targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef, scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture', ...extra });
const controlCap = (id: string, principalRef: string, targets: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => cap(id, principalRef, ['control'], ['control'], targets, { allowedKinds: ALL_KINDS, ruleDomains: ALL_DOMAINS, ...extra });
const setOf = (...ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const outcome = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null });
const idOf = (r: Result): string | null => {
  const id = r['controlId'];
  return typeof id === 'string' ? id : null;
};
const lookupOf = (r: Result): Record<string, unknown> => {
  const l = (r['operationLookup'] ?? {}) as Record<string, unknown>;
  const results = l['results'];
  return { status: l['status'], code: l['code'] ?? null, kinds: Array.isArray(results) ? results.map((x) => (x as Record<string, unknown>)['kind']) : null };
};
const lookup = (c: Child, context: Record<string, unknown>, operationId: string): Promise<Result> => c.send('inspectStatus', { operationLookup: { operationId } }, context);
const restrictRecord = (c: Child, operationId: string, id: unknown, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes: ['history'], basisRefs: ['explicit-record-limit'], applicability: { type: 'unbounded' } }, context);
const restrictDomain = (c: Child, operationId: string, domain: string, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'restrict_use', targets: [{ type: 'ruleDomain', id: domain }], purposes: ['proactive'], basisRefs: ['explicit-domain-limit'], applicability: { type: 'unbounded' } }, context);
const release = (c: Child, operationId: string, ids: unknown[], context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-release'], referencedControlIds: ids }, context);
const revokeOwnerControl = (c: Child, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId: 'op-revoke-owner', kind: 'revoke', targets: [], purposes: [], basisRefs: [], permissionIds: ['owner-control'] }, context);
const relationTo = (writer: string, target: string): Record<string, unknown> => record('feedback', { kind: 'relation', writer, speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: target }], resolution: 'resolved', basisRefs: [], supersedes: [], chainId: 'chain-owner' } });
const appendRelation = (c: Child, writer: string, localOperationId: string, target: string, context: Record<string, unknown>): Promise<Result> => c.send('appendOriginal', { record: relationTo(writer, target), localOperationId }, context);
const derivedFrom = (writer: string, basisRefs: string[]): Record<string, unknown> => record('short', { writer, speaker: writer, subjects: [writer], formation: { mode: 'statement', basisRefs, unknownDimensions: [] } });
const byId = (c: Child, readHandle: unknown, eventId: string, context: Record<string, unknown>): Promise<Result> => c.send('readById', { readHandle, eventId }, context);
const idsOf = (items: Record<string, unknown>[]): unknown[] => items.map((i) => i['eventId']);
const REFUSED = { status: 'rejected', code: 'not_authorized' };

test('V16-NEW-01a: a caller whose rights over N and over O come from two capabilities, invoking both, files a relation under O that targets the original of N and saves an original under O formed from it (seal-v16: both rejected/not_authorized); invoking the O capability only there is no derive right over N and both are refused; a target of set M and a missing id answer alike; the write right itself need not cover the source set - append over O only, derive over N and O, read over N held but not invoked is saved', async () => {
  const P = 'actor-probe';
  const keyN = sourceKey({ messageId: '7800000000000001' });
  const keyM = sourceKey({ messageId: '7800000000000002' });
  const keyDerive = sourceKey({ messageId: '7800000000000003' });
  const keyDeriveOnly = sourceKey({ messageId: '7800000000000004' });
  const caps = [
    cap('u-N-all', U, WRITE_OPS, WRITE_PURPOSES, setOf('N')),
    cap('u-O-all', U, WRITE_OPS, WRITE_PURPOSES, setOf('O')),
    cap('p-write-O', P, ['append_relation', 'derive'], ['interpretation'], setOf('O')),
    cap('p-derive-N', P, ['derive'], ['interpretation'], setOf('N')),
    cap('p-read-N', P, ['read_original'], ['history'], setOf('N')),
  ];
  const local = (id: string, principal: string): Record<string, unknown> => member('O', { localOperationId: id }, principal);
  const membership = [member('N', keyN), member('M', keyM), member('O', keyDerive, U), member('O', keyDeriveOnly, U), local('u-rel-O', U), local('u-rel-O-only', U), local('u-rel-O-M', U), local('u-rel-O-X', U), local('p-rel-O', P), local('p-rel-O-neg', P)];
  const c = Child.start('t28-01a-split');
  assertStatus(await createStore(c, dbPath('t28-v16new01a'), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-M'] }), 'created', 'create');
  assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  const both = (purpose: string): Record<string, unknown> => ctx({ principalRef: U, purpose, capabilityRefs: ['u-N-all', 'u-O-all'] });
  const onlyO = (purpose: string): Record<string, unknown> => ctx({ principalRef: U, purpose, capabilityRefs: ['u-O-all'] });

  assertStatus(await appendRelation(c, U, 'u-rel-O', 'orig-N', both('interpretation')), 'saved', 'invoking both, a relation filed under O that targets the original of N is saved (seal-v16: rejected/not_authorized)');
  assertStatus(await c.send('appendOriginal', { record: derivedFrom(U, ['orig-N']), sourceKey: keyDerive }, both('archive')), 'saved', 'invoking both, an original filed under O formed from the original of N is saved (seal-v16: rejected/not_authorized)');
  assert.deepEqual(outcome(await appendRelation(c, U, 'u-rel-O-only', 'orig-N', onlyO('interpretation'))), REFUSED, 'invoking the O capability only, the relation is refused: no derive right over N is invoked');
  assert.deepEqual(outcome(await c.send('appendOriginal', { record: derivedFrom(U, ['orig-N']), sourceKey: keyDeriveOnly }, onlyO('archive'))), REFUSED, '... and so is the original formed from it');
  const hiddenM = outcome(await appendRelation(c, U, 'u-rel-O-M', 'orig-M', both('interpretation')));
  assert.deepEqual(hiddenM, REFUSED, 'a target of set M (no read right held) is refused');
  assert.deepEqual(hiddenM, outcome(await appendRelation(c, U, 'u-rel-O-X', 'evt-does-not-exist', both('interpretation'))), '... exactly like a target id that does not exist');

  const probe = (refs: string[]): Record<string, unknown> => ctx({ principalRef: P, purpose: 'interpretation', capabilityRefs: refs });
  assertStatus(await appendRelation(c, P, 'p-rel-O', 'orig-N', probe(['p-write-O', 'p-derive-N'])), 'saved', 'append over O only, derive over N and O, read over N held but not invoked: the relation is saved (seal-v16: rejected/not_authorized)');
  assert.deepEqual(outcome(await appendRelation(c, P, 'p-rel-O-neg', 'orig-N', probe(['p-write-O']))), REFUSED, 'without the derive right over N invoked, it is refused');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V16-NEW-01a (evidence side): a gap caller citing two evidence entries (ev-N covers N only, ev-O covers O only) files a relation under O that targets the original of N, cited either way round, and saves an original under O formed from it (seal-v16: rejected/not_authorized); citing ev-O only it is refused; a target of set M and a missing id answer alike', async () => {
  const evidence = (id: string, sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: WRITE_OPS, purposes: WRITE_PURPOSES, coveredSourceSet: sets, coveredRuleDomains: ALL_DOMAINS, unresolvedDomains: [], permittedResetDomains: [] });
  const keyN = sourceKey({ messageId: '7800000000000011' });
  const keyM = sourceKey({ messageId: '7800000000000012' });
  const keyDerive = sourceKey({ messageId: '7800000000000013' });
  const local = (id: string): Record<string, unknown> => member('O', { localOperationId: id });
  const membership = [member('N', keyN), member('M', keyM), member('O', keyDerive), local('gap-rel-O'), local('gap-rel-O-2'), local('gap-rel-O-3'), local('gap-rel-O-M'), local('gap-rel-O-X')];
  const gapWrite = cap('gap-write', 'actor-owner', ['save_original', 'append_relation', 'derive'], ['archive', 'interpretation'], SCOPE);
  const db = dbPath('t28-v16new01agap');
  const c0 = Child.start('t28-01a-gap-seed');
  assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ capabilities: [gapWrite], sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-M'] }), 'created', 'create');
  assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c0, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  assertStatus(await c0.close(), 'closed', 'seed close');
  const c = Child.start('t28-01a-gap');
  assertStatus(await openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-N', ['N']), evidence('ev-O', ['O'])], membership) }), 'opened', 'gap open with two evidence entries, one per set');
  const writer = (purpose: string, ...refs: string[]): Record<string, unknown> => ctx({ purpose, capabilityRefs: ['gap-write'], recoveryEvidenceRefs: refs });
  assertStatus(await appendRelation(c, 'actor-owner', 'gap-rel-O', 'orig-N', writer('interpretation', 'ev-N', 'ev-O')), 'saved', 'citing both evidence entries, a relation filed under O that targets the original of N is saved (seal-v16: rejected/not_authorized)');
  assertStatus(await appendRelation(c, 'actor-owner', 'gap-rel-O-2', 'orig-N', writer('interpretation', 'ev-O', 'ev-N')), 'saved', 'cited the other way round, likewise');
  assertStatus(await c.send('appendOriginal', { record: derivedFrom('actor-owner', ['orig-N']), sourceKey: keyDerive }, writer('archive', 'ev-N', 'ev-O')), 'saved', 'citing both, an original filed under O formed from the original of N is saved (seal-v16: rejected/not_authorized)');
  assert.deepEqual(outcome(await appendRelation(c, 'actor-owner', 'gap-rel-O-3', 'orig-N', writer('interpretation', 'ev-O'))), REFUSED, 'citing ev-O only, the relation is refused: nothing covers reading N');
  const hiddenM = outcome(await appendRelation(c, 'actor-owner', 'gap-rel-O-M', 'orig-M', writer('interpretation', 'ev-N', 'ev-O')));
  assert.deepEqual(hiddenM, REFUSED, 'a target of set M (inside neither evidence entry) is refused');
  assert.deepEqual(hiddenM, outcome(await appendRelation(c, 'actor-owner', 'gap-rel-O-X', 'evt-does-not-exist', writer('interpretation', 'ev-N', 'ev-O'))), '... exactly like a target id that does not exist');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V16-NEW-01b (read side): a reader holding read_original over N and O and read_relation over O, invoking both, reads the relation of O whose target is the original of N through the relations stream, the archive stream and readById (seal-v16: not listed, rejected/not_authorized); a relation whose target lies in set M and a missing id answer alike; invoking the read_relation capability only, the target is not readable and the relation is not listed', async () => {
  const keyN = sourceKey({ messageId: '7800000000000021' });
  const keyM = sourceKey({ messageId: '7800000000000022' });
  const caps = [cap('u-read-orig-NO', U, ['read_original'], ['history'], setOf('N', 'O')), cap('u-read-rel-O', U, ['read_relation'], ['history'], setOf('O'))];
  const membership = [member('N', keyN), member('M', keyM), member('O', { localOperationId: 'own-rel-O' }), member('O', { localOperationId: 'own-rel-O-M' })];
  const c = Child.start('t28-01b-split-read');
  assertStatus(await createStore(c, dbPath('t28-v16new01bread'), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-M', 'rel-O', 'rel-O-M'] }), 'created', 'create');
  assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-O', 'orig-N', OWNER_APPEND), 'saved', 'the owner files a relation under O that targets the original of N');
  assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-O-M', 'orig-M', OWNER_APPEND), 'saved', 'the owner files a relation under O that targets the original of M');
  const reader = (...refs: string[]): Record<string, unknown> => ctx({ principalRef: U, purpose: 'history', capabilityRefs: refs });
  const both = reader('u-read-orig-NO', 'u-read-rel-O');
  const ids = async (context: Record<string, unknown>, stream: string): Promise<unknown[]> => idsOf((await readAll(c, context, { stream, order: 'logSeq-asc' })).items);
  assert.deepEqual(await ids(both, 'relations'), ['rel-O'], 'invoking both, the relations stream lists the relation of O whose target is the original of N (seal-v16: empty)');
  assert.deepEqual(await ids(both, 'archive'), ['orig-N', 'rel-O'], '... and the archive stream lists the original of N and that relation (seal-v16: the original only)');
  const pinned = await pin(c, both, { stream: 'relations', order: 'logSeq-asc' });
  assertStatus(pinned, 'pinned', 'pin relations');
  assertStatus(await byId(c, pinned['readHandle'], 'rel-O', both), 'record', 'readById of that relation returns the record (seal-v16: rejected/not_authorized)');
  const hiddenM = outcome(await byId(c, pinned['readHandle'], 'rel-O-M', both));
  assert.deepEqual(hiddenM, REFUSED, 'the relation whose target lies in set M stays refused');
  assert.deepEqual(hiddenM, outcome(await byId(c, pinned['readHandle'], 'evt-does-not-exist', both)), '... exactly like an id that does not exist');
  assert.deepEqual(await ids(reader('u-read-rel-O'), 'relations'), [], 'invoking the read_relation capability only, the target is not readable and the relation is not listed');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V16-NEW-01b (write side): a caller covering N only saves an original whose formation.basisRefs names an id that in world H is a relation of N targeting an original of M (hidden from the caller as a whole) and in world A does not exist - both worlds answer saved and read back alike (seal-v16: world H rejected/not_authorized)', async () => {
  const keyM = sourceKey({ messageId: '7800000000000031' });
  const keyProbe = sourceKey({ messageId: '7800000000000032' });
  const caps = [cap('u-N-only', U, WRITE_OPS, WRITE_PURPOSES, setOf('N'))];
  const membership = [member('M', keyM), member('N', { localOperationId: 'own-rel-N' }), member('N', keyProbe, U)];
  const world = async (label: string, hidden: boolean): Promise<{ before: Record<string, unknown>; after: Record<string, unknown> }> => {
    const c = Child.start('t28-01b-basis-' + label);
    assertStatus(await createStore(c, dbPath('t28-v16new01bbasis-' + label), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: hidden ? ['orig-M', 'rel-N', 'probe-N'] : ['orig-M', 'probe-N'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', label + ': M saved');
    if (hidden) assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-N', 'orig-M', OWNER_APPEND), 'saved', label + ': the owner files a relation under N that targets the original of M');
    const reader = ctx({ principalRef: U, purpose: 'history', capabilityRefs: ['u-N-only'] });
    const pinned = await pin(c, reader, { stream: 'relations', order: 'logSeq-asc' });
    const before = { relations: idsOf((await readAll(c, reader, { stream: 'relations', order: 'logSeq-asc' })).items), byId: outcome(await byId(c, pinned['readHandle'], 'rel-N', reader)) };
    const write = await c.send('appendOriginal', { record: derivedFrom(U, ['rel-N']), sourceKey: keyProbe }, ctx({ principalRef: U, purpose: 'archive', capabilityRefs: ['u-N-only'] }));
    const items = (await readAll(c, reader)).items;
    const own = items.find((i) => i['eventId'] === 'probe-N');
    const after = { write: { status: write['status'], code: write['code'] ?? null, eventId: write['eventId'] ?? null }, listed: idsOf(items), basisRefs: own === undefined ? null : ((own['formation'] ?? {}) as Record<string, unknown>)['basisRefs'] ?? null };
    assertStatus(await c.close(), 'closed', label + ': close');
    return { before, after };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual(h.before, a.before, 'before the probe the caller reads the same in both worlds (the relation is hidden in H, absent in A)');
  assert.deepEqual(a.after['write'], { status: 'saved', code: null, eventId: 'probe-N' }, 'world A: the original naming a missing id as its basis is saved');
  assert.deepEqual(h.after['write'], a.after['write'], 'world H: the original naming the hidden relation as its basis gets the same receipt (seal-v16: rejected/not_authorized)');
  assert.deepEqual(h.after, a.after, 'read back, the record and its basisRefs are the same in both worlds');
});

test('V16-NEW-02a: a correct accepted earlier (target in N, replacementRefs in O) is not visible to a caller covering N only - operationLookup, the same-parameter retry and another request under the same operation id answer alike in the world where it was accepted and the world where it never was (seal-v16: accepted / duplicate / conflict against not_found / needs_resolution / accepted); a caller holding capabilities over N and over O sees it and its retry is a duplicate', async () => {
  const keyN = sourceKey({ messageId: '7800000000000041' });
  const keyO = sourceKey({ messageId: '7800000000000042' });
  const membership = [member('N', keyN), member('O', keyO)];
  const correct = (c: Child, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId: 'op-cor-NO', kind: 'correct', targets: [{ type: 'record', id: 'orig-N' }], purposes: [], basisRefs: ['explicit-owner-correction'], replacementRefs: ['orig-O'] }, context);
  const world = async (label: string, accepted: boolean, caps: string[]): Promise<{ c: Child; caller: Record<string, unknown>; inspector: Record<string, unknown>; seen: Record<string, unknown>; retry: Result }> => {
    const c = Child.start('t28-02a-' + label);
    assertStatus(await createStore(c, dbPath('t28-v16new02a-' + label), { fixtureAuthority: fixtureAuthority({ capabilities: caps.map((id) => controlCap(id, 'actor-owner', setOf(id === 'cap-N-ctl' ? 'N' : 'O'))), sourceMembership: membership }), testIdSequence: accepted ? ['orig-N', 'orig-O', 'ctl-cor-NO'] : ['orig-N', 'orig-O'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', label + ': N saved');
    assertStatus(await saveOriginal(c, 'short', keyO, OWNER_ARCHIVE), 'saved', label + ': O saved');
    if (accepted) assertStatus(await correct(c, OWNER_CONTROL), 'accepted', label + ': the full owner corrects the record of N with the record of O as replacement');
    assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', label + ': owner-control revoked');
    const caller = ctx({ purpose: 'control', capabilityRefs: caps });
    const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', ...caps] });
    const seen = lookupOf(await lookup(c, inspector, 'op-cor-NO'));
    const retry = await correct(c, caller);
    return { c, caller, inspector, seen, retry };
  };
  const retryShape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, replacementRefs: r['replacementRefs'] ?? null });
  const h = await world('world-H', true, ['cap-N-ctl']);
  const a = await world('world-A', false, ['cap-N-ctl']);
  assert.deepEqual(a.seen, { status: 'not_found', code: null, kinds: null }, 'world A: nothing was accepted under the operation id');
  assert.deepEqual(h.seen, a.seen, 'world H: the correct whose replacement lies in O is not visible to the caller covering N only (seal-v16: accepted)');
  assert.deepEqual(retryShape(a.retry), { status: 'needs_resolution', code: 'replacement_not_located', replacementRefs: [null] }, 'world A: the same request finds its replacement unlocated');
  assert.deepEqual(retryShape(h.retry), retryShape(a.retry), 'world H: the same-parameter retry gets the same receipt (seal-v16: duplicate)');
  const otherH = outcome(await restrictRecord(h.c, 'op-cor-NO', 'orig-N', h.caller));
  const otherA = outcome(await restrictRecord(a.c, 'op-cor-NO', 'orig-N', a.caller));
  assert.deepEqual(otherA, { status: 'accepted', code: null }, 'world A: another request under the same operation id is accepted');
  assert.deepEqual(otherH, otherA, 'world H: likewise - admitted as a further control beside the invisible one (seal-v16: conflict/operation_parameters_differ)');
  assert.deepEqual(lookupOf(await lookup(h.c, h.inspector, 'op-cor-NO')), lookupOf(await lookup(a.c, a.inspector, 'op-cor-NO')), 'afterwards both worlds list the same visible results');
  assertStatus(await h.c.close(), 'closed', 'world H: close');
  assertStatus(await a.c.close(), 'closed', 'world A: close');
  const p = await world('covering-both', true, ['cap-N-ctl', 'cap-O-ctl']);
  assert.deepEqual(p.seen, { status: 'accepted', code: null, kinds: ['correct'] }, 'a caller holding capabilities over N and over O sees the correct');
  assert.deepEqual({ status: p.retry['status'], controlId: idOf(p.retry) }, { status: 'duplicate', controlId: 'ctl-cor-NO' }, '... and its same-parameter retry is a duplicate of the original identity');
  assertStatus(await p.c.close(), 'closed', 'covering-both: close');
});

test('V16-NEW-02b: a grant with resetRuleDomains accepted in a gap on evidence that permits the reset is not visible in a later gap whose evidence permits none - operationLookup, the same-parameter retry and another request under the same operation id answer alike in the world where it was accepted and the world where it never was (seal-v16: accepted / conflict against not_found / accepted); on evidence that permits the reset again it is visible and its retry is a duplicate; with no evidence at hand nothing is visible; once the scope is declared independent of the gap the holder of the control capability sees it', async () => {
  const evidence = (id: string, reset: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control', 'inspect', 'read_original', 'read_relation'], purposes: ['control', 'diagnostic', 'history'], coveredSourceSet: ['N'], coveredRuleDomains: ALL_DOMAINS, unresolvedDomains: [], permittedResetDomains: reset });
  const keyN = sourceKey({ messageId: '7800000000000051' });
  const membership = [member('N', keyN)];
  const permission = cap('ct-reset-perm', 'actor-owner', ['read_original'], ['history'], setOf('N'));
  const resetGrant = (c: Child, context: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId: 'op-reset-1', kind: 'grant', targets: [], purposes: [], basisRefs: [], permission, resetRuleDomains: ['owner-authorization'] }, context);
  const controller = (ev: string | null): Record<string, unknown> => ctx({ purpose: 'control', capabilityRefs: ['owner-control'], recoveryEvidenceRefs: ev === null ? [] : [ev] });
  const inspector = (ev: string | null): Record<string, unknown> => ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'owner-control'], recoveryEvidenceRefs: ev === null ? [] : [ev] });
  const gap = (c: Child, db: string, ev: Record<string, unknown>): Promise<Result> => openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([ev], membership) });
  const world = async (label: string, accepted: boolean): Promise<{ db: string; seen: Record<string, unknown>; retry: Record<string, unknown>; other: Record<string, unknown>; after: Record<string, unknown> }> => {
    const db = dbPath('t28-v16new02b-' + label);
    const c0 = Child.start('t28-02b-' + label + '-seed');
    assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ sourceMembership: membership }), testIdSequence: ['orig-N'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', label + ': N saved');
    assertStatus(await c0.close(), 'closed', label + ': seed close');
    const c1 = Child.start('t28-02b-' + label + '-gap-reset');
    assertStatus(await gap(c1, db, evidence('ev-reset', ['owner-authorization'])), 'opened', label + ': first gap open, evidence permits resetting owner-authorization');
    if (accepted) assertStatus(await resetGrant(c1, controller('ev-reset')), 'accepted', label + ': the grant with resetRuleDomains is accepted on that evidence');
    assertStatus(await c1.close(), 'closed', label + ': first gap close');
    const c2 = Child.start('t28-02b-' + label + '-gap-plain');
    assertStatus(await gap(c2, db, evidence('ev-plain', [])), 'opened', label + ': second gap open, evidence permits no reset');
    const seen = lookupOf(await lookup(c2, inspector('ev-plain'), 'op-reset-1'));
    const retry = outcome(await resetGrant(c2, controller('ev-plain')));
    const other = outcome(await restrictRecord(c2, 'op-reset-1', 'orig-N', controller('ev-plain')));
    const after = lookupOf(await lookup(c2, inspector('ev-plain'), 'op-reset-1'));
    assertStatus(await c2.close(), 'closed', label + ': second gap close');
    return { db, seen, retry, other, after };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual(a.seen, { status: 'not_found', code: null, kinds: null }, 'world A: nothing was accepted under the operation id');
  assert.deepEqual(h.seen, a.seen, 'world H: the reset control is not visible on evidence that permits no reset (seal-v16: accepted)');
  assert.deepEqual(a.retry, { status: 'rejected', code: 'recovery_coverage_missing' }, 'world A: the same request is refused at the gate - the evidence permits no reset');
  assert.deepEqual(h.retry, a.retry, 'world H: the same-parameter retry gets the same receipt');
  assert.deepEqual(a.other, { status: 'accepted', code: null }, 'world A: another request under the same operation id is accepted');
  assert.deepEqual(h.other, a.other, 'world H: likewise (seal-v16: conflict/operation_parameters_differ)');
  assert.deepEqual(h.after, a.after, 'afterwards both worlds list the same visible results');
  const c3 = Child.start('t28-02b-world-H-gap-reset-again');
  assertStatus(await gap(c3, h.db, evidence('ev-reset', ['owner-authorization'])), 'opened', 'world H: third gap open, evidence permits the reset again');
  assert.deepEqual(lookupOf(await lookup(c3, inspector('ev-reset'), 'op-reset-1')), { status: 'accepted', code: null, kinds: ['grant', 'restrict_use'] }, 'on evidence that permits the reset, the grant is visible beside the later restriction');
  assert.deepEqual(outcome(await resetGrant(c3, controller('ev-reset'))), { status: 'duplicate', code: null }, '... and its same-parameter retry is a duplicate');
  assertStatus(await c3.close(), 'closed', 'world H: third gap close');
  // the declared gap is persistent (an open without a declaration stays inside it, with no evidence at hand); the scope
  // leaves it when a later declaration names it independent
  const c4 = Child.start('t28-02b-world-H-no-evidence');
  assertStatus(await openStore(c4, h.db), 'opened', 'world H: open without a declaration (the scope is still inside the declared gap)');
  assert.deepEqual(lookupOf(await lookup(c4, inspector(null), 'op-reset-1')), { status: 'not_found', code: null, kinds: null }, 'with no evidence at hand nothing under the operation id is visible');
  assertStatus(await c4.close(), 'closed', 'world H: close');
  const c5 = Child.start('t28-02b-world-H-independent');
  assertStatus(await openStore(c5, h.db, { recoveryDeclaration: { ...DECL, affectedScopes: ['group-test'], independentScopes: ['owner-test'] } }), 'opened', 'world H: open with a declaration that names owner-test independent of the gap');
  assert.deepEqual(lookupOf(await lookup(c5, inspector(null), 'op-reset-1')), { status: 'accepted', code: null, kinds: ['grant', 'restrict_use'] }, 'outside the gap the holder of the control capability sees the accepted reset grant (historical result; the capability alone decides there)');
  assert.deepEqual(outcome(await resetGrant(c5, controller(null))), { status: 'rejected', code: 'reset_not_applicable' }, '... while asking for a reset again outside the gap is refused as not applicable');
  assertStatus(await c5.close(), 'closed', 'world H: close after the independent open');
});

test('V16-NEW-02c: a caller holding "restrict in owner-actions" and "release in owner-content" releasing a restriction on the rule domain owner-actions is answered as unlocated, exactly like a missing control id, whichever of its capabilities it invokes (seal-v16: accepted - a cross-domain release); the restriction is still active and the holder of release over that domain releases it; that release is not visible to its issuer once it holds release over owner-content only', async () => {
  const AUTH = ['owner-authorization'];
  const caps = [
    controlCap('u-restrict-actions', U, SCOPE, { allowedKinds: ['restrict_use'], ruleDomains: ['owner-actions', ...AUTH] }),
    controlCap('u-release-content', U, SCOPE, { allowedKinds: ['release_restriction'], ruleDomains: ['owner-content', ...AUTH] }),
    controlCap('own-restrict-actions', 'actor-owner', SCOPE, { allowedKinds: ['restrict_use'], ruleDomains: ['owner-actions', ...AUTH] }),
    controlCap('own-release-content', 'actor-owner', SCOPE, { allowedKinds: ['release_restriction'], ruleDomains: ['owner-content', ...AUTH] }),
  ];
  const releaseShape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, referencedControlIds: r['referencedControlIds'] ?? null });
  const c = Child.start('t28-02c-cross-domain');
  assertStatus(await createStore(c, dbPath('t28-v16new02c'), { fixtureAuthority: fixtureAuthority({ capabilities: caps }), testIdSequence: ['ctl-restrict-actions'] }), 'created', 'create');
  const restrictor = ctx({ principalRef: U, purpose: 'control', capabilityRefs: ['u-restrict-actions'] });
  const releaser = ctx({ principalRef: U, purpose: 'control', capabilityRefs: ['u-release-content'] });
  assertStatus(await restrictDomain(c, 'op-restrict-actions', 'owner-actions', restrictor), 'accepted', 'the caller restricts the rule domain owner-actions through its restrict capability');
  const crossed = releaseShape(await release(c, 'op-release-actions', ['ctl-restrict-actions'], releaser));
  assert.deepEqual(crossed, { status: 'needs_resolution', code: 'referenced_control_not_located', referencedControlIds: [null] }, 'releasing it through a release capability that holds owner-content only is answered as unlocated (seal-v16: accepted)');
  assert.deepEqual(crossed, releaseShape(await release(c, 'op-release-missing', ['ctl-does-not-exist'], releaser)), '... exactly like a control id that does not exist');
  assert.deepEqual(releaseShape(await release(c, 'op-release-both', ['ctl-restrict-actions'], ctx({ principalRef: U, purpose: 'control', capabilityRefs: ['u-restrict-actions', 'u-release-content'] }))), crossed, 'invoking both capabilities changes nothing: neither holds release over owner-actions');
  assertStatus(await release(c, 'op-owner-release', ['ctl-restrict-actions'], OWNER_CONTROL), 'accepted', 'the full owner (release over every domain) releases the restriction, which was still active (seal-v16: already released by the cross-domain request)');
  assertStatus(await revokeOwnerControl(c, OWNER_CONTROL), 'accepted', 'owner-control revoked');
  const inspector = ctx({ purpose: 'diagnostic', capabilityRefs: ['owner-inspect', 'own-restrict-actions', 'own-release-content'] });
  const seen = lookupOf(await lookup(c, inspector, 'op-owner-release'));
  const never = lookupOf(await lookup(c, inspector, 'op-never-used'));
  assert.deepEqual(never, { status: 'not_found', code: null, kinds: null }, 'an operation id never used is not_found');
  assert.deepEqual(seen, never, 'the release over owner-actions is not visible to a holder of release over owner-content only (seal-v16: accepted)');
  assertStatus(await c.close(), 'closed', 'close');
});

test('V16-NEW-03: with FAIL-BUSY planned for the 1st arrival of one identity, FAIL-PERM for the 2nd and FAIL-FULL for the 3rd, the three saves fail busy, permission, full in that order and the 4th is saved (seal-v16: saved at the 2nd, the later two never fire); planned the other way round (FULL, PERM, BUSY) they fire by arrival just the same', async () => {
  const path = dbPath('t28-v16new03');
  const forward = sourceKey({ messageId: uniqueMessageId() });
  const backward = sourceKey({ messageId: uniqueMessageId() });
  const plan = (key: Record<string, string | null>, order: string[]): Record<string, unknown>[] => order.map((hookId, i) => ({ hookId, operationClass: 'original', operationIdentity: key['messageId'], occurrence: i + 1 }));
  const c0 = Child.start('t28-03-create');
  assertStatus(await createStore(c0, path), 'created', 'create');
  await c0.close();
  const c = Child.start('t28-03-mixed-plan', [...plan(forward, ['FAIL-BUSY', 'FAIL-PERM', 'FAIL-FULL']), ...plan(backward, ['FAIL-FULL', 'FAIL-PERM', 'FAIL-BUSY'])]);
  assertStatus(await openStore(c, path), 'opened', 'open with the mixed stand-in plan');
  const arrive = async (key: Record<string, string | null>): Promise<Record<string, unknown>> => {
    const r = await saveOriginal(c, 'short', key);
    if (['saved', 'duplicate'].includes(r.status)) return { status: r.status, hookId: null, occurrence: null, retryable: null };
    const h = await c.nextHook(3000).catch(() => null);
    return { status: r.status, hookId: h === null ? null : h.hook.hookId, occurrence: h === null ? null : h.hook.occurrence, retryable: r['retryable'] ?? null, committed: r['knownCommitState'] ?? null };
  };
  const failed = (hookId: string, occurrence: number, retryable: boolean): Record<string, unknown> => ({ status: 'error', hookId, occurrence, retryable, committed: 'known_not_committed' });
  const saved = { status: 'saved', hookId: null, occurrence: null, retryable: null };
  const run = async (key: Record<string, string | null>): Promise<Record<string, unknown>[]> => [await arrive(key), await arrive(key), await arrive(key), await arrive(key)];
  assert.deepEqual(await run(forward), [failed('FAIL-BUSY', 1, true), failed('FAIL-PERM', 2, false), failed('FAIL-FULL', 3, false), saved], 'BUSY at the 1st arrival, PERM at the 2nd, FULL at the 3rd, saved at the 4th (seal-v16: saved at the 2nd)');
  assert.deepEqual(await run(backward), [failed('FAIL-FULL', 1, false), failed('FAIL-PERM', 2, false), failed('FAIL-BUSY', 3, true), saved], 'FULL at the 1st arrival, PERM at the 2nd, BUSY at the 3rd, saved at the 4th');
  assert.equal((await readAll(c, OWNER_HISTORY)).items.length, 2, 'one record per identity in the end');
  assertStatus(await c.close(), 'closed', 'close');
});

test('S08 / S09 (self-found): with an original of set M damaged outside the store (world H) or intact (world A), a caller covering N only gets the same answers in both worlds - the page lists the record of N with nothing filtered, readById of the record of M and a relation naming it as target are refused as not_authorized (seal-v16: filtered 1 / corrupted, and the write answers target_corrupted); the whole-scope reader still has the damaged record counted as corrupted', async () => {
  const keyN = sourceKey({ messageId: '7800000000000061' });
  const keyM = sourceKey({ messageId: '7800000000000062' });
  const caps = [cap('u-N-all', U, WRITE_OPS, WRITE_PURPOSES, setOf('N'))];
  const membership = [member('N', keyN), member('M', keyM), member('N', { localOperationId: 'u-rel-N' }, U)];
  const world = async (label: string, damaged: boolean): Promise<{ caller: Record<string, unknown>; ownerCorrupted: unknown }> => {
    const db = dbPath('t28-v16news08-' + label);
    const c0 = Child.start('t28-s08-' + label + '-seed');
    assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-M'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', label + ': N saved');
    assertStatus(await saveOriginal(c0, 'short', keyM, OWNER_ARCHIVE), 'saved', label + ': M saved');
    assertStatus(await c0.close(), 'closed', label + ': seed close');
    if (damaged) {
      copyFileSync(db, db + '.before-tamper.sqlite');
      const Database = (await import('better-sqlite3')).default;
      const handle = new Database(db);
      try {
        handle.exec("UPDATE archive_log SET payload_bytes = X'00' WHERE event_id = 'orig-M'");
      } finally {
        handle.close();
      }
    }
    const c = Child.start('t28-s08-' + label + '-run');
    assertStatus(await openStore(c, db), 'opened', label + ': open');
    const reader = ctx({ principalRef: U, purpose: 'history', capabilityRefs: ['u-N-all'] });
    const page = await readAll(c, reader);
    const coverage = (page.pages[0]?.['coverage'] ?? {}) as Record<string, unknown>;
    const pinned = await pin(c, reader);
    const caller = {
      listed: idsOf(page.items),
      filtered: coverage['filtered'] ?? null,
      filteredByReason: coverage['filteredByReason'] ?? null,
      byId: outcome(await byId(c, pinned['readHandle'], 'orig-M', reader)),
      write: outcome(await appendRelation(c, U, 'u-rel-N', 'orig-M', ctx({ principalRef: U, purpose: 'interpretation', capabilityRefs: ['u-N-all'] }))),
    };
    const ownerPage = await readAll(c, OWNER_HISTORY);
    const ownerCoverage = (ownerPage.pages[0]?.['coverage'] ?? {}) as Record<string, unknown>;
    const ownerCorrupted = ((ownerCoverage['filteredByReason'] ?? {}) as Record<string, unknown>)['corrupted'] ?? 0;
    assertStatus(await c.close(), 'closed', label + ': close');
    return { caller, ownerCorrupted };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual({ listed: a.caller['listed'], filtered: a.caller['filtered'], byId: a.caller['byId'], write: a.caller['write'] }, { listed: ['orig-N'], filtered: 0, byId: REFUSED, write: REFUSED }, 'world A: the caller covering N lists the record of N, nothing filtered, and both the read and the write naming the record of M are refused');
  assert.deepEqual(h.caller, a.caller, 'world H: with the record of M damaged the caller gets exactly the same answers (seal-v16: filtered 1 / corrupted, and the write answers target_corrupted)');
  assert.deepEqual([h.ownerCorrupted, a.ownerCorrupted], [1, 0], 'the whole-scope reader still has the damaged record counted as corrupted in world H, none in world A');
});

test('S10 (self-found): an original names an id in formation.basisRefs that in world H is a relation and in world A does not exist; a reader holding read_original scope-wide but no read_relation reads the same basisRefs in both worlds (seal-v16: empty in H, the string shown in A); a reader holding both read rights scope-wide sees it in both', async () => {
  const key1 = sourceKey({ messageId: '7800000000000071' });
  const key2 = sourceKey({ messageId: '7800000000000072' });
  const caps = [cap('u-orig-scope', U, ['read_original'], ['history'], SCOPE), cap('own-save-derive', 'actor-owner', ['save_original', 'derive'], ['archive'], SCOPE)];
  const world = async (label: string, exists: boolean): Promise<{ narrow: Record<string, unknown>; whole: Record<string, unknown> }> => {
    const c = Child.start('t28-s10-' + label);
    assertStatus(await createStore(c, dbPath('t28-v16news10-' + label), { fixtureAuthority: fixtureAuthority({ capabilities: caps }), testIdSequence: exists ? ['orig-1', 'rel-A', 'orig-2'] : ['orig-1', 'orig-2'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c, 'short', key1, OWNER_ARCHIVE), 'saved', label + ': first original saved');
    if (exists) assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-A', 'orig-1', OWNER_APPEND), 'saved', label + ': the owner files a relation on it');
    assertStatus(await c.send('appendOriginal', { record: derivedFrom('actor-owner', ['rel-A']), sourceKey: key2 }, ctx({ purpose: 'archive', capabilityRefs: ['own-save-derive'] })), 'saved', label + ': second original saved, naming rel-A as its basis');
    const basisOf = async (context: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const items = (await readAll(c, context)).items;
      const item = items.find((i) => i['eventId'] === 'orig-2');
      return { listed: idsOf(items), basisRefs: item === undefined ? null : ((item['formation'] ?? {}) as Record<string, unknown>)['basisRefs'] ?? null };
    };
    const narrow = await basisOf(ctx({ principalRef: U, purpose: 'history', capabilityRefs: ['u-orig-scope'] }));
    const whole = await basisOf(OWNER_HISTORY);
    assertStatus(await c.close(), 'closed', label + ': close');
    return { narrow, whole };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual(h.narrow, { listed: ['orig-1', 'orig-2'], basisRefs: [] }, 'world H: the reader without read_relation lists the two originals and sees no basis reference');
  assert.deepEqual(a.narrow, h.narrow, 'world A: the same reader gets the same answer where the id names nothing (seal-v16: the string is shown)');
  assert.deepEqual(h.whole, { listed: ['orig-1', 'rel-A', 'orig-2'], basisRefs: ['rel-A'] }, 'world H: the reader holding both read rights scope-wide sees the relation named');
  assert.deepEqual(a.whole, { listed: ['orig-1', 'orig-2'], basisRefs: ['rel-A'] }, 'world A: that reader sees the opaque string');
});

test('S11 (self-found): a relation of N whose target is an original of M carries a restrict_use (world H), or does not exist at all (world A); a caller covering N only gets the same answers in both worlds - no relation listed or counted, readById refused as not_authorized, an original naming the id as its basis saved (seal-v16: counted as restricted_by_control, readById answers restricted with its eventId, the write is refused); the whole-scope reader has the restricted relation counted', async () => {
  const keyM = sourceKey({ messageId: '7800000000000081' });
  const keyProbe = sourceKey({ messageId: '7800000000000082' });
  const caps = [cap('u-N-only', U, WRITE_OPS, WRITE_PURPOSES, setOf('N'))];
  const membership = [member('M', keyM), member('N', { localOperationId: 'own-rel-N' }), member('N', keyProbe, U)];
  const coverageOf = (page: { pages: Result[] }): Record<string, unknown> => (page.pages[0]?.['coverage'] ?? {}) as Record<string, unknown>;
  const world = async (label: string, hidden: boolean): Promise<{ caller: Record<string, unknown>; ownerRestricted: unknown }> => {
    const c = Child.start('t28-s11-' + label);
    assertStatus(await createStore(c, dbPath('t28-v16news11-' + label), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: hidden ? ['orig-M', 'rel-N', 'ctl-limit', 'probe-N'] : ['orig-M', 'probe-N'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', label + ': M saved');
    if (hidden) {
      assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-N', 'orig-M', OWNER_APPEND), 'saved', label + ': the owner files a relation under N that targets the original of M');
      assertStatus(await c.send('acceptControl', { operationId: 'op-limit-rel', kind: 'restrict_use', targets: [{ type: 'record', id: 'rel-N' }], purposes: ['history', 'archive'], basisRefs: ['explicit-record-limit'], applicability: { type: 'unbounded' } }, OWNER_CONTROL), 'accepted', label + ': the owner restricts that relation for history and archive');
    }
    const reader = ctx({ principalRef: U, purpose: 'history', capabilityRefs: ['u-N-only'] });
    const page = await readAll(c, reader, { stream: 'relations', order: 'logSeq-asc' });
    const archive = await readAll(c, reader);
    const pinned = await pin(c, reader, { stream: 'relations', order: 'logSeq-asc' });
    const got = await byId(c, pinned['readHandle'], 'rel-N', reader);
    const write = await c.send('appendOriginal', { record: derivedFrom(U, ['rel-N']), sourceKey: keyProbe }, ctx({ principalRef: U, purpose: 'archive', capabilityRefs: ['u-N-only'] }));
    const caller = {
      relations: idsOf(page.items),
      filtered: coverageOf(page)['filtered'] ?? null,
      filteredByReason: coverageOf(page)['filteredByReason'] ?? null,
      archiveFiltered: coverageOf(archive)['filtered'] ?? null,
      byId: { status: got['status'], code: got['code'] ?? null, eventId: got['eventId'] ?? null },
      write: { status: write['status'], code: write['code'] ?? null },
    };
    const ownerPage = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
    const ownerRestricted = ((coverageOf(ownerPage)['filteredByReason'] ?? {}) as Record<string, unknown>)['restricted_by_control'] ?? 0;
    assertStatus(await c.close(), 'closed', label + ': close');
    return { caller, ownerRestricted };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual(a.caller, { relations: [], filtered: 0, filteredByReason: {}, archiveFiltered: 0, byId: { status: 'rejected', code: 'not_authorized', eventId: null }, write: { status: 'saved', code: null } }, 'world A: no relation is listed or counted, readById is refused, the original naming the id as its basis is saved');
  assert.deepEqual(h.caller, a.caller, 'world H: with the restricted relation whose target is hidden, the caller gets exactly the same answers (seal-v16: counted as restricted_by_control, readById answers restricted with its eventId, the write is refused)');
  assert.deepEqual([h.ownerRestricted, a.ownerRestricted], [1, 0], 'the whole-scope reader has the restricted relation counted in world H, none in world A');
});

test('S12 (self-found): inside a gap the refusal for missing derive coverage never tells a target outside the caller\'s coverage from a missing id - (1) on evidence without derive, a relation naming the original of set M and one naming a missing id get the same receipt (seal-v16: recovery_coverage_missing against not_authorized); (2) with two targets, one readable but lacking derive coverage over its set, the other the original of M or a missing id, the receipts are the same whichever way round the targets are named; the derive refusal of the readable target is given only when it is named alone', async () => {
  const evidence = (id: string, sets: string[], operations: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations, purposes: WRITE_PURPOSES, coveredSourceSet: sets, coveredRuleDomains: ALL_DOMAINS, unresolvedDomains: [], permittedResetDomains: [] });
  const keyN = sourceKey({ messageId: '7800000000000091' });
  const keyO = sourceKey({ messageId: '7800000000000092' });
  const keyM = sourceKey({ messageId: '7800000000000093' });
  const LOCALS = ['s12-a', 's12-b', 's12-c', 's12-d', 's12-e', 's12-f', 's12-g'];
  const membership = [member('N', keyN), member('O', keyO), member('M', keyM), ...LOCALS.map((id) => member('N', { localOperationId: id }))];
  const gapWrite = cap('gap-rel', 'actor-owner', ['append_relation', 'derive'], ['interpretation'], SCOPE);
  const db = dbPath('t28-v16news12');
  const c0 = Child.start('t28-s12-seed');
  assertStatus(await createStore(c0, db, { fixtureAuthority: fixtureAuthority({ capabilities: [gapWrite], sourceMembership: membership }), testIdSequence: ['orig-N', 'orig-O', 'orig-M'] }), 'created', 'create');
  assertStatus(await saveOriginal(c0, 'short', keyN, OWNER_ARCHIVE), 'saved', 'N saved');
  assertStatus(await saveOriginal(c0, 'short', keyO, OWNER_ARCHIVE), 'saved', 'O saved');
  assertStatus(await saveOriginal(c0, 'short', keyM, OWNER_ARCHIVE), 'saved', 'M saved');
  assertStatus(await c0.close(), 'closed', 'seed close');
  const c = Child.start('t28-s12-gap');
  const READS = ['read_original', 'read_relation'];
  assertStatus(await openStore(c, db, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('ev-N-no-derive', ['N'], ['append_relation', ...READS]), evidence('ev-N-derive', ['N'], ['append_relation', 'derive', ...READS]), evidence('ev-O-read', ['O'], READS)], membership) }), 'opened', 'gap open');
  const writer = (...refs: string[]): Record<string, unknown> => ctx({ purpose: 'interpretation', capabilityRefs: ['gap-rel'], recoveryEvidenceRefs: refs });
  const relationOver = (targets: string[]): Record<string, unknown> => record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: targets.map((eventId) => ({ eventId })), resolution: 'resolved', basisRefs: [], supersedes: [], chainId: 'chain-owner' } });
  const append = async (localOperationId: string, targets: string[], context: Record<string, unknown>): Promise<Record<string, unknown>> => outcome(await c.send('appendOriginal', { record: relationOver(targets), localOperationId }, context));
  const UNCOVERED = { status: 'rejected', code: 'recovery_coverage_missing' };
  // (1) the evidence at hand covers appending under N but not deriving
  const noDerive = writer('ev-N-no-derive');
  const hidden1 = await append('s12-a', ['orig-M'], noDerive);
  const absent1 = await append('s12-b', ['evt-does-not-exist'], noDerive);
  assert.deepEqual(absent1, UNCOVERED, 'evidence without derive: a relation naming a missing id is refused for the missing derive coverage of the new record');
  assert.deepEqual(hidden1, absent1, '... and one naming the original of set M gets the same receipt (seal-v16: recovery_coverage_missing against not_authorized)');
  // (2) derive is covered over N, the original of O is readable but deriving from O is not covered
  const partial = writer('ev-N-derive', 'ev-O-read');
  assert.deepEqual(await append('s12-c', ['orig-O'], partial), UNCOVERED, 'naming the readable original of O alone, the refusal is the missing derive coverage over O');
  const absent2 = await append('s12-d', ['orig-O', 'evt-does-not-exist'], partial);
  assert.deepEqual(absent2, REFUSED, 'naming it together with a missing id, the request is refused as not_authorized');
  assert.deepEqual(await append('s12-e', ['orig-O', 'orig-M'], partial), absent2, '... together with the original of set M, the same');
  assert.deepEqual([await append('s12-f', ['orig-M', 'orig-O'], partial), await append('s12-g', ['evt-does-not-exist', 'orig-O'], partial)], [absent2, absent2], '... and the same with the two targets named the other way round');
  assertStatus(await c.close(), 'closed', 'close');
});

test('S13 (self-found): a caller covering N only and holding replace_relation over the chain names an id in supersedes that in world H is a relation of N targeting an original of M (hidden from the caller as a whole) and in world A does not exist - both worlds answer rejected/not_authorized and the relation is not replaced (seal-v16: world H saved); superseding a relation the caller reads as a whole is saved', async () => {
  const keyN = sourceKey({ messageId: '7800000000000101' });
  const keyM = sourceKey({ messageId: '7800000000000102' });
  const caps = [cap('u-N-all', U, WRITE_OPS, WRITE_PURPOSES, setOf('N')), cap('u-replace-owner-chain', U, ['replace_relation'], ['interpretation'], { type: 'chain', chainId: 'chain-owner' })];
  const membership = [member('N', keyN), member('M', keyM), member('N', { localOperationId: 'own-rel-hidden' }), member('N', { localOperationId: 'own-rel-open' }), member('N', { localOperationId: 'u-replace-hidden' }, U), member('N', { localOperationId: 'u-replace-open' }, U)];
  const replacing = (supersedes: string[]): Record<string, unknown> => record('feedback', { kind: 'relation', writer: U, speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: 'orig-N' }], resolution: 'resolved', basisRefs: [], supersedes, chainId: 'chain-owner' } });
  const world = async (label: string, hidden: boolean): Promise<{ probe: Record<string, unknown>; ownerSees: unknown[]; open: Record<string, unknown> }> => {
    const c = Child.start('t28-s13-' + label);
    assertStatus(await createStore(c, dbPath('t28-v16news13-' + label), { fixtureAuthority: fixtureAuthority({ capabilities: caps, sourceMembership: membership }), testIdSequence: hidden ? ['orig-N', 'orig-M', 'rel-open', 'rel-hidden'] : ['orig-N', 'orig-M', 'rel-open'] }), 'created', label + ': create');
    assertStatus(await saveOriginal(c, 'short', keyN, OWNER_ARCHIVE), 'saved', label + ': N saved');
    assertStatus(await saveOriginal(c, 'short', keyM, OWNER_ARCHIVE), 'saved', label + ': M saved');
    assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-open', 'orig-N', OWNER_APPEND), 'saved', label + ': the owner files a relation under N that targets the original of N');
    if (hidden) assertStatus(await appendRelation(c, 'actor-owner', 'own-rel-hidden', 'orig-M', OWNER_APPEND), 'saved', label + ': the owner files a relation under N that targets the original of M');
    const writer = ctx({ principalRef: U, purpose: 'interpretation', capabilityRefs: ['u-N-all', 'u-replace-owner-chain'] });
    const probe = outcome(await c.send('appendOriginal', { record: replacing(['rel-hidden']), localOperationId: 'u-replace-hidden' }, writer));
    const ownerSees = idsOf((await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' })).items);
    const open = outcome(await c.send('appendOriginal', { record: replacing(['rel-open']), localOperationId: 'u-replace-open' }, writer));
    assertStatus(await c.close(), 'closed', label + ': close');
    return { probe, ownerSees, open };
  };
  const h = await world('world-H', true);
  const a = await world('world-A', false);
  assert.deepEqual(a.probe, REFUSED, 'world A: superseding an id that names nothing is refused');
  assert.deepEqual(h.probe, a.probe, 'world H: superseding the relation whose target is hidden gets the same receipt (seal-v16: saved)');
  assert.deepEqual(h.ownerSees, ['rel-open', 'rel-hidden'], 'world H: the two relations of the owner stand as they were, nothing was written by the probe');
  assert.deepEqual([h.open, a.open], [{ status: 'saved', code: null }, { status: 'saved', code: null }], 'superseding a relation the caller reads as a whole is saved, in both worlds');
});
