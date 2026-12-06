import test from 'node:test';
import assert from 'node:assert/strict';
import {checkMoodNote,classifyUtterance,moodBoard} from './mood-board.mjs';

test('问句和放下实物不是心情，几天的话不互相补',()=>{
 assert.equal(classifyUtterance('那相机还要带吗'),'追问');
 assert.equal(classifyUtterance('我把相机放下了'),'放下实物');
 assert.equal(classifyUtterance('今天还是有点闷'),'心情自述');
 const board=moodBoard({
  view:{mood:'挂念',emotion:'有些不快',signals:[{label:'挂念',strength:.6},{label:'轻快',strength:.4}],basis:[{note:'夜里说闷',origin:'owner',createdAt:1,kind:'concern'}]},
  expression:{phase:'晚',effect:'还是闷',longMood:'挂念'},
  lines:[
   {role:'assistant',text:'今天还是有点闷',when:'今天'},
   {role:'user',text:'那相机还要带吗',when:'今天'},
   {role:'assistant',text:'我把相机放下了',when:'昨天发言'}
  ],
  notes:[],
  query:'前天'
 });
 assert.equal(board.不发布,true);
 assert.equal(board.此刻反应,'有些不快');
 assert.equal(board.延续心境,'挂念');
 assert.equal(board.几种感觉.length,2);
 assert.equal(board.按天.find(day=>day.日期==='今天').不能当成心情[0].原因,'问句不是心情决定');
 assert.equal(board.按天.find(day=>day.日期==='昨天发言').不能当成心情[0].原因,'放下实物不是释怀');
 assert.equal(board.指定日说明,'没有这一天可核对的发言。不要用别的天补。');
});

test('心情笔记只记自己的话，不记成主人的决定',()=>{
 const saved=checkMoodNote({feeling:'伤心',body:'我现在还是有点闷。',quote:'还是有点闷'});
 assert.equal(saved.ok,true);
 assert.equal(saved.note.未发布,true);
 assert.equal(checkMoodNote({feeling:'开心',body:'那相机还要带吗',quote:'那相机还要带吗'}).ok,false);
 assert.equal(checkMoodNote({feeling:'开心',body:'我把相机放下了，所以释怀了',quote:'我把相机放下了'}).ok,false);
 assert.equal(checkMoodNote({feeling:'开心',body:'主人已经答应不用带',quote:'不用带'}).ok,false);
});
