import test from 'node:test';
import assert from 'node:assert/strict';
import {handedRound,runManageCommand} from './server.mjs';

test('a handed turn keeps only this completed reply',()=>{
 const round=handedRound('own',{channel:'room-1',turnKey:'turn-9',observedAt:5,input:{rehearsal:'none',dialogue:[{role:'user',text:'约好周六去码头'},{role:'assistant',text:'记下了。'}]}},'source-9');
 assert.equal(round.scope,'room-1');
 assert.equal(round.userText,'约好周六去码头');
 assert.equal(round.assistantText,'记下了。');
 assert.equal(round.sourceId,'source-9');
 assert.equal(handedRound('own',{channel:'room-1',turnKey:'turn-9',input:{rehearsal:'none',dialogue:[{role:'user',text:'只有原话'}]}}),null);
 assert.equal(handedRound('example',{channel:'room-1',turnKey:'turn-9',input:{rehearsal:'none',dialogue:[{role:'user',text:'约好周六去码头'},{role:'assistant',text:'记下了。'}]}}),null);
});

test('dream stays on the imagine page and does not call organize',async()=>{
 const calls=[];
 const result=await runManageCommand('/dream',{scope:'room'},{integrity(){calls.push('doctor');},organize:{sleep(){calls.push('sleep');},inspect(){calls.push('inspect');},confirm(){calls.push('confirm');}}});
 assert.equal(result.command,'/dream');
 assert.equal(result.tab,'imagine');
 assert.equal(result.cycle,undefined);
 assert.deepEqual(calls,[]);
});

test('sleep asks for a session and never publishes when the pipeline is absent',async()=>{
 const missing=await runManageCommand('/sleep',{},{integrity(){throw Error('doctor');},organize:{}});
 assert.equal(missing.tab,'organize');
 assert.equal(missing.cycle.writes,false);
 assert.match(missing.cycle.summary,/不写入正式记忆/);
 const called=[];
 const ran=await runManageCommand('/sleep',{scope:'room'},{integrity(){throw Error('doctor');},organize:{sleep(scope){called.push(scope);return {label:'待预览',modelCalls:0};},confirm(){called.push('confirm');}}});
 assert.deepEqual(called,['room']);
 assert.equal(ran.cycle.entry,'sleep');
 assert.equal(ran.cycle.writes,false);
 assert.equal(ran.cycle.label,'待预览');
});

test('doctor reports integrity and the three-layer check without writing',async()=>{
 const calls=[];
 const plain=await runManageCommand('/doctor',{},{integrity(){calls.push('integrity');return {issues:[]};},organize:{inspect(){calls.push('inspect');}}});
 assert.equal(plain.tab,'doctor');
 assert.equal(plain.cycle.writes,false);
 assert.equal(plain.cycle.layers,null);
 assert.match(plain.cycle.summary,/没有改写记忆/);
 assert.deepEqual(calls,['integrity']);
 const layered=await runManageCommand('/doctor',{scope:'room',contextText:'周六去码头'},{integrity(){return {issues:[{kind:'duplicate'}]};},organize:{inspect(input){calls.push(input);return {found:[{kind:'正式记忆仍是旧说法'}],insufficient:[]};},confirm(){calls.push('confirm');}}});
 assert.equal(layered.cycle.writes,false);
 assert.equal(layered.cycle.layers.found[0].kind,'正式记忆仍是旧说法');
 assert.match(layered.cycle.summary,/基础检查另有需要处理的项目/);
 assert.equal(calls.includes('confirm'),false);
});
