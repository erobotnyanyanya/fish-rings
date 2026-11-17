import {randomBytes} from 'node:crypto';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {startWorkbench} from '../../claude-code/product/memory-tree/server.mjs';
import {startBridge} from '../dsh-cognition-plugin/index.mjs';
import {embeddedPage} from './page.mjs';
import {attachOrdinary} from '../dsh/ordinary.mjs';

export const name='fish-rings';
export const inject=['connection','llm','agents','sessionProjections'];
export function nativeLink(db,bridge){
 db.exec('CREATE TABLE IF NOT EXISTS dsh_native_route(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL)');
 const route=()=>{const row=db.prepare('SELECT data FROM dsh_native_route WHERE slot=1').get();return row?JSON.parse(row.data):null;};
 const state=()=>({prepared:true,integration:'dsh-native',route:route()});
 return {state,prepare:state,models:()=>bridge.models(),
  async choose(b){const list=await bridge.models();if(!list.routes.some(x=>x.provider===b.provider&&x.model===b.model))throw Error('link_route_missing');
   if(b.reasoningEffort!==undefined&&(typeof b.reasoningEffort!=='string'||b.reasoningEffort.length>60))throw Error('cognition_invalid');
   const selected={provider:b.provider,model:b.model,...(b.reasoningEffort?{reasoningEffort:b.reasoningEffort}:{})};
   db.prepare('INSERT INTO dsh_native_route VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(JSON.stringify(selected));return state();
  },
  async call(a,signal){if(JSON.stringify(route())!==JSON.stringify(a.route))throw Error('link_route_changed');
   signal?.throwIfAborted();const cancel=()=>bridge.cancel(a.id);signal?.addEventListener('abort',cancel,{once:true});
   try{return await bridge.call({attemptId:a.id,...a.route,maxTokens:1024,messages:a.wire.messages,tools:[]});}finally{signal?.removeEventListener('abort',cancel);}
  }
 };
}
export async function activate(ctx,{dataHome=join(homedir(),process.platform==='win32'?'AppData/Local/FishRings':'.local/share/fish-rings'),previewPort}={}){
 // Data is outside the package, so upgrading or disabling the plugin preserves
 // all originals and receipts. No chat directories or provider config are read.
 dataHome=resolve(dataHome);
 const bridge=await startBridge(ctx.llm,{port:0,pairCode:randomBytes(32).toString('hex'),listen:false});
 let app,ordinary,dispose,closed=false;
 try{
  app=await startWorkbench({root:join(dataHome,'owner'),dataHome,listen:previewPort!==undefined,port:previewPort??0,linkFactory:db=>nativeLink(db,bridge)});
  ordinary=await attachOrdinary(ctx,app,{dataHome});app.setOrdinary(ordinary);
  dispose=ctx.connection.rpc.intercept('/api',endpoint=>endpoint.startsWith('fish-rings/'),async(endpoint,payload,signal,peer)=>{
   endpoint=endpoint.slice('fish-rings/'.length);
   if(closed||peer?.principal?.kind!=='owner')return {ok:false,error:{code:'fish-rings/denied',message:'仅资料主人可打开记忆插件。',details:{}}};
   try{
    signal.throwIfAborted();
    if(JSON.stringify(payload??{}).length>1000000)throw Error('input_limit');
    let value;
    if(endpoint==='page')value={html:embeddedPage(app,payload?.path??'/'),protocol:'fish-rings-panel-v1'};
    else if(endpoint==='invoke')value=await app.invoke(payload?.path,payload?.body);
    else throw Error('unknown_route');
    return {ok:true,value};
   }catch{return {ok:false,error:{code:'fish-rings/operation_failed',message:'操作没有完成。原话和旧记录保留，请刷新后重试。',details:{}}};}
  });
  return {app,bridge,ordinary,async close(){if(closed)return;closed=true;await dispose?.();await ordinary.close();await app.close();await bridge.close();}};
 }catch(e){await dispose?.();await ordinary?.close();await app?.close();await bridge.close();throw e;}
}
export async function apply(ctx,config){const plugin=await activate(ctx,config);ctx.effect(()=>()=>plugin.close());}
