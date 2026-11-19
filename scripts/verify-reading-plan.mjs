import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyReadingPlan(root,home,{live=false}={}){
 root=realpathSync(root);
 const module=name=>import(pathToFileURL(join(root,'claude-code/product',name)).href);
 const {MemoryTree}=await module('memory-tree/index.mjs');
 const {createCompanionState}=await module('companion-state/index.mjs');
 const {createExploration}=await module('memory-tree/exploration.mjs');
 const DB=createRequire(join(root,'package.json'))('better-sqlite3');
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home});
 const db=new DB(join(home,'owner/workbench.sqlite')),channel='public-reading-check';
 const agency=createCompanionState({db,sources:tree});
 const seed=live?'https://www.sqlite.org/docs.html':'https://example.com/docs';
 const reader=async url=>({url,title:'合成文章索引',text:'合成的文章目录',links:url===seed?
  [1,2,3].map(i=>({title:'SQLite example '+i,url:'https://example.com/doc-'+i})):[],retrievedAt:new Date().toISOString()});
 const explore=createExploration(tree,db,{agency,...(live?{}:{reader})});
 try{
  const source=await tree.appendOriginal('合成验收：伙伴正在了解 SQLite 数据库。');
  await agency.registerChannel({channel,audience:{kind:'private',key:'合成阅读验证'},identityKey:'recorder'});
  await agency.acceptModel({channel,operationId:'simulated-interest',sourceIds:[source.eventId],simulated:true,
   interestUpdates:[{key:'sqlite',title:'SQLite',signal:'continue',note:'合成测试资料',confidence:'medium'}]});
  await agency.interestChoice({channel,key:'sqlite',action:'adopt',expectedRevision:0});
  const j=await explore.enqueue({channel,key:'sqlite',urls:[seed],discover:false,operationId:'public-reading-index'});
  await explore.tick();
  const read=await explore.inspect(j.id);assert.equal(read.status,'ready',read.error);
  await explore.feedback({id:j.id,useful:true});
  const ideas=await explore.suggest(channel);
  assert.ok(ideas.length>=2,'公开索引没有足够匹配的链接');
  assert.ok(ideas.every(p=>p.pageURL===read.pages[0].url&&p.positiveFeedback&&p.matched.includes('sqlite')));
  assert.deepEqual(await explore.suggest('other-chat'),[]);
  const selected={channel,id:ideas[0].id,confirm:true};
  const next=await explore.acceptSuggestion(selected);
  assert.equal((await explore.acceptSuggestion(selected)).id,next.id);
  await explore.tick();const result=await explore.inspect(next.id);assert.equal(result.status,'ready',result.error);
  assert.equal(result.pages.length,1);assert.equal(result.pages[0].requestedURL,ideas[0].url);
  assert.equal((await explore.suggest(channel)).some(p=>p.url===ideas[0].url),false);
  let selectedWithinSite=false;
  if(!live&&typeof explore.chooseSuggestion==='function'){
   const remaining=await explore.suggest(channel),pick={channel,ids:remaining.map(p=>p.id),origin:new URL(seed).origin,operationId:'select-one-site',confirm:true};
   const chosen=await explore.chooseSuggestion(pick);await explore.tick();
   const page=await explore.inspect(chosen.id);
   assert.equal(page.pages.length,1);assert.equal(page.pages[0].requestedURL,remaining[0].url);
   assert.equal(page.followup.considered,remaining.length);assert.equal((await explore.chooseSuggestion(pick)).id,page.id);
   selectedWithinSite=true;
  }
  assert.ok(!await tree.current());
  return {mode:live?'two-public-pages':'local-page-recorder',seed:read.pages[0].url,read:result.pages[0].url,
   candidateCount:ideas.length,selectedWithinSite,hasEvidence:true,feedbackUsed:true,otherConversationEmpty:true,oneFollowup:true,retryReused:true,autoPublished:false};
 }finally{await explore.close();await agency.close();db.close();await tree.close();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(!process.argv[2]||!process.argv[3])throw Error('Pass installed package and a fresh isolated library');
 console.log(JSON.stringify(await verifyReadingPlan(resolve(process.argv[2]),resolve(process.argv[3]),{live:process.argv[4]==='--live-public'})));
}
