import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createCompanionState} from '../companion-state/index.mjs';
import {assess} from '../companion-state/appraisal.mjs';
import {selectIntent,motives} from '../companion-state/motivation.mjs';
import {parseModel} from './cognition-model.mjs';

const assessment=extra=>({trigger:'outcome',subject:'self',concern:'继续完成摄影练习',relevance:.9,congruence:-.7,certainty:.8,control:.8,novelty:.1,...extra});
const candidate=(id,extra={})=>({id,kind:'explore',confirmed:true,dueAt:0,motives:motives({importance:.5,interest:.8,challenge:.5,effort:.3,expectedProgress:.7}),...extra});

test('the same setback leads to repair, clarification or making space according to appraisal, not a keyword',()=>{
 assert.equal(assess(assessment()).coping,'work_on_it');
 assert.equal(assess(assessment({control:.1})).coping,'make_space');
 assert.equal(assess(assessment({certainty:.2})).coping,'clarify');
 assert.equal(assess(assessment({congruence:.7,novelty:.8})).effect.kind,'mixed');
 const unknown=assess(assessment({control:null,certainty:null}));assert.equal(unknown.coping,'clarify');assert.equal(unknown.effect.strength,1);assert.equal(unknown.appraisal.certainty,null);
});

test('silence and system context do not become emotional injuries; unrelated events and no change remain no change',()=>{
 for(const extra of [{trigger:'silence'},{trigger:'system'},{relevance:0},{congruence:0,novelty:0}])assert.equal(assess(assessment(extra)).effect,null);
 assert.throws(()=>assess(assessment({certainty:2})),/invalid/);
});

test('motivation values interest and achievable learning, respects a commitment and can choose to defer',()=>{
 const learn=candidate('learn'),noise=candidate('noise',{motives:motives({interest:1,challenge:1,effort:1})});
 assert.equal(selectIntent([noise,learn],{at:1}).selectedId,'learn');
 assert.equal(selectIntent([learn,candidate('promise',{kind:'promise'})],{at:1}).selectedId,'promise');
 assert.equal(selectIntent([learn],{at:1,style:'quiet'}).decision,'defer');
 assert.equal(selectIntent([learn],{at:1,recent:Array.from({length:10},()=>({intent_id:'learn'}))}).decision,'defer');
 assert.equal(selectIntent([],{at:1}).selectedId,null);
 const helped=candidate('helped'),stuck=candidate('stuck');
 const pick=selectIntent([stuck,helped],{at:1,outcomes:[{id:'stuck',kind:'not_useful'},{id:'helped',kind:'helpful'}]});
 assert.equal(pick.selectedId,'helped');
 assert.match(pick.candidates.find(c=>c.id==='helped').reasons.join('\n'),/有帮助/);
 assert.match(pick.candidates.find(c=>c.id==='stuck').reasons.join('\n'),/没什么用/);
 assert.match(selectIntent([candidate('open')],{at:1}).reasons.join('\n'),/尚未验证/);
 assert.throws(()=>selectIntent([helped],{at:1,outcomes:[{id:'helped',kind:'learned'}]}),/motivation_invalid/);
 const rising=candidate('rising'),falling=candidate('falling'),flat=candidate('flat');
 const curve=selectIntent([falling,rising,flat],{at:1,outcomes:[{id:'falling',kinds:['helpful','not_useful']},{id:'rising',kinds:['not_useful','helpful']},{id:'flat',kinds:['helpful','helpful']}]});
 assert.equal(curve.selectedId,'rising');
 assert.match(curve.candidates.find(c=>c.id==='rising').reasons.join('\n'),/更有推进/);
 assert.match(curve.candidates.find(c=>c.id==='falling').reasons.join('\n'),/没有比更早/);
 assert.match(curve.candidates.find(c=>c.id==='flat').reasons.join('\n'),/看不出推进/);
 const felt=coping=>({emotion:'挂念',basis:[{judgment:{coping}}]});
 const space=selectIntent([candidate('explore')],{at:1,affect:felt('make_space')});
 assert.equal(space.decision,'defer');
 assert.match(space.reasons.join('\n'),/先放一放/);
 const repair=candidate('repair',{kind:'repair'}),explore=candidate('explore');
 assert.equal(selectIntent([explore,repair],{at:1,affect:felt('clarify')}).selectedId,'repair');
 assert.equal(selectIntent([explore,candidate('promise',{kind:'promise'})],{at:1,affect:felt('make_space')}).selectedId,'promise');
 const plain=selectIntent([candidate('savour')],{at:1}),savoured=selectIntent([candidate('savour')],{at:1,affect:felt('savour')});
 assert.ok(savoured.candidates[0].score<plain.candidates[0].score);
 assert.equal(selectIntent([explore],{at:1,affect:{emotion:'逐渐平静',basis:[{judgment:{coping:'make_space'}}]}}).selectedId,'explore');
 assert.equal(selectIntent([explore],{at:1,affect:felt('unknown')}).selectedId,'explore');
});

test('shared-source feedback from a finished activity changes the next choice in that conversation',async()=>{
 const db=new Database(':memory:'),at=Date.UTC(2026,10,17,6);
 const records=new Map([['good',{text:'这次练习有帮助',corrected:false}],['bad',{text:'这次练习没什么用',corrected:false}]]);
 const state=createCompanionState({db,clock:()=>at,sources:{head:async()=>'h',original:async id=>{const r=records.get(id);if(!r)throw Error('source_unavailable');return r;}}});
 try{
  const p=(await state.state()).settings;await state.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0});
  const helped=await state.offer({channel:'A',operationId:'offer-help',kind:'explore',title:'继续这个方向',note:'同来源',sourceIds:['good'],motives:{importance:.5,interest:.8,challenge:.5,effort:.3,expectedProgress:.7}});
  const stuck=await state.offer({channel:'A',operationId:'offer-stuck',kind:'explore',title:'另一个方向',note:'同来源',sourceIds:['bad'],motives:{importance:.5,interest:.8,challenge:.5,effort:.3,expectedProgress:.7}});
  const insert=(id,channel,source,kind)=>db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(id,channel,'topic-'+id,'anchor-'+id,JSON.stringify({id,channel,sourceIds:[source],status:'completed',feedback:{kind,note:'记下'}}));
  insert('act-bad','A','bad','not_useful');insert('act-good','A','good','helpful');insert('act-other','B','good','not_useful');
  await state.tick();
  const items=(await state.state('A')).intents,chosen=items.find(x=>x.status==='ready');
  assert.equal(chosen.id,helped.id);
  assert.match(chosen.selection.reasons.join('\n'),/有帮助/);
  assert.equal(items.find(x=>x.id===stuck.id).status,'waiting');
 }finally{await state.close();db.close();}
});

test('two shared-source feedbacks compare later against earlier before the next choice',async()=>{
 const db=new Database(':memory:'),at=Date.UTC(2026,10,17,6);
 const records=new Map([['good',{text:'这个方向后来有帮助',corrected:false}],['bad',{text:'这个方向后来没什么用',corrected:false}]]);
 const state=createCompanionState({db,clock:()=>at,sources:{head:async()=>'h',original:async id=>{const r=records.get(id);if(!r)throw Error('source_unavailable');return r;}}});
 try{
  const p=(await state.state()).settings;await state.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0});
  const helped=await state.offer({channel:'A',operationId:'offer-rise',kind:'explore',title:'继续这个方向',note:'同来源',sourceIds:['good'],motives:{importance:.5,interest:.8,challenge:.5,effort:.3,expectedProgress:.7}});
  await state.offer({channel:'A',operationId:'offer-fall',kind:'explore',title:'另一个方向',note:'同来源',sourceIds:['bad'],motives:{importance:.5,interest:.8,challenge:.5,effort:.3,expectedProgress:.7}});
  const insert=(id,channel,source,kind)=>db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(id,channel,'topic-'+id,'anchor-'+id,JSON.stringify({id,channel,sourceIds:[source],status:'completed',feedback:{kind,note:'记下'}}));
  insert('bad-old','A','bad','helpful');insert('bad-new','A','bad','not_useful');
  insert('good-old','A','good','not_useful');insert('good-new','A','good','helpful');
  insert('other-old','B','good','helpful');insert('other-new','B','good','not_useful');
  await state.tick();
  const chosen=(await state.state('A')).intents.find(x=>x.status==='ready');
  assert.equal(chosen.id,helped.id);
  assert.match(chosen.selection.reasons.join('\n'),/更有推进/);
 }finally{await state.close();db.close();}
});

test('making space defers a new exploration while an agreement in that conversation still prepares',async()=>{
 const db=new Database(':memory:'),at=Date.UTC(2026,10,17,6);
 const module=createCompanionState({db,clock:()=>at,sources:{head:async()=>'h',original:async()=>({text:'synthetic'})}});
 try{
  const p=(await module.state()).settings;await module.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0});
  await module.record({channel:'A',operationId:'space',kind:'concern',confidence:'medium',note:'先留出空间',sourceIds:[],judgment:{method:'post-turn-model-v1',coping:'make_space'}});
  await module.offer({channel:'A',operationId:'explore-a',kind:'explore',title:'再开一个方向',note:'探索',sourceIds:[],motives:{interest:.8,expectedProgress:.7}});
  const agreed=await module.offer({channel:'A',operationId:'promise-a',kind:'promise',title:'已经约好的事',note:'先做',sourceIds:[]});
  await module.tick();
  const items=(await module.state('A')).intents;
  assert.equal(items.find(i=>i.id===agreed.id).status,'ready');
  assert.equal(items.find(i=>i.title==='再开一个方向').status,'waiting');
 }finally{await module.close();db.close();}
});

test('after the short reaction fades, the same coping no longer blocks exploration',async()=>{
 const db=new Database(':memory:');let at=Date.UTC(2026,10,17,6);
 const module=createCompanionState({db,clock:()=>at,sources:{head:async()=>'h',original:async()=>({text:'synthetic'})}});
 try{
  const p=(await module.state()).settings;await module.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0});
  await module.record({channel:'A',operationId:'space',kind:'concern',confidence:'medium',note:'先留出空间',sourceIds:[],judgment:{method:'post-turn-model-v1',coping:'make_space'}});
  const early=await module.context('A');
  assert.equal(early.emotion,'挂念');
  const opened=await module.offer({channel:'A',operationId:'explore-later',kind:'explore',title:'等反应过去再看',note:'探索',sourceIds:[],motives:{interest:.8,expectedProgress:.7}});
  await module.tick();
  assert.equal((await module.state('A')).intents.find(i=>i.id===opened.id).status,'waiting');
  at+=3*3600000;
  const later=await module.context('A');
  assert.equal(later.emotion,'逐渐平静');
  assert.equal(later.mood,'挂念');
  await module.tick();
  assert.equal((await module.state('A')).intents.find(i=>i.id===opened.id).status,'ready');
 }finally{await module.close();db.close();}
});

test('independent module works without a host: fast emotion, slower mood, durable choices and corrected evidence',async()=>{
 const db=new Database(':memory:');let at=Date.UTC(2026,10,17,6);const records=new Map([['a',{text:'合成练习出现了可修复的问题',corrected:false}]]);
 const sources={head:async()=> 'h',original:async id=>{const r=records.get(id);if(!r)throw Error('source_unavailable');return r;}};
 let state=createCompanionState({db,sources,clock:()=>at});
 try{
  const p=(await state.state()).settings;await state.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0,moodHalfLifeHours:12});
  const input={operationId:'appraisal-1',channel:'A',sourceIds:['a'],simulated:true,appraisal:{assessment:assessment(),confidence:'medium',note:'受挫但有办法试试'},initiative:{kind:'repair',title:'换一种调试办法',note:'先核对失败位置',delayMinutes:0,motives:{interest:.6}}};
  const committed=await state.acceptModel(input);assert.deepEqual(await state.acceptModel(input),committed);
  const view=await state.context('A');assert.equal(view.basis[0].appraisal.coping,'work_on_it');assert.equal(view.emotion,'有些不快');
  await state.tick();const prepared=(await state.state('A')).intents[0];assert.equal(prepared.status,'ready');assert.equal(prepared.selection.version,'motivation-v1');assert.equal(prepared.sent,false);
  at+=6*3600000;const later=await state.context('A');assert.equal(later.emotion,'平静');assert.equal(later.mood,'有些不快');
  await state.close();state=createCompanionState({db,sources,clock:()=>at});assert.equal((await state.state('A')).intents[0].selection.version,'motivation-v1');
  records.get('a').corrected=true;assert.equal((await state.context('A')).mood,'平静');assert.equal((await state.state('A')).intents[0].contentUnavailable,true);
 }finally{await state.close();db.close();}
});

test('new structured appraisal passes through the existing model boundary; fabricated reference and unbounded motives fail',()=>{
 const r={reply:'我们可以先核对问题。',candidate:null,basisRefs:['U0'],uncertainties:[],appraisal:{assessment:assessment(),confidence:'medium',note:'依据本轮的练习进展',sourceRefs:['U0']},initiative:{kind:'explore',title:'理解失败原因',note:'在指定资料中找线索',delayMinutes:60,sourceRefs:['U0'],motives:{interest:.8}}};
 const out=parseModel(JSON.stringify(r),'respond',['U0']);assert.equal(out.appraisal.kind,'friction');assert.equal(out.initiative.motives.interest,.8);
 assert.throws(()=>parseModel(JSON.stringify({...r,appraisal:{...r.appraisal,sourceRefs:['M99']}}),'respond',['U0']),/unknown_source/);
 assert.throws(()=>parseModel(JSON.stringify({...r,initiative:{...r.initiative,motives:{effort:9}}}),'respond',['U0']),/output_invalid/);
});

test('deferred low-value ideas do not permanently block a later promise, and manual preparation remains available',async()=>{
 const db=new Database(':memory:'),at=Date.UTC(2026,10,17,6),module=createCompanionState({db,clock:()=>at,sources:{head:async()=> 'h',original:async()=>({text:'synthetic'})}});
 try{
  const p=(await module.state()).settings;await module.configure({...p,expectedRevision:0,quietStart:0,quietEnd:0});let first;
  for(let i=0;i<100;i++){const j=await module.offer({channel:'A',operationId:'defer-'+i,kind:'explore',title:'过于费力的合成方向',note:'当前兴趣很低',sourceIds:[],motives:{importance:0,interest:0,challenge:1,effort:1}});first??=j;}
  const good=await module.offer({channel:'B',operationId:'promise-last',kind:'promise',title:'已经约好的事',note:'先做这一件',sourceIds:[]});
  await module.tick();assert.equal((await module.state('A')).intents[0].reason,'motivation_deferred');
  await module.tick();assert.equal((await module.state('B')).intents[0].id,good.id);assert.equal((await module.state('B')).intents[0].status,'ready');
  assert.equal((await module.prepare(first.id,'A')).reason,'ready');
 }finally{await module.close();db.close();}
});
