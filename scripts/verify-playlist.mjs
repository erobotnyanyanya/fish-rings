import {realpathSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Exercise the installed connector, the real local consent callback and the diary using fictional media.
export async function verifyPlaylist(root,home){
 root=realpathSync(root);
 const module=path=>import(pathToFileURL(join(root,path)).href);
 const {youtubeLists}=await module('dist/plugin/claude-code/product/memory-tree/youtube-list.js');
 const {createExploration}=await module('claude-code/product/memory-tree/exploration.mjs');
 const {recorderWatch}=await module('claude-code/product/memory-tree/video-visit.mjs');
 const {createCompanionState}=await module('claude-code/product/companion-state/index.mjs');
 const {MemoryTree}=await module('claude-code/product/memory-tree/index.mjs');
 const DB=createRequire(join(root,'package.json'))('better-sqlite3');
 const localScope='https://www.googleapis.com/auth/youtube.readonly',channel='playlist-owner',list='PLSyntheticDeck',key='photo';
 const titles=['摄影选集','摄影进阶','摄影入门','合成私密片','合成未列出片','合成长片','合成直播'];
 const ids=titles.map((_,i)=>'StudyClip0'+i);
 let challenge,tokenCalls=0,pages=0,watchCount=0,revoked=false;
 const fake=async(input,request)=>{
  const url=new URL(input);
  assert.equal(request.redirect,'error');
  if(url.href==='https://oauth2.googleapis.com/token'){
   tokenCalls++;assert.equal(request.body.get('code'),'synthetic-code');
   assert.equal(createHash('sha256').update(request.body.get('code_verifier')).digest('base64url'),challenge);
   return Response.json({token_type:'Bearer',scope:localScope,access_token:'local-test-access',expires_in:200});
  }
  assert.equal(url.origin,'https://www.googleapis.com');assert.equal(request.headers.Authorization,'Bearer local-test-access');
  if(revoked)return new Response('',{status:401});
  if(url.pathname.endsWith('/playlistItems')){
   assert.equal(url.searchParams.get('playlistId'),list);pages++;
   const second=url.searchParams.get('pageToken')==='page-two';
   return Response.json({items:(second?[ids[2],ids[0]]:[ids[0],ids[1],ids[3],ids[4],ids[5],ids[6]]).map(videoId=>({contentDetails:{videoId}})),...(second?{}:{nextPageToken:'page-two'})});
  }
  assert.equal(url.pathname,'/youtube/v3/videos');
  return Response.json({items:url.searchParams.get('id').split(',').map(id=>{const i=ids.indexOf(id);return {id,status:{privacyStatus:['public','public','public','private','unlisted','public','public'][i]},contentDetails:{duration:i===5?'PT16M':'PT24S'},snippet:{liveBroadcastContent:i===6?'live':'none',title:titles[i],channelTitle:'合成片场',description:'摄影目录'}};})});
 };
 const lists=youtubeLists(fake,async()=>({client_id:'test.apps.googleusercontent.com'}));
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(home,'owner/workbench.sqlite'));
 const agency=createCompanionState({db,sources:tree});
 const ex=createExploration(tree,db,{agency,lists,videoWatch:async(item,signal,interest)=>{
  assert.ok(ids.slice(0,3).includes(item.id));assert.deepEqual(Object.keys(item).sort(),['author','description','id','matched','platform','title','url']);
  watchCount++;return recorderWatch(item,signal,interest);
 }});
 const account=action=>ex.playlistAccount({channel,action,list});
 const queue=(operationId,extra={})=>ex.queueVisit({channel,key,list,mode:'playlist',operationId,...extra});
 async function authorize(){
  const consent=new URL((await account('connect')).authorizeUrl);assert.equal(consent.origin,'https://accounts.google.com');
  assert.equal(consent.searchParams.get('scope'),localScope);assert.equal(consent.searchParams.get('code_challenge_method'),'S256');
  challenge=consent.searchParams.get('code_challenge');
  const callback=new URL(consent.searchParams.get('redirect_uri'));assert.equal(callback.hostname,'127.0.0.1');
  callback.search=new URLSearchParams({code:'synthetic-code',state:'wrong-state'}).toString();
  assert.equal((await fetch(callback)).status,400);assert.equal((await account('status')).connected,false);
  callback.searchParams.set('state',consent.searchParams.get('state'));
  assert.equal((await fetch(callback)).status,200);assert.equal((await account('status')).connected,true);
 }
 try{
  await agency.registerChannel({channel,audience:{kind:'private',key:'合成主人'},identityKey:'test'});
  await agency.registerChannel({channel:'other',audience:{kind:'private',key:'另一人'},identityKey:'test2'});
  await agency.registerChannel({channel:'group',audience:{kind:'group',key:'合成群'},identityKey:'test'});
  await assert.rejects(ex.playlistAccount({channel:'group',action:'connect',list}),/playlist_private/);
  const original=await tree.appendOriginal('合成兴趣：摄影。');
  await agency.acceptModel({channel,operationId:'playlist-interest',sourceIds:[original.eventId],simulated:true,interestUpdates:[{key,title:'摄影',signal:'continue',note:'合成兴趣',confidence:'medium'}]});
  await agency.interestChoice({channel,key,action:'adopt',expectedRevision:0});
  await assert.rejects(queue('no-login'),/playlist_auth/);await authorize();
  assert.equal((await ex.playlistAccount({channel:'other',action:'status',list})).connected,false);
  await assert.rejects(queue('different-list',{list:'PLAnotherTest'}),/playlist_auth/);
  const first=await queue('first');await ex.tick();const a=await ex.inspect(first.id);assert.equal(a.status,'ready',a.error);
  assert.equal(a.visit.picked.id,ids[0]);assert.equal(a.visit.candidates,3);
  await ex.feedback({id:first.id,difficulty:'easier',operationId:'easier'});
  await assert.rejects(ex.feedback({id:first.id,useful:true,difficulty:'deeper',operationId:'easier'}),/explore_conflict/);
  const second=await queue('second');await ex.tick();const b=await ex.inspect(second.id);
  assert.equal(b.visit.picked.id,ids[2]);assert.match(b.visit.reason,/上次你想看容易一点/);
  const [diary]=await ex.diaryVisit(channel,second.id);assert.ok(diary.video.frames.length);assert.equal(diary.video.id,ids[2]);
  assert.equal(diary.video.synthetic,false);assert.match(diary.evidence[0].text,/标题标了入门/);
  assert.deepEqual(await ex.diaryVisit('other',second.id),[]);assert.equal((await queue('second')).id,second.id);
  const third=await queue('third');revoked=true;await ex.tick();assert.equal((await ex.inspect(third.id)).error,'playlist_auth');
  assert.deepEqual(await ex.diaryVisit(channel,third.id),[]);assert.equal(watchCount,2);
  revoked=false;await authorize();await ex.retry(third.id);await ex.tick();assert.equal((await ex.inspect(third.id)).status,'ready');
  const persisted=JSON.stringify(db.prepare('SELECT data FROM exploration_jobs').all());for(const privateText of [...titles.slice(3),'local-test-access','synthetic-code',challenge])assert.ok(!persisted.includes(privateText));
  assert.equal(tokenCalls,2);assert.equal(pages,6);assert.equal(watchCount,3);
  await account('disconnect');await assert.rejects(queue('after-disconnect'),/playlist_auth/);
  return {transport:'local synthetic Google responses and frames',publicCandidates:3,privateAndUnlistedExcluded:2,longAndLiveExcluded:2,usedFeedback:true,timestampedDiary:true,otherRoomEmpty:true,revocationRecovered:true,modelCalls:0};
 }finally{await ex.close();await agency.close();db.close();await tree.close();}
}
