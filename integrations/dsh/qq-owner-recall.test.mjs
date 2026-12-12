import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {MemoryTree,RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {startWorkbench} from '../../claude-code/product/memory-tree/server.mjs';
import {installQqOwnerRecall} from './qq-owner-recall.mjs';

test('QQ owner recall exposes only the owner archive and denies groups, unknown agents and remapping',async t=>{
 const dataHome=await mkdtemp(join(RUNS,'qq-owner-recall-')),root=join(dataHome,'owner');
 const bridgeHome=join(dataHome,'bridge'),state=join(bridgeHome,'state','sessions.json');
 await mkdir(join(bridgeHome,'state'),{recursive:true});
 const stateFor=sessions=>writeFile(state,JSON.stringify({sessions}));
 const rooms={'private:10101':'private','group:22222':'group','private:44444':'contact'};
 await stateFor(rooms);
 const tree=await MemoryTree.create(root,{dataHome}),nodes=[];
 for(const [kind,library,topic,text,classification] of [
  ['private','fish-memory-store','owner','郑重核对晚饭吃了番茄泡面'],
  ['group','fish-memory-store','qq','群里关于泡面的猜测'],
  ['other','another-archive','owner','另一份关于泡面的资料'],
  ['moved','fish-memory-store','项目/模型与推理','私人笔记提过泡面口味','owner']
 ]){
  const original=await tree.appendOriginal(text,'test-qq-owner-'+kind);
  nodes.push({path:'memories/'+kind+'.md',title:kind,text,topic,sourceIds:[original.eventId],
   provenance:{kind:'portable_import',exportLibrary:library,...(classification?{semanticReview:{importTopic:classification}}:{})}});
 }
 const draft=await tree.draft(nodes,null),review=await tree.review(draft.candidateId);
 await tree.publish(review.reviewId,0);
 await tree.close();
 const app=await startWorkbench({root,dataHome,listen:false});
 t.after(()=>app.close());
 const agents=new Map(['private','group','contact'].map(id=>[id,{id,model:{current:()=>null}}]));
 let tool,gate;
 const ctx={agents,tools:{register(def,options){tool=def;gate=options.when;return ()=>{};},
  async resolve({agent}){return {enabled:await gate({agent}),dispose(){}};},
  executable:(_name,_scope,set)=>set.enabled?tool:undefined,checkGuards:()=>undefined}};
 const probe=installQqOwnerRecall(ctx,{bridgeHome,ownerQQ:'10101'},()=>app);
 t.after(()=>probe.dispose());
 const signal=new AbortController().signal;
 await probe.sync();
 const exact=await app.qqCompanion('private',{action:'find',query:'泡面'},async()=>true,signal,{});
 assert.deepEqual(exact.原词.map(item=>item.标题).sort(),['moved','private']);
 assert.ok(!JSON.stringify(exact).includes('群里关于泡面的猜测'));
 const run=id=>tool.execute({query:'泡面'},{agent:agents.get(id),signal});
 assert.equal(await gate({agent:agents.get('private')}),true);
 assert.equal(await gate({agent:{id:'private'}}),true);
 assert.equal(JSON.parse(await tool.execute({query:'泡面'},{agent:{id:'private'},signal})).匹配数,2);
 assert.equal(await gate({agent:agents.get('group')}),false);
 assert.deepEqual(Object.keys(JSON.parse(await run('private'))),['提示','匹配数','摘录']);
 const result=JSON.parse(await run('private'));
 assert.equal(result.匹配数,2);
 assert.deepEqual(result.摘录.map(m=>m.标题).sort(),['moved','private']);
 for(const id of ['group','contact','missing'])await assert.rejects(run(id),/qq_recall_audience_denied/);
 const summary=await probe.check('泡面',signal);
 assert.equal(summary.groupsBlocked,1);
 assert.equal(summary.groupsVisible,0);
 assert.deepEqual(summary.privateTool,{admitted:true,guardAllowed:true,matches:2});
 assert.equal(summary.generation,1);
 await stateFor({...rooms,'group:33333':'private'});
 assert.equal(await gate({agent:agents.get('private')}),false);
 await assert.rejects(run('private'),/qq_recall_audience_denied/);
});
