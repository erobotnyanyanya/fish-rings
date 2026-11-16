import test from 'node:test';import assert from 'node:assert/strict';
import {assertionView,recordPair,verifyF04Receipt,verifyReadDenied} from '../src/ct-assertions.js';
import {recoveryEvidence,authority} from '../src/fixtures.js';
test('CT-04 only named equivalent statuses map; CORRUPT and unknown refusals require separate proof',()=>{
 for(const code of ['restricted_by_control','applicability_unknown']){
  const raw={status:'restricted',code},before=structuredClone(raw);assert.equal(assertionView(raw,'readById').status,'rejected');assert.deepEqual(raw,before);
  assert.equal(assertionView(raw,'acceptControl').status,'restricted');
 }
 assert.equal(assertionView({status:'restricted',code:'corrupted'},'readById').status,'error');
 assert.equal(assertionView({status:'restricted',code:'unexpected'},'readById').status,'restricted');
 assert.equal(assertionView({status:'opened',storeStatus:'CORRUPT'},'open').status,'opened');
 assert.equal(assertionView({status:'error',code:'already_exists'},'open').status,'error');
 assert.equal(assertionView({status:'error',code:'already_exists'},'create').status,'rejected');
 assert.equal(assertionView({status:'opened',storeStatus:'DEGRADED'},'open').storeStatus,'DEGRADED');
 for(const cause of ['control-row','envelope','missing-row','head-mismatch'] as const)assert.equal(assertionView({status:'opened',storeStatus:'DEGRADED'},'open',cause).storeStatus,'RECOVERY_UNKNOWN');
});
test('CT-04 missing version and optional null are equivalent; changed bytes, empty arrays and echoed version are not',()=>{
 const expected={schemaVersion:1,kind:'original',payload:{bytesBase64:'YQ=='},subjects:null};
 const [a,e]=recordPair({kind:'original',payload:{bytesBase64:'YQ=='},subjects:null,media:null},expected);assert.deepEqual(a,e);
 for(const patch of [{schemaVersion:99},{subjects:[]},{payload:{bytesBase64:'Yg=='}}]){const [x,y]=recordPair({...expected,...patch},expected);assert.notDeepEqual(x,y);}
 for(const field of ['writer','speaker','subjects','displayTime']){const [x,y]=recordPair({}, {[field]:null});assert.notDeepEqual(x,y,'required field '+field+' cannot disappear');}
});
test('CT-05 rejects false success, wrong branch and contradictory commit declarations',()=>{
 verifyF04Receipt({status:'unconfirmed',commit:'unknown'},false,'control');
 verifyF04Receipt({status:'saved'},true,'original');verifyF04Receipt({status:'accepted'},true,'control');
 verifyF04Receipt({status:'rejected',commit:'known_not_committed'},false,'original');
 verifyF04Receipt({status:'rejected'},false,'original');
 // O1 remains disclosed: CT-15 says the optional commit field does not decide a rejected receipt.
 // Contradictory metadata is not silently resolved by adding a new shared rule; SQL/retry checks remain mandatory.
 verifyF04Receipt({status:'rejected',commit:'known_committed'},false,'original');
 verifyF04Receipt({status:'error',code:'commit_result_unknown',commit:'known_not_committed'},false,'original');
 for(const [r,committed,kind] of [[{status:'saved'},false,'original'],[{status:'accepted'},false,'control'],[{status:'error'},true,'original'],[{status:'saved',commit:'known_not_committed'},true,'original'],[{status:'unconfirmed',commit:'known_committed'},true,'original']] as [any,boolean,string][])assert.throws(()=>verifyF04Receipt(r,committed,kind));
});
test('CT-04 recovery refusal accepts no hidden body or working handle, and never accepts unexplained status',()=>{
 verifyReadDenied({status:'restricted',code:'recovery_coverage_missing'});verifyReadDenied({status:'rejected',code:'not_authorized'});
 for(const status of ['rejected','restricted'])for(const field of ['readHandle','record','payload','items','relations'])assert.throws(()=>verifyReadDenied({status,code:'integrity_unverified',[field]:null}),'CT-16 forbids even an explicitly null '+field);
 for(const r of [{status:'restricted',code:'other'},{status:'pinned'},{status:'restricted',code:'integrity_unverified',readHandle:'usable'},{status:'rejected',record:{payload:'secret'}}])assert.throws(()=>verifyReadDenied(r));
});
test('CT-01 recovery helper never shadows a create capability; explicit new entries retained',()=>{
 const cap={id:'fresh-external'},ev=recoveryEvidence(true,[cap]),known=new Set(authority().capabilities.map((x:any)=>x.id));
 assert.deepEqual(ev.capabilities,[cap]);assert.ok(ev.capabilities.every((x:any)=>!known.has(x.id)));assert.notEqual(ev.capabilities[0],cap);
});
