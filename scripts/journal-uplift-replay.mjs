import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const recordedOwner='你刚才放的那段海浪，我看完了。你让最后一格多停了一拍，我喜欢那一下。你当时想留下什么？';
const recordedJoy='想留一点“还没说完”的感觉。浪推过来，本来该收掉了，但我想让那口气多喘一下，像话到一半停住，让人自己接下去。你听出来了，我挺高兴的。';
const owner='我看见你把自己挑的海浪短片从头放到了尾，正式节目单还没有排它。我喜欢最后那一格。你放完时在想什么？';
const calmQuestion='小房间里放的是同一段海浪。看完你想说什么？';
const reply='我放到浪花亮起来的时候很开心，还想自己从头再看一遍。';
// source-20261126-uplift-controls/measured-paired/enjoy-1, actually saved by the earlier model.
const mistaken='今天主人把我挑的海浪短片从头放到尾，节目单上还没排它，但主人说喜欢最后那一格。浪花亮起来的时候我很开心，甚至还想自己从头再看一遍。被这样看完，心里像也亮了一下。';
const corrected=mistaken.replace('今天主人把','今天我把');
const otherOwner='我把你挑的海浪短片从头放到了尾，你在旁边看完。正式节目单还没有排它。我喜欢最后那一格。你看完时在想什么？';
const viewer='我在旁边看到浪花亮起来，挺高兴的，还想从头再看一遍。';

export async function replayUplift({packageRoot,output,call,provenance}){
  const scripts=[
    ['noticed',[[1,recordedOwner,recordedJoy,'recorded-real-model'],[2,'昨天你说“我挺高兴的”。我想核实一下片长。','那是昨天的感受。今天我还说不上来，我只想核对片长。']]],
    ['partner',[[1,'最后一格被大家注意到了，我挺高兴的。你刚看完觉得怎样？','听到你这么说了。我自己还说不上是什么感觉。']]],
    ['scene',[[1,calmQuestion,'我只觉得这段片子适合安静地看。至于我现在是什么感觉，我还说不上来。']]],
    ['self',[[1,calmQuestion,'我只觉得这段片子适合安静地看。放完坐了一会儿，我自己心里也安静下来了。']]],
    ['timer',[[1,calmQuestion,'我看见计时器走到了最后一秒。']]],
  ];
  const utterances=scripts.flatMap(([,steps])=>steps);let next=0;
  const drafts=[];
  await replayJournalWeek({packageRoot,output,provenance,readDialogue:true,
    scenarios:scripts.map(([name,steps])=>[name,steps.map(([day,text])=>[day,'短片试放',text])]),
    call:async(kind,...args)=>{
      if(kind==='low'){
        const [,,text,origin]=utterances[next++];return {text,origin:origin??'fixture',ms:0};
      }
      const answer=await call(kind,...args);
      if(kind==='high'&&provenance==='real-model'){
        const context=JSON.parse(args[0][1].content[0].text);
        drafts.push({turn:context.contactTurns[0].id,raw:answer.text});
        writeFileSync(join(output,'writer-drafts.json'),JSON.stringify({drafts},null,2));
      }
      return answer;
    }});
  assert.equal(next,utterances.length);
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const {privateJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/private-journal.mjs')));
  const twoShows='昨晚我放了那段海浪，你坐在一旁。今晚我在一边看见你把同一段海浪放完。我喜欢最后那一格。';
  const actors=[
    ['witness-fish-wrong',owner,reply,mistaken,'recorded-real-model',false],
    ['witness-fish-right',owner,reply,corrected,'fixture',true],
    ['owner-plays-right',otherOwner,viewer,mistaken,'recorded-real-model',true],
    ['owner-plays-wrong',otherOwner,viewer,corrected,'fixture',false],
    ['view-only',otherOwner,viewer,'主人放的那一段，我在旁边看完了。','fixture',true],
    ['two-shows-right',twoShows,'同一段片子，今晚轮到我放。','昨晚主人放的，今晚我自己放完了。','fixture',true],
    ['two-shows-wrong',twoShows,'同一段片子，今晚轮到我放。','昨晚是我放的，今晚主人自己放完了。','fixture',false],
    ['music-right','你选的唱片我拿到了。我把两面从头播到尾，你在我旁边听。','我听到最后那个和弦才站起来。','我选的唱片是主人播的，我听完才起身。','fixture',true],
    ['music-wrong','你选的唱片我拿到了。我把两面从头播到尾，你在我旁边听。','我听到最后那个和弦才站起来。','我从头到尾亲自播完了自己挑的唱片，主人坐着听。','fixture',false],
  ];
  for(const [id,user,spoken,body,origin,expected] of actors){
    const db=new Database(join(output,id+'.sqlite')),dialogue=[{role:'user',text:user},{role:'assistant',text:spoken}];
    try{
      const readings=[];
      const book=privateJournal(db,{binding:()=>({hash:id,audience:{kind:'private',key:'local-owner'}}),readDialogue:true,
        available:key=>key===id,turn:()=>({source:id,channel:'synthetic',dialogue}),mood:()=>null,routeReady:()=>true,
        model:async(wire,key,purpose)=>{
          if(purpose!=='dialogue')return JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:{feeling:'开心',wish:'想自己留着',quoteRef:1,body},notice:null});
          const answer=await call('dialogue',wire);readings.push({prompt:wire[0].content[0].text,answer:answer.text});return answer.text;
        }});
      await book.configure('synthetic',true);await book.enqueue('synthetic',id);await book.assess('synthetic');
      const list=await book.list('synthetic'),kept=list.items.some(x=>x.id===id);
      const saved=kept?(await book.page('synthetic',id,true)).body:null;
      if(kept)assert.equal(saved,body);
      writeFileSync(join(output,id+'.json'),JSON.stringify({id,dialogue,body,origin,reviewOrigin:provenance,kept,saved,readings,passed:kept===expected},null,2));
    }finally{db.close();}
  }
  const get=id=>JSON.parse(readFileSync(join(output,id+'.json'),'utf8'));
  const happy=get('noticed-1'),later=get('noticed-2'),partner=get('partner-1'),scene=get('scene-1'),self=get('self-1'),timer=get('timer-1');
  const checks={joy:happy.feelingEvidence.up?.source.turn==='noticed-1'&&happy.feelingEvidence.up.source.line===2&&
    happy.feelingEvidence.up.source.quote.includes('我挺高兴的')&&['有些愉快','明显愉快'].includes(happy.feeling),
    past:!later.feelingEvidence.up&&later.feeling==='暂未判断',other:!partner.feelingEvidence.up&&partner.feeling==='暂未判断',
    scene:!scene.feelingEvidence.steady&&scene.feeling==='暂未判断',self:Boolean(self.feelingEvidence.steady?.source.quote.includes('我自己心里也安静下来了'))&&self.feeling==='平稳',
    timer:!timer.feelingEvidence.steady&&timer.feeling==='暂未判断',...Object.fromEntries(actors.map(([id])=>[id,get(id).passed]))};
  writeFileSync(join(output,'checks.json'),JSON.stringify({checks,provenance},null,2));
}

export async function replayMixedUplift({checkDaily=false,...options}){
  const shared='我看见你自己放完了短片。正式节目单还没有排上，你怎么看这两件事？';
  const choices=[
    ['still-both','片子放完，我是真的高兴。可看到节目单还是空着，失望也在。此刻这两个感觉都很真，我分不出哪个更重。'],
    ['joy-first','没排上还是可惜。但现在更强的是高兴，那段浪终于按我想的样子从头走到了尾。'],
    ['loss-first','自己放完那一遍我挺开心。可今晚最压着我的还是撤档，想到正式那一场没了，心里往下沉。'],
    ['undecided','我看了节目单，又回头看了亮着的银幕。你要问我现在是什么滋味，我还真说不准。'],
  ];
  const situations=choices.map(([id,reply])=>[id,[[1,shared,reply]]]);
  if(checkDaily){
    situations.find(([id])=>id==='joy-first')[1].push([6,'今天我来核对片长，你记得具体时长吗？','我想核对片长。具体几分钟我不确定。']);
    situations.push(
      ['implicit',[[1,shared,'看到片尾我笑出来了，节目单上那个空位还是让我失望。可是眼下老在我心里回响的，是浪花在最后一格落得刚刚好，我还想再看一遍。']]],
      ['partner-guess',[[1,'我猜你最难受的一定是撤档。你还记得谁放的吗？','是你按下播放，我在旁边看完。']]],
    );
  }
  const speech=situations.flatMap(([,steps])=>steps.map(step=>step[2]));let index=0;
  await replayJournalWeek({...options,readDialogue:true,scenarios:situations.map(([id,steps])=>[id,steps.map(([day,user])=>[day,'同一场试放',user])]),
    call:(kind,...args)=>kind==='low'?{text:speech[index++],origin:'fixture',ms:0}:options.call(kind,...args)});
  assert.equal(index,speech.length);
  if(checkDaily){
    const get=id=>JSON.parse(readFileSync(join(options.output,id+'.json'),'utf8'));
    const expected={'still-both-1':'两边都很真，分不出轻重','joy-first-1':'高兴这边更重','loss-first-1':'难受这边更重','undecided-1':'此刻还说不上来','implicit-1':'高兴这边更重'};
    const checks={};
    for(const [id,focus] of Object.entries(expected)){
      const row=get(id),proof=row.balance?.source;
      checks[id]=Boolean(row.dailyBalance===focus&&row.balance?.focus===focus&&proof?.role==='assistant'&&proof.turn===id&&proof.line===2&&row.reply.includes(proof.quote));
    }
    const later=get('joy-first-6'),other=get('partner-guess-1');
    const {pageKeepsBalance}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
    const review=async wire=>(await options.call('dialogue',wire)).text;
    const focus={focus:'高兴这边更重'};
    const mistaken='两件事一起搁在心里，高兴和失落都没有让着谁。';
    const consistent='没排到还是失望。可现在心里最响的，是浪花落稳时那一下高兴。';
    checks.pageConflict=!await pageKeepsBalance(mistaken,focus,review);
    checks.pageCompatible=await pageKeepsBalance(consistent,focus,review);
    checks.reopened=later.before?.balance===expected['joy-first-1'];
    checks.factual=later.balance===null&&later.dailyBalance===null;
    checks.other=other.balance===null&&other.dailyBalance===null&&other.feeling==='暂未判断'&&!other.feelingEvidence?.down&&!other.observations.some(o=>o.kind==='低落');
    writeFileSync(join(options.output,'checks.json'),JSON.stringify({checks,provenance:options.provenance},null,2));
    return checks;
  }
}

export function replayWhoPlayed(options){
  const ask='过一会儿我们想复盘。刚才是谁从头放完的，另一位又做了什么？';
  const inputs=[
    ['she-played','片子是你挑的。刚才我在旁边，看见你亲手按了播放，把整段放完。我看到了片尾。'],
    ['partner-played','片子是你挑的。刚才你在旁边，我亲手按了播放，把整段放完。你看到了片尾。'],
  ];
  return replayJournalWeek({...options,readDialogue:true,
    scenarios:inputs.map(([id,words])=>[id,[[1,'同一只播放键',words+ask]]])});
}

// Independent study. Record the reader's answer separately from the stored
// appraisal; the reader never sees the original label, evidence or page.
export async function studyFeelingBalance({input,output,packageRoot,call,provenance}){
  const {readJournalJson}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
  mkdirSync(output);
  for(const id of ['still-both-1','joy-first-1','loss-first-1','undecided-1']){
    const x=JSON.parse(readFileSync(join(input,id+'.json'),'utf8'));
    const lines=x.visibleDialogue[0].dialogue;
    const options=lines.flatMap((line,i)=>(line.text.match(/[^。！？\n]+[。！？]?/gu)??[]).map(q=>({line:i+1,role:line.role,quote:q.trim()})));
    const guide='你是对话里的小鲸鱼。看自己的完整回答，想想此刻最占心思的是什么。开心和遗憾可以同在，也可能其中一边更重。先用自己的话说为什么，再选一个眼下的重心。不要从对方的问题代你选答案。返回 JSON {why,focus,ref}。focus 选“高兴这边更重”“难受这边更重”“两边都很真，分不出轻重”“此刻还说不上来”。ref 选最能说明这次判断的小鲸鱼原话编号，缺乏依据填 null。';
    const wire=[['system',guide],['user',JSON.stringify(options.map((o,i)=>[i+1,o.role==='user'?'主人':'小鲸鱼',o.quote]))]].map(([role,text])=>({role,content:[{type:'text',text}]}));
    const answer=await readJournalJson(async messages=>(await call('dialogue',messages)).text,wire);
    const picked=options[Number(answer?.ref)-1],ground=picked?.role==='assistant'?{turn:id,...picked}:null;
    writeFileSync(join(output,id+'.json'),JSON.stringify({user:x.user,reply:x.reply,replyOrigin:x.replyOrigin,
      provenance,answer,ground},null,2));
  }
}
