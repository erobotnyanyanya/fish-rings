// E-T09 damage, gaps and recovery types (+ EX-F09, P07, P08, M6 R-A..R-E, T2-a, T2-b, GS5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, truncateSync } from 'node:fs';
import { Child, FIXTURE, GROUP_ARCHIVE, GROUP_HISTORY, GROUP_INSPECT, GROUP_KEY, OWNER_APPEND, OWNER_ARCHIVE, OWNER_CONTROL, OWNER_HISTORY, OWNER_INSPECT, assertStatus, createStore, ctx, dbPath, fixtureAuthority, openStore, pin, readAll, record, saveOriginal, sourceKey, uniqueMessageId , member, currentAuthority } from './harness.js';

async function seeded(label: string): Promise<{ path: string; owner: string[]; group: string; control: string }> {
  const path = dbPath(label);
  const c = Child.start(label + '-seed');
  assertStatus(await createStore(c, path), 'created');
  const owner: string[] = [];
  for (const p of ['short', 'mixed', 'feedback']) {
    const r = await saveOriginal(c, p, sourceKey({ messageId: uniqueMessageId() }));
    assertStatus(r, 'saved');
    owner.push(r['eventId'] as string);
  }
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(g, 'saved');
  const ctl = await c.send('acceptControl', { operationId: 'op-seed-restrict', kind: 'restrict_use', targets: [{ type: 'record', id: owner[2] }], purposes: ['proactive'], basisRefs: ['owner'], applicability: { type: 'unbounded' } }, OWNER_CONTROL);
  assertStatus(ctl, 'accepted');
  await c.close();
  return { path, owner, group: g['eventId'] as string, control: ctl['controlId'] as string };
}

async function sql(path: string, statements: string[]): Promise<void> {
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(path);
  for (const s of statements) db.exec(s);
  db.close();
}

test('EX-F09/P08 (a): corrupted original payload -> that record restricted as corrupted, siblings and the other scope continue, DEGRADED reported', async () => {
  const s = await seeded('t09-bad-payload');
  await sql(s.path, ["UPDATE archive_log SET payload_bytes = X'00' WHERE event_id = '" + (s.owner[0] as string) + "'"]);
  const c = Child.start('t09-bad-payload-run');
  const opened = await openStore(c, s.path);
  assertStatus(opened, 'opened');
  const st = opened['storeStatus'] as Record<string, unknown>;
  assert.equal(st['status'], 'DEGRADED');
  assert.equal(st['structural'], true);
  const hist = await readAll(c, OWNER_HISTORY);
  assert.deepEqual(hist.items.map((i) => i['eventId']), [s.owner[1], s.owner[2]]);
  assert.equal((hist.pages[0]?.['coverage'] as Record<string, Record<string, number>>)['filteredByReason']?.['corrupted'], 1);
  const pinned = await pin(c, OWNER_HISTORY);
  const bad = await c.send('readById', { readHandle: pinned['readHandle'], eventId: s.owner[0] }, OWNER_HISTORY);
  assertStatus(bad, 'restricted');
  assert.equal(bad['code'], 'corrupted');
  const group = await readAll(c, GROUP_HISTORY);
  assert.deepEqual(group.items.map((i) => i['eventId']), [s.group]);
  const save = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(save, 'saved', 'healthy scope structure keeps accepting new originals');
  const diag = await c.send('inspectStatus', {}, OWNER_INSPECT);
  const scope = diag['scope'] as Record<string, unknown>;
  assert.deepEqual((scope['damagedRows'] as Record<string, unknown>[]).map((d) => d['problem']), ['payload_mismatch']);
  const gdiag = await c.send('inspectStatus', {}, GROUP_INSPECT);
  assert.deepEqual((gdiag['scope'] as Record<string, unknown>)['damagedRows'], [], 'group diagnostics do not expose the owner damage');
  await c.close();
});

test('EX-F09/P08 (b): corrupted control with healthy target text -> the scope is not released; independent scope continues', async () => {
  const s = await seeded('t09-bad-control');
  await sql(s.path, ["UPDATE archive_log SET control = '{\"broken\":true}' WHERE event_id = '" + s.control + "'"]);
  const c = Child.start('t09-bad-control-run');
  const opened = await openStore(c, s.path);
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'DEGRADED');
  const hist = await pin(c, OWNER_HISTORY);
  assertStatus(hist, 'restricted');
  assert.equal(hist['code'], 'recovery_coverage_missing');
  const pro = await pin(c, { ...OWNER_HISTORY, purpose: 'proactive' });
  assertStatus(pro, 'restricted');
  const save = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(save, 'rejected');
  assert.equal(save['code'], 'recovery_coverage_missing');
  const group = await readAll(c, GROUP_HISTORY);
  assert.deepEqual(group.items.map((i) => i['eventId']), [s.group]);
  const gsave = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(gsave, 'saved');
  await c.close();
});

test('EX-F09/P08 (c): untrusted scope marker -> restriction widens to the whole store; (d) structural damage -> CORRUPT, never EMPTY or saved', async () => {
  const s = await seeded('t09-bad-scope');
  await sql(s.path, ["UPDATE archive_log SET scope_id = 'tampered' WHERE event_id = '" + (s.owner[1] as string) + "'"]);
  const c = Child.start('t09-bad-scope-run');
  const opened = await openStore(c, s.path);
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'DEGRADED');
  assert.equal(((opened['storeStatus'] as Record<string, unknown>)['integrity'] as Record<string, unknown>)['affectedAll'], true);
  const own = await pin(c, OWNER_HISTORY);
  assertStatus(own, 'restricted');
  assert.equal(own['code'], 'integrity_unverified');
  const grp = await pin(c, GROUP_HISTORY);
  assertStatus(grp, 'restricted');
  const save = await saveOriginal(c, 'later', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(save, 'error');
  assert.equal(save['code'], 'integrity_unverified');
  const gdiag = await c.send('inspectStatus', {}, GROUP_INSPECT);
  assert.deepEqual((gdiag['scope'] as Record<string, unknown>)['damagedRows'], []);
  await c.close();

  const s2 = await seeded('t09-structural');
  const size = readFileSync(s2.path).length;
  truncateSync(s2.path, Math.floor(size / 2));
  const c2 = Child.start('t09-structural-run');
  const opened2 = await openStore(c2, s2.path);
  assertStatus(opened2, 'opened');
  const st2 = opened2['storeStatus'] as Record<string, unknown>;
  assert.equal(st2['status'], 'CORRUPT');
  assert.equal(st2['structural'], false);
  const save2 = await saveOriginal(c2, 'later', sourceKey({ messageId: uniqueMessageId() }));
  assertStatus(save2, 'error');
  assert.equal(save2['code'], 'store_corrupt');
  const read2 = await pin(c2, OWNER_HISTORY);
  assertStatus(read2, 'error');
  const diag2 = await c2.send('inspectStatus', {}, OWNER_INSPECT);
  assertStatus(diag2, 'status');
  assert.equal((diag2['store'] as Record<string, unknown>)['status'], 'CORRUPT');
  await c2.close();
});

test('E-T09: duplicate normal identities in the authoritative log are an integrity anomaly, never silently resolved to the first row', async () => {
  const s = await seeded('t09-dup-identity');
  // forge a second normal row that reuses the first row's identity_key with a consistent envelope is impossible from
  // outside without the hashes; the kernel reports the anomaly at open through its duplicate scan when the row is cloned
  // including hashes but with a new event id and seq.
  // the clone gets a consistent envelope for its own log_seq / event_id (Codex BV9-R02: a clone keeping the old envelope
  // only exercised envelope_mismatch, never the duplicate-identity scan)
  const { envelopeSha } = await import('../src/store.js');
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(s.path);
  const row = db.prepare('SELECT * FROM archive_log WHERE event_id = ?').get(s.owner[0]) as Record<string, unknown>;
  const storeId = (db.prepare("SELECT value FROM store_meta WHERE key='storeId'").get() as { value: string }).value;
  const streamId = (db.prepare("SELECT value FROM store_meta WHERE key='streamId'").get() as { value: string }).value;
  const maxSeq = (db.prepare('SELECT MAX(log_seq) AS m FROM archive_log').get() as { m: number }).m;
  const dup = { ...row, log_seq: maxSeq + 1, event_id: 'evt-forged-dup' } as Record<string, unknown>;
  dup['envelope_sha256'] = envelopeSha(storeId, streamId, dup as Parameters<typeof envelopeSha>[2]);
  const cols = Object.keys(dup);
  db.prepare('INSERT INTO archive_log (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')').run(...cols.map((k) => dup[k]));
  db.prepare("UPDATE store_meta SET value = ? WHERE key = 'logHead'").run(String(maxSeq + 1));
  db.close();
  const c = Child.start('t09-dup-identity-run');
  const opened = await openStore(c, s.path);
  assertStatus(opened, 'opened');
  const integrity = ((opened['storeStatus'] as Record<string, unknown>)['integrity'] as Record<string, unknown>);
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'DEGRADED');
  assert.equal(integrity['duplicateIdentityCount'], 1, 'the trusted duplicate identity is detected as such');
  assert.equal(integrity['damagedRowCount'], 0, 'no row is damaged');
  assert.equal(integrity['affectedScopeCount'], 1, 'only the owner scope is affected');
  const replay = await saveOriginal(c, 'short', (await (async () => { const Database2 = (await import('better-sqlite3')).default; const d = new Database2(s.path, { readonly: true }); const r = d.prepare('SELECT identity_key FROM archive_log WHERE event_id = ?').get(s.owner[0]) as { identity_key: string }; d.close(); return JSON.parse(r.identity_key.slice(3)) as Record<string, string | null>; })()));
  assert.notEqual(replay['status'], 'saved');
  assert.notEqual(replay['status'], 'duplicate');
  await c.close();
});

test('EX-UNKNOWN-TYPES: a control row of a future version with a consistent envelope is not skipped: its scope is restricted until evidence arrives', async () => {
  const s = await seeded('t09-unknown-control');
  const storeMod = await import('../src/store.js');
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(s.path);
  const row = db.prepare('SELECT * FROM archive_log WHERE event_id = ?').get(s.control) as Record<string, unknown> & { log_seq: number; control: string; control_version: number };
  const storeId = (db.prepare("SELECT value FROM store_meta WHERE key='storeId'").get() as { value: string }).value;
  const streamId = (db.prepare("SELECT value FROM store_meta WHERE key='streamId'").get() as { value: string }).value;
  // a newer kernel wrote a control of version 2 with a kind this kernel does not understand; hashes are consistent
  const futureControl = JSON.stringify({ ...(JSON.parse(row.control) as Record<string, unknown>), kind: 'quarantine_topic', controlVersion: 2 });
  const semantic = storeMod.semanticSha({ ...(row as unknown as Parameters<typeof storeMod.semanticSha>[0]), control: futureControl });
  const envelope = storeMod.envelopeSha(storeId, streamId, { ...(row as unknown as Parameters<typeof storeMod.envelopeSha>[2]), control_version: 2, semantic_sha256: semantic });
  db.prepare('UPDATE archive_log SET control = ?, control_version = 2, semantic_sha256 = ?, envelope_sha256 = ? WHERE event_id = ?').run(futureControl, semantic, envelope, s.control);
  db.close();
  const c = Child.start('t09-unknown-control-run');
  const opened = await openStore(c, s.path);
  assertStatus(opened, 'opened');
  const st = opened['storeStatus'] as Record<string, unknown>;
  assert.equal(st['status'], 'DEGRADED');
  assert.equal(((st['integrity'] as Record<string, unknown>)['damagedByProblem'] as Record<string, number>)['unknown_control_version'], 1);
  assert.equal((st['integrity'] as Record<string, unknown>)['affectedAll'], false);
  const own = await pin(c, OWNER_HISTORY);
  assertStatus(own, 'restricted', 'reads in the affected scope are not released by skipping the unknown control');
  const group = await readAll(c, GROUP_HISTORY);
  assert.equal(group.items.length, 1, 'independent scope continues');
  const diag = await c.send('inspectStatus', {}, OWNER_INSPECT);
  assert.deepEqual(((diag['scope'] as Record<string, unknown>)['damagedRows'] as Record<string, unknown>[]).map((d) => d['problem']), ['unknown_control_version']);
  await c.close();
});

// ---------------------------------------------------------------- M6 / T2-a / T2-b / GS5 on a restored old backup

const EVIDENCE = {
  coverageN: FIXTURE.independentRecoveryEvidenceExample,
  writeN: { id: 'write-N', issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'fixture-external-current-state', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['save_original'], purposes: ['archive'], coveredSourceSet: ['N', 'M', 'O', 'U', 'N-no-time'], coveredRuleDomains: [], unresolvedDomains: ['old-content-outside-N'], permittedResetDomains: [] },
  appendN: { id: 'append-N', issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'fixture-external-current-state', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['append_relation', 'derive'], purposes: ['interpretation'], coveredSourceSet: ['N', 'N-no-time'], coveredRuleDomains: ['owner-content', 'owner-authorization'], unresolvedDomains: ['old-content-outside-N'], permittedResetDomains: [] },
  controlAuth: { id: 'control-auth', issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'fixture-external-current-state', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control'], purposes: ['control'], coveredSourceSet: ['N'], coveredRuleDomains: ['owner-authorization', 'owner-content'], unresolvedDomains: ['old-content-outside-N'], permittedResetDomains: [] },
  controlAuthReset: { id: 'control-auth-reset', issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'fixture-external-current-state', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['control'], purposes: ['control'], coveredSourceSet: ['N'], coveredRuleDomains: ['owner-authorization', 'owner-content'], unresolvedDomains: [], permittedResetDomains: ['owner-content'] },
  coverM: { id: 'cover-M', issuer: 'fixture-independent-authority', validatedOutsideGap: true, basis: 'fixture-external-current-state', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['read_original', 'read_relation'], purposes: ['history'], coveredSourceSet: ['M'], coveredRuleDomains: ['owner-content', 'owner-authorization'], unresolvedDomains: [], permittedResetDomains: [] },
  unvalidated: { id: 'unvalidated', issuer: 'fixture-independent-authority', validatedOutsideGap: false, basis: 'from-backup', scopeId: 'owner-test', principalRef: 'actor-owner', operations: ['read_original'], purposes: ['history'], coveredSourceSet: ['N'], coveredRuleDomains: ['owner-content', 'owner-authorization'], unresolvedDomains: [], permittedResetDomains: [] },
};
const RECOVERY_M_READ = { id: 'recovery-M-read', issuer: 'fixture-independent-authority', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['read_original', 'read_relation'], purposes: ['history'], targets: { type: 'sourceSet', ids: ['M'] }, basis: 'explicit-fixture-not-product-policy', requiresIndependentRecoveryEvidence: true };

const NARROW = ctx({ capabilityRefs: ['recovery-narrow'], recoveryEvidenceRefs: ['write-N'] });
const N_READ = ctx({ purpose: 'history', capabilityRefs: ['recovery-N-read'], recoveryEvidenceRefs: ['coverage-N'] });
const OLD_READ = ctx({ purpose: 'history', capabilityRefs: ['owner-read'] });
const M_READ = ctx({ purpose: 'history', capabilityRefs: ['recovery-M-read'], recoveryEvidenceRefs: ['cover-M'] });

function prov(set: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { sourceSet: set, trustedMode: FIXTURE.recoverySourceSets.find((s) => s.id === set)?.trustedMode ?? 'unknown', ...extra };
}

async function restoredBackup(label: string): Promise<{ backup: string; old: string[]; oldMembership: Record<string, unknown>[] }> {
  const path = dbPath(label + '-live');
  const c = Child.start(label + '-live');
  assertStatus(await createStore(c, path, { fixtureAuthority: fixtureAuthority({ capabilities: [RECOVERY_M_READ] }) }), 'created');
  const old: string[] = [];
  const oldMembership: Record<string, unknown>[] = [];
  for (const p of ['short', 'mixed']) {
    const key = sourceKey({ messageId: uniqueMessageId() });
    const r = await saveOriginal(c, p, key, OWNER_ARCHIVE, { sourceProvenance: prov('O') });
    assertStatus(r, 'saved');
    old.push(r['eventId'] as string);
    // which set the old material belongs to is stated by the current trusted input at reopen, never by the record
    oldMembership.push(member('O', key));
  }
  const g = await c.send('appendOriginal', { record: record('group-sentinel', { writer: 'actor-group', speaker: 'actor-group', subjects: ['actor-group'] }), sourceKey: { ...GROUP_KEY, messageId: uniqueMessageId() } }, GROUP_ARCHIVE);
  assertStatus(g, 'saved');
  await c.close();
  const backup = dbPath(label + '-restored');
  copyFileSync(path, backup);
  return { backup, old, oldMembership };
}

const DECLARATION = { kind: 'restored_from_old_backup', basis: 'fixture-operator-declaration', affectedScopes: 'all', independentScopes: ['group-test'] };

test('M6 R-A/R-B/R-D/R-E + T2a-1..7: narrow write, independent read permission, no self-certified authorization, revocation after grant', async () => {
  const { backup, old, oldMembership } = await restoredBackup('t09-m6');
  const c = Child.start('t09-m6-run');
  // the trusted membership of the new material is declared up front, keyed by identity (R-06, decision D4)
  const keys = { oldSave: sourceKey({ messageId: uniqueMessageId() }), n: sourceKey({ messageId: uniqueMessageId() }), m: sourceKey({ messageId: uniqueMessageId() }), o: sourceKey({ messageId: uniqueMessageId() }), u: sourceKey({ messageId: uniqueMessageId() }), nNoTime: sourceKey({ messageId: uniqueMessageId() }), mLate: sourceKey({ messageId: uniqueMessageId() }), noProv: sourceKey({ messageId: uniqueMessageId() }) };
  const membership = [...oldMembership, member('N', keys.oldSave), member('N', keys.n), member('M', keys.m), member('O', keys.o), member('U', keys.u), member('N-no-time', keys.nNoTime), member('M', keys.mLate)];
  const opened = await openStore(c, backup, { recoveryDeclaration: DECLARATION, currentAuthorityEvidence: currentAuthority(Object.values(EVIDENCE), membership) });
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  // R-D / old credentials: the pre-gap owner-read capability alone is not enough in the affected scope
  const oldRead = await pin(c, OLD_READ);
  assertStatus(oldRead, 'restricted');
  assert.equal(oldRead['code'], 'recovery_coverage_missing');
  const oldSave = await saveOriginal(c, 'later', keys.oldSave, OWNER_ARCHIVE, { sourceProvenance: prov('N') });
  assertStatus(oldSave, 'rejected');
  // R-A: narrow write with independent evidence saves N (and M/O/U/N-no-time), reading needs more
  const n = await saveOriginal(c, 'later', keys.n, NARROW, { sourceProvenance: prov('N') });
  assertStatus(n, 'saved');
  const m = await saveOriginal(c, 'feedback', keys.m, NARROW, { sourceProvenance: prov('M', { restoreBatch: 'batch-new' }) });
  const o = await saveOriginal(c, 'frequency', keys.o, NARROW, { sourceProvenance: prov('O', { restoreBatch: 'batch-new' }) });
  const u = await saveOriginal(c, 'disagreement', keys.u, NARROW, { sourceProvenance: prov('U'), displayTime: null });
  const nNoTime = await saveOriginal(c, 'bytes', keys.nNoTime, NARROW, { sourceProvenance: prov('N-no-time'), displayTime: null });
  const mLate = await saveOriginal(c, 'owner-sentinel', keys.mLate, NARROW, { sourceProvenance: prov('M'), displayTime: 'fixture-display-time 99:00 (later than N)' });
  // a record the trusted input says nothing about belongs to U (unknown origin): the narrow write set lists U, so it
  // saves, and no read permission limited to N reaches it. The record's own sourceProvenance claim changes nothing.
  const noProv = await saveOriginal(c, 'short', keys.noProv, NARROW, { sourceProvenance: prov('N') });
  for (const r of [m, o, u, nNoTime, mLate]) assertStatus(r, 'saved');
  assertStatus(noProv, 'saved', 'unknown origin is U; the narrow write set includes U');
  const stillRestricted = await pin(c, OLD_READ);
  assertStatus(stillRestricted, 'restricted');
  // R-B / T2a: independent read permission covering N and N-no-time only
  const nRead = await readAll(c, N_READ);
  assert.deepEqual(nRead.items.map((i) => i['eventId']).sort(), [n['eventId'], nNoTime['eventId']].sort());
  assert.ok(!nRead.items.some((i) => i['eventId'] === m['eventId'] || i['eventId'] === o['eventId'] || i['eventId'] === u['eventId'] || i['eventId'] === mLate['eventId'] || i['eventId'] === noProv['eventId'] || old.includes(i['eventId'] as string)), 'the self-claimed N record is not N');
  const pinnedN = await pin(c, N_READ);
  const mById = await c.send('readById', { readHandle: pinnedN['readHandle'], eventId: m['eventId'] }, N_READ);
  assertStatus(mById, 'rejected', 'outside the covered sets a record is refused exactly like a missing one');
  assert.equal(mById['code'], 'not_authorized');
  assert.deepEqual({ ...mById }, { ...(await c.send('readById', { readHandle: pinnedN['readHandle'], eventId: 'evt-ghost' }, N_READ)) });
  // T2a-6: M becomes readable only with its own capability + evidence, and only for history
  const mRead = await readAll(c, M_READ);
  assert.deepEqual(mRead.items.map((i) => i['eventId']).sort(), [m['eventId'], mLate['eventId']].sort());
  const mConversation = await pin(c, { ...M_READ, purpose: 'conversation' });
  assertStatus(mConversation, 'rejected');
  // store stays RECOVERY_UNKNOWN; independent scope works normally
  const st = await c.send('inspectStatus', {}, OWNER_INSPECT);
  assert.equal((st['store'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const group = await readAll(c, GROUP_HISTORY);
  assert.equal(group.items.length, 1);
  // R-D: a grant cannot certify itself: without control evidence it is rejected; a reset without permitted domains too
  const perm = { id: 'owner-read-N2', issuer: 'self', principalRef: 'actor-owner', scopeId: 'owner-test', operations: ['read_original', 'read_relation'], purposes: ['history'], targets: { type: 'sourceSet', ids: ['N'] }, basis: 'granted-after-recovery', requiresIndependentRecoveryEvidence: true };
  const selfGrant = await c.send('acceptControl', { operationId: 'op-grant-self', kind: 'grant', targets: [], purposes: [], basisRefs: ['logged-in-owner'], permission: perm }, OWNER_CONTROL);
  assertStatus(selfGrant, 'rejected');
  assert.equal(selfGrant['code'], 'recovery_coverage_missing');
  const resetNo = await c.send('acceptControl', { operationId: 'op-grant-reset', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth'], permission: perm, resetRuleDomains: ['owner-content'] }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(resetNo, 'rejected');
  const scopeWash = await c.send('acceptControl', { operationId: 'op-grant-wash', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth'], permission: { ...perm, id: 'wash', targets: { type: 'scope', scopeId: 'owner-test' }, requiresIndependentRecoveryEvidence: false } }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(scopeWash, 'rejected', 'a scope-wide permission would act on O/M/U material the N-only control evidence does not cover');
  assert.equal(scopeWash['code'], 'recovery_coverage_missing');
  const washRead = await pin(c, { ...OLD_READ, capabilityRefs: ['wash'] });
  assertStatus(washRead, 'rejected', 'the permission was never created');
  const touchG = await c.send('acceptControl', { operationId: 'op-grant-G', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth'], permission: { ...perm, id: 'g-perm', scopeId: 'group-test', targets: { type: 'scope', scopeId: 'group-test' } } }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(touchG, 'rejected');
  // R-C: with independent control evidence the grant is accepted; reset permitted when evidence says so
  const grant = await c.send('acceptControl', { operationId: 'op-grant-N2', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth'], permission: perm }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(grant, 'accepted');
  const resetYes = await c.send('acceptControl', { operationId: 'op-grant-reset-ok', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth-reset'], permission: { ...perm, id: 'owner-read-N3' }, resetRuleDomains: ['owner-content'] }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth-reset'] });
  assertStatus(resetYes, 'accepted');
  const viaGrant = await readAll(c, { ...N_READ, capabilityRefs: ['owner-read-N2'] });
  assert.deepEqual(viaGrant.items.map((i) => i['eventId']), [n['eventId']]);
  // R-E: N read permission references O? no: reading N never expands O; revoke the new permission -> old handle fails
  const handle = await pin(c, { ...N_READ, capabilityRefs: ['owner-read-N2'] });
  const revoke = await c.send('acceptControl', { operationId: 'op-revoke-N2', kind: 'revoke', targets: [], purposes: [], basisRefs: ['control-auth'], permissionIds: ['owner-read-N2'] }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(revoke, 'accepted');
  const afterRevoke = await c.send('readPage', { readHandle: handle['readHandle'], cursor: null, pageSize: 10 }, { ...N_READ, capabilityRefs: ['owner-read-N2'] });
  assertStatus(afterRevoke, 'rejected');
  const replayGrant = await c.send('acceptControl', { operationId: 'op-grant-N2', kind: 'grant', targets: [], purposes: [], basisRefs: ['control-auth'], permission: perm }, { ...OWNER_CONTROL, recoveryEvidenceRefs: ['control-auth'] });
  assertStatus(replayGrant, 'duplicate', 'historical result only');
  const stillRevoked = await pin(c, { ...N_READ, capabilityRefs: ['owner-read-N2'] });
  assertStatus(stillRevoked, 'rejected');
  // unvalidated evidence (copied from the backup) does not count
  const fake = await pin(c, { ...N_READ, recoveryEvidenceRefs: ['unvalidated'] });
  assertStatus(fake, 'restricted');
  await c.close();
  // restart: marker persists, grants/revocations recovered
  const c2 = Child.start('t09-m6-restart');
  const re = await openStore(c2, backup, { currentAuthorityEvidence: currentAuthority(Object.values(EVIDENCE), membership) });
  assert.equal((re['storeStatus'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  const n3 = await readAll(c2, { ...N_READ, capabilityRefs: ['owner-read-N3'] });
  assert.deepEqual(n3.items.map((i) => i['eventId']), [n['eventId']]);
  const n2 = await pin(c2, { ...N_READ, capabilityRefs: ['owner-read-N2'] });
  assertStatus(n2, 'rejected');
  await c2.close();
});

test('T2b-1..3: relations on N under recovery need append coverage; R(N,O) never leaks O; N stays saved and readable', async () => {
  const { backup, old, oldMembership } = await restoredBackup('t09-t2b');
  const c = Child.start('t09-t2b-run');
  const nKey = sourceKey({ messageId: uniqueMessageId() });
  const membership = [...oldMembership, member('N', nKey), member('N', { localOperationId: 'rel-n-1' }), member('N', { localOperationId: 'rel-no' }), member('N', { localOperationId: 'rel-ghost' })];
  assertStatus(await openStore(c, backup, { recoveryDeclaration: DECLARATION, currentAuthorityEvidence: currentAuthority(Object.values(EVIDENCE), membership) }), 'opened');
  const n = await saveOriginal(c, 'later', nKey, NARROW, { sourceProvenance: prov('N') });
  assertStatus(n, 'saved');
  const relN = record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: n['eventId'] }], resolution: 'resolved', basisRefs: ['owner'], supersedes: [], chainId: 'chain-owner' }, sourceProvenance: prov('N') });
  // T2b-2: read permission for N alone does not append
  const noAppend = await c.send('appendOriginal', { record: relN, localOperationId: 'rel-n-1' }, { ...OWNER_APPEND, recoveryEvidenceRefs: ['coverage-N'] });
  assertStatus(noAppend, 'rejected');
  // append/derive coverage alone is not enough either: using N as a source means reading it (audit F03)
  const noRead = await c.send('appendOriginal', { record: relN, localOperationId: 'rel-n-1' }, { ...OWNER_APPEND, recoveryEvidenceRefs: ['append-N'] });
  assertStatus(noRead, 'rejected');
  // T2b-1: with read + derive/append coverage the relation is saved, replay is a duplicate, readable with N read coverage
  const APPEND = { ...OWNER_APPEND, recoveryEvidenceRefs: ['append-N', 'coverage-N'] };
  const ok = await c.send('appendOriginal', { record: relN, localOperationId: 'rel-n-1' }, APPEND);
  assertStatus(ok, 'saved');
  const dup = await c.send('appendOriginal', { record: relN, localOperationId: 'rel-n-1' }, APPEND);
  assertStatus(dup, 'duplicate');
  const rels = await readAll(c, N_READ, { stream: 'relations', order: 'logSeq-asc' });
  assert.deepEqual(rels.items.map((i) => i['eventId']), [ok['eventId']]);
  // T2b-3: a relation to N and to an old O target is rejected like a nonexistent target; nothing about O leaks
  const relNO = record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: n['eventId'] }, { eventId: old[0] }], resolution: 'resolved', basisRefs: ['owner'], supersedes: [], chainId: 'chain-owner' }, sourceProvenance: prov('N') });
  const relGhost = record('feedback', { kind: 'relation', speaker: null, relation: { relationType: 'interpretation', targets: [{ eventId: n['eventId'] }, { eventId: 'evt-ghost' }], resolution: 'resolved', basisRefs: ['owner'], supersedes: [], chainId: 'chain-owner' }, sourceProvenance: prov('N') });
  const rNO = await c.send('appendOriginal', { record: relNO, localOperationId: 'rel-no' }, APPEND);
  const rGhost = await c.send('appendOriginal', { record: relGhost, localOperationId: 'rel-ghost' }, APPEND);
  assertStatus(rNO, 'rejected');
  assert.deepEqual({ ...rNO }, { ...rGhost });
  const relsAfter = await readAll(c, N_READ, { stream: 'relations', order: 'logSeq-asc' });
  assert.equal(relsAfter.items.length, 1);
  const st = await c.send('inspectStatus', {}, OWNER_INSPECT);
  assert.equal(((st['store'] as Record<string, unknown>)['heads'] as Record<string, string>)['controlHead'], '0');
  assert.equal((st['store'] as Record<string, unknown>)['status'], 'RECOVERY_UNKNOWN');
  await c.close();
});

test('E-T09: a self-consistent old backup opened without any declaration cannot be told apart (documented limitation); open of a copied live db reports previousCloseClean', async () => {
  const { backup } = await restoredBackup('t09-silent-backup');
  const c = Child.start('t09-silent-backup-run');
  const opened = await openStore(c, backup);
  assertStatus(opened, 'opened');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['status'], 'READY', 'no external evidence of a gap -> the kernel cannot detect it; this is the admitted boundary');
  assert.equal((opened['storeStatus'] as Record<string, unknown>)['previousCloseClean'], true);
  await c.close();
});
