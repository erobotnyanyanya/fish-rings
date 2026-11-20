import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleLinks,explainEdge,citationTrail} from './visual-links.mjs';
import {browseGroup} from './browse-groups.mjs';
import './history-calendar.js';

test('两段不同的出处连成两步，首尾仍是独立记忆，停用或只有相近词时不能穿过',()=>{
 const make=(path,originals)=>({...entry(path,'同一批相机与镜头'),originals:originals.map(eventId=>({eventId,text:'合成的'+eventId+'原文'}))});
 const entries=[make('A',['海边计划']),make('B',['海边计划','转天器材']),make('C',['转天器材']),make('D',['其他器材'])];
 const first=citationTrail(entries,['A','B']);assert.deepEqual(first.choices.map(n=>n.path),['C']);
 const proof=citationTrail(entries,['C','B','A']);assert.deepEqual(proof.steps.map(s=>s.sides.map(p=>[p.path,p.quote])),[
  [['C','合成的转天器材原文'],['B','合成的转天器材原文']],[['B','合成的海边计划原文'],['A','合成的海边计划原文']]]);
 assert.deepEqual(proof.choices,[]);
 for(const path of [['A','C'],['B','D'],['A','B','A']])assert.throws(()=>citationTrail(entries,path));
 assert.throws(()=>citationTrail(entries.map(n=>n.path==='B'?{...n,status:'restricted'}:n),['A','B','C']),/source_unavailable/);
});

const passage='合成观察记录写明下周六使用不同镜头比较近处贝壳的纹理细节';
const entry=(path,text)=>({path,title:'和主人：'+path,body:text,status:'ready',topic:'fish-memory/owner',originals:[{eventId:path,text}]});
test('a shared quote explains reuse with exact evidence on both sides, distinct from a shared event',()=>{
 const a=entry('a','起初在海边。'+passage+'。'),b=entry('b','另一次讨论。'+passage+'。');
 const e=visibleLinks([a,b])[0];assert.equal(e.kind,'shared_quote');
 const p=explainEdge(e,a,b);assert.ok(p.verified);assert.deepEqual(p.sides.map(s=>[s.sourceId,s.quote]),[['a',passage],['b',passage]]);
 assert.throws(()=>explainEdge(e,a,{...b,status:'restricted'}),/source_unavailable/);
 assert.equal(visibleLinks([a,entry('c','同样提到海边、镜头和贝壳，却是在谈完全不同的事。')]).length,0);
 const header='2026-08-10 [清晰] 测试伙伴（群聊 / group:12345）：@这是合成的值班伙伴称呼';
 assert.equal(visibleLinks([entry('a',header),entry('b',header)]).length,0);
 const repeated=visibleLinks([entry('a',header+' '+passage),entry('b',passage)])[0];
 assert.equal(explainEdge(repeated,entry('a',header+' '+passage),entry('b',passage)).sides[0].quote,passage);
 assert.equal(visibleLinks(Array.from({length:7},(_,i)=>entry('n'+i,passage))).length,0);
});
test('shared words do not confirm identity, old one-sided references remain unexplained',()=>{
 const a=entry('a','相机 镜头 记录'),b=entry('b','相机 镜头 调试');
 assert.equal(visibleLinks([a,b]).length,0);const clue=visibleLinks([a,b],{similar:true})[0];assert.equal(clue.kind,'similar_words');assert.equal(explainEdge(clue,a,b).verified,false);
 const edge={from:'a',to:'b',kind:'reviewed_relation'};assert.equal(explainEdge(edge,a,b).verified,false);
});
test('explicit subtopics take priority and broad imports can be browsed by concrete subject',()=>{
 assert.equal(browseGroup({...entry('一','记忆系统'),topic:'偏好/沟通方式'}).name,'沟通方式');
 assert.equal(browseGroup(entry('主板','今天更换主板芯片')).name,'硬件与电路');
 assert.equal(browseGroup(entry('作息','今晚睡觉前吃饭')).name,'饮食与作息');
 assert.equal(browseGroup(entry('两种线索','摄影和路由器')).family,'待细分');
 assert.equal(browseGroup(entry('碎片','单条无可辨主题')).family,'待细分');
 assert.deepEqual([0,1,2,4,5,12,13,1000].map(FishHistoryCalendar.intensity),[0,1,2,2,3,3,4,4]);
});
