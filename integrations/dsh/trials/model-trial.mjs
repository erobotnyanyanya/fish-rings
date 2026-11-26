import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {LlmAdapter} from '@deepseek-ai/dsh-llm';

export function trialProvider({live,provider,model,fixtures,calls,save,beforeDispatch}){
 // Relay only the DSH adapter's actual text blocks. The isolated host keeps
 // credentials and normalizes the provider call. The worker has no credentials.
 class TrialProvider extends LlmAdapter{
  async listModels(){return [{provider,id:model,name:model}];}
  async *stream(options){
   assert.equal(options.provider,provider);assert.equal(options.model,model);assert.ok(!options.tools?.length);
   const messages=options.messages.map(({role,content})=>({role,content}));
   if(options.system)messages.unshift({role:'system',content:[{type:'text',text:options.system}]});
   const index=calls.length;assert.ok(index<fixtures.length);
   const request={attemptId:randomUUID(),provider,model,reasoningEffort:'low',maxTokens:1024,messages,tools:[]};
   await beforeDispatch?.(request,index);
   const result=live?await new Promise(resolve=>{process.once('message',resolve);process.send(request);}):{ok:true,text:fixtures[index],route:{model,provider}};
   calls.push({request,result});save('call-'+(index+1)+'.json',{origin:live?'model':'fixture',request,result});
   assert.equal(result.ok,true,result.code??result.error);assert.equal(result.route.model,model);
   yield {type:'block-start',index:0,blockType:'text'};
   yield {type:'text-delta',index:0,text:result.text};
   yield {type:'block-end',index:0,block:{type:'text',text:result.text}};
   yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 return new TrialProvider();
}
