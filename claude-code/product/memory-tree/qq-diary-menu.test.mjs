import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {diaryCardQuestion,privateDiaryMenu} from './qq-diary-menu.mjs';

test('a diary card follows the actual owner reply to the exact delivered menu',async t=>{
  const db=new Database(':memory:');t.after(()=>db.close());
  const options=['左表为什么慢？','右表为什么快？'].map((question,i)=>({pageId:'p'+i,sourceId:'s'+i,question}));
  let accepted;
  const menu=privateDiaryMenu(db,{cardOptions:async()=>options},{
    journalCardReceipt:async()=>null,adoptJournalPage:async input=>{accepted=input;return input.option;}
  });
  const scope='owner-scope',channel='private-session',guard=async()=>true;
  const invitation=await menu.list(channel,scope,guard);
  const row={time:Date.now(),isSelf:true,plain:invitation.日记清单};
  const reply={isSelf:false,isOwner:true,userId:'12345',messageId:'31',plain:'把第二条做成活动卡',time:row.time+1};
  let rows=[row,reply];
  const origin={scope,current:guard,readDiaryReceipts:async()=>({owner:'12345',rows})};
  assert.equal((await menu.adopt(channel,origin,guard)).sourceId,'s1');
  assert.equal(accepted.number,2);
  assert.equal(accepted.selectionId,'31');
  for(const badRows of [[row,{...reply,isOwner:false}],[{...row,plain:'别的清单'},reply],[row,{...reply,plain:'好呀'}],[row,{...row,plain:'别的事'},reply]]){
    rows=badRows;accepted=null;await assert.rejects(menu.adopt(channel,origin,guard));assert.equal(accepted,null);
  }
  await assert.rejects(menu.adopt('elsewhere',origin,guard));
  assert.equal(diaryCardQuestion({wish:'想自己留着',body:'今后呢？'}),null);
});