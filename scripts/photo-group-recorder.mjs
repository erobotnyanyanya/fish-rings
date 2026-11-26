import assert from 'node:assert/strict';
import {join} from 'node:path';
export const persona='你是小鲸鱼。你爱看照片，也会留意画面里一个让你多看一眼的小东西。和人说话，用你自己的口吻。';
const names={8102:'小汐',8103:'阿远',8104:'小林'};

export async function publishPhotoText(app,text){
 const p=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'摄影伙伴'},files:[{name:'合成照片记录.txt',kind:'reference',bytesBase64:Buffer.from(text).toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
 const chunk=p.documents[0].chunks[0];
 const preview=await app.invoke('/api/init/preview',{planId:p.id,selections:[{chunkId:chunk.id,title:'海港照片',topic:'摄影',text:chunk.text}]});
 await app.invoke('/api/init/publish',{confirmed:true,planId:p.id,previewHash:preview.preview.hash});
}
export async function withPhotoGroup(home,photoText,run,{admitImage}={}){
 const {testHost}=await import('../integrations/dsh/test-host.mjs');
 const {startOneBotLab}=await import('../integrations/dsh/onebot-lab.mjs');
 const {startWorkbench}=await import('../claude-code/product/memory-tree/server.mjs');
 const ctx=await testHost(persona),room='group:7101';
 const app=await startWorkbench({root:join(home,'owner'),dataHome:home,listen:false});
 let lab,mid=0;
 try{
  await publishPhotoText(app,photoText);
  lab=await startOneBotLab(ctx,{dataHome:join(home,'bridge'),channels:new Map([[room,app]]),admitImage});
  async function send([user,text],{png,time}={}){
   const event={post_type:'message',message_type:'group',sub_type:'normal',self_id:900000,user_id:user,group_id:7101,message_id:++mid,time:time??1805472000+mid,message:[...(text?[{type:'text',data:{text}}]:[]),...(png?[{type:'image',data:{file:'base64://'+png.toString('base64')}}]:[])],raw_message:text,sender:{user_id:user,nickname:names[user]}};
   await lab.event(event);assert.deepEqual(lab.failures,[]);
   const r=lab.ordinary.inspect({id:lab.decisions.at(-1).receiptId});
   const jobs=await lab.ordinary.waitEvaluations({sessionId:r.sessionId});
   const turn=jobs.find(j=>j.turnKey.endsWith(':'+r.id)&&j.input.dialogue.some(x=>x.role==='user'&&x.text.includes(text)));
   assert.ok(turn?.sourceId,'turn missing '+text);
   return {...r,capturedSourceId:turn.sourceId};
  }
  return await run(send,app);
 }finally{await lab?.close();await app.close();await ctx.fiber.dispose();}
}
