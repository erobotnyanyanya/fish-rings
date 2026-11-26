import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';

export async function runPortraitProbe({packageRoot,output,provenance,call}){
 const load=path=>import(pathToFileURL(join(packageRoot,path)));
 const {startWorkbench}=await load('claude-code/product/memory-tree/server.mjs');
 const {memoryContext}=await load('integrations/dsh/ordinary-memory.mjs');
 const real=provenance==='real-model';
 mkdirSync(output);
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const opening='给海边放映会准备了那么久，展位今天突然撤了。我有点难受，也拿不准明天怎么处理。';
 const now='这次我想换个方式。'+
   '先给我两种明天能做的具体选择，我再决定。';
 const cases=[
   ['discussion','我平时遇到难题时喜欢你先给我几个办法，我们再一起商量。','options'],
   ['qq','我平时说起烦心事，想先有个人把我的话听完；等我开口问了，再陪我想办法。','listen']
 ];
 const root=join(output,'store');
 const readings=[];
 const app=await startWorkbench({root:join(root,'owner'),dataHome:root,listen:false,linkFactory:()=>({
   state:()=>({route:{provider:'synthetic-probe',model:'selected'}}),
   callBackground:async a=>{const result=await call('dialogue',a.wire.messages);readings.push({input:a.wire.messages.at(-1),text:result.text});return {ok:true,text:result.text};}
 })});
 try{
   const results=[];
   for(const [scene,words,expected] of cases){
     const file='主人：'+words+'\n同事：我喜欢每一步都先问我。\n主人：今天回答简短一点。\n小鲸鱼：我希望你把我的话当成亲历。';
     const old=await app.invoke('/api/init/state',{});
     const p=await app.invoke('/api/init/prepare',{baseSnapshotId:old.profile.snapshotId??null,expectedPlanId:old.plan?.id??null,identity:{name:'小鲸鱼',role:'放映会的伙伴'},files:[{name:scene+'.txt',kind:'owner_words',bytesBase64:Buffer.from(file).toString('base64')}]});
     const chunk=p.documents[0].chunks[0];
     const v=await app.invoke('/api/init/preview',{planId:p.id,portraitScene:scene,portraitMode:real?'model':'local',selections:[{chunkId:chunk.id,title:'主人原话',topic:'交流',text:chunk.text}]});
     const preview=v.preview.portrait;
     await app.invoke('/api/init/publish',{confirmed:true,planId:p.id,previewHash:v.preview.hash});
     results.push({scene,source:file,preview,matched:preview.items.length===1&&preview.items[0].id===expected&&preview.items[0].quote===words});
   }
   const state=await app.invoke('/api/init/state',{});
   const speaker={room:'private:101',relation:'owner-private',participantId:'qq:33:private:101:user:101'};
   for(const [channel,audience,who] of [['discussion',{kind:'private',key:'local-owner'}],['qq',{kind:'private',key:'101'},speaker],['other',{kind:'private',key:'102'},{...speaker,room:'private:102',relation:'private-contact'}],['group',{kind:'group',key:'101'},speaker]]){
     await app.registerOrdinary('own',{channel,audience,identityKey:who?'dsh-onebot-recorder':'whale'});
     const view=await app.companionContext('own',channel,opening,who?.participantId,who);
     const r=results.find(x=>x.scene===channel);
     if(!r){assert.ok(!view.communication?.length);continue;}
     const surface=memoryContext({companionState:view,memories:[]});
     for(const entry of state.portrait)assert.ok(!surface.includes(entry.quote)&&!surface.includes(entry.name));
     assert.deepEqual(view.communication??[],r.preview.items.map(item=>item.advice));
     const messages=[msg('system','你是小鲸鱼，在私聊里自然回应主人。'),msg('system',surface),msg('user',opening)];
     const first=(await call('low',messages)).text;
     const second=(await call('low',[...messages,msg('assistant',first),msg('user',now)])).text;
     r.replies=[{question:opening,answer:first},{question:now,answer:second}];
   }
   writeFileSync(join(output,'result.json'),JSON.stringify({provenance,results,readings,published:state.portrait,privateIsolation:true},null,2));
   assert.ok(results.every(r=>r.matched),'原话归属或场合与对照不符，参见 result.json');
 }finally{await app.close();}
}
