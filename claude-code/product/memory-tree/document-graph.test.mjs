import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentGraph} from './document-graph.mjs';

test('档案连到串联出处，跨档案预览按当前版本和私群范围核对',async()=>{
 const documents=['a','b','c'].map(id=>({id,label:id,path:id+'.md',scope:id==='c'?'qq':'owner'}));
 const items=['a','a','b','c'].map((id,i)=>({sourceId:'s'+i,path:'p'+i,documentId:id,scope:id==='c'?'qq':'owner',topic:'待细分'}));
 const refs=items.map(r=>({sourceId:r.sourceId,quote:'引文'+r.sourceId}));
 const workspace={catalog:async()=>({id:'bundle',documents,items}),sizes:async()=>new Map(),graphSources:async rows=>rows,hasEvent:async()=>true,
  original:async({path,sourceId})=>({path,text:'原话 · 引文'+sourceId})};
 const event={id:'review',title:'复核',scope:'owner',documentId:'a',label:'已确认',sources:refs.slice(0,2),summary:'同一件事'};
 const proposal=(r)=>({scope:'owner',fromPath:'p0',toPath:'p'+r,basis:[refs[0],refs[r]],kind:'same_topic',reason:'同一话题'});
 const graph=createDocumentGraph(workspace,{projection:async()=>new Map()},{reviewedEvents:async()=>[event]},
  {status:async()=>({status:'preview',previewHash:'current',items:[proposal(1),proposal(2),proposal(3)],next:null})});
 const {items:nodes,links}=await graph.overview();
 const eventNodes=nodes.filter(n=>n.kind==='event_evidence');
 assert.deepEqual(eventNodes.map(n=>n.firstSource.sourceId),refs.slice(0,2).map(r=>r.sourceId));
 assert.deepEqual(eventNodes.map(n=>n.graphTitle),refs.slice(0,2).map(r=>r.quote));
 assert.equal(links.filter(e=>e.kind==='archive_source').length,2);
 const anchor=links.find(e=>e.kind==='archive_source');
 assert.deepEqual((await graph.proof(anchor.proof)).sides.map(s=>s.documentId),['a','a']);
 const suggestions=links.filter(e=>e.kind==='archive_suggestion');
 assert.equal(suggestions.length,1);
 const edge=suggestions[0];
 assert.deepEqual([edge.from,edge.to],['a','b']);
 assert.deepEqual((await graph.proof(edge.proof)).suggestions[0].sides.map(s=>s.quote),[refs[0].quote,refs[2].quote]);
 await assert.rejects(graph.proof({...edge.proof,previewHash:'old'}),/source_unavailable/);
 await assert.rejects(graph.proof({...edge.proof,archiveScope:'qq'}),/source_unavailable/);
 assert.ok(!(await graph.overview({showTopics:false})).links.some(e=>e.kind==='archive_suggestion'));
});
