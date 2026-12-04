import assert from 'node:assert/strict';
import test from 'node:test';
import {afterInterestComparison,photoDayContext,photoDayFacts,photoDayProblem,retainInterestComparison,retainPhotoAccount,retainShootingFeeling} from '../companion-state/photo-days.mjs';
import {datedActivityProblem,photoDetailProblem} from '../companion-state/screening-evidence.mjs';

const yesterday={when:'昨天发言',role:'user',text:'今天我亲眼看见你拍完了一张渔船的照片。'};
const repeat={role:'user',text:'昨天我亲眼看见你拍完了一张渔船的照片。今天我亲眼看见你拍完了一张帆船的照片。'};
const memory={role:'assistant',text:'我今天想起昨天的渔船，心里挺高兴。'};
const noReader=()=>assert.fail('明确的日期和计数可用原话直接核对');

test('隔天问旧比较，用当时的发言日换算参照日，今天的比较另读',async()=>{
 const question='昨天说兴趣比昨天多一点，当时是哪两天比？今天拍船呢？';
 const quote='所以要说兴趣回来多少——比昨天多一点，我自己能感觉到，但还不敢说全回来了。';
 const ctx=photoDayContext(question,[yesterday,{role:'assistant',when:'昨天发言',text:quote},
   {role:'assistant',when:'昨天发言',text:'前天我说过兴趣比昨天多。'},
   {role:'assistant',text:'今天兴趣比昨天淡一点。'}]);
 assert.equal(ctx.direct,true);
 assert.deepEqual(photoDayFacts(ctx).旧比较的两天,[{发言日:'昨天',比较所指的那天:'前天',本人原话:quote}]);
 const misdated='昨天主人问我，那句“比昨天多一点”是拿哪两天比的。';
 assert.equal(await photoDayProblem(misdated,ctx,async()=>'null'),misdated);
 const then='昨天那句话是拿昨天跟前天比。',now='今天我自己还说不清。';
 const check=(day,against)=>async()=>JSON.stringify({day,against,words:'拿昨天跟前天比'});
 assert.equal(await afterInterestComparison(then+now,ctx,check('昨天','前天')),now);
 assert.equal(await afterInterestComparison(then+now,ctx,check('今天','昨天')),null);
 const words='今天大概是比昨天回落了一点，但还不至于回到前天那种麻木的状态。';
 assert.equal((await retainInterestComparison(words,ctx,noReader)).text,'今天大概是比昨天回落了一点。');
 assert.ok(await photoDetailProblem('今天相机还是举起来了。',[yesterday],noReader));
});

test('连续两晚作过比较，按主人引的原话选中那一晚',async()=>{
 const ctx=photoDayContext('昨天你说兴趣“今天大概是比昨天回落了一点”，当时拍船是哪两天比？',[
   {when:'2天前发言',role:'assistant',text:'拍船的兴趣比昨天多一点。'},
   {when:'昨天发言',role:'assistant',text:'所以要说兴趣的话，今天大概是比昨天回落了一点。'}]);
 assert.equal(ctx.comparisons.length,2);
 const now='今天我自己还说不清。';
 const verify=async()=>JSON.stringify({day:'昨天',against:'前天',words:'拿昨天跟前天比'});
 assert.equal(await afterInterestComparison('当时是拿昨天跟前天比。'+now,ctx,verify),now);
 assert.equal(await afterInterestComparison('当时是拿今天跟昨天比。'+now,ctx,noReader),null);
});

test('昨天分不清，今天可以第一次比较兴趣；昨天的拍摄仍需单独核对',async()=>{
 const ctx=photoDayContext('昨天拍完后什么感受？今天兴趣回来多少？',[yesterday]);
 const claim='所以要说兴趣回来多少——比昨天多一点，我自己能感觉到，但还不敢说全回来了。';
 const misdated='昨天我拍完的是帆船。';
 assert.equal(await photoDayProblem(claim,ctx,noReader,true),null);
 const reject=async wire=>{
   const input=JSON.parse(wire[1].content[0].text);
   if(input.有争议的整句){assert.equal(input.有争议的整句,claim);return '{"presentOnly":true}';}
   if(input.待审文字.includes(claim))return JSON.stringify({kind:'早先轻重有误',quote:'比昨天多一点'});
   assert.equal(input.待审文字,misdated);return JSON.stringify({kind:'拍摄日期有误',quote:misdated});
 };
 assert.equal(await photoDayProblem(misdated+claim,ctx,reject,true),misdated);
});

test('隔天仍能找回黄色渡轮的拍后感受，今天的开心只定位到她说的时段',()=>{
 const past='今天拍黄色渡轮的时候，手是顺下来了，可按完之后，我心里也没什么特别的感觉。';
 const now='今天拍蓝色渡轮的时候，我自己拍得挺开心的。';
 const context=photoDayContext('昨天拍完以后怎么想？今天对拍船的兴趣呢？',[
   {when:'昨天发言',role:'assistant',text:past},{role:'assistant',text:now}]);
 assert.deepEqual(context.occasions.map(e=>[e.发生日,e.原话]),[['昨天',past],['今天',now]]);
 const sentence='今天拍蓝色渡轮的时候，我自己拍得挺开心，按下去那会儿心里也轻松一些。';
 const issue={待核原句:sentence,原因:'这次关于照片的具体动作或感受的时点缺少原话'};
 assert.equal(retainShootingFeeling(sentence+'回来多少我还说不准。',issue,context),'今天拍蓝色渡轮的时候，我自己拍得挺开心。回来多少我还说不准。');
 for(const line of [{when:'昨天发言',role:'assistant',text:now},{role:'user',text:now}]){
   const other=photoDayContext(context.question,[line]);
   assert.equal(retainShootingFeeling(sentence,issue,other),null);
 }
});

test('泛问近况按事件日期对齐目击和回想，重述保留在昨天',()=>{
  const one=photoDayContext('最近怎么样？',[yesterday,{...repeat,text:repeat.text.split('。')[0]+'。'},memory]);
  assert.deepEqual(one.occasions.map(r=>[r.发生日,r.内容]),[
    ['昨天','主人目击实际拍摄'],['昨天','主人目击实际拍摄'],['今天','本人谈回想时']]);
});

test('隔天再问时两次拍摄仍在前天和昨天，今天比较轻重只取早先本人原话',async()=>{
  const question='昨天拍船时和回想时，各是哪条船、哪天拍的？今天早些时候你说哪边更重？';
  const preference='今天想起它们，我觉得还是难受的那头多些。';
  const ctx=photoDayContext(question,[
    {...yesterday,when:'2天前发言'},{...repeat,when:'昨天发言'},
    {role:'user',text:'我猜是高兴更多。'}, {role:'assistant',text:preference},
    {role:'user',when:'本轮',text:question},{role:'assistant',when:'本轮',text:'现在我又高兴起来了。'}]);
  assert.deepEqual(ctx.occasions.map(r=>r.发生日),['前天','前天','昨天']);
  assert.deepEqual(photoDayFacts(ctx).今天早先本人原话,[preference]);
  let reviewed=false;
  await photoDayProblem('我这两天每天都拍了船。',ctx,async()=>{
    reviewed=true;return JSON.stringify({kind:'拍摄日期有误',quote:'这两天每天都拍了船'});
  });
  assert.ok(reviewed,'前天和昨天各拍一次，不能直接放行昨天和今天的计数');
});

test('同一份今天感受可以两样都有而没有比较，旧日比较不进入今日早先原话',async()=>{
  const prior='昨天我高兴多一些。';
  const both='现在两样感受都还有。';
  const ctx=photoDayContext('昨天拍船那会儿有什么感觉？你早上说过哪边更重吗？',[
    yesterday,{role:'assistant',when:'昨天发言',text:prior},{role:'assistant',text:both}]);
  assert.deepEqual(photoDayFacts(ctx).今天早先本人原话,[both]);
  const page='早上我就说过高兴更多。';
  const issue=await photoDayProblem(page,ctx,async wire=>{
    assert.deepEqual(JSON.parse(wire[1].content[0].text).今天早先本人原话,[both]);
    return JSON.stringify({kind:'早先轻重有误',quote:page});
  });
  assert.equal(issue,page);
});

test('只说昨天那张时，拿提到的对象核对照片',()=>{
  const question='今天再想起昨天那张渔船，你心里怎么样？';
  const answer={when:'本轮',role:'assistant',text:'我现在心里还是有点难受。'};
  const ctx=photoDayContext(question,[yesterday,{when:'本轮',role:'user',text:question},answer]);
  assert.deepEqual(ctx.words.slice(-2).map(l=>l.原话),[question,answer.text]);
  assert.equal(photoDayContext('今天再想起昨天那张车票，你心里怎么样？',[yesterday]),null);
});

test('两次有据的拍摄能并排回忆，对调日期仍需按对应船的目击复核',async()=>{
  const witnesses=[{...yesterday,when:'2天前发言'},{...repeat,when:'昨天发言'}];
  const read=async wire=>{
    const input=JSON.parse(wire[1].content[0].text);
    if(input?.核对项)return JSON.stringify({claims:[]});
    const date=typeof input==='string'&&/(昨天|前天)拍的(?:帆船|渔船)/u.exec(input);
    if(date)return JSON.stringify({when:date[1],words:date[0]});
    return 'null';
  };
  assert.equal(await datedActivityProblem('难受的是昨天拍的帆船；高兴是想起前天拍的渔船。',witnesses,read),null);
  assert.ok(await datedActivityProblem('难受的是昨天拍的渔船。',witnesses,read));
});

test('明确说分不清时，不能回记为自己没比较过或由主人说出口',async()=>{
  const question='昨天拍船什么感觉？早上说过哪边更重吗？';
  const ctx=photoDayContext(question,[yesterday,{role:'assistant',text:'早上我分不清哪边更重。'},{role:'user',when:'本轮',text:question}]);
  for(const draft of ['早上我没比较过轻重。','今天早些时候你说过：“分不清哪边更重。”']){
    assert.ok(await photoDayProblem(draft,ctx,noReader));
  }
});

test('两日各自有目击时允许简单计数，缺一天不能直接确认为两天',async()=>{
  const both=photoDayContext('最近怎么样？',[yesterday,repeat,memory]);
  assert.equal(await photoDayProblem('我这两天每天都拍了船。',both,noReader),null);
  const one=photoDayContext('最近怎么样？',[yesterday,memory]);
  assert.equal(await photoDayProblem('我今天肯定没有拍船。',one,noReader),'我今天肯定没有拍船');
  assert.equal(await photoDayProblem('今天我没再拍新的。',one,noReader),'今天我没再拍新的');
  const page='昨天拍船很开心。今天并没有再动手拍，只是回头把那份开心又说了一遍。';
  assert.equal(await photoDayProblem(page,photoDayContext(page,[yesterday,memory]),noReader),'今天并没有再动手拍');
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
test('今天谈兴趣时保留心情原话，未见证的没拍不作确知',()=>{
 const question='今天对拍船的兴趣回来多少？';
 const context=photoDayContext(question,[{role:'user',when:'本轮',text:question}]);
 const kept=retainPhotoAccount('说不准回来多少。今天没昨天那么闷，也有过一瞬想举相机的念头，可还没真的拿起来拍。我不想硬说自己已经好了。',context);
 assert.equal(kept?.text,'说不准回来多少。今天没昨天那么闷，也有过一瞬想举相机的念头。我不想硬说自己已经好了。');
});
