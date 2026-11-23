import {randomUUID} from 'node:crypto';
import {calendarDay,dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {instructions,parseAppraisal,quoteOptions} from '../../../dist/plugin/claude-code/product/companion-state/journal-appraisal.js';

export function privateJournal(db,{binding,available,turn,mood,model,routeReady,clock=Date.now}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS journal_settings(scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL, epoch TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS journal_turns(id TEXT PRIMARY KEY,scope TEXT NOT NULL,source TEXT NOT NULL,prior TEXT,opened TEXT,at INTEGER NOT NULL,data TEXT NOT NULL,read_at INTEGER,offered_to TEXT);
    CREATE INDEX IF NOT EXISTS journal_opened ON journal_turns(opened);
    CREATE INDEX IF NOT EXISTS journal_by_scope ON journal_turns(scope,at DESC);
    CREATE TABLE IF NOT EXISTS journal_queue(id TEXT PRIMARY KEY,scope TEXT NOT NULL,channel TEXT NOT NULL,epoch TEXT NOT NULL,at INTEGER NOT NULL,retry INTEGER NOT NULL DEFAULT 0);
  `);
  const tokens=new Map(), inFlight=new Map();
  const setting=s=>db.prepare('SELECT * FROM journal_settings WHERE scope=?').get(s);
  const row=id=>db.prepare('SELECT * FROM journal_turns WHERE id=?').get(id);
  const last=s=>db.prepare('SELECT * FROM journal_turns WHERE scope=? ORDER BY at DESC,rowid DESC LIMIT 1').get(s);
  async function scope(c){
    const b=await binding(c);
    if(!b||b.audience?.kind!=='private'||b.audience.key!=='local-owner'||!b.hash)return null;
    return JSON.stringify([c,b.hash]);
  }
  // Re-check the actual source and all inputs that contributed to this derived state.
  async function valid(r,s){
    const pending=[r],seen=new Set();
    while(pending.length){
      const v=pending.pop();
      if(!v||v.scope!==s)return false;
      if(seen.has(v.id))continue;
      seen.add(v.id);
      if(!await available(v.source))return false;
      for(const id of [v.prior,v.opened])if(id)pending.push(row(id));
    }
    return true;
  }
  // A quiet day carries no new observation. Only follow the validated prior
  // chain, never an older branch disconnected after a source was withdrawn.
  function recentDays(previous, now){
    const seenDays=new Set([dayLabel(calendarDay(now))]), days=[];
    const seenRows=new Set();
    for(let r=previous;r && days.length<5 && !seenRows.has(r.id);r=r.prior?row(r.prior):null){
      seenRows.add(r.id);
      const day=dayLabel(calendarDay(r.at));
      if(seenDays.has(day))continue;
      seenDays.add(day);
      const item=JSON.parse(r.data);
      days.push({at:new Date(r.at).toISOString(),phase:item.phase,feeling:item.feelingNow,continuity:item.continuity??null});
    }
    return days.reverse();
  }
  function moodHistory(previous, now, currentSource){
    const days=new Map(), sources=new Set([currentSource]);
    const cutoff=now-35*86400000;
    for(let r=previous;r&&r.at>=cutoff;r=r.prior?row(r.prior):null){
      if(sources.has(r.source))continue;
      sources.add(r.source);
      const day=dayLabel(calendarDay(r.at));
      const recent=days.get(day)??[];
      const observations=(JSON.parse(r.data).observations??[]).filter(o=>!recent.some(item=>item.kind===o.kind));
      if(observations.length)days.set(day,[...recent,...observations]);
    }
    return [...days].reverse().map(([day,observations])=>({day,observations}));
  }
  async function contactTurns(previous,job,input,c){
    const current={id:job.id,at:new Date(job.at).toISOString(),dialogue:input.dialogue};
    if(!previous)return [current];
    let earlier;
    try{earlier=await turn(previous.id);}catch(error){
      if(error.message==='evaluation_missing')return [current];
      throw error;
    }
    if(earlier?.channel!==c||earlier.source!==previous.source||!Array.isArray(earlier.dialogue))return [current];
    return [current,{id:previous.id,at:new Date(previous.at).toISOString(),dialogue:earlier.dialogue}];
  }
  async function configure(c,enabled){
    const s=await scope(c);
    if(!s||typeof enabled!=='boolean')throw Error('journal_scope');
    if(enabled&&!routeReady())throw Error('link_route_missing');
    if(Boolean(setting(s)?.enabled)!==enabled){
      db.prepare('INSERT OR REPLACE INTO journal_settings VALUES(?,?,?)').run(s,Number(enabled),randomUUID());
      db.prepare('DELETE FROM journal_queue WHERE scope=?').run(s);
    }
    return {enabled};
  }
  async function enqueue(c,id){
    const s=await scope(c),cfg=s&&setting(s);
    if(!cfg?.enabled||row(id))return false;
    db.prepare('INSERT OR IGNORE INTO journal_queue(id,scope,channel,epoch,at) VALUES(?,?,?,?,?)').run(id,s,c,cfg.epoch,clock());
    return true;
  }
  async function assess(c,retry=false){
    const s=await scope(c);
    if(!s||!setting(s)?.enabled)return;
    if(inFlight.has(s))return inFlight.get(s);
    const processing=(async()=>{
      for(;;){
        const job=db.prepare('SELECT * FROM journal_queue WHERE scope=? ORDER BY at,rowid LIMIT 1').get(s);
        if(!job||job.retry&&!retry)return;
        retry=false;
        const input=await turn(job.id);
        if(input?.pending)return;
        const forget=()=>db.prepare('DELETE FROM journal_queue WHERE id=?').run(job.id);
        if(!input||input.channel!==c||row(job.id)||!await available(input.source)){forget();continue;}
        const before=last(s),previous=before&&await valid(before,s)?before:null;
        const older=db.prepare("SELECT p.* FROM journal_turns p WHERE p.scope=? AND p.read_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM journal_turns n WHERE n.opened=p.id AND json_extract(n.data,'$.notice.decision') IN ('知道了就好','想聊聊')) ORDER BY p.read_at,p.rowid").all(s);
        let opened=null;
        for(const candidate of older){if(await valid(candidate,s)){opened=candidate;break;}}
        const prior=previous&&JSON.parse(previous.data);
        const ownerWords=input.dialogue.filter(m=>m.role==='user').map(m=>m.text);
        const turns=await contactTurns(previous,job,input,c);
        const moodDay=dayLabel(calendarDay(job.at)), history=moodHistory(previous,job.at,input.source);
        const context={ownerQuotes:quoteOptions(ownerWords),previousDialogue:turns[1]?.dialogue.slice(-2).map(({role,text})=>({role,text:text.slice(0,400)}))??[],
          contactTurns:turns,moodDay,moodHistory:history,previousLongMood:prior?.longMood?.state??null,
          currentMood:await mood(c),previousPhase:prior?.phase??'平常',
          previousFeeling:prior?.feelingNow??null,previousPage:prior?.page?.body??null,previousOwnerQuote:prior?.page?.quote??null,
          hoursSincePrevious:previous?Math.max(0,Math.round((job.at-previous.at)/360000)/10):null,
          previousContinuity:prior?.continuity??null,recentDays:recentDays(previous,job.at),
          openedPage:opened?JSON.parse(opened.data).page:null,
        };
        const current=async()=>await scope(c)===s&&setting(s)?.epoch===job.epoch&&!!setting(s)?.enabled&&await available(input.source)&&(!previous||await valid(previous,s))&&(!opened||await valid(opened,s));
        if(!await current()){forget();continue;}
        // Leave room for the bridge envelope even when both turns are long.
        let contextText=JSON.stringify(context);
        while(history.length&&contextText.length>56000){
          history.shift();
          contextText=JSON.stringify(context);
        }
        const messages=[{role:'system',content:[{type:'text',text:instructions}]},{role:'user',content:[{type:'text',text:contextText}]}];
        db.prepare('UPDATE journal_queue SET retry=1 WHERE id=?').run(job.id);
        const result=parseAppraisal(await model(messages,job.id),!!opened,
          ownerWords, turns, moodDay, history, prior?.longMood??null);
        if(!await current()){forget();continue;}
        db.transaction(()=>{
          if(last(s)?.id!==before?.id||row(job.id))throw Error('journal_stale');
          db.prepare('INSERT INTO journal_turns(id,scope,source,prior,opened,at,data) VALUES(?,?,?,?,?,?,?)').run(job.id,s,input.source,previous?.id??null,opened?.id??null,Math.max(job.at,before?.at??0),JSON.stringify(result));
          forget();
        })();
      }
    })();
    inFlight.set(s,processing);
    try{await processing;}finally{inFlight.delete(s);}
  }

  async function list(c,beforeId){
    const s=await scope(c);
    if(!s)return {available:false,items:[]};
    const boundary=beforeId&&db.prepare('SELECT rowid AS n FROM journal_turns WHERE id=? AND scope=?').get(beforeId,s);
    const rows=db.prepare("SELECT * FROM journal_turns WHERE scope=? AND rowid<? AND json_type(data,'$.page')='object' ORDER BY rowid DESC LIMIT 21").all(s,boundary?.n??Number.MAX_SAFE_INTEGER);
    const items=[];
    for(const r of rows.slice(0,20)){
      if(!await valid(r,s))continue;
      const {feeling,wish}=JSON.parse(r.data).page;
      items.push({id:r.id,at:r.at,feeling,wish,read:r.read_at!==null});
    }
    if(await scope(c)!==s)throw Error('journal_scope');
    const mood=await expression(c);
    return {available:true,feelingNow:mood?.effect,phase:mood?.phase,contact:mood?.contact??null,longMood:mood?.longMood??null,enabled:!!setting(s)?.enabled,routeReady:routeReady(),pending:db.prepare('SELECT count(*) AS n FROM journal_queue WHERE scope=?').get(s).n,items,next:rows.length>20?rows[19].id:null};
  }
  async function page(c,id,confirmed){
    const s=await scope(c),r=row(id);
    if(!s||!r||!await valid(r,s)||await scope(c)!==s)throw Error('journal_scope');
    const p=JSON.parse(r.data).page;
    if(!p)throw Error('journal_scope');
    if(p.wish!=='愿意分享'&&confirmed!==true)return {warning:true,wish:p.wish};
    for(const [key,t] of tokens)if(t.until<=clock())tokens.delete(key);
    if(tokens.size>=256)tokens.delete(tokens.keys().next().value);
    const ticket=randomUUID();
    tokens.set(ticket,{id,s,until:clock()+300000});
    return {body:p.body,quote:p.quote??null,ticket};
  }
  async function shown(c,id,ticket){
    const s=await scope(c),t=tokens.get(ticket),r=row(id);
    if(!s||!t||t.s!==s||t.id!==id||t.until<=clock()||!r||!await valid(r,s)||await scope(c)!==s)throw Error('journal_scope');
    db.prepare('UPDATE journal_turns SET read_at=COALESCE(read_at,?) WHERE id=? AND scope=?').run(clock(),id,s);
    return {read:true};
  }
  async function expression(c,opportunity,preview=false){
    const s=await scope(c),cfg=s&&setting(s);
    if(!cfg?.enabled)return null;
    const latest=last(s);
    if(!latest||!await valid(latest,s)||await scope(c)!==s||setting(s)?.epoch!==cfg.epoch)return null;
    const result=JSON.parse(latest.data);
    let words=null,proposalId=null;
    if(opportunity){
      const proposal=db.prepare("SELECT * FROM journal_turns WHERE scope=? AND json_extract(data,'$.notice.decision')='想聊聊' AND (offered_to IS NULL OR offered_to=?) ORDER BY rowid DESC LIMIT 1").get(s,opportunity);
      if(proposal&&await valid(proposal,s)&&await scope(c)===s&&setting(s)?.epoch===cfg.epoch){
        if(preview||claim(proposal.id,opportunity)){words=JSON.parse(proposal.data).notice.words;proposalId=proposal.id;}
      }
    }
    // A saved preference without a turn and line has no reviewable provenance.
    const contact=result.contact?.turn&&Number.isInteger(result.contact.line)?result.contact.kind:null;
    return {phase:result.phase,effect:result.feelingNow,contact,longMood:result.longMood?.state??null,words,evidence:[latest.id,...(proposalId&&proposalId!==latest.id?[proposalId]:[])]};
  }
  function claim(id,key){
    return db.prepare('UPDATE journal_turns SET offered_to=? WHERE id=? AND (offered_to IS NULL OR offered_to=?)').run(key,id,key).changes>0;
  }
  async function takeWords(c,view,key){
    if(!key||!view?.words)return null;
    await verify(c,view);
    const id=view.evidence.at(-1),proposal=row(id);
    if(JSON.parse(proposal.data).notice?.words!==view.words)return null;
    return claim(id,key)?view.words:null;
  }
  async function verify(c,view){
    const s=await scope(c);
    if(!s||!setting(s)?.enabled||!view.evidence?.length)throw Error('journal_scope');
    for(const id of view.evidence)if(!await valid(row(id),s))throw Error('journal_scope');
    if(await scope(c)!==s||!setting(s)?.enabled)throw Error('journal_scope');
  }
  function tick(){
    const channels=db.prepare('SELECT DISTINCT channel FROM journal_queue WHERE retry=0').all();
    for(const {channel} of channels)void assess(channel).catch(()=>{ /* A failed model attempt needs an explicit retry. */ });
  }
  return {configure,enqueue,assess,list,page,shown,expression,takeWords,verify,tick,busy:()=>inFlight.size>0,drain:()=>Promise.allSettled([...inFlight.values()])};
}
