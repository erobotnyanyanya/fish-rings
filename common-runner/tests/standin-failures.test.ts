import test from 'node:test';import assert from 'node:assert/strict';
import {verifyStandInReceipt,standInCodeReview} from '../src/standin-failures.js';
test('CT-17 accepts explicit rollback outcomes and rejects false success, unknown commit or wrong retryability',()=>{
 for(const code of ['BUSY','PERM','FULL']){
  verifyStandInReceipt({status:'error',code:'opaque-'+code,commit:'known_not_committed',retryable:code==='BUSY'},code);
  verifyStandInReceipt({status:'rejected',code:'opaque-'+code},code);
  for(const r of [{status:'saved',code:'x'},{status:'accepted',code:'x'},{status:'duplicate',code:'x'},{status:'unconfirmed',code:'x',commit:'unknown'},{status:'error',code:'x',commit:'unknown'},{status:'error',code:'x',commit:'known_not_committed',retryable:code!=='BUSY'}])assert.throws(()=>verifyStandInReceipt(r,code));
 }
});
test('CT-17 distinguishes all three error families per operation class and marks missing branches untested',()=>{
 const runs=['original','relation','control'].flatMap(operationClass=>['BUSY','PERM','FULL'].map(failure=>({caseId:operationClass+failure,steps:[{kind:'ct17-standin-result',operationClass,failure,receipt:{code:failure.toLowerCase()}}]})));
 assert.equal(standInCodeReview(runs).status,'pass');assert.equal(standInCodeReview(runs.slice(0,8)).status,'not_run');
 const broken=structuredClone(runs);broken[1]!.steps[0]!.receipt.code='busy';const review=standInCodeReview(broken);assert.equal(review.status,'fail');assert.ok(review.badCaseIds.includes('originalBUSY'));assert.ok(review.badCaseIds.includes('originalPERM'));
});
