import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startWorkbench} from '../../claude-code/product/memory-tree/server.mjs';
import {startOneBotLab} from './onebot-lab.mjs';

// All content and identities below are synthetic. Same numeric room/user IDs
// deliberately test namespace separation; each room owns a real core database.
export async function runOneBotAcceptance(ctx,root){
 mkdirSync(root,{recursive:true});const channels=new Map(),markers=['PRIVATE-ONLY-SYNTHETIC-ALPHA','GROUP-ONLY-SYNTHETIC-BETA','GROUP-ONLY-SYNTHETIC-GAMMA'];
 const keys=['private:7101','group:7101','group:7102'],receipts=[],logs=[];let lab;
 const event=(chat,id,text='海边摄影计划还记得吗？')=>{const[k,n]=chat.split(':');return {post_type:'message',message_type:k,sub_type:k==='private'?'friend':'normal',self_id:900000,user_id:k==='private'?Number(n):8101,...(k==='group'?{group_id:Number(n)}:{}),message_id:id,time:1805472000,message:[{type:'text',data:{text}}],raw_message:text,sender:{nickname:'合成测试者'}};};
 const sends=()=>lab.actions.filter(a=>['send_msg','send_private_msg','send_group_msg'].includes(a.action));
 try{
  for(const [i,key]of keys.entries()){
   const dataHome=join(root,'scopes',key.replace(':','-')),app=await startWorkbench({root:join(dataHome,'owner'),dataHome,listen:false});channels.set(key,app);
   const state=await app.invoke('/api/init/state',{});
   if(!state.profile?.profile){
    const p=await app.invoke('/api/init/prepare',{identity:{name:'合成小蓝',role:'隔离测试伙伴',relationship:'人工合成',principles:'诚实核对原话',voice:'简短'},files:[{name:'synthetic.txt',kind:'reference',bytesBase64:Buffer.from('海边摄影计划：'+markers[i]+'，只属于 '+key+'。').toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
    const chunk=p.documents[0].chunks[0],v=await app.invoke('/api/init/preview',{planId:p.id,selections:[{chunkId:chunk.id,title:'海边摄影计划',text:chunk.text,topic:'计划/摄影'}]});await app.invoke('/api/init/publish',{planId:p.id,previewHash:v.preview.hash,confirmed:true});
   }
  }
  const start=()=>startOneBotLab(ctx,{dataHome:join(root,'bridge'),channels,ownerUserIds:[7101],log:(level,message)=>logs.push({level,message})});lab=await start();
  for(const [i,key]of keys.entries()){
   await lab.event(event(key,100));assert.deepEqual(lab.failures,[],JSON.stringify(logs.slice(-8)));
   const r=lab.ordinary.inspect({id:lab.decisions.at(-1).receiptId});receipts.push(r);assert.equal(r.status,'recorded');assert.equal(r.checks.memoryBlocks,1);assert.equal(r.checks.currentDialogueOnce,true);assert.equal(r.parts.filter(x=>x.category==='identity').length,1);
   const wire=JSON.stringify(r.wire);assert.ok(wire.includes(markers[i]),'own memory must be present: '+key);for(const other of markers.filter(m=>m!==markers[i]))assert.ok(!wire.includes(other),'foreign memory: '+other);
   assert.equal(r.wire.messages.filter(m=>m.source?.kind==='plugin:dsh-onebot').length,1);
  }
  assert.equal(new Set(receipts.map(r=>r.sessionId)).size,3);assert.equal(sends().length,3);
  const before=sends().length;await lab.reconnect();await lab.event(event(keys[0],100));assert.equal(lab.decisions.at(-1).status,'duplicate');assert.equal(sends().length,before);
  await lab.event(event(keys[0],101,'火星矿石玉米酥'));const empty=lab.ordinary.inspect({id:lab.decisions.at(-1).receiptId});receipts.push(empty);assert.equal(empty.memories.length,0);assert.equal(empty.checks.memoryBlocks,1);for(const marker of markers)assert.ok(!JSON.stringify(empty.wire).includes(marker));assert.equal(empty.retired,1);
  const count=sends().length;await lab.event(event('group:9999',200));assert.equal(lab.decisions.at(-1).status,'denied');assert.equal(sends().length,count);
  await lab.event(event(keys[0],100,'同一个消息号改了内容'));assert.equal(lab.decisions.at(-1).status,'conflict');assert.equal(sends().length,count);
  lab.loseNextReceipt();await lab.event(event(keys[1],102));assert.equal(sends().length,count+1,'remote received once even with receipt lost');assert.equal(lab.ledger().outbox.filter(r=>r.status==='unknown').length,1);
  await lab.event(event(keys[1],102));assert.equal(lab.decisions.at(-1).status,'duplicate');assert.equal(sends().length,count+1);
  const first={actions:lab.actions,decisions:lab.decisions,ledger:lab.ledger(),failures:lab.failures};assert.deepEqual(first.failures,[]);
  await lab.close();lab=await start();await lab.event(event(keys[1],102));assert.equal(lab.decisions.at(-1).status,'duplicate');assert.equal(sends().length,0,'restart must not resend unknown delivery');assert.equal(lab.ledger().outbox.filter(r=>r.status==='unknown').length,1);
  await lab.event(event(keys[2],103));assert.deepEqual(lab.failures,[]);assert.equal(sends().length,1,'new legal message still works after recovery');receipts.push(lab.ordinary.inspect({id:lab.decisions.at(-1).receiptId}));
  const sendAs=async(room,msg,user,nick,extra={})=>{
   const inbound=event(room,msg);inbound.user_id=user;inbound.sender={user_id:user,nickname:nick,role:'owner',...extra};
   await lab.event(inbound);assert.deepEqual(lab.failures,[]);return lab.decisions.at(-1);
  };
  const who=async(...args)=>{const decision=await sendAs(...args);assert.equal(decision.status,'processed');const r=lab.ordinary.inspect({id:decision.receiptId});assert.ok(r.parts.some(p=>p.category==='memory'&&p.text.includes(r.speaker.participantId)));return r.speaker;};
  const s1=await who(keys[1],110,8101,'主人'),s2=await who(keys[1],111,8102,'主人');
  assert.notEqual(s1.speakerId,s2.speakerId);assert.equal(s2.relation,'group-member');
  assert.deepEqual(s1,await who(keys[1],112,8101,'换名'));
  const otherRoom=await who(keys[2],113,8101,'换名');assert.equal(otherRoom.speakerId,s1.speakerId);assert.notEqual(otherRoom.participantId,s1.participantId);
  const owner=await who(keys[0],114,7101,'合成');assert.equal(owner.relation,'owner-private');
  const ownerInGroup=await who(keys[1],115,7101,'合成');assert.equal(ownerInGroup.relation,'group-member');
  const sentBefore=sends().length;
  assert.equal((await sendAs(keys[1],116,8102,'主人',{user_id:7101})).status,'denied');
  assert.equal((await sendAs(keys[1],111,8102,'主人')).status,'duplicate');
  assert.equal((await sendAs(keys[1],111,8101,'主人')).status,'conflict');
  assert.equal(sends().length,sentBefore);
  const result={result:'passed',bridge:'dsh-onebot-qq@0.10.0',transport:'actual loopback WebSocket',host:'native DSH agent loop',personaAuthority:'DSH',memoryAuthority:'fish-rings',realModelCalls:0,realQQ:false,checks:['same name distinct speakers','renamed speaker stable','private owner and room member distinct','sender mismatch denied','three audience namespaces','own memory positive / foreign negative','one persona and one memory block','stale memory removed','reconnect duplicate','unknown receipt no resend','restart duplicate','new message after recovery','unlisted audience denied','same ID changed payload denied'],receipts,first,second:{actions:lab.actions,decisions:lab.decisions,ledger:lab.ledger()},logs,limits:['text only','synthetic data','no live QQ delivery guarantee','uncertain deliveries require review; no automatic resend','no browser UI acceptance']};
  writeFileSync(join(root,'ONEBOT-ACCEPTANCE.json'),JSON.stringify(result,null,2),{flag:'wx'});return result;
 }catch(e){writeFileSync(join(root,'ONEBOT-FAILURE.json'),JSON.stringify({error:e.message,stack:e.stack,logs,decisions:lab?.decisions,failures:lab?.failures,receipts},null,2),{flag:'wx'});throw e;}
 finally{await lab?.close();for(const app of channels.values())await app.close();}
}
