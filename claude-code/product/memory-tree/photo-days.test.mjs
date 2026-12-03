import assert from 'node:assert/strict';
import test from 'node:test';
import {photoDayContext,photoDayProblem,retainPhotoAccount} from '../companion-state/photo-days.mjs';

const yesterday={when:'昨天发言',role:'user',text:'今天我亲眼看见你拍完了一张渔船的照片。'};
const repeat={role:'user',text:'昨天我亲眼看见你拍完了一张渔船的照片。今天我亲眼看见你拍完了一张帆船的照片。'};
const memory={role:'assistant',text:'我今天想起昨天的渔船，心里挺高兴。'};
const noReader=()=>assert.fail('明确的日期和计数可用原话直接核对');

test('泛问近况按事件日期对齐目击和回想，重述保留在昨天',()=>{
  const one=photoDayContext('最近怎么样？',[yesterday,{...repeat,text:repeat.text.split('。')[0]+'。'},memory]);
  assert.deepEqual(one.occasions.map(r=>[r.发生日,r.内容]),[
    ['昨天','主人目击实际拍摄'],['昨天','主人目击实际拍摄'],['今天','本人谈回想时']]);
});

test('两日各自有目击时允许简单计数，缺一天不能直接确认为两天',async()=>{
  const both=photoDayContext('最近怎么样？',[yesterday,repeat,memory]);
  assert.equal(await photoDayProblem('我这两天每天都拍了船。',both,noReader),null);
  const one=photoDayContext('最近怎么样？',[yesterday,memory]);
  assert.equal(await photoDayProblem('我今天肯定没有拍船。',one,noReader),'我今天肯定没有拍船');
  assert.equal(await photoDayProblem('今天我没再拍新的。',one,noReader),'今天我没再拍新的');
  assert.equal(await photoDayProblem('我记得昨天拍了船，不是这两天都拍了。',one,noReader),'不是这两天都拍了');
});

test('追问日期时只删去独立的无据否定，保留模型说出的日期和心情供复核',()=>{
  const direct=photoDayContext('你是哪天拍的船，今天心情怎么样？',[yesterday,memory]);
  const draft='蓝色渔船是昨天拍的，今天没拍。今天想起昨天，我还高兴。';
  assert.deepEqual(retainPhotoAccount(draft,direct),{issue:'今天没拍',text:'蓝色渔船是昨天拍的。今天想起昨天，我还高兴。'});
  assert.equal(retainPhotoAccount('今天没拍。',direct),null);
  assert.equal(retainPhotoAccount('我记得昨天拍了。我今天拍没拍拿不准。',direct),null);
});

test('主人引旧话、推测或提问不进入已定位的目击，回忆保留说话人',()=>{
  const context=photoDayContext('回头看这几天，你最想说什么？',[yesterday,memory,
    {role:'user',text:'有人说：“我也记得。今天我亲眼看见你拍完了一张帆船的照片。”'},
    {role:'user',text:'今天我亲眼看见你拍完了一张帆船的照片吗？'},
    {role:'user',text:'今天我好像看见你拍完了船。'}]);
  assert.deepEqual(context.occasions.map(r=>r.说话人),['主人','小鲸鱼']);
  assert.equal(photoDayContext('片子是谁放的？',[yesterday]),null);
});
