import test from 'node:test';import assert from 'node:assert/strict';
import {nativeResult,assertNativeInput,nativeInput,nativePlan,nativeScenarioBlock,MappingBlocked} from '../src/native-profile.js';
test('native mapping only moves observed fields and never changes status, bytes or unknown eligibility',()=>{
 const raw={status:'record',kind:'original',payload:{encoding:'utf-8',bytesBase64:'AA=='},writer:null,formation:{basisRefs:[]},effective:{held:true},relationState:{state:'superseded'},knownCommitState:'unknown',operationLookup:{status:'not_found'},eligibility:{eligible:'unknown'}};
 const before=structuredClone(raw),mapped=nativeResult(raw,'claude-native');assert.deepEqual(raw,before);assert.equal(mapped.status,'record');assert.deepEqual(mapped.record.payload,raw.payload);assert.equal(Object.hasOwn(mapped.record,'schemaVersion'),false);assert.equal(mapped.commit,'unknown');assert.equal(mapped.eligibility.active,'unknown');assert.equal(mapped.operationResult.status,'not_found');
 assert.equal(nativeResult(raw,'codex-native'),raw);
});
test('native mapping preserves independent evidence and uses explicit owner-scope declaration',()=>{
 const input={fixtureAuthority:{sourceMembership:[{identity:'opaque',sourceSet:'N'}]},currentAuthorityEvidence:{capabilities:[{id:'external'}],evidence:[{id:'ev'}],sourceMembership:[]},recoveryDeclaration:{knownOldBackup:true}};
 const before=structuredClone(input),mapped=nativeInput('open',input);
 assert.deepEqual(input,before);assert.equal(mapped.fixtureAuthority,input.fixtureAuthority);assert.equal(mapped.currentAuthorityEvidence,input.currentAuthorityEvidence);
 assert.deepEqual(mapped.recoveryDeclaration.affectedScopes,['owner-test']);assert.deepEqual(mapped.recoveryDeclaration.independentScopes,['group-test']);
 assert.doesNotThrow(()=>assertNativeInput('create',{fixtureAuthority:{sourceMembership:[]}}));
 assert.throws(()=>nativeInput('open',{recoveryDeclaration:{knownOldBackup:true,affectedScopes:['group-test']}}),MappingBlocked);
 assert.throws(()=>nativeInput('create',{recoveryDeclaration:{knownOldBackup:true}}),MappingBlocked);
});
test('CT-17 failure plans preserve exactly four fields; other unknown failures stay blocked',()=>{
 assert.throws(()=>nativePlan([{hookId:'FAIL-OTHER'}]),MappingBlocked);
 const p={hookId:'F03',operationClass:'control',operationIdentity:'owned-op',occurrence:2};assert.deepEqual(nativePlan([p]),[{...p,action:'pause'}]);
 for(const hookId of ['FAIL-BUSY','FAIL-PERM','FAIL-FULL'])assert.deepEqual(nativePlan([{...p,hookId,action:'pause',errorCode:'wrong'}]),[{...p,hookId}]);
 assert.deepEqual(nativePlan([{...p,hookId:'F10-read-return'}]),[{...p,hookId:'F10-read-before-return',action:'pause'}]);
 assert.equal(nativeScenarioBlock('FAULT-relation-F03'),null);assert.equal(nativeScenarioBlock('authority-duplicate-source'),null);
 for(const id of ['bytes-short','FAULT-original-F04-committed-unknown','FAULT-control-F03'])assert.equal(nativeScenarioBlock(id),null);
 assert.equal(nativeScenarioBlock('generated-sent-media'),null);
});
