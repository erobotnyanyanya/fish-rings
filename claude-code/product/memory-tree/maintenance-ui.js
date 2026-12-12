const $=id=>document.getElementById(id);
let catalog=null;
let workspace=window.FishWorkspace?.initial??'own',state,job=null,compact=null,busy=false,sourceLimit=50;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;if(['button','input','select','textarea'].includes(tag))n.disabled=busy;return n;};
async function api(route,data={}){const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...data,workspace})});const b=await r.json();if(!r.ok)throw Error(b.error??'操作没有完成，请刷新后重试。');return b;}
function availability(){document.querySelectorAll('button,input,select,textarea').forEach(b=>b.disabled=busy||b.dataset.pinLimit==='true');document.querySelectorAll('#sources input').forEach(b=>{const s=state?.originals.find(o=>o.eventId===b.value);b.disabled=busy||s?.corrected||s?.organizable===false;});$('prepare').disabled=busy||!state?.originals.length;$('review').disabled=busy||!job?.nodes?.length||['published','publishing'].includes(job.status);$('publish').disabled=busy||!job?.nodes?.length||job.status==='published';
 $('publish').textContent=job?.status==='previewed'&&job.duplicates?.length?'保留重复项并加入记忆树':'确认加入记忆树';
 if(job?.status==='publishing')document.querySelectorAll('#candidates input,#candidates textarea,#candidates button').forEach(e=>e.disabled=true);$('compactApply').disabled=busy||!compact;$('compactPreview').disabled=busy||!$('compactSession').value;}
async function action(fn){if(busy)return;busy=true;availability();$('status').textContent='正在处理…';try{await fn();}catch(e){$('status').textContent=window.FishWorkspace.errorMessage(e.message);}finally{busy=false;availability();}}
let activeTab;
function activate(tab){for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===tab));for(const p of document.querySelectorAll('.manage-section'))p.classList.toggle('hidden',p.id!==tab);activeTab=tab;}
async function openTab(tab){activate(tab);if(tab==='files'||tab==='imagine'){clearComparison();await files(false);}if(tab==='context')await sessions();}
function showPendingCount(){$('pending').textContent=state.originals.length?`${state.pending} 条待整理；当前载入 ${state.originals.length} 条可读原话${state.complete?'':'，尚未读完整个档案'}。${state.reminder?'已经达到你设置的提醒数量。':''}`:'还没有原话。可以先记录一段，或切到“先看示例”。';}
function renderSources(){originResult.replaceChildren();const list=$('sources');list.replaceChildren();for(const s of state.originals.slice(0,sourceLimit)){const label=node('label',undefined,'source-option');const c=document.createElement('input');c.type='checkbox';c.value=s.eventId;c.disabled=s.corrected||s.organizable===false;const text=node('span');text.append(node('small',s.organizable===false?'伙伴档案：请到身份页修改':s.corrected?'已更正，不能当作新依据':s.organized?'已整理，可再次核对':'待整理'),node('span',s.displayText??s.text,'source-text'));label.append(c,text);list.append(label);}
 $('moreSources').classList.toggle('hidden',state.originals.length<=sourceLimit);showPendingCount();
 $('probeSource').replaceChildren(new Option('检查能否找到这条记忆',''));for(const s of state.originals)$('probeSource').append(new Option((s.suggestedText??s.displayText??s.text).slice(0,80),s.eventId));}
function renderJobs(){$('jobs').replaceChildren();for(const j of state.jobs){const b=node('button',`${new Date(j.createdAt).toLocaleString()} · ${({prepared:'待整理',previewed:'待确认',publishing:'发布待确认',published:'已发布'})[j.status]}`,'history-item');b.onclick=()=>action(async()=>{job=await api('manage/inspect',{id:j.id});renderJob();$('status').textContent=job.status==='published'?`已发布为第 ${job.publication.generation} 版。`:'已载入，核对后可继续。';});$('jobs').append(b);}}
function invalidatePreview(){job.status='prepared';delete job.previewHash;delete job.duplicates;for(const tag of $('candidates').querySelectorAll('[data-duplicate]'))tag.remove();$('preview').classList.add('hidden');availability();}
function renderJob(){
 const list=$('candidates'),review=$('proposalReview');list.replaceChildren();review.replaceChildren();$('preview').classList.add('hidden');
 if(!job||job.status==='published'){$('candidateHint').textContent=job?'这次整理已经发布，原话和旧版本都保留。':'选好原话，点「生成记忆草稿」。';return;}
 const r=job.organization?.review;
 if(r){
  review.append(node('p','引用已逐字核对，含义仍待你判断。','review-lead'));
  if(r.partial)review.append(node('p','本次只提供了部分原话片段，不能据此判断整份资料。','notice'));
  if(r.duplicates.length)review.append(node('p',`${r.duplicates.length} 条内容与引用完全相同的候选已归在一起；相似经历仍分开。`,'muted'));
  if(r.questions.length){review.append(node('h3','还没弄清楚的事'));const ul=node('ul');for(const q of r.questions)ul.append(node('li',q));review.append(ul);}
  if(r.held.length){const d=node('details'),s=node('summary',`${r.held.length} 条临时感受暂不收入长期记忆`);d.append(s);for(const c of r.held)d.append(node('p',c.text,'prose'));review.append(d);}
 }
 $('candidateHint').textContent=job.nodes.length?`${job.nodes.length} 条草稿。请核对人物和时间；移除草稿会保留原话。`:'这份草稿是空的，可以重新选择原话。';
 for(const [index,n]of job.nodes.entries()){
  const box=node('article',undefined,'candidate-edit'),head=node('div',undefined,'candidate-head');
  head.append(node('h3',`候选 ${index+1}`));
  const duplicate=job.duplicates?.find(d=>d.index===index);
  if(duplicate){
   const tag=node('span',duplicate.existingPath?'与已有记忆重复':`与候选 ${duplicate.candidateIndex+1} 重复`,'chip');
   tag.dataset.duplicate='';head.append(tag);
  }
  const remove=node('button','移除这条候选');remove.setAttribute('aria-label','移除候选 '+(index+1));remove.onclick=()=>{job.nodes=job.nodes.filter(x=>x!==n);invalidatePreview();renderJob();availability();$('candidateHint').focus();$('status').textContent='已从本次候选移除，尚未发布。原话仍保留。';};head.append(remove);box.append(head);
  const p=n.provenance;
  if(p?.classification){box.append(node('p',({report:'原话整理',interpretation:'可能的理解',plan:'尚未完成的计划'})[p.classification],'candidate-kind'),node('p',`候选标注：${p.subject} · ${p.time}（请核对）`,'muted'));}
  for(const [key,label,type]of [['title','记忆标题','input'],['topic','主题，如 生活/约定','input'],['text','准备记住的内容','textarea']]){const id='edit-'+index+'-'+key,caption=node('label',label),input=node(type);caption.htmlFor=id;input.id=id;input.value=n[key];if(type==='textarea')input.rows=5;input.maxLength=key==='text'?65536:key==='title'?150:163;input.oninput=()=>{n[key]=input.value;invalidatePreview();};box.append(caption,input);}
  if(p?.evidence?.length){const citations=node('div',undefined,'candidate-quotes');citations.append(node('h4','整理时引用的原话'));for(const b of p.evidence){citations.append(node('small',({user:'你的原话',assistant:'伙伴当时的回应，不能独立证明事实',source:'资料原文'})[b.speaker]??'资料原文'),node('blockquote',b.quote,'prose'));}box.append(citations);}
  const d=node('details'),s=node('summary','展开完整来源');d.append(s);for(const id of n.sourceIds){const original=job.sources.find(o=>o.eventId===id);d.append(node('p',original?.displayText??original?.text??'来源不可用','prose'));}box.append(d);list.append(box);
 }
 if(['previewed','publishing'].includes(job.status)){$('preview').classList.remove('hidden');$('preview').textContent=(job.status==='publishing'?'上次发布未确认，可重试同一预览。':'')+`将新增 ${job.nodes.length} 条记忆。原话出处已检查，请核对草稿有没有记对。旧记忆和原话保留。`+(job.duplicates?.length?`其中 ${job.duplicates.length} 条与已有记忆或本批候选完全重复，可以移除，也可以保留。`:'');}
}
// Only show the notes and connections returned for the chosen conversation.
let mapRead=0;
const noteMap=$('companionNoteMap'),mapScope=$('noteMapScope'),mapBody=$('noteMapBody');

function resetNoteMap(){
 ++mapRead;
 noteMap.open=false;
 mapBody.replaceChildren();
 mapScope.replaceChildren(new Option('主人 QQ 私聊',''));
 $('noteMapScopeHint').hidden=true;
}

function noteStatus(item){
 if(item.joined===true)return '已加入记忆树';
 if(item.joined===false)return '仅存为随手记';
 return '收入状态待核对';
}

function noteExcerpt(text){
 const line=text.trim().split(/\r?\n/u)[0],chars=Array.from(line);
 return chars.length>28?chars.slice(0,28).join('')+'…':line;
}

function renderNoteMap({items,links,lastRun,history},runId){
 if(!Array.isArray(items)||!Array.isArray(links))throw Error('invalid_note_map');
 const content=document.createDocumentFragment();
 const byId=new Map(),groups=new Map();
 for(const item of items){
  if(!item||typeof item.id!=='string'||typeof item.text!=='string'||!item.text.trim()||byId.has(item.id))continue;
  if(item.origin&&item.origin!=='companion')continue;
  byId.set(item.id,item);
  const group=item.group||'未分组';
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(item);
 }
 if(lastRun){
  const label=node('label','查看哪一次整理'),runs=node('select');
  runs.append(new Option('最新结果',''));
  for(const run of history??[])runs.append(new Option(FishWorkspace.runDescription(run),run.id));
  runs.value=runId||'';runs.onchange=()=>void readNoteMap(false,runs.value);
  if(runs.options.length>1){label.append(runs);content.append(label);}
  content.append(node('p',FishWorkspace.runDescription(lastRun)+' · 留下 '+(lastRun.jobs??[]).length+' 份整理草稿','note-map-status'));
 }
 if(!byId.size){
  mapBody.replaceChildren(content,node('p','这段聊天里还没有她选出来的随手记。','muted'));
  return;
 }
 content.append(node('h3','她选出的随手记'));
 for(const [group,notes] of groups){
  const section=node('section',undefined,'note-map-group');
  section.append(node('h4',group));
  const list=node('ul');
  for(const item of notes){
   const row=node('li');
   row.append(node('p',item.text,'note-map-text'),node('small',noteStatus(item),'note-map-status'));
   if(item.reason)row.append(node('p','她选这条的理由：'+item.reason,'note-map-reason'));
   if(item.evidence?.length){const refs=node('details');refs.append(node('summary','核对原话'));for(const ref of item.evidence)if(ref.quote)refs.append(FishWorkspace.evidenceBlock(ref));row.append(refs);}
   list.append(row);
  }
  section.append(list);content.append(section);
 }
 content.append(node('h3','她写下的联系'));
 let count=0;
 for(const link of links){
  const left=byId.get(link?.from),right=byId.get(link?.to);
  if((link.kind&&link.kind!=='companion')||!left||!right||left===right)continue;
  const edge=node('details',undefined,'note-map-link'),head=node('summary');
  const pair=node('span',undefined,'note-map-pair');
  const line=node('span',undefined,'note-map-line');line.setAttribute('aria-hidden','true');
  pair.append(node('span',noteExcerpt(left.text)),line,node('span',noteExcerpt(right.text)));
  head.append(pair);head.setAttribute('aria-label','查看「'+noteExcerpt(left.text)+'」和「'+noteExcerpt(right.text)+'」的联系');
  edge.append(head);
  if(link.reason)edge.append(node('p',link.reason,'note-map-explanation'));
  else edge.append(node('p','这条联系还没有写理由。','muted'));
  const originals=node('div',undefined,'note-map-originals');
  for(const item of [left,right]){
   const quote=node('figure');
   quote.append(node('figcaption','随手记原文 · '+noteStatus(item)),node('blockquote',item.text,'note-map-text'));
   originals.append(quote);
  }
  edge.append(originals);content.append(edge);count++;
 }
 if(!count)content.append(node('p','这些随手记之间还没有可核对的联系。','muted'));
 mapBody.replaceChildren(content);
}

async function readNoteMap(reloadScopes=false,runId=''){
 const request=++mapRead;
 if(!noteMap.open||workspace!=='own')return;
 const current=()=>request===mapRead&&noteMap.open&&workspace==='own';
 mapBody.replaceChildren(node('p','正在读取整理结果…','muted'));
 const sessionId=mapScope.value;
 if(reloadScopes){
  const hint=$('noteMapScopeHint');
  try{
   const {sessions,qqOwnerSession}=await api('ordinary/state');
   if(!current())return;
   const choices=FishWorkspace.chatOptions({sessions,qqOwnerSession});
   mapScope.replaceChildren(...choices);
   hint.hidden=true;
   if(sessionId&&!choices.some(choice=>choice.value===sessionId)){
    mapScope.add(new Option('原先选择的聊天已不可用',sessionId));
    mapScope.value=sessionId;
    mapBody.replaceChildren(node('p','这段聊天暂时无法查看。请选择其他聊天。','muted'));return;
   }
   mapScope.value=sessionId;
  }catch{
   if(!current())return;
   hint.hidden=false;hint.textContent='普通聊天列表暂时读不到，可以刷新重试。';
  }
 }
 try{
  const result=await api('manage/companion-note-map',{...(sessionId?{sessionId}:{}),...(runId?{runId}:{})});
  if(current())renderNoteMap(result,runId);
 }catch{
  if(current())mapBody.replaceChildren(node('p','整理结果暂时读不到，请点「刷新整理结果」重试。','muted'));
 }
}
noteMap.ontoggle=()=>{if(noteMap.open)void readNoteMap(true);else{++mapRead;mapBody.replaceChildren();}};
mapScope.onchange=()=>void readNoteMap();
$('reloadNoteMap').onclick=()=>void readNoteMap(true);

let notePages=[null],nextNotePage=null;
async function showWhaleNotes(){
 const list=$('whaleNoteList'),own=workspace==='own';
 $('whaleNotes').classList.toggle('hidden',!own);
 list.replaceChildren();
 $('newerWhaleNotes').classList.toggle('hidden',notePages.length<2);
 $('olderWhaleNotes').classList.add('hidden');
 nextNotePage=null;
 if(!own){resetNoteMap();return;}
 const before=notePages.at(-1);
 let result;
 try{result=await api('manage/companion-notes',before===null?{}:{before});}
 catch(e){list.append(node('p','随手记暂时没能读出来，可以点「刷新随手记」重试。','muted'));return false;}
 for(const item of result.items){
  const row=node('article',undefined,'whale-note');
  const time=node('time',new Date(item.at).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}),'muted');
  time.dateTime=new Date(item.at).toISOString();
  const words=node('p',item.text,'whale-note-words');
  const keep=item.joined?node('strong','已加入记忆树','chip'):node('button','加入记忆树','primary');
  if(!item.joined)keep.onclick=()=>action(async()=>{
   await api('manage/keep-companion-note',{sourceId:item.id,confirm:true});
   const source=state?.originals.find(o=>o.eventId===item.id);
   if(source&&!source.organized){
    source.organized=true;state.pending--;state.reminder=state.settings.remind&&state.pending>=state.settings.threshold;
    const check=[...$('sources').querySelectorAll('input')].find(c=>c.value===item.id);
    if(check)check.closest('label').querySelector('small').textContent='已整理，可再次核对';
    showPendingCount();
   }
   const saved=node('strong','已加入记忆树','chip');
   saved.tabIndex=-1;keep.replaceWith(saved);saved.focus({preventScroll:true});
   if(noteMap.open)void readNoteMap();
   $('status').textContent='这条随手记已加入记忆树，可以按「伙伴随手记」找回。';
  });
  row.append(time,words,keep);list.append(row);
 }
 if(!result.items.length)list.append(node('p','这里还没有可查看的随手记。','muted'));
 nextNotePage=result.next;
 $('olderWhaleNotes').classList.toggle('hidden',nextNotePage===null);
 return true;
}
$('reloadWhaleNotes').onclick=()=>action(async()=>{notePages=[null];$('status').textContent=await showWhaleNotes()?'随手记已刷新。':'随手记读取失败，请重试。';});
$('olderWhaleNotes').onclick=()=>action(async()=>{notePages.push(nextNotePage);$('status').textContent=await showWhaleNotes()?'已显示更早的随手记。':'随手记读取失败，请重试。';});
$('newerWhaleNotes').onclick=()=>action(async()=>{notePages.pop();$('status').textContent=await showWhaleNotes()?'已返回上一页随手记。':'随手记读取失败，请重试。';});
async function refresh(){await showWhaleNotes();state=await api('manage/state');renderSources();renderJobs();$('confirmOrganize').hidden=state.settings.autoOrganize;for(const key of ['autoOrganize','dreamOnCompaction','doctorProgress','doctorFollowUps','doctorRelated'])$(key).checked=state.settings[key];$('dreamSteps').value=state.settings.dreamSteps;$('remind').checked=state.settings.remind;$('threshold').value=state.settings.threshold;$('modules').replaceChildren();for(const m of state.modules){const r=node('div',undefined,'module-row');r.append(node('strong',m.name),node('span',m.status,'chip'),node('p',m.detail,'muted'));$('modules').append(r);}$('commands').replaceChildren();for(const c of state.commands){const b=node('button',c.command);b.title=c.label;b.onclick=()=>action(()=>command(c.command));$('commands').append(b);}}
async function files(rebuild){const r=await api('manage/files',{rebuild});$('fileStatus').textContent=r.recompiled?'目录已重建。原话、已发布记忆及版本均未改动。':r.cache==='current'?'目录校验记录与当前版本一致。':'显示当前可读目录；可点击“重建目录”记录校验结果。';catalog=r;$('directoryText').textContent=r.markdown;$('fileRows').replaceChildren();const groups=new Map();
 for(const n of r.nodes){
  if(!groups.has(n.section))groups.set(n.section,[]);
  groups.get(n.section).push(n);
 }
 for(const [section,rows] of groups){
  const box=node('details');box.append(node('summary',section+' · '+rows.length+' 条'));
  for(const n of rows){
   const item=node('details');item.append(node('summary',n.title+' · '+n.topic));
   item.ontoggle=()=>{if(item.open && item.childElementCount===1)action(async()=>{
    const result=await api('manage/source',{snapshotId:r.snapshotId,controlHead:r.controlHead,path:n.path,source:-1});
    item.append(node('p',result.text,'prose'));addPages(item,r,n.path,-1,result.nextOffset);
    for(let i=0;i<n.sourceCount;i++)addPages(item,r,n.path,i,0,'查看原话 '+(i+1));
   });};box.append(item);
  }
  $('fileRows').append(box);
 }
 for(const key of ['compareLeft','compareRight']){
  const select=$(key);select.replaceChildren(...r.nodes.map(n=>new Option(n.section+' · '+n.title,n.path)));
 }
 if(r.nodes.length>1)$('compareRight').selectedIndex=1;
 if(!r.nodes.length)$('fileRows').append(node('p','还没有已发布记忆。先从伙伴档案或整理经历开始。'));}
function clearComparison(){
 catalog=null;$('compareResult').replaceChildren();$('dreamCondition').value='';
 for(const id of ['compareLeft','compareRight','fileRows'])$(id).replaceChildren();
}
function addPages(out,r,path,source,offset,label='继续读'){
 if(offset===null||offset===undefined)return;
 const button=node('button',label);out.append(button);
 button.onclick=()=>action(async()=>{
  const result=await api('manage/source',{snapshotId:r.snapshotId,controlHead:r.controlHead,path,source,offset});
  button.replaceWith(node('p',result.text,'prose'));addPages(out,r,path,source,result.nextOffset);
 });
}
async function comparison(dream){
 const out=$('compareResult');out.replaceChildren();
 if(!catalog||!$('compareLeft').value||$('compareLeft').value===$('compareRight').value)throw Error('请选两条不同的记忆。');
 const condition=$('dreamCondition').value.trim();
 if(dream&&!condition)throw Error('先写下你想改变的条件。');
 const result=await api('manage/compare',{left:$('compareLeft').value,right:$('compareRight').value,
  snapshotId:catalog.snapshotId,controlHead:catalog.controlHead,...(dream?{condition}:{quote:$('compareQuote').value,claimedRole:$('compareRole').value})});
 const evidence=dream?result.evidence:result;
 out.append(node('p',evidence.explanation));
 for(const entry of [evidence.left,evidence.right]){
  const details=node('details');details.open=true;details.append(node('summary',entry.title));
  entry.sources.forEach((s,i)=>{
   details.append(node('small',evidence.shared.includes(s.id)?'两边共同引用':'本条引用'),node('blockquote',s.quote,'prose'));
   details.append(node('small',s.located?'已定位到保存的段落':'未定位到具体引文，显示原件开头'));
   if(s.nextOffset!==null)addPages(details,catalog,entry.path,i,s.nextOffset);
   else if(s.located)addPages(details,catalog,entry.path,i,0,'查看完整原件');
  });out.append(details);
 }
 if(evidence.quoteProof){
  const found=evidence.quoteProof.filter(s=>s.matches.length);
  out.append(node('h3','这句话的出处'),node('p','查了 '+evidence.distinct+' 份不同原件，'+found.length+' 份有这句话。同一份原件只数一次。'));
  for(const source of evidence.quoteProof){
   const titles=[evidence.left,evidence.right].filter(e=>e.sources.some(s=>s.id===source.sourceId)).map(e=>e.title);
   const detail=node('details');detail.open=true;detail.append(node('summary',titles.join('、')+' · '+source.sourceId.slice(0,8)));
   if(!source.matches.length)detail.append(node('p',source.source==='unverified'?'此资料无法核实发言人。':'这份原件没有找到这句原话。'));
   for(const m of source.matches)detail.append(node('p',({user:'对话者',assistant:'伙伴当时的回应',document:'资料中的文字'})[m.role]),node('blockquote',m.excerpt,'prose'));
   if(source.speaker==='mismatch')detail.append(node('p','与所选说话人不符。','notice'));
   if(source.speaker==='both')detail.append(node('p','双方都说过这句话。'));
   out.append(detail);
  }
 }
 if(dream){out.append(node('h3','假设 · '+result.condition));for(const question of result.questions)out.append(node('p',question));}
}
$('compareSources').onclick=()=>action(()=>comparison(false));
$('tryDream').onclick=()=>action(()=>comparison(true));
for(const id of ['compareLeft','compareRight','dreamCondition','compareQuote','compareRole'])$(id).oninput=()=>$('compareResult').replaceChildren();
async function sessions(){const s=await api('dsh/state');$('compactSession').replaceChildren();for(const c of s.sessions)$('compactSession').append(new Option(`${c.label}（${c.seq} 轮）`,c.id));if(!s.sessions.length)$('compactSession').append(new Option('暂无会话，请先去 预览聊天内容试一轮',''));compact=null;$('compactResult').replaceChildren();}
async function command(value){const r=await api('manage/command',{command:value,scope:$('noteMapScope').value,query:$('probeQuery').value,expectedSourceId:$('probeSource').value,expectedQuote:$('probeQuote').value});if(r.url){if(globalThis.fishNavigate)fishNavigate(r.url);else location.href=r.url;return;}if(r.mode)$('mode').value=r.mode;await openTab(r.tab);$('status').textContent=(r.cycle?.summary?r.cycle.summary+' ':'')+(r.command==='/dream'?'试想仍在这一页，不整理、不发布。':r.label+'。这一步不写入正式记忆。');}
$('sleepRecent').onclick=()=>action(()=>command('/sleep'));
$('confirmOrganize').onclick=()=>action(async()=>{const scope=$('noteMapScope').value;if(!scope){$('status').textContent='请先在「查看哪段聊天」里选定这段聊天。确认不会自动发生。';return;}const r=await api('manage/organize-confirm',{scope,confirm:true});$('status').textContent=r.label==='已更新'?'这批整理已确认加入正式记忆。':'这次确认没有加入正式记忆。';});
for(const button of document.querySelectorAll('[data-tab]'))button.onclick=()=>action(async()=>{
 const tab=button.dataset.tab;
 if(!window.fishNavigate&&location.hash!=='#'+tab)history.pushState(null,'','#'+tab);
 await openTab(tab);
 $('status').textContent='';
});
if(!window.fishNavigate)window.addEventListener('hashchange',()=>{
 const tab=location.hash.slice(1);
 const known=[...document.querySelectorAll('[data-tab]')].some(button=>button.dataset.tab===tab);
 action(()=>openTab(known?tab:'organize'));
});
for(const w of ['own','example'])$(w).onclick=()=>action(async()=>{clearComparison();workspace=w;notePages=[null];window.FishWorkspace?.set(w);job=null;compact=null;sourceLimit=50;renderJob();$('doctorResult').replaceChildren();$('compactResult').replaceChildren();$('exampleNotice').classList.toggle('hidden',w!=='example');$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));await refresh();await openTab(activeTab||'organize');$('status').textContent=w==='example'?'已切到独立示例库。':'已切到你的记忆库。';});
const selected=()=>[...document.querySelectorAll('#sources input:checked')].map(x=>x.value);
$('selectPending').onclick=()=>{let count=0;document.querySelectorAll('#sources input').forEach(c=>{const s=state.originals.find(s=>s.eventId===c.value);c.checked=!s.organized&&!s.corrected&&count++<20;});};
$('moreSources').onclick=()=>{sourceLimit+=50;renderSources();};$('refresh').onclick=()=>action(async()=>{await refresh();$('status').textContent='原话列表已刷新。';});
$('prepare').onclick=()=>action(async()=>{if(!selected().length)throw Error('请至少勾选一段原话，每次最多 20 段。');job=await api('manage/prepare',{sourceIds:selected(),mode:$('mode').value});renderJob();renderJobs();$('status').textContent='候选已准备好，还没有发布。';});
async function previewJob(){
 job=await api('manage/preview',{id:job.id,nodes:job.nodes});
 renderJob();
}
$('review').onclick=()=>action(async()=>{await previewJob();$('status').textContent=job.duplicates.length?'已标出内容和来源完全相同的记忆。':'来源已核对，这批草稿没有发现重复。';});
$('publish').onclick=()=>action(async()=>{
 if(job.status==='prepared'){
  await previewJob();
  if(job.duplicates.length){
   $('status').textContent='发现重复记忆。可以移除标出的草稿，也可以选择保留。';
   return;
  }
 }
 const r=await api('manage/publish',{id:job.id,previewHash:job.previewHash,confirm:true});
 job={...job,status:'published',publication:r.publication};renderJob();await refresh();
 $('status').textContent=`已加入记忆树，保存在第 ${r.publication.generation} 版。`;
});
const originResult=$('originResult');
for(const id of ['probeSource','probeQuote','claimRole','claimDay'])$(id).addEventListener('input',()=>originResult.replaceChildren());
$('checkOrigin').onclick=()=>action(async()=>{
 originResult.replaceChildren();
 if(!$('probeSource').value||!$('probeQuote').value.trim())throw Error('请先选一段原话，再填入要核对的句子。');
 const r=await api('manage/quote-origin',{sourceId:$('probeSource').value,quote:$('probeQuote').value,claimedRole:$('claimRole').value,claimedDay:$('claimDay').value});
 const words={user:'对话者',assistant:'伙伴',document:'保存的资料'};
 if(r.matches.length)for(const m of r.matches)originResult.append(node('p',words[m.role]+' · '+m.excerpt,'source'));
 else originResult.append(node('p',r.source==='unverified'?'这份资料没有可核对的对话回执。':'在这段原话里没有找到这句完整引文。'));
 if(r.speaker==='mismatch')originResult.append(node('p','记错了说话人。'));
 if(r.speaker==='both')originResult.append(node('p','双方都说过，只凭这句分不清指哪一次。'));
 if(r.source==='document'&&r.matches.length)originResult.append(node('p','这句话出现在资料里。谁说的、哪天说的，还缺对话回执。'));
 if(r.recordedDay)originResult.append(node('p',(r.date==='mismatch'?'和选的日期不同，这句话记录于 ':'聊天记录日期为 ')+r.recordedDay+'（北京时间）。'));
 if(r.rehearsal)originResult.append(node('small','这是本地演练的对话。'));
 $('status').textContent='引文核对完成。';
});
$('doctorRun').onclick=()=>action(async()=>{const r=await api('manage/doctor',{query:$('probeQuery').value,expectedSourceId:$('probeSource').value,expectedQuote:$('probeQuote').value});const out=$('doctorResult');out.replaceChildren();out.append(node('h3',r.issues.length?'有项目需要处理':'本次基础检查未发现问题'),node('p',`检查了 ${r.readableMemories} 条可读记忆、${r.readableOriginals} 条原话；${r.pending} 条待整理。${r.coverage==='partial'?'本次仅覆盖部分档案。':''}`));for(const issue of r.issues)out.append(node('p',issue.message+(issue.path?' '+issue.path:''),'notice'));if(r.replay){const labels={found:'找到了期望原话',source_present_not_in_results:'原话仍在，记忆检索没有找到它',not_recalled:'这次问法没有找回期望原话；不代表它没有保存',source_corrected:'期望原话已更正，请换用当前来源',unscored:'已查询，未指定标准来源，不打通过分数'};out.append(node('h3',labels[r.replay.status]));if(r.replay.expectedSourceId){const rank=r.replay.related.rank;out.append(node('p',rank?'近义检索排在第 '+rank+' 位。':'近义检索前 50 条未找到当前有效的期望来源。'));}const dated=r.replay.exposure.filter(item=>item.turns);if(dated.length){const d=node('details');d.append(node('summary','比较有聊天日期的来源'));for(const item of dated){const title=r.replay.matched.find(n=>n.path===item.path)?.title??item.path;d.append(node('p',title+' · '+item.turns+' 次原始接触，原排名 '+item.baselineRank+'，试排 '+(r.replay.exposure.indexOf(item)+1)));}out.append(d);}const c=r.replay.quoteCheck;if(c){const notes={in_original:'保存的原文中有这句话。',only_in_reading:'这句话只出现在整理稿里。',absent:'这份来源和引用它的整理稿中均未找到这句话。',unattributed:'这是一份结构化记录，请打开原对话核实说话人。',corrected:'这份来源已经更正。'};out.append(node('p',notes[c.status]));}if(r.replay.expectedText)out.append(node('p',r.replay.expectedText,'prose'));for(const m of r.replay.matched)out.append(node('p','记忆命中：'+m.title));for(const m of r.replay.rawMatches)out.append(node('p','原话命中：'+m.text,'source'));}out.append(node('small','尚未检查：'+r.untested.join('；')));if(workspace==='own'){const scope=$('noteMapScope').value;if(scope){const layers=await api('manage/organize-inspect',{scope});out.append(node('h3','这段聊天的原话和正式记忆'));out.append(node('p',layers.found?.length?layers.found.map(item=>item.kind).join('；'):'没有发现必须改写的正式记忆。'));if(layers.insufficient?.length)out.append(node('p',layers.insufficient.join('；'),'muted'));out.append(node('p','这次检查没有改写记忆。'));}try{const map=await api('manage/companion-note-map',scope?{sessionId:scope}:{});const rows=Array.isArray(map.可选择原话)?map.可选择原话:[];out.append(node('h3','可选择原话'));if(!rows.length)out.append(node('p','这段聊天还没有整理草稿。归类请用原话编号，不要用草稿任务编号。'));else{for(const row of rows){const text=typeof row.摘录==='string'?row.摘录.replace(/\s+/gu,' ').slice(0,80):'';out.append(node('p',(text?text+' · ':'')+row.id));}out.append(node('p',map.用法||'归类请用上面的原话编号。草稿任务编号不能当随手记编号。'));}}catch{out.append(node('p','可选择原话暂时读不到。这次没有改写记忆。','muted'));}}$('status').textContent='检查完成，没有改写记忆。结果不等于模型语义能力已经验收。';});
$('recompile').onclick=()=>action(async()=>{await files(true);$('status').textContent='目录重建完成。';});
$('saveSettings').onclick=()=>action(async()=>{await api('manage/settings',{remind:$('remind').checked,threshold:Number($('threshold').value),dreamSteps:Number($('dreamSteps').value),...Object.fromEntries(['autoOrganize','dreamOnCompaction','doctorProgress','doctorFollowUps','doctorRelated'].map(key=>[key,$(key).checked]))});$('status').textContent='整理与检查设置已保存。';});
async function previewContext(positions,archiveOffset){compact=await api('manage/compact-preview',{sessionId:$('compactSession').value,keep:Number($('keep').value),positions,archiveOffset});$('compactResult').replaceChildren(node('p',`共保存 ${compact.archivedMessages} 条对话；下次收起前 ${compact.omitted} 条，保留下面 ${compact.kept.length} 条。`));for(const m of compact.kept)$('compactResult').append(node('p',(m.role==='user'?'你：':'模拟助手：')+m.content,'prose'));if(compact.omitted){
 const panel=node('fieldset');panel.append(node('legend','从旧对话保留原句（最多三条）'));
 for(const m of compact.archive){const label=node('label'),box=node('input');box.type='checkbox';box.checked=compact.positions.includes(m.position);box.dataset.pinLimit=String(!box.checked&&compact.positions.length>=3);box.disabled=box.dataset.pinLimit==='true';
 box.onchange=()=>action(()=>previewContext(box.checked?[...compact.positions,m.position]:compact.positions.filter(i=>i!==m.position),compact.archiveOffset));
 label.append(box,node('span',(m.position+1)+' · '+(m.role==='user'?'你':'模拟助手')+' · '+m.content));panel.append(label);}
 for(const [name,to] of [['更早的原话',Math.max(0,compact.archiveOffset-10)],['更近的原话',compact.archiveOffset+10]])if(to!==compact.archiveOffset&&to<compact.omitted){const b=node('button',name);b.onclick=()=>action(()=>previewContext(compact.positions,to));panel.append(b);}
 $('compactResult').append(panel);for(const m of compact.pinned)$('compactResult').append(node('p','保留第 '+(m.position+1)+' 条：'+m.content,'prose'));
 }$('status').textContent='预览已就绪。确认后，下轮会按说话人带入选中的原句。';}
$('compactPreview').onclick=()=>action(()=>previewContext());
$('compactApply').onclick=()=>action(async()=>{const r=await api('manage/compact-apply',{...compact,confirm:true});compact=null;$('status').textContent=`已收起前 ${r.omitted} 条旧对话。完整历史未删除，去 DSH 再试一轮即可核对。`;});
for(const id of ['keep','compactSession'])$(id).onchange=()=>{compact=null;$('compactResult').replaceChildren();availability();};
$('commandForm').onsubmit=e=>{e.preventDefault();action(()=>command($('command').value));};
action(async()=>{const tab=(globalThis.FISH_ROUTE_HASH??location.hash).slice(1),params=new URLSearchParams(tab);if(params.get('workspace')==='example'){workspace='example';$('own').setAttribute('aria-pressed','false');$('example').setAttribute('aria-pressed','true');$('exampleNotice').classList.remove('hidden');}await refresh();if(params.get('job')){job=await api('manage/inspect',{id:params.get('job')});renderJob();}await openTab(['organize','doctor','files','imagine','context','settings'].includes(tab)?tab:'organize');$('status').textContent='';});
