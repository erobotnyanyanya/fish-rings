'use strict';
const $=id=>document.getElementById(id),el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const params=new URLSearchParams((window.FISH_ROUTE_HASH||location.hash).slice(1));
let currentPanel;
function openPanel(route){
 const links=[...document.querySelectorAll('#taskNav a[href^="/agency#"]')];
 const panel=route.get('diary')==='latest'?'diary':route.get('panel');
 const tabFor=link=>new URLSearchParams(link.getAttribute('href').split('#')[1]).get('panel');
 const active=links.find(link=>tabFor(link)===panel)??links.find(link=>tabFor(link)==='mood');
 if(!active)return;
 for(const link of links){
  if(link===active)link.setAttribute('aria-current','page');
  else link.removeAttribute('aria-current');
 }
 currentPanel=tabFor(active);
 const title=active.textContent;
 document.title='鱼的年轮 · '+title;
 $('agencyTitle').textContent=title;
 $('navToggle').textContent=title+' · 切换页面';
 for(const section of document.querySelectorAll('[data-agency-pane]'))section.hidden=section.dataset.agencyPane!==tabFor(active);
 $('detail').classList.add('hidden');
}
openPanel(params);
if(!window.fishNavigate)window.addEventListener('hashchange',()=>{
 const route=new URLSearchParams(location.hash.slice(1));
 if((route.get('workspace')||'own')!==workspace||(route.get('channel')||'local')!==channel){location.reload();return;}
 openPanel(route);
 if(currentPanel==='diary'&&state&&!diaryDay)void act(()=>openDiary());
 $('navToggle').setAttribute('aria-expanded','false');
 $('agencyTitle').scrollIntoView({block:'nearest'});
});
let workspace=params.get('workspace')==='example'?'example':'own',channel=params.get('channel')||'local',state,busy=false;
const reasons={on_hold:'这件事先放一放',motivation_deferred:'暂缓主动，稍后再考虑',local_practice:'可在主人私聊完成书面练习',needs_confirmation:'模型认为有一项约定，等你核对',eligible:'可以准备',waiting:'等一会儿',ready:'草稿已准备 · 尚未发送',not_due:'还没到时间',quiet_hours:'等安静时段结束',quiet_style:'安静陪伴中，先保留',paused:'主动已暂停',daily_limit:'今日已达到上限',cooldown:'先留一点间隔',expired:'已过期，可重新安排',dismissed:'这次先不聊',completed:'已标记完成',cancelled:'已取消',source_unavailable:'依据已变化'};
const origins={owner:'你手动设置',model:'模型判断',rehearsal:'本地演练'};
const time=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function api(path,body={}){const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace,channel})}),v=await r.json();if(!r.ok)throw Error(v.error||'操作未完成，请刷新后重试。');return v;}
async function act(fn){
 if(busy)return;
 busy=true;
 const controls=document.querySelectorAll('.main button:enabled, #channel:enabled');
 controls.forEach(control=>control.disabled=true);
 try{await fn();}
 catch(e){$('status').textContent=window.FishWorkspace.errorMessage(e.message);}
 finally{busy=false;controls.forEach(control=>control.disabled=false);}
}
function action(label,fn){const b=el('button',label);b.onclick=()=>act(fn);return b;}
async function readPractice(id){
 try{
  const page=await api('agency/read-practice-page',{id});
  $('status').textContent='已读到网页：'+page.title;
 }finally{await refresh();}
}
function readingChoice(plan){
 const box=el('details'),label=el('label','公开网页网址'),url=el('input');
 box.append(el('summary','确认安排并允许试读一页'));
 url.type='url';url.placeholder='https://';url.value=plan.proposedUrl||'';label.append(url);
 box.append(label,action('确认安排并试读这个网址',async()=>{
  if(!url.value.trim()||!url.reportValidity())throw Error('请填写要试读的完整 HTTPS 网址。');
  await api('agency/change',{id:plan.id,action:'confirm',readingUrl:url.value.trim()});await readPractice(plan.id);
 }));
 return box;
}
async function inspect(type,id){const r=await api('agency/inspect',{type,id}),d=$('detail');d.replaceChildren(el('h2','这次变化的依据'));d.classList.remove('hidden');if(r.contentUnavailable)d.append(el('p','依据已经更正或不可用，旧正文不再显示；原始证据保留。'));else{d.append(el('p',r.item.note||'安排状态由你改变。'));if(r.item.worksheet)d.append(el('h3','完成的一次练习'),el('p',r.item.worksheet.note),el('blockquote',r.item.worksheet.quote));if(r.item.worksheet?.reading){const source=r.item.worksheet.reading;d.append(el('p',source.title+' · '+source.url),el('blockquote',source.quote));}for(const o of r.sources){const p=el('p',o.text);p.className='source';d.append(p);}if(!r.sources.length)d.append(el('p','这是手动设置，没有把它伪装成某段旧经历。'));}d.append(action('收起',()=>d.classList.add('hidden')));d.scrollIntoView({block:'nearest',behavior:'instant'});}
async function change(j,kind,minutes){await api('agency/change',{id:j.id,action:kind,minutes});await refresh();$('status').textContent='安排已更新，旧记录仍保留。';}
function renderMoodPreview(view){
 const box=$('moodPreview');
 box.replaceChildren();
 if(view.moodMode==='off'){
  box.textContent='下次回复时不会参考心情。';
  return;
 }
 box.append(el('p','这段时间的心情：'+view.mood));
 if(view.emotion&&view.emotion!==view.mood)box.append(el('p','此刻的感受：'+view.emotion));
 const feelings=view.signals.map(signal=>signal.label).filter(label=>label!==view.mood&&label!==view.emotion);
 if(feelings.length)box.append(el('p','还有些'+feelings.join('、')+'。'));
 if(view.moodMode==='evidence'&&view.basis.length){
  const list=el('ul');
  for(const entry of view.basis)list.append(el('li',entry.note));
  box.append(el('h3','这份心情从哪里来'),list);
 }
}
function render(){
 const v=state.observedMood??state.view,p=state.settings;$('mood').textContent=v.mood;$('moodNote').textContent=v.basis.length?'此刻反应：'+(v.emotion??v.mood)+'。延续的心情平复得更慢；两者都可核对来处。':'尚无这段对话的心情记录。没有依据时保持平静。';
 $('basis').replaceChildren();for(const b of v.basis){const item=el('p',(origins[b.origin]||'状态记录')+(b.affectsResponse?'':' · 仅记录，不影响回复')+'：'+b.note);item.append(' ',action('看依据',()=>inspect('event',b.id)));$('basis').append(item);}
 renderMoodPreview(state.view);
 $('history').replaceChildren();for(const h of state.history){const item=el('li',h.contentUnavailable?'有一条旧依据已不可用':time(h.createdAt)+' · '+h.label+(h.note?'：'+h.note:''));$('history').append(item);}if(!state.history.length)$('history').append(el('li','还没有变化。'));
 $('moreHistory').hidden=state.historyNext===null;$('moreIntents').hidden=state.intentsNext===null;
 $('activity').textContent=p.paused?'已暂停':({lively:'活泼主动',natural:'自然主动',quiet:'安静陪伴'})[p.style];$('pause').textContent=p.paused?'恢复主动':'暂停主动';$('pause').setAttribute('aria-pressed',String(p.paused));
 $('intents').replaceChildren();for(const j of state.intents){const row=el('article');row.className='agency-entry';row.append(el('h3',j.contentUnavailable?'依据已不可用的安排':j.title),el('small',j.contentUnavailable?'旧正文已隐藏':(reasons[j.reason]||'进度待核对')+' · '+time(j.dueAt)));
  if(!j.contentUnavailable){row.append(el('p',j.note));if(j.selection)row.append(el('p',(j.selection.decision==='defer'?'为什么暂缓：':'为什么先准备它：')+j.selection.reasons.join('；')));if(j.status==='ready'&&j.draft)row.append(el('pre',j.draft));const actions=el('div');actions.className='agency-actions';actions.append(action('看依据',()=>inspect('intent',j.id)));
   if(!['dismissed','completed','cancelled'].includes(j.status)){if(j.reason==='needs_confirmation')actions.append(action(j.companionProposal?'确认这项安排':'确认这项约定',()=>change(j,'confirm')));if(['eligible','motivation_deferred'].includes(j.reason))actions.append(action('现在准备草稿',async()=>{const r=await api('agency/prepare',{id:j.id});await refresh();$('status').textContent=reasons[r.reason]||'进度待核对。';}));if(j.status==='on_hold'||j.topicHoldUntil>Date.now())actions.append(action('继续聊这件事',()=>change(j,'resume')));else actions.append(action('先换个话题',()=>change(j,'hold')));actions.append(action('晚两小时',()=>change(j,'snooze',120)),action('这次先不聊',()=>change(j,'dismiss')),action('标记已完成',()=>change(j,'complete')));}row.append(actions);
   if(j.companionProposal&&j.reason==='needs_confirmation')row.append(readingChoice(j));
   if(j.readingUrl){row.append(el('p',j.readingPage?'已读网页：'+j.readingPage.title:'已授权试读：'+j.readingUrl));if(!j.readingPage&&j.reason==='local_practice')row.append(action('读取已授权网页',()=>readPractice(j.id)));}
  }$('intents').append(row);
 }if(!state.intents.length){$('intents').append(el('p','还没有挂念的事。可以记下一项约定或兴趣，模型之后提出的想法也会留在这里。'));}
 $('own').setAttribute('aria-pressed',String(workspace==='own'));$('example').setAttribute('aria-pressed',String(workspace==='example'));$('exampleNotice').classList.toggle('hidden',workspace!=='example');
 renderContinuity();renderInterests();renderEvaluations();renderActivities();
}
let journalCursor=null,journalEnabled=false,journalScope=0;
async function journalModels(selected){
 const version=journalScope,select=$('journalModel'),save=$('journalChoose');
 save.hidden=true;
 select.replaceChildren(new Option('正在读取模型…',''));
 try{
  const {routes}=await api('talk/link-models');
  if(version!==journalScope)return;
  const options=routes.filter(r=>r.provider!=='fish-rings-local-recorder').map(r=>new Option(r.label||r.model,JSON.stringify([r.provider,r.model])));
  select.replaceChildren(new Option(options.length?'选择模型':'DSH 尚未提供模型',''),...options);
  const match=options.find(o=>JSON.parse(o.value)[1]===selected);
  if(match)select.value=match.value;
  save.hidden=!options.length;
 }catch{
  if(version===journalScope)select.replaceChildren(new Option('读取失败，请重新读取',''));
 }
}
function resetJournal(){
 $('journalRoute').hidden=true;
 journalScope++;$('journalAffect').hidden=true;$('journalDiaryAffect').hidden=true;
 journalCursor=null;
 $('journalList').replaceChildren();$('journalBody').replaceChildren();
 for(const id of ['journalOlder','journalRetry','journalMode'])$(id).hidden=true;
 if($('journalCatchUp')){$('journalCatchUp').hidden=true;$('journalCatchUp').replaceChildren();}
}
async function loadJournal(more=false){
 const version=journalScope, r=await api('journal/list',more?{before:journalCursor}:{});
 if(version!==journalScope)return;
 const list=$('journalList'),mode=$('journalMode'),hint=$('journalHint');
 if(!more)list.replaceChildren();
 mode.hidden=!r.available;
 $('journalRoute').hidden=!r.available;
 if(!r.available){hint.textContent='选择已开启聊天日记的主人私聊，查看她的手记。';return;}
 journalEnabled=r.enabled;
 mode.textContent=r.enabled?'暂停模型写手记':'让模型写手记';
 hint.textContent=r.enabled?'小鲸鱼会在聊完后决定要不要写，也会自己决定何时提起一篇被打开的手记。':'开启后，这段私聊的新对话、相关手记和当时心情会交给你在 DSH 中选定的模型。';
 const affect=$('journalAffect');affect.hidden=!r.phase;
 if(r.phase)affect.textContent='手记里的近况 · '+r.phase+'，'+r.feelingNow+(r.balance?'（'+r.balance+'）':'')+'。'+(r.longMood?' 这段时间：'+r.longMood+'。':'')+(r.contact?' 她上次说起的意愿：'+r.contact+'。':'');
 const diaryAffect=$('journalDiaryAffect');diaryAffect.hidden=!r.longMood;
 if(r.longMood)diaryAffect.textContent='这段时间：'+r.longMood+'。';
 mode.hidden=!r.routeReady&&!r.enabled;
 if(!more)await journalModels(r.model);
 if(version!==journalScope)return;
 if(!r.routeReady)hint.textContent+=' 请在下方选择模型并保存。';
 for(const p of r.items){
  const read=el('span',p.read?'已阅读':'未阅读');
  const item=el('p');item.append(action(time(p.at)+' · '+(p.authored?'伙伴亲笔':'轮后评估')+' · '+p.feeling+' · '+p.wish,()=>showHandwritten(p,read,false)),' ',read);
  list.append(item);
 }
 if(!more&&!r.items.length)list.append(el('p','还没有写下的手记。'));
 journalCursor=r.next;$('journalOlder').hidden=!journalCursor;
 const retry=$('journalRetry');
 let select=$('journalCatchUp');
 if(!select){
  select=el('select');select.id='journalCatchUp';select.setAttribute('aria-label','按时间选择一轮补评');
  retry.before(select);
 }
 const reasons={interrupted:'上次未完成',backlog:'原先排队',budget:'预算不足',source:'需核对来源',scope:'会话有变',review:'上次评估未通过',evaluation:'聊天评估未通过'};
 select.replaceChildren(...(r.catchUp??[]).map(item=>new Option(time(item.at)+' · '+(reasons[item.hold]??'待补评'),item.id)));
 retry.textContent='只补评选中这一轮';
 select.hidden=retry.hidden=!r.held||!r.routeReady;
 if(r.pending)hint.textContent+=' 自动排队 '+(r.pending-r.held)+' 轮，待补评 '+r.held+' 轮。'+(r.held?'旧任务不会挡住新聊天。补评会调用模型，由小鲸鱼决定是否写成一页。':'');
}
async function showHandwritten(p,read,confirmed){
 const version=journalScope, out=$('journalBody'), result=await api('journal/page',{id:p.id,confirmed});
 if(version!==journalScope)return;
 out.replaceChildren();
 if(result.warning){
  out.append(el('p','她为这篇标了“'+result.wish+'”。继续打开后，她会有机会看到阅读记录。'),action('先不看',()=>out.replaceChildren()),action('仍然打开',()=>showHandwritten(p,read,true)));
  return;
 }
 const body=el('p',result.body);body.className='source';out.append(body);
 if(result.quote)out.append(el('small','这篇写到的原话'),el('blockquote',result.quote));
 if(result.correction){
  const revision=el('details');
  revision.append(el('summary','后来核对了这两天'),el('blockquote',result.correction.original),el('p',result.correction.reply));
  for(const item of result.correction.sources){
   revision.append(el('small',item.date??'主人的纠正原话'),el('blockquote',item.quote));
  }
  out.append(revision);
 }
 out.append(action('合上',()=>out.replaceChildren()));
 body.scrollIntoView({block:'center',behavior:'instant'});
 // A fetch or a background tab is not a display. Wait for both viewport and page visibility.
 let visible=false,submitting=false;
 const observer=new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);void acknowledge();});
 const removed=new MutationObserver(()=>{if(!body.isConnected)clean();});
 function clean(){observer.disconnect();removed.disconnect();document.removeEventListener('visibilitychange',acknowledge);}
 async function acknowledge(){
  if(submitting||version!==journalScope||!visible||document.visibilityState!=='visible'||!body.isConnected)return;
  submitting=true;
  try{
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   if(!visible||document.hidden||!body.isConnected||version!==journalScope)return;
   await api('journal/shown',{id:p.id,ticket:result.ticket});
   if(version===journalScope)read.textContent='已阅读';
   clean();
  }catch{if(body.isConnected&&version===journalScope){out.append(action('补记已阅读',acknowledge));$('status').textContent='正文已打开，阅读标记尚未保存。';}}
  finally{submitting=false;}
 }
 observer.observe(body);removed.observe(out,{childList:true});document.addEventListener('visibilitychange',acknowledge);
}
$('journalMode').onclick=()=>act(async()=>{await api('journal/settings',{enabled:!journalEnabled});await loadJournal();});
$('journalModelsReload').onclick=()=>act(()=>loadJournal());
$('journalChoose').onclick=()=>act(async()=>{
 if(!$('journalModel').value)throw Error('请选择 DSH 中的模型。');
 const [provider,model]=JSON.parse($('journalModel').value);
 await api('talk/link-choose',{provider,model,reasoningEffort:'low'});
 await loadJournal();$('status').textContent='已保存手记与对话的模型。';
});
$('journalRetry').onclick=()=>act(async()=>{
 const id=$('journalCatchUp')?.value;
 if(!id||!confirm('只补评这一轮，可能需要多次调用已选模型。继续吗？'))return;
 const version=journalScope;
 try{
  const result=await api('journal/retry',{id});
  if(version===journalScope)$('status').textContent=result.catchUp?.some(item=>item.id===id)?'这一轮仍需核对，原任务已保留。':'这一轮已处理，可能没有生成新手记。';
 }finally{if(version===journalScope)await loadJournal();}
});
$('journalOlder').onclick=()=>act(()=>loadJournal(true));

let diaryOffset=null,diaryDay=null,diaryFilter=null,priorWeek=null,diarySearchRun=0;
function resetDiarySearch(){diarySearchRun++;priorWeek=null;$('diaryMatches').replaceChildren();$('diarySearchBack').hidden=true;}
async function findDiary(ending,more=false){
 const run=++diarySearchRun,query=$('diaryQuery').value.trim(),section=$('diaryKind').value;
 if(!query||!ending){resetDiarySearch();$('status').textContent='先填几个记得的字，再选日期。';return;}
 const filter={query,...(section?{section}:{})};
 const result=await api('agency/find-diary',{ending,filter});
 if(run!==diarySearchRun)return;
 const view=$('diaryMatches');if(!more)view.replaceChildren();
 view.append(el('p',result.start+' 至 '+result.end+' · 找到 '+result.total+' 条'));
 for(const m of result.days)view.append(action(m.day+' · '+m.count+' 条 · '+m.excerpt,()=>openDiary({day:m.day,filter})));
 priorWeek=result.previousEnd;$('diarySearchBack').hidden=!priorWeek;
}
$('diarySearch').onclick=()=>act(()=>findDiary($('diarySearchEnd').value));
$('diarySearchBack').onclick=()=>act(()=>findDiary(priorWeek,true));
for(const id of ['diaryQuery','diaryKind','diarySearchEnd'])$(id).oninput=resetDiarySearch;
$('readRepair').onclick=()=>act(async()=>{
 const scope=[workspace,channel],result=await api('agency/repair'),out=$('repairHistory');if(scope[0]!==workspace||scope[1]!==channel)return;out.replaceChildren();
 if(!result){out.append(el('p','这段聊天没有可核对的误会记录。'));return;}
 const labels={open:'提出误会',pause:'先放一放',resume:'愿意重谈',close:'对方表示已谈清'};
 for(const step of result.steps)out.append(el('p',time(step.at)+' · '+labels[step.step]+' · “'+step.quote+'”'));
});
$('pastRepairs').onclick=()=>act(()=>pastRepairs());
async function pastRepairs(before=null){
 const scope=[workspace,channel],result=await api('agency/repair-history',{before}),out=$('repairHistory');
 if(scope[0]!==workspace||scope[1]!==channel)return;
 if(!before)out.replaceChildren();
 out.querySelector('[data-more-repairs]')?.remove();
 for(const chain of result.items){
  const item=el('details');item.append(el('summary',time(chain.at)+' · '+chain.steps[0].quote));
  for(const step of chain.steps)item.append(el('p',time(step.at)+' · '+step.quote));out.append(item);
 }
 if(!result.items.length&&!before)out.append(el('p','这段私聊还没有谈清的记录。'));
 if(result.next){const more=el('button','更早的记录');more.dataset.moreRepairs='1';more.onclick=()=>act(()=>pastRepairs(result.next));out.append(more);}
}
function clearDiary(){resetJournal();$('repairHistory').replaceChildren();resetDiarySearch();diaryFilter=null;$('diaryQuery').value='';$('diaryKind').value='';$('diarySearchEnd').value=new Date(Date.now()+8*3600000).toISOString().slice(0,10);diaryOffset=null;diaryDay=null;$('diaryMore').hidden=true;$('diaryPage').replaceChildren();$('diaryDate').value=new Date(Date.now()+8*3600000).toISOString().slice(0,10);}
async function openDiary(options={}){
 const scope=[workspace,channel],page=await api('agency/diary',options);
 if(scope[0]!==workspace||scope[1]!==channel)return;
 if(options.neighbor&&!page.day){$('status').textContent=options.neighbor==='earlier'?'已经到最早一篇。':'已经到最近一篇。';return;}
 const view=$('diaryPage');diaryFilter=options.filter??null;diaryDay=page.day;diaryOffset=page.nextOffset;$('diaryMore').hidden=diaryOffset===null;
 if(!options.offset){
  view.replaceChildren();
  if(page.day)$('diaryDate').value=page.day;
  if(!page.total){view.append(el('p',page.day?'这一天还没有可读的日记。':'这段对话还没有可读的日记。'));return;}
  view.append(el('h3',page.day+(diaryFilter?' · 含“'+diaryFilter.query+'”的条目':' · 一日回顾')));
  for(const paragraph of page.summary?.text.split('\n')??[])if(paragraph)view.append(el('p',paragraph));
 }
 const names={happened:'今天的经历',reflection:'回头看',next:'下次想做'};
 for(const line of page.entries){const entry=el('details');entry.append(el('summary',names[line.section]+' · '+line.text),el('small',time(line.at)+' · '+line.origin));
  for(const e of line.evidence)entry.append(el('p',e.speaker+'：'+e.text));if(line.video)entry.append(renderVideoEvidence(line.video));
  if(line.web){const url=new URL(line.web.url);if(url.protocol==='https:'){const link=el('a','打开网页出处');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';entry.append(link);}}
  view.append(entry);}
}
$('diaryOpen').onclick=()=>act(()=>openDiary($('diaryDate').value?{day:$('diaryDate').value}:{}));
$('diaryLatest').onclick=()=>act(()=>openDiary());
for(const [id,neighbor] of [['diaryEarlier','earlier'],['diaryLater','later']])$(id).onclick=()=>act(()=>openDiary({neighbor,anchor:diaryDay||$('diaryDate').value||new Date(Date.now()+8*3600000).toISOString().slice(0,10)}));
$('diaryRandom').onclick=()=>act(()=>openDiary({random:true,...(diaryDay?{exclude:diaryDay}:{})}));
$('diaryMore').onclick=()=>act(()=>openDiary({day:diaryDay,offset:diaryOffset,...(diaryFilter?{filter:diaryFilter}:{})}));
let pickedChannel=Boolean(params.get('channel'));
async function refresh(reset=false){if(reset)clearDiary();state=await api('agency/state');
 if(!pickedChannel&&workspace==='own'&&channel==='local'&&state.qqOwnerSession){channel=state.qqOwnerSession;state=await api('agency/state');}
 if(workspace==='own'&&channel!=='local'&&!state.channels.includes(channel)){channel='local';state=await api('agency/state');}
 const evaluation=await api('evaluation/state');state.evaluations=evaluation.jobs;state.ownerEvaluation=evaluation.offlineOnly===false;
 $('evaluationMode').textContent=state.ownerEvaluation?'开启这段私聊的手记并选好模型后，已送达的对话会交给所选模型评估。每条记录可查看双方原话和模型回执。':'这段对话使用本地演练评估，可查看演练输入和结果。';render();if(reset){await loadJournal();const p=state.settings;for(const id of ['style','quietStart','quietEnd','moodMode','moodConfidence','moodHalfLifeHours'])$(id).value=p[id];$('limit').value=p.dailyLimit;$('cooldown').value=p.cooldownMinutes;
 $('localActivities').checked=p.localActivities===true;
 $('channel').replaceChildren();for(const [i,c]of state.channels.entries()){const option=el('option',c==='local'?'在这里试一试':c===state.qqOwnerSession?'QQ 主人私聊（正式）':c.startsWith('fish-rings-')?'DSH 聊天 · '+c.slice(11,27).replace('T',' ').replaceAll('-',':'):'对话与理解 · 会话 '+i);option.value=c;$('channel').append(option);}$('channel').value=channel;
 const sources=await api('manage/state');$('source').replaceChildren(el('option','这次由我手动提出'));$('source').firstChild.value='';for(const o of sources.originals.filter(x=>x.organizable&&!x.corrected)){const option=el('option',o.text.slice(0,65));option.value=o.eventId;$('source').append(option);}
 if(currentPanel==='diary')await openDiary();
 }}
for(const [id,type,key,next] of [['moreHistory','event','history','historyNext'],['moreIntents','intent','intents','intentsNext']])$(id).onclick=()=>act(async()=>{const page=await api('agency/page',{type,before:state[next]});state[key].push(...page.items);state[next]=page.nextBefore;render();$('status').textContent='已载入更早记录。';});
$('refresh').onclick=()=>act(()=>refresh(true));
$('channel').onchange=()=>act(async()=>{pickedChannel=true;channel=$('channel').value;window.FishWorkspace?.set(workspace,channel);$('detail').classList.add('hidden');await refresh(true);});
for(const w of ['own','example'])$(w).onclick=()=>act(async()=>{workspace=w;window.FishWorkspace?.set(w);channel='local';$('detail').classList.add('hidden');await refresh(true);});
$('pause').onclick=()=>act(async()=>{const p=state.settings;await api('agency/settings',{...p,expectedRevision:p.revision,paused:!p.paused});await refresh(true);$('status').textContent=state.settings.paused?'主动安排已暂停，旧安排保留。':'已恢复主动安排。';});
$('savePolicy').onclick=()=>act(async()=>{const p=state.settings;await api('agency/settings',{...p,expectedRevision:p.revision,localActivities:$('localActivities').checked,style:$('style').value,dailyLimit:Number($('limit').value),cooldownMinutes:Number($('cooldown').value),quietStart:Number($('quietStart').value),quietEnd:Number($('quietEnd').value),utcOffsetMinutes:480});await refresh(true);$('status').textContent='主动节奏已保存。';});
$('saveMoodPolicy').onclick=()=>act(async()=>{const p=state.settings;await api('agency/settings',{...p,expectedRevision:p.revision,moodMode:$('moodMode').value,moodConfidence:$('moodConfidence').value,moodHalfLifeHours:Number($('moodHalfLifeHours').value)});await refresh(true);$('status').textContent='心情设置已保存，可展开下一轮输入核对。';});
$('setMood').onclick=()=>act(async()=>{await api('agency/mood',{kind:$('moodKind').value,note:$('moodNoteInput').value||'主人调整了本次表达倾向；原因尚未确定。',confidence:'low',sourceIds:[],operationId:crypto.randomUUID()});await refresh();$('mood').classList.remove('agency-reveal');requestAnimationFrame(()=>$('mood').classList.add('agency-reveal'));$('status').textContent='已保存为手动调整，下一轮可以在实际输入中核对。';});
$('offer').onclick=()=>act(async()=>{const dueAt=$('due').value?Date.parse($('due').value+':00+08:00'):Date.now();await api('agency/offer',{kind:$('intentKind').value,title:$('title').value,note:$('intentNote').value,sourceIds:$('source').value?[$('source').value]:[],dueAt,operationId:crypto.randomUUID()});await refresh();$('status').textContent='已经记下。它会按主动节奏准备草稿，仍不会自动发送。';});
const stages={seed:'刚萌芽',exploring:'继续探索',sustained:'多日延续',resting:'暂时放一放',uncertain:'还不确定'},choices={candidate:'已记录，可选为活动方向',adopted:'已采用',paused:'你已暂停',dismissed:'你已忽略'};
const evaluationWords={queued:'排队中',evaluating:'单独评估中',received:'结果已收到',applying:'正在保存',completed:'已保存变化',no_change:'本轮没有需要采用的变化',cancelled:'已取消',failed:'未完成，可以检查后重试',interrupted:'上次中断，旧记录保留'};
function renderContinuity(){const c=state.continuity;$('continuityControls').hidden=!c.registered;$('continuityNote').textContent=!c.registered?'先到「聊天里的记忆」选一段聊天，再回来选它属于哪位伙伴。':c.binding.partnerId?'当前延续：'+(c.partners.find(p=>p.id===c.binding.partnerId)?.label??'已绑定伙伴'):'当前只在本段聊天保留状态。';$('partner').replaceChildren(el('option','只保留在本段聊天'));$('partner').firstChild.value='';for(const p of c.partners){const o=el('option',p.label);o.value=p.id;$('partner').append(o);}$('partner').value=c.binding.partnerId??'';}
async function interestChoice(i,actionName){await api('agency/interest-choice',{key:i.key,action:actionName,expectedRevision:i.choice.revision});await refresh();$('status').textContent='兴趣设置已保存，原有变化记录保留。';}
function showSources(d,sources){for(const source of sources??[]){let turn;try{turn=JSON.parse(source.text);}catch{}if(turn?.format==='dsh-observed-turn-v1'){for(const m of turn.dialogue){const p=el('p',(m.role==='user'?'本轮用户：':'本轮助手：')+m.text);p.className='source';d.append(p);}}else{const p=el('p',source.text);p.className='source';d.append(p);}}}
async function interestDetail(key){const r=await api('agency/interest-inspect',{key}),d=$('detail');d.replaceChildren(el('h2','兴趣是怎样变化的'));d.classList.remove('hidden');if(r.contentUnavailable)d.append(el('p','依据已变化，旧内容暂不展示。'));else{for(const e of r.item.history)d.append(el('p',time(e.createdAt)+' · '+(origins[e.origin]??'评估')+'：'+e.note));d.append(el('h3','对应原话'));showSources(d,r.sources);}d.append(action('收起',()=>d.classList.add('hidden')));d.scrollIntoView({block:'nearest',behavior:'instant'});}
function renderInterests(){$('interests').replaceChildren();for(const i of state.interests.items){const row=el('article');row.className='agency-entry';if(i.contentUnavailable)row.append(el('p','有一个兴趣的依据已不可用，旧内容保留在原始证据中。'));else{row.append(el('h3',i.title),el('small',stages[i.stage]+' · '+choices[i.choice.status]+(i.growthCandidate?' · 长期兴趣候选，尚未采用':'')+(i.affectsResponse?' · 下次回复时会参考':'')),el('p',i.note),el('p','可用观察 '+i.observedTurns+' 轮，分布在 '+i.observedDays+' 天；这不是能力分数。'));const actions=el('div');actions.className='agency-actions';actions.append(action('看变化与原话',()=>interestDetail(i.key)));if(i.choice.status!=='adopted')actions.append(action('用这个兴趣生成活动建议',()=>interestChoice(i,'adopt')));if(i.choice.status!=='paused')actions.append(action('先暂停',()=>interestChoice(i,'pause')));if(i.choice.status!=='dismissed')actions.append(action('忽略这个兴趣',()=>interestChoice(i,'dismiss')));row.append(actions);}$('interests').append(row);}if(!state.interests.items.length)$('interests').append(el('p',state.ownerEvaluation?'还没有记录到兴趣。聊起她自己想尝试的事后，可在这里核对有原话依据的变化。':'这里会显示小鲸鱼在聊天中提到的兴趣。'));$('moreInterests').hidden=!state.interests.next;}
function renderEvaluations(){$('evaluations').replaceChildren();for(const j of state.evaluations??[]){const row=el('div');row.className='agency-entry';row.append(el('p',time(j.createdAt)+' · '+(j.mode==='qq-owner-model'?'所选模型':'本地演练')+' · '+(evaluationWords[j.status]??'待核对')),action('查看双方原话与评估',()=>evaluationDetail(j.id)));if(['failed','interrupted'].includes(j.status))row.append(action('重试这次评估',async()=>{await api('evaluation/retry',{id:j.id});await refresh();$('status').textContent='已重新排队；收到过的有效结果会复用，不重复增长状态。';}));if(['queued','evaluating','received','interrupted'].includes(j.status))row.append(action('取消评估',async()=>{await api('evaluation/cancel',{id:j.id});await refresh();}));$('evaluations').append(row);}if(!state.evaluations?.length)$('evaluations').append(el('p','这段聊天还没有评估记录。双方说完后回来刷新；失败、暂停或只有系统消息的一轮不会产生情感判断。'));}
async function evaluationDetail(id){const r=await api('evaluation/inspect',{id}),d=$('detail');d.replaceChildren(el('h2','这一轮的独立评估'));d.classList.remove('hidden');if(r.contentUnavailable)d.append(el('p',r.notice));else{for(const m of r.input.dialogue){const p=el('p',(m.role==='user'?'用户：':'助手：')+m.text);p.className='source';d.append(p);}d.append(el('h3','评估结论'),el('p',r.result?.summary??evaluationWords[r.status]));if(r.result?.appraisal)d.append(el('p',r.result.appraisal.note));for(const note of r.result?.uncertainties??[])d.append(el('p',note));if(r.error)d.append(el('p','本次未完成。原对话和已收到的结果保留，可以刷新后重试；绑定或来源变化时请在当前聊天重新演练。'));const details=el('details');details.append(el('summary','技术详情（评估记录）'));const raw=el('pre',JSON.stringify(r.attempts,null,2));details.append(raw);d.append(details);}d.append(action('收起',()=>d.classList.add('hidden')));d.scrollIntoView({block:'nearest',behavior:'instant'});}
$('createPartner').onclick=()=>act(async()=>{await api('agency/partner-create',{label:$('partnerName').value,expectedRevision:state.continuity.binding.revision,confirm:true});$('partnerName').value='';await refresh();$('status').textContent='已建立延续记录；其他聊天仍需你明确绑定。';});
$('bindPartner').onclick=()=>act(async()=>{await api('agency/partner-bind',{partnerId:$('partner').value||null,expectedRevision:state.continuity.binding.revision,confirm:true});await refresh();$('status').textContent='聊天归属已更新，旧聊天没有自动合并。';});
$('moreInterests').onclick=()=>act(async()=>{const p=await api('agency/interest-page',{before:state.interests.next});state.interests.items.push(...p.items);state.interests.next=p.next;renderInterests();});
const activityWords={suggested:'有了一个小想法',running:'正在整理',completed:'探索卡已完成',failed:'这次未完成',interrupted:'上次中断，记录已保留',cancelled:'已取消'};
const feedbackWords={helpful:'有帮助',adjust:'需要调整',not_useful:'这次没帮助'};
const activityErrors={activity_rehearsal_failure:'按你选择的故障演练，首次整理已故意停止，输入和回执已保留。',activity_timeout:'整理超时，旧输入已保留。',activity_stale:'来源或设置已变化，请刷新后重新考虑。',activity_interest_paused:'兴趣已暂停，旧任务不会继续。',activity_closed:'上次关闭时中断，记录已保留。'};
function activityBody(j){return {id:j.id,expectedRevision:j.revision,operationId:crypto.randomUUID()};}
function renderActivities(){
 $('activities').replaceChildren();
 for(const c of state.chatSuggestions??[]){
  const row=el('article');row.className='agency-entry';row.append(el('h3','聊天里的活动建议'),el('p',c.proposal));
  const source=el('details');source.append(el('summary','看当时的原话'),el('p',c.question),el('blockquote',c.quote));row.append(source);$('activities').append(row);
 }
 for(const j of state.activities.items){
  const row=el('article');row.className='agency-entry';
  row.append(el('h3',j.contentUnavailable?'依据或兴趣已变化的小行动':j.plan.title));
  row.append(el('p',activityWords[j.status]));
  if(j.contentUnavailable)row.append(el('p','旧记录保留，当前不再读取或执行其中的内容。'));
  else{
   row.append(el('p',j.plan.question),el('small',j.interestTitle+' · '+(['private-journal-page-v1','diary-next-v1'].includes(j.plan.planningMethod)?'来自日记里的打算':j.plan.planningMethod==='owner-feedback-v1'?'按你的反馈调整':j.plan.planningMethod==='review-next-v1'?'隔天回顾后继续':'本地探索卡')));
   if(j.error)row.append(el('p',activityErrors[j.error]??'整理未完成，输入和回执已保留；请查看记录。'));
   if(j.result)row.append(el('p',j.result.completion));
   if(j.feedback)row.append(el('p','你的反馈：'+feedbackWords[j.feedback.kind]+' · '+j.feedback.note));
   const controls=el('div');controls.className='agency-actions';
   const detailButton=action(j.status==='completed'?'看成果与反馈':'看计划与记录',()=>activityDetail(j.id));detailButton.dataset.activityDetail=j.id;controls.append(detailButton);
   if(['suggested','failed','interrupted'].includes(j.status)&&j.attempts<3){
    if(j.reason==='eligible')controls.append(action(j.status==='suggested'?'开始整理':'重试这件事',async()=>{
     const r=await api('activity/start',{...activityBody(j),rehearsal:$('activityRehearsal').value});await refresh();
     $('status').textContent=r.reason?(reasons[r.reason]??'安排已更新。'):'已开始本地整理。完成后可以看成果、留下反馈。';
    }));else row.append(el('p',reasons[j.reason]??'进度待核对'));
   }
   if(!['completed','cancelled'].includes(j.status))controls.append(action('取消这件事',async()=>{await api('activity/cancel',activityBody(j));await refresh();$('status').textContent='已取消，旧输入和回执保留。';}));
   if(j.attempts>=3&&j.status==='failed')row.append(el('p','已尝试三次，不再重试。请查看记录，或取消后重新考虑方向。'));
   row.append(controls);
  }
  $('activities').append(row);
 }
 if(!state.activities.items.length&&!state.chatSuggestions?.length)$('activities').append(el('p','聊到具体想试的事时，这里会留下小鲸鱼自己的建议。'));
 $('moreActivities').hidden=!state.activities.next;
}
function showComparison(parent, choice){
 const first=choice.ordered.find(item=>item.id===choice.selectedId)??choice.ordered[0];
 if(!first){parent.append(el('p','这段聊天里还没有可以挑的小行动。'));return;}
 parent.append(el('h3',choice.selectedId?'为什么先选「'+first.title+'」':'这些兴趣先放一放'));
 if(choice.selectedId)parent.append(el('p',first.question),el('p',first.why));
 if(choice.tied)parent.append(el('p','前面的想法同样值得试，先选等得更久的那一件。'));
 for(const item of choice.ordered){
  const part=el('details');part.append(el('summary',(item.id===choice.selectedId?'本次选择 · ':'也考虑过 · ')+item.title));
  part.append(el('p',item.why));
  appendChoiceEvidence(part,item);
  parent.append(part);
 }
}
function appendChoiceEvidence(part,item){
  if(item.diaryQuestion)part.append(el('p','日记里的打算：'+item.diaryQuestion));
  for(const quote of item.diaryQuotes)part.append(el('p',quote.speaker+'：'+quote.text));
  if(item.source&&!item.diaryQuotes.length)part.append(el('p','兴趣的原话：'+item.source.excerpt+(item.source.truncated?'…':'')));
  if(item.outcome)part.append(el('p','上次的小问题：'+item.earlierQuestion),el('p',item.completion??activityWords[item.outcome]));
  if(item.feedback)part.append(el('p','你上次的反馈：'+item.feedback.note));
}

async function showSchedule(){
 const plan=await api('activity/schedule'),panel=$('detail');
 panel.replaceChildren(el('h2','兴趣日程'));panel.classList.remove('hidden');
 panel.append(el('p','从 '+plan.start+' 起，按北京时间每天留一个位置。自动安排未来七天，也可以打开活动卡约更远的日期。'));
 if(!plan.entries.length)panel.append(el('p','这段聊天还没有待安排的小行动。'));
 for(const entry of plan.entries){
  const part=el('section'),when=entry.day??(entry.state==='held'?'先放一放':'等下一个空档');
  part.append(el('h3',when+' · '+entry.title),el('p',entry.question),el('p',entry.why));
  const button=action('看排期依据',()=>showScheduleHistory(entry.id));
  button.dataset.scheduleFor=entry.id;part.append(button,action('打开活动卡',()=>activityDetail(entry.id)));panel.append(part);
 }
 panel.append(action('收起',()=>{panel.classList.add('hidden');$('activitySchedule').focus();}));
 panel.tabIndex=-1;panel.focus();
}
async function showScheduleHistory(id){
 const history=await api('activity/schedule-history',{id}),panel=$('detail');
 panel.replaceChildren(el('h2','排期为什么变了'));panel.classList.remove('hidden');
 for(const move of history.items){
  const part=el('section');
  part.append(el('h3',move.from+' → '+move.to),el('small',time(move.at)),el('p',move.reason));
  if(move.cause){part.append(el('h4','影响这次安排的兴趣 · '+move.cause.title));if(move.cause.why)part.append(el('p',move.cause.why));appendChoiceEvidence(part,move.cause);}
  if(move.status)part.append(el('p','当时的进展：'+(activityWords[move.status]??'进展待核对')));
  if(move.evidence){part.append(el('h4','这张卡 · '+move.evidence.title));appendChoiceEvidence(part,move.evidence);}
  panel.append(part);
 }
 if(!history.items.length)panel.append(el('p','当前没有可以核对的排期记录。'));
 panel.append(action('回到兴趣日程',showSchedule),action('打开活动卡',()=>activityDetail(id)));
 panel.tabIndex=-1;panel.focus();
}
$('activitySchedule').onclick=()=>act(showSchedule);
$('chooseActivity').onclick=()=>act(async()=>{
 const choice=await api('activity/choose');
 const d=$('detail');d.replaceChildren();d.classList.remove('hidden');showComparison(d,choice);
 if(choice.selectedId)d.append(action('打开选中的活动卡',()=>activityDetail(choice.selectedId)));
 d.append(action('收起',()=>{d.classList.add('hidden');$('chooseActivity').focus();}));
 d.tabIndex=-1;d.focus();
});
async function activityDetail(id){
 const r=await api('activity/inspect',{id}),d=$('detail');d.replaceChildren(el('h2','这件事的计划、成果与反馈'));d.classList.remove('hidden');
 if(r.contentUnavailable)d.append(el('p','兴趣、来源或归属已变化，旧正文不再展示。'));
 else{
  const j=r.job;d.append(el('h3',j.plan.title),el('p','为什么想做：'+j.plan.why),el('p','做到什么算完成：'+j.plan.successCriterion),el('p',activityWords[j.status]));
  if(r.diaryChoices?.length){
   const part=el('details');part.append(el('summary','采用与撤回记录'));
   for(const record of r.diaryChoices){
    part.append(el('p','主人在私聊选了第'+record.selection+'条。'));
    part.append(el('p',record.recallObservedAt==null?'这里还没有与该选择编号相符的撤回记录。':time(record.recallObservedAt)+' 收到与该选择编号相符的撤回通知。'));
   }
   d.append(part);
  }
  d.append(action('看排期依据',()=>showScheduleHistory(id)));
  if(j.status==='suggested'&&j.originChannel===channel){
   const label=el('label','固定日期（北京时间）'),date=el('input');date.type='date';label.append(date);
   if(Number.isInteger(j.fixedDay))date.value=new Date(j.fixedDay*86400000).toISOString().slice(0,10);
   const book=async day=>{await api('activity/book',{id,expectedRevision:j.revision,day,operationId:crypto.randomUUID()});await showSchedule();};
   d.append(label,action('约在这天',async()=>{if(!date.value)throw Error('请先选一天。');await book(date.value);}));
   if(Number.isInteger(j.fixedDay))d.append(action('交还自动排期',()=>book(null)));
  }
  if(r.comparison)showComparison(d,r.comparison);
  for(const review of [...(r.followup??[]),...(r.dailyReviews??[])]){
   const part=el('details'),label={continue:'继续',adjust:'换个做法',hold:'先放一放'}[review.action];
   part.append(el('summary',time(review.at)+' · 隔天为什么'+label),el('p',review.reason));
   if(review.question)part.append(el('p','接下来的问题：'+review.question));
   for(const item of review.evidence)part.append(el('p',item.speaker+'：'+item.text));
   d.append(part);
  }
  if(r.diary){
   const entry=el('details');entry.append(el('summary','核对日记里的打算和原话'),el('p',r.diary.question));
   for(const quote of r.diary.evidence)entry.append(el('p',quote.speaker+'：'+quote.text));
   d.append(entry);
  }
  if(j.result){
   d.append(el('h3','这次留下的探索卡'),el('p',j.result.question));const qs=el('ul');for(const q of j.result.nextQuestions)qs.append(el('li',q));d.append(qs,el('p',j.result.completion));
   const sourceDetails=el('details');sourceDetails.append(el('summary','核对这张卡用到的原话'));showSources(sourceDetails,j.result.sources);d.append(sourceDetails);
  }
  if(j.status==='completed'&&!j.feedback){
   d.append(el('h3','这次对继续探索有帮助吗？'));const label=el('label','你的判断');label.htmlFor='activityFeedbackKind';
   const select=el('select');select.id='activityFeedbackKind';for(const [value,word]of Object.entries(feedbackWords)){const o=el('option',word);o.value=value;select.append(o);}
   const noteLabel=el('label','留下反馈或下一步的调整');noteLabel.htmlFor='activityFeedbackNote';
   const note=el('textarea');note.id='activityFeedbackNote';note.rows=3;note.maxLength=600;note.placeholder='例如：问题太大了，下次只比较侧光和逆光。';
   const feedbackError=el('p');feedbackError.id='activityFeedbackError';feedbackError.className='feedback-error hidden';feedbackError.setAttribute('role','alert');note.setAttribute('aria-describedby',feedbackError.id);
   note.addEventListener('input',()=>{note.removeAttribute('aria-invalid');feedbackError.textContent='';feedbackError.classList.add('hidden');});
   d.append(label,select,noteLabel,note,feedbackError,action('保存这次反馈',async()=>{
    if(!note.value.trim()){feedbackError.textContent='请留下一句反馈，方便下次调整。';feedbackError.classList.remove('hidden');note.setAttribute('aria-invalid','true');note.focus();$('status').textContent=feedbackError.textContent;return;}
    await api('activity/feedback',{...activityBody(j),kind:select.value,note:note.value});await refresh();await activityDetail(j.id);$('status').textContent='反馈已保存。“需要调整”会提出一个关联的下一步，仍遵守主动节奏。';
   }));
  }else if(j.feedback)d.append(el('h3','这次反馈'),el('p',feedbackWords[j.feedback.kind]+'：'+j.feedback.note));
  if(j.error)d.append(el('p',j.attempts>=3?'这件事已尝试三次，不再重试。输入和回执仍保留，可以回到“想做的事”取消后重新考虑方向。':['failed','interrupted'].includes(j.status)?'这次没有完成，输入和已收到的结果仍在。回到“想做的事”可重试；不会重复算成进步。':'输入和回执仍保留，请按当前任务状态处理。'));
  const details=el('details');details.append(el('summary','技术详情（执行记录与错误）'),el('pre',JSON.stringify({attempts:r.attempts,history:r.history},null,2)));d.append(details);
 }
 d.append(action('收起',()=>{d.classList.add('hidden');setTimeout(()=>{const trigger=[...document.querySelectorAll('[data-activity-detail]')].find(e=>e.dataset.activityDetail===id);(trigger??$('refresh')).focus();},0);}));d.tabIndex=-1;d.focus({preventScroll:true});d.scrollIntoView({block:'start',behavior:'instant'});
}
$('moreActivities').onclick=()=>act(async()=>{const p=await api('activity/page',{before:state.activities.next});state.activities.items.push(...p.items);state.activities.next=p.next;renderActivities();});
setInterval(()=>{if(!busy&&!document.hidden&&state?.activities.items.some(j=>j.status==='running'))void act(()=>refresh());},1500);
act(()=>refresh(true));
