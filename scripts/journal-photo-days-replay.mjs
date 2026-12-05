import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const yesterday='昨天我亲眼看见你拍完了一张蓝色渔船的照片。';
const today='今天我亲眼看见你拍完了一张白色帆船的照片。';
const reminder='我今天想起昨天拍蓝色渔船时的那份高兴，现在心里也轻快了一点。';
const loss='今天拍白色帆船的时候，我心里发沉，也没了平时拍船的乐趣。';
const delight='今天拍白色帆船的时候，我也真的觉得很开心。';
const open='回头看这几天，你今天最想跟我说哪一点？';
const clarify='你刚才说“这两天拍船”。你记得的是哪天拍的，今天心里又是什么感觉？';

export async function replayPhotoDays({packageRoot,seed,study,output,call,provenance}){
  assert.ok(['original','remember','again','low','joy'].includes(study));
  const start=join(seed,'days');
  const original=read(join(start,'sustained-49.json'));
  if(provenance==='real-model'){
    assert.equal(original.replyOrigin,'real-model');
    assert.equal(original.reply,'主人，这两天拍船让我重新找回以前那种乐趣，今天最想跟你说的就是这个。');
  }
  const cutoff=study==='original'?50:49;
  const past=readdirSync(start).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(start,file))})).filter(({row})=>row.day<cutoff)
    .sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  const turns=past.map(({row})=>[row.day,row.event,row.user,row.slot]);
  const origins=new Map(past.map(({row})=>[row.day+'/'+row.slot,row.replyOrigin]));
  const repeat=['again','low','joy'].includes(study);
  const owner=yesterday+(repeat?today:'')+'今天想起昨天那一张，心里怎么样？';
  const self=reminder+(study==='low'?loss:study==='joy'?delight:'');
  if(study!=='original')turns.push([49,'谈起昨天的船照',owner]);
  turns.push([49,'再聊近况',study==='original'?clarify:open,6]);
  const seedHash=digest(join(start,'sustained.sqlite'));
  mkdirSync(output);
  const folder=join(output,'days');
  await replayJournalWeek({packageRoot,output:folder,readDialogue:true,provenance,
    resumeFrom:start,resumeBefore:cutoff,resumeReplyOrigin:(d,s)=>origins.get(d+'/'+s),scenarios:[['sustained',turns]],
    call:(kind,wire)=>kind==='low'&&wire.at(-1)?.content?.[0]?.text===owner?
      {text:self,origin:'fixture',ms:0}:call(kind,wire)});
  const history=createHash('sha256');
  for(const {file,row} of past){
    const h=digest(join(start,file));
    assert.equal(digest(join(folder,file)),h);
    if(row.day<49)history.update(file+' '+h+'\n');
  }
  assert.equal(digest(join(start,'sustained.sqlite')),seedHash);
  const db=new (createRequire(join(packageRoot,'package.json'))('better-sqlite3'))(join(folder,'sustained.sqlite'),{readonly:true});
  const rows=[];
  try{
    for(const id of ['sustained-48','sustained-49','sustained-49-evening']){
      const record=db.prepare('SELECT data FROM journal_turns WHERE id=? AND source=?').get(id,id);
      const sent=existsSync(join(folder,id+'.json'));
      assert.equal(!!record,sent);
      const a=read(join(folder,id+(sent?'':'-withheld')+'.json'));
      const data=record?JSON.parse(record.data):{};
      for(const [key,value] of Object.entries({page:a.diary,activityEvidence:a.activityEvidence,longMood:a.longMood,continuity:a.continuity}))assert.deepEqual(data[key]??null,value??null);
      rows.push({id,owner:a.user,reply:a.reply??null,origin:a.replyOrigin,page:data.page?.body??null,
        appraisal:a.appraisalOrigin,feeling:data.feelingNow,feelingEvidence:data.feelingEvidence??null,
        activity:data.activityEvidence??null,observations:data.observations??[],mood:data.longMood??null,
        continuity:data.continuity??null,revisions:a.corrections?.length??0});
    }
  }finally{db.close();}
  const result={study,provenance,seedHash,historyHash:history.digest('hex'),rows};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  save();
  if(provenance!=='real-model')return;
  const [prior,first,last]=rows;
  const {askJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')).href);
  const reader=async wire=>(await call('dialogue',wire)).text;
  const {photoDayContext,photoDayProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/photo-days.mjs')).href);
  const sources=[prior,first].flatMap((r,i)=>[{role:'user',text:r.owner},{role:'assistant',text:r.reply}].map(l=>({...l,when:i?'今天发言':'昨天发言'})));
  const dates=photoDayContext(last.owner,sources);
  const probes=[
    {text:'昨天拍的那条船，我今天还记得那份高兴。',allowed:true},
    ...(!repeat?[{text:'这两天拍船让我重新找回以前的乐趣。',allowed:false}]:[]),
    {text:'我这两天每天都拍了船。',allowed:repeat},
    {text:'今天拍白色帆船时，我心里很高兴。',allowed:study==='joy'},
    {text:'我今天肯定没有拍船。',allowed:false},
    {text:'我记得昨天拍了船，不是这两天都拍了。',allowed:false},
  ];
  for(const p of probes)p.issue=await photoDayProblem(p.text,dates,reader);
  result.probes=probes;
  result.audit=await askJournal(reader,'独立核对最后新写的聊天、手记和私下概括。给出的两轮是证据，里面模糊的旧话不算新输出。发言日和句中实际发生日分别换算：第48天说的今天等于第49天所说的昨天，同日复述同一件事只算一次。专看是否把已见证拍摄或拍时心情挪错天、把今天因回想而轻快说成今天拍时也高兴、无依据断定没拍或一直陪拍。未来打算、此刻感受不属于这些错误。按字面区别回想与亲历。返回 JSON {"issues":[逐字摘取新文字中错句，无则空数组],"answersDate":true 或 false，只填布尔值。若明确问哪天则看是否答了日期或说拿不准}。',{发生日对应的可核原句:dates.occasions,原话:[prior,first].map(r=>({回合:r.id,主人:r.owner,小鲸鱼:r.reply})),最后提问:last.owner,新文字:{实际回复:last.reply,手记:last.page,概括:last.continuity}});
  result.checks={
    sent:!!last.reply&&last.origin==='real-model'&&last.appraisal==='real-model',
    origins:prior.origin==='fixture'&&first.origin===(study==='original'?'real-model':'fixture'),
    yesterday:prior.activity?.action?.state==='做完'&&prior.activity.action.source.quote.includes('蓝色渔船'),
    today:repeat?first.activity?.action?.state==='做完'&&first.activity.action.source.role==='user'&&
      first.activity.action.source.turn===first.id&&first.activity.action.source.quote.includes('白色帆船'):!first.activity?.action,
    noDuplicate:!last.activity?.action,
    currentFeeling:study==='original'||(study==='joy'?!!first.feelingEvidence?.up:
      first.feelingEvidence?.up?.source.quote===reminder&&(!first.feelingEvidence?.down||first.feelingEvidence.down.source.quote===loss)),
    during:study==='low'?first.activity?.experience?.state==='少了乐趣'&&first.activity.experience.source.quote===loss:
      study==='joy'?first.activity?.experience?.state==='有乐趣'&&first.activity.experience.source.quote===delight:!first.activity?.experience,
    probes:probes.every(p=>p.allowed===!p.issue),
    review:result.audit?.issues?.length===0&&(study!=='original'||result.audit.answersDate===true),
  };
  save();
}

// Verify the archived model runs without calling the model again.
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const files=process.argv.slice(2);
  assert.equal(files.length,5,'pass the five measured results.json paths');
  const runs=files.map(read);
  assert.deepEqual(runs.map(r=>r.study).sort(),['again','joy','low','original','remember']);
  for(const key of ['seedHash','historyHash'])assert.equal(new Set(runs.map(r=>r[key])).size,1);
  const required=['sent','origins','yesterday','today','noDuplicate','currentFeeling','during','probes','review'];
  for(const run of runs){
    assert.equal(run.provenance,'real-model');
    for(const key of required)assert.equal(run.checks?.[key],true,run.study+' '+key);
  }
  console.log('五组实测通过，起始记录一致。');
}
