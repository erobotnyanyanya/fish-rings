import {randomBytes} from 'node:crypto';
import {beginErasure,resumeErasure,erasurePending,libraryLease,completedErasure} from '../../claude-code/product/memory-tree/erasure.mjs';
import {modelBilling} from '../../claude-code/product/memory-tree/model-billing.mjs';
import {libraryRegister} from './libraries.mjs';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {startWorkbench} from '../../claude-code/product/memory-tree/server.mjs';
import {startBridge} from '../dsh-cognition-plugin/index.mjs';
import {embeddedPage} from './page.mjs';
import {attachOrdinary} from '../dsh/ordinary.mjs';
import {registerPanelRoutes} from '../dsh/panel-routes.mjs';

export const name='fish-rings';
export const inject=['connection','llm','agents','sessionProjections','tools'];
export function nativeLink(db,bridge,billing=modelBilling(db)){
 const paid=request=>billing.dispatch(request,r=>bridge.call(r));
 db.exec('CREATE TABLE IF NOT EXISTS dsh_native_route(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const route=()=>{const row=db.prepare('SELECT data FROM dsh_native_route WHERE slot=1').get();return row?JSON.parse(row.data):null;};
 const state=()=>({prepared:true,integration:'dsh-native',route:route()});
 return {state,prepare:state,models:()=>bridge.models(),
  async choose(b){const list=await bridge.models();if(!list.routes.some(x=>x.provider===b.provider&&x.model===b.model))throw Error('link_route_missing');
   if(b.reasoningEffort!==undefined&&(typeof b.reasoningEffort!=='string'||b.reasoningEffort.length>60))throw Error('cognition_invalid');
   const selected={provider:b.provider,model:b.model,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};
   db.prepare('INSERT INTO dsh_native_route VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(selected));return state();
  },
  async lookupBackground({id,receiptKey}){const receipt=await bridge.lookup({attemptId:id,receiptKey});if(receipt?.state==='received')billing.observe(id,receipt.response);return receipt;},
  async callBackground(a,signal){const selected=route();if(!selected||!['high','max'].includes(a.effort))throw Error('link_route_missing');const cancel=()=>bridge.cancel(a.id);signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});try{return await paid({attemptId:a.id,receiptKey:a.receiptKey,...selected,reasoningEffort:a.effort,maxTokens:8192,messages:a.wire.messages,tools:[]});}finally{signal?.removeEventListener('abort',cancel);}},
  async call(a,signal){if(JSON.stringify(route())!==JSON.stringify(a.route))throw Error('link_route_changed');
   signal?.throwIfAborted();const cancel=()=>bridge.cancel(a.id);signal?.addEventListener('abort',cancel,{once:true});
   try{return await paid({attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]});}finally{signal?.removeEventListener('abort',cancel);}
  }
 };
}
export async function activate(ctx,{dataHome=join(homedir(),process.platform==='win32'?'AppData/Local/FishRings':'.local/share/fish-rings'),previewPort}={}){
 // Data is outside the package, so upgrading or disabling the plugin preserves
 // all originals and receipts. No chat directories or provider config are read.
 dataHome=resolve(dataHome);
 const bridge=await startBridge(ctx.llm,{port:0,pairCode:randomBytes(32).toString('hex'),listen:false,timeoutMs:120000,maxOutputTokens:8192});
 const registry=libraryRegister(dataHome);let app,ordinary,dispose,lease,closed=false,switching=false,inflight=0;
 async function openStore(home){
  lease??=libraryLease(home);
  if(lease.home!==home)throw Error('library_stale');
  await resumeErasure(home);
  registry.collectStops(home);
  const stoppedSources=registry.stops();
  const next=await startWorkbench({accountingDb:registry.accountingDb,libraryLease:lease,reminderRegister:registry.reminders,stoppedSources,transfer:registry.transfer,dailyPlan:registry.dailyPlan(home),root:join(home,'owner'),dataHome:home,listen:previewPort!==undefined,port:previewPort??0,linkFactory:db=>nativeLink(db,bridge,modelBilling(registry.accountingDb))});
  try{const recorder=await attachOrdinary(ctx,next,{dataHome:home,stoppedSources});next.setOrdinary(recorder);app=next;ordinary=recorder;}catch(e){await next.close();throw e;}
 }
 async function stopStore(holdLease=false){
  const a=app,o=ordinary;app=null;ordinary=null;
  try{
   // An in-flight schedule check can still need the ordinary session's visibility rules.
   await a?.stopBackground();
  }finally{
   try{await o?.close();}finally{try{await a?.close();}finally{if(!holdLease){lease?.close();lease=null;}}}
  }
 }
 async function erase(b){
  if(b?.confirm!==true||b.keepBackups!==true||b.library!==registry.active())throw Error('erasure_confirmation');
  if(switching||inflight||!app||app.switchBusy()||ordinary.busy())throw Error('library_busy');
  const home=registry.pathFor(b.library);
  const completed=completedErasure(home,b.id,b.previewHash);if(completed)return completed;
  switching=true;
  try{
   const sources=await app.preparePermanent(b);
   if(app.switchBusy()||ordinary.busy())throw Error('library_busy');
   beginErasure(home,b.id,sources,b.previewHash);
   await stopStore(true);
   const result=await resumeErasure(home);
   await openStore(home);
   return result;
  }finally{switching=false;}
 }
 async function switchTo(b){
  if(b?.confirm!==true||b.expected!==registry.active())throw Error('library_stale');
  const old=registry.active(),dest=registry.pathFor(b.target);if(b.target===old)return registry.state();
  if(!existsSync(join(dest,'owner','prototype.json')))throw Error('library_missing');
  if(switching||inflight||app.switchBusy()||ordinary.busy())throw Error('library_busy');
  switching=true;
  try{
   registry.collectStops(registry.pathFor(old));
   await stopStore();
   try{await openStore(dest);registry.select(b.target);}
   catch(e){await stopStore();await openStore(registry.pathFor(old));throw e;}
   return registry.state();
  }finally{switching=false;}
 }
 try{
  // Collect pre-upgrade confirmations from registered local working copies.
  for(const {id} of registry.state().libraries){
   if(id==='original'||existsSync(join(dataHome,'..',id))){const location=registry.pathFor(id);if(erasurePending(location)){const temporaryLease=libraryLease(location);try{await resumeErasure(location);}finally{temporaryLease.close();}}registry.collectStops(location);}
  }
  await openStore(registry.pathFor(registry.active()));
  dispose=registerPanelRoutes(ctx,async(endpoint,payload,signal)=>{
   if(closed)return {ok:false,error:{code:'fish-rings/denied',message:'记忆插件已停用。',details:{}}};
   try{
    signal.throwIfAborted();
    if(JSON.stringify(payload??{}).length>1000000)throw Error('input_limit');
    if(switching||!app)throw Error('library_busy');
    if(payload?.panelToken&&payload.panelToken!==app.panelToken)throw Error('library_stale');
    let value;
    if(endpoint==='page')value={html:embeddedPage(app,payload?.path??'/'),protocol:'fish-rings-panel-v1'};
    else if(endpoint==='invoke'){
     const {path,body}=payload;
     if(path==='/api/library/permanent-delete')value=await erase(body);
     else if(path==='/api/library/switch')value=await switchTo(body);
     else{
      inflight++;
      try{
       if(path==='/api/library/locations')value=registry.state();
       else{value=await app.invoke(path,body);if(path==='/api/library/restore')value={...value,libraryId:registry.record(value)};}
      }finally{inflight--;}
     }
    }
    else throw Error('unknown_route');
    return {ok:true,value};
   }catch(e){return {ok:false,error:{code:'fish-rings/operation_failed',message:app?.publicError(e.message)??'资料库尚未开放。请重新打开插件，它会先接着完成清理。',details:{}}};}
  });
  return {get app(){return app;},erase,bridge,get ordinary(){return ordinary;},async close(){if(closed)return;closed=true;await dispose?.();while(inflight||switching)await new Promise(r=>setTimeout(r,10));await stopStore();registry.close();await bridge.close();}};
 }catch(e){await dispose?.();await stopStore();registry.close();await bridge.close();throw e;}
}
export async function apply(ctx,config){const plugin=await activate(ctx,config);ctx.effect(()=>()=>plugin.close());}
