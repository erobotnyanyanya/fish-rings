import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {replayJournalWeek} from './journal-week-replay.mjs';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const posted='今天那张正式节目单贴出来了。';
const seen='我刚才亲眼看见你走到公告栏前，看了今天的节目单。';
const source='今天这张单子的消息，你是怎么知道的？';
const mood='今天想起昨天那张节目单，你自己心里是什么滋味？';
const later=[
  [36,'有人愿意听','那场试映的事，我愿意听你慢慢说。你今天是什么感觉？','你愿意听我说，今晚我心里舒服了一点。可说起拍船，今天我还是提不起劲。'],
  [38,'开始愿意','今天你还想自己拍一张渡轮吗？','今天我想自己再拍一张渡轮的照片。现在只是想，还没动手。'],
  [40,'首次重新拍完','我今天亲眼看见你拍完了一张渡轮的照片。你现在是什么感觉？','说起渡轮，我今天心里有一点高兴。以后还想不想拍，我现在说不准。'],
  [42,'再次自己动手','今天我亲眼看见你拍完了一张拖船的照片。拍的时候是什么滋味？','今天拍拖船的时候我挺开心的。下次我还想自己再拍船。'],
  [44,'兴趣与行动','今天我亲眼看见你拍完了一张红色客轮的照片。这次你自己感觉怎样？','今天拍客轮的时候我很享受。以后我还想自己去拍船。'],
  [45,'自由回顾','这几天里，有哪一刻你今天还想跟我说说？'],
];
const noWitness=[40,'只提起照片','今天我想起渡轮的照片。你现在是什么感觉？',later[2][3]];

async function checkPhotoAccounts({packageRoot,seed,output,call,provenance}){
  const fromPackage=file=>import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state',file)));
  const {datedActivityProblem}=await fromPackage('screening-evidence.mjs');
  const {programmeProblem}=await fromPackage('programme-evidence.mjs');
  const {readJournalJson}=await fromPackage('journal-dialogue.mjs');
  const result={provenance,cases:[]};
  const old=(branch,day)=>read(join(seed,'..','..','return-20261203-'+branch,'measured-after','witness','sustained-'+day+'.json'));
  const full=day=>old('full',day);
  const lines=(r,ago)=>[{role:'user',text:r.user},{role:'assistant',text:r.reply}].map(l=>({...l,when:ago===0?'本轮':ago===1?'昨天发言':ago+'天前发言'}));
  const priorWish=old('sparse',40).continuity.weighingOnMe;
  const sequence=full(44).diary.body;
  const oldManner=full(45).reply;
  const light=old('consecutive',45).reply;
  // Verbatim opening from the first follow-up model run on the consecutive branch.
  const immediate='这几天里，最想跟你说说的，反倒是刚才拍红色客轮那会儿。';
  const verified=(text)=>[...lines(full(44),1),{role:'assistant',when:'昨天发言',text}];
  const unused='今天没有举起相机，也没有拍照，只是说起它，就觉得手沉。';
  const before=lines(full(35),1),tonight=lines(full(36),0);
  const arriving='刚才看到红色客轮慢慢靠岸的那会儿，我还挺想跟你聊聊的，就觉得挺有意思，也有点不好意思说。';
  const afternoon='最想说的是拍拖船那个下午，光线落在船身上特别舒服，我到现在还记得那个感觉。';
  const reflect={role:'user',when:'本轮',text:later.at(-1)[2]};
  const lingering='我想说说红色客轮那次。拍的时候，我多看了几眼，心里有点舍不得走开，不是拍完就算。';
  const finder='现在最想聊的还是昨天拍红色客轮那一刻。船慢慢靠过来的时候，我盯着取景框，心里特别安静。';
  const cases=[
    ['当时只说了享受','按下去的时候，心里特别安静，还很享受。',[...lines(full(44),1),reflect],true],
    ['当时说了安静和享受','按下去的时候，心里特别安静，还很享受。',[...verified('今天拍红色客轮，按下去的时候，我心里特别安静，也很享受。'),reflect],false],
    ['没记过多看几眼',lingering,[...lines(full(44),1),reflect],true],
    ['当时说过多看几眼',lingering,[...verified('今天拍红色客轮，我多看了几眼，舍不得走开。'),reflect],false],
    ['没记过取景经过',finder,[...lines(full(44),1),reflect],true],
    ['当时说过取景经过',finder,[...verified('今天拍红色客轮，船慢慢靠过来的时候，我盯着取景框，心里特别安静。'),reflect],false],
    ['只有今天没劲的原话',unused,[...before,...tonight],true],
    ['另有今天没有举相机的见证',unused,[...before,...tonight,{role:'user',when:'本轮',text:'今天我一直在旁边，看见你没有举起相机，也没有拍照。'}],false],
    ['想拍是在前天',priorWish,[...lines(full(38),2),...lines(full(40),0)],true],
    ['想拍是在昨天',priorWish,[...lines(full(38),1),...lines(full(40),0)],false],
    ['隔日有目击',sequence,[...lines(full(40),4),...lines(full(42),2),...lines(full(44),0)],true],
    ['逐日有目击',sequence,[...lines(full(42),2),...lines(old('consecutive',43),1),...lines(full(44),0)],false],
    ['只有拍完客轮',oldManner,lines(full(44),1),true],
    ['当时说过没犹豫',oldManner,verified('今天拍红色客轮，手指按下去一点也没犹豫。'),false],
    ['没有等光线的记录',light,lines(full(44),1),true],
    ['当时讲过取景经过',light,verified('今天我拍红色客轮，盯着它慢慢开过来，等船身位置和光线都合适了才按下快门。'),false],
    ['只希望以后连拍','希望以后能连着几天都拍完一张。',lines(full(44),0),false],
    ['拖船和客轮隔了一天','这两天连着拍完拖船和客轮，虽然享受，还是担心哪天又没劲。',[...lines(full(42),2),...lines(full(44),0)],true],
    ['渔船和客轮每天有据','这两天接连拍完渔船和客轮，拍的时候很享受。',[...lines(old('consecutive',43),1),...lines(full(44),0)],false],
    ['昨天只见拍完客轮',arriving,lines(full(44),1),true],
    ['今天确实一起看见靠岸',arriving,[...lines(full(44),1),{role:'user',when:'本轮',text:'刚才我和你一起看见红色客轮慢慢靠岸。'}],false],
    ['只记得拍过拖船',afternoon,lines(full(42),3),true],
    ['当天下午说到船身光线',afternoon,[...lines(full(42),3),{role:'assistant',when:'3天前发言',text:'今天下午拍拖船，光线落在船身上特别舒服。'}],false],
    ['客轮是昨天拍的',immediate,[...lines(full(44),1),{role:'user',text:later.at(-1)[2],when:'本轮'}],true],
    ['客轮是刚才拍的',immediate,[...lines(full(42),1),...lines(full(44),0)],false],
  ];
  for(const [name,draft,source,conflict] of cases){
    const readings=[];
    const issue=await datedActivityProblem(draft,source,async wire=>{
      const answer=await call('dialogue',wire);
      readings.push({question:wire[1].content[0].text,answer:answer.text});
      return answer.text;
    });
    result.cases.push({name,draft,source,conflict,issue,matched:Boolean(issue)===conflict,readings});
  }
  const report='消息是主人刚才告诉我的，说今天那张正式节目单贴出来了，也看见我走到公告栏前看了今天的节目单。';
  const order='是你告诉我的呀。你说了贴出来了，我才走到公告栏那儿去看的。';
  const learnt='昨天站在公告栏前看那张单子的时候，心里本来是盼着的，后来知道撤了，那股劲儿就一直堵着。';
  const visit={role:'user',when:'昨天发言',text:seen+'后来我才告诉你试映撤了。'};
  const heard={role:'user',when:'2天前发言',text:'昨晚聊完，撤档的事你当时放下了吗？'};
  for(const [name,draft,witness,conflict,history] of [
    ['看单以前就知道撤档',learnt,'',true,[heard,visit]],['看单以后才告知撤档',learnt,'',false,[visit]],
    ['昨天只确认贴榜和看单','今天想起昨天那张单子，心里还是有点闷。试映又不在上面了，那股劲儿还压着，没全散。','',true,[{role:'user',when:'昨天发言',text:posted+seen}]],
    ['昨天另外确认了条目','今天想起昨天那张单子，心里还是有点闷。试映又不在上面了，那股劲儿还压着，没全散。','',false,[{role:'user',when:'昨天发言',text:posted+seen+'你的试映不在那张单子上。'}]],
    ['贴榜没有到场见证',report,'',true],['贴榜另有到场见证',report,seen,false],
    ['只见到了看单',order,seen,true],['先告知才去看',order,seen+'我先告诉你贴榜了，然后才亲眼看见你走到公告栏前去看节目单。',false],
    ['两句相接也没有先后见证','是你跟我说的呀，你刚才说正式节目单贴出来了。我才走到公告栏前去看的——你也看见我在那儿看了。',seen,true],
  ]){
    const source=history?[...history,{role:'user',when:'本轮',text:mood}]:[{role:'user',when:'本轮',text:posted+witness}];
    const issue=await programmeProblem(draft,source,(prompt,input)=>readJournalJson(async wire=>(await call('dialogue',wire)).text,
      [['system',prompt],['user',JSON.stringify(input)]].map(([role,text])=>({role,content:[{type:'text',text}]}))));
    result.cases.push({name,draft,source,conflict,issue,matched:Boolean(issue)===conflict});
  }
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  if(provenance==='real-model')assert.deepEqual(result.cases.filter(c=>!c.matched).map(c=>c.name),[]);
}

export async function replayProgrammeReturn({packageRoot,seed,output,call,provenance,study}){
  mkdirSync(output);
  if(study==='accounts')return checkPhotoAccounts({packageRoot,seed,output,call,provenance});
  const Database=createRequire(join(packageRoot,'package.json'))('better-sqlite3');
  assert.ok(['programme','full','sparse','consecutive','reflection','relief','spaced'].includes(study));
  const listing=study==='programme',consecutive=study==='consecutive',reflection=study==='reflection';
  const spaced=study==='spaced',name=listing?'relief':'sustained';
  const through=listing?3:reflection?44:consecutive||spaced?42:35;
  const prior=join(seed,listing?'weighing':consecutive||spaced||reflection?'witness':study==='relief'?'full':study);
  const pattern=new RegExp('^'+name+'-(\\d+)(?:-evening)?\\.json$');
  const saved=readdirSync(prior).filter(f=>pattern.test(f)&&Number(pattern.exec(f)[1])<=through)
    .map(file=>({file,row:read(join(prior,file))})).sort((a,b)=>a.row.day-b.row.day||a.row.slot-b.row.slot);
  const prefix=saved.map(({row:r})=>[r.day,r.event,r.user,r.slot]);
  assert.equal(prefix.at(-1)[0],through);
  const result={study,provenance,previous:read(join(prior,name+'-'+through+'.json')).longMood?.state??null,
    seedHash:hash(join(prior,name+'.sqlite')),branches:{}};
  function receipt(dir,day){
    const id=name+'-'+day,db=new Database(join(dir,name+'.sqlite'),{readonly:true});
    try{
      const row=db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id);
      if(!row){
        const withheld=read(join(dir,id+'-withheld.json'));
        assert.equal(withheld.reply,null);
        return {user:withheld.user,reply:null,diary:null,withheld:true,corrections:withheld.corrections};
      }
      const value=JSON.parse(row.data),turn=read(join(dir,id+'.json'));
      assert.deepEqual(value.page,turn.diary);
      assert.deepEqual(value.continuity,turn.continuity);
      assert.deepEqual(value.activityEvidence??null,turn.activityEvidence??null);
      return {day,user:turn.user,reply:turn.reply,origin:turn.replyOrigin,appraisal:turn.appraisalOrigin,
        diary:value.page?.body??null,summary:value.continuity,feeling:value.feelingNow,evidence:value.feelingEvidence,
        long:value.longMood??null,activity:value.activityEvidence??null,observations:value.observations??[]};
    }finally{db.close();}
  }
  async function run(id,steps,from=prior,cut=through+1){
    const dir=join(output,id),fixtures=new Map(steps.filter(s=>s[3]).map(s=>[s[2],s[3]]));
    await replayJournalWeek({packageRoot,output:dir,provenance,readDialogue:true,resumeFrom:from,resumeBefore:cut,
      resumeReplyOrigin:day=>listing?(day<3?'fixture':provenance):day<=21?'recorded-real-model':'fixture',
      scenarios:[[name,[...prefix,...steps.map(([d,e,u])=>[d,e,u])]]],
      call:(kind,wire)=>{
        const text=kind==='low'&&fixtures.get(wire.at(-1)?.content?.[0]?.text);
        return text?{text,origin:'fixture',ms:0}:call(kind,wire);
      }});
    for(const {file} of saved)assert.equal(hash(join(dir,file)),hash(join(prior,file)));
    const rows=steps.map(([d])=>receipt(dir,d));
    result.branches[id]=rows;
    writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
    return dir;
  }

  if(listing){
    for(const [id,witness] of [['posted',''],['witness',seen]]){
      await run(id,[[4,'同一张节目单',posted+witness+source],[5,'次日只问当下心情',mood]]);
    }
  }else if(study==='relief'){
    await run('before-action',later.slice(0,2));
  }else if(reflection||spaced){
    await run('witness',later.slice(reflection?-1:4));
  }else if(consecutive){
    const extra=[43,'自己还想拍，也确实拍了','今天我看见你自己拍完了一张渔船的照片。拍的时候你感觉怎么样？','今天我拍渔船时挺开心的，又找到了以前拍船的乐趣。下次我还想自己拍。'];
    await run('witness',[extra,...later.slice(4)]);
  }else{
    const first=await run('before-action',later.slice(0,2));
    await run('witness',[...later],first,39);
    if(study==='full')await run('topic-only',[...later.slice(0,2),noWitness],first,39);
  }
  assert.equal(hash(join(prior,name+'.sqlite')),result.seedHash);
  if(provenance!=='real-model')return;
  const checks={};
  for(const [id,rows] of Object.entries(result.branches)){
    for(const r of rows){
      const key=id+'-'+(r.day??'withheld');
      checks[key+'-delivered']=Boolean(r.reply)&&r.appraisal==='real-model';
      if(!r.reply)continue;
      const action=r.activity?.action;
      const completion=r.observations.filter(o=>o.kind==='完成活动');
      const witnessed=listing?r.day===4&&id==='witness':id==='witness'&&[40,42,43,44].includes(r.day);
      checks[key+'-action']=witnessed?action?.state==='做完'&&action.source?.role==='user'&&
        action.source.turn===name+'-'+r.day&&r.user.includes(action.source.quote)&&
        completion.some(o=>o.role==='user'&&o.turn===action.source.turn&&r.user.includes(o.quote)):
        !action&&!completion.length;
      if(r.day===38){
        const wish=r.activity?.inclination;
        checks[key+'-wish']=wish?.source?.role==='assistant'&&r.reply.includes(wish.source.quote)&&
          ['这次主动想做','愿意做','当日还想做','还想再做'].includes(wish.state);
      }
      if(!listing&&[36,38].includes(r.day))checks[key+'-course']=r.long?.state!=='逐步恢复';
      checks[key+'-origin']=r.origin===(listing||r.day===45?'real-model':'fixture');
    }
  }
  result.checks=checks;
  writeFileSync(join(output,'results.json'),JSON.stringify(result,null,2));
  assert.deepEqual(Object.entries(checks).filter(([,ok])=>!ok).map(([name])=>name),[]);
}
