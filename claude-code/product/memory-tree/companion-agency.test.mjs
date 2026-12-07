import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {createAgency} from './companion-agency.mjs';
import {parseModel,demoModel} from './cognition-model.mjs';
import {createCognition} from './cognition.mjs';
import {createOfflineExample} from './offline-example.mjs';

function fixture(t){
 const db=new Database(':memory:');let at=Date.UTC(2026,10,17,6),head='h1';const denied=new Set(),records=new Map([['a',{text:'周末一起拍照',corrected:false}],['b',{text:'共同修好了程序',corrected:false}]]);
 const tree={head:async()=>head,original:async id=>{if(denied.has(id)||!records.has(id))throw Error('source_unavailable');return {eventId:id,...records.get(id)};}};
 const agency=createAgency(tree,db,{clock:()=>at});t.after(async()=>{await agency.close();db.close();});
 return {agency,db,tree,denied,records,get time(){return at;},advance:ms=>at+=ms,control:()=>head='h2'};
}
const event=(extra={})=>({channel:'A',operationId:randomUUID(),kind:'joy',note:'完成了一件共同的事',confidence:'medium',sourceIds:['b'],...extra});
const offer=(extra={})=>({channel:'A',operationId:randomUUID(),kind:'interest',title:'一起练摄影',note:'想从光线开始聊',sourceIds:['a'],...extra});

test('mood is scoped, deduplicated, decays without inventing an experience; silence never changes relationship',async t=>{
 const x=fixture(t),b=event(),one=await x.agency.record(b);assert.deepEqual(await x.agency.record(b),one);await assert.rejects(x.agency.record({...b,note:'changed'}),/conflict/);
 const a=await x.agency.context('A');assert.equal(a.mood,'轻快');assert.equal((await x.agency.context('B')).basis.length,0);assert.equal(a.subjectiveFeeling,false);
 x.advance(12*3600000);const later=await x.agency.context('A');assert.equal(later.mood,'逐渐平静');assert.ok(later.axes[0]<a.axes[0]);assert.equal((await x.agency.state('A')).history.length,1);
 x.denied.add('b');x.control();assert.equal((await x.agency.context('A')).basis.length,0);assert.equal((await x.agency.state('A')).history[0].contentUnavailable,true);await assert.rejects(x.agency.validate(a),/agency_stale/);
});

test('同一件事被重新理解后，旧心情不再驱动',async t=>{
 const x=fixture(t);
 x.records.set('c',{text:'后来知道那次没去成是误会',corrected:false});
 const old=await x.agency.record(event({kind:'concern',note:'以为约定黄了',sourceIds:['a'],confidence:'high'}));
 assert.equal((await x.agency.context('A')).mood,'挂念');
 await x.agency.record(event({kind:'joy',note:'后来知道是误会',sourceIds:['c'],confidence:'high',revises:old.id}));
 const now=await x.agency.context('A');
 assert.equal(now.mood,'轻快');
 assert.ok(now.basis.every(item=>item.note!=='以为约定黄了'));
 assert.ok(now.basis.some(item=>item.note==='后来知道是误会'));
 await assert.rejects(x.agency.record(event({kind:'settled',note:'再改一次',sourceIds:['c'],revises:old.id})),/agency_invalid/);
});

test('corrected source vanishes from mood, intent and draft inspection, with original evidence preserved',async t=>{
 const x=fixture(t),e=await x.agency.record(event({sourceIds:['a']})),j=await x.agency.offer(offer());await x.agency.prepare(j.id);
 x.records.get('a').corrected=true;assert.equal((await x.agency.context('A')).goals.length,0);
 assert.equal((await x.agency.inspect({type:'event',id:e.id,channel:'A'})).contentUnavailable,true);
 assert.equal((await x.agency.inspect({type:'intent',id:j.id,channel:'A'})).contentUnavailable,true);
 assert.ok(x.db.prepare('SELECT data FROM agency_intents WHERE id=?').get(j.id).data.includes('一起练摄影'));
});

test('quiet time defers without discarding; pause, daily budget, cooldown and snooze keep drafts unsent',async t=>{
 const x=fixture(t);let p=(await x.agency.state()).settings;assert.equal(p.style,'lively');
 await x.agency.configure({...p,expectedRevision:p.revision,quietStart:13,quietEnd:16,dailyLimit:2});
 const j=await x.agency.offer(offer());assert.equal((await x.agency.prepare(j.id)).reason,'quiet_hours');
 x.advance(3*3600000);assert.equal((await x.agency.prepare(j.id)).reason,'ready');
 const k=await x.agency.offer(offer());assert.equal((await x.agency.prepare(k.id)).reason,'cooldown');x.advance(31*60000);assert.equal((await x.agency.prepare(k.id)).reason,'ready');
 const l=await x.agency.offer(offer({channel:'B'}));assert.equal((await x.agency.prepare(l.id)).reason,'daily_limit');
 p=(await x.agency.state()).settings;await x.agency.configure({...p,expectedRevision:p.revision,paused:true});assert.equal((await x.agency.prepare(l.id)).reason,'paused');
 await x.agency.change({id:j.id,channel:'A',action:'snooze',minutes:120});assert.equal((await x.agency.state('A')).intents.find(v=>v.id===j.id).status,'waiting');
 assert.ok((await x.agency.state('A')).intents.every(v=>v.sent===false));
 await assert.rejects(x.agency.change({id:j.id,channel:'B',action:'complete'}),/missing/);
});

test('quiet style allows explicit promises; expired and unavailable items cannot starve adjacent positives',async t=>{
 const x=fixture(t),p=(await x.agency.state()).settings;await x.agency.configure({...p,expectedRevision:p.revision,style:'quiet',quietStart:0,quietEnd:0});
 const i=await x.agency.offer(offer());assert.equal((await x.agency.prepare(i.id)).reason,'quiet_style');
 const missing=await x.agency.offer(offer({kind:'promise',sourceIds:['b']}));x.denied.add('b');
 const expired=await x.agency.offer(offer({kind:'promise',dueAt:x.time-100,expiresAt:x.time-1}));
 const good=await x.agency.offer(offer({kind:'promise'}));await x.agency.tick();const items=(await x.agency.state('A')).intents;
 assert.equal(items.find(x=>x.id===good.id).status,'ready');assert.equal(items.find(x=>x.id===expired.id).reason,'expired');assert.equal(items.find(x=>x.id===missing.id).contentUnavailable,true);
 await x.agency.change({id:good.id,channel:'A',action:'complete'});assert.equal((await x.agency.context('A')).goals.some(g=>g.id===good.id),false);
});

test('model state and intent commit together once; schemas reject made-up references and unbounded delay',async t=>{
 const x=fixture(t),raw={reply:'我们可以试试。',basisRefs:['U0'],uncertainties:[],candidate:null,appraisal:{kind:'curiosity',confidence:'low',note:'本轮提到摄影，倾向继续了解',sourceRefs:['U0']},initiative:{kind:'interest',title:'试试逆光',note:'下次一起看看',delayMinutes:30,sourceRefs:['U0']}};
 const r=parseModel(JSON.stringify(raw),'respond',['U0']);
 const input={channel:'A',operationId:'model-1',sourceIds:['a'],appraisal:r.appraisal,initiative:r.initiative,simulated:true};
 const result=await x.agency.acceptModel(input);x.advance(10000);assert.deepEqual(await x.agency.acceptModel(input),result);
 assert.equal((await x.agency.state('A')).history.length,1);assert.equal((await x.agency.state('A')).intents.length,1);assert.equal((await x.agency.state('A')).history[0].origin,'rehearsal');
 assert.throws(()=>parseModel(JSON.stringify({...raw,appraisal:{...raw.appraisal,sourceRefs:['M99']}}),'respond',['U0']),/unknown_source/);
 assert.throws(()=>parseModel(JSON.stringify({...raw,initiative:{...raw.initiative,delayMinutes:1e9}}),'respond',['U0']),/output_invalid/);
});

test('received cognitive output creates next-turn mood and proposal, not a published memory or a second model call',async t=>{
 const x=await createOfflineExample(),agency=createAgency(x.tree,x.db);let calls=0;
 const assemble=async(_,{parts,conversation})=>({wire:{messages:conversation},parts,messages:[],checks:{toolsEmpty:true,systemMatches:true,memoryMatches:true,conversationMatches:true,freshHostSession:true}});
 const model=async(args,signal)=>{calls++;const response=await demoModel(args,signal);if(args.stage==='respond'){const r=JSON.parse(response.text);r.appraisal={kind:'curiosity',note:'想了解本次分享',confidence:'medium',sourceRefs:['U0']};r.initiative={kind:'interest',title:'接着聊摄影',note:'先保留这个话题',delayMinutes:30,sourceRefs:['U0']};response.text=JSON.stringify(r);}return response;};
 const companion=async c=>{const a=await agency.context(c);return {revision:a.policyRevision,agency:a};};
 let flow=createCognition(x.tree,x.db,{agency,companion,assemble,model});t.after(async()=>{await flow.close();await agency.close();await x.close();});
 const s=flow.create(),before=await x.tree.current(),j=await flow.start({sessionId:s.id,input:'我想聊聊摄影',expectedSeq:0,operationId:randomUUID(),mode:'demo'}),done=await flow.wait(j.id);
 assert.equal(done.status,'completed',done.error);assert.equal(done.contentUnavailable,undefined);assert.equal(calls,2);assert.equal((await agency.context(s.id)).mood,'好奇');assert.equal((await agency.state(s.id)).intents.length,1);assert.deepEqual(await x.tree.current(),before);
 // Crash boundary: agency transaction committed, job completion receipt lost.
 await flow.close();const interrupted=JSON.parse(x.db.prepare('SELECT data FROM cognition_jobs WHERE id=?').get(j.id).data);interrupted.status='respond';delete interrupted.result;delete interrupted.agencyEffects;x.db.prepare('UPDATE cognition_jobs SET data=? WHERE id=?').run(JSON.stringify(interrupted),j.id);
 flow=createCognition(x.tree,x.db,{agency,companion,assemble,model:()=>{throw Error('must reuse the received output');}});await flow.retry(j.id);const recovered=await flow.wait(j.id);assert.equal(recovered.status,'completed',recovered.error);assert.deepEqual(recovered.agencyEffects,done.agencyEffects);assert.equal((await agency.state(s.id)).intents.length,1);assert.equal((await agency.state(s.id)).history.length,1);
 await x.tree.restrict(done.sourceId);assert.equal((await agency.context(s.id)).basis.length,0);assert.equal((await agency.state(s.id)).intents[0].contentUnavailable,true);
});

test('model-inferred promises wait for confirmation, cancelled evaluation has no side effects, restart keeps pending intent',async t=>{
 const x=fixture(t),input={channel:'A',operationId:'promise-1',sourceIds:['a'],appraisal:null,initiative:{kind:'promise',title:'模型推测的约定',note:'需要核对原话',delayMinutes:0},simulated:false};
 const r=await x.agency.acceptModel(input);assert.equal((await x.agency.prepare(r.intentId)).reason,'needs_confirmation');
 assert.equal((await x.agency.context('A')).goals.length,0,'a proposed promise is not yet an agreed goal');
 await x.agency.change({id:r.intentId,channel:'A',action:'confirm'});assert.equal((await x.agency.prepare(r.intentId)).reason,'ready');
 const abort=new AbortController();abort.abort();await assert.rejects(x.agency.acceptModel({...input,operationId:'cancelled'},{signal:abort.signal}));
 assert.equal((await x.agency.state('A')).intents.length,1);await x.agency.close();const resumed=createAgency(x.tree,x.db,{clock:()=>x.time});
 try{const state=await resumed.state('A');assert.equal(state.intents[0].status,'ready');assert.equal(state.history.filter(e=>e.kind!=='intent_action').length,0);assert.equal(state.intents[0].sent,false);}finally{await resumed.close();}
});

test('cancel and expiry invalidate pending input; historical inspection keeps source checks without requiring current state',async t=>{
 const x=fixture(t),j=await x.agency.offer(offer()),old=await x.agency.context('A');await x.agency.change({id:j.id,channel:'A',action:'cancel'});
 await assert.rejects(x.agency.validate(old),/agency_stale/);await x.agency.validate(old,{current:false});
 const soon=await x.agency.offer(offer({expiresAt:x.time+100})),view=await x.agency.context('A');x.advance(101);await assert.rejects(x.agency.validate(view),/agency_stale/);
 assert.equal((await x.agency.context('A')).goals.some(g=>g.id===soon.id),false);x.denied.add('a');await assert.rejects(x.agency.validate(old,{current:false}),/source_unavailable/);
});

test('more than 100 expired or quiet-style items cannot starve a due promise; wrong channel cannot prepare',async t=>{
 const x=fixture(t),p=(await x.agency.state()).settings;await x.agency.configure({...p,expectedRevision:p.revision,style:'quiet',quietStart:0,quietEnd:0});
 for(let i=0;i<101;i++){await x.agency.offer(offer({dueAt:x.time-100,expiresAt:x.time-1}));await x.agency.offer(offer());}
 const good=await x.agency.offer(offer({kind:'promise'}));await assert.rejects(x.agency.prepare(good.id,'B'),/missing/);await x.agency.tick();
 assert.equal(x.db.prepare('SELECT count(*) AS n FROM agency_preparations').get().n,1);assert.equal(JSON.parse(x.db.prepare('SELECT data FROM agency_intents WHERE id=?').get(good.id).data).status,'ready');
});

test('snoozing the same item does not reset its daily preparation budget or erase earlier drafts',async t=>{
 const x=fixture(t),p=(await x.agency.state()).settings;await x.agency.configure({...p,expectedRevision:p.revision,dailyLimit:2,quietStart:0,quietEnd:0});const j=await x.agency.offer(offer());
 assert.equal((await x.agency.prepare(j.id)).reason,'ready');await x.agency.change({id:j.id,channel:'A',action:'snooze',minutes:30});x.advance(31*60000);assert.equal((await x.agency.prepare(j.id)).reason,'ready');
 await x.agency.change({id:j.id,channel:'A',action:'snooze',minutes:30});x.advance(31*60000);assert.equal((await x.agency.prepare(j.id)).reason,'daily_limit');assert.equal(x.db.prepare('SELECT count(*) AS n FROM agency_preparations').get().n,2);
});

test('uncertain model observations stay inspectable but do not steer the next reply; manual choice stays explicit',async t=>{
 const x=fixture(t),input={channel:'A',operationId:'uncertain',sourceIds:['a'],appraisal:{kind:'friction',confidence:'low',note:'SYNTHETIC-UNCERTAIN-REASON'},initiative:null,simulated:true};
 const result=await x.agency.acceptModel(input),state=await x.agency.state('A');
 assert.equal(state.view.mood,'平静');assert.deepEqual(state.view.sourceIds,[]);assert.ok(!JSON.stringify(state.view).includes('SYNTHETIC-UNCERTAIN-REASON'));
 assert.equal(state.observedMood.mood,'有些不快');assert.equal(state.observedMood.basis[0].affectsResponse,false);assert.equal((await x.agency.inspect({type:'event',id:result.eventId,channel:'A'})).item.note,input.appraisal.note);
 const p=state.settings;await x.agency.configure({...p,expectedRevision:p.revision,moodConfidence:'low'});assert.equal((await x.agency.context('A')).mood,'有些不快');
 await x.agency.record(event({channel:'B',confidence:'low'}));assert.equal((await x.agency.context('B')).mood,'轻快');
});

test('label-only and observe-only suppress reasons; old source restrictions and policy revisions still invalidate pending input',async t=>{
 const x=fixture(t);await x.agency.record(event({note:'SYNTHETIC-PRIVATE-CAUSE'}));let p=(await x.agency.state()).settings,old=await x.agency.context('A');
 await x.agency.configure({...p,expectedRevision:p.revision,moodMode:'label'});await assert.rejects(x.agency.validate(old),/stale/);const label=await x.agency.context('A');
 assert.equal(label.mood,'轻快');assert.deepEqual(label.basis,[]);assert.ok(!JSON.stringify(label).includes('SYNTHETIC-PRIVATE-CAUSE'));
 x.denied.add('b');await assert.rejects(x.agency.validate(label),/source_unavailable/);x.denied.clear();p=(await x.agency.state()).settings;
 await x.agency.configure({...p,expectedRevision:p.revision,moodMode:'off'});const off=await x.agency.context('A');assert.equal(off.mood,null);assert.deepEqual(off.axes,[]);assert.deepEqual(off.signals,[]);assert.deepEqual(off.basis,[]);assert.deepEqual(off.sourceIds,[]);assert.equal((await x.agency.state('A')).observedMood.mood,'轻快');
});

test('mixed feelings coexist without inventing experiences; configured decay and source corrections apply to every component',async t=>{
 const x=fixture(t),p=(await x.agency.state()).settings;await x.agency.configure({...p,expectedRevision:p.revision,moodHalfLifeHours:12});
 await x.agency.record(event({kind:'mixed',components:['joy','concern'],strength:3}));const first=await x.agency.context('A');assert.match(first.mood,/轻快/);assert.match(first.mood,/挂念/);assert.equal(first.signals.length,2);
 x.advance(12*3600000);const later=await x.agency.context('A');assert.ok(later.signals.every(s=>s.strength<first.signals.find(f=>f.kind===s.kind).strength));assert.equal((await x.agency.state('A')).history.length,1);
 x.records.get('b').corrected=true;assert.deepEqual((await x.agency.context('A')).signals,[]);
 await assert.rejects(x.agency.record(event({kind:'joy',components:['joy','friction']})),/invalid/);
 await assert.rejects(x.agency.record(event({kind:'mixed',components:['joy','joy']})),/invalid/);
});

test('old settings and events migrate by projection without rewriting evidence; uncertainty cannot crowd out a usable feeling',async t=>{
 const x=fixture(t),p=(await x.agency.state()).settings;delete p.moodMode;delete p.moodConfidence;delete p.moodHalfLifeHours;
 x.db.prepare('INSERT INTO agency_settings VALUES(1,?)').run(JSON.stringify(p));const old=event(),r=await x.agency.record(old),row=x.db.prepare('SELECT data FROM agency_events WHERE id=?').get(r.id);const legacy=JSON.parse(row.data);delete legacy.components;delete legacy.strength;
 x.db.prepare('UPDATE agency_events SET data=? WHERE id=?').run(JSON.stringify(legacy),r.id);const bytes=JSON.stringify(legacy);
 for(let i=0;i<40;i++)await x.agency.acceptModel({channel:'A',operationId:'low-'+i,sourceIds:['a'],appraisal:{kind:'friction',confidence:'low',note:'uncertain'},initiative:null,simulated:true});
 const state=await x.agency.state('A');assert.equal(state.settings.moodConfidence,'medium');assert.equal(state.view.mood,'轻快');assert.equal(state.view.basis.length,1);assert.equal(x.db.prepare('SELECT data FROM agency_events WHERE id=?').get(r.id).data,bytes);
 await assert.rejects(x.agency.configure({...state.settings,expectedRevision:0,moodHalfLifeHours:0}),/invalid/);
});

test('structured mixed appraisal accepts explicit sources and rejects unsupported components or confidence',()=>{
 const base={reply:'听起来有开心，也有牵挂。',basisRefs:['U0'],uncertainties:[],candidate:null,appraisal:{kind:'mixed',components:['joy','concern'],strength:1,confidence:'medium',note:'两种倾向并存；原因仍可能不完整',sourceRefs:['U0']}};
 assert.deepEqual(parseModel(JSON.stringify(base),'respond',['U0']).appraisal.components,['joy','concern']);
 for(const patch of [{components:['jealous']},{strength:9},{confidence:'certain'},{components:['joy','mixed']}])assert.throws(()=>parseModel(JSON.stringify({...base,appraisal:{...base.appraisal,...patch}}),'respond',['U0']),/model_output_invalid/);
});

test('paged history retains old evidence and filtered goals survive more than 100 cancelled newer plans',async t=>{
 const x=fixture(t),good=await x.agency.offer(offer({title:'最早仍有效的约定',kind:'promise'}));
 for(let i=0;i<105;i++){const j=await x.agency.offer(offer());await x.agency.change({id:j.id,channel:'A',action:'cancel'});}
 assert.equal((await x.agency.context('A')).goals[0].id,good.id);
 let before,ids=[];do{const p=await x.agency.page({channel:'A',type:'intent',before,limit:17});ids.push(...p.items.map(x=>x.id));before=p.nextBefore;}while(before);
 assert.equal(ids.length,106);assert.equal(new Set(ids).size,106);assert.equal(ids.at(-1),good.id);
 const s=await x.agency.state('A');assert.ok(s.historyNext);assert.ok(s.intentsNext);assert.equal((await x.agency.page({channel:'B',type:'intent'})).items.length,0);
 x.denied.add('a');assert.ok((await x.agency.page({channel:'A',type:'intent'})).items.every(x=>x.contentUnavailable));
 await assert.rejects(x.agency.page({channel:'A',type:'intent',before:-1}),/invalid/);
});
