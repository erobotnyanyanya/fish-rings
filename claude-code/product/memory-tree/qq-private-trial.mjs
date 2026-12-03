import {readPublicPage,publicURL} from './public-reader.mjs';
import {recordExploration} from '../companion-state/activities.mjs';

// A grant belongs to the current owner binding. Its worksheet stays in the
// workbench alongside other pending work, outside the memory publication tree.
export function createPrivateTrial(db,reader=readPublicPage){
 db.exec('CREATE TABLE IF NOT EXISTS qq_private_trials(id TEXT PRIMARY KEY,binding TEXT NOT NULL,data TEXT NOT NULL)');
 const get=id=>{
  const row=db.prepare('SELECT data FROM qq_private_trials WHERE id=?').get(id);
  return row?JSON.parse(row.data):null;
 };
 const latest=binding=>db.prepare('SELECT id FROM qq_private_trials WHERE binding=? ORDER BY rowid DESC LIMIT 1').get(binding)?.id;
 const save=t=>db.prepare('UPDATE qq_private_trials SET data=? WHERE id=?').run(JSON.stringify(t),t.id);
 const busy=new Set();
 function grant(binding,id,choices){
  if(typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw Error('trial_id');
  if(!Array.isArray(choices)||!choices.length||choices.length>6)throw Error('trial_choices');
  const urls=[...new Set(choices.map(u=>publicURL(u).href))];
  const prior=get(id);
  if(prior){
   if(prior.binding!==binding||JSON.stringify(prior.choices)!==JSON.stringify(urls))throw Error('trial_scope');
   return prior;
  }
  const previous=latest(binding),last=previous&&get(previous);
  if(last&&!last.card){
   if(JSON.stringify(last.choices)===JSON.stringify(urls))return last;
   throw Error('trial_pending');
  }
  const t={id,binding,choices:urls,openedAt:Date.now(),page:null,card:null};
  db.prepare('INSERT INTO qq_private_trials VALUES(?,?,?)').run(t.id,binding,JSON.stringify(t));return t;
 }
 async function act(binding,input,guard,signal){
  await guard();signal.throwIfAborted();
  const id=latest(binding),t=id&&get(id);
  if(input.action==='trial')return t?{id:t.id,choices:t.choices,page:t.page,card:t.card}:{available:false};
  if(!t||input.id!==id)throw Error('trial_scope');
  if(busy.has(id))throw Error('trial_busy');
  busy.add(id);
  try{
   if(input.action==='trial-read'){
    const url=publicURL(input.url).href;
    if(!t.choices.includes(url))throw Error('trial_url');
    if(t.page){if(t.page.requested!==url)throw Error('trial_read_used');return t.page;}
    const p=await reader(url,{signal,allowedOrigins:[new URL(url).origin]});
    if(!p.text?.trim())throw Error('trial_empty');
    t.page={requested:url,url:p.url,title:p.title,text:p.text.slice(0,6000),retrievedAt:p.retrievedAt};
   }else if(input.action==='trial-card'){
    if(t.card)return t.card;
    const {question,quote,note}=input;
    if(!t.page||typeof quote!=='string'||quote.trim().length<4||quote.length>360||!t.page.text.includes(quote))throw Error('trial_quote');
    if([question,note].some(s=>typeof s!=='string'||!s.trim()||s.length>400))throw Error('trial_card');
    const card=await recordExploration({request:{interest:{title:t.page.title},plan:{title:t.page.title,question},sources:[{url:t.page.url,quote,retrievedAt:t.page.retrievedAt}]},signal});
    t.card={...card,observation:note,completedAt:Date.now()};
   }else throw Error('trial_action');
   await guard();signal.throwIfAborted();
   if(latest(binding)!==id)throw Error('trial_scope');
   save(t);return input.action==='trial-read'?t.page:t.card;
  }finally{busy.delete(id);}
 }
 return {grant,act};
}
