import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {pageStory,videoStory,storyReply} from '../../../dist/plugin/claude-code/product/memory-tree/exploration-share.js';
import {createExploration} from './exploration.mjs';

test('分享只转述看得到的东西，目录、字幕和自己的猜想各有出处',()=>{
 const page={url:'https://example.org/paper',title:'示例',text:'目录。摄影时改变灯的方向。',retrievedAt:'2026-11-20'};
 assert.equal(pageStory(page,'摄影').observation,'摄影时改变灯的方向。');
 assert.equal(pageStory({...page,scope:'public-reading-catalog'},'摄影'),null);
 assert.equal(pageStory({...page,medium:'video-catalog'},'摄影'),null);
 assert.equal(pageStory({...page,medium:'video-description'},'摄影').sourceLabel,'视频简介');
 const sample={time:26.5,text:'一块暗色区域向右移动',caption:{time:25,end:29,text:'我在骑车'},interestNote:'我想回看片段，看看影子是怎么变的。',subject:{status:'unavailable',text:'无法判定主体'}};
 for(const [platform,id]of [['youtube','ExampleYT01'],['bilibili','BV1234567890']]){
  const picked={platform,id,title:'样片',url:'https://example.org/unused'};
  const item=videoStory({picked,mode:'public',frames:[sample]});assert.equal(item.observation,sample.text);assert.equal(item.caption.text,'我在骑车');assert.match(item.url,/t=26$/u);
  assert.match(storyReply(item),/字幕（25–29 秒）/u);assert.equal(videoStory({picked,mode:'public',frames:[]}),null);
  assert.equal(videoStory({picked:{...picked,id:'bad'},mode:'public',frames:[sample]}),null);
 }
});

test('未获准保留、已停用、读者有变和已分享过的网页不会重新参选',async()=>{
 const db=new Database(':memory:'),pages=new Map(),shared=new Set();let owner='owner',stopped=false;
 const tree={async appendOriginal(text){pages.set('saved',text);return {eventId:'saved'};},async original(id){if(id==='saved'&&stopped)throw Error('source_unavailable');return {text:pages.get(id)};}};
 const agency={binding:async c=>({channel:c,owner}),alreadyShared:id=>shared.has(id),interestInspect:async()=>({item:{title:'摄影',choice:{status:'adopted'},sourceIds:[]}})};
 const ex=createExploration(tree,db,{agency,reader:async url=>({url,title:'实验',text:'摄影时斜放一面镜子。',retrievedAt:'2026-11-20'})});
 try{
  const job=await ex.enqueue({channel:'one',key:'photo',operationId:'read',urls:['https://example.org/photo']});await ex.tick();
  assert.deepEqual(await ex.shareCandidates('one'),[]);await ex.keep({id:job.id,index:0,confirm:true});
  const [item]=await ex.shareCandidates('one');assert.ok(item);assert.deepEqual(await ex.shareCandidates('another'),[]);
  const offer={...item,revision:item.topicRevision};assert.match((await ex.shareEvidence('one',offer)).web.text,/镜子/);
  await assert.rejects(ex.shareEvidence('another',offer));shared.add(item.id);assert.deepEqual(await ex.shareCandidates('one'),[]);shared.clear();
  stopped=true;assert.deepEqual(await ex.shareCandidates('one'),[]);await assert.rejects(ex.shareEvidence('one',offer));
  stopped=false;owner='different';assert.deepEqual(await ex.shareCandidates('one'),[]);await assert.rejects(ex.shareEvidence('one',offer));
 }finally{await ex.close();db.close();}
});
