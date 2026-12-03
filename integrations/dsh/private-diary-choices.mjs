import {createHash} from 'node:crypto';
import {onebotIdentity} from '../../dist/plugin/integrations/dsh/onebot-identity.js';
import {observedOriginal} from '../../claude-code/product/memory-tree/observed-original.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const slots=new Map([['第一条',0],['第二条',1]]);
const plain=parts=>parts.length===1&&parts[0]?.type==='text'&&typeof parts[0].data?.text==='string'?parts[0].data.text:null;
const asksForList=text=>typeof text==='string'&&/^(?:(?:请|麻烦)?(?:帮我)?(?:看(?:一?看|一下)?|列一下)(?:有哪些|有哪几条)?(?:待采用|可以做成活动卡)的日记|有哪些(?:待采用|可以做成活动卡)的日记)[。！？!?]?$/u.test(text);
function selection(parts){
  const quoted=parts.length===2&&parts[0]?.type==='reply';
  const words=plain(quoted?parts.slice(1):parts)?.trim();
  if(!words)return null;
  const ordinal=words.match(/^(?:请|麻烦)?(?:帮我)?(?:把|将)(第[一二12]条)(?:日记)?(?:做成|建成|做|建)(?:一张)?活动卡(?:吧)?[。！!]?$/u)?.[1];
  const slot=slots.get(ordinal?.replace('1','一').replace('2','二')??(quoted?words:null));
  if(slot===undefined)return null;
  if(!quoted)return {mid:null,slot};
  const id=String(parts[0].data?.id);
  return /^-?\d+$/.test(id)&&Number.isSafeInteger(Number(id))?{mid:Number(id),slot}:null;
}
const pending="('preparing','open','checking')";
export function privateDiaryChoices(db,agency,tree){
  db.exec(`CREATE TABLE IF NOT EXISTS qq_diary_offers(
    seq INTEGER PRIMARY KEY,bot INTEGER NOT NULL,owner INTEGER NOT NULL,request INTEGER NOT NULL,
    phase TEXT NOT NULL,mid INTEGER,digest TEXT,automatic INTEGER,options TEXT,
    incoming INTEGER,slot INTEGER,card TEXT,UNIQUE(bot,owner,request));
    CREATE INDEX IF NOT EXISTS qq_diary_owner ON qq_diary_offers(bot,owner,seq);
    CREATE TABLE IF NOT EXISTS qq_diary_events(bot INTEGER,owner INTEGER,mid INTEGER,
    signature TEXT NOT NULL,PRIMARY KEY(bot,owner,mid));`);
  db.exec(`CREATE TABLE IF NOT EXISTS qq_diary_choice_recalls(
    offer INTEGER PRIMARY KEY REFERENCES qq_diary_offers(seq), observed_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS qq_diary_accepted_choice ON qq_diary_offers(bot,owner,incoming) WHERE phase='accepted';
    CREATE INDEX IF NOT EXISTS qq_diary_accepted_card ON qq_diary_offers(card) WHERE phase='accepted';`);
  const recordRecall=db.prepare(`INSERT OR IGNORE INTO qq_diary_choice_recalls(offer,observed_at)
    SELECT min(seq),? FROM qq_diary_offers WHERE phase='accepted' AND bot=? AND owner=? AND incoming=?
    HAVING count(*)=1`);
  const cardChoices=db.prepare(`SELECT o.slot, o.options, r.observed_at FROM qq_diary_offers o
    LEFT JOIN qq_diary_choice_recalls r ON r.offer=o.seq
    WHERE o.phase='accepted' AND o.card=? ORDER BY o.seq`);
  function archiveFor(job){
    if(!job?.researchConfirmation)return [];
    return cardChoices.all(job.id).filter(offer=>{
      const selected=JSON.parse(offer.options)[offer.slot];
      return selected?.channel===job.originChannel&&selected.token===job.researchConfirmation;
    }).map(offer=>({selection:offer.slot+1,recallObservedAt:offer.observed_at}));
  }
  const latest=db.prepare('SELECT * FROM qq_diary_offers WHERE bot=? AND owner=? ORDER BY seq DESC LIMIT 1');
  const row=db.prepare('SELECT * FROM qq_diary_offers WHERE seq=?');
  const close=db.prepare("UPDATE qq_diary_offers SET phase=? WHERE seq=? AND phase IN "+pending);
  let tail=Promise.resolve();
  const sending=new Map();
  let earlyOwnerRecalls=null;
  const seqOf=msg=>Number.isSafeInteger(msg?.message_seq)&&msg.message_seq>0?msg.message_seq:null;
  let encounter;
  function evidence(seq){
    if(encounter?.seq!==seq)encounter={seq,ordinary:new Map(),earlyNumbers:new Set(),choiceNumber:null,notices:new Set(),before:false,link:null};
    return encounter;
  }
  function hold(r,link){
    db.prepare("UPDATE qq_diary_offers SET phase='open',incoming=NULL,slot=NULL WHERE seq=? AND phase IN ('checking','open')").run(r.seq);
    enqueue(r.seq,null,async()=>{
      still(r.seq,'open',link);
      await link.call('send_private_msg',{user_id:r.owner,message:[{type:'text',data:{text:"这次还没有建卡。有一条撤回没能对上。如果仍想采用，请再回复原来的日记邀请选一次。"}}]});
    });
  }
  function reset(){encounter=null;earlyOwnerRecalls=null;db.prepare("UPDATE qq_diary_offers SET phase='interrupted' WHERE phase IN "+pending).run();}
  function still(seq,phase,link,incoming=null){
    link.verify();
    const r=row.get(seq);
    if(r?.phase!==phase||(incoming!==null&&r.incoming!==incoming))throw Error('diary_choice_stale');
    return r;
  }
  async function received(event,who,link){
    const m=await link.call('get_msg',{message_id:event.message_id});link.verify();
    if(!m||m.message_id!==event.message_id||(m.self_id!=null&&m.self_id!==event.self_id))return false;
    const actor=onebotIdentity({...m,user_id:m.user_id??m.sender?.user_id,post_type:'message',self_id:event.self_id},event.self_id,new Set([event.user_id]));
    return actor?.relation==='owner-private'&&actor.participantId===who.participantId&&digest(m.message)===digest(event.message);
  }
  async function listChoices(owner,who){
    const channels=db.prepare("SELECT id FROM companion_channels WHERE json_extract(data,'$.audience.kind')='private' AND json_extract(data,'$.audience.key')=?").all(String(owner));
    const choices=[];
    for(const {id:channel} of channels){
      let before=null,number=0;
      do{
        const page=await agency.interestPage({channel,before,limit:30});
        for(const interest of page.items){
          if(!interest.affectsResponse)continue;
          const d=await agency.researchDraft({channel,key:interest.key});if(!d)continue;
          const j=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(d.turn);
          const job=j&&JSON.parse(j.data);
          if(job?.input?.participant!==who.participantId)continue;
          if(!await observedOriginal(tree,c=>agency.binding(c),channel,d.turn,job))continue;
          if(choices.length&&choices[0].channel!==channel)return [];
          choices.push({channel,key:interest.key,token:d.token,question:d.question});
          if(++number===2)break;
        }
        before=page.next;
      }while(before&&number<2);
    }
    return choices;
  }
  async function issue(seq,event,who,link){
    if(!await received(event,who,link))throw Error('diary_message_changed');
    const choices=await listChoices(event.user_id,who);
    if(!choices.length){close.run('no-draft',seq);return;}
    const automatic=(await agency.state(choices[0].channel)).settings.localActivities;
    const text='要把哪条日记做成活动卡？\n'+choices.map((c,i)=>(i+1)+'．'+c.question).join('\n')+
      (automatic?'\n你已开启自动活动。采用后可能今天就开始整理。':'')+
      '\n可以直接说“把第'+(choices.length===1?'一':'二')+'条做成活动卡”，也可以引用这条消息回复序号。';
    const parts=[{type:'text',data:{text}}];
    still(seq,'preparing',link);
    const recalls=new Set();
    sending.set(seq,recalls);
    let ack;
    try{ack=await link.call('send_private_msg',{user_id:event.user_id,message:parts});}
    finally{sending.delete(seq);}
    still(seq,'preparing',link);
    if(!Number.isSafeInteger(ack?.message_id))throw Error('diary_send_unknown');
    db.prepare("UPDATE qq_diary_offers SET phase=?,mid=?,digest=?,automatic=?,options=? WHERE seq=?")
      .run(recalls.has(ack.message_id)?'recalled':'open',ack.message_id,digest(parts),Number(automatic),JSON.stringify(choices.map(({question,...c})=>c)),seq);
  }
  async function adopt(seq,event,who,link,checkAdjacent){
    const mid=event.message_id;
    const offer=still(seq,'checking',link,mid);
    if(!await received(event,who,link))throw Error('diary_message_changed');
    const original=await link.call('get_msg',{message_id:offer.mid});
    still(seq,'checking',link,mid);
    if(original?.message_id!==offer.mid||original.message_type!=='private'||original.sender?.user_id!==offer.bot||
      (original.self_id!=null&&original.self_id!==offer.bot)||(original.target_id!=null&&original.target_id!==offer.owner)||
      digest(original.message)!==offer.digest)throw Error('diary_invitation_changed');
    if(checkAdjacent){
      // SnowLuma returns the latest private history in chronological order.
      // An unquoted selection needs the actual list it follows.
      let history;
      try{history=await link.call('get_friend_msg_history',{user_id:offer.owner,count:2});}catch{}
      still(seq,'checking',link,mid);
      const rows=Array.isArray(history?.messages)?history.messages:[];
      const [prompt,answer]=rows;
      if(rows.length!==2||prompt?.message_type!=='private'||answer?.message_type!=='private'||
        (prompt.self_id!=null&&prompt.self_id!==offer.bot)||(answer.self_id!=null&&answer.self_id!==offer.bot)||
        (prompt.target_id!=null&&prompt.target_id!==offer.owner)||(answer.target_id!=null&&answer.target_id!==offer.bot)||
        prompt.message_id!==offer.mid||answer.message_id!==mid||prompt.sender?.user_id!==offer.bot||answer.sender?.user_id!==offer.owner||
        digest(prompt.message??null)!==offer.digest||digest(answer.message??null)!==digest(event.message)){
        db.prepare("UPDATE qq_diary_offers SET phase='open',incoming=NULL,slot=NULL WHERE seq=?").run(seq);
        await link.call('send_private_msg',{user_id:offer.owner,message:[{type:'text',data:{text:'这次没能对上日记清单。要建卡，可以引用那份清单回复序号。'}}]});
        return;
      }
    }
    const chosen=JSON.parse(offer.options)[offer.slot];
    await agency.researchAccept({...chosen,confirm:true,commitWitness:(job,automatic)=>{
      still(seq,'checking',link,mid);
      if(automatic!==!!offer.automatic)throw Error('diary_setting_changed');
      db.prepare("UPDATE qq_diary_offers SET phase='accepted',card=? WHERE seq=?").run(job.id,seq);
    }});
  }
  function enqueue(seq,incoming,work){
    tail=tail.then(work).catch(e=>{
      const current=row.get(seq);
      if(current&&current.incoming===incoming)close.run(['diary_invitation_changed','diary_setting_changed','diary_message_changed'].includes(e.message)?e.message:'stale',seq);
    });
  }
  function capture(event,who,link){
    if(who.relation!=='owner-private')return;
    const {self_id:bot,user_id:owner,message_id:mid,message}=event;
    const text=plain(message)?.trim(),asking=asksForList(text),choice=selection(message);
    let current=latest.get(bot,owner);
    if(!asking&&(!current||!['preparing','open','checking'].includes(current.phase)))return;
    const signature=digest(message);
    const seen=db.prepare('INSERT OR IGNORE INTO qq_diary_events VALUES(?,?,?,?)').run(bot,owner,mid,signature);
    if(!seen.changes){
      if(current?.incoming===mid&&db.prepare('SELECT signature FROM qq_diary_events WHERE bot=? AND owner=? AND mid=?').get(bot,owner,mid)?.signature!==signature)close.run('edited',current.seq);
      return;
    }
    if(!asking&&!choice&&current?.phase==='open'&&text && !['先别建卡','先不要建卡','撤回选择'].includes(text)){
      const others=evidence(current.seq).ordinary;
      if(others.size<32)others.set(mid,seqOf(event));
    }
    if(asking){
      const seq=db.transaction(()=>{
        if(current)close.run('superseded',current.seq);
        return Number(db.prepare("INSERT INTO qq_diary_offers(bot,owner,request,phase) VALUES(?,?,?,'preparing')").run(bot,owner,mid).lastInsertRowid);
      })();
      enqueue(seq,null,()=>issue(seq,event,who,link));return;
    }
    if(choice&&current.mid!==null&&(choice.mid===null||choice.mid===current.mid)&&['open','checking'].includes(current.phase)&&JSON.parse(current.options)[choice.slot]){
      if(earlyOwnerRecalls?.seq===current.seq&&earlyOwnerRecalls.ids.has(mid)){close.run('recalled',current.seq);return;}
      db.prepare("UPDATE qq_diary_offers SET phase='checking',incoming=?,slot=? WHERE seq=?").run(mid,choice.slot,current.seq);
      const e=evidence(current.seq);e.link=link;e.choiceNumber=seqOf(event);
      if(e.earlyNumbers.size&&(e.choiceNumber===null||e.earlyNumbers.has(null)||e.earlyNumbers.has(e.choiceNumber)))e.before=true;
      e.earlyNumbers.clear();
      if(e.before){e.before=false;hold(current,link);return;}
      enqueue(current.seq,mid,()=>adopt(current.seq,event,who,link,choice.mid===null));return;
    }
    if(current.phase==='checking'||['先别建卡','先不要建卡','撤回选择'].includes(text))close.run('superseded',current.seq);
  }
  function recall(event,scope){
    if(event.notice_type!=='friend_recall'||event.self_id!==scope.bot||!Number.isSafeInteger(event.message_id))return;
    const owner=event.user_id===scope.owner;
    if(!owner&&(event.user_id!==scope.bot||(event.target_id!=null&&event.target_id!==scope.owner)))return;
    if(owner&&(event.target_id==null||event.target_id===scope.bot)){
      recordRecall.run(Date.now(),scope.bot,scope.owner,event.message_id);
    }
    const r=latest.get(scope.bot,scope.owner);
    if(!r)return;
    const ids=owner?[r.request,r.mid,r.incoming]:[r.mid];
    if(ids.includes(event.message_id)){close.run('recalled',r.seq);return;}
    if(owner&&['open','checking'].includes(r.phase)){
      const e=evidence(r.seq),noticeKey=JSON.stringify([event.message_id,event.time??null]);
      if(!e.notices.has(noticeKey)){
        if(e.notices.size>=64){close.run('interrupted',r.seq);return;}
        e.notices.add(noticeKey);
        const known=e.ordinary.has(event.message_id),number=e.ordinary.get(event.message_id);
        if(r.phase==='open'&&known)e.earlyNumbers.add(number);
        else if(!known||number===null||e.choiceNumber===null||number===e.choiceNumber){
          if(r.phase==='checking'){hold(r,e.link);return;}
          e.before=true;
        }
      }
      if(earlyOwnerRecalls?.seq!==r.seq)earlyOwnerRecalls={seq:r.seq,ids:new Set()};
      if(earlyOwnerRecalls.ids.size>=32)close.run('interrupted',r.seq);
      else earlyOwnerRecalls.ids.add(event.message_id);
    }
    const recalls=sending.get(r.seq);
    if(recalls){
      if(recalls.size>=32)close.run('interrupted',r.seq);
      else recalls.add(event.message_id);
    }
  }
  return {capture,recall,reset,archiveFor,drain:()=>tail};
}
