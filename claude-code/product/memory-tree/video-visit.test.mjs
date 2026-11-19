import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createExploration} from './exploration.mjs';
import {recorderSearch,recorderWatch} from './video-visit.mjs';
import {videoCues,attachVideoCues} from '../../../dist/plugin/claude-code/product/memory-tree/video-cues.js';
import {readDiary} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';

function setup(t,overrides={}){
 const db=new Database(':memory:');db.exec('CREATE TABLE companion_evaluations(id,data); CREATE TABLE agency_intents(id,data); CREATE TABLE companion_activities(id,data); CREATE TABLE companion_activity_log(job_id,data,seq); CREATE TABLE companion_activity_reviews(seq,job,at)');
 const item={key:'photo',title:'海边摄影',choice:{status:'adopted'},sourceIds:['source']},control={hidden:false,paused:false};
 const agency={binding:async()=>({channel:'owner'}),interestInspect:async()=>({item}),interestPage:async()=>({items:[item],next:null}),context:async()=>({paused:control.paused})};
 const ex=createExploration({original:async()=>({corrected:control.hidden})},db,{agency,...overrides});
 t.after(async()=>{await ex.close();db.close();});
 const queue=(operationId,mode='recorder',platform='both')=>ex.queueVisit({channel:'owner',operationId,mode,platform});
 const diary=(channel='owner')=>readDiary(db,{channel},r=>ex.diaryVisit(channel,r.id),true);
 return {ex,control,queue,diary};
}
test('automatic interests search both directories, prefer unseen video, produce one sourced diary receipt per completed visit',async t=>{
 const {ex,control,queue,diary}=setup(t,{videoSearch:()=>{throw Error('unexpected network');}});
 assert.equal(ex.busy(),false);assert.equal(typeof ex.suggest,'function');assert.equal(typeof ex.acceptSuggestion,'function');
 const first=await queue('first');assert.equal((await queue('first')).id,first.id);assert.equal((await diary()).total,0);
 await ex.tick();const a=await ex.inspect(first.id),page=await diary();
 assert.equal(a.visit.candidates,2);assert.equal(page.total,1);assert.equal(page.entries[0].video.synthetic,true);assert.equal(page.entries[0].video.frames[0].caption.time,1);
 assert.match(page.entries[0].evidence[0].text,/海边摄影/);assert.equal((await diary('other')).total,0);
 const next=await queue('second');await ex.tick();assert.notEqual((await ex.inspect(next.id)).visit.picked.url,a.visit.picked.url);assert.equal((await diary()).total,2);
 control.hidden=true;assert.equal((await diary()).total,0);
});
test('one unavailable platform, failed decoding and retry cannot produce invented or duplicate diary memories',async t=>{
 let reads=0;const {ex,queue,diary,control}=setup(t,{videoSearch:async(s,q)=>{if(s==='bilibili')throw Error('visit_search');return recorderSearch(s,q);},videoWatch:async()=>{if(++reads===1)throw Error('visit_media');return recorderWatch();}});
 const j=await queue('live','public');await ex.tick();const failed=await ex.inspect(j.id);
 assert.equal(failed.status,'failed');assert.deepEqual(failed.visit.unavailable,['bilibili']);assert.equal((await diary()).total,0);
 await ex.retry(j.id);await ex.tick();const done=await ex.inspect(j.id);assert.equal(done.visit.picked.url,failed.visit.picked.url);assert.equal((await diary()).total,1);
 control.paused=true;await queue('pause','public');await ex.tick();assert.equal(reads,2);
});
test('caption evidence retains cue times; out-of-window cues and malformed intervals are omitted',()=>{
 const text='WEBVTT\n\n00:00:01.250 --> 00:00:02.500\nFirst\n\n00:00:22.000 --> 00:00:24.000\nLater';
 assert.deepEqual(videoCues(text),[{time:1.25,end:2.5,text:'First'}]);
 const v=videoCues(JSON.stringify({body:[{from:1.5,to:2,content:'独立字幕'},{from:3,to:1,content:'invalid'}]}));assert.equal(attachVideoCues([{time:0},{time:3}],v)[0].caption.time,1.5);
 assert.equal(attachVideoCues([{time:0}],v)[0].caption,undefined);
});
