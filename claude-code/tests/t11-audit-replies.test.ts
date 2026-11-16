// Regression for the Codex cross-audit of seal-v1 (audit findings F01–F07; these numbers are NOT the fault hooks F01–F10)
// plus the Store same-process double-holder supplement. Every reduced chain is replayed against this entry with the
// fixed-spec correct behaviour as the assertion, next to a positive twin that keeps the legal path open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { Child, GROUP_ARCHIVE, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, openStore, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId , member, currentAuthority } from './harness.js';
import { Store } from '../src/store.js';
import { parseFixtureAuthority } from '../src/authority.js';
import { KernelError } from '../src/types.js';

const SCOPE = { type: 'scope', scopeId: 'owner-test' };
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
const evidence = (id: string, principalRef: string, operations: string[], purposes: string[], sets: string[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  issuer: 'fixture-independent-authority',
  validatedOutsideGap: true,
  basis: 'external-audit-fixture',
  scopeId: 'owner-test',
  principalRef,
  operations,
  purposes,
  coveredSourceSet: sets,
  coveredRuleDomains: ['owner-content', 'owner-authorization'],
  unresolvedDomains: [],
  permittedResetDomains: [],
  ...extra,
});
const DECL = { kind: 'restored_from_old_backup', affectedScopes: ['owner-test'], independentScopes: ['group-test'], basis: 'explicit-synthetic-recovery' };
const prov = (set: string): Record<string, unknown> => ({ sourceSet: set });
const unknown = (purpose: string, capabilityRefs: string[], recoveryEvidenceRefs: string[] = []): Record<string, unknown> => ctx({ principalRef: 'actor-unknown', purpose, capabilityRefs, recoveryEvidenceRefs });
const restrictUse = (operationId: string, targets: Record<string, unknown>[]): Record<string, unknown> => ({ operationId, kind: 'restrict_use', targets, purposes: ['history'], basisRefs: ['explicit-audit-basis'], applicability: { type: 'unbounded' } });
const interpretation = (targetId: string, o: { supersedes?: string[]; chainId?: string } = {}): Record<string, unknown> =>
  record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: targetId }], resolution: 'resolved', basisRefs: [], supersedes: o.supersedes ?? [], chainId: o.chainId ?? 'chain-model' }, sourceProvenance: prov('N') });
const controlHead = async (c: Child): Promise<string> => (((await c.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'] as string;

test('audit F01: a control capability governs only the rule domains it holds; touching another domain of the same class is not authorized', async () => {
  const path = dbPath('t11-f01');
  const c = Child.start('t11-f01');
  const authority = fixtureAuthority({
    capabilities: [cap('domain-a-only', 'actor-unknown', ['control'], ['control'], SCOPE, { allowedKinds: ['restrict_use'], ruleDomains: ['domain-a'] })],
    ruleDomains: [
      { id: 'domain-a', scopeId: 'owner-test', governs: ['content'] },
      { id: 'domain-b', scopeId: 'owner-test', governs: ['content'] },
    ],
  });
  assertStatus(await createStore(c, path, { fixtureAuthority: authority }), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(a, 'saved');
  const holder = unknown('control', ['domain-a-only']);
  const crossDomain = await c.send('acceptControl', restrictUse('restrict-domain-b', [{ type: 'ruleDomain', id: 'domain-b' }]), holder);
  assertStatus(crossDomain, 'rejected');
  assert.equal(crossDomain['code'], 'not_authorized');
  // a record-level restriction with a capability that holds only one of the two content domains cannot be shown to stay inside domain-a
  const recordLevel = await c.send('acceptControl', restrictUse('restrict-record', [{ type: 'record', id: a['eventId'] as string }]), holder);
  assertStatus(recordLevel, 'rejected');
  assert.equal(await controlHead(c), '0', 'rejected controls advance nothing');
  const untouched = await readAll(c, OWNER_HISTORY);
  assert.deepEqual(untouched.items.map((i) => i['eventId']), [a['eventId']], 'the legal reader is unaffected by the refused control');
  // positive twin: the same capability restricting its own domain is accepted and takes effect for the legal reader
  const ownDomain = await c.send('acceptControl', restrictUse('restrict-domain-a', [{ type: 'ruleDomain', id: 'domain-a' }]), holder);
  assertStatus(ownDomain, 'accepted');
  assert.equal(await controlHead(c), '1');
  const restricted = await readAll(c, OWNER_HISTORY);
  assert.equal(restricted.items.length, 0);
  assert.equal((restricted.pages[0]?.['coverage'] as Record<string, Record<string, number>>)['filteredByReason']?.['restricted_by_control'], 1);
  await c.close();
});

test('audit F02: inside a declared gap every actual control target must be covered by the independent evidence; N-only evidence cannot touch O', async () => {
  const path = dbPath('t11-f02');
  const c = Child.start('t11-f02-seed');
  assertStatus(await createStore(c, path), 'created');
  const oKey = sourceKey({ messageId: uniqueMessageId() });
  const nKey = sourceKey({ messageId: uniqueMessageId() });
  const o = await saveOriginal(c, 'short', oKey, OWNER_ARCHIVE, { sourceProvenance: prov('O') });
  const n = await saveOriginal(c, 'mixed', nKey, OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(o, 'saved');
  assertStatus(n, 'saved');
  assertStatus(await c.close(), 'closed');
  const c2 = Child.start('t11-f02-recovery');
  const opened = await openStore(c2, path, { recoveryDeclaration: DECL, currentAuthorityEvidence: currentAuthority([evidence('only-N', 'actor-owner', ['control'], ['control'], ['N']), evidence('only-N-auth-domain', 'actor-owner', ['control'], ['control'], ['N'], { coveredRuleDomains: ['owner-authorization'] })], [member('O', oKey), member('N', nKey)]) });
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const control = { ...OWNER_CONTROL, recoveryEvidenceRefs: ['only-N'] };
  const restrictO = await c2.send('acceptControl', restrictUse('old-target', [{ type: 'record', id: o['eventId'] as string }]), control);
  assertStatus(restrictO, 'needs_resolution', 'O is outside the covered sets: not locatable for this caller');
  assert.equal(restrictO['code'], 'target_not_located');
  assert.deepEqual(restrictO['targets'], [null]);
  const restrictGhost = await c2.send('acceptControl', restrictUse('old-target', [{ type: 'record', id: 'evt-ghost' }]), control);
  assert.deepEqual({ ...restrictO, operationId: null }, { ...restrictGhost, operationId: null }, 'uncovered and nonexistent targets are indistinguishable');
  // CT-14 (2026-11-05): a rule-domain restriction is judged by the rule domains the evidence covers, never by the sets
  // present in the scope (the earlier present-set rule told a scope with hidden O apart from one without it, S04)
  const domainWide = await c2.send('acceptControl', restrictUse('domain-wide', [{ type: 'ruleDomain', id: 'owner-content' }]), control);
  assertStatus(domainWide, 'accepted', 'the evidence covers the owner-content domain: the rule-domain restriction is admitted although uncovered O material is present');
  const domainUncovered = await c2.send('acceptControl', restrictUse('domain-wide-2', [{ type: 'ruleDomain', id: 'owner-content' }]), { ...control, recoveryEvidenceRefs: ['only-N-auth-domain'] });
  assertStatus(domainUncovered, 'rejected', 'evidence that does not cover the owner-content domain cannot restrict it');
  assert.equal(domainUncovered['code'], 'recovery_coverage_missing');
  const permission = { id: 'read-after-gap', issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['read_original', 'read_relation'], purposes: ['history'], targets: { type: 'scope', scopeId: 'owner-test' }, basis: 'granted-after-recovery' };
  const scopeWide = await c2.send('acceptControl', { operationId: 'grant-scope', kind: 'grant', targets: [], purposes: [], basisRefs: ['only-N'], permission }, control);
  assertStatus(scopeWide, 'rejected', 'a scope-wide permission would act on O as well');
  assert.equal(scopeWide['code'], 'recovery_coverage_missing');
  // positive twins: the covered target N can be restricted, and a permission limited to N can be granted
  const restrictN = await c2.send('acceptControl', restrictUse('new-target', [{ type: 'record', id: n['eventId'] as string }]), control);
  assertStatus(restrictN, 'accepted');
  const limited = await c2.send('acceptControl', { operationId: 'grant-N', kind: 'grant', targets: [], purposes: [], basisRefs: ['only-N'], permission: { ...permission, id: 'read-N-after-gap', targets: { type: 'sourceSet', ids: ['N'] }, requiresIndependentRecoveryEvidence: true } }, control);
  assertStatus(limited, 'accepted');
  assert.equal(await controlHead(c2), '3', 'only the three accepted controls (domain-wide, restrictN, grant-N) advanced the control head');
  assert.equal(((await c2.send('inspectStatus', {}, OWNER_INSPECT))['store'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN', 'partial success never clears the gap');
  await c2.close();
});

test('audit F03: appending an interpretation needs derive and a currently held read right over each source; inside a gap the evidence must cover reading too', async () => {
  const path = dbPath('t11-f03');
  const c = Child.start('t11-f03');
  const authority = fixtureAuthority({
    capabilities: [
      cap('only-append', 'actor-unknown', ['append_relation'], ['interpretation'], SCOPE),
      cap('only-rel-read', 'actor-unknown', ['read_relation'], ['history'], SCOPE),
      cap('full-unknown', 'actor-unknown', ['read_original', 'read_relation', 'derive', 'append_relation'], ['interpretation', 'history'], SCOPE, { requiresIndependentRecoveryEvidence: true }),
    ],
  });
  assertStatus(await createStore(c, path, { fixtureAuthority: authority }), 'created');
  const aKey = sourceKey({ messageId: uniqueMessageId() });
  const a = await saveOriginal(c, 'short', aKey, OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(a, 'saved');
  const target = a['eventId'] as string;
  const noRead = await c.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-no-read' }, unknown('interpretation', ['only-append']));
  assertStatus(noRead, 'rejected', 'append_relation alone neither reads the source nor derives from it');
  assert.equal(noRead['code'], 'not_authorized');
  // the frozen fixture's owner holds owner-read (any purpose) and owner-append (derive + append): the ordinary coexisting interpretation stays legal
  const ownerOk = await c.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-owner' }, OWNER_APPEND);
  assertStatus(ownerOk, 'saved');
  assertStatus(await c.close(), 'closed');
  // recovery: the same principal with append-only evidence is refused; with evidence covering read + derive + append it is saved
  const c2 = Child.start('t11-f03-recovery');
  const opened = await openStore(c2, path, {
    recoveryDeclaration: DECL,
    currentAuthorityEvidence: currentAuthority([
      evidence('append-only-evidence', 'actor-unknown', ['append_relation'], ['interpretation'], ['N']),
      evidence('full-evidence', 'actor-unknown', ['read_original', 'read_relation', 'derive', 'append_relation'], ['interpretation', 'history'], ['N']),
      evidence('wildcard-evidence', 'actor-unknown', ['*'], ['*'], ['*']),
    ], [member('N', aKey), member('N', { localOperationId: 'r-owner' }), member('N', { localOperationId: 'r-gap' }, 'actor-unknown')]),
  });
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const gapNoRead = await c2.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-gap' }, unknown('interpretation', ['full-unknown'], ['append-only-evidence']));
  assertStatus(gapNoRead, 'rejected');
  const wildcard = await c2.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-gap' }, unknown('interpretation', ['full-unknown'], ['wildcard-evidence']));
  assertStatus(wildcard, 'rejected', 'a wildcard evidence entry is not coverage of anything');
  const gapOk = await c2.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-gap' }, unknown('interpretation', ['full-unknown'], ['full-evidence']));
  assertStatus(gapOk, 'saved');
  const dup = await c2.send('appendOriginal', { record: interpretation(target), localOperationId: 'r-gap' }, unknown('interpretation', ['full-unknown'], ['full-evidence']));
  assertStatus(dup, 'duplicate');
  assert.equal(dup['eventId'], gapOk['eventId']);
  const rels = await readAll(c2, unknown('history', ['full-unknown'], ['full-evidence']), { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), [ownerOk['eventId'], gapOk['eventId']], 'readable with read coverage; ordinary relations do not advance the control head');
  assert.equal(await controlHead(c2), '0');
  await c2.close();
});

test('audit F04: a relation read right never stands in for the target read right; without it the relation and its target id stay invisible', async () => {
  const path = dbPath('t11-f04');
  const c = Child.start('t11-f04');
  const authority = fixtureAuthority({
    capabilities: [cap('only-rel-read', 'actor-unknown', ['read_relation'], ['history'], SCOPE), cap('rel-and-orig', 'actor-unknown', ['read_original', 'read_relation'], ['history'], SCOPE)],
  });
  assertStatus(await createStore(c, path, { fixtureAuthority: authority }), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  const r = await c.send('appendOriginal', { record: interpretation(a['eventId'] as string), localOperationId: 'r' }, OWNER_APPEND);
  assertStatus(r, 'saved');
  const relOnly = unknown('history', ['only-rel-read']);
  const page = await readAll(c, relOnly, { stream: 'relations', order: 'logSeq-asc' });
  assertStatus(page.pinned, 'pinned');
  assert.deepEqual(page.items, [], 'the relation to an unreadable target is not listed');
  assert.equal((page.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 0, 'and leaves no count behind');
  const handle = (await pin(c, relOnly, { stream: 'relations', order: 'logSeq-asc' }))['readHandle'];
  const byId = await c.send('readById', { readHandle: handle, eventId: r['eventId'] }, relOnly);
  const ghost = await c.send('readById', { readHandle: handle, eventId: 'evt-ghost' }, relOnly);
  assertStatus(byId, 'rejected');
  assert.deepEqual({ ...byId }, { ...ghost });
  assertStatus(await pin(c, { ...relOnly, purpose: 'history' }, { stream: 'archive', order: 'logSeq-asc' }), 'rejected', 'no original read right at all');
  // positive twin: with both rights the relation is listed with its target
  const both = await readAll(c, unknown('history', ['rel-and-orig']), { stream: 'relations', order: 'logSeq-asc' });
  assert.equal(both.items.length, 1);
  assert.deepEqual((both.items[0]?.['relation'] as Record<string, unknown>)['targets'], [{ eventId: a['eventId'] }]);
  await c.close();
});

async function pairStore(label: string, hidden: boolean): Promise<{ c: Child; oldHandle: string; visible: string }> {
  const path = dbPath(label);
  const c = Child.start(label);
  const authority = fixtureAuthority({
    capabilities: [
      cap('N-read', 'actor-unknown', ['read_original', 'read_relation'], ['history'], { type: 'sourceSet', ids: ['N'] }),
      cap('N-save', 'actor-unknown', ['save_original'], ['archive'], { type: 'sourceSet', ids: ['N'] }),
      cap('narrow-inspect', 'actor-unknown', ['inspect'], ['diagnostic'], SCOPE),
    ],
  });
  assertStatus(await createStore(c, path, { sourceMembership: [member('N', sourceKey({ messageId: 'visible' })), member('M', sourceKey({ messageId: 'hidden-key' }))], fixtureAuthority: authority, testIdSequence: ['visible', hidden ? 'secret' : 'padding'] }), 'created');
  const visible = await saveOriginal(c, 'short', sourceKey({ messageId: 'visible' }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(visible, 'saved');
  assert.equal(visible['eventId'], 'visible');
  const oldHandle = (await pin(c, unknown('history', ['N-read'])))['readHandle'] as string;
  if (hidden) {
    const secret = await saveOriginal(c, 'mixed', sourceKey({ messageId: 'hidden-key' }), OWNER_ARCHIVE, { sourceProvenance: prov('M') });
    assert.equal(secret['eventId'], 'secret');
  } else {
    const padding = await c.send('appendOriginal', { record: record('mixed', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'], sourceProvenance: prov('N') }), sourceKey: { ...GROUP_KEY, messageId: 'padding' } }, GROUP_ARCHIVE);
    assert.equal(padding['eventId'], 'padding');
  }
  return { c, oldHandle, visible: visible['eventId'] as string };
}

test('audit F05: a hidden record and an absent one produce identical visible results for the boundary read, the filtered page and the current read', async () => {
  const h = await pairStore('t11-f05-hidden', true);
  const a = await pairStore('t11-f05-absent', false);
  const reader = unknown('history', ['N-read']);
  const hb = await h.c.send('readById', { readHandle: h.oldHandle, eventId: 'secret' }, reader);
  const ab = await a.c.send('readById', { readHandle: a.oldHandle, eventId: 'secret' }, reader);
  assertStatus(hb, 'rejected');
  assert.equal(hb['code'], 'not_authorized');
  assert.deepEqual({ ...hb }, { ...ab }, 'old boundary: no outside_read_boundary for a record outside the covered sets');
  const hp = await readAll(h.c, reader, { stream: 'archive', order: 'logSeq-asc', targetIds: ['secret'] });
  const ap = await readAll(a.c, reader, { stream: 'archive', order: 'logSeq-asc', targetIds: ['secret'] });
  assert.deepEqual(hp.items, []);
  assert.deepEqual({ ...hp.pages[0] }, { ...ap.pages[0] }, 'same head, same empty page, same zero count');
  assert.equal((hp.pages[0]?.['coverage'] as Record<string, unknown>)['filtered'], 0);
  assert.equal((hp.pages[0]?.['coverage'] as Record<string, unknown>)['archiveHead'], '2');
  const hc = await h.c.send('readById', { readHandle: (await pin(h.c, reader))['readHandle'], eventId: 'secret' }, reader);
  const ac = await a.c.send('readById', { readHandle: (await pin(a.c, reader))['readHandle'], eventId: 'secret' }, reader);
  assert.deepEqual({ ...hc }, { ...ac }, 'current boundary: same refusal');
  // positive twin: the covered record is readable in both stores
  for (const s of [h, a]) {
    const ok = await s.c.send('readById', { readHandle: (await pin(s.c, reader))['readHandle'], eventId: s.visible }, reader);
    assertStatus(ok, 'record');
    assert.equal(ok['eventId'], 'visible');
  }
  await h.c.close();
  await a.c.close();
});

test('audit F06: a historical lookup by source key answers outside the covered sets exactly like a missing key; the covered key still reconciles', async () => {
  const h = await pairStore('t11-f06-hidden', true);
  const a = await pairStore('t11-f06-absent', false);
  const diag = unknown('diagnostic', ['narrow-inspect', 'N-save']);
  const hiddenKey = sourceKey({ messageId: 'hidden-key' });
  const hl = await h.c.send('inspectStatus', { operationLookup: { sourceKey: hiddenKey } }, diag);
  const al = await a.c.send('inspectStatus', { operationLookup: { sourceKey: hiddenKey } }, diag);
  assertStatus(hl, 'status');
  assert.deepEqual(hl['operationLookup'], { status: 'not_found' });
  assert.deepEqual(hl['operationLookup'], al['operationLookup']);
  const visible = await h.c.send('inspectStatus', { operationLookup: { sourceKey: sourceKey({ messageId: 'visible' }) } }, diag);
  assert.equal((visible['operationLookup'] as Record<string, unknown>)['status'], 'saved');
  assert.equal((visible['operationLookup'] as Record<string, unknown>)['eventId'], 'visible');
  await h.c.close();
  await a.c.close();
});

test('audit F07: restricted superseders and replacement texts are reported as hidden counts, never as bare ids; visible ones stay listed', async () => {
  const path = dbPath('t11-f07');
  const c = Child.start('t11-f07');
  assertStatus(await createStore(c, path), 'created');
  const a = await saveOriginal(c, 'short', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  const r1 = await c.send('appendOriginal', { record: interpretation(a['eventId'] as string), localOperationId: 'r1' }, OWNER_APPEND);
  const r2 = await c.send('appendOriginal', { record: interpretation(a['eventId'] as string, { supersedes: [r1['eventId'] as string] }), localOperationId: 'r2' }, { ...OWNER_APPEND, capabilityRefs: ['owner-append', 'owner-replace-model'] });
  assertStatus(r1, 'saved');
  assertStatus(r2, 'saved');
  const state = (items: Record<string, unknown>[], id: unknown): Record<string, unknown> => items.find((i) => i['eventId'] === id)?.['relationState'] as Record<string, unknown>;
  const before = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(state(before.items, r1['eventId']), { state: 'superseded', supersededBy: [r2['eventId']], chainId: 'chain-model' });
  assertStatus(await c.send('acceptControl', restrictUse('hide-r2', [{ type: 'record', id: r2['eventId'] as string }]), OWNER_CONTROL), 'accepted');
  const after = await readAll(c, OWNER_HISTORY, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(after.items.map((i) => i['eventId']), [r1['eventId']]);
  assert.deepEqual(state(after.items, r1['eventId']), { state: 'superseded', supersededBy: [], chainId: 'chain-model' }, 'superseded mark kept, superseder neither named nor counted (seal-v3, audit C2-05)');
  // correction chain: replacement text B restricted after the correction
  const b = await saveOriginal(c, 'mixed', sourceKey({ messageId: uniqueMessageId() }), OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(await c.send('acceptControl', { operationId: 'correct', kind: 'correct', targets: [{ type: 'record', id: a['eventId'] }], purposes: ['history'], basisRefs: ['explicit-audit-basis'], replacementRefs: [b['eventId']] }, OWNER_CONTROL), 'accepted');
  const visible = await c.send('readById', { readHandle: (await pin(c, OWNER_HISTORY))['readHandle'], eventId: a['eventId'] }, OWNER_HISTORY);
  assert.deepEqual((visible['effective'] as Record<string, unknown>)['replacementRefs'], [b['eventId']]);
  assert.ok(!('replacementHidden' in (visible['effective'] as Record<string, unknown>)), 'no hidden count field at all (seal-v3, audit C2-05)');
  assertStatus(await c.send('acceptControl', restrictUse('hide-replacement', [{ type: 'record', id: b['eventId'] as string }]), OWNER_CONTROL), 'accepted');
  const handle = (await pin(c, OWNER_HISTORY))['readHandle'];
  const hiddenRef = await c.send('readById', { readHandle: handle, eventId: a['eventId'] }, OWNER_HISTORY);
  assertStatus(hiddenRef, 'record');
  const eff = hiddenRef['effective'] as Record<string, unknown>;
  assert.equal(eff['corrected'], true, 'the corrected mark survives');
  assert.deepEqual(eff['replacementRefs'], []);
  assert.ok(!('replacementHidden' in eff), 'the hidden replacement is neither named nor counted');
  const bDirect = await c.send('readById', { readHandle: handle, eventId: b['eventId'] }, OWNER_HISTORY);
  assertStatus(bDirect, 'restricted', 'B is inside the reader\'s permitted set, so its restriction is reported as such');
  assert.equal(bDirect['code'], 'restricted_by_control');
  await c.close();
});

test('audit supplement: a second Store holder inside the same process is rejected while the first is open; close then reopen works; a dead holder\'s lock is recovered', () => {
  const path = dbPath('t11-lock');
  const fa = parseFixtureAuthority(fixtureAuthority());
  assert.ok(fa !== null);
  const first = Store.create(path, 'store-selftest', 'stream-1', fa);
  const lockBefore = readFileSync(path + '.coordinator.lock', 'utf8');
  assert.throws(() => Store.open(path), (e: unknown) => e instanceof KernelError && e.code === 'second_writer_rejected');
  assert.equal(first.db.open, true, 'the first holder keeps its handle');
  assert.equal(readFileSync(path + '.coordinator.lock', 'utf8'), lockBefore, 'the live lock is untouched');
  first.close(true);
  const second = Store.open(path);
  assert.equal(second.staleLockRecovered, false);
  second.close(true);
  const dead = spawnSync(process.execPath, ['-e', '0'], { windowsHide: true });
  assert.equal(dead.status, 0);
  writeFileSync(path + '.coordinator.lock', JSON.stringify({ pid: dead.pid, token: 'stale-token' }));
  const third = Store.open(path);
  assert.equal(third.staleLockRecovered, true, 'a lock whose holder process is gone is taken over once');
  third.close(true);
});
