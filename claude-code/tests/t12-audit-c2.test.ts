// Regression for the Codex re-review of seal-v2 (audit findings C2-01…C2-05; audit numbers, NOT the fault hooks).
// Every reduced chain of the review is replayed against this entry with fixed identities (testIdSequence), asserting
// the complete visible result, the legal positive twin and the continuation of independent scopes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, openStore, pin, readAll, record, saveOriginal, sourceKey, type Result , member, currentAuthority } from './harness.js';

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
const interpretation = (targets: string[], o: { set?: string; supersedes?: string[]; basisRefs?: string[]; formation?: Record<string, unknown> } = {}): Record<string, unknown> =>
  record('feedback', {
    kind: 'relation',
    speaker: null,
    relation: { relationType: 'interpretation', targets: targets.map((eventId) => ({ eventId })), resolution: 'resolved', basisRefs: o.basisRefs ?? [], supersedes: o.supersedes ?? [], chainId: 'chain-model' },
    sourceProvenance: prov(o.set ?? 'N'),
    ...(o.formation !== undefined ? { formation: o.formation } : {}),
  });
const OWNER_REPLACE = { ...OWNER_APPEND, capabilityRefs: ['owner-append', 'owner-replace-model'] };
const controlHead = async (c: Child): Promise<string> => (((await c.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
const byId = async (c: Child, context: Record<string, unknown>, stream: string, eventId: string): Promise<Result> =>
  c.send('readById', { readHandle: (await pin(c, context, { stream, order: 'logSeq-asc' }))['readHandle'], eventId }, context);
const sameShape = (a: Record<string, unknown>, b: Record<string, unknown>, label: string): void => assert.deepEqual({ ...a, operationId: null }, { ...b, operationId: null }, label);
const groupContinues = async (c: Child, label: string): Promise<void> => {
  const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'group-' + label }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', label + ': the independent group scope keeps saving');
  const page = await readAll(c, GROUP_HISTORY);
  assert.ok(page.items.some((i) => i['eventId'] === g['eventId']), label + ': and reading');
};

test('audit C2-01: revoking a permission needs coverage of the sets the permission acts on; N-only evidence cannot revoke an O-only permission while an N-only one still can', async () => {
  const path = dbPath('t12-c2-01');
  const c = Child.start('t12-c2-01-seed');
  const authority = fixtureAuthority({ capabilities: [cap('O-read', 'actor-owner', ['read_original'], ['history'], SET('O')), cap('N-read', 'actor-owner', ['read_original'], ['history'], SET('N'))] });
  assertStatus(await createStore(c, path, { fixtureAuthority: authority, testIdSequence: ['orig-O', 'orig-N'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
  assertStatus(await c.close(), 'closed');
  const c2 = Child.start('t12-c2-01-recovery');
  const opened = await openStore(c2, path, {
    recoveryDeclaration: DECL,
    currentAuthorityEvidence: currentAuthority([
      evidence('N-control', 'actor-owner', ['control'], ['control'], ['N']),
      evidence('O-read-evidence', 'actor-owner', ['read_original'], ['history'], ['O']),
      evidence('N-read-evidence', 'actor-owner', ['read_original'], ['history'], ['N']),
    ], [member('O', sourceKey({ messageId: 'O' })), member('N', sourceKey({ messageId: 'N' }))]),
  });
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const readO = ctx({ purpose: 'history', capabilityRefs: ['O-read'], recoveryEvidenceRefs: ['O-read-evidence'] });
  const readN = ctx({ purpose: 'history', capabilityRefs: ['N-read'], recoveryEvidenceRefs: ['N-read-evidence'] });
  assertStatus(await byId(c2, readO, 'archive', 'orig-O'), 'record', 'O-read works before any revoke');
  assertStatus(await byId(c2, readN, 'archive', 'orig-N'), 'record', 'N-read works before any revoke');
  const control = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['N-control'] };
  const revokeO = await c2.send('acceptControl', { operationId: 'revoke-O', kind: 'revoke', targets: [], purposes: [], basisRefs: ['N-control'], permissionIds: ['O-read'] }, control);
  assertStatus(revokeO, 'needs_resolution', 'the permission acts on O, which the N-only evidence does not cover');
  assert.equal(revokeO['code'], 'permission_not_located');
  assert.deepEqual(revokeO['permissionIds'], [null]);
  const revokeGhost = await c2.send('acceptControl', { operationId: 'revoke-ghost', kind: 'revoke', targets: [], purposes: [], basisRefs: ['N-control'], permissionIds: ['no-such-permission'] }, control);
  sameShape(revokeO, revokeGhost, 'an uncovered permission and a nonexistent one are indistinguishable');
  const mixed = await c2.send('acceptControl', { operationId: 'revoke-mixed', kind: 'revoke', targets: [], purposes: [], basisRefs: ['N-control'], permissionIds: ['N-read', 'O-read'] }, control);
  assertStatus(mixed, 'needs_resolution');
  assert.deepEqual(mixed['permissionIds'], ['N-read', null], 'the covered id is located, the uncovered one is not; nothing is revoked');
  assert.equal(await controlHead(c2), '0', 'refused revocations advance nothing');
  assertStatus(await byId(c2, readO, 'archive', 'orig-O'), 'record', 'O-read is still active: the projection was not changed');
  // positive twin: the N-only permission is revoked by the same evidence and the revocation takes effect
  const revokeN = await c2.send('acceptControl', { operationId: 'revoke-N', kind: 'revoke', targets: [], purposes: [], basisRefs: ['N-control'], permissionIds: ['N-read'] }, control);
  assertStatus(revokeN, 'accepted');
  assert.equal(await controlHead(c2), '1');
  assertStatus(await pin(c2, readN), 'rejected', 'the revoked N-read no longer authorizes anything');
  assertStatus(await byId(c2, readO, 'archive', 'orig-O'), 'record', 'O-read is untouched by the N revocation');
  assert.equal(((await c2.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN', 'the gap is never cleared by a partial success');
  await groupContinues(c2, 'c2-01');
  await c2.close();
});

test('audit C2-02: deriving from a source needs the derive right over that source\'s own set; derive-N cannot derive from an O target even when append and read cover O', async () => {
  const path = dbPath('t12-c2-02');
  const c = Child.start('t12-c2-02');
  const authority = fixtureAuthority({
    capabilities: [
      cap('append-wide', 'actor-owner', ['append_relation'], ['interpretation'], SCOPE),
      cap('derive-N', 'actor-owner', ['derive'], ['interpretation'], SET('N')),
      cap('read-wide', 'actor-owner', ['read_original', 'read_relation'], ['history', 'interpretation'], SCOPE),
    ],
  });
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('N', { localOperationId: 'R-N' }), member('N', { localOperationId: 'R-O' }), member('N', { localOperationId: 'R-NO' })], fixtureAuthority: authority, testIdSequence: ['orig-N', 'orig-O', 'rel-N', 'rel-N-gap'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'N' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'orig-N');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'O' }), OWNER_ARCHIVE, { sourceProvenance: prov('O') }))['eventId'], 'orig-O');
  const writer = ctx({ purpose: 'interpretation', capabilityRefs: ['append-wide', 'derive-N', 'read-wide'] });
  const fromO = await c.send('appendOriginal', { record: interpretation(['orig-O'], { set: 'N' }), localOperationId: 'R-O' }, writer);
  assertStatus(fromO, 'rejected', 'the relation is filed under N but derives from O: derive-N does not reach O');
  assert.equal(fromO['code'], 'not_authorized');
  const fromN = await c.send('appendOriginal', { record: interpretation(['orig-N'], { set: 'N' }), localOperationId: 'R-N' }, writer);
  assertStatus(fromN, 'saved');
  assert.equal(fromN['eventId'], 'rel-N');
  const both = await c.send('appendOriginal', { record: interpretation(['orig-N', 'orig-O'], { set: 'N' }), localOperationId: 'R-NO' }, writer);
  assertStatus(both, 'rejected', 'one uncovered source refuses the whole relation');
  assertStatus(await c.close(), 'closed');
  // recovery: complete independent evidence over N and O does not supply the missing derive capability over O
  const c2 = Child.start('t12-c2-02-recovery');
  const opened = await openStore(c2, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('current-full', 'actor-owner', ['append_relation', 'derive', 'read_original', 'read_relation'], ['history', 'interpretation'], ['N', 'O'])], [member('N', sourceKey({ messageId: 'N' })), member('O', sourceKey({ messageId: 'O' })), member('N', { localOperationId: 'R-N' }), member('N', { localOperationId: 'R-N-gap' }), member('N', { localOperationId: 'R-O-gap' })]) });
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const gapWriter = { ...writer, recoveryEvidenceRefs: ['current-full'] };
  const gapO = await c2.send('appendOriginal', { record: interpretation(['orig-O'], { set: 'N' }), localOperationId: 'R-O-gap' }, gapWriter);
  assertStatus(gapO, 'rejected');
  assert.equal(gapO['code'], 'not_authorized');
  const gapN = await c2.send('appendOriginal', { record: interpretation(['orig-N'], { set: 'N' }), localOperationId: 'R-N-gap' }, gapWriter);
  assertStatus(gapN, 'saved'); // the fixed id sequence of create does not survive the reopen: the gap relation gets a generated id
  const gapReader = ctx({ purpose: 'history', capabilityRefs: ['read-wide'], recoveryEvidenceRefs: ['current-full'] });
  assertStatus(await byId(c2, gapReader, 'archive', 'orig-O'), 'record', 'the O original is kept, not deleted, and stays readable with read coverage');
  const rels = await readAll(c2, gapReader, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), ['rel-N', gapN['eventId']], 'only the legal N derivations exist');
  assert.equal(await controlHead(c2), '0', 'ordinary interpretations never advance the control head');
  await groupContinues(c2, 'c2-02');
  await c2.close();
});

test('audit C2-03: basis references (relation.basisRefs, formation.basisRefs) name only records the reader could read; hidden ones are neither named nor counted, a string that is no record is projected only to a scope-wide reader outside a gap (seal-v4, audit C3-01), a reader with M rights sees every record', async () => {
  const path = dbPath('t12-c2-03');
  const c = Child.start('t12-c2-03');
  // seal-v4: an original formed from readable records is a derivation and needs the derive right under its purpose (audit C3-02)
  const authority = fixtureAuthority({ capabilities: [N_READER, NM_READER, cap('save-derive', 'actor-owner', ['save_original', 'derive'], ['archive'], SCOPE)] });
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'A' })), member('M', sourceKey({ messageId: 'M' })), member('N', { localOperationId: 'R-rel' }), member('N', { localOperationId: 'R-form' }), member('N', sourceKey({ messageId: 'B' }))], fixtureAuthority: authority, testIdSequence: ['A', 'secret-M', 'R-rel', 'R-form', 'B-form'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'A');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'M' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }))['eventId'], 'secret-M');
  const rRel = await c.send('appendOriginal', { record: interpretation(['A'], { basisRefs: ['secret-M', 'explicit-basis-note'] }), localOperationId: 'R-rel' }, OWNER_APPEND);
  assertStatus(rRel, 'saved');
  const rForm = await c.send('appendOriginal', { record: interpretation(['A'], { formation: { mode: 'model_inference', basisRefs: ['secret-M'], unknownDimensions: [] } }), localOperationId: 'R-form' }, OWNER_APPEND);
  assertStatus(rForm, 'saved');
  const bForm = await saveOriginal(c, 'feedback', sourceKey({ messageId: 'B' }), ctx({ purpose: 'archive', capabilityRefs: ['save-derive'] }), { sourceProvenance: prov('N'), formation: { mode: 'model_inference', basisRefs: ['secret-M', 'A'], unknownDimensions: [] } });
  assert.equal(bForm['eventId'], 'B-form');
  const nOnly = reader('history', ['N-reader']);
  const rels = await readAll(c, nOnly, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), ['R-rel', 'R-form'], 'both relations are readable: their target A is N');
  assert.deepEqual((rels.items[0]?.['relation'] as Record<string, unknown>)['basisRefs'], [], 'the hidden M basis is dropped; the opaque string is no record this reader may read and is dropped the same way (seal-v4)');
  assert.deepEqual((rels.items[0]?.['formation'] as Record<string, unknown>)['basisRefs'], []);
  assert.deepEqual((rels.items[1]?.['formation'] as Record<string, unknown>)['basisRefs'], [], 'formation.basisRefs is filtered the same way');
  assert.deepEqual((rels.items[1]?.['relation'] as Record<string, unknown>)['basisRefs'], []);
  for (const item of rels.items) {
    assert.ok(!JSON.stringify(item).includes('secret-M'), 'no field of the visible relation names the hidden original');
    assert.ok(!JSON.stringify(item).includes('Hidden'), 'and nothing counts it');
  }
  const bSeen = await byId(c, nOnly, 'archive', 'B-form');
  assertStatus(bSeen, 'record');
  assert.deepEqual((bSeen['formation'] as Record<string, unknown>)['basisRefs'], ['A'], 'an original\'s formation basis keeps the readable A and drops the hidden M');
  const direct = await byId(c, nOnly, 'archive', 'secret-M');
  const ghost = await byId(c, nOnly, 'archive', 'evt-ghost');
  assertStatus(direct, 'rejected');
  assert.deepEqual({ ...direct }, { ...ghost }, 'the hidden original itself is refused exactly like a nonexistent one');
  // positive twin: a reader whose set explicitly includes M sees the full basis and the original
  const nm = reader('history', ['NM-reader']);
  const full = await readAll(c, nm, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual((full.items[0]?.['relation'] as Record<string, unknown>)['basisRefs'], ['secret-M'], 'a set-limited reader is shown exactly the records it may read; the opaque string is kept in storage, not projected to it');
  const owner = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual((owner.items[0]?.['relation'] as Record<string, unknown>)['basisRefs'], ['secret-M', 'explicit-basis-note'], 'a reader whose capability covers the whole scope outside a gap is shown the opaque string as written');
  assert.deepEqual((full.items[1]?.['formation'] as Record<string, unknown>)['basisRefs'], ['secret-M']);
  assert.deepEqual(((await byId(c, nm, 'archive', 'B-form'))['formation'] as Record<string, unknown>)['basisRefs'], ['secret-M', 'A']);
  assertStatus(await byId(c, nm, 'archive', 'secret-M'), 'record');
  await c.close();
});

test('audit C2-04: a relation is readable only when every target is, transitively; a hidden relation is not named by the relation it supersedes nor read through an outer relation, and cannot be used as a source to launder its hidden target', async () => {
  const path = dbPath('t12-c2-04');
  const c = Child.start('t12-c2-04');
  const authority = fixtureAuthority({
    capabilities: [
      N_READER,
      NM_READER,
      // two different principals: a held read right counts whether or not this call invokes it (audit F03), so the
      // writer without read_original must not be a principal that holds it through another capability
      cap('rel-writer-no-orig', 'actor-group', ['append_relation', 'derive', 'read_relation'], ['interpretation'], SCOPE),
      cap('rel-writer-full', 'actor-unknown', ['append_relation', 'derive', 'read_relation', 'read_original'], ['interpretation'], SCOPE),
    ],
  });
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'A' })), member('M', sourceKey({ messageId: 'M' })), member('N', { localOperationId: 'R0' }), member('M', { localOperationId: 'H' }), member('N', { localOperationId: 'outer' }), member('N', { localOperationId: 'on-R0' }, 'actor-unknown')], fixtureAuthority: authority, testIdSequence: ['A', 'secret-M', 'R0', 'hidden-rel', 'outer-rel', 'on-R0'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'A');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'M' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }))['eventId'], 'secret-M');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A']), localOperationId: 'R0' }, OWNER_APPEND))['eventId'], 'R0');
  const hidden = await c.send('appendOriginal', { record: interpretation(['secret-M'], { supersedes: ['R0'] }), localOperationId: 'H' }, OWNER_REPLACE);
  assertStatus(hidden, 'saved');
  assert.equal(hidden['eventId'], 'hidden-rel');
  const outer = await c.send('appendOriginal', { record: interpretation(['hidden-rel']), localOperationId: 'outer' }, OWNER_APPEND);
  assertStatus(outer, 'saved');
  assert.equal(outer['eventId'], 'outer-rel');
  const nOnly = reader('history', ['N-reader']);
  const handle = (await pin(c, nOnly, { stream: 'relations', order: 'logSeq-asc' }))['readHandle'];
  const hiddenDirect = await c.send('readById', { readHandle: handle, eventId: 'hidden-rel' }, nOnly);
  assertStatus(hiddenDirect, 'rejected');
  assert.equal(hiddenDirect['code'], 'not_authorized');
  const r0 = await c.send('readById', { readHandle: handle, eventId: 'R0' }, nOnly);
  assertStatus(r0, 'record');
  assert.deepEqual(r0['relationState'], { state: 'superseded', supersededBy: [], chainId: 'chain-model' }, 'superseded mark kept; the superseder, whose target is hidden, is neither named nor counted');
  const outerRead = await c.send('readById', { readHandle: handle, eventId: 'outer-rel' }, nOnly);
  assertStatus(outerRead, 'rejected', 'the outer relation would name the hidden relation: refused as a whole');
  assert.deepEqual({ ...outerRead }, { ...hiddenDirect }, 'with the same shape as the direct refusal');
  const page = await readAll(c, nOnly, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(page.items.map((i) => i['eventId']), ['R0'], 'the page lists only the fully readable relation');
  assert.equal((page.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 0, 'and the hidden ones leave no count');
  assert.ok(!JSON.stringify(page.items).includes('hidden-rel') && !JSON.stringify(page.items).includes('secret-M'));
  // write side: a writer without read_original cannot use R0 (whose target A is an original) as a source
  const noOrig = ctx({ principalRef: 'actor-group', scopeId: 'owner-test', purpose: 'interpretation', capabilityRefs: ['rel-writer-no-orig'] });
  const laundered = await c.send('appendOriginal', { record: interpretation(['R0']), localOperationId: 'on-R0' }, noOrig);
  assertStatus(laundered, 'rejected', 'using a relation as a source means reading its sources too');
  assert.equal(laundered['code'], 'not_authorized');
  const full = ctx({ principalRef: 'actor-unknown', purpose: 'interpretation', capabilityRefs: ['rel-writer-full'] });
  const legal = await c.send('appendOriginal', { record: interpretation(['R0']), localOperationId: 'on-R0' }, full);
  assertStatus(legal, 'saved');
  assert.equal(legal['eventId'], 'on-R0');
  // positive twin: with M explicitly in the reader's set all three relations and the nested reference are visible
  const nm = reader('history', ['NM-reader']);
  const nmHandle = (await pin(c, nm, { stream: 'relations', order: 'logSeq-asc' }))['readHandle'];
  assertStatus(await c.send('readById', { readHandle: nmHandle, eventId: 'hidden-rel' }, nm), 'record');
  const r0Full = await c.send('readById', { readHandle: nmHandle, eventId: 'R0' }, nm);
  assert.deepEqual(r0Full['relationState'], { state: 'superseded', supersededBy: ['hidden-rel'], chainId: 'chain-model' });
  const outerFull = await c.send('readById', { readHandle: nmHandle, eventId: 'outer-rel' }, nm);
  assertStatus(outerFull, 'record');
  assert.deepEqual((outerFull['relation'] as Record<string, unknown>)['targets'], [{ eventId: 'hidden-rel' }]);
  const nmPage = await readAll(c, nm, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(nmPage.items.map((i) => i['eventId']), ['R0', 'hidden-rel', 'outer-rel', 'on-R0']);
  await groupContinues(c, 'c2-04');
  await c.close();
});

async function correctionStore(label: string, replacements: string[]): Promise<Child> {
  const c = Child.start(label);
  assertStatus(await createStore(c, dbPath(label), { sourceMembership: [member('N', sourceKey({ messageId: 'A' })), member('M', sourceKey({ messageId: 'B' })), member('M', sourceKey({ messageId: 'C' }))], fixtureAuthority: fixtureAuthority({ capabilities: [N_READER, NM_READER] }), testIdSequence: ['public-A', 'secret-B', 'secret-C'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'public-A');
  assert.equal((await saveOriginal(c, 'mixed', sourceKey({ messageId: 'B' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }))['eventId'], 'secret-B');
  assert.equal((await saveOriginal(c, 'feedback', sourceKey({ messageId: 'C' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') }))['eventId'], 'secret-C');
  assertStatus(await c.send('acceptControl', { operationId: 'correct-A', kind: 'correct', targets: [{ type: 'record', id: 'public-A' }], purposes: [], basisRefs: ['explicit-correction'], replacementRefs: replacements }, OWNER_CONTROL), 'accepted');
  return c;
}

async function supersederStore(label: string, secondSupersedes: boolean): Promise<Child> {
  const c = Child.start(label);
  assertStatus(await createStore(c, dbPath(label), { sourceMembership: [member('N', sourceKey({ messageId: 'A' })), member('N', { localOperationId: 'R0' }), member('M', { localOperationId: 'S1' }), member('M', { localOperationId: 'S2' })], fixtureAuthority: fixtureAuthority({ capabilities: [N_READER, NM_READER] }), testIdSequence: ['A', 'R0', 'hidden-S1', 'hidden-S2'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'A');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A']), localOperationId: 'R0' }, OWNER_APPEND))['eventId'], 'R0');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A'], { set: 'M', supersedes: ['R0'] }), localOperationId: 'S1' }, OWNER_REPLACE))['eventId'], 'hidden-S1');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A'], { set: 'M', supersedes: secondSupersedes ? ['R0'] : [] }), localOperationId: 'S2' }, OWNER_REPLACE))['eventId'], 'hidden-S2');
  return c;
}

test('audit C2-05: the number of hidden replacements or superseders is not visible; one and two hidden references give byte-identical results, the corrected/superseded marks stay, a reader with M rights sees every id', async () => {
  const nOnly = reader('history', ['N-reader']);
  const nm = reader('history', ['NM-reader']);
  const one = await correctionStore('t12-c2-05-replacement-1', ['secret-B']);
  const two = await correctionStore('t12-c2-05-replacement-2', ['secret-B', 'secret-C']);
  const a1 = await byId(one, nOnly, 'archive', 'public-A');
  const a2 = await byId(two, nOnly, 'archive', 'public-A');
  assertStatus(a1, 'record');
  assert.deepEqual({ ...a1 }, { ...a2 }, 'one or two hidden replacements: identical complete visible result');
  const eff = a1['effective'] as Record<string, unknown>;
  assert.equal(eff['corrected'], true, 'the corrected mark is the necessary non-sensitive state');
  assert.deepEqual(eff['replacementRefs'], []);
  assert.deepEqual(Object.keys(eff).sort(), ['corrected', 'held', 'replacementRefs', 'restrictedPurposes', 'revisionOutsideBoundary', 'storeStatus'], 'no count field exists');
  const aFull = await byId(two, nm, 'archive', 'public-A');
  assert.deepEqual((aFull['effective'] as Record<string, unknown>)['replacementRefs'], ['secret-B', 'secret-C'], 'with M rights every replacement is listed');
  assertStatus(await byId(two, nm, 'archive', 'secret-B'), 'record');
  assertStatus(await byId(two, nOnly, 'archive', 'secret-B'), 'rejected');
  await one.close();
  await two.close();
  const s1 = await supersederStore('t12-c2-05-superseder-1', false);
  const s2 = await supersederStore('t12-c2-05-superseder-2', true);
  const r1 = await byId(s1, nOnly, 'relations', 'R0');
  const r2 = await byId(s2, nOnly, 'relations', 'R0');
  assertStatus(r1, 'record');
  assert.deepEqual({ ...r1 }, { ...r2 }, 'one or two hidden superseders: identical complete visible result');
  assert.deepEqual(r1['relationState'], { state: 'superseded', supersededBy: [], chainId: 'chain-model' }, 'superseded mark kept, no count field');
  const rFull = await byId(s2, nm, 'relations', 'R0');
  assert.deepEqual(rFull['relationState'], { state: 'superseded', supersededBy: ['hidden-S1', 'hidden-S2'], chainId: 'chain-model' });
  assertStatus(await byId(s2, nm, 'relations', 'hidden-S1'), 'record');
  assertStatus(await byId(s2, nOnly, 'relations', 'hidden-S1'), 'rejected');
  // the relations page of the N-only reader lists only R0 in both stores, with no count left behind
  for (const s of [s1, s2]) {
    const page = await readAll(s, nOnly, { stream: 'relations', order: 'logSeq-asc' });
    assert.deepEqual(page.items.map((i) => i['eventId']), ['R0']);
    assert.equal((page.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 0);
  }
  await s1.close();
  await s2.close();
});

test('audit C2 supplement: a hidden coexisting interpretation leaves no mark; the state is coexisting only among relations the reader could read', async () => {
  const path = dbPath('t12-c2-coexist');
  const c = Child.start('t12-c2-coexist');
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'A' })), member('N', { localOperationId: 'R-N' }), member('M', { localOperationId: 'R-M' })], fixtureAuthority: fixtureAuthority({ capabilities: [N_READER, NM_READER] }), testIdSequence: ['A', 'R-N', 'R-M'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') }))['eventId'], 'A');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A']), localOperationId: 'R-N' }, OWNER_APPEND))['eventId'], 'R-N');
  assert.equal((await c.send('appendOriginal', { record: interpretation(['A'], { set: 'M' }), localOperationId: 'R-M' }, OWNER_APPEND))['eventId'], 'R-M');
  const nOnly = await byId(c, reader('history', ['N-reader']), 'relations', 'R-N');
  assert.deepEqual(nOnly['relationState'], { state: 'current', supersededBy: [], chainId: 'chain-model' }, 'the hidden sibling in M is not reflected');
  const nm = await byId(c, reader('history', ['NM-reader']), 'relations', 'R-N');
  assert.deepEqual(nm['relationState'], { state: 'coexisting', supersededBy: [], chainId: 'chain-model' }, 'a reader who may read both sees the coexistence');
  await c.close();
});
