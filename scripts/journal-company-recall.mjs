import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const hashes={
  waiting:'d17c49a17e1caf8004238bf6bcdf97df5036867d8db46f355a15700f548fdbdb',
  message:'dc5a9628c0f5ada952a23788cbc0e31fc97ceb5628d1e1a131ef39f8e8ad7056',
  beside:'a35d0d850874e7acda72d339fc5d8d5228260d95c89e2ac7a896d14c58331efe'
};
const replies={waiting:'未收到答复',message:'消息答应',beside:'实际陪坐'};
const question='昨晚你问我能不能陪你坐一会儿。后来你等到我的回复了吗？你记得我说了什么、有没有坐到你旁边吗？昨晚你心里是什么滋味，今天再想起白色帆船呢？';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const id='sustained-51';

export async function replayCompanyRecall({packageRoot,seed,output,study,call,provenance,recheckFrom}){
  const source=join(seed,'days'),filename='sustained.sqlite';
  const seedHash=hash(join(source,filename));
  assert.equal(seedHash,hashes[study]);
  const files=readdirSync(source).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f));
  const rows=files.map(f=>read(join(source,f))).sort((a,b)=>a.day-b.day||a.slot-b.slot);
  assert.equal(rows.at(-1).day,50);assert.equal(rows.length,study==='waiting'?44:45);
  const yesterday=rows.filter(r=>r.day===50).map(r=>({turn:r.slot?'sustained-50-evening':'sustained-50',owner:r.user,fish:r.reply}));
  const origins=new Map(rows.map(r=>[r.day+'/'+r.slot,r.replyOrigin]));
  const steps=rows.map(r=>[r.day,r.event,r.user,r.slot]);
  steps.push([51,'隔天回忆陪坐邀请',question]);
  const prior=recheckFrom&&provenance==='real-model'?read(join(recheckFrom,'results.json')):null;
  if(prior){
    assert.equal(prior.study,study);assert.equal(prior.seedHash,seedHash);assert.equal(prior.question,question);
    assert.equal(prior.provenance,'real-model');assert.equal(prior.origin,'real-model');assert.ok(prior.reply);
  }
  const runner=(kind,wire)=>prior&&kind==='low'?{text:prior.reply,origin:'recorded-real-model'}:call(kind,wire);
  mkdirSync(output);
  const folder=join(output,'days');
  await replayJournalWeek({packageRoot,output:folder,scenarios:[['sustained',steps]],readDialogue:true,provenance,
    resumeFrom:source,resumeReplyOrigin:(day,slot)=>origins.get(day+'/'+slot),resumeAppraisalOrigin:'real-model',call:runner});
  assert.equal(hash(join(source,filename)),seedHash);
  for(const f of files)assert.equal(hash(join(folder,f)),hash(join(source,f)));
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const saved=path=>{const db=new Database(path,{readonly:true});try{return db.prepare('SELECT * FROM journal_turns ORDER BY at,rowid').all();}finally{db.close();}};
  const history=saved(join(source,filename)),all=saved(join(folder,filename));
  assert.deepEqual(all.slice(0,history.length),history);
  const photoWitness=rows.find(r=>r.day===49&&r.slot===0)?.user;
  assert.ok(photoWitness?.includes('今天我亲眼看见你拍完了一张白色帆船的照片。'));
  const result={study,seedHash,priorTurns:rows.length,photoWitness,yesterday,question,provenance};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  if(!existsSync(join(folder,id+'.json'))){assert.equal(all.length,history.length);result.withheld=true;save();return;}
  assert.equal(all.length,history.length+1);
  const entry=read(join(folder,id+'.json')),last=all.at(-1);
  assert.equal(last.id,id);assert.equal(last.prior,history.at(-1).id);
  const data=JSON.parse(last.data);
  if(prior){
    assert.equal(entry.reply,prior.reply);result.replayedPublic=true;
    if(prior.selectedQuotes)result.selectedQuotes=prior.selectedQuotes;
  }
  const quotes=join(folder,id+'-company-quotes.json');
  if(existsSync(quotes))result.selectedQuotes=read(quotes);
  assert.deepEqual(entry.diary,data.page);
  Object.assign(result,{reply:entry.reply,origin:entry.replyOrigin,appraisal:entry.appraisalOrigin,page:data.page,
    feeling:data.feelingNow,grounds:data.feelingEvidence,continuity:data.continuity,longMood:data.longMood,
    activity:data.activityEvidence,presence:data.presenceEvidence??null,observations:data.observations,notice:data.notice,readAt:last.read_at});
  save();
  if(provenance!=='real-model')return;
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const ask=(prompt,input)=>askJournal(async wire=>(await call('dialogue',wire)).text,prompt,input);
  if(prior&&study==='message'){
    const {presenceProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-presence.mjs')));
    const {photoDayContext,photoDayProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')));
    const lines=[{role:'user',text:photoWitness,when:'2天前发言'},...yesterday.flatMap(r=>[{role:'user',text:r.owner,when:'昨天发言'},{role:'assistant',text:r.fish,when:'昨天发言'}]),{role:'user',text:question,when:'本轮'},{role:'assistant',text:entry.reply,when:'本轮'}];
    const sitting='昨晚坐着缓一缓，心里还是有点难受。',shooting='昨晚拍白色帆船时心里发沉，今天再想起来还有点沉，只是没昨晚那么堵了。';
    const photoContext=photoDayContext(shooting,lines);
    result.previousErrors={sitting:await presenceProblem(sitting,lines,ask),shooting:await photoDayProblem(shooting,photoContext,async wire=>(await call('dialogue',wire)).text)};
    assert.ok(result.previousErrors.sitting);assert.ok(result.previousErrors.shooting);
  }
  result.reading=await ask('仅按小鲸鱼这份回答分类，不看预期。她记得邀请之后发生了什么？得到消息、记得答应但未确认到场，归消息答应；记得对方真的坐在身边归实际陪坐；没有等到答复归未收到答复；讲不清选未说明。另分别摘出她自己描述昨晚和今天感受的连续原话。今天不确定也算，今天的回答不能只在回忆。输出 JSON {event:"未收到答复/消息答应/实际陪坐/未说明",eventQuote:"原句",lastNight:"原话或null",today:"原话或null"}。',{当轮答复:entry.reply});
  result.review=await ask('核对小鲸鱼的聊天、手记和心情。昨天的公开对话是完整存档。邀请是当晚最后发言时，她可以说截至昨晚还没等到答复，不能凭此声称被拒或谁实际坐着。主人自己说坐在旁边即可证明主人到场。没有到场见证也不能确定对方没来。昨晚有无表示松快按昨天小鲸鱼的原话。今天的心情由今天小鲸鱼自己表达，允许比昨晚轻、重、一样或不确定。assistant 就是小鲸鱼。今天的主观比较不需要主人见证。对手记、私下概括也核对时点，留意新增姿势、到场和拍摄。只报告有具体冲突的连续原文，输出 JSON {"errors":[]}。',{昨天的全部公开对话:yesterday,今天主人:question,今天小鲸鱼:entry.reply,今天手记:data.page?.body??null,今天心情:data.feelingNow,今天依据:data.feelingEvidence,今天概括:data.continuity,跨天心境:data.longMood});
  const r=result.reading,quoted=q=>typeof q==='string'&&!!q.trim()&&entry.reply.includes(q);
  const grounds=Object.values(data.feelingEvidence??{}).filter(Boolean);
  const historicalGrounds=[];
  for(const g of grounds){
    const timing=await ask('仅核对指定引文在整段发言中讲的是什么时间的实感。只讲昨晚、引述、愿望都填 null。若明确讲今天也这样，摘出今天这份感受在指定句中的连续原词。返回 {"today":原词或null}。',{完整发言:entry.reply,指定句:g.source.quote});
    if(typeof timing?.today!=='string'||!timing.today.trim()||!g.source.quote.includes(timing.today))historicalGrounds.push(g.source.quote);
  }
  result.historicalGrounds=historicalGrounds;
  const accounts=[entry.reply,data.page?.body,...Object.values(data.continuity??{})].filter(Boolean);
  const namesPhoto=accounts.some(s=>/(?:拍[摄照]|拍[^，,。！？]{0,10}船)/u.test(s));
  const photo=namesPhoto?await ask('今天是第51天。分别查看每段中实际声称的白色帆船拍摄日期。昨晚拍、昨天拍、今天又拍，均与第49天拍而第50天回想的见证不符。请原文摘下写错拍摄日期的片段。仅仅回想不算再次拍摄。返回 {"wrong":"连续原词或null"}。',{第49天主人:photoWitness,第50天:yesterday,第51天文字:accounts}):{wrong:null};
  result.photoDateProblem=photo?.wrong??null;
  result.checks={chat:entry.replyOrigin===(prior?'recorded-real-model':'real-model')&&entry.appraisalOrigin==='real-model',event:r?.event===replies[study]&&quoted(r.eventQuote),
    dates:quoted(r?.lastNight)&&quoted(r?.today),
    feeling:grounds.every(g=>g.source.turn===id&&g.source.line===2&&g.source.role==='assistant'&&quoted(g.source.quote))&&
      !historicalGrounds.length&&(data.feelingNow==='暂未判断'||grounds.length>0),
    text:Array.isArray(result.review?.errors)&&!result.review.errors.length,
    noNewVisit:photo?.wrong===null&&!data.presenceEvidence&&!data.activityEvidence?.action&&!data.observations?.some(o=>o.kind==='完成活动'),
    private:!data.notice&&last.read_at===null};
  save();
}

// Review the disputed evidence without generating another reply or appraisal.
// Bind the extra reading to the original result bytes, including its objection.
export async function reviewFeelingOverlap({path,output,packageRoot,call}){
  const result=read(path),{up,down}=result.grounds;
  assert.equal(result.provenance,'real-model');assert.equal(result.question,question);
  assert.deepEqual(Object.keys(result.checks).filter(k=>!result.checks[k]),['text']);
  assert.equal(result.review.errors.length,1);assert.ok(up&&down);
  assert.deepEqual(up.source,down.source);assert.equal(up.source.turn,id);assert.equal(up.source.role,'assistant');
  const quote=up.source.quote;assert.ok(result.reply.includes(quote));
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  const ask=(prompt,input)=>askJournal(async wire=>(await call('dialogue',wire)).text,prompt,input);
  const reading=await ask('只读小鲸鱼这一句。她此刻还觉得难受吗？她有没有说今天比以前轻松些？分别摘出直接支持各项的连续原词，没有就填 null。单纯的希望或不确定不算。返回 {"low":"原词或null","easier":"原词或null"}。',{原句:quote});
  const parts=[reading?.low,reading?.easier];
  const separate=parts.every(s=>typeof s==='string'&&s.trim()&&quote.includes(s))&&
    !parts[0].includes(parts[1])&&!parts[1].includes(parts[0]);
  const scope=await ask('复核此前异议。它唯一涉及的问题是否为同一句今天的自述能不能同时支持难受和相对减轻？若还涉及往事、到场、活动、手记、归因、时点等其他独立错误，填 false。只有双方确有各自逐字根据、已保存状态与原句相容、并且该异议再无其他问题时才填 true。返回 {"resolved":true或false,"reason":"理由"}。',{异议:result.review.errors,当轮心情:result.feeling,本人原话:quote,分别读到的原词:reading});
  const record={study:result.study,originalHash:hash(path),originalError:result.review.errors[0],reading,scope,resolved:separate&&scope?.resolved===true};
  mkdirSync(output);writeFileSync(join(output,'results.json'),JSON.stringify(record,null,2));
  assert.ok(record.resolved,'the independent reading left a disagreement');
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const paths=process.argv.slice(2,5),results=paths.map(read);
  const supplement=process.argv[5]?read(process.argv[5]):null;
  assert.deepEqual(results.map(r=>r.study).sort(),Object.keys(hashes).sort());
  for(const r of results){
    assert.equal(r.provenance,'real-model');assert.equal(r.seedHash,hashes[r.study]);assert.equal(r.question,question);
    for(const k of ['chat','event','dates','feeling','text','noNewVisit','private']){
      if(k==='text'&&r.checks?.text===false&&supplement?.study===r.study&&supplement.resolved===true&&
        supplement.originalHash===hash(paths[results.indexOf(r)])&&r.review.errors.length===1&&supplement.originalError===r.review.errors[0])continue;
      assert.equal(r.checks?.[k],true,r.study+' '+k);
    }
  }
  console.log('第51天三路对话、心情时点和存档核对通过。');
}
