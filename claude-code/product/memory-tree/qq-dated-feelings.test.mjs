import assert from 'node:assert/strict';
import test from 'node:test';
import {qqCompanion} from './qq-companion.mjs';

test('主人私聊按所问的两天取原话，各自标出说话人，空白日留空',async()=>{
 const channel='owner-session',query='昨天和前天分别是什么心情？';
 const mood={evidence:['checked']};
 const journal={
  async expression(id){assert.equal(id,channel);return mood;},
  async publicDialogue(id,view,question){
   assert.deepEqual([id,view,question],[channel,mood,query]);
   return [{when:'昨天发言',role:'user',text:'今天的展览怎么样？'},
    {when:'昨天发言',role:'assistant',text:'看到那幅画时挺开心。'},
    {when:'3天前发言',role:'assistant',text:'这句属于别的日子。'}];
  }
 };
 const result=await qqCompanion({journal},channel,{action:'self',query},async()=>{});
 assert.deepEqual(result.指定日期,[{天前:1,当日公开发言:[{谁:'主人',原话:'今天的展览怎么样？'},
  {谁:'小鲸鱼',原话:'看到那幅画时挺开心。'}]},{天前:2,当日公开发言:[]}]);
 journal.expression=async()=>null;
 assert.equal((await qqCompanion({journal},channel,{action:'self',query},async()=>{})).可核对,false);
 await assert.rejects(qqCompanion({journal},channel,{action:'self',query},async()=>{throw Error('unbound');}),/unbound/);
});

test('主人私聊区分拍摄与回想，两端保留各自当天的原话',async()=>{
 const query='哪天拍了船？',channel='owner-session';
 const lines=[{when:'昨天发言',role:'user',text:'今天我亲眼看到你拍完那条船。'},
  {when:'本轮',role:'assistant',text:'今天想起那条船还是挺高兴的。'}];
 const journal={async expression(){return {};},async publicDialogue(id,m,q){assert.equal(id,channel);assert.equal(q,query);return lines;}};
 const result=await qqCompanion({journal},channel,{action:'self',query},async()=>{});
 assert.deepEqual(result.按发生日.map(r=>[r.发生日,r.内容,r.原话]),[['昨天','主人目击实际拍摄',lines[0].text],['今天','本人谈回想时',lines[1].text]]);
});
