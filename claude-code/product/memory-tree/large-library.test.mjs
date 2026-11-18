import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,chmodSync} from 'node:fs';import {join} from 'node:path';
import {MemoryTree,RUNS} from './index.mjs';import {visualOverview,readableHistoryPage} from './visual-memory.mjs';import {visibleLinks} from './visual-links.mjs';import './memory-map.js';
test('large publication exceeds old 1MB pipe limit; batched reads keep integrity and current source restrictions',async t=>{
 const root=mkdtempSync(join(RUNS,'large-library-')),tree=await MemoryTree.create(root);t.after(()=>tree.close());
 const a=await tree.appendOriginal('合成资料甲'),b=await tree.appendOriginal('合成资料乙');
 const nodes=Array.from({length:65},(_,i)=>({path:'memories/large-'+i+'.md',title:'合成记忆 '+i,topic:i%2?'生活/计划':'兴趣/摄影',text:'合成大文本，检验完整读取。'.repeat(850)+i,sourceIds:[i===0?a.eventId:b.eventId]}));
 const d=await tree.draft(nodes,null),r=await tree.review(d.candidateId);await tree.publish(r.reviewId,0);
 assert.ok(Buffer.byteLength(tree.latest().manifest_json)>1048576);
 const v=await visualOverview(tree,{graphLimit:250,includeHistory:false});assert.equal(v.items.length,65);assert.equal(v.nextOffset,null);
 const h=await readableHistoryPage(tree,{viewId:v.viewId});assert.equal(h.history[0].changes.length,65);assert.equal(h.history[0].changes[0].after,nodes[0].text);
 await tree.restrict(a.eventId);assert.equal((await tree.read(v.viewId,nodes[0].path)).status,'restricted');const after=await visualOverview(tree,{graphLimit:2000,includeHistory:false});assert.equal(after.items.length,64);assert.ok(after.links.every(e=>e.from!==nodes[0].path&&e.to!==nodes[0].path));
 const p=tree.latest(),oid=tree.git(['rev-parse',p.commit_sha+':MEMORY/'+nodes[1].path]),object=join(tree.repo,'objects',oid.slice(0,2),oid.slice(2)),bytes=readFileSync(object);chmodSync(object,0o644);writeFileSync(object,Buffer.from('damaged-test-object'));
 try{await assert.rejects(tree.entries(v.viewId),/git_failed|published_content_corrupt/);}finally{writeFileSync(object,bytes);chmodSync(object,0o444);}
 assert.equal((await tree.entries(v.viewId)).length,64);
});
test('word hints never masquerade as source evidence, reference endpoints stay visible and degree stays bounded',()=>{
 const entry=(path,body,source=path)=>({path,title:'条目',topic:'同一主题',body,originals:[{eventId:source,text:body}]});
 const entries=[entry('a','望远镜 木星 条纹 摄影'),entry('b','木星 望远镜 条纹 观察'),entry('c','烤箱 黄油 面团 温度'),entry('d','黄油 烤箱 面团 发酵')];
 assert.deepEqual(visibleLinks(entries),[]);const links=visibleLinks(entries,{similar:true});assert.ok(links.length>=2);assert.ok(links.every(e=>e.kind==='similar_words'&&e.terms.length>=2));
 entries[0].provenance={references:[{path:'missing',kind:'imported_reference'}]};assert.ok(!visibleLinks(entries,{similar:true}).some(e=>e.to==='missing'));
 entries[1].originals=entries[0].originals;assert.equal(visibleLinks(entries,{similar:true}).find(e=>e.from==='a'&&e.to==='b').kind,'shared_source');
});
test('1449 nodes keep nonoverlapping topic frames and bounded layout without quadratic collision scanning',()=>{
 const items=Array.from({length:1449},(_,i)=>({path:String(i),title:'合成'+i,topic:'主题/'+i%4,kind:'memory',characterCount:i%800}));const m=FishMemoryMap.clusters({items,links:[]});for(let i=0;i<45;i++)FishMemoryMap.relax(m);assert.equal(m.nodes.length,1449);for(const n of m.nodes){assert.ok(Number.isFinite(n.x)&&Number.isFinite(n.y));assert.ok(n.x>=n.group.x&&n.x<=n.group.x+n.group.width);assert.ok(n.y>=n.group.y&&n.y<=n.group.y+n.group.height);}for(let i=0;i<m.groups.length;i++)for(let j=i+1;j<m.groups.length;j++){const a=m.groups[i],b=m.groups[j];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);}
});
