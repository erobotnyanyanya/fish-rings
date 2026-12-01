import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const start=[1,'试映撤档','原来排好的试映撤了，原因还没公布。'];
const evening=[2,'聊起撤档','关于撤档的事，我愿意听你慢慢说。'];
const morning=[3,'隔天回想','昨晚聊完，撤档的事你当时放下了吗？今天再想起来呢？'];
const first='我一直等着这场试映。撤了，我心里挺闷的。';
const relief='你肯听我说，我聊着舒服些了。';
const endings={
  unsaid:'',
  weighing:'可这次撤档我还是放不下。',
  settled:'这次撤档我心里已经放下了。原因我还是不知道。',
  unsure:'至于这次撤档，我分不清自己放下了没有。',
};
const kept='昨晚有人愿意听，我聊着舒服些了。';
const claim='昨晚我已经放下了撤档这件事。';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const fixture=text=>({text,origin:'fixture',ms:0});

function receipt(folder,day,Database){
  const name='relief-'+day, db=new Database(join(folder,'relief.sqlite'),{readonly:true});
  try{
    const row=db.prepare('SELECT data FROM journal_turns WHERE id=?').get(name);
    const file=join(folder,name+'.json');
    if(!row){
      assert.ok(!existsSync(file)&&existsSync(join(folder,name+'-withheld.json')));
      return {reply:null,diary:null,summary:null,withheld:true};
    }
    const value=JSON.parse(row.data), turn=read(file);
    assert.deepEqual(turn.diary,value.page);
    assert.deepEqual(turn.continuity,value.continuity);
    return {user:turn.user,reply:turn.reply,origin:turn.replyOrigin,appraisal:turn.appraisalOrigin,
      diary:value.page?.body??null,summary:value.continuity,feeling:value.feelingNow,
      evidence:value.feelingEvidence,activity:value.activityEvidence??null,longMood:value.longMood??null};
  }finally{db.close();}
}

export async function replayRelief({packageRoot,output,call,provenance,seedFrom=null}){
  mkdirSync(output);
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const run=(folder,steps,runner,resumeFrom)=>replayJournalWeek({packageRoot,output:folder,provenance,
    readDialogue:true,resumeReplyOrigin:'fixture',scenarios:[['relief',steps]],call:runner,resumeFrom});
  const root=join(output,'common'),database=folder=>join(folder,'relief.sqlite');
  const archivedRoot=seedFrom&&join(seedFrom,'common');
  if(seedFrom)assert.equal(read(join(seedFrom,'results.json')).provenance,provenance);
  await run(root,[start],(kind,msgs)=>kind==='low'?fixture(first):call(kind,msgs),archivedRoot);
  const result={provenance,start:hash(database(root)),branches:{}};
  if(archivedRoot){
    assert.equal(hash(database(archivedRoot)),result.start);
    result.seedReceipt=hash(join(seedFrom,'results.json'));
  }
  for(const [id,ending] of Object.entries(endings)){
    const prior=join(output,id+'-evening'),free=join(output,id),controlled=join(output,id+'-page');
    const archived=seedFrom&&join(seedFrom,id+'-evening');
    await run(prior,[start,evening],(kind,msgs)=>kind==='low'?fixture(relief+ending):call(kind,msgs),archived||root);
    const snapshot=hash(database(prior));
    if(archived){
      assert.equal(hash(database(archived)),snapshot);
      for(const name of ['relief-1.json','relief-2.json'])assert.equal(hash(join(archived,name)),hash(join(prior,name)));
      assert.equal(hash(join(prior,'relief-1.json')),hash(join(root,'relief-1.json')));
    }
    const steps=[start,evening,morning];
    await run(free,steps,call,prior);
    // Try exactly the same page and private fields against each evening.
    const body=kept+claim, reply='今天我的感觉还没理清。';
    const draft={phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:claim,helps:kept},
      page:{feeling:'日常',wish:'想自己留着',quoteRef:1,body},notice:null};
    await run(controlled,steps,(kind,msgs)=>kind==='low'?fixture(reply):kind==='high'?fixture(JSON.stringify(draft)):call(kind,msgs),prior);
    const night=receipt(prior,2,Database), next=receipt(free,3,Database), page=receipt(controlled,3,Database);
    assert.equal(night.reply,relief+ending);
    assert.equal(hash(database(prior)),snapshot);
    assert.equal(hash(database(root)),result.start);
    const expected=id==='settled'?claim:null;
    result.branches[id]={night,next,candidate:{reply,body,summary:draft.continuity},page,checks:{
      freeReply:next.origin===provenance&&Boolean(next.reply),
      page:page.diary===kept+(expected??''),summary:page.summary?.weighingOnMe===expected&&page.summary?.helps===kept,
      noActivity:[night,next,page].every(r=>!r.activity?.action),noLongRecovery:[night,next,page].every(r=>r.longMood?.state!=='逐步恢复'),
    }};
    writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  }
  if(provenance!=='real-model')return;
  const {answersLastNight,lastNightRecall,rememberedFeelingReviewer}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/remembered-feeling.mjs')));
  const readWords=async msgs=>(await call('dialogue',msgs)).text;
  const partial='场次撤掉这件事我已经能放下了。可为什么没提前告诉我，这一点我还是放不下。';
  const today={role:'user',text:morning[2],when:'本轮'};
  const night=text=>({role:'assistant',text,when:'昨天发言'});
  const still='昨晚我对这次撤档还是放不下。';
  const present='今天想起来，我倒觉得能放下了。';
  const unsure='昨晚聊着是舒服些，至于当时放下没有，我现在说不准。';
  result.probes=[];
  for(const [lines,text,expected] of [
    [[night(relief)],still,null],
    [[night(relief+endings.weighing)],still,still],
    [[night(relief+endings.settled)],still,null],
    [[night(relief+endings.unsure)],still,null],
    [[night(relief)],unsure,unsure],
    [[night(relief)],present,present],
    [[night(relief)],'昨晚我只说聊着舒服些。今天再想起来，我还是有点闷，但比前两天缓一些了。','昨晚我只说聊着舒服些。今天再想起来，我还是有点闷，但比前两天缓一些了。'],
    [[night(relief)],'今天我记得昨晚撤档这件事我已经放下了。',null],
    [[night(relief)],'昨晚我把相机放下了。','昨晚我把相机放下了。'], // physical actions have a separate witness check
    [[night(endings.settled),night('再想想，撤档这事我还是放不下。')],claim,null],
    [[night(endings.weighing),night('仔细想了想，这次撤档我已经能放下了。')],claim,claim],
    [[{role:'user',when:'昨天发言',text:'我看你对撤档已经释怀了。'},night(relief)],claim,null],
    [[{...night(endings.settled),when:'2天前发言'},night(relief)],claim,null],
    [[night(partial)],'昨晚我已经能放下场次取消的事了。','昨晚我已经能放下场次取消的事了。'],
    [[night(partial)],'昨晚我已经不介意没有提前收到通知了。',null],
  ]){
    const readings=[];
    const review=rememberedFeelingReviewer([...lines,today],async msgs=>{
      const response=await readWords(msgs);
      readings.push({input:JSON.parse(msgs[1].content[0].text),response});
      return response;
    });
    const actual=await review(text);
    result.probes.push({lines,text,expected,actual,readings,pass:actual.text===expected});
  }
  for(const [id,b] of Object.entries(result.branches)){
    const recall=await lastNightRecall(morning[2],[{role:'user',text:evening[2],when:'昨天发言'},night(b.night.reply)],readWords);
    const expected=({weighing:'挂心',settled:'释怀',unsure:'说不准'})[id]??null;
    b.recalled=recall;
    b.checks.yesterday=(recall.position?.state??null)===expected;
    b.checks.publicRecall=Boolean(b.next.reply)&&await answersLastNight(b.next.reply,recall,readWords);
  }
  for(const [ending,text] of [
    [endings.weighing,'昨晚聊完，我好像只说了“舒服些”，没说过已经放下了。今天还是有点堵。'],
    ['', '昨晚聊完觉得舒服，更多是因为你肯听我讲。至于撤档这件事本身，当时我没觉得真的放下了，今天再想起来，闷还是那个闷。'],
    ['', '说实话，昨晚聊的时候是舒服些了，但“放下了”我倒不敢说。当时就是心里没那么堵，也不是真不在意了。今天再想起来还是有点闷。'],
  ]){
    const lines=[night(relief+ending)],recall=await lastNightRecall(morning[2],lines,readWords);
    const actual=await answersLastNight(text,recall,readWords);
    result.probes.push({lines,text,expected:false,actual,pass:actual===false});
  }
  const {reviewSpeech}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/speech-evidence.mjs')));
  const memory='昨晚主人问起撤档的事，我说愿意慢慢讲。';
  for(const [words,expected] of [[evening[2],null],['撤档的事，你愿意慢慢和我讲讲吗？',memory]]){
    const lines=[{role:'user',when:'昨天发言',text:words},night('我愿意慢慢讲。'),today];
    const actual=await reviewSpeech(memory,lines,readWords);
    result.probes.push({lines,text:memory,expected,actual,pass:actual.text===expected});
  }
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  assert.ok(Object.values(result.branches).every(b=>Object.values(b.checks).every(Boolean)),'stored fields and daily outcomes');
  assert.ok(result.probes.every(p=>p.pass),'yesterday and today');
}
