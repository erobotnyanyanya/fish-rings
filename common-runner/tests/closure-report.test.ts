import test from 'node:test';
import assert from 'node:assert/strict';
import {exitCode} from '../src/report-state.js';
test('completed process with blocked or unrun scenarios never exits as all-pass',()=>{
 for(const status of ['blocked','not_run','incomplete'])assert.equal(exitCode({interrupted:false,available:true,selected:2,statuses:['pass',status]}),2);
 assert.equal(exitCode({interrupted:false,available:true,selected:2,statuses:['pass','fail']}),1);
 assert.equal(exitCode({interrupted:true,available:true,selected:1,statuses:['pass']}),130);
 assert.equal(exitCode({interrupted:false,available:true,selected:1,statuses:['pass']}),0);
 assert.equal(exitCode({interrupted:false,available:true,selected:0,statuses:[]}),2);
});
