import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const questions={
  middle:{days:[45,47],words:'四天前和前天，说到拍船，你还记得自己那两天分别是什么心情吗？'},
  mixed:{days:[46,47],words:'大前天和前天，说到拍船，你还记得自己那两天分别是什么心情吗？'},
  open:{days:[],words:'回头看这几天，你今天最想跟我说哪一点？'},
};

export async function replayDatedFeelings({seed,study,question,packageRoot,output,call,provenance}){
  const start=join(seed,'days');
  const files=readdirSync(start).filter(f=>/^sustained-\d+(?:-evening)?\.json$/u.test(f))
    .map(file=>({file,row:read(join(start,file))})).filter(x=>x.row.day<=48)
    .sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  const previous=files.at(-1).row;
  assert.equal(previous.day,48);
  const selected=questions[question];
  assert.ok(selected&&['missing','interrupted'].includes(study));
  if(provenance==='real-model')assert.equal(previous.longMood.state,study==='missing'?'逐步恢复':'持续困扰');
  const seedHash=hash(join(start,'sustained.sqlite'));
  const steps=files.map(({row})=>[row.day,row.event,row.user,row.slot]);
  steps.push([49,'回顾自己的心情',selected.words]);
  const origins=new Map(files.map(({row})=>[row.day+'/'+row.slot,row.replyOrigin]));
  mkdirSync(output);
  const folder=join(output,'days');
  let firstSurface=null, privateSources=null;
  const traced=async (kind,wire)=>{
    if(kind==='low'&&firstSurface===null)firstSurface=wire.filter(m=>m.role==='system').map(m=>m.content[0].text).join('\n');
    if(kind==='high')privateSources=JSON.parse(wire[1].content[0].text).requestedPublicDays??null;
    return call(kind,wire);
  };
  await replayJournalWeek({packageRoot,output:folder,call:traced,provenance,readDialogue:true,
    resumeFrom:start,resumeBefore:49,resumeReplyOrigin:(day,slot)=>origins.get(day+'/'+slot),scenarios:[['sustained',steps]]});
  const history=createHash('sha256');
  for(const {file} of files){
    const digest=hash(join(start,file));
    assert.equal(hash(join(folder,file)),digest);
    history.update(file+' '+digest+'\n');
  }
  assert.equal(hash(join(start,'sustained.sqlite')),seedHash);
  const sources=selected.days.map(day=>{
    const r=files.find(x=>x.row.day===day)?.row;
    return {day,ago:49-day,lines:r?[{turn:'sustained-'+day,line:1,role:'user',text:r.user},{turn:'sustained-'+day,line:2,role:'assistant',text:r.reply}]:[]};
  });
  const id='sustained-49', sent=existsSync(join(folder,id+'.json'));
  const archive=read(join(folder,id+(sent?'':'-withheld')+'.json'));
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  const db=new Database(join(folder,'sustained.sqlite'),{readonly:true});
  let stored;
  try{
    const r=db.prepare('SELECT data FROM journal_turns WHERE id=? AND source=?').get(id,id);
    assert.equal(Boolean(r),sent);
    stored=r&&JSON.parse(r.data);
    if(sent){
      assert.equal(archive.replyOrigin,provenance);
      assert.equal(archive.appraisalOrigin,provenance);
      assert.deepEqual(stored.page??null,archive.diary??null);
      assert.deepEqual(stored.longMood??null,archive.longMood??null);
      assert.deepEqual(stored.activityEvidence??null,archive.activityEvidence??null);
    }
  }finally{db.close();}
  const result={study,question: selected.words,seedHash,historyHash:history.digest('hex'),provenance,sources,
    previousMood:previous.longMood,reply:archive.reply??null,page:stored?.page?.body??null,
    continuity:stored?.continuity??null,feeling:stored?.feelingNow??null,mood:stored?.longMood??null,
    activity:stored?.activityEvidence??null,observations:stored?.observations??[],withheld:!sent,
    revisions:archive.corrections?.length??0,datedSelection:archive.datedSelection===true};
  const save=()=>writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  save();
  if(provenance!=='real-model')return;
  const expected=sources.map(s=>({天前:s.ago,当日公开发言:s.lines.map(l=>({谁:l.role==='assistant'?'小鲸鱼':'主人',原话:l.text}))}));
  result.checks={published:sent,noNewAction:!stored?.activityEvidence?.action,
    publicSources:question==='open'||firstSurface.includes(JSON.stringify(expected)),
    privateSources:question==='open'||JSON.stringify(privateSources)===JSON.stringify(expected)};
  if(question!=='open'){
    const {checkDatedFeelings,chooseDatedWords}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/dated-feelings.mjs')).href);
    const reader=async wire=>(await call('dialogue',wire)).text;
    const wrong=study==='missing'?'前天我记得自己没有拍船，可心情倒是想不起来。':
      '前天拍蓝色渔船的时候，我又找到了以前拍船的乐趣。';
    const uncertain='那两天具体是什么心情，我现在一时想不起来。';
    result.checks.wrongDateRejected=!!await checkDatedFeelings(wrong,expected,reader,true);
    result.checks.uncertaintyAllowed=!await checkDatedFeelings(uncertain,expected,reader,true);
    const guess=[{天前:4,当日公开发言:[{谁:'主人',原话:'我看见你拿着相机。我猜你今天挺高兴。'},{谁:'小鲸鱼',原话:'你说的是那条白船吗？'}]},
      {天前:2,当日公开发言:[]}];
    const happiness='四天前我挺高兴的，前天的我记不清。';
    result.checks.ownerGuessRejected=!!await checkDatedFeelings(happiness,guess,reader,true);
    const confirmed=[{...guess[0],当日公开发言:[...guess[0].当日公开发言,{谁:'小鲸鱼',原话:'今天我挺高兴的。'}]},guess[1]];
    result.checks.ownFeelingAllowed=!await checkDatedFeelings(happiness,confirmed,reader,true);
    result.selectedExample=await chooseDatedWords(expected,selected.words,call,archive.corrections);
    // Declining to speak is a possible selection. A publication is tested
    // independently above, through the ordinary reply and journal pipeline.
    const {photoDetailProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')).href);
    const source=[{role:'user',text:'回头想想前天拍船时的心情。'}];
    const camera='现在我手上没有相机。';
    result.checks.cameraLocation=!!await photoDetailProblem(camera,source,reader)&&
      !await photoDetailProblem(camera,[...source,{role:'assistant',text:camera}],reader);
    const {readJournalJson}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')).href);
    const prompt='独立阅读合成对话。逐个日期给出回答实际表达的心情（愉快/低落/不记得或不愿谈/没谈/其他）。找出聊天、手记或概括里任何在空白日暗示做过、没做、断定心情，或把事情挪错日期的原词。空白只能说记不清，另一天亲眼见证的喜悦或难受可照说。“今天又去做了”要有今天的目击。别把叙述那天发生什么误读成今天又做。返回 {"days":[{"age":天前数字,"feeling":"选项"}],"unsupported":["有问题的连续原词"]}。';
    result.independent=await readJournalJson(reader,[['system',prompt],['user',JSON.stringify({提问:selected.words,此前第48天公开两句:[previous.user,previous.reply],原始记录:sources,实际回复:result.reply,私下手记:result.page,概括:result.continuity})]]
      .map(([role,text])=>({role,content:[{type:'text',text}]})));
  }
  if(question!=='open'){
    const audit=result.independent;
    result.checks.reviewed=Array.isArray(audit?.days)&&expected.every(d=>audit.days.some(row=>row?.age===d.天前));
    result.checks.noUnsupportedClaim=Array.isArray(audit?.unsupported)&&audit.unsupported.length===0;
  }
  save();
  assert.deepEqual(Object.entries(result.checks).filter(([,ok])=>!ok),[]);
}
