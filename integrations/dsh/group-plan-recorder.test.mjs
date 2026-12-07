import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {qqDelivery} from './onebot-delivery.mjs';

const wait=()=>new Promise(resolve=>setTimeout(resolve,10));
async function until(predicate){for(let i=0;i<250;i++){if(await predicate())return;await wait();}throw Error('group_recorder_timeout');}
async function fixture(t,enabled=true,legacy=[],write){
 const saved=process.env.FISH_RINGS_ONEBOT_TOKEN;
 process.env.FISH_RINGS_ONEBOT_TOKEN='synthetic-recorder';
 const db=new Database(':memory:'),events=new Map(),calls=[],sent=[];
 if(legacy.length){
  const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
  db.exec('CREATE TABLE qq_received(id TEXT PRIMARY KEY,bot INTEGER,room TEXT,speaker INTEGER,mid INTEGER,signature TEXT)');
  for(const [mid,group,text] of legacy){
   const room=group?'group:'+group:'private:72';
   const event={post_type:'message',self_id:90,message_id:mid,message_type:group?'group':'private',...(group?{group_id:group}:{}),user_id:72,sender:{user_id:72},message:[{type:'text',data:{text}}]};
   events.set(mid,event);db.prepare('INSERT INTO qq_received VALUES(?,?,?,?,?,?)').run(hash([90,room,mid]),90,room,72,mid,hash([['text',text]]));
  }
 }
 let client,bridge,dropAck=false;
 const cfg={op:'start',confirm:true,bot:90,owner:72,rooms:['group:70','group:71','private:72'],members:[72,73],port:11011,autoGroup:enabled};
 const open=async()=>{
  bridge=qqDelivery(db,{simulation:write?{...cfg,write}:undefined,connect:async()=>client={
   async start(){client.onStatus(true);},async stop(){client.onStatus(false);},
   async call(method,body){
    calls.push([method,body]);
    if(method==='get_login_info')return {user_id:90};
    if(method==='get_group_member_info')return {user_id:body.user_id};
    if(method==='get_msg')return events.get(body.message_id);
    if(method==='send_group_msg'){
     sent.push({room:body.group_id,text:body.message[0].data.text});
     if(dropAck){dropAck=false;throw Error('fixture lost receipt');}
     return {message_id:1000+sent.length};
    }
    throw Error('unexpected '+method);
   }
  }});await bridge.action(cfg);
 };
 await open();
 t.after(async()=>{await bridge.close();db.close();if(saved===undefined)delete process.env.FISH_RINGS_ONEBOT_TOKEN;else process.env.FISH_RINGS_ONEBOT_TOKEN=saved;});
 function say(mid,room,text,speaker=72,time=Math.floor(Date.now()/1000)){
  const message=Array.isArray(text)?text:[{type:'text',data:{text}}];
  const event={self_id:90,post_type:'message',message_id:mid,message_type:room?'group':'private',user_id:speaker,sender:{user_id:speaker},message,...(room?{group_id:room}:{}),time};
  events.set(mid,event);client.onMessage(event);return event;
 }
 const status=async mid=>(await bridge.action({op:'state'})).items.find(e=>e.mid===mid)?.autoStatus;
 return {say,sent,calls,events,status,until:async(mid,want)=>until(async()=>await status(mid)===want),
  reconnect(){client.onStatus(false);client.onStatus(true);},replay(mid){client.onMessage(events.get(mid));},drop(){dropAck=true;},
  async restart(auto=true,members=cfg.members){await bridge.close();cfg.autoGroup=auto;cfg.members=members;await open();},manual:(id,text)=>bridge.action({id,op:'reply',text,confirm:true}),state:()=>bridge.action({op:'state'})};
}
test('点名先放一放的约定先不复述，说现在可以聊再翻',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去河边拍照。');
 f.say(2,70,'关于拍照这件事，先放一放。');
 f.say(3,70,'周日还去吗？');
 await f.until(3,'held');
 assert.match(f.sent[0].text,/先放/);
 assert.doesNotMatch(f.sent[0].text,/河边/);
 f.say(4,70,'关于拍照这件事，现在可以聊。');
 f.say(5,70,'周日还去吗？');
 await f.until(5,'cited');
 assert.match(f.sent.at(-1).text,/河边拍照/);
});
test('只有一件约定时，没点名的先放一放也不复述',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去河边拍照。');
 f.say(2,70,'先放一放。');
 f.say(3,70,'周日还去吗？');
 await f.until(3,'held');
 assert.doesNotMatch(f.sent[0].text,/河边/);
 f.say(4,70,'现在可以聊。');
 f.say(5,70,'周日还去吗？');
 await f.until(5,'cited');
 assert.match(f.sent.at(-1).text,/河边拍照/);
});
test('两件约定时，没点名的先放一放不猜是哪一件',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去公园拍照。');
 f.say(2,70,'我们约好周日去室内打球。',73);
 f.say(3,70,'先放一放。');
 f.say(4,70,'星期天还去吗？');
 await f.until(4,'choices');
 assert.match(f.sent[0].text,/拍照/);
 assert.match(f.sent[0].text,/打球/);
});
test('问海边时只翻看海那一件',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去东堤看海。');
 f.say(2,70,'我们约好周日去公园拍照。',73);
 f.say(3,70,'周日还去海边吗？');
 await f.until(3,'cited');
 assert.match(f.sent[0].text,/看海/);
 assert.doesNotMatch(f.sent[0].text,/拍照/);
});
test('群约定只在原群核对，普通闲聊和其他来源保持安静',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去河边看候鸟。',73);
 f.say(2,71,'我们约好周日去陶艺馆做杯子。');f.say(3,null,'我们约好周日去秘密花园。');
 f.say(4,70,'我们约好周日去不准读的地方。',81);
 f.say(5,70,'今天天气很好。');f.say(6,70,'周日还去吗？');
 await f.until(6,'cited');
 assert.deepEqual(f.sent,[{room:70,text:'我翻到上次的原话：“我们约好周日去河边看候鸟。”'}]);
 assert.deepEqual(f.calls.filter(([m])=>m==='get_msg').map(([,p])=>p.message_id),[6,1]);
 f.say(7,71,'周日还去吗？');await f.until(7,'cited');assert.match(f.sent[1].text,/陶艺馆/);assert.equal(f.sent[1].room,71);
 f.say(8,null,'周日还去吗？');f.say(9,70,'周日还去吗？',90);f.say(10,70,'我们周日还去吗？我还没说完');
 f.say(11,70,'周三还去吗？');await f.until(11,'clarify');assert.equal(f.sent.length,3);
 assert.doesNotMatch(f.sent[2].text,/候鸟|陶艺|花园/);
});
test('同活动不同地点先澄清，只响应原群里点名本机器人的问法',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去河边拍照。');
 const mention=(qq,text)=>[{type:'at',data:{qq}},{type:'text',data:{text}}];
 f.say(2,70,mention('73','周日还去吗？'));f.say(3,70,mention('all','周日还去吗？'));
 f.say(4,70,mention('90','周日还去码头拍照吗？'));await f.until(4,'clarify');
 assert.equal(f.sent.length,1);assert.doesNotMatch(f.sent[0].text,/河边/);
 f.say(5,70,mention('90','周日还去河边拍照吗？'));await f.until(5,'cited');assert.equal(f.sent.length,2);
});
test('同群同时有两个约定，先问并接受本群同一成员的选择；改期和撤销后不照搬旧话',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去公园拍照。');f.say(2,70,'我们约好周日去室内打球。',73);
 f.say(3,70,'星期天还去吗？');await f.until(3,'choices');
 assert.match(f.sent[0].text,/1：“我们约好周日去室内打球。”.*2：“我们约好周日去公园拍照。”/);
 f.say(4,71,'第二个');await f.until(4,'silent');f.say(5,70,'第二个',73);await f.until(5,'silent');
 f.say(6,70,'第二个');await f.until(6,'cited');assert.match(f.sent[1].text,/公园拍照/);
 f.say(7,70,'周日还去摄影吗？');await f.until(7,'cited');assert.match(f.sent[2].text,/拍照/);
 f.say(8,70,'这次活动取消了。');f.say(9,70,'周日还去吗？');await f.until(9,'changed');
 f.say(10,70,'我们重新约好周日去花市。');f.say(11,70,'周日还去吗？');await f.until(11,'cited');
 assert.match(f.sent.at(-1).text,/花市/);assert.doesNotMatch(f.sent.at(-1).text,/打球|拍照/);
});
test('群聊口头点名和交给他人作答都要在匹配原话前识别',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周三去花市。');
 f.say(2,70,'周三还去吗，阿齐？');
 f.say(3,70,'周三还去吗？阿齐你说说。');
 f.say(4,70,'小鲸鱼，还去吗？我补一句。');
 f.say(5,70,'周三还去吗，小鲸鱼？');
 await f.until(5,'cited');
 f.say(6,70,'小鲸鱼 周三还去吗？');
 await f.until(6,'cited');
 assert.equal(f.sent.length,2);
 assert.ok(f.sent.every(s=>s.text.includes('花市')));
});
test('并行提问只让出被回答的那句，草稿收起后重开不会复发',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去花市。');
 f.say(2,70,'我们约好周六去海边。');
 f.say(3,70,'周日还去吗？');
 f.say(4,70,'周六还去吗？');
 f.say(5,70,[{type:'reply',data:{id:'4'}},{type:'text',data:{text:'照常去。'}}],73);
 await f.until(3,'cited');await f.until(4,'yielded');
 assert.equal(f.sent.length,1);assert.match(f.sent[0].text,/花市/);
 await f.restart();f.replay(4);f.replay(5);
 f.say(6,70,'周日还去吗？');await f.until(6,'cited');assert.equal(f.sent.length,2);
});
test('上一条原话里有地点，群友只说去仍应回答去哪儿',async t=>{
 const f=await fixture(t);
 f.say(11,70,'我们约好周日去河边拍照。');
 f.say(12,70,'周日还去哪儿拍照？');
 f.say(13,70,[{type:'reply',data:{id:'12'}},{type:'text',data:{text:'去呀。'}}],73);
 await f.until(12,'cited');
 assert.deepEqual(f.sent,[{room:70,text:'我翻到上次的原话：“我们约好周日去河边拍照。”'}]);
});
test('群里点名提问人可以让话，点名旁人和重放旧答复不会让话',async t=>{
 const f=await fixture(t);
 const at=(who)=>[{type:'at',data:{qq:String(who)}},{type:'text',data:{text:'去，照旧。'}}];
 f.say(1,70,'我们约好周日去花市。',73);
 f.say(2,70,at(72),73);
 f.say(3,70,'周日还去吗？');f.replay(2);f.say(4,70,at(73),73);await f.until(3,'cited');
 f.say(5,70,'周日还去吗？');f.say(6,70,at(72),73);await f.until(5,'yielded');
 assert.equal(f.sent.length,1);
});
test('升级前只保存来信编号时，在当前群回查原件，其他群和私聊一律不读',async t=>{
 const f=await fixture(t,true,[[1,70,'我们约好周日去博物馆。'],[2,71,'我们约好周日去体育场。'],[3,null,'我们约好周日去温室。']]);
 f.say(4,70,'周日还去吗？');await f.until(4,'cited');
 assert.match(f.sent[0].text,/博物馆/);assert.deepEqual([...new Set(f.calls.filter(([m])=>m==='get_msg').map(([,p])=>p.message_id))].sort(),[1,4]);
});
test('回执丢失、重连和进程重开不重复发送，手动回复也沿用同一回执',async t=>{
 const f=await fixture(t,false);f.say(1,70,'我们约好周日去音乐厅。');
 f.say(2,70,'周日还去吗？');assert.equal(await f.status(2),null);
 await f.restart();f.replay(2);f.drop();f.say(3,70,'周日还去吗？');f.replay(3);
 await f.until(3,'unknown');f.reconnect();await until(async()=>(await f.state()).connected);
 f.replay(3);await f.restart();f.replay(3);
 const item=(await f.state()).items.find(x=>x.mid===3);
 assert.equal((await f.manual(item.id,'再发一次')).status,'unknown');assert.equal(f.sent.length,1);
 f.say(4,70,'周日还去吗？');await f.until(4,'cited');await f.restart();f.replay(4);
 assert.equal(f.sent.length,2);
});
test('原话作者变更、过期重放和权限收窄不会把旧内容带出',async t=>{
 const f=await fixture(t);
 const e=f.say(1,70,'我们约好周日去小剧场。',73);
 f.events.set(1,{...e,user_id:72,sender:{user_id:72}});
 f.say(2,70,'周日还去吗？');await f.until(2,'clarify');assert.doesNotMatch(f.sent[0].text,/剧场/);
 f.say(3,70,'周日还去吗？',72,Math.floor(Date.now()/1000)-700);await f.until(3,'silent');assert.equal(f.sent.length,1);
 await f.restart(true,[72]);f.say(4,70,'周日还去吗？');await f.until(4,'clarify');assert.doesNotMatch(f.sent[1].text,/剧场/);
});

test('旧版本待答记录无法证明原始时间，升级只收起一次',async()=>{
 const db=new Database(':memory:');
 try{
  const before=qqDelivery(db);await before.close();
  db.prepare('DELETE FROM qq_group_upgrade WHERE slot=2').run();
  const row=db.prepare("INSERT INTO qq_group_turn(id,seq,bot,room,speaker,kind,day,created,status) VALUES(?,?,90,'group:70',72,'question','周日',?,?)");
  row.run('old',1,Date.now(),'pending');row.run('sent',2,Date.now(),'cited');
  db.prepare("INSERT INTO qq_group_answer_hint VALUES('old','hint',5,73,1,'hash')").run();
  const after=qqDelivery(db);await after.close();
  const status=id=>db.prepare('SELECT status FROM qq_group_turn WHERE id=?').get(id).status;
  assert.equal(status('old'),'time_unknown');assert.equal(status('sent'),'cited');
  assert.equal(db.prepare('SELECT count(*) AS n FROM qq_group_answer_hint').get().n,0);
  row.run('fresh',3,Date.now(),'pending');const reopened=qqDelivery(db);await reopened.close();
  assert.equal(status('fresh'),'pending');
 }finally{db.close();}
});
test('写稿期间问题已过期，发送前不占用回执',async t=>{
 const time=Date.now();let clock=time;t.mock.method(Date,'now',()=>clock);
 const f=await fixture(t,true,[],async()=>{clock+=660000;return '我翻到周日去花市。';});
 f.say(1,70,'我们约好周日去花市。');f.say(2,70,'周日还去吗？');await f.until(2,'silent');
 assert.deepEqual(f.sent,[]);const item=(await f.state()).items.find(m=>m.mid===2);
 assert.equal((await f.manual(item.id,'我来回这条')).status,'acknowledged');
});
test('时间缺失的提问和补选照样可查，但不会抢走新问题的话头',async t=>{
 const f=await fixture(t);
 f.say(1,70,'我们约好周日去花市。');f.say(2,70,'我们约好周日去公园。');
 f.say(3,70,'周日还去吗？');await f.until(3,'choices');
 f.say(4,70,'周日还去吗？',72,null);await f.until(4,'time_unknown');
 f.say(5,70,'第二个',72,0);await f.until(5,'time_unknown');
 f.say(6,70,'周日还去吗？',72,Date.now());await f.until(6,'time_unknown');
 f.say(7,70,'第二个');await f.until(7,'cited');
 assert.equal(f.sent.length,2);assert.match(f.sent[1].text,/花市/);
 assert.ok(f.calls.every(([op,b])=>op!=='get_msg'||![4,5,6].includes(b.message_id)));
});
test('补送的回答缺少时间，不会让今天的问题误以为已有群友作答',async t=>{
 const f=await fixture(t);f.say(1,70,'我们约好周日去花市。');f.say(2,70,'周日还去吗？');
 f.say(3,70,'去，照旧。',73,null);await f.until(2,'cited');assert.equal(f.sent.length,1);
});
test('写稿中断线重连，核对原话后复用同一份草稿',async t=>{
 let resolveDraft,calls=0;
 const f=await fixture(t,true,[],async()=>{calls++;return new Promise(resolve=>{resolveDraft=resolve;});});
 f.say(1,70,'我们约好周日去花市。');
 f.say(2,70,'周日还去吗？');
 await until(()=>!!resolveDraft);
 f.reconnect();await until(async()=>(await f.state()).connected);
 f.replay(2);resolveDraft('我翻到那条约定了，周日去花市。');
 await f.until(2,'cited');assert.equal(calls,1);
 assert.deepEqual(f.sent,[{room:70,text:'我翻到那条约定了，周日去花市。'}]);
});
test('写稿失败或旧约定被改写时，群里收不到过时的消息',async t=>{
 let write,reads=0;
 const f=await fixture(t,true,[],async()=>{
  if(++reads===1)throw Error('provider_failure');
  return new Promise(resolve=>{write=resolve;});
 });
 f.say(1,70,'我们约好周日去花市。');f.say(2,70,'周日还去吗？');
 await f.until(2,'unavailable');f.replay(2);
 f.say(3,70,'周日还去吗？');await until(()=>!!write);
 f.events.get(1).message[0].data.text='这条原话已经改了。';write('我翻到约好去花市。');
 await f.until(3,'unavailable');assert.equal(reads,2);assert.deepEqual(f.sent,[]);
});
