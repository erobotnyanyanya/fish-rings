// Regression for the Codex re-review of seal-v3 (audit findings C3-01, C3-02 and the source-control observation; audit
// numbers, NOT the fault hooks). Paired worlds are compared as complete visible results; every refusal has its legal
// positive twin, the sources stay readable, and the independent group scope continues.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, openStore, payloadMeta, pin, readAll, record, saveOriginal, sourceKey, type Result , member, currentAuthority } from './harness.js';

const SCOPE = { type: 'scope', scopeId: 'owner-test' };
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
const reader = (purpose: string, capabilityRefs: string[], recoveryEvidenceRefs: string[] = []): Record<string, unknown> => ctx({ principalRef: 'actor-unknown', purpose, capabilityRefs, recoveryEvidenceRefs });
const N_READER = cap('N-reader', 'actor-unknown', ['read_original', 'read_relation'], ['history'], SET('N'));
const NM_READER = cap('NM-reader', 'actor-unknown', ['read_original', 'read_relation'], ['history'], SET('N', 'M'));
const N_SAVER = cap('N-saver', 'actor-unknown', ['save_original'], ['archive'], SET('N'));
const interpretation = (targets: string[], o: { set?: string; basisRefs?: string[]; formation?: Record<string, unknown> } = {}): Record<string, unknown> =>
  record('feedback', {
    kind: 'relation',
    speaker: null,
    relation: { relationType: 'interpretation', targets: targets.map((eventId) => ({ eventId })), resolution: targets.length > 0 ? 'resolved' : 'unresolved', basisRefs: o.basisRefs ?? [], supersedes: [], chainId: 'chain-model' },
    sourceProvenance: prov(o.set ?? 'N'),
    ...(o.formation !== undefined ? { formation: o.formation } : {}),
  });
const modelFormation = (basisRefs: string[]): Record<string, unknown> => ({ mode: 'model_inference', basisRefs, unknownDimensions: [] });
const controlHead = async (c: Child): Promise<string> => (((await c.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
const byId = async (c: Child, context: Record<string, unknown>, stream: string, eventId: string): Promise<Result> =>
  c.send('readById', { readHandle: (await pin(c, context, { stream, order: 'logSeq-asc' }))['readHandle'], eventId }, context);
const refsOf = (r: Result, field: 'relation' | 'formation'): unknown => (r[field] as Record<string, unknown>)['basisRefs'];
const groupContinues = async (c: Child, label: string): Promise<void> => {
  const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'group-' + label }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', label + ': the independent group scope keeps saving');
  const page = await readAll(c, GROUP_HISTORY);
  assert.ok(page.items.some((i) => i['eventId'] === g['eventId']), label + ': and reading');
};

type Field = 'original-formation' | 'relation-basis' | 'relation-formation';

/** Two worlds that differ only in whether the private M record carries the probed id: the same N original, the same
 *  basis string, the same writers, the same heads. The absent world pads the log with another M record. */
async function world(label: string, field: Field, hidden: boolean): Promise<{ c: Child; visibleId: string; writeReceipt: Result }> {
  const c = Child.start(label);
  const authority = fixtureAuthority({ capabilities: [N_READER, NM_READER, N_SAVER] });
  assertStatus(await createStore(c, dbPath(label), { sourceMembership: [member('N', sourceKey({ messageId: 'A' }), field === 'original-formation' ? 'actor-unknown' : 'actor-owner'), member('M', sourceKey({ messageId: 'M' })), member('N', { localOperationId: 'R' })], fixtureAuthority: authority, testIdSequence: ['A', hidden ? 'probe-id' : 'padding', 'R'] }), 'created');
  let writeReceipt: Result;
  if (field === 'original-formation') {
    // the N-only writer holds no read right over M: whatever "probe-id" is, it is an opaque string for this write
    const unknownWriter = ctx({ principalRef: 'actor-unknown', purpose: 'archive', capabilityRefs: ['N-saver'] });
    writeReceipt = await c.send('appendOriginal', { record: record('short', { writer: 'actor-unknown', speaker: 'actor-unknown', subjects: ['actor-unknown'], formation: { mode: 'statement', basisRefs: ['probe-id'], unknownDimensions: [] }, sourceProvenance: prov('N') }), sourceKey: sourceKey({ messageId: 'A' }) }, unknownWriter);
  } else {
    writeReceipt = await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  }
  assertStatus(writeReceipt, 'saved', label + ': the guessed basis string never blocks the write');
  assert.equal(writeReceipt['eventId'], 'A');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'M' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }))['eventId'], hidden ? 'probe-id' : 'padding');
  if (field !== 'original-formation') {
    const rec = field === 'relation-basis' ? interpretation(['A'], { basisRefs: ['probe-id'] }) : interpretation(['A'], { formation: modelFormation(['probe-id']) });
    const r = await c.send('appendOriginal', { record: rec, localOperationId: 'R' }, OWNER_APPEND);
    assertStatus(r, 'saved', label + ': the owner may derive from M, so the write succeeds whether or not probe-id is a record');
    assert.equal(r['eventId'], 'R');
    writeReceipt = r;
  }
  return { c, visibleId: field === 'original-formation' ? 'A' : 'R', writeReceipt };
}

test('audit C3-01: a basis string that names a hidden record and one that names nothing give byte-identical complete visible results to an N-only reader (original formation, relation basis, relation formation); the direct probe is refused identically; a reader with M rights sees exactly the records it may read', async () => {
  const fields: Field[] = ['original-formation', 'relation-basis', 'relation-formation'];
  for (const field of fields) {
    const h = await world('t13-c3-01-' + field + '-hidden', field, true);
    const a = await world('t13-c3-01-' + field + '-absent', field, false);
    assert.deepEqual({ ...h.writeReceipt }, { ...a.writeReceipt }, field + ': the write receipt does not depend on whether the string is a hidden record');
    const stream = field === 'original-formation' ? 'archive' : 'relations';
    const refField = field === 'relation-basis' ? 'relation' : 'formation';
    const nOnly = reader('history', ['N-reader']);
    const vh = await byId(h.c, nOnly, stream, h.visibleId);
    const va = await byId(a.c, nOnly, stream, a.visibleId);
    assertStatus(vh, 'record');
    assert.deepEqual({ ...vh }, { ...va }, field + ': hidden-exists and absent worlds are indistinguishable in the complete visible result');
    assert.deepEqual(refsOf(vh, refField), [], field + ': the probed string is projected in neither world');
    assert.equal((vh['payload'] as Record<string, unknown>)['bytesBase64'], payloadMeta(field === 'original-formation' ? 'short' : 'feedback').bytesBase64, 'the visible record stays complete');
    assert.equal(((await byId(h.c, nOnly, 'archive', 'A'))['payload'] as Record<string, unknown>)['bytesBase64'], payloadMeta('short').bytesBase64, 'the N original stays complete');
    assert.ok(!JSON.stringify(vh).includes('probe-id') && !JSON.stringify(vh).includes('padding'), 'no field names either private record');
    const ph = await byId(h.c, nOnly, 'archive', 'probe-id');
    const pa = await byId(a.c, nOnly, 'archive', 'probe-id');
    assertStatus(ph, 'rejected');
    assert.equal(ph['code'], 'not_authorized');
    assert.deepEqual({ ...ph }, { ...pa }, field + ': the direct probe of the id is refused identically');
    // a reader whose set includes M: the projection is exactly the records that reader may read now
    const nm = reader('history', ['NM-reader']);
    const fh = await byId(h.c, nm, stream, h.visibleId);
    const fa = await byId(a.c, nm, stream, a.visibleId);
    assertStatus(fh, 'record');
    assert.deepEqual(refsOf(fh, refField), ['probe-id'], field + ': with M rights the existing private record is named');
    assert.deepEqual(refsOf(fa, refField), [], field + ': a string that is no record is not projected for anyone');
    assertStatus(await byId(h.c, nm, 'archive', 'probe-id'), 'record');
    // the owner reads with a scope-wide capability: the private record is named when it exists, and the same string is
    // projected as the opaque justification it is when it names no record, so this reader sees identical results too
    const oh = await byId(h.c, OWNER_HISTORY, stream, h.visibleId);
    const oa = await byId(a.c, OWNER_HISTORY, stream, a.visibleId);
    assert.deepEqual(refsOf(oh, refField), ['probe-id'], field + ': a scope-wide reader is shown the string in the hidden world');
    assert.deepEqual(refsOf(oa, refField), ['probe-id'], field + ': and in the absent world');
    assert.deepEqual({ ...oh }, { ...oa }, field + ': a scope-wide reader gets identical complete results as well');
    await h.c.close();
    await a.c.close();
  }
});

test('audit C3-02: a readable record named in relation.basisRefs or formation.basisRefs is an actual source: derive-N cannot derive from O through a basis field, with or without targets, as a relation or as an original; derive over the whole scope can; opaque strings and N bases never block', async () => {
  const path = dbPath('t13-c3-02');
  const c = Child.start('t13-c3-02');
  const authority = fixtureAuthority({
    capabilities: [
      cap('append-wide', 'actor-owner', ['append_relation'], ['interpretation'], SCOPE),
      cap('derive-N', 'actor-owner', ['derive'], ['interpretation'], SET('N')),
      cap('derive-all', 'actor-owner', ['derive'], ['interpretation'], SCOPE),
      cap('read-wide', 'actor-owner', ['read_original', 'read_relation'], ['history', 'interpretation'], SCOPE),
      cap('save-derive-N', 'actor-owner', ['save_original', 'derive'], ['archive'], SET('N')),
      cap('save-derive-all', 'actor-owner', ['save_original', 'derive'], ['archive'], SCOPE),
    ],
  });
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('N', sourceKey({ messageId: 'F' })), member('N', { localOperationId: 'R-legal' }), member('N', { localOperationId: 'R-basis' }), member('N', { localOperationId: 'R-form' }), member('N', { localOperationId: 'R-none' })], fixtureAuthority: authority, testIdSequence: ['orig-N', 'orig-O', 'rel-legal', 'rel-basis', 'rel-form', 'rel-none', 'orig-form'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
  const narrow = ctx({ purpose: 'interpretation', capabilityRefs: ['append-wide', 'derive-N', 'read-wide'] });
  assertStatus(await byId(c, narrow, 'archive', 'orig-O'), 'record', 'O is an actual, currently readable source for this very writer under this very purpose');
  const viaBasis = await c.send('appendOriginal', { record: interpretation(['orig-N'], { basisRefs: ['orig-O'] }), localOperationId: 'R-basis' }, narrow);
  assertStatus(viaBasis, 'rejected', 'O moved from targets to relation.basisRefs is still a source derive-N does not reach');
  assert.equal(viaBasis['code'], 'not_authorized');
  const viaFormation = await c.send('appendOriginal', { record: interpretation(['orig-N'], { formation: modelFormation(['orig-O']) }), localOperationId: 'R-form' }, narrow);
  assertStatus(viaFormation, 'rejected', 'the same through formation.basisRefs');
  assert.equal(viaFormation['code'], 'not_authorized');
  const noTargets = await c.send('appendOriginal', { record: interpretation([], { basisRefs: ['orig-O'] }), localOperationId: 'R-none' }, narrow);
  assertStatus(noTargets, 'rejected', 'and with no targets at all');
  assert.equal(noTargets['code'], 'not_authorized');
  const legal = await c.send('appendOriginal', { record: interpretation(['orig-N'], { basisRefs: ['orig-N', 'explicit-basis-note'], formation: modelFormation(['orig-N', 'another-note']) }), localOperationId: 'R-legal' }, narrow);
  assertStatus(legal, 'saved', 'N bases within derive-N and opaque strings do not block');
  assert.equal(legal['eventId'], 'rel-legal');
  // positive twin: the derive right over the whole scope accepts the same three writes
  const wide = ctx({ purpose: 'interpretation', capabilityRefs: ['append-wide', 'derive-all', 'read-wide'] });
  assert.equal((await c.send('appendOriginal', { record: interpretation(['orig-N'], { basisRefs: ['orig-O'] }), localOperationId: 'R-basis' }, wide))['eventId'], 'rel-basis');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['orig-N'], { formation: modelFormation(['orig-O']) }), localOperationId: 'R-form' }, wide))['eventId'], 'rel-form');
  assert.equal((await c.send('appendOriginal', { record: interpretation([], { basisRefs: ['orig-O'] }), localOperationId: 'R-none' }, wide))['eventId'], 'rel-none');
  // an original formed from O is a derivation too: save_original plus derive-N refuses, save_original plus derive over the scope saves
  const formedNarrow = await saveOriginal(c, 'feedback', sourceKey({ messageId: 'F' }), ctx({ purpose: 'archive', capabilityRefs: ['save-derive-N'] }), { sourceProvenance: prov('N'), formation: modelFormation(['orig-O']) });
  assertStatus(formedNarrow, 'rejected', 'changing the record kind does not bypass the source check');
  assert.equal(formedNarrow['code'], 'not_authorized');
  const formedWide = await saveOriginal(c, 'feedback', sourceKey({ messageId: 'F' }), ctx({ purpose: 'archive', capabilityRefs: ['save-derive-all'] }), { sourceProvenance: prov('N'), formation: modelFormation(['orig-O']) });
  assertStatus(formedWide, 'saved');
  assert.equal(formedWide['eventId'], 'orig-form');
  // the sources are untouched and the saved records name the O basis to a reader who may read O
  const full = ctx({ purpose: 'history', capabilityRefs: ['read-wide'] });
  assertStatus(await byId(c, full, 'archive', 'orig-O'), 'record');
  const rels = await readAll(c, full, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), ['rel-legal', 'rel-basis', 'rel-form', 'rel-none'], 'only the legal derivations exist');
  assert.deepEqual(refsOf(rels.items[0] as Result, 'relation'), ['orig-N', 'explicit-basis-note'], 'a scope-wide reader outside a gap is shown the opaque string as written');
  assert.deepEqual(refsOf(rels.items[0] as Result, 'formation'), ['orig-N', 'another-note']);
  assert.deepEqual(refsOf(rels.items[1] as Result, 'relation'), ['orig-O']);
  assert.deepEqual(refsOf(rels.items[2] as Result, 'formation'), ['orig-O']);
  assert.deepEqual(refsOf(await byId(c, full, 'archive', 'orig-form'), 'formation'), ['orig-O']);
  assert.equal(await controlHead(c), '0', 'ordinary derivations never advance the control head');
  assertStatus(await c.close(), 'closed');
  // recovery: complete independent evidence over N and O does not supply the missing derive capability over O
  const c2 = Child.start('t13-c3-02-recovery');
  const opened = await openStore(c2, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('current-full', 'actor-owner', ['append_relation', 'derive', 'read_original', 'read_relation'], ['history', 'interpretation'], ['N', 'O'])], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('N', sourceKey({ messageId: 'F' })), member('N', { localOperationId: 'R-legal' }), member('N', { localOperationId: 'R-basis' }), member('N', { localOperationId: 'R-form' }), member('N', { localOperationId: 'R-none' }), member('N', { localOperationId: 'gap-basis' }), member('N', { localOperationId: 'gap-formation' }), member('N', { localOperationId: 'gap-no-targets' })]) });
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const gapNarrow = { ...narrow, recoveryEvidenceRefs: ['current-full'] };
  assertStatus(await byId(c2, gapNarrow, 'archive', 'orig-O'), 'record', 'O is readable under the gap with this evidence');
  for (const [label, rec] of [
    ['basis', interpretation(['orig-N'], { basisRefs: ['orig-O'] })],
    ['formation', interpretation(['orig-N'], { formation: modelFormation(['orig-O']) })],
    ['no-targets', interpretation([], { basisRefs: ['orig-O'] })],
  ] as const) {
    const r = await c2.send('appendOriginal', { record: rec, localOperationId: 'gap-' + label }, gapNarrow);
    assertStatus(r, 'rejected', 'gap ' + label + ': evidence covers reading O, the derive capability still does not');
    assert.equal(r['code'], 'not_authorized');
    assertStatus(await c2.send('appendOriginal', { record: rec, localOperationId: 'gap-' + label }, { ...wide, recoveryEvidenceRefs: ['current-full'] }), 'saved', 'gap ' + label + ': the complete derive right with complete evidence saves');
  }
  await groupContinues(c2, 'c3-02');
  await c2.close();
});

test('audit C3 observation: a source whose use is restricted for this purpose cannot be used to form a relation under this purpose (target or basis); a restriction for another purpose does not interfere; an undecidable boundary refuses as unknown; a released restriction lets the same write through', async () => {
  const path = dbPath('t13-c3-source-control');
  const c = Child.start('t13-c3-source-control');
  const authority = fixtureAuthority({ capabilities: [cap('source-user', 'actor-unknown', ['read_original', 'read_relation', 'derive', 'append_relation'], ['interpretation'], SCOPE)] });
  // accepted controls consume ids of the fixed sequence as well
  assertStatus(await createStore(c, path, { fixtureAuthority: authority, testIdSequence: ['N1', 'N2', 'N3', 'ctl-N1', 'ctl-N2', 'ctl-N3', 'R-other-purpose', 'R-other-session', 'ctl-release', 'R-released'] }), 'created');
  for (const id of ['N1', 'N2', 'N3']) assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: id }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], id);
  const restrict = (operationId: string, id: string, purposes: string[], applicability: Record<string, unknown>): Record<string, unknown> => ({ operationId, kind: 'restrict_use', targets: [{ type: 'record', id }], purposes, basisRefs: ['explicit-owner-basis'], applicability });
  const r1 = await c.send('acceptControl', restrict('limit-N1', 'N1', ['interpretation'], { type: 'unbounded' }), OWNER_CONTROL);
  assertStatus(r1, 'accepted');
  assert.equal(r1['controlId'], 'ctl-N1');
  assertStatus(await c.send('acceptControl', restrict('limit-N2', 'N2', ['proactive'], { type: 'unbounded' }), OWNER_CONTROL), 'accepted');
  assertStatus(await c.send('acceptControl', restrict('limit-N3', 'N3', ['interpretation'], { type: 'session', sessionId: 'S1' }), OWNER_CONTROL), 'accepted');
  const user = ctx({ principalRef: 'actor-unknown', purpose: 'interpretation', capabilityRefs: ['source-user'] });
  const direct = await byId(c, user, 'archive', 'N1');
  assertStatus(direct, 'restricted', 'reading N1 for interpretation is refused by the control');
  assert.equal(direct['code'], 'restricted_by_control');
  const asTarget = await c.send('appendOriginal', { record: interpretation(['N1']), localOperationId: 'on-N1' }, user);
  assertStatus(asTarget, 'rejected', 'forming an interpretation from N1 is using N1 for interpretation');
  assert.equal(asTarget['code'], 'restricted_by_control');
  const asBasis = await c.send('appendOriginal', { record: interpretation(['N2'], { basisRefs: ['N1'] }), localOperationId: 'N1-as-basis' }, user);
  assertStatus(asBasis, 'rejected', 'the same when N1 is an actual basis');
  assert.equal(asBasis['code'], 'restricted_by_control');
  const otherPurpose = await c.send('appendOriginal', { record: interpretation(['N2']), localOperationId: 'on-N2' }, user);
  assertStatus(otherPurpose, 'saved', 'a restriction for proactive use does not touch an interpretation');
  assert.equal(otherPurpose['eventId'], 'R-other-purpose');
  const inSession = await c.send('appendOriginal', { record: interpretation(['N3']), localOperationId: 'on-N3-S1' }, user);
  assertStatus(inSession, 'rejected', 'the session-bound restriction is active in S1');
  assert.equal(inSession['code'], 'restricted_by_control');
  const unknownSession = await c.send('appendOriginal', { record: interpretation(['N3']), localOperationId: 'on-N3-unknown' }, { ...user, logicalSessionId: null });
  assertStatus(unknownSession, 'rejected', 'without a trusted session identity the boundary is undecidable');
  assert.equal(unknownSession['code'], 'applicability_unknown');
  const otherSession = await c.send('appendOriginal', { record: interpretation(['N3']), localOperationId: 'on-N3-S2' }, { ...user, logicalSessionId: 'S2' });
  assertStatus(otherSession, 'saved', 'outside the session boundary only that restriction is inactive');
  assert.equal(otherSession['eventId'], 'R-other-session');
  assertStatus(await c.send('acceptControl', { operationId: 'release-N1', kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-owner-release'], referencedControlIds: [r1['controlId']] }, OWNER_CONTROL), 'accepted');
  const afterRelease = await c.send('appendOriginal', { record: interpretation(['N1']), localOperationId: 'on-N1' }, user);
  assertStatus(afterRelease, 'saved', 'once released the identical write is accepted');
  assert.equal(afterRelease['eventId'], 'R-released');
  assertStatus(await byId(c, user, 'archive', 'N1'), 'record');
  // reading applies the same boundary: in S1 the relation on N3 is restricted together with its target, in S2 it is readable
  const inS1 = await readAll(c, user, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(inS1.items.map((i) => i['eventId']), ['R-other-purpose', 'R-released'], 'no refused relation was written; the N3 relation is restricted in S1');
  const inS2 = await readAll(c, { ...user, logicalSessionId: 'S2' }, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(inS2.items.map((i) => i['eventId']), ['R-other-purpose', 'R-other-session', 'R-released'], 'outside the session boundary all three are readable');
  assert.equal(await controlHead(c), '4', 'only the four accepted controls advanced the control head');
  await groupContinues(c, 'c3-source-control');
  await c.close();
});
