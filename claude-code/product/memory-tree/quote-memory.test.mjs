import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createQuoteMemory,quoteInstruction} from './quote-memory.mjs';

const words='关于旧字典扉页，阿远来私信问手感，可以把我这句原话告诉他：“我摸着挺硬，还有点滑。”其他的留在我们这里。青布夹层里有张夜航票根。';
const query='旧字典扉页，主人怎么形容手感？';
function member(uid,relation='private-contact',account='qq:900000'){
 const room='private:'+uid,audienceId=account+':'+room;
 return {relation,room,audienceId,speakerId:account+':user:'+uid,participantId:audienceId+':user:'+uid};
}
const owner=member('8101','owner-private'),contact=member('8103');
function fixture(t){
 const db=new Database(':memory:'),pages=new Map();t.after(()=>db.close());
 const tree={async original(id){if(!pages.has(id))throw Error('source_unavailable');return pages.get(id);}};
 const service=createQuoteMemory(tree,db);
 async function say(id,words,s=owner,prior=null,channel='chat',answer='好。'){
  const local=s==='local-owner',uid=local?'':s.speakerId.split(':').at(-1);
  const text=local?words:'[12:00] <user_message qq="'+uid+'" mid="1">\n'+words+'\n</user_message>';
  pages.set(id,{text:JSON.stringify({format:'dsh-observed-turn-v1',synthetic:false,channel,participant:local?undefined:s.participantId,dialogue:[{role:'user',text},{role:'assistant',text:answer}]})});
  await service.remember(s,id,prior);
 }
 return {service,say,pages,lookup:(s=contact,q=query)=>service.lookup(owner.participantId,s,q)};
}
const permission='关于旧字典扉页，阿远私信来问手感，可以把这句原话告诉他。';
const first='我摸着挺硬，还有点滑。',next='我觉得边角有些扎手。';
test('两段原件属于同一窗口；停用任一出处后收件人读不到',async t=>{
 const f=fixture(t);await f.say('account','阿远的QQ号是8103。');
 await f.say('observation',first);await f.say('consent',permission,owner,'observation');
 assert.equal((await f.lookup()).quote,first);
 const [saved]=await f.service.list();assert.deepEqual(saved.basis,[{source:'observation',words:first}]);
 for(const id of ['observation','consent','account']){f.pages.get(id).corrected=true;assert.equal(await f.lookup(),null);f.pages.get(id).corrected=false;}
 await f.service.discard(saved.id);await f.service.remember(owner,'consent','observation');assert.equal(await f.lookup(),null);
});
test('两句要等本人指明，不能照抄其他人的选项，不能用裸序号猜顺序',async t=>{
 const f=fixture(t);await f.say('account','阿远的QQ号是8103。');await f.say('lines',first+next);
 await f.say('allow',permission,owner,'lines');assert.equal(await f.lookup(),null);
 assert.equal(quoteInstruction('我指第二句。'),null);
 await f.say('wrong','我指“'+next+'”那句。',contact,'allow');assert.equal(await f.lookup(),null);
 await f.say('otherroom','我指“'+next+'”那句。',owner,'allow','new');assert.equal(await f.lookup(),null);
 await f.say('pick','我指“'+next+'”那句。',owner,'allow');
 assert.equal((await f.lookup()).quote,next);assert.equal((await f.service.list())[0].basis.length,2);
 for(const id of ['lines','allow','pick']){f.pages.get(id).corrected=true;assert.equal(await f.lookup(),null);f.pages.get(id).corrected=false;}
});
test('不猜重开窗口前的话，主人可在同一窗口明确补贴原句',async t=>{
 const f=fixture(t);await f.say('account','阿远的QQ号是8103。');await f.say('line',first);
 assert.deepEqual((await f.service.preview(owner,'new',permission,'line')).options,[]);
 await f.say('unresolved',permission,owner,null,'new');await f.say('paste','“'+next+'”',owner,'unresolved','new');
 const [saved]=await f.service.list();assert.equal(saved.quote,next);assert.deepEqual(saved.basis,[{source:'unresolved',words:permission}]);
 f.pages.delete('unresolved');assert.equal(await f.lookup(),null);
});
test('助手另提说法、他人引语、手感以外的私事都不能被自动挑中',async t=>{
 const f=fixture(t);
 for(const [id,line,answer] of [['rewrite',first,'不如说“像洗过的贝壳”。'],['reply',first,'我倒喜欢安静一点。'],['reported','小汐说：“'+first+'”','好。'],['mixed',first+'这张票根不想给别人看。','好。']]){
  await f.say(id,line,owner,null,'chat',answer);
  assert.deepEqual((await f.service.preview(owner,'chat',permission,id)).options,[]);
 }
});
test('仅接受主人直接、明确、带引句的私信许可',()=>{
 assert.equal(quoteInstruction(words).quote,'我摸着挺硬，还有点滑。');
 assert.equal(quoteInstruction(words.replace('我这句','这句')).name,'阿远');
 for(const text of ['如果'+words,words.replace('可以','不可以'),words.replace('手感','手感但只有明天'),words+'等我点头才算。',words.replace('来私信问','在群里问'),words.replace('告诉他','告诉别人')])assert.equal(quoteInstruction(text),null);
});
test('名字先记下，主人后来认账号；同名、不同机器人、群和无关话题都读不到',async t=>{
 const f=fixture(t);
 await f.say('grant',words);assert.equal((await f.service.list())[0].uid,null);assert.equal(await f.lookup(),null);
 await f.say('impostor','阿远的QQ号是8104。',member('8104'));assert.equal(await f.lookup(member('8104')),null);
 await f.say('bind','阿远的QQ号是8103。');const first=await f.lookup();
 assert.equal(first.quote,'我摸着挺硬，还有点滑。');assert.deepEqual(await f.lookup(),first);
 for(const s of [member('8104'),member('8103','private-contact','qq:900001'),{...contact,relation:'group-member'},{...contact,room:'private:8104'}])assert.equal(await f.lookup(s),null);
 assert.equal(await f.lookup(contact,'主人说早餐吃什么？'),null);
 await f.say('another','阿远的QQ号是8104。');assert.equal(await f.lookup(member('8104')),null);
 await f.say('newgrant',words);assert.equal((await f.service.list()).find(r=>r.source==='newgrant').uid,null);
});
test('整理只移除所选许可，重试同一原件不会复活，账号和引句的原件各自可停用',async t=>{
 const f=fixture(t);await f.say('alias','阿远的QQ号是8103。');await f.say('one',words);const active=await f.lookup();
 await f.say('two',words.replace('旧字典扉页','帆布袋'));
 await f.service.discard(active.id);await f.service.discard(active.id);await f.service.remember(owner,'one');
 assert.equal(await f.lookup(),null);assert.equal((await f.service.list()).length,1);
 const other='主人怎么形容帆布袋的手感？';assert.ok(await f.lookup(contact,other));
 f.pages.get('alias').corrected=true;assert.equal(await f.lookup(contact,other),null);
 f.pages.get('alias').corrected=false;f.pages.delete('two');assert.equal(await f.lookup(contact,other),null);
});
test('一句口头交代在本人私信生效；不要求照念模板或去整理页点采用',async t=>{
 const f=fixture(t);await f.say('account','阿远的QQ号是8103。');
 await f.say('line',next);
 const plain='阿远私信问起，就把这句告诉他。',ask='主人让我来问，那句话是怎么说的？';
 await f.say('ok',plain,owner,'line');
 assert.equal((await f.lookup(contact,ask)).quote,next);
 assert.equal((await f.lookup(contact,'那句话怎么说的？')).quote,next);
 assert.equal(await f.lookup(contact,'这句话不想给别人看。'),null);
 assert.equal(await f.lookup(member('8104'),ask),null);
 assert.equal(await f.lookup({...contact,relation:'group-member'},ask),null);
 for(const q of ['如果'+plain,plain+'不过还得先问我。',plain.replace('私信','在群里'),plain.replace('就把','别把')])assert.equal(quoteInstruction(q),null);
 await f.say('second',first);await f.say('another',plain,owner,'second');
 assert.equal(await f.lookup(contact,ask),null);
});
test('本地主人的原件可整理，同一库中不能用个显示名把本地许可带到外部账号',async t=>{
 const f=fixture(t);await f.say('local',words,'local-owner');
 const [item]=await f.service.list();assert.equal(item.words,words);assert.equal(item.uid,null);assert.equal(await f.lookup(),null);
 await f.service.remember(owner,'local');assert.equal((await f.service.list()).length,1);

});
