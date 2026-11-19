import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {verifyPlaylist} from '../../../scripts/verify-playlist.mjs';
import {videoCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/video-catalog.js';
import {orderVideos,playlistId} from '../../../dist/plugin/claude-code/product/memory-tree/youtube-list.js';

test('指定列表经本机授权，过期重连，并用反馈选片写日记',async()=>{
 const home=await mkdtemp(join(tmpdir(),'fish-playlist-'));
 try{await verifyPlaylist(resolve(import.meta.dirname,'../../..'),home);}finally{await rm(home,{recursive:true,force:true});}
});
test('四组相同目录对照新片、难度和未知标题',()=>{
 const make=(id,title)=>({id,url:id,title,matched:['摄影']});
 const items=[make('a','摄影风景'),make('b','摄影入门'),make('c','摄影进阶')];
 for(const [wanted,first,seen] of [['any','a',[]],['easier','b',[]],['deeper','c',[]],['easier','a',['b']]]){
  assert.equal(orderVideos(items,new Set(seen),wanted).choices[0].id,first);
 }
 assert.match(orderVideos([make('a','摄影入门与进阶对照')],new Set(),'easier').reason,/未能对上/);
 assert.equal(orderVideos([],new Set(),'deeper').choices.length,0);
});
test('长播放列表按反馈挑选时能用到第十三条以后的片子',()=>{
 const feed={items:Array.from({length:18},(_,i)=>({id:{videoId:'StudyClip'+String(i).padStart(2,'0')},snippet:{title:i===17?'进阶摄影':'摄影练习'}}))};
 assert.equal(videoCatalog('youtube',feed,'摄影').items.length,12);
 const all=videoCatalog('youtube',feed,'摄影',200).items;
 assert.equal(orderVideos(all,new Set(all.slice(0,12).map(item=>item.url)),'deeper').choices[0].id,'StudyClip17');
});
test('清单可用网址或编号，拒绝账号历史和其余网站',()=>{
 assert.equal(playlistId('https://www.youtube.com/playlist?list=PLExampleOwned'), 'PLExampleOwned');
 for(const raw of ['https://example.org/playlist?list=PLExampleOwned','https://youtube.com/watch?list=PLExampleOwned','WL','LL',''])assert.throws(()=>playlistId(raw),/playlist_invalid/);
});
