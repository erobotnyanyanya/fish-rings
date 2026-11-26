import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const name='photo-next-day-acceptance';
export const inject=['llm','attachments'];
const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
async function run(ctx,root){
 const {startBridge}=await import(pathToFileURL(join(root,'package/integrations/dsh-cognition-plugin/index.mjs')));
 const bridge=await startBridge(ctx.llm,{listen:false,pairCode:randomBytes(32).toString('hex'),attachments:ctx.attachments,timeoutMs:110000,maxOutputTokens:6144});
 const {askAboutPhoto,generatePhotoReply}=await import(pathToFileURL(join(root,'photo-reply.mjs')));
 const rows=[];let count=0;
 try{
  const input=JSON.parse(readFileSync(join(root,'input.json'),'utf8'));
  assert.deepEqual(input.cases.map(c=>c.id),['sample-1','sample-2']);
  assert.deepEqual(input.cases[0].messages,input.cases[1].messages);
  for(const {id,messages,sha256,attachment,evidence,followUp,askIntent} of input.cases){
   const png=readFileSync(join(root,id+'.png'));assert.equal(createHash('sha256').update(png).digest('hex'),sha256);
   const last=messages.at(-1),chat=[...messages.slice(0,-1),{...last,content:[...last.content,{type:'image',attachment}]}];
   const calls=[];
   const call=async(kind,wire)=>{
    const images=wire.flatMap(m=>m.content.filter(b=>b.type==='image'));
    assert.deepEqual(images,[{type:'image',attachment}]);assert.equal(wire.at(-1).content.at(-1).type,'image');
    const request=wire.map(m=>({...m,content:m.content.filter(b=>b.type!=='image')}));
    for(let retry=0;;retry++){
     const attemptId=randomUUID();
     const result=await bridge.callWithImage({attemptId,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:retry?'off':'low',maxTokens:6144,messages:request,tools:[]},png);
     const measured={kind,request,result,attemptId};
     if(!result.ok){
      save(join(root,id+'-'+attemptId+'-failed.json'),measured);
      if(!retry&&['incomplete_output','model_timeout'].includes(result.code))continue;
      throw Error(result.code);
     }
     calls.push(measured);count++;save(join(root,id+'-'+calls.length+'.json'),measured);return result;
    }
   };
   const reply=askIntent?await askAboutPhoto(chat,call,attachment):await generatePhotoReply(chat,call,evidence,followUp);
   rows.push({id,messages,reply:reply.text,withheld:!!reply.withheld,photoRelation:reply.photoRelation,calls});
  }
  save(join(root,'answers.json'),rows);
  save(join(root,'model-accepted/low-moved.json'),{ok:true,count,model:'deepseek-flash'});
 }finally{await bridge.close();}
}
export function apply(ctx,{root}){
 const timer=setTimeout(()=>run(ctx,root).catch(e=>save(join(root,'model-accepted/low-error.json'),{error:e.message.slice(0,160)})),600);
 ctx.effect(()=>()=>clearTimeout(timer));
}
