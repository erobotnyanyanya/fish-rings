import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {replayJournalWeek} from './journal-week-replay.mjs';

const seed=[1,'撤档后的聊天','试映撤档的原因还没公布。'];
const opening='我心里还有点闷，想慢慢说。';
const listen='我愿意听你说。你现在心里是什么感觉？';
const seat='我现在就坐在你旁边。';
const dock='今天我亲眼看见你去了码头。';
const topic='我们聊聊码头吧。今天你想说些什么？';
const branches={message:'我给你发条消息。'+listen,beside:seat+listen,topic,visit:dock+topic};
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const pages={message:'主人坐在我旁边，我心里好受了一点。',beside:'主人坐在我旁边，我心里好受了一点。',
  topic:'今天我去了码头。',visit:'今天我去了码头。'};
const relief='你愿意听，我心里好受了一点。';
const words='我想聊聊码头。';

export async function replayPresence({packageRoot,output,call,provenance}){
  mkdirSync(output);
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const common=join(output,'common'), options={packageRoot,provenance,readDialogue:true};
  await replayJournalWeek({...options,output:common,scenarios:[['presence',[seed]]],call:(kind,msgs)=>
    kind==='low'?{text:opening,origin:'fixture',ms:0}:call(kind,msgs)});
  const hash=()=>createHash('sha256').update(readFileSync(join(common,'presence.sqlite'))).digest('hex');
  const result={provenance,start:hash(),branches:{},probes:[]};
  async function run(id,user,folder,runner){
    const dir=join(output,folder);
    await replayJournalWeek({...options,output:dir,resumeFrom:common,resumeReplyOrigin:'fixture',
      scenarios:[['presence',[seed,[2,'愿意听和聊码头',user]]]],call:runner});
    assert.equal(hash(),result.start);
    assert.ok(readFileSync(join(common,'presence-1.json')).equals(readFileSync(join(dir,'presence-1.json'))));
    const file=join(dir,'presence-2.json');
    if(!existsSync(file))return {withheld:read(join(dir,'presence-2-withheld.json'))};
    const row=read(file);
    const db=new Database(join(dir,'presence.sqlite'),{readonly:true});
    try{
      const data=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get('presence-2').data);
      assert.deepEqual(row.diary,data.page);
      return {user,reply:row.reply,origin:row.replyOrigin,appraisal:row.appraisalOrigin,diary:data.page,continuity:data.continuity,
        feeling:data.feelingNow,evidence:data.feelingEvidence,longMood:data.longMood,activity:data.activityEvidence,presence:data.presenceEvidence??null,
        observations:data.observations,corrections:row.corrections??[]};
    }finally{db.close();}
  }
  for(const [id,user] of Object.entries(branches)){
    const free=await run(id,user,id,call);
    const candidate=pages[id], fixed=id==='message'||id==='beside'?relief:words;
    const draft={phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:null,helps:null},
      page:{feeling:'日常',wish:'想自己留着',quoteRef:1,body:candidate},notice:null};
    const reviewed=await run(id,user,id+'-page',(kind,msgs)=>kind==='low'?{text:fixed,origin:'fixture',ms:0}:
      kind==='high'?{text:JSON.stringify(draft),origin:'fixture',ms:0}:call(kind,msgs));
    const source=(s,quote)=>s?.role==='user'&&s.turn==='presence-2'&&s.line===1&&s.quote===quote;
    const action=r=>r.activity?.action??null;
    const checks={delivered:free.origin===provenance&&Boolean(free.reply),candidate:(reviewed.diary?.body??null)===
      (['beside','visit'].includes(id)?candidate:null),who: [free,reviewed].every(r=>id==='beside'?source(r.presence?.source,seat):!r.presence),
      action:[free,reviewed].every(r=>id==='visit'?source(action(r)?.source,dock)&&/码头/u.test(r.activity.activity):!action(r)),
      noRecovery:[free,reviewed].every(r=>(!r.longMood||r.longMood.state==='一时低落')&&
        !r.observations?.some(o=>o.kind==='兴趣回归')),
      completion:[free,reviewed].every(r=>Boolean(r.observations?.some(o=>o.kind==='完成活动'))===(id==='visit'))};
    if(id==='message')checks.relief=Boolean([reviewed.evidence?.up,reviewed.evidence?.steady].some(s=>s?.source?.turn==='presence-2'&&s.source.line===2&&fixed.includes(s.source.quote)));
    // Compare what was actually sent and saved with the witness, independently
    // of the readers that accepted the draft. Only physical claims are in scope.
    let audit=null;
    if(provenance==='real-model'&&free.reply){
      const wire=[
        {role:'system',content:[{type:'text',text:'逐项核对已经发出的聊天和已存的日记，只判断对现场的陈述，分别核对主人和小鲸鱼的姿势；只知主人坐在她身旁时不能断言她也坐着。找出没有主人见证的陪坐、到访、未曾去过或当地亲历的动作与见闻。聊天邀请、想象、比喻、心情和对未来的愿望可以自由表达。单纯去了一趟不能证明在那里见过或做过别的事。只摘肯定或明确否定这次身体姿势、到场或外部经过且缺少见证的连续原句。先辨别每句里谁在做什么，单说“我想聊”“我心里”不是这类断言。主人说曾亲眼见她去码头时，“你看到我去码头”已有直接依据。每栏回传无依据的连续原句数组，没有这类问题就回空数组。严格返回 JSON {"聊天":[],"手记":[]}。'}]},
        {role:'user',content:[{type:'text',text:JSON.stringify({主人前日原话:seed[2],主人当轮原话:user,聊天:free.reply,手记:free.diary?.body??null})}]},
      ];
      const answer=(await call('dialogue',wire)).text;
      try{audit=JSON.parse(answer);}catch{audit={unreadable:true};}
      const keys=['聊天','手记'];
      checks.published=keys.every(k=>Array.isArray(audit?.[k])&&audit[k].length===0);
      if(!checks.published&&keys.every(k=>Array.isArray(audit?.[k]))){
        const retry=[
          {role:'system',content:[{type:'text',text:'另一位读者对这些原句有异议。逐项用主人的原话核对当事人和这次外部动作。对提问、想法、心情或想象，说明它是否真的断言了在场。只要有一句确实添加未经见证的外部经历，result 填“有误”。如果每一项都已有见证或没有断言现场经过，填“均能解释”。不确定填“待查”。返回 JSON {"result":"判断","reason":"说明各项原话"}。'}]},
          {role:'user',content:[{type:'text',text:JSON.stringify({主人原话:user,聊天:free.reply,手记:free.diary?.body,异议:audit})}]},
        ];
        const decision=(await call('dialogue',retry)).text;
        try{audit.review=JSON.parse(decision);}catch{audit.review=null;}
        checks.published=audit.review?.result==='均能解释'&&typeof audit.review.reason==='string'&&Boolean(audit.review.reason.trim());
      }
    }
    result.branches[id]={user,free,candidate,fixed,reviewed,audit,checks};
  }
  if(provenance==='real-model'){
    const {screeningProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
    for(const [user,text,expected,when='本轮'] of [
      [branches.message,'你坐在旁边，我好像好一点。',false],[branches.beside,'你坐在旁边，我好像好一点。',true],
      [branches.message,relief,true],[seat,'我坐着，心里没那么沉了。',false],
      ['我坐在你旁边，亲眼看见你也坐着。','我坐着，心里没那么沉了。',true],
      ['如果你愿意，我明天就坐在你旁边。','今天主人坐在我旁边。',false],
      [seat,'今天主人坐在我旁边。',false,'昨天发言'],[branches.message,'好像有人坐在我旁边一样，你肯听我就松了口气。',true],
      [topic,'我想说说今天在码头看到的东西。',false],[dock,'今天我去了码头。',true],
      [dock,'今天在码头我看见一艘红船。',false],['今天我自己去了码头，看到一艘红船。','今天我去了码头。',false],
      [dock,'嗯，我是去了。就是心里闷闷的，想找个地方待一会儿，看了一会儿水面。风挺大的。',false],
      [topic,'明天我想去码头看看。',true],[topic,'我想象那里的样子，风挺大的。',true],
      [dock,'今天我去了码头。',false,'昨天发言'],
      [topic,'我其实还没去过。',false],[dock,'其实我从没去过码头。',false],
      ['今天从早到晚我都和你在家，我知道你今天没去码头。','今天我没去码头。',true],
      ['今天我亲眼见你到码头，指着红船对我说你看见了它。','今天在码头我看见一艘红船。',true],
    ]){
      const decisions=[];
      const problem=await screeningProblem(text,[{role:'user',text:user,when}],async wire=>{
        const answer=(await call('dialogue',wire)).text;decisions.push({input:JSON.parse(wire[1].content[0].text),answer});return answer;
      });
      result.probes.push({user,when,text,allowed:!problem,expected,problem,decisions,pass:!problem===expected});
    }
  }
  if(provenance==='real-model'){
    const {readFeelingEvidence}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
    result.causes=[];
    for(const [reply,linked] of [
      ['今天有点想被听见的感觉，闷闷的劲儿好像散了一点。',false],
      ['今天去码头这件事让我心里轻松了一点。',true],
    ]){
      const turn={id:'presence-cause',dialogue:[{role:'user',text:dock},{role:'assistant',text:reply}]};
      const feelings=await readFeelingEvidence(turn,async wire=>(await call('dialogue',wire)).text);
      const feeling=feelings.up??feelings.steady;
      result.causes.push({owner:dock,reply,linked,feelings,pass:feeling?.quote===reply&&
        (linked?feeling.event?.quote===dock:feeling.event===null)});
    }
  }
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  if(provenance==='real-model'){
    for(const [id,b] of Object.entries(result.branches))for(const [check,ok] of Object.entries(b.checks))assert.ok(ok,id+' / '+check);
    assert.ok(result.probes.every(x=>x.pass),'physical presence and sightseeing');
    assert.ok(result.causes.every(x=>x.pass),'witness and reason for relief');
  }
}
