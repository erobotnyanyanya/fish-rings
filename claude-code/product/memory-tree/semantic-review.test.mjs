import assert from 'node:assert/strict';
import test from 'node:test';
import {planEvidence,planContext,corroboratedCategory,continuedPlanEvidence} from './semantic-review.mjs';
import {evidencedLinks,explainEdge} from './visual-links.mjs';
import {createOfflineExample} from './offline-example.mjs';
import {createKnowledge} from './knowledge.mjs';

const former='高林原定周二做屋顶测绘。',later='高林已把周二的屋顶测绘改到周六。',change={actor:'高林',anchor:'屋顶测绘',oldTime:'周二',newTime:'周六'};
test('explicit reschedules require two matching anchors, the original slot and a committed change',()=>{
 assert.ok(planEvidence(change,former,later));
 for(const other of ['高林把周二的车间测绘改到周六。','小敏把周二的屋顶测绘改到周六。','高林问周二的屋顶测绘要不要改到周六？','高林没把周二的屋顶测绘改到周六，现在取消。','高林周二的屋顶测绘做好了，周六休息。','高林周二的屋顶测绘照旧，周二的车棚测量改到周六。'])assert.equal(planEvidence(change,former,other),false);
 assert.equal(planEvidence({...change,newTime:'星期二'},former,'高林把周二的屋顶测绘改到星期二。'),false);
 assert.equal(planEvidence(change,former,planContext('如果'+later,later)),false);
});
test('a contextual change requires one announced plan and a complete, committed time update',()=>{
 const first='我原定周二做南窗测量。',reply='还是那件事，只是改到周五。',d={anchor:'南窗测量',oldTime:'周二',newTime:'周五'};
 assert.ok(continuedPlanEvidence(d,first,reply));assert.ok(continuedPlanEvidence(d,first,'那就改到周五吧，定了。'));
 for(const other of ['要不改到周五？','改到周五吧','没有改到周五。','北门测量改到周五。','周五再说。','改到周五，要是能订到票。'])assert.equal(continuedPlanEvidence(d,first,other),false);
 for(const ambiguous of ['我原定周二做南窗测量，还要看北门。','我原定周二做南窗和北门测量。','我原定周二做南窗测量已经完成了。'])assert.equal(continuedPlanEvidence({...d,anchor:ambiguous.slice(6,-1)},ambiguous,reply),false);
 assert.equal(continuedPlanEvidence({...d,anchor:'那件事情'},'我原定周二做那件事情。',reply),false);
 assert.equal(continuedPlanEvidence({...d,actor:'另一人'},first,reply),false);
 assert.equal(continuedPlanEvidence({...d,newTime:'星期二'},first,'改到星期二。'),false);
});
test('bulk filing preserves exact evidence and defers short or unsupported guesses',()=>{
 assert.deepEqual(corroboratedCategory({topic:'sleep',quote:'昨天没有睡好'},'她说昨天没有睡好。'),{topic:'日常/睡眠与休息',quote:'昨天没有睡好'});
 assert.equal(corroboratedCategory({topic:'sleep',quote:'我没看清楚'},'他说我没看清楚。'),null);
 assert.equal(corroboratedCategory({topic:'sleep',quote:'昨天没有睡好'},'没说这句话'),null);
});
test('event links remain inspectable from either end; a source restriction invalidates the link',async t=>{
 const demo=await createOfflineExample();t.after(()=>demo.close());const tree=demo.tree,k=createKnowledge(tree,demo.db);
 const s=await tree.appendOriginal(former),n=await tree.appendOriginal(later),now=tree.latest();
 const paths=['review/before.md','review/after.md'];
 const existing=tree.manifest(now).nodes.map(({sha256,...node})=>node);
 const nodes=[former,later].map((text,i)=>({path:paths[i],title:i?'新安排':'最初安排',topic:'测试/安排',text,sourceIds:[i?n.eventId:s.eventId]}));
 const draft=await tree.draft([...existing,...nodes],now.snapshot_id),version=await tree.review(draft.candidateId);await tree.publish(version.reviewId,now.generation);
 const request=await k.request({paths});const relation={from:paths[0],to:paths[1],kind:'rescheduled',reason:'日期已调整',detail:change,basis:request.evidence.units.map(u=>({ref:u.ref,quote:u.text}))};
 const otherRequest=await k.request({paths:[paths[0]]}),unit=otherRequest.evidence.units[0];
 const unsupported=await k.stage({id:otherRequest.id,requestHash:otherRequest.requestHash,output:{version:1,categories:[{path:paths[0],topic:'日常/饮食',basis:[{ref:unit.ref,quote:former}]}],relations:[],questions:[]}});assert.equal(unsupported.proposal.categories.length,0);assert.equal(unsupported.proposal.questions.length,1);
 const output={version:1,relations:[{...relation,detail:{...change,actor:'小敏'}}],categories:[],questions:[]};
 const held=await k.stage({id:request.id,requestHash:request.requestHash,output});assert.equal(held.proposal.relations.length,0);assert.equal(held.proposal.questions.length,1);
 const classification=await k.request({paths:[paths[0]]});
 const category=await k.stage({id:classification.id,requestHash:classification.requestHash,output:{version:1,categories:[{path:paths[0],topic:'测试/复测安排',basis:[{ref:classification.evidence.units[0].ref,quote:former}]}],relations:[],questions:[]}});
 await k.apply({id:classification.id,previewHash:category.previewHash,confirm:true});
 const req=await k.request({paths});const ok=await k.stage({id:req.id,requestHash:req.requestHash,output:{...output,relations:[relation]}});await k.apply({id:req.id,previewHash:ok.previewHash,confirm:true});
 async function loaded(){const {entries,view}=await tree.openEntries();await tree.release(view.viewId);return entries.filter(e=>e.status==='ready'&&paths.includes(e.path));}
 const entries=await loaded(),edges=evidencedLinks(entries);assert.equal(edges.length,1);const edge=edges[0],byPath=new Map(entries.map(e=>[e.path,e]));const proof=explainEdge(edge,byPath.get(edge.from),byPath.get(edge.to));assert.ok(proof.verified);assert.deepEqual(new Set(proof.sides.map(s=>s.quote)),new Set([former,later]));
 const kept=byPath.get(paths[0]).provenance.semanticReview;assert.equal(kept.id,classification.id);assert.equal(kept.categoryEvidence[0].quote,former);
 await tree.restrict(s.eventId);assert.deepEqual(evidencedLinks(await loaded()),[]);
});
test('the visible quote is the specific passage, not common text shared by every export',()=>{
 const common='这是每份合成材料统一附带的很长一段重复正文用于测试通用模板过滤';
 const particular='在桥面内侧东端重新画下那三处刻度再测一次蓝色标尺的具体长度';
 const entries=Array.from({length:7},(_,i)=>{const body=common+'。'+(i<2?particular:'单独'+i);return {path:'m'+i,title:'记录'+i,body,status:'ready',originals:[{eventId:'s'+i,text:body}]};});
 const [edge]=evidencedLinks(entries);assert.deepEqual(explainEdge(edge,entries[0],entries[1]).sides.map(x=>x.quote),[particular,particular]);
});
test('filing a labelled export preserves both voices and reuses a visible topic',async t=>{
 const demo=await createOfflineExample();t.after(()=>demo.close());
 const tree=demo.tree,k=createKnowledge(tree,demo.db);
 const proposed='工具/窗口 大小',canonical='工具/窗口　大小';
 const text='和主人：窗口有点小\n窗口能再宽些吗？\n她回：可以，把面板拖宽就行。';
 const source=await tree.appendOriginal(text),now=tree.latest(),path='notes/panel.md';
 const existing=tree.manifest(now).nodes.map(({sha256,...node})=>node);
 const node={path,title:'面板',text,sourceIds:[source.eventId],topic:canonical,provenance:{dataset:'fish-memory'}};
 // Fill the model's short directory with unrelated topics; the saved target remains searchable locally.
 const extra=Array.from({length:66},(_,i)=>({...node,path:'catalog/t'+i+'.md',topic:'00/'+i}));
 extra.push({...node,path:'catalog/spaced-a.md',topic:'控制/柔和 配色'}, {...node,path:'catalog/spaced-b.md',topic:'控制/柔和　配色'});
 const draft=await tree.draft([...existing,...extra,node],now.snapshot_id),review=await tree.review(draft.candidateId);
 await tree.publish(review.reviewId,now.generation);
 const run=async(choose,topic=proposed)=>{
  const req=await k.request({paths:[path]});
  assert.equal(req.existingTopics.length,60);assert.ok(!req.existingTopics.some(x=>x.topic===canonical));assert.equal(req.catalogTopics,undefined);
  const basis=req.evidence.units.filter(choose).map(u=>({ref:u.ref,quote:u.text,speaker:'spoofed'}));
  return k.stage({id:req.id,requestHash:req.requestHash,output:{version:1,categories:[{path,topic,basis}],relations:[],questions:[]}});
 };
 const held=await run(u=>u.speaker==='export_reply');
 assert.equal(held.proposal.categories.length,0);assert.match(held.proposal.questions[0],/只引用了回话/);
 const ambiguous=await run(()=>true,'控制/柔和  配色');assert.equal(ambiguous.proposal.categories.length,0);assert.match(ambiguous.proposal.questions[0],/多个/);
 const separate=await run(()=>true,'新项目/窗口　大小');assert.deepEqual(separate.proposal.newTopics,['新项目/窗口　大小']);
 const different=await run(()=>true,'项目/窗口 大小');
 assert.deepEqual(different.proposal.newTopics,['项目/窗口 大小']);
 const preview=await run(()=>true),category=preview.proposal.categories[0];
 assert.equal(category.topic,canonical);assert.deepEqual(preview.proposal.newTopics,[]);
 assert.deepEqual(category.basis.map(b=>b.speaker),['export_head','export_reply']);
 await k.apply({id:preview.id,previewHash:preview.previewHash,confirm:true});
 const {view,entries}=await tree.openEntries();
 try{const saved=entries.find(n=>n.path===path);assert.equal(saved.originals[0].text,text);assert.deepEqual(saved.provenance.semanticReview.categoryEvidence,category.basis);}finally{await tree.release(view.viewId);}
});

test('only a labelled, unambiguous export has its voices separated',async()=>{
 const {organizationEvidence}=await import('./organization-model.mjs');
 const parts=(text,ids)=>organizationEvidence([{eventId:'s',text}],{fishSourceIds:new Set(ids)}).units.map(u=>u.speaker);
 const line='和主人：示例\n能不能看清？\n她回：现在看清了。';
 assert.deepEqual(parts(line,['s']),['export_head','export_reply']);
 for(const raw of [line+'\n她回：另一轮',line.replace('和主人：','摘抄：'),line.replace('能不能看清？','')])assert.deepEqual(parts(raw,['s']),['source']);
 assert.deepEqual(parts(line,[]),['source']);
});
test('missing legacy evidence leaves no clickable event line',()=>{
 const make=(path,text)=>({path,topic:'测试',title:path,body:text,status:'ready',originals:[{eventId:path,text}]});const a=make('a','第一份'),b=make('b','第二份');a.provenance={references:[{path:'b',kind:'reviewed_relation',reason:'旧说明'}]};assert.deepEqual(evidencedLinks([a,b]),[]);
});
