import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {createExploration} from './exploration.mjs';
import {observeFrames} from '../../../dist/plugin/claude-code/product/memory-tree/frame-observation.js';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {speechPreview} from './offline-speech.mjs';

const rgb=(r,g,b)=>Buffer.from(Array.from({length:32*18},()=>[r,g,b]).flat()).toString('base64');
test('sampled pixels preserve times and compare adjacent frames independently of titles',()=>{
 const red=rgb(255,0,0),blue=rgb(0,0,255),frames=[{time:0,rgb:red},{time:.5,rgb:red},{time:1.2,rgb:blue}];
 const seen=observeFrames(frames,2);assert.deepEqual(seen.map(f=>[f.color,f.coverage,f.change,f.comparedTo]),[['红色',100,null,null],['红色',100,0,0],['蓝色',100,67,.5]]);
 assert.equal(seen[2].largeChange,true);
 const tile=x=>{const p=Buffer.from(blue,'base64');for(let y=5;y<11;y++)for(let i=x;i<x+6;i++)p.set([255,255,0],3*(32*y+i));return p.toString('base64');};
 const tracking=observeFrames([tile(2),tile(19),red].map((data,i)=>({time:i,rgb:data})),3);
 assert.equal(tracking[1].patch.color,'混合暖色');assert.ok(tracking[1].displacement.dx>50);assert.equal(tracking[1].displacement.dy,0);assert.equal(tracking[2].displacement,null);
 for(const invalid of [[{time:-.1,rgb:red}],frames.reverse(),[{time:0,rgb:'bad'}],Array(13).fill(frames[0])])assert.throws(()=>observeFrames(invalid,2),/video_frames_invalid/);
});
test('both recorded platform formats rank an adopted interest, reject wrong IDs, and never fetch on playback',async t=>{
 const db=new Database(':memory:');let adopted=true,networkCalls=0,saved;
 const tree={original:async()=>({corrected:false}),appendOriginal:async text=>{saved=JSON.parse(text);return {eventId:'new-source'};}};
 const agency={interestInspect:async()=>({item:{title:'海边摄影',choice:{status:adopted?'adopted':'paused'},sourceIds:['s']}}),binding:async()=>({channel:'test'})};
 const ex=createExploration(tree,db,{agency,reader:async()=>{networkCalls++;throw Error('unexpected network');}});t.after(async()=>{await ex.close();db.close();});
 for(const platform of ['youtube','bilibili']){
  const request={channel:'test',key:'photography',platform,operationId:platform,confirm:true},result=await ex.catalog(request);
  assert.equal(result.items.length,1);const video=result.items[0];assert.ok(video.matched.length);assert.equal(result.synthetic,true);
  await assert.rejects(ex.selectVideo({...request,videoId:'invented'}),/catalog_invalid/);
  const selected={...request,videoId:video.id},j=await ex.selectVideo(selected);assert.equal((await ex.selectVideo(selected)).id,j.id);
  await ex.tick();const detail=await ex.inspect(j.id);assert.equal(detail.status,'ready');assert.equal(detail.pages[0].url,video.url);
  assert.equal(detail.pages[0].medium,'video-catalog');await assert.rejects(ex.keep({id:j.id,index:0,confirm:true}),/catalog_synthetic/);
 }
 const item={id:{videoId:'Abcd1234xYZ'},snippet:{title:'海边摄影',channelTitle:'合成测试',description:'晚上逆光练习'}};
 const request={channel:'test',key:'photography',platform:'youtube',operationId:'import',videoId:item.id.videoId,confirm:true,response:{items:[item,item,{...item,id:{videoId:'../../file'}}]}};
 assert.equal((await ex.catalog(request)).items.length,1);const j=await ex.selectVideo(request);await ex.tick();await ex.keep({id:j.id,index:0,confirm:true});assert.match(saved.text,/导入的视频目录/);assert.match(saved.claim,/未访问视频/);
 adopted=false;await assert.rejects(ex.inspect(j.id),/interest_changed/);await assert.rejects(ex.catalog(request),/interest_changed/);assert.equal(networkCalls,0);
 assert.equal(videoCatalog('youtube',null,'蝴蝶').items.length,0);assert.throws(()=>videoCatalog('bilibili',{},'兴趣'),/catalog_invalid/);
});
function wave(loud){
 const b=Buffer.alloc(44+16000);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(16000,40);
 if(loud)b.writeInt16LE(3200,44);return b;
}
test('speech preview sends only valid audio to the local recognizer; silence, bad input and unavailable engines stay unsent',async()=>{
 let calls=0;const recorder=async wav=>{calls++;assert.deepEqual(wav,wave(true));return {text:' 合成结果 ',language:'zh-CN'};};
 assert.deepEqual(await speechPreview(wave(false).toString('base64'),recorder),{status:'unrecognized',text:''});
 await assert.rejects(speechPreview('not audio',recorder),/speech_format/);assert.equal(calls,0);
 assert.deepEqual(await speechPreview(wave(true).toString('base64'),recorder),{status:'preview',text:'合成结果',language:'zh-CN'});assert.equal(calls,1);
 await assert.rejects(speechPreview(wave(true).toString('base64'),async()=>({status:'unavailable'})),/speech_unavailable/);
});
