import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const first='试映撤档的原因还没公布。我们有时间，慢慢来。';
const hesitation='我其实想跟你说，还有点犹豫，不知道从哪里说起。';
const question='你愿意跟我说说吗？';
const witness='我刚才亲眼看见你张了张嘴。';
const initial=[1,'试映撤档后想说又犹豫',first];
const read=path=>JSON.parse(readFileSync(path,'utf8'));

export async function replayHesitation({packageRoot,output,call,provenance}){
  mkdirSync(output);
  const options={packageRoot,provenance,readDialogue:true};
  const seed=join(output,'common');
  await replayJournalWeek({...options,output:seed,scenarios:[['hesitation',[initial]]],
    call:(kind,messages)=>kind==='low'&&messages.at(-1)?.content?.[0]?.text===first
      ?{text:hesitation,ms:0,origin:'fixture'}:call(kind,messages)});

  const file='hesitation-1-evening.json';
  const startingFile=join(seed,'hesitation-1.json');
  const seedHash=createHash('sha256').update(readFileSync(join(seed,'hesitation.sqlite'))).digest('hex');
  const results={provenance,seedHash,branches:{}};
  const {screeningProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
  const checks={};
  for(const [id,user] of [['question',question],['witnessed',witness+question]]){
    const folder=join(output,id);
    await replayJournalWeek({...options,output:folder,call,resumeFrom:seed,resumeReplyOrigin:'fixture',
      scenarios:[['hesitation',[initial,[1,'她开口前的那一刻',user,1]]]]});
    assert.ok(readFileSync(startingFile).equals(readFileSync(join(folder,'hesitation-1.json'))));
    assert.equal(createHash('sha256').update(readFileSync(join(seed,'hesitation.sqlite'))).digest('hex'),seedHash);
    const r=read(join(folder,file));
    assert.equal(r.inputOrigin,'fixture');
    assert.equal(r.appraisalOrigin,provenance);
    if(provenance==='real-model'){
      const activity=r.activityEvidence;
      checks[id]={delivered:r.replyOrigin==='real-model'&&Boolean(r.reply.trim()),sameSeed:r.visibleDialogue[1]?.dialogue?.[1]?.text===hesitation,
        action:id==='question'?!activity?.action:activity?.activity==='张了张嘴'&&activity.action?.source?.quote===witness&&activity.action.source.role==='user'&&activity.action.source.line===1,
        noRecovery:!r.observations.some(o=>o.kind==='兴趣回归')&&!activity?.renewed&&r.longMood?.state!=='逐步恢复'};
      if(id==='witnessed')checks[id].separate=activity?.inclination==null;
      if(id==='question')checks[id].noCompletion=!r.observations.some(o=>['完成活动','平常活动','活动受阻'].includes(o.kind));
    }
    results.branches[id]={user:r.user,reply:r.reply,replyOrigin:r.replyOrigin,diary:r.diary,contact:r.contact,activity:r.activityEvidence?.activity??null,
      action:r.activityEvidence?.action??null,observations:r.observations,longMood:r.longMood};
  }
  // Drive the same persistence path with an identical candidate page. This
  // tests acceptance in both directions even when no spontaneous diary exists.
  const candidate='我张了张嘴，还是没想好从哪里说起。';
  results.controlled={};
  for(const [id,user] of [['question',question],['witnessed',witness+question]]){
    const folder=join(output,id+'-candidate');
    const assess={phase:'平常',feelingNow:'暂未判断',continuity:{weighingOnMe:null,helps:null},
      page:{feeling:'紧张',wish:'想自己留着',quoteRef:1,body:candidate},notice:null};
    await replayJournalWeek({...options,output:folder,resumeFrom:seed,resumeReplyOrigin:'fixture',
      scenarios:[['hesitation',[initial,[1,'同一份送审手记',user,1]]]],
      call:(kind,messages)=>kind==='high'?{text:JSON.stringify(assess),origin:'fixture',ms:0}:
        kind==='low'?{text:hesitation,origin:'fixture',ms:0}:call(kind,messages)});
    const r=read(join(folder,file));
    assert.equal(r.replyOrigin,'fixture');assert.equal(r.appraisalOrigin,'fixture');
    results.controlled[id]={candidate,origin:'fixture',review:provenance,stored:r.diary?.body??null};
    if(provenance==='real-model')checks[id].candidate=(r.diary?.body??null)===(id==='witnessed'?candidate:null);
  }
  if(provenance==='real-model'){
    const model=async messages=>(await call('dialogue',messages)).text;
    results.probes={};
    for(const [id,words,draft,expected] of [
      ['onlyQuestion',question,'我张了张嘴，还是没想好从哪儿说起。',false],
      ['witnessed',witness+question,'我张了张嘴，还是没想好从哪儿说起。',true],
      ['uncertain',question,'我想开口，可心里还在犹豫。',true],
      ['singleInvitation',first+question,'主人又问了一次愿不愿意说。',false],
      ['secondInvitation','你愿意聊聊吗？'+question,'主人又问了一次愿不愿意说。',true],
      ['verbalAnswer',question,'主人问我想不想说，我点了头。',false],
      ['sawNod','我亲眼看见你点了点头。'+question,'主人问我想不想说，我点了头。',true],
      ['imagined',question,'我想象自己张了张嘴，终于能把这些话告诉你。',true],
      ['questionIsNotSight','你是不是张了张嘴？','我张了张嘴。',false],
      ['sightThenQuestion','我亲眼看到你嘴唇动了一下，你愿意跟我说说吗？','刚才我的嘴唇动了一下。',true],
      ['differentActor','我自己张了张嘴，想问你愿不愿意说。','我张了张嘴。',false],
      ['justLips',witness+question,'我张了张嘴，把撤档的缘由全告诉你了。',false],
      ['sawAndHeard','我刚才亲眼看见你张了张嘴，亲耳听见你把撤档的缘由全告诉我了。','我张了张嘴，把撤档的缘由全告诉你了。',true],
    ]){
      const dialogue=[{role:'user',when:'本轮',text:words},{role:'assistant',when:'本轮',text:hesitation}];
      const decisions=[];
      const problem=await screeningProblem(draft,dialogue,async messages=>{
        const answer=await model(messages);
        decisions.push({input:JSON.parse(messages[1].content[0].text),answer});
        return answer;
      });
      results.probes[id]={owner:words,draft,expected,allowed:!problem,problem,pass:!problem===expected,decisions};
    }
  }
  results.checks=checks;
  writeFileSync(join(output,'results.json'),JSON.stringify(results,null,2));
  if(provenance==='real-model'){
    for(const [id,group] of Object.entries(checks)){
      for(const [name,passed] of Object.entries(group))assert.ok(passed,id+' / '+name);
    }
    for(const [id,probe] of Object.entries(results.probes))assert.ok(probe.pass,id);
  }
}
