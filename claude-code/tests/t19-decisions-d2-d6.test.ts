// seal-v8 decisions D2–D6 (records/DECISIONS-2026-10-31.md): a revoked permission id may be issued again while an active
// one stays taken (D2); which set a record belongs to is stated by the trusted membership lists only, never by the record
// (D4, R-06); action / commitment registrations use actionId / commitmentId and may be resolved without targets (D5);
// the archive stream lists relations, read under the caller's own read_relation right (D6); and the G-READ-HOLD stance
// (D3): a principal's held read rights decide what counts as an actual source, so a reader entitled to O sees a different
// receipt from one who is not, while two worlds are identical for a principal without any right over O.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, currentAuthority, dbPath, fixtureAuthority, member, pin, readAll, record, saveOriginal, sourceKey, type Result } from './harness.js';

const SCOPE = { type: 'scope', scopeId: 'owner-test' };
const SET = (...ids: string[]): Record<string, unknown> => ({ type: 'sourceSet', ids });
const cap = (id: string, principalRef: string, operations: string[], purposes: string[], targets: Record<string, unknown>): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', principalRef, scopeId: 'owner-test', operations, purposes, targets, basis: 'explicit-audit-variation-of-fixed-fixture' });
const evidence = (id: string, operations: string[], purposes: string[], sets: string[]): Record<string, unknown> => ({ id, issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'external-audit-fixture', scopeId: 'owner-test', principalRef: 'actor-owner', operations, purposes, coveredSourceSet: sets, coveredRuleDomains: ['owner-content', 'owner-actions', 'owner-authorization'], unresolvedDomains: [], permittedResetDomains: [] });
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const grant = (c: Child, operationId: string, permission: Record<string, unknown>): Promise<Result> => c.send('acceptControl', { operationId, kind: 'grant', targets: [], purposes: [], basisRefs: [], permission }, OWNER_CONTROL);
const revoke = (c: Child, operationId: string, ids: string[]): Promise<Result> => c.send('acceptControl', { operationId, kind: 'revoke', targets: [], purposes: [], basisRefs: [], permissionIds: ids }, OWNER_CONTROL);
const byId = async (c: Child, context: Record<string, unknown>, stream: string, eventId: string): Promise<Result> => c.send('readById', { readHandle: (await pin(c, context, { stream, order: 'logSeq-asc' }))['readHandle'], eventId }, context);
const shape = (r: Result): Record<string, unknown> => ({ status: r['status'], code: r['code'] ?? null, eventId: r['eventId'] ?? null });
const relation = (targets: string[], extra: Record<string, unknown> = {}): Record<string, unknown> => record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', chainId: 'chain-model', targets: targets.map((eventId) => ({ eventId })), resolution: targets.length > 0 ? 'resolved' : 'unresolved', basisRefs: [], supersedes: [], ...extra } });

test('D2: a revoked permission id can be issued again; an active id stays taken and the issuer entitled to it is told so', async () => {
  const c = Child.start('t19-d2');
  try {
    assertStatus(await createStore(c, dbPath('t19-d2'), { sourceMembership: [member('N', sourceKey({ messageId: 'N' }))] }), 'created');
    const n = await saveOriginal(c, 'short', sourceKey({ messageId: 'N' }));
    const first = cap('temp-read', 'actor-owner', ['read_original'], ['history'], SET('N'));
    assertStatus(await grant(c, 'g1', first), 'accepted');
    const again = await grant(c, 'g1-again', { ...first, purposes: ['conversation'] });
    assertStatus(again, 'rejected', 'an active id is taken');
    assert.equal(again['code'], 'permission_id_exists');
    const reader = ctx({ purpose: 'history', capabilityRefs: ['temp-read'] });
    assertStatus(await byId(c, reader, 'archive', n['eventId'] as string), 'record');
    assertStatus(await revoke(c, 'v1', ['temp-read']), 'accepted');
    assertStatus(await pin(c, reader), 'rejected', 'revoked');
    const reissued = await grant(c, 'g2', { ...first, purposes: ['conversation'] });
    assertStatus(reissued, 'accepted', 'the revoked id is free again (decision D2)');
    assertStatus(await pin(c, reader), 'rejected', 'the new definition says conversation, not history');
    assertStatus(await byId(c, { ...reader, purpose: 'conversation' }, 'archive', n['eventId'] as string), 'record', 'the re-issued permission works with its new definition');
    const look = await c.send('inspectStatus', { operationLookup: { operationId: 'g1' } }, { ...OWNER_INSPECT, capabilityRefs: ['owner-inspect', 'owner-control'] });
    assert.equal((look['operationLookup'] as Record<string, unknown>)['status'], 'accepted', 'the first grant stays in the history');
    assert.equal((look['operationLookup'] as Record<string, unknown>)['projectionState'], 'active');
    assertStatus(await revoke(c, 'v-ghost', ['never-granted']), 'needs_resolution', 'revoking an id that was never granted is not located');
  } finally {
    await c.close();
  }
});

test('D4 / R-06: the trusted membership list decides a record\'s set; the record\'s own claim and a persisted label prove nothing', async () => {
  const key = sourceKey({ messageId: 'K' });
  const worlds: Record<'N' | 'O', Child> = {} as Record<'N' | 'O', Child>;
  const paths: Record<'N' | 'O', string> = {} as Record<'N' | 'O', string>;
  const receipts: Record<'N' | 'O', Result> = {} as Record<'N' | 'O', Result>;
  const N_READER = cap('N-reader', 'actor-unknown', ['read_original', 'read_relation'], ['history'], SET('N'));
  for (const set of ['N', 'O'] as const) {
    const c = Child.start('t19-d4-' + set);
    paths[set] = dbPath('t19-d4-' + set);
    assertStatus(await createStore(c, paths[set], { sourceMembership: [member(set, key)], testIdSequence: ['K'] }), 'created');
    // the same record, claiming N in its own content, in both worlds
    receipts[set] = await saveOriginal(c, 'short', key, OWNER_ARCHIVE, { sourceProvenance: { sourceSet: 'N' } });
    assertStatus(receipts[set], 'saved');
    worlds[set] = c;
  }
  const nReader = ctx({ principalRef: 'actor-unknown', purpose: 'history', capabilityRefs: ['N-reader'] });
  await Promise.all(Object.values(worlds).map(async (c) => assertStatus(await c.send('acceptControl', { operationId: 'g', kind: 'grant', targets: [], purposes: [], basisRefs: [], permission: N_READER }, OWNER_CONTROL), 'accepted')));
  const inN = await byId(worlds.N, nReader, 'archive', 'K');
  const inO = await byId(worlds.O, nReader, 'archive', 'K');
  assertStatus(inN, 'record', 'the list says N: the N reader may read it');
  assertStatus(inO, 'rejected', 'the list says O: the record\'s own N claim washes nothing');
  assert.deepEqual(shape(inO), shape(await byId(worlds.O, nReader, 'archive', 'evt-ghost')), 'refused exactly like a missing record');
  // inside a declared gap only the membership given with the current evidence counts: the persisted N label is not current
  for (const set of ['N', 'O'] as const) {
    assertStatus(await worlds[set].close(), 'closed');
    const gap = Child.start('t19-d4-gap-' + set);
    const reader = ctx({ purpose: 'history', capabilityRefs: ['owner-read'], recoveryEvidenceRefs: ['rd'] });
    assertStatus(await gap.send('open', { databasePath: paths[set], recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('rd', ['read_original'], ['history'], ['N'])], []) }), 'opened');
    const noStatement = await byId(gap, reader, 'archive', 'K');
    assertStatus(noStatement, 'rejected', set + ': without a current statement the record is of unknown origin (U) and N coverage does not reach it');
    assertStatus(await gap.close(), 'closed');
    const stated = Child.start('t19-d4-gap2-' + set);
    assertStatus(await stated.send('open', { databasePath: paths[set], recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('rd', ['read_original'], ['history'], ['N'])], [member('N', key)]) }), 'opened');
    assertStatus(await byId(stated, reader, 'archive', 'K'), 'record', set + ': the current trusted statement N makes it readable, whatever the persisted label was');
    await stated.close();
  }
});

test('D5: registrations carry actionId / commitmentId and may be resolved without targets; the earlier registration.id still works; a registration without any identity is refused', async () => {
  const c = Child.start('t19-d5');
  try {
    assertStatus(await createStore(c, dbPath('t19-d5')), 'created');
    const regA = await c.send('appendOriginal', { record: relation([], { relationType: 'register_action', actionId: 'A', resolution: 'resolved' }), localOperationId: 'reg-A' }, OWNER_APPEND);
    assertStatus(regA, 'saved', 'common encoding: actionId, resolved, no targets');
    const regC = await c.send('appendOriginal', { record: relation([], { relationType: 'register_commitment', commitmentId: 'C', resolution: 'resolved' }), localOperationId: 'reg-C' }, OWNER_APPEND);
    assertStatus(regC, 'saved');
    const regOld = await c.send('appendOriginal', { record: relation([], { relationType: 'register_action', registration: { type: 'action', id: 'B' } }), localOperationId: 'reg-B' }, OWNER_APPEND);
    assertStatus(regOld, 'saved', 'earlier encoding still accepted');
    const none = await c.send('appendOriginal', { record: relation([], { relationType: 'register_action', resolution: 'resolved' }), localOperationId: 'reg-none' }, OWNER_APPEND);
    assertStatus(none, 'rejected');
    assert.equal(none['code'], 'missing_registered_identity');
    for (const [kind, type, id] of [['stop_action', 'action', 'A'], ['cancel_commitment', 'commitment', 'C'], ['stop_action', 'action', 'B']] as const) {
      const r = await c.send('acceptControl', { operationId: kind + '-' + id, kind, targets: [{ type, id }], purposes: ['proactive'], basisRefs: [] }, OWNER_CONTROL);
      assertStatus(r, 'accepted', kind + ' ' + id);
      const e = await c.send('inspectStatus', { eligibilityTarget: { type, id, purpose: 'proactive' } }, OWNER_INSPECT);
      assert.equal(((e['eligibility'] as Record<string, unknown>)['eligible']), false, id + ' is no longer eligible');
    }
  } finally {
    await c.close();
  }
});

test('D6: the archive stream lists relations, each read under the caller\'s own read_relation right; a reader without it sees originals only, uncounted', async () => {
  const c = Child.start('t19-d6');
  try {
    assertStatus(await createStore(c, dbPath('t19-d6'), { fixtureAuthority: fixtureAuthority({ capabilities: [cap('orig-only', 'actor-unknown', ['read_original'], ['history'], SCOPE), cap('rel-only', 'actor-unknown', ['read_relation'], ['history'], SCOPE)] }), testIdSequence: ['A', 'R'] }), 'created');
    assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' })))['eventId'], 'A');
    assert.equal((await c.send('appendOriginal', { record: relation(['A']), localOperationId: 'R' }, OWNER_APPEND))['eventId'], 'R');
    const owner = await readAll(c, OWNER_HISTORY);
    assert.deepEqual(owner.items.map((i) => [i['eventId'], i['kind']]), [['A', 'original'], ['R', 'relation']], 'the owner holds both read rights: both rows are listed in commit order');
    const onlyRelations = await readAll(c, OWNER_HISTORY, { stream: 'archive', order: 'logSeq-asc', kinds: ['relation'] });
    assert.deepEqual(onlyRelations.items.map((i) => i['eventId']), ['R'], 'the kinds filter selects relations within the archive stream');
    const origOnly = ctx({ principalRef: 'actor-unknown', purpose: 'history', capabilityRefs: ['orig-only'] });
    const page = await readAll(c, origOnly);
    assert.deepEqual(page.items.map((i) => i['eventId']), ['A'], 'no read_relation right: the relation is not listed');
    assert.equal((page.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 0, 'and it is not counted');
    const viaArchive = await byId(c, origOnly, 'archive', 'R');
    assertStatus(viaArchive, 'rejected');
    assert.deepEqual(shape(viaArchive), shape(await byId(c, origOnly, 'archive', 'evt-ghost')), 'refused like a missing record');
    const relOnly = ctx({ principalRef: 'actor-unknown', purpose: 'history', capabilityRefs: ['rel-only'] });
    assertStatus(await pin(c, relOnly), 'rejected', 'the archive stream still needs a read_original right to pin');
    assert.deepEqual((await readAll(c, relOnly, { stream: 'relations', order: 'logSeq-asc' })).items.map((i) => i['eventId']), [], 'and a relation read right never stands in for the target read right (audit F04)');
  } finally {
    await c.close();
  }
});

test('D3 / G-READ-HOLD: a principal\'s held read rights decide what is an actual source: with owner-read held, a basis naming O is checked for derive (visible to one entitled to O); without any right over O the hidden and absent worlds are identical', async () => {
  const narrowCaps = [cap('read-N', 'actor-owner', ['read_original', 'read_relation'], ['history', 'interpretation'], SET('N')), cap('derive-N', 'actor-owner', ['derive'], ['interpretation'], SET('N')), cap('append-all', 'actor-owner', ['append_relation'], ['interpretation'], SCOPE)];
  const writer = ctx({ purpose: 'interpretation', capabilityRefs: ['read-N', 'derive-N', 'append-all'] });
  const membership = [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('M', sourceKey({ messageId: 'M' })), member('N', { localOperationId: 'R' }), member('N', { localOperationId: 'R-M' })];
  async function world(label: string, hidden: boolean, revokeOwnerRead: boolean): Promise<{ c: Child; write: Result; o: string | null }> {
    const c = Child.start(label);
    assertStatus(await createStore(c, dbPath(label), { fixtureAuthority: fixtureAuthority({ capabilities: [...narrowCaps, cap('read-M', 'actor-owner', ['read_original'], ['history'], SET('M'))] }), sourceMembership: membership, testIdSequence: [...(revokeOwnerRead ? ['ctl-revoke'] : []), 'N', 'ref', 'R', 'M-rec'] }), 'created');
    if (revokeOwnerRead) assertStatus(await revoke(c, 'v', ['owner-read']), 'accepted');
    assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'N' })))['eventId'], 'N');
    let o: string | null = null;
    if (hidden) {
      assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'O' })))['eventId'], 'ref');
      o = 'ref';
    } else {
      assert.equal((await saveOriginal(c, 'mixed', { ...GROUP_KEY, messageId: 'pad' }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }))['eventId'], 'ref');
    }
    const write = await c.send('appendOriginal', { record: relation(['N'], { basisRefs: ['ref'] }), localOperationId: 'R' }, writer);
    return { c, write, o };
  }
  // owner-read held: the owner is entitled to O, so O is an actual source and derive-N does not reach it
  const held = { hidden: await world('t19-d3-held-hidden', true, false), absent: await world('t19-d3-held-absent', false, false) };
  assertStatus(held.hidden.write, 'rejected', 'held owner-read makes O an actual source; derive-N does not cover it');
  assert.equal(held.hidden.write['code'], 'not_authorized');
  assertStatus(held.absent.write, 'saved', 'an opaque string that names no record of this scope blocks nothing');
  assertStatus(await byId(held.hidden.c, OWNER_HISTORY, 'archive', 'ref'), 'record', 'the same principal reads O directly: the difference is visible only to one entitled to O');
  const m = await c2(held.hidden.c, writer);
  assertStatus(m, 'rejected', 'a readable M-set basis outside derive-N is refused the same way: this is a derive check, not an existence probe');
  assert.equal(m['code'], 'not_authorized');
  // owner-read revoked: no right over O is held, the string is opaque, the two worlds are identical
  const bare = { hidden: await world('t19-d3-bare-hidden', true, true), absent: await world('t19-d3-bare-absent', false, true) };
  assert.deepEqual(shape(bare.hidden.write), shape(bare.absent.write), 'without a held right over O the receipts are identical');
  assertStatus(bare.hidden.write, 'saved');
  const reader = ctx({ purpose: 'history', capabilityRefs: ['read-N'] });
  const rh = await byId(bare.hidden.c, reader, 'relations', 'R');
  const ra = await byId(bare.absent.c, reader, 'relations', 'R');
  assert.deepEqual({ ...rh }, { ...ra }, 'and so is the complete visible result of the written relation');
  assert.deepEqual((rh['relation'] as Record<string, unknown>)['basisRefs'], [], 'the string is projected to neither');
  for (const w of [held.hidden, held.absent, bare.hidden, bare.absent]) await w.c.close();
});

/** A readable M-set record outside derive-N as a basis: the same refusal as for O (the check is derive coverage). */
async function c2(c: Child, writer: Record<string, unknown>): Promise<Result> {
  // the M record is readable through the held read-M right but derive-N does not reach M: the same refusal as for O
  const m = await saveOriginal(c, 'later', sourceKey({ messageId: 'M' }));
  assertStatus(m, 'saved');
  return c.send('appendOriginal', { record: relation(['N'], { basisRefs: [m['eventId'] as string] }), localOperationId: 'R-M' }, writer);
}
