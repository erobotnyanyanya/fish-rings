// Regression for the Codex re-review of seal-v4 (audit findings C4-01, C4-02; audit numbers, NOT the fault hooks), which
// reached this implementation together with the seal-v5 review: a current use restriction on an actual source must reach
// every record formed from it, transitively, on the write side (a parent that is restricted for this purpose cannot be
// used as a source of a new relation, wherever it is referenced) and on the read side (a relation formed from a basis
// source that is restricted later is restricted for that purpose and leaves the page). Every refusal has its legal
// positive twin (another purpose, another session, the released control); originals stay saved; the group scope continues.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Child, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_KEY, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, pin, readAll, record, saveOriginal, sourceKey, type Result } from './harness.js';

const SCOPE = { type: 'scope', scopeId: 'owner-test' };
const cap = (id: string, principalRef: string, operations: string[], purposes: string[], targets: Record<string, unknown>): Record<string, unknown> => ({
  id,
  issuer: 'fixture-independent-authority',
  principalRef,
  scopeId: 'owner-test',
  operations,
  purposes,
  targets,
  basis: 'explicit-audit-variation-of-fixed-fixture',
});
// the same explicit capability the review used: interpretation read/derive/append for one principal over the scope
const SOURCE_USER = cap('source-user', 'actor-unknown', ['save_original', 'read_original', 'read_relation', 'derive', 'append_relation'], ['interpretation'], SCOPE);
const user = (session: string | null = 'S1'): Record<string, unknown> => ctx({ principalRef: 'actor-unknown', purpose: 'interpretation', capabilityRefs: ['source-user'], logicalSessionId: session });
const prov = { sourceSet: 'N' };
const rel = (o: { targets?: string[]; basisRefs?: string[]; formationBasis?: string[] }): Record<string, unknown> =>
  record('feedback', {
    kind: 'relation',
    writer: 'actor-unknown',
    speaker: null,
    subjects: ['actor-unknown'],
    relation: { relationType: 'interpretation', chainId: 'chain-model', targets: (o.targets ?? []).map((eventId) => ({ eventId })), resolution: (o.targets ?? []).length > 0 ? 'resolved' : 'unresolved', basisRefs: o.basisRefs ?? [], supersedes: [] },
    sourceProvenance: prov,
    ...(o.formationBasis !== undefined ? { formation: { mode: 'model_inference', basisRefs: o.formationBasis, unknownDimensions: [] } } : {}),
  });
type Field = 'targets' | 'relation-basisRefs' | 'formation-basisRefs';
const FIELDS: Field[] = ['targets', 'relation-basisRefs', 'formation-basisRefs'];
const childOf = (field: Field, parent: string): Record<string, unknown> => (field === 'targets' ? rel({ targets: [parent] }) : field === 'relation-basisRefs' ? rel({ basisRefs: [parent] }) : rel({ formationBasis: [parent] }));
type Mode = 'same-purpose' | 'unknown-session';
const MODES: Mode[] = ['same-purpose', 'unknown-session'];
const code = (mode: Mode): string => (mode === 'unknown-session' ? 'applicability_unknown' : 'restricted_by_control');
const applicabilityOf = (mode: Mode): Record<string, unknown> => (mode === 'unknown-session' ? { type: 'session', sessionId: 'S1' } : { type: 'unbounded' });
const callerOf = (mode: Mode): Record<string, unknown> => user(mode === 'unknown-session' ? null : 'S1');
const restrict = (c: Child, id: string, target: string, purposes: string[], applicability: Record<string, unknown>): Promise<Result> =>
  c.send('acceptControl', { operationId: 'limit-' + id, kind: 'restrict_use', targets: [{ type: 'record', id: target }], purposes, basisRefs: [], applicability }, OWNER_CONTROL);
const release = (c: Child, id: string, controlId: string): Promise<Result> =>
  c.send('acceptControl', { operationId: 'release-' + id, kind: 'release_restriction', targets: [], purposes: [], basisRefs: ['explicit-owner-release'], referencedControlIds: [controlId] }, OWNER_CONTROL);
const byId = async (c: Child, context: Record<string, unknown>, stream: string, eventId: string): Promise<Result> =>
  c.send('readById', { readHandle: (await pin(c, context, { stream, order: 'logSeq-asc' }))['readHandle'], eventId }, context);
const relations = (c: Child, context: Record<string, unknown>): Promise<{ items: Record<string, unknown>[]; pages: Result[]; pinned: Result }> => readAll(c, context, { stream: 'relations', order: 'logSeq-asc' });
const filteredOf = (page: { pages: Result[] }): unknown => (page.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'];
const controlHead = async (c: Child): Promise<string> => (((await c.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;
const refsOf = (r: Result, field: 'relation' | 'formation'): unknown => (r[field] as Record<string, unknown>)['basisRefs'];
const groupContinues = async (c: Child, label: string): Promise<void> => {
  const g = await saveOriginal(c, 'short', { ...GROUP_KEY, messageId: 'group-' + label }, GROUP_ARCHIVE, { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] });
  assertStatus(g, 'saved', label + ': the independent group scope keeps saving');
  const page = await readAll(c, GROUP_HISTORY);
  assert.ok(page.items.some((i) => i['eventId'] === g['eventId']), label + ': and reading');
};

test('audit C4-01: a parent relation whose source is restricted for this purpose is itself not usable as a source under this purpose, as a target, a relation basis or a formation basis; an undecidable session boundary refuses as unknown; another purpose, another session and the released control let the same writes through', async () => {
  for (const mode of MODES) {
    const c = Child.start('t15-c4-01-' + mode);
    assertStatus(await createStore(c, dbPath('t15-c4-01-' + mode), { fixtureAuthority: fixtureAuthority({ capabilities: [SOURCE_USER] }), testIdSequence: ['A', 'B'] }), 'created');
    assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov }))['eventId'], 'A');
    const b = await c.send('appendOriginal', { record: rel({ targets: ['A'] }), localOperationId: 'B' }, user());
    assertStatus(b, 'saved');
    assert.equal(b['eventId'], 'B');
    const limit = await restrict(c, 'A', 'A', ['interpretation'], applicabilityOf(mode));
    assertStatus(limit, 'accepted');
    const caller = callerOf(mode);
    const parent = await byId(c, caller, 'relations', 'B');
    assertStatus(parent, 'restricted', mode + ': the parent inherits its source\'s restriction on a direct read');
    assert.equal(parent['code'], code(mode));
    const head = await controlHead(c);
    for (const field of FIELDS) {
      const child = await c.send('appendOriginal', { record: childOf(field, 'B'), localOperationId: 'C-' + field }, caller);
      assertStatus(child, 'rejected', mode + '/' + field + ': a parent that is not usable under this purpose cannot be used as a source');
      assert.equal(child['code'], code(mode), mode + '/' + field + ': the refusal names the same condition the read did');
    }
    assert.equal(await controlHead(c), head, 'refused writes advance nothing');
    const page = await relations(c, caller);
    assert.equal(page.items.length, 0, mode + ': the restricted parent is not listed');
    assert.equal(filteredOf(page), 1, mode + ': and is counted as filtered, like any restricted record');
    assertStatus(await byId(c, OWNER_HISTORY, 'archive', 'A'), 'record', 'the original A stays saved and readable for a purpose the control does not name');
    if (mode === 'unknown-session') {
      const s2 = user('S2');
      assertStatus(await byId(c, s2, 'relations', 'B'), 'record', 'outside the session boundary the parent is readable');
      const okChild = await c.send('appendOriginal', { record: rel({ targets: ['B'] }), localOperationId: 'C-S2' }, s2);
      assertStatus(okChild, 'saved', 'and usable as a source');
    }
    assertStatus(await release(c, 'A', limit['controlId'] as string), 'accepted');
    assertStatus(await byId(c, caller, 'relations', 'B'), 'record', mode + ': once released the parent is readable again');
    for (const field of FIELDS) assertStatus(await c.send('appendOriginal', { record: childOf(field, 'B'), localOperationId: 'C2-' + field }, caller), 'saved', mode + '/' + field + ': and the identical write is accepted');
    await groupContinues(c, 'c4-01-' + mode);
    await c.close();
  }
  // positive twin: the same chain with a restriction that names another purpose
  const c = Child.start('t15-c4-01-other-purpose');
  assertStatus(await createStore(c, dbPath('t15-c4-01-other-purpose'), { fixtureAuthority: fixtureAuthority({ capabilities: [SOURCE_USER] }), testIdSequence: ['A', 'B'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov }))['eventId'], 'A');
  assertStatus(await c.send('appendOriginal', { record: rel({ targets: ['A'] }), localOperationId: 'B' }, user()), 'saved');
  assertStatus(await restrict(c, 'A', 'A', ['proactive'], { type: 'unbounded' }), 'accepted');
  assertStatus(await byId(c, user(), 'relations', 'B'), 'record', 'a restriction for another purpose does not interfere');
  for (const field of FIELDS) assertStatus(await c.send('appendOriginal', { record: childOf(field, 'B'), localOperationId: 'C-' + field }, user()), 'saved', field + ': the child is saved');
  await c.close();
});

test('audit C4-02: a relation formed from an actual basis source (relation.basisRefs or formation.basisRefs) is restricted for a purpose once that source is restricted for it, on readById and on the page; the source\'s restriction for another purpose, another session or after release leaves the relation readable with its basis listed', async () => {
  for (const field of ['relation-basisRefs', 'formation-basisRefs'] as const) {
    for (const mode of MODES) {
      const label = 't15-c4-02-' + field + '-' + mode;
      const c = Child.start(label);
      assertStatus(await createStore(c, dbPath(label), { fixtureAuthority: fixtureAuthority({ capabilities: [SOURCE_USER] }), testIdSequence: ['A', 'B'] }), 'created');
      assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov }))['eventId'], 'A');
      const u = user();
      const archive = await pin(c, u);
      assertStatus(archive, 'pinned');
      assertStatus(await c.send('readById', { readHandle: archive['readHandle'], eventId: 'A' }, u), 'record', 'the source is actually read before deriving');
      const b = await c.send('appendOriginal', { record: field === 'relation-basisRefs' ? rel({ basisRefs: ['A'] }) : rel({ formationBasis: ['A'] }), localOperationId: 'B' }, u);
      assertStatus(b, 'saved');
      assert.equal(b['eventId'], 'B');
      const limit = await restrict(c, 'A', 'A', ['interpretation'], applicabilityOf(mode));
      assertStatus(limit, 'accepted');
      const caller = callerOf(mode);
      // the original archive handle: the content boundary stays, the current control applies to the read
      const again = await c.send('readById', { readHandle: archive['readHandle'], eventId: 'A' }, caller);
      assertStatus(again, 'restricted', label + ': the source is restricted for this purpose');
      assert.equal(again['code'], code(mode));
      const derived = await byId(c, caller, 'relations', 'B');
      assertStatus(derived, 'restricted', label + ': the relation formed from it is restricted for the same purpose');
      assert.equal(derived['code'], code(mode));
      const page = await relations(c, caller);
      assert.equal(page.items.length, 0, label + ': and leaves the page');
      assert.equal(filteredOf(page), 1, label + ': counted as filtered');
      // the control names interpretation only: a history reader of the owner sees the relation with its basis
      const history = await byId(c, OWNER_HISTORY, 'relations', 'B');
      assertStatus(history, 'record', label + ': another purpose is not affected');
      assert.deepEqual(refsOf(history, field === 'relation-basisRefs' ? 'relation' : 'formation'), ['A']);
      if (mode === 'unknown-session') {
        const s2 = user('S2');
        assertStatus(await byId(c, s2, 'archive', 'A'), 'record', 'outside the session boundary the source is readable');
        assertStatus(await byId(c, s2, 'relations', 'B'), 'record', 'and so is the relation');
      }
      assertStatus(await release(c, 'A', limit['controlId'] as string), 'accepted');
      const after = await byId(c, caller, 'relations', 'B');
      assertStatus(after, 'record', label + ': once released the relation is readable again');
      assert.deepEqual(refsOf(after, field === 'relation-basisRefs' ? 'relation' : 'formation'), ['A'], label + ': with its basis listed');
      assertStatus(await c.send('readById', { readHandle: archive['readHandle'], eventId: 'A' }, caller), 'record');
      await groupContinues(c, label);
      await c.close();
    }
  }
  // positive twin: the source restricted for another purpose only
  const c = Child.start('t15-c4-02-other-purpose');
  assertStatus(await createStore(c, dbPath('t15-c4-02-other-purpose'), { fixtureAuthority: fixtureAuthority({ capabilities: [SOURCE_USER] }), testIdSequence: ['A', 'B'] }), 'created');
  assert.equal((await saveOriginal(c, 'short', sourceKey({ messageId: 'A' }), OWNER_ARCHIVE, { sourceProvenance: prov }))['eventId'], 'A');
  assertStatus(await c.send('appendOriginal', { record: rel({ basisRefs: ['A'] }), localOperationId: 'B' }, user()), 'saved');
  assertStatus(await restrict(c, 'A', 'A', ['proactive'], { type: 'unbounded' }), 'accepted');
  assertStatus(await byId(c, user(), 'archive', 'A'), 'record');
  const b = await byId(c, user(), 'relations', 'B');
  assertStatus(b, 'record', 'a restriction for another purpose does not touch the relation');
  assert.deepEqual(refsOf(b, 'relation'), ['A']);
  await c.close();
});
