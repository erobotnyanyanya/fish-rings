// P08 / REVIEW §4: diagnostics and read metadata must not reveal hidden damaged rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {Child,OWNER_ARCHIVE,OWNER_HISTORY,OWNER_INSPECT,GROUP_HISTORY,GROUP_INSPECT,createStore,openStore,dbPath,record,fixtureAuthority,member,ctx,readAll,assertStatus} from './harness.js';

for(const narrow of [false,true])test('P08 hidden ordinary damage does not alter '+(narrow?'same-scope narrow':'other-scope')+' read/diagnostic metadata',async()=>{
 const path=dbPath('t29-'+narrow);let c=Child.start('t29-'+narrow);
 const caps=narrow?[{id:'inspect-N',issuer:'fixture-independent-authority',principalRef:'actor-unknown',scopeId:'owner-test',operations:['inspect'],purposes:['diagnostic'],targets:{type:'sourceSet',ids:['N']},basis:'synthetic-P08'},
 {id:'read-N',issuer:'fixture-independent-authority',principalRef:'actor-unknown',scopeId:'owner-test',operations:['read_original'],purposes:['history'],targets:{type:'sourceSet',ids:['N']},basis:'synthetic-P08'}]:[];
 assertStatus(await createStore(c,path,{fixtureAuthority:fixtureAuthority({capabilities:caps,sourceMembership:[member('N',{localOperationId:'N'}),member('M',{localOperationId:'M'})]})}),'created');
 assertStatus(await c.send('appendOriginal',{record:record('short'),localOperationId:'N'},OWNER_ARCHIVE),'saved');
 const bad=await c.send('appendOriginal',{record:record('mixed'),localOperationId:'M'},OWNER_ARCHIVE);assertStatus(bad,'saved');await c.close();
 const rc=narrow?ctx({principalRef:'actor-unknown',purpose:'history',capabilityRefs:['read-N']}):GROUP_HISTORY;
 const ic=narrow?ctx({principalRef:'actor-unknown',purpose:'diagnostic',capabilityRefs:['inspect-N']}):GROUP_INSPECT;
 c=Child.start('t29-clean-'+narrow);assertStatus(await openStore(c,path),'opened');const before=await c.send('inspectStatus',{},ic),readBefore=await readAll(c,rc);await c.close();
 const db=new Database(path);try{db.prepare("UPDATE archive_log SET payload_bytes=X'00' WHERE event_id=?").run(bad['eventId']);}finally{db.close();}
 c=Child.start('t29-damaged-'+narrow);const reopened=await openStore(c,path);assertStatus(reopened,'opened');assert.equal((reopened['storeStatus'] as Record<string,unknown>)['status'],'DEGRADED','trusted lifecycle still reports global damage');
 assert.deepEqual(await c.send('inspectStatus',{},ic),before,'entire diagnostic is independent of hidden damage');
 const after=await readAll(c,rc);assert.deepEqual(after.items,readBefore.items,'visible records carry no global health oracle');
 assert.deepEqual((after.pages[0]?.['coverage'] as Record<string,unknown>)['filteredByReason'],{},'hidden damage is not counted');
 const owner=await c.send('inspectStatus',{},OWNER_INSPECT);assert.equal(((owner['store'] as Record<string,unknown>)['integrity'] as Record<string,unknown>)['damagedRowCount'],1,'authorized owner still sees damage');
 const all=await readAll(c,OWNER_HISTORY);assert.equal((all.pages[0]?.['coverage'] as Record<string,Record<string,number>>)['filteredByReason']?.['corrupted'],1,'visible damage remains explicit');await c.close();
});
