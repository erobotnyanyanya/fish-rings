import {createHash} from 'node:crypto';
import {join} from 'node:path';
const sites={
 weibo:{home:'https://weibo.com/',hosts:['weibo.com','www.weibo.com'],routes:/^\/(?:$|mygroups\/?$|ajax\/feed\/|u\/\d+\/?$|\d+\/[a-z\d]+$)/i,cookies:['SUB']},
 taobao:{home:'https://s.taobao.com/search',hosts:['www.taobao.com','s.taobao.com','item.taobao.com'],routes:/^\/(?:$|search\/?$|item\.htm$)/,cookies:['cookie2','_nk_']},
 goofish:{home:'https://www.goofish.com/',hosts:['www.goofish.com'],routes:/^\/(?:$|search\/?$|item\/?$)/,cookies:['cookie2','unb']}
};
function allowed(site,url){
 try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&sites[site].hosts.includes(u.hostname)&&sites[site].routes.test(u.pathname);}
 catch{return false;}
}
export function readRequestAllowed(site,method,url,kind){
 if(!['GET','HEAD'].includes(method))return false;
 if(allowed(site,url))return true;
 const u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password||u.port)return false;
 const cdn=site==='weibo'?/(?:^|\.)(?:sinaimg\.cn|weibocdn\.com)$/:/(?:^|\.)(?:alicdn\.com|tbcdn\.cn)$/;
 if(cdn.test(u.hostname)&&['stylesheet','script','image','font'].includes(kind))return true;
 // Only named read APIs can execute with the marketplace account.
 return site!=='weibo'&&['h5api.m.taobao.com','h5api.m.goofish.com'].includes(u.hostname)&&/^\/h5\/mtop\.(?:taobao\.idle\.mtopsearch\.pc\.search|realtimecommunity\.search\.search|taobao\.detail\.getdetail)\/[\d.]+\/?$/i.test(u.pathname);
}
async function anchors(page){
 return page.locator('a[href]').evaluateAll(as=>as.slice(0,600).map(a=>({url:a.href,quote:(a.innerText||a.getAttribute('aria-label')||'').trim().slice(0,450)})));
}
function matches(rows,site,interest){
 const terms=[...new Intl.Segmenter('zh',{granularity:'word'}).segment(interest)].filter(w=>w.isWordLike).map(w=>w.segment.toLowerCase());
 const seen=new Set(),items=[];
 for(const r of rows){
  if(!allowed(site,r.url)||!terms.some(t=>r.quote.toLowerCase().includes(t)))continue;
  const u=new URL(r.url),id=u.searchParams.get('id');u.search='';u.hash='';if(id&&/^\d+$/.test(id))u.searchParams.set('id',id);
  if(seen.has(u.href))continue;seen.add(u.href);items.push({url:u.href,quote:r.quote});if(items.length===6)break;
 }return items;
}
const key=(owner,site)=>createHash('sha256').update(owner+'|'+site).digest('hex');
export function accountReading(root,launch){
 const grants=new Map(),contexts=new Map(),busy=new Set(),versions=new Map();
 async function browser(k,visible,storageState){
  const start=launch??(async(path,show,state)=>{
   const {chromium}=await import('playwright-core');
   const options={acceptDownloads:false,serviceWorkers:'block',permissions:[]};
   if(show)return chromium.launchPersistentContext(path,{...options,channel:'msedge',headless:false});
   const process=await chromium.launch({channel:'msedge',headless:true});
   try{const ctx=await process.newContext({...options,storageState:state});ctx.once('close',()=>{void process.close().catch(()=>{});});return ctx;}catch(error){await process.close();throw error;}
  });
  return start(join(root,k),visible,storageState);
 }
 async function action({site,owner,op,confirm,interest,guard=async()=>{}}){
  if(!Object.hasOwn(sites,site)||!owner)throw Error('account_scope');
  const k=key(owner,site),conf=sites[site],epoch=versions.get(k)??0;await guard();
  if(op==='stop'){versions.set(k,epoch+1);grants.delete(k);await contexts.get(k)?.close();contexts.delete(k);return {status:'stopped'};}
  if(busy.has(k))throw Error('account_busy');busy.add(k);
  try{
   if(op==='login'){
    if(confirm!==true)throw Error('account_permission');grants.delete(k);await contexts.get(k)?.close();
    const ctx=await browser(k,true);if((versions.get(k)??0)!==epoch){await ctx.close();throw Error('account_permission');}contexts.set(k,ctx);
    const page=ctx.pages()[0]??await ctx.newPage();await page.goto(conf.home,{waitUntil:'domcontentloaded'});return {status:'awaiting_login'};
   }
   if(op==='allow'){
    const ctx=contexts.get(k);if(confirm!==true||!ctx)throw Error('account_permission');
    const valid=(await ctx.cookies(conf.home)).some(c=>conf.cookies.includes(c.name)&&c.value);
    const page=ctx.pages().at(-1),at=new Date().toISOString();
    const snapshot=valid&&page&&allowed(site,page.url())?await anchors(page):[];
    const session=valid?{login:await ctx.storageState(),snapshot,at}:null;
    await ctx.close();if(contexts.get(k)!==ctx)throw Error('account_permission');contexts.delete(k);if(!valid)throw Error('account_login_required');await guard();if((versions.get(k)??0)!==epoch)throw Error('account_permission');grants.set(k,session);return {status:'allowed'};
   }
   if(op!=='read'||!interest||!grants.has(k))throw Error('account_permission');
   const grant=grants.get(k),ctx=await browser(k,false,grant.login);contexts.set(k,ctx);
   try{
    if(!(await ctx.cookies(conf.home)).some(c=>conf.cookies.includes(c.name)&&c.value))throw Error('account_login_required');
    await ctx.routeWebSocket('**/*',route=>route.close());
    await ctx.route('**/*',route=>{const r=route.request();return grants.get(k)===grant&&readRequestAllowed(site,r.method(),r.url(),r.resourceType())?route.continue():route.abort();});
    const page=ctx.pages()[0]??await ctx.newPage();
    const dest=new URL(conf.home);if(site!=='weibo'){if(site==='goofish')dest.pathname='/search';dest.searchParams.set('q',interest);}
    await page.goto(dest.href,{waitUntil:'domcontentloaded',timeout:20000});if(!allowed(site,page.url()))throw Error('account_login_required');
    try{await page.waitForFunction(()=>[...document.querySelectorAll('a[href]')].some(a=>a.innerText?.trim().length>5),{},{timeout:8000});}catch{}
    if(!allowed(site,page.url()))throw Error('account_login_required');
    let items=matches(await anchors(page),site,interest);
    const from=items.length?'live':'consented_snapshot';if(!items.length)items=matches(grant.snapshot,site,interest);
    await guard();if(grants.get(k)!==grant)throw Error('account_permission');
    return {status:items.length?'read':'no_match',interest,items,from,at:from==='live'?new Date().toISOString():grant.at};
   }catch(error){
    await guard();if(grants.get(k)!==grant)throw Error('account_permission');
    const items=matches(grant.snapshot,site,interest);if(!items.length)throw error;
    return {status:'read',interest,items,from:'consented_snapshot',at:grant.at};
   }finally{await ctx.close();if(contexts.get(k)===ctx)contexts.delete(k);}
  }finally{busy.delete(k);}
 }
 return {action,busy:()=>busy.size>0,async close(){grants.clear();await Promise.allSettled([...contexts.values()].map(c=>c.close()));contexts.clear();}};
}
