const $=id=>document.getElementById(id),selectedPaths=new Set(),selectedSources=new Set(),originals=new Map();let catalogSnapshot=null,offset=0,cursor=null,models=[],busy=false;
const labels={queued:'等候处理',running:'正在处理',ready:'待核对',failed:'处理失败',interrupted:'重启后待恢复',cancelled:'已取消',preview:'待确认',published:'已发布',requested:'等待模型结果'};
function el(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function button(label,fn){const n=el('button',label);n.disabled=busy;n.onclick=()=>act(fn);return n;}
function link(text,path){const a=el('a',text);a.href=path;return a;}
async function api(route,body={}){const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw Error(b.error??'操作未完成，请刷新进度。');return b;}
async function act(fn,{initial=false}={}){if(busy)return;busy=true;$('status').textContent='正在处理…';const disabled=new Map([...document.querySelectorAll('button')].map(b=>[b,b.disabled]));document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();if($('status').textContent==='正在处理…')$('status').textContent=initial?'':'已更新。';}catch(e){$('status').textContent=window.FishWorkspace.errorMessage(e.message);}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=disabled.get(b)??false);}}
function checkbox(label,value,selected){const n=el('label');n.className='source-option';const c=el('input');c.type='checkbox';c.checked=selected.has(value);c.onchange=()=>c.checked?selected.add(value):selected.delete(value);n.append(c,el('span',label));return n;}
async function catalog(reset=false){if(reset){offset=0;$('memories').replaceChildren();}const r=await api('library/catalog',{offset,query:$('search').value});if(reset)catalogSnapshot=r.snapshotId??null;for(const m of r.items)$('memories').append(checkbox(m.title+' · '+m.topic,m.path,selectedPaths));offset=r.nextOffset;$('moreMemories').hidden=offset===null;}
async function sourcePage(){const r=await api('library/originals',{cursor});for(const s of r.items){if(originals.has(s.eventId))continue;originals.set(s.eventId,s);const option=el('option',s.text.slice(0,100));option.value=s.eventId;$('mediaSource').append(option);$('originals').append(checkbox(s.text.slice(0,180),s.eventId,selectedSources));for(const unit of s.evidence??[]){const o=el('option',unit.speaker+'：'+unit.text.slice(0,90));o.value=JSON.stringify([s.eventId,unit.ref]);$('languageSource').append(o);}}cursor=r.next;$('moreOriginals').hidden=cursor===null;$('mediaMore').hidden=cursor===null;}
let mediaURL=null,mediaView=0,activePreview=null;
function clearMedia(){
 mediaView++;if(mediaURL){URL.revokeObjectURL(mediaURL);mediaURL=null;}
 activePreview?.replaceChildren();activePreview=null;$('mediaPreview').replaceChildren();
}
function chosenSource(){
 const sourceId=$('mediaSource').value;if(!sourceId)throw Error('先选一段原话。');return sourceId;
}
async function fileDigest(bytes){
 if(!crypto.subtle)throw Error('此页面无法核对文件，请通过 DSH 本机入口打开。');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function openMedia(sourceId,item,target=$('mediaPreview')){
 clearMedia();activePreview=target;const view=mediaView,parts=[];
 for(let n=0;n<item.blocks;n++){
  const {data}=await api('library/media-read',{sourceId,id:item.id,n});
  if(view!==mediaView)return;
  parts.push(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));
 }
 const blob=new Blob(parts,{type:item.mime}),verified=await fileDigest(await blob.arrayBuffer());
 if(view!==mediaView)return;
 if(blob.size!==item.bytes||verified!==item.sha256)throw Error('文件核对未通过，请重新打开。');
 if(item.mime.startsWith('text/')){
  const text=await blob.slice(0,100000).text();if(view!==mediaView)return;
  target.replaceChildren(el('p','原始文件已完整核对。以下按文字显示前 100 KB。'),el('pre',text));return;
 }
 const tag=item.mime.startsWith('image/')?'img':item.mime.startsWith('audio/')?'audio':'video';
 const player=el(tag);if(tag==='img'){player.alt=item.name;player.width=280;}else{player.controls=true;if(tag==='video')player.width=280;}
 player.onerror=()=>{if(view===mediaView)target.replaceChildren(el('p',item.name+' 已核对，与保存时一致。浏览器未能解码这个文件。'));};
 mediaURL=URL.createObjectURL(blob);player.src=mediaURL;
 target.replaceChildren(el('p',item.name+' · 已与保存时的原件核对'),player);
}
async function listMedia(){
 clearMedia();const sourceId=chosenSource(),view=mediaView;
 const links=await api('library/external-list',{sourceId});if(view!==mediaView)return;
 const refs=$('externalRows');refs.replaceChildren();
 for(const ref of links){
  const row=el('div');row.append(el('p',(ref.media?'已保留原件 · '+new Date(ref.saved_at).toLocaleString('zh-CN')+' · ':'仅有网址 · ')+ref.url));
  if(!ref.media)row.append(button('允许从这个网址保存一次原件',async()=>{
   await api('library/external-save',{sourceId,id:ref.id,url:ref.url,confirm:true});await listMedia();
  }));refs.append(row);
 }
 const items=await api('library/media-list',{sourceId});if(view!==mediaView)return;
 const out=$('mediaRows');out.replaceChildren();
 if(!items.length){out.textContent='这段原话还没有保存附件。';return;}
 for(const item of items){
  const row=el('div');row.className='file-row';
  row.append(el('span',item.name+' · '+Math.ceil(item.bytes/1024)+' KB'));
  if(item.complete)row.append(button('打开原件',()=>openMedia(sourceId,item)));
  else row.append(el('span','未存完，重新选择同一文件可续存。'),button('丢弃未存完的附件',async()=>{
   await api('library/media-discard',{sourceId,id:item.id});await listMedia();
  }));
  out.append(row);
 }
}
$('externalLink').onclick=()=>act(async()=>{
 const sourceId=chosenSource();await api('library/external-link',{sourceId,url:$('externalURL').value.trim()});await listMedia();
});
$('mediaSource').onchange=()=>{clearMedia();$('externalURL').value='';$('externalRows').replaceChildren();$('mediaFile').value='';$('mediaRows').replaceChildren();};
function showWork(s){
 const names={chat:'聊天',speech:'听写',learning:'学习整理',exploration:'探索',maintenance:'后台整理',activity:'兴趣活动',evaluation:'轮后评估'},out=$('workState');
 $('workLimit').value=s.limit??'';
 $('economyMode').checked=s.economyMode===true;
 out.replaceChildren(el('p',s.day+' 已用 '+s.used+' 次，'+(s.remaining===null?'不限总次数':'还剩 '+s.remaining+' 次')+'。'));
 for(const [key,name] of Object.entries(names)){
  const rows=s.groups.filter(r=>r.kind===key),n=state=>rows.find(r=>r.state===state)?.count??0;
  out.append(el('p',name+'：'+(key==='activity'?'依活动日程开始':key==='speech'?'由你发起听写':'等待 '+(s.queued[key]??0))+'，执行中 '+n('running')+'，完成 '+n('done')+'，失败或中断 '+(n('failed')+n('interrupted'))));
 }
}
$('readWorkState').onclick=()=>act(async()=>showWork(await api('library/work-state')));
$('saveWorkLimit').onclick=()=>act(async()=>showWork(await api('library/work-budget',{limit:$('workLimit').value===''?null:Number($('workLimit').value),economyMode:$('economyMode').checked})));
$('mediaMore').onclick=()=>act(sourcePage);
$('mediaList').onclick=()=>act(listMedia);
$('mediaSave').onclick=()=>act(async()=>{
 const sourceId=chosenSource(),file=$('mediaFile').files[0],view=mediaView;
 if(!file||!file.size||file.size>32*1024*1024)throw Error('请选择 32 MB 以内的图片、WAV 录音或短片。');
 const sha256=await fileDigest(await file.arrayBuffer());
 if(view!==mediaView)return;
 const item=await api('library/media-begin',{sourceId,name:file.name,bytes:file.size,sha256,confirm:true});
 const received=new Set(item.received);
 for(let n=0;n<item.blocks;n++){
  if(view!==mediaView)return;if(received.has(n))continue;
  const bytes=new Uint8Array(await file.slice(n*item.blockBytes,(n+1)*item.blockBytes).arrayBuffer());
  let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  await api('library/media-write',{sourceId,id:item.id,n,data:btoa(binary)});
  $('status').textContent='正在保存第 '+(n+1)+' / '+item.blocks+' 段…';
 }
 if(view!==mediaView)return;
 await api('library/media-finish',{sourceId,id:item.id});if(view!==mediaView)return;
 $('mediaFile').value='';await listMedia();
});
window.addEventListener('pagehide',clearMedia);
function effortLabel(effort){
 return {low:'快速回应',high:'日常整理',max:'深入核对'}[effort]??'未注明整理方式';
}
function channelLabel(c){
 const id=c.id.length>18?c.id.slice(0,8)+'…'+c.id.slice(-6):c.id;
 return (c.audience.kind==='group'?'群聊：':'私聊：')+c.audience.key+' · '+id;
}
function addChannel(c){
 if([...$('channel').options].some(o=>o.value===c.id))return;
 const option=el('option',channelLabel(c));option.value=c.id;$('channel').append(option);
}
async function findChannels(after=null,query=$('channelQuery').value.trim()){
 const page=await api('library/channels',{query,after}),out=$('channelResults');
 if(!after)out.replaceChildren();
 for(const c of page.channels)out.append(button(channelLabel(c),async()=>{
  addChannel(c);$('channel').value=c.id;$('channel').dispatchEvent(new Event('change'));
 }));
 if(!page.channels.length&&!after)out.append(el('p','没有找到匹配的已登记聊天。'));
 if(page.next){const more=button('再看较早的聊天',async()=>{await findChannels(page.next,query);more.remove();});out.append(more);}
}
async function refresh(){const s=await api('library/state',{selectedChannel:$('channel').value||null}),cfg=s.learning.settings;showWork(s.workBudget);selectedModel=s.learning.route;$('recallCandidates').value=s.recallSettings.maxCandidates;$('recallCount').value=s.recallSettings.maxMemories;$('recallChars').value=s.recallSettings.maxCharacters;$('enabled').checked=cfg.enabled;$('effort').value=cfg.effort;$('startHour').value=cfg.startHour;$('endHour').value=cfg.endHour;$('dailyCallLimit').value=cfg.dailyCallLimit??'';$('callsLeft').textContent=s.learning.dispatchBudget?.remaining==null?'':`今天还可发起 ${s.learning.dispatchBudget.remaining} 次。等待结果和重试会分别计入次数。`;$('route').textContent=s.learning.route?'当前模型：'+s.learning.route.model:'尚未选择整理模型。';
 if(window.fishNavigate)await locations();
 const channel=$('channel').value;const empty=el('option','请选择聊天');empty.value='';$('channel').replaceChildren(empty);for(const c of s.channels)addChannel(c);if(s.selectedChannel?.id===channel)addChannel(s.selectedChannel);
 $('channel').value=channel;
 $('jobs').replaceChildren();appendJobs(s.learning);
 $('proposals').replaceChildren();for(const p of s.proposals)$('proposals').append(button((labels[p.status]??'进度待核对')+' · '+p.count+' 条',()=>proposal(p.id)));
 showDailyBackup(s.dailyBackup);
 $('transferReceive').hidden=!s.backups.transfer;
 if(s.backups.transfer)$('transferInbox').textContent=s.backups.transfer.inbox;
 $('backups').replaceChildren();$('backupLocation').textContent='备份留在本机：'+s.backups.location;appendBackups(s.backups);
 $('explorations').replaceChildren();for(const j of s.exploration.jobs){const row=el('div');row.className='file-row';row.append(el('p',j.title+' · '+(labels[j.status]??'进度待核对')),button(j.videoVisit?'查看观影记录':'查看阅读结果',()=>exploreDetail(j.id)));if(['failed','interrupted'].includes(j.status))row.append(button('重试',async()=>{await api('library/explore-retry',{id:j.id});await refresh();}));$('explorations').append(row);}
}
function retentionText(check,total){
 const counts=['可直接读回 '+check.readable+' 段'];
 if(check.restricted)counts.push('仍有记录、当时已停用 '+check.restricted+' 段');
 const unknown=total-check.readable-check.restricted;
 if(unknown)counts.push('在这份备份中未核实 '+unknown+' 段');
 return counts.join('，')+'。';
}
function appendBackups(page){
 const list=$('backups');
 for(const b of page.backups){
  const label=new Date(b.createdAt).toLocaleString()+' · '+(b.baseId?'差量 · 文件占用 '+(b.storedBytes/1048576).toFixed(1):'完整 · '+(b.bytes/1048576).toFixed(1))+' MiB';
  if(b.available===false){
   const row=el('div');row.className='file-row';
   row.append(el('p',label+' · 仅有历史记录'),el('p',b.availabilityNote??'此处没有这份备份文件，请从原备份位置取回。'));list.append(row);
  }else{
   const row=el('div');row.className='file-row';
   if(b.beforePermanentDeletion)row.append(el('p',b.available?'永久删除前的备份 · 可恢复，仍可能含有已删原话。':'永久删除前的备份 · 请先找回备份文件。'));
   const status=el('p',b.lastCheck?new Date(b.lastCheck.at).toLocaleString()+' 核对时，'+retentionText(b.lastCheck,b.lastCheck.total):'尚未核对这份备份中可读回的已停用原话。');
   row.append(button(label,()=>restore(b.id)),status,button('核对已停用的原话',async()=>{
    const check=await api('library/backup-retention',{id:b.id,manifestSha256:b.manifestSha256});
    status.textContent=check.selected?'本次核对，'+retentionText(check,check.selected):'当前没有登记的停用原话。';
   }));list.append(row);
  }
 }
 if(page.nextBefore){
  const more=button('查看更早的备份',async()=>{const older=await api('library/backup-history',{before:page.nextBefore});more.remove();appendBackups(older);});list.append(more);
 }
}
function appendJobs(page){
 for(const j of page.jobs){const row=el('div');row.className='file-row';row.append(el('p',({organize:'整理原话',semantic:'分类与关联',vocabulary:'建议用词'})[j.kind]+({future:' · 后续对话',selected:' · 手工挑选的旧话'}[j.intakeKind]??'')+' · '+(labels[j.status]??'进度待核对')+' · '+effortLabel(j.effort)+' · '+j.count+' 条'+(j.section?' · 第 '+(j.section.index+1)+'/'+j.section.total+' 段':'')),button('查看结果',()=>inspectJob(j.id)));if(['failed','interrupted'].includes(j.status))row.append(button('重试这项任务',async()=>{await api('library/retry',{id:j.id});await refresh();}));if(['queued','running','failed','interrupted'].includes(j.status))row.append(button('取消',async()=>{await api('library/cancel',{id:j.id});await refresh();}));$('jobs').append(row);}
 if(page.nextBefore!==null&&page.nextBefore!==undefined){
  const more=button('再看较早的整理任务',async()=>{
   const earlier=await api('library/jobs',{before:page.nextBefore});
   more.remove();appendJobs(earlier);
  });
  $('jobs').append(more);
 }
}
function receiptRows(j,out){
 if(!j.callReceipts?.length)return;
 out.append(el('h3','模型调用记录'));
 for(const a of j.callReceipts){
  const item=el('div');item.className='file-row';
  const state=a.state==='dispatched'?'交付结果尚不清楚':a.dispatched===false?'模型未收到':a.success?'已收到回答':'调用返回了错误';
  item.append(el('p',new Date(a.startedAt).toLocaleString()+' · '+effortLabel(a.effort)+' · '+(a.model??'未登记模型')+' · '+state));
  const use=a.usage;
  item.append(el('p',use?'输入 '+(use.inputTokens??'未知')+'，输出 '+(use.outputTokens??'未知')+' 个词元。':'没有收到用量数字。'));
  if(a.state==='received'&&a.dispatched!==false)item.append(button('核对这次用量',async()=>{
   const r=await api('library/reconcile-usage',{id:j.id,attemptId:a.id});
   await inspectJob(j.id);$('jobDetail').append(el('p',({updated:'已根据服务商返回的记录更新用量。',unchanged:'用量和原记录一致。',unavailable:'暂时查不到新的用量，原记录已保留。'})[r.state]));
  }));
  if(a.estimate&&(a.estimate.inputTokens!=null||a.estimate.outputTokens!=null))item.append(el('p','先前手记的估算：输入 '+(a.estimate.inputTokens??'未知')+'、输出 '+(a.estimate.outputTokens??'未知')+'。已收到用量的部分以服务商的记录为准。'));
  if(a.dispatched!==false&&(a.state==='received'||['failed','interrupted'].includes(j.status))&&(use?.inputTokens==null||use?.outputTokens==null)){
   const editor=el('details');editor.append(el('summary','为缺少的用量记个估算'));
   const fields={};
   for(const [key,label] of [['inputTokens','输入词元数'],['outputTokens','输出词元数']]){
    if(use?.[key]!=null)continue;
    const wrap=el('label',label),field=el('input');field.type='number';field.min=0;field.step=1;field.placeholder='未知可留空';field.value=a.estimate?.[key]??'';wrap.append(field);editor.append(wrap);fields[key]=field;
   }
   const value=key=>fields[key]?.value?fields[key].valueAsNumber:null;
   editor.append(button('保存估算',async()=>{await api('library/estimate-usage',{id:j.id,attemptId:a.id,expectedRevision:a.estimate?.revision??0,inputTokens:value('inputTokens'),outputTokens:value('outputTokens')});await inspectJob(j.id);}));
   item.append(editor);
  }
  if(a.recovered)item.append(el('p','这份回答是从 DSH 取回的。'));
  if(a.id===j.callId&&a.state==='dispatched'&&['failed','interrupted'].includes(j.status)){
   if(a.lastCheck)item.append(el('p',a.lastCheck.state==='pending'?'上次查询时 DSH 仍在处理。':'上次查询时 DSH 没有可以取回的回答。是否计费仍未知。'));
   item.append(button('查询上次调用的结果',async()=>{await api('library/recover-receipt',{id:j.id});await refresh();await inspectJob(j.id);}));
   if(j.attempts<3)item.append(button('重新发送一次（可能再次计费）',async()=>{await api('library/retry',{id:j.id,replaceUnknownCall:a.id});await refresh();await inspectJob(j.id);}));
  }
  out.append(item);
 }
}
async function inspectJob(id){const j=await api('library/job',{id}),out=$('jobDetail');out.replaceChildren(el('p','状态：'+(labels[j.status]??'进度待核对')));if(j.recording)out.append(el('p',(j.recording.synthetic?'合成目录':'导入的目录')+' · '+j.recording.platform+' · 标题或简介提到了：'+j.recording.matched.join('、')));if(j.error){out.append(el('p',j.errorMessage));const detail=el('details');detail.append(el('summary','查看排查信息'),el('code',j.error));out.append(detail);}receiptRows(j,out);if(j.section&&j.result?.maintenanceId)out.append(button('在当前版本核对第 '+(j.section.index+1)+' 段',async()=>{const reviewed=await api('library/section-preview',{id});out.append(link('打开这段的候选和原话','/manage#job='+reviewed.result.maintenanceId));}));
 else if(j.result?.maintenanceId)out.append(link('核对整理候选并发布','/manage#job='+j.result.maintenanceId));if(j.result?.proposalId)out.append(button('核对分类和关联',()=>proposal(j.result.proposalId)));
 if(j.kind==='organize'&&Number.isInteger(j.result?.candidates))out.append(el('p','共 '+j.result.candidates+' 条整理候选。'));
 for(const c of j.kind==='vocabulary'?(j.result?.candidates??[]):[]){const part=el('div');part.className='file-row';part.append(el('h3',c.term),el('p',c.meaning),el('blockquote',c.basis.map(b=>b.quote).join('\n')),button('确认这个用法',async()=>{await api('library/learn',{channel:j.channel,term:c.term,meaning:c.meaning,sourceIds:j.sourceIds,basis:c.basis,confirm:true});await showLanguage();}));out.append(part);}
}
function proposalEvidence(basis,units){
 const details=el('details');details.append(el('summary','核对引用和前后文'));
 for(const q of basis){
  const u=units.find(u=>u.sourceId===q.sourceId&&u.ref===q.ref);
  if(!u||!u.text.includes(q.quote))continue;
  const who={export_head:'摘录前一句',export_reply:'摘录中的回话',user:'用户原话',assistant:'伙伴回话'}[u.speaker]??'保存的原文';
  details.append(el('strong',who),el('blockquote',q.quote));
  if(u.text!==q.quote)details.append(el('p',u.text));
  if(u.truncated)details.append(el('small','这一段只展示了部分原文'));
 }
 return details;
}
async function proposal(id){const p=await api('library/proposal',{id}),out=$('proposalDetail');out.replaceChildren(el('h3','分类和关联预览'));if(!p.proposal){out.append(el('p','模型结果尚未返回。'));return;}if(p.proposal.newTopics?.length)out.append(el('p','准备新增主题：'+p.proposal.newTopics.join('、')+'。请核对是否应沿用已有主题。'));for(const c of p.proposal.categories)out.append(el('p',(p.nodes.find(n=>n.path===c.path)?.title??c.path)+' → '+c.topic),proposalEvidence(c.basis,p.evidence.units));for(const r of p.proposal.relations)out.append(el('p',(p.nodes.find(n=>n.path===r.from)?.title??r.from)+' ↔ '+(p.nodes.find(n=>n.path===r.to)?.title??r.to)),el('p',r.reason),proposalEvidence(r.basis,p.evidence.units));for(const q of p.proposal.questions)out.append(el('p','待确认：'+q));if(p.status==='preview'&&p.stale)out.append(button('对照建议所用版本和现在的正文',async()=>{const v=await api('library/conflict-detail',{id});if(!v.changes.length)out.append(el('p','这批记忆及其同源条目没有改动。'));for(const n of v.changes){const d=el('details');d.append(el('summary',(n.sharedSource?'引用了同一份原话 · ':'')+n.path),el('p',n.before?.topic??'当时没有这条记忆'),el('blockquote',n.before?.text??''),el('p',n.after?.topic??'已移出或不可读'),el('blockquote',n.after?.text??''));out.append(d);}}));if(p.status==='preview'&&p.stale)out.append(el('p','记忆已有新版本。先核对所选内容是否仍一致，再确认应用。'),button('重新核对当前版本',async()=>{const fresh=await api('library/rebase',{id});await refresh();await proposal(fresh.id);}));if(p.status==='preview'&&!p.stale)out.append(button('确认应用这些分类和关联',async()=>{await api('library/apply',{id,previewHash:p.previewHash,confirm:true});await refresh();await catalog(true);out.replaceChildren(el('p','已发布为新的记忆版本。旧版本保留。'));}));}
let wholeRoutes=[],wholePage={},wholeTimer,wholeRequest=0,modelsRead=false;
function loadWholeModels(){
 const select=$('wholeModel');
 return api('library/whole-review-models').then(({routes})=>{
  wholeRoutes=routes;
  const previous=select.value;
  select.replaceChildren(new Option(routes.length?'请选择本次整理模型':'当前 DSH 没有可用的整理模型',''));
  for(const route of routes)select.append(new Option(route.label??route.model,JSON.stringify([route.provider,route.model])));
  if(routes.some(r=>JSON.stringify([r.provider,r.model])===previous))select.value=previous;
  modelsRead=true;
 }).catch(()=>{
  select.replaceChildren(new Option('模型列表读取失败，可重新读取',''));
  modelsRead=false;
 });
}
function showWhole(r){
 clearTimeout(wholeTimer);
 const out=$('wholeReviewResult'),notice=$('wholeReviewStatus');
 const working=r.status==='working';
 $('wholeReviewActions').hidden=working;
 out.replaceChildren();
 if(r.status==='empty'){notice.textContent='';return;}
 if(r.status==='cancelled'){notice.textContent='已停止这次整理。';return;}
 if(r.status==='stale'){notice.textContent='预览所用的记忆版本已有变化，请重新生成预览。';return;}
 if(r.status==='published'){notice.textContent='分类和连线已发布为第 '+r.publication.generation+' 版。';return;}
 const method=r.model?' · '+r.model:' · 本地规则';
 const progress=r.progress;
 if(working){
  const waiting=progress.running?' · 模型正在处理当前批次':({budget:' · 今日可用于整理的次数已用完',queue:' · 等待其他任务结束',schedule:' · 等待整理时段'}[progress.waiting]??'');
  notice.textContent='正在整理 '+r.eligible+' 条 · 完成 '+progress.ready+' / '+progress.batches+' 批'+(progress.failed?' · '+progress.failed+' 批未完成':'')+waiting+method;
  out.append(button('停止本次整理',async()=>showWhole(await api('library/whole-review-cancel',{id:r.id}))));
  wholeTimer=setTimeout(pollWhole,3500);
  return;
 }
 const skipped=r.total-r.eligible;
 notice.textContent=(r.status==='incomplete'?'部分批次待重试':'预览待确认')+' · 已扫描 '+r.eligible+' / '+r.total+' 条'+(skipped?' · '+skipped+' 条不可整理':'')+method;
 if(r.status==='incomplete'){
  out.append(el('p',progress.failed+' 批尚未完成。已有建议可先查看，等全部完成后可以发布。'));
  const detail=el('details');
  detail.append(el('summary','查看处理状态'),el('p',progress.errors.join('、')));
  out.append(detail,button('核对进度并继续未完成的整理',async()=>showWhole(await api('library/whole-review-retry',{id:r.id}))));
 }
 out.append(el('h3',r.categories+' 条分类建议 · '+r.relations+' 条连线建议'),
  el('p',(r.eligible-r.categories)+' 条暂保留原分类。展开建议可以看依据。'));
 const nav=el('div');nav.className='actions';
 for(const [key,label] of [['categories','分类'],['relations','连线'],['questions','待核对 · '+r.questions]]){
  const b=button(label,()=>refreshWhole({section:key}));
  b.setAttribute('aria-pressed',String(r.section===key));nav.append(b);
 }
 out.append(nav);
 if(r.section==='categories'&&r.topics.length){
  const filters=el('details'),select=el('select');
  select.setAttribute('aria-label','按主题筛选分类建议');
  select.append(new Option('全部主题',''));
  for(const t of r.topics)select.append(new Option(t.topic+' · '+t.count,t.topic));
  select.value=wholePage.topic??'';
  select.onchange=()=>refreshWhole({section:'categories',topic:select.value||null});
  filters.open=true;filters.append(el('summary','按主题查看 · '+r.topics.length+' 类'),select);out.append(filters);
 }
 const relationNames={same_topic:'同一主题',continues:'后续进展',contradicts:'说法有冲突',rescheduled:'同一计划改期'};
 for(const row of r.items){
  if(r.section==='questions'){
   const label={owner:'主人私聊',qq:'群聊',emotion:'情绪资料'}[row.scope]??'其他来源';
   out.append(el('p',label+' · '+row.text));continue;
  }
  const detail=el('details');
  detail.append(el('summary',r.section==='categories'?row.title+' → '+row.topic:row.from+' ↔ '+row.to));
  if(row.reason)detail.append(el('p',relationNames[row.kind]+' · '+row.reason));
  for(const quote of [...new Set(row.quotes)])detail.append(el('blockquote',quote));
  out.append(detail);
 }
 if(!r.items.length)out.append(el('p',r.section==='questions'?'没有待核对的问题。':r.section==='categories'?'这一范围没有分类建议。':'没有找到依据充分的连线。'));
 if(r.offset||r.next!==null){
  const pages=el('div');pages.className='actions';
  if(r.offset)pages.append(button('上一页',()=>refreshWhole({...wholePage,offset:r.offset-30})));
  if(r.next!==null)pages.append(button('下一页',()=>refreshWhole({...wholePage,offset:r.next})));
  out.append(pages);
 }
 if(r.status==='preview'&&(r.categories||r.relations)){
  const confirmation=el('details');
  confirmation.append(el('summary','发布这份预览'),el('p','确认后会把这 '+r.categories+' 条分类和 '+r.relations+' 条连线写入一个新版本。'),
   button('确认发布分类和连线',async()=>{
    await api('library/whole-review-apply',{id:r.id,previewHash:r.previewHash,confirm:true});
    await refreshWhole();await catalog(true);
   }));
  out.append(confirmation);
 }
}
function pollWhole(){
 if(busy){wholeTimer=setTimeout(pollWhole,1500);return;}
 void refreshWhole();
}
async function refreshWhole(page=wholePage){
 const request=++wholeRequest;
 try{
  const r=await api('library/whole-review',page);
  if(request===wholeRequest){wholePage=page;showWhole(r);}
 }catch(e){
  if(request===wholeRequest)$('wholeReviewStatus').textContent=window.FishWorkspace.errorMessage(e.message);
 }
}
$('wholeMode').onchange=()=>{
 const model=$('wholeMode').value==='model';
 $('wholeModelFields').hidden=$('wholeModelInfo').hidden=!model;
 if(model&&!modelsRead)void loadWholeModels();
};
$('wholeModels').onclick=()=>act(loadWholeModels);
$('wholeStart').onclick=()=>act(async()=>{
 const mode=$('wholeMode').value,value=$('wholeModel').value;
 const selected=wholeRoutes.find(r=>JSON.stringify([r.provider,r.model])===value);
 if(mode==='model'&&!selected)throw Error('请先选择本次整理使用的模型。');
 const r=await api('library/whole-review-start',{mode,provider:selected?.provider,model:selected?.model,effort:$('wholeEffort').value});
 wholePage={};++wholeRequest;showWhole(r);
});
let topicPage={},topicRequest=0,topicTimer,topicModelsRead=false;
const summaryScopes={owner:'主人私聊',qq:'群聊导出',emotion:'归属待核实'};
async function readTopicModels(){
 const select=$('topicSummaryModel'),previous=select.value;
 try{
  const {routes}=await api('library/topic-summaries-models');
  select.replaceChildren(new Option(routes.length?'请选择本次模型':'DSH 还没有可用模型',''));
  for(const route of routes)select.append(new Option(route.label??route.model,JSON.stringify([route.provider,route.model])));
  if([...select.options].some(o=>o.value===previous))select.value=previous;
  topicModelsRead=true;
 }catch{
  select.replaceChildren(new Option('读取失败，请刷新模型列表',''));
  topicModelsRead=false;
 }
}
function showTopicSummaries(r){
 $('topicSummaryTitle').textContent='主题摘要';
 $('topicSummaryIntro').hidden=false;
 clearTimeout(topicTimer);
 const out=$('topicSummaryResult'),notice=$('topicSummaryStatus');
 const refining=['working','incomplete'].includes(r.status);
 $('topicSummaryStart').hidden=refining;
 $('topicSummaryModelFields').hidden=r.status!=='preview'||!r.pendingTopics;
 if(!$('topicSummaryModelFields').hidden&&!topicModelsRead)void readTopicModels();
 out.replaceChildren();
 if(r.status==='empty'){notice.textContent='';return;}
 if(r.status==='stale'){notice.textContent='记忆资料已变化，请重新生成摘要预览。';return;}
 if(refining){
  const p=r.progress,wait={budget:' · 今日可用于整理的次数已用完',queue:' · 等待其他任务结束',schedule:' · 等待整理时段'}[p.waiting]??'';
  notice.textContent=p.model+' · 已复核 '+p.reviewed+' / '+p.total+' 条'+wait;
  if(r.status==='working')topicTimer=setTimeout(pollTopicSummaries,3500);
  else out.append(el('p',p.failed+' 批待处理。'+(p.reasons.length?'状态 '+p.reasons.join('、')+'。':'')),
   button('重试待处理批次',async()=>showTopicSummaries(await api('library/topic-summaries-refine'))));
  out.append(button('停止细分并保留上一版预览',async()=>showTopicSummaries(await api('library/topic-summaries-cancel'))));
  return;
 }
 const total=Object.values(r.totals).reduce((a,b)=>a+b,0),covered=Object.values(r.covered).reduce((a,b)=>a+b,0);
 notice.textContent=(r.status==='preview'?'待确认':'已发布为第 '+r.publication.generation+' 版')+
  ' · '+r.totalCards+' 份短摘要 · 涵盖 '+covered+' / '+total+' 条原记忆'+
  (r.pendingTopics?' · '+r.pendingTopics+' 条主题待细分':'');
 if(r.modelReview)out.append(el('p',r.modelReview.model+' 已复核 '+r.modelReview.total+' 条，其中 '+r.modelReview.added+' 条补上了主题。'));
 const filters=el('div');filters.className='actions';
 for(const [scope,label] of [['','全部'],...Object.entries(summaryScopes)]){
  const nav=button(label+(scope?' · '+r.covered[scope]:''),()=>refreshTopicSummaries({scope}));
  nav.setAttribute('aria-pressed',String(r.scope===scope));
  filters.append(nav);
 }
 out.append(filters);
 if(r.scope==='qq'){
  out.append(el('p','旧导出没有可核实的群号和 QQ 账号。'+r.namedRecords+' 条可按 '+r.speakerLabels+' 个导出署名浏览。'));
  if(r.speakers.length){
   const who=el('select');who.setAttribute('aria-label','按导出署名筛选');
   who.append(new Option('所有署名',''));
   for(const name of r.speakers)who.append(new Option(name,name));
   who.value=r.speaker;
   who.onchange=()=>refreshTopicSummaries({scope:'qq',speaker:who.value});
   out.append(who);
  }
 }
 if(r.status==='preview'&&r.scope&&r.items.length){
  const digestBox=el('div');
  out.append(button('阅读整组摘要预览',async()=>{
   const digest=await api('library/topic-summaries-digest',{id:r.id,scope:r.scope,speaker:r.speaker});
   if(!digestBox.isConnected)return;
   const sections=[el('h3',digest.title+' · '+digest.count+' 条原记忆')];
   for(const card of digest.cards){
    const section=el('details');
    section.append(el('summary',card.title+' · '+card.count+' 条'),el('p',card.report));
    for(const source of card.evidence){
     const quote=el('blockquote',source.quote);
     section.append(quote,button('展开原文 · '+source.title.slice(0,32),async()=>{
      const exact=await api('library/topic-summaries-source',{id:r.id,cardId:card.id,path:source.path});
      quote.textContent=exact.original;
     }));
    }
    sections.push(section);
   }
   digestBox.replaceChildren(...sections);
  }),digestBox);
 }
 for(const card of r.items){
  const item=el('details');
  item.append(el('summary',card.title+' · '+card.count+' 条 · '+summaryScopes[card.scope]),el('p',card.report));
  for(const source of card.evidence){
   const reading=el('div');
   reading.append(el('blockquote',source.quote),button('核对出处 · '+source.title.slice(0,32),async()=>{
    const exact=await api('library/topic-summaries-source',{id:r.id,cardId:card.id,path:source.path});
    reading.replaceChildren(el('strong',exact.title),el('blockquote',exact.original),el('code',exact.path));
   }));
   item.append(reading);
  }
  out.append(item);
 }
 if(!r.items.length)out.append(el('p','这一范围暂时没有摘要。'));
 if(r.previous!==null||r.next!==null){
  const pages=el('div');pages.className='actions';
  if(r.previous!==null)pages.append(button('上一页',()=>refreshTopicSummaries({...topicPage,offset:r.previous})));
  if(r.next!==null)pages.append(button('下一页',()=>refreshTopicSummaries({...topicPage,offset:r.next})));
  out.append(pages);
 }
 if(r.status==='preview'){
  const confirm=el('details');
  confirm.append(el('summary','发布这份摘要预览'),el('p','将 '+r.totalCards+' 份摘要写入记忆库，原记忆继续保留。'),
   button('确认发布主题摘要',async()=>{
    await api('library/topic-summaries-apply',{id:r.id,previewHash:r.previewHash,confirm:true});
    await refreshTopicSummaries();await catalog(true);
   }));
  out.append(confirm);
 }
}
let documentScope='owner',documentVersion='current';
async function showDraftTaxonomy(bundle,r){
 clearTimeout(topicTimer);
 const out=$('topicSummaryResult'),notice=$('topicSummaryStatus');
 $('topicSummaryTitle').textContent='模型拟名与分类';
 const back=button('返回草稿目录',async()=>{
  documentVersion='current';showTopicDocuments(bundle,await api('library/topic-document-refinement'));
 });
 const refresh=async suffix=>showDraftTaxonomy(bundle,await api('library/draft-taxonomy'+suffix));
 out.replaceChildren(back);
 if(r.status==='empty'||r.status==='stale'){
  notice.textContent=r.status==='stale'?'底稿已更新，可按最新版重新拟名。':'模型会按私聊和群聊分别起名，再逐条提议分类。';
  out.append(button('用 DeepSeek 拟名与分类',()=>refresh('-start')));
  return;
 }
 const step=r.phase==='names'?'拟定主题和串联名称':'逐条归类';
 if(r.status==='working'||r.status==='incomplete'){
  notice.textContent=r.model+' · '+step+' · '+r.ready+' / '+r.batches+' 批'+(r.failed?' · '+r.failed+' 批待重试':'');
  if(r.failed)out.append(button('重试未完成批次',()=>refresh('-retry')));
  if(r.status==='working')topicTimer=setTimeout(()=>{
   if(back.isConnected)void refresh('').catch(e=>{notice.textContent=window.FishWorkspace.errorMessage(e.message);});
  },5000);
  return;
 }
 notice.textContent=r.model+' · '+r.total+' 条已检查 · 待确认';
 const filters=el('div'),body=el('section');filters.className='actions';out.append(filters,body);
 function scopeView(scope){
  const group=r.scopes[scope],list=el('div'),detail=el('div');
  for(const t of filters.children)t.setAttribute('aria-pressed',String(t.dataset.scope===scope));
  body.replaceChildren();
  if(group.events.length){
   const headings=el('details');headings.append(el('summary','串联名称建议 · '+group.events.length+' 组'));
   for(const {current,name} of group.events)headings.append(el('p',current+' → '+name));
   body.append(headings);
  }
  async function read(index,offset){
   const page=await api('library/draft-taxonomy-page',{scope,topic:index,offset});
   if(!detail.isConnected)return;
   if(!offset)detail.replaceChildren(el('h3',page.label+' · '+page.count+' 条'),el('p',page.note));
   for(const row of page.items){
    const section=el('section'),original=el('div');
    section.className='file-row';
    section.append(el('small',[row.speaker,row.currentTopic].filter(Boolean).join(' · ')),el('p',row.excerpt),
     button('查看原话',async()=>{
      const raw=await api('library/document-workspace-original',{bundleId:r.bundleId,id:row.id,path:row.path,sourceId:row.sourceId});
      original.replaceChildren(el('pre',raw.text));
     }),original);
    detail.append(section);
   }
   if(page.next!==null){
    const more=button('再看 30 条',async()=>{await read(index,page.next);more.remove();});
    detail.append(more);
   }
  }
  list.className='source-picker';
  group.topics.forEach(({label,count},index)=>list.append(button(label+' · '+count+' 条',()=>read(index,0))));
  body.append(list,detail);
 }
 for(const [scope,{label}] of Object.entries(r.scopes)){
  const t=button(label,()=>scopeView(scope));t.dataset.scope=scope;filters.append(t);
 }
 scopeView(r.scopes[documentScope]?documentScope:Object.keys(r.scopes)[0]);
}

async function showDraftRelease(bundle){
 const out=$('topicSummaryResult'),r=await api('library/draft-release');
 $('topicSummaryTitle').textContent='发布已确认串联';
 $('topicSummaryStatus').textContent=r.status==='published'?'已发布 · 第 '+r.generation+' 版':r.status==='preview'?'待发布 · 当前记忆第 '+r.generation+' 版':'草稿中暂无已确认的串联。';
 out.replaceChildren(button('返回草稿目录',async()=>showTopicDocuments(bundle,await api('library/topic-document-refinement'))));
 for(const item of r.items)out.append(el('p',summaryScopes[item.scope]+' · '+item.title+' · '+item.originals+' 条出处'));
 if(r.status==='preview')out.append(button('确认发布这些串联',async()=>{
  await api('library/draft-release-publish',{previewHash:r.previewHash,generation:r.generation,confirmed:true});
  await showDraftRelease(bundle);
 }));
}
function showTopicDocuments(bundle,review={}){
 clearTimeout(topicTimer);
 $('topicSummaryTitle').textContent='记忆草稿待确认区';
 $('topicSummaryIntro').hidden=true;
 $('topicSummaryStart').hidden=true;
 $('topicSummaryModelFields').hidden=true;
 $('topicSummaryStatus').textContent='待确认 · '+bundle.documents.length+' 份 Markdown · '+bundle.originals+' 条原文';
 const out=$('topicSummaryResult'),filters=el('div');
 filters.className='actions';
 const reviewBar=el('div');reviewBar.className='actions';
 reviewBar.append(button('模型拟名与分类',async()=>showDraftTaxonomy(bundle,await api('library/draft-taxonomy'))),button('发布已确认串联',()=>showDraftRelease(bundle)));
 const refresh=async action=>{
  const next=await api('library/topic-document-refinement'+action);
  documentVersion='current';
  showTopicDocuments(bundle,next);
 };
 if(!review.status||['empty','stale','preview'].includes(review.status))reviewBar.append(button('用 DeepSeek 整理当前草稿',()=>refresh('-start')));
 if(review.status==='working'||review.status==='incomplete'){
  reviewBar.append(el('span','DeepSeek 复整 · '+review.ready+' / '+review.batches+' 批'));
  if(review.failed)reviewBar.append(el('span',review.failed+' 批待重试'));
  if(review.status==='incomplete')reviewBar.append(button('重试未完成批次',()=>refresh('-retry')));
  else topicTimer=setTimeout(pollTopicSummaries,5000);
 }
 if(review.status==='preview'){
  const base=button('当前草稿',()=>{documentVersion='current';showTopicDocuments(bundle,review);});
  const suggestion=button('DeepSeek 整理建议',()=>{documentVersion='suggestion';showTopicDocuments(bundle,review);});
  base.setAttribute('aria-pressed',String(documentVersion==='current'));suggestion.setAttribute('aria-pressed',String(documentVersion==='suggestion'));
  reviewBar.append(base,suggestion,el('span','归并 '+review.metrics.merge+' 组 · 经过建议 '+review.metrics.event+' 组'));
 }
 for(const [scope,label] of Object.entries(summaryScopes)){
  const nav=button(label+' · '+bundle.counts[scope],()=>{documentScope=scope;showTopicDocuments(bundle,review);});
  nav.setAttribute('aria-pressed',String(documentScope===scope));
  filters.append(nav);
 }
 const list=el('div');
 list.className='source-picker';
 for(const card of bundle.documents.filter(d=>d.scope===documentScope)){
  list.append(button(card.label+' · '+card.count+' 条',()=>openTopicDocument(bundle,card,review)));
 }
 out.replaceChildren(reviewBar,filters,list);
}
const displayDraftText=value=>value.replace(/\\([\\\[\]*_~`])/gu,'$1')
 .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
function appendDraftParagraphs(container,text,openSource,sources){
 const links=new Map(sources.map(row=>[row.offlinePath,row]));
 container.replaceChildren();
 for(const line of text.split(/\r?\n/u)){
  if(!line.trim())continue;
  const heading=/^(#{1,3}) (.+)$/u.exec(line);
  const node=el(heading?['h2','h3','h4'][heading[1].length-1]:line.startsWith('> ')?'blockquote':'p');
  const content=heading?heading[2]:line.startsWith('> ')?line.slice(2):line;
  let cursor=0;
  for(const match of content.matchAll(/(?<!\\)\[([^\]\n]+)\]\((\.\.\/\.\.\/[^()\s]+\.txt)\)/gu)){
   let path;
   try{path=decodeURIComponent(match[2].slice(6));}catch{continue;}
   const source=links.get(path);
   if(!source)continue;
   node.append(document.createTextNode(displayDraftText(content.slice(cursor,match.index))),
    button(displayDraftText(match[1]),()=>openSource(source)));
   cursor=match.index+match[0].length;
  }
  node.append(document.createTextNode(displayDraftText(content.slice(cursor))));
  container.append(node);
 }
}
async function openTopicDocument(bundle,card,review){
 clearTimeout(topicTimer);
 const out=$('topicSummaryResult'),ref={bundleId:bundle.id,id:card.id};
 const refined=review?.status==='preview'&&documentVersion==='suggestion';
 let file=await api(refined?'library/topic-document-refinement-read':'library/topic-document-read',ref);
 const reader=el('section'),body=el('div'),editor=el('details'),area=el('textarea'),sourceList=el('details');
 area.value=file.text;area.rows=16;area.maxLength=180000;
 area.setAttribute('aria-label','Markdown 待确认稿');
 const revisionLabel=()=> '当前草稿 · Git '+file.revision.slice(0,10);
 const revision=el('small',refined?(file.unchanged?'本轮没有改动':file.adopted?'建议已保存为草稿':file.baseChanged?'整理建议 · 当前草稿已有更新':'DeepSeek 整理建议 · 待确认'):revisionLabel());
 const showOriginal=async row=>{
  const source=await api('library/topic-document-original',{...ref,path:row.path,sourceId:row.sourceId});
  reader.replaceChildren(el('h3',source.title),el('pre',source.text),el('code',source.path));
  reader.scrollIntoView({block:'nearest'});
 };
 appendDraftParagraphs(body,file.text,showOriginal,file.sources);
 editor.append(el('summary','编辑 Markdown 草稿'),area,button('保存待确认稿',async()=>{
  const saved=await api('library/topic-document-save',{...ref,revision:file.revision,text:area.value});
  file={...file,...saved,text:area.value};
  revision.textContent=revisionLabel();
  appendDraftParagraphs(body,file.text,showOriginal,file.sources);
 }));
 sourceList.append(el('summary','原话按主题 · '+file.sources.length+' 条'));
 const groups=new Map();
 for(const row of file.sources){
  const topic=row.topic||'待细分',section=groups.get(topic)??el('details');
  if(!groups.has(topic)){section.append(el('summary',topic));groups.set(topic,section);}
  section.append(button(row.title,()=>showOriginal(row)));
 }
 sourceList.append(...groups.values());
 out.replaceChildren(button('返回草稿目录',async()=>showTopicDocuments(bundle,await api('library/topic-document-refinement'))),revision);
 if(!refined)out.append(editor);
 if(refined){
  const panel=el('section'),tabs=el('div');
  panel.className='topic-review-diff';
  tabs.className='actions';
  panel.hidden=true;
  const markdown=button('查看整理稿',()=>{panel.hidden=true;body.hidden=false;});
  const compare=button('对比本轮改动',async()=>{
   const d=await api('library/topic-document-refinement-compare',{...ref,revision:file.revision,sha256:file.sha256});
   if(!panel.isConnected)return;
   panel.replaceChildren(el('h3','本轮改动对比'),el('p','整理前 Git '+d.revision.slice(0,10)+' · 对照本轮待确认稿','muted'));
   if(d.unchanged)panel.append(el('p','本轮没有改动这份文件。'));
   else FishMemoryDiff.render(panel,d.before,d.after);
   panel.hidden=false;body.hidden=true;
  });
  tabs.append(markdown,compare);out.append(tabs,panel);
 }
 if(refined&&!file.unchanged&&!file.adopted&&!file.baseChanged)out.append(button('采用为草稿',async()=>{
  await api('library/topic-document-refinement-accept',{...ref,revision:file.revision,sha256:file.sha256});
  documentVersion='current';
  await openTopicDocument(bundle,card,review);
 }));
 out.append(sourceList,reader,body);
}
function pollTopicSummaries(){
 if(busy){topicTimer=setTimeout(pollTopicSummaries,1500);return;}
 void refreshTopicSummaries();
}
async function refreshTopicSummaries(page=topicPage){
 const request=++topicRequest;
 try{
  const documents=await api('library/topic-documents');
  if(request!==topicRequest)return;
  if(documents.status==='preview'){
   const review=await api('library/topic-document-refinement');
   if(request===topicRequest)showTopicDocuments(documents,review);
   return;
  }
  const r=await api('library/topic-summaries',page);
  if(request===topicRequest){topicPage=page;showTopicSummaries(r);}
 }catch(e){if(request===topicRequest)$('topicSummaryStatus').textContent=window.FishWorkspace.errorMessage(e.message);}
}
$('topicSummaryStart').onclick=()=>act(async()=>{
 const request=++topicRequest;
 const r=await api('library/topic-summaries-start');
 if(request===topicRequest){topicPage={};showTopicSummaries(r);}
});
$('topicSummaryModels').onclick=()=>act(readTopicModels);
$('topicSummaryRefine').onclick=()=>act(async()=>{
 const key=$('topicSummaryModel').value;
 if(!key)throw Error('请先选择本次整理的模型。');
 const [provider,model]=JSON.parse(key);
 const request=++topicRequest;
 const result=await api('library/topic-summaries-refine',{provider,model});
 if(request===topicRequest){topicPage={};showTopicSummaries(result);}
});
async function showWordSuggestions(channel,before){
 const data=await api('library/word-suggestions',{channel,before});
 if($('channel').value!==channel)return;
 const box=$('wordDiscovery');
 if(before===undefined){
  box.replaceChildren(el('h3','聊天里新解释的词'),el('p','开启后，只留意这段聊天里人明确解释的说法，例如“收网”是指把照片收齐。核对后才会用于聊天。'));
  box.append(button(data.enabled?'停止留意这段聊天':'从现在起留意这段聊天',async()=>{
   await api('library/watch-words',{channel,enabled:!data.enabled});await showWordSuggestions(channel);
  }));
 }
 for(const item of data.suggestions){
  const row=el('div');row.className='file-row';row.append(el('h3',item.term),el('p',item.meaning),el('blockquote',item.quote));
  for(const [choice,label] of [['accept','确认这个解释'],['dismiss','略过']])row.append(button(label,async()=>{
   await api('library/decide-word',{channel,id:item.id,choice,confirm:true});await showLanguage();
  }));
  box.append(row);
 }
 if(data.nextBefore){const more=button('再看较早的候选',async()=>{await showWordSuggestions(channel,data.nextBefore);more.remove();});box.append(more);}
}
async function showLanguage(after=null,filter=$('wordFilter').value.trim()){
 const channel=$('channel').value;
 if(!channel)throw Error('请先选择要查看的聊天。');
 const page=await api('library/word-page',{channel,filter,after});
 if($('channel').value!==channel)return;
 const words=page.words;
 if(!after)$('meanings').replaceChildren();
 for(const m of words){
  const row=el('div');row.className='file-row';
  const edit=el('details'),label=el('label','改成什么解释'),meaning=el('textarea');
  meaning.value=m.meaning;meaning.maxLength=300;label.append(meaning);
  const note=el('label','使用左侧刚选的原话和引用'),different=el('input');different.type='checkbox';note.prepend(different);
  let key=crypto.randomUUID();function changed(){key=crypto.randomUUID();}
  meaning.oninput=changed;different.onchange=changed;
  edit.append(el('summary','纠正这个解释'),label,note,button('确认替换这一个解释',async()=>{
   const payload={channel,id:m.id,meaning:meaning.value,expectedRevision:m.revision,operationId:key,confirm:true};
   if(different.checked){
    if(!$('languageSource').value)throw Error('请先从左侧选择支持新解释的原话。');
    const [id,ref]=JSON.parse($('languageSource').value);payload.sourceIds=[id];payload.basis=[{ref,quote:$('quote').value}];
   }
   await api('library/correct-word',payload);await showLanguage();
  }));
  row.append(el('h3',m.term),el('p',m.meaning),el('blockquote',m.proof.map(p=>p.quote).join('\n')),edit);
  if(m.hasHistory){
   const past=el('div');let next=m.id;
   const older=button('查看解释的修改记录',async()=>{
    const page=await api('library/word-history',{channel,id:next});
    for(const v of page.versions){past.append(el('p',v.confirmedAt.slice(0,10)+' · '+v.meaning),el('blockquote',v.proof.map(p=>p.quote).join('\n')));}
    next=page.nextId;if(next)older.textContent='继续看更早的解释';else older.remove();
   });row.append(older,past);
  }
  row.append(button('停用这个解释',async()=>{await api('library/retire',{id:m.id,channel,expectedRevision:m.revision,confirm:true});await showLanguage();}));
  $('meanings').append(row);
 }
 if(!words.length&&!after)$('meanings').append(el('p',filter?'没找到相符的用词。':'这个范围还没有已确认的用词。'));
 if(page.next){
  const more=button('再看较早的用词',async()=>{await showLanguage(page.next,filter);more.remove();});
  $('meanings').append(more);
 }
 if(!after)await showWordSuggestions(channel);
}
async function locations(){
 const s=await api('library/locations');$('libraryLocations').hidden=false;const choices=$('switchChoices');choices.replaceChildren();
 for(const v of s.libraries){const label=v.id==='original'?'原库':'恢复副本 · '+new Date(v.created).toLocaleString()+' · '+v.id.slice(-4);
  if(v.id===s.active){$('currentLibrary').textContent=label;continue;}
  choices.append(button('切换到'+label,async()=>{
   const out=$('restorePreview');out.replaceChildren(el('p','切换前会先沿用这个伙伴后来停用的原话。完成后，新聊天会读取「'+label+'」。你随时可以切回来。'),button('确认切换',async()=>{await api('library/switch',{target:v.id,expected:s.active,confirm:true});window.fishNavigate('/library#locations-'+crypto.randomUUID());}));
  }));
 }
}
$('chatInLibrary').onclick=()=>act(async()=>{const r=await api('ordinary/start',{workspace:'own'});window.fishOpenSession(r.sessionId);});
function archiveSearch(preview){
 const box=el('details'),label=el('label','标题或原话关键词'),query=el('input'),results=el('div');
 box.append(el('summary','只读核对备份当天的原话'),el('p','这里按备份当天的权限显示。查看不会切库，内容不会送入聊天。'));
 query.maxLength=120;label.append(query);
 const run=async(q,offset)=>{
  const page=await api('library/backup-inspect',{id:preview.id,manifestSha256:preview.manifestSha256,confirm:true,query:q,offset});
  if(!offset)results.replaceChildren();
  for(const item of page.items){const row=el('details');row.append(el('summary',item.title),el('p',item.body));for(const quote of item.originals)row.append(el('blockquote',quote));results.append(row);}
  if(!page.items.length&&!offset)results.append(el('p','这份备份里没有找到可核对的条目。'));
  if(page.nextOffset!=null){const more=button('再看五条',async()=>{await run(q,page.nextOffset);more.remove();});results.append(more);}
 };
 box.append(label,button('在旧备份里查找',()=>run(query.value,0)),results);
 box.ontoggle=()=>{if(!box.open){results.replaceChildren();query.value='';}};
 return box;
}
function transferSummary(p){
 return '备份时间 '+new Date(p.createdAt).toLocaleString()+'。停用决定截至 '+new Date(p.asOf).toLocaleString()+'，共 '+p.stopped+' 条。';
}
function prepareTransfer(p,out){
 return button('准备换机副本',async()=>{
  const pack=await api('library/transfer-prepare',{id:p.id,manifestSha256:p.manifestSha256,confirm:true});
  const code=el('input');code.readOnly=true;code.value=pack.code;code.setAttribute('aria-label','原机核对码');code.onclick=()=>code.select();
  out.replaceChildren(el('p',transferSummary(pack)),el('p','将以下整个文件夹复制到新电脑的接收目录。里面含原话，请自己保管。'),el('p',pack.folder),el('p','在新电脑粘贴此核对码。打包后若又停用原话，请重新准备换机副本。'),code);
 });
}
async function restore(id){const p=await api('library/restore-preview',{id}),out=$('restorePreview');out.replaceChildren(el('p','已逐项核验 '+p.files+' 个文件。恢复会创建一个新副本，当前库不变。'),archiveSearch(p),button('确认恢复到新目录',async()=>{const r=await api('library/restore',{id,manifestSha256:p.manifestSha256,confirm:true});out.replaceChildren(el('p','恢复与完整性核验完成。新副本：'+r.destination),el('p','尚未切换正在使用的库。'));if(window.fishNavigate)await locations();}));
 if(!$('transferReceive').hidden)out.append(prepareTransfer(p,out));
 if(p.baseId){
  out.append(el('p','这份差量备份沿用了 '+p.reusedFiles+' 个文件。请同时保留 '+new Date(p.baseCreatedAt).toLocaleString()+' 的完整底本。'));
 }else{
  out.append(el('p','以后再备份时，可以保留这个完整底本，只另外存发生变化的文件。恢复时两份都需要。'),
   button('用这份底本创建差量备份',async()=>{
    const saved=await api('library/backup',{baseId:id,baseManifestSha256:p.manifestSha256});
    await refresh();await restore(saved.id);
   }));
 }
}
async function exploreDetail(id){const j=await api('library/explore-inspect',{id}),out=$('explorationDetail');out.replaceChildren(el('h3',j.title));if(j.visit){const v=j.visit,p=v.picked;out.append(el('p',j.status==='ready'?'已写进这段聊天的鱼的日记。':(j.errorMessage??labels[j.status]??'进度待核对')));if(p)out.append(el('h3',p.title),el('p',v.reason));if(v.unavailable?.length)out.append(el('p','没有读到搜索结果的平台：'+v.unavailable.join('、')));if(v.frames)out.append(link('打开这段聊天的鱼的日记','/agency#'+new URLSearchParams({channel:j.channel,diary:'latest'})),renderVideoEvidence({platform:p.platform,id:p.id,synthetic:!['public','playlist'].includes(v.mode),filmId:v.filmId,frames:v.frames}));
 if(j.status==='ready'){
  const options=[['easier','下次想看入门'],['deeper','下次想看进阶'],['any','按兴趣挑就好']];
  if(j.feedback?.difficulty)out.append(el('p','已记下：'+options.find(([k])=>k===j.feedback.difficulty)?.[1]));
  for(const [difficulty,label] of options)out.append(button(label,async()=>{
   await api('library/explore-feedback',{id,difficulty,operationId:crypto.randomUUID()});await exploreDetail(id);
  }));
 }
 return;}if(j.followup)out.append(el('p','这页来自《'+j.followup.pageTitle+'》，当时选它是因为标题提到了“'+j.followup.matched.join('、')+'”。'));if(j.recording)out.append(el('p',(j.recording.synthetic?'合成目录':'导入的目录')+' · '+j.recording.platform+' · 标题或简介提到了：'+j.recording.matched.join('、')));if(j.error){out.append(el('p',j.errorMessage));const detail=el('details');detail.append(el('summary','查看排查信息'),el('code',j.error));out.append(detail);}for(const [index,p]of j.pages.entries()){const d=el('details');d.append(el('summary',p.title),el('p',p.url),el('p',(p.scope==='public-timed-captions'?'字幕 · '+p.cues+' 段 · ':'')+(p.scope==='recorded-video-catalog'?'目录记录时间：':'读取时间：')+p.retrievedAt+(p.scope==='public-page-metadata'?'（摘自页面登记的公开资料）':p.truncated?'（只保留部分内容）':'')),el('pre',p.text));if(j.status==='ready'&&!p.synthetic)d.append(button('保留此次摘录和网址',async()=>{const kept=await api('library/explore-keep',{id,index,confirm:true});await api('library/external-link',{sourceId:kept.sourceId,url:p.url});await exploreDetail(id);}));
 if(p.sourceId&&!p.synthetic){const refs=await api('library/external-list',{sourceId:p.sourceId}),ref=refs.find(r=>r.url===p.url);
  if(ref&&!ref.media)d.append(button('允许保存当前网页原件',async()=>{await api('library/external-save',{sourceId:p.sourceId,id:ref.id,url:ref.url,confirm:true});await exploreDetail(id);}));
  if(ref?.media){const items=await api('library/media-list',{sourceId:p.sourceId}),item=items.find(i=>i.id===ref.media);if(item){const preview=el('div');d.append(button('打开已存原件',()=>openMedia(p.sourceId,item,preview)),preview);}}
 }out.append(d);}if(j.status==='ready'){
 const note=el('textarea');note.maxLength=500;note.setAttribute('aria-label','这次阅读的反馈');note.placeholder='哪一点有用，或者下次想换个方向？（可省略）';
 const history=el('details');history.append(el('summary','历次阅读反馈'));
 for(const f of j.feedbackHistory??(j.feedback?[j.feedback]:[])){
  history.append(el('p',new Date(f.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' · '+(f.useful?'有收获':'不太相关')+(f.note?' · '+f.note:'')));
 }
 const answers=el('div');
 for(const [label,useful] of [['这次探索有收获',true],['不太相关',false]]){
  const reply=button(label,async()=>{
   for(const b of answers.querySelectorAll('button'))b.disabled=true;
   try{
    await api('library/explore-feedback',{id,useful,note:note.value.trim(),operationId:crypto.randomUUID()});
    await exploreDetail(id);if($('channel').value===j.channel)await readingIdeas();
   }finally{for(const b of answers.querySelectorAll('button'))b.disabled=false;}
  });answers.append(reply);
 }
 out.append(note,answers,history);
}}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('channelScope').classList.toggle('hidden',!['learn','language','explore'].includes(b.dataset.tab));document.querySelectorAll('.manage-section').forEach(s=>s.classList.toggle('hidden',s.id!==b.dataset.tab));});
$('refresh').onclick=()=>act(()=>Promise.all([refresh(),refreshWhole(),refreshTopicSummaries()]));$('searchGo').onclick=()=>act(()=>catalog(true));$('moreMemories').onclick=()=>act(()=>catalog());$('moreOriginals').onclick=()=>act(sourcePage);
$('moveLeaf').onclick=()=>act(async()=>{
 if(selectedPaths.size!==1)throw Error('请先勾选一条记忆。');
 await previewLeaf({action:'move',path:[...selectedPaths][0],title:$('moveTitle').value,topic:$('moveTopic').value},$('movePreview'));
});
$('classify').onclick=()=>act(async()=>{await api('library/enqueue',{kind:'semantic',paths:[...selectedPaths],effort:$('effort').value,operationId:crypto.randomUUID()});await refresh();});
$('organize').onclick=()=>act(async()=>{await api('library/batch',{sourceIds:[...selectedSources],effort:$('effort').value,operationId:crypto.randomUUID()});await refresh();});
$('usageDay').value=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
$('usageDay').oninput=()=>$('dayUsage').replaceChildren();
$('loadUsage').onclick=()=>act(async()=>{
 const out=$('dayUsage');out.replaceChildren();
 const report=await api('library/day-usage',{day:$('usageDay').value});
 if(!report.groups.length)out.append(el('p','这一天还没有整理用量记录。'));
 for(const g of report.groups){
  out.append(el('h3',effortLabel(g.effort)+' · '+g.calls+' 次尝试'),
   el('p','有数字的部分共输入 '+g.input+'、输出 '+g.output+' 个词元。另有 '+g.unknownInput+' 次输入、'+g.unknownOutput+' 次输出缺少数字。'),
   el('p',g.notDispatched+' 次明确未送出，'+g.pending+' 次仍等结果，'+g.recovered+' 次后来找回回答。'));
  if(g.estimated)out.append(el('p','缺少用量记录的部分，手动估算共输入 '+g.estimated.input+'、输出 '+g.estimated.output+' 个词元，仅供参考。'));
 }
});
$('saveSchedule').onclick=()=>act(async()=>{await api('library/settings',{enabled:$('enabled').checked,effort:$('effort').value,startHour:Number($('startHour').value),endHour:Number($('endHour').value),dailyCallLimit:$('dailyCallLimit').value===''?null:Number($('dailyCallLimit').value)});await refresh();});
let selectedModel=null;
async function readSharedModels(){
 const select=$('model');
 try{
  models=(await api('talk/link-models')).routes.filter(m=>m.provider!=='fish-rings-local-recorder');
  select.replaceChildren(new Option(models.length?'请选择 DSH 模型':'DSH 尚未提供模型',''));
  for(const [i,m] of models.entries()){
   const o=new Option(m.label??m.model,String(i));select.add(o);
   if(m.provider===selectedModel?.provider&&m.model===selectedModel?.model)select.value=String(i);
  }
 }catch{models=[];select.replaceChildren(new Option('模型读取失败，点上方按钮重试',''));}
}
$('loadModels').onclick=()=>act(readSharedModels);
$('chooseModel').onclick=()=>act(async()=>{const m=models[$('model').value];if(!m)throw Error('请先读取并选择模型。');await api('talk/link-choose',{provider:m.provider,model:m.model,reasoningEffort:'low'});await refresh();});
function connectSearch(input,submit,run){
 $(submit).onclick=()=>act(run);
 $(input).onkeydown=event=>{
  if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();act(run);}
 };
}
connectSearch('wordFilter','findWords',()=>showLanguage());
$('wordFilterClear').onclick=()=>act(async()=>{$('wordFilter').value='';await showLanguage();});
connectSearch('channelQuery','findChannels',()=>findChannels());
$('channel').onchange=()=>{$('chooseChannel').open=false;$('channelQuery').value='';$('channelResults').replaceChildren();$('wordFilter').value='';$('readingPlan').replaceChildren();$('intakeChoices').replaceChildren();$('wordDiscovery').replaceChildren();$('meanings').replaceChildren();$('interest').replaceChildren();$('explorationDetail').replaceChildren();};
async function renderIntake(channel,before){
 const data=await api('library/intake-preview',{channel,before});
 if($('channel').value!==channel)return;
 const container=$('intakeChoices');
 if(before===undefined){
  container.replaceChildren(el('p','只列这段聊天在鱼的年轮中已保存、尚未排队或发布的原话。选择后按后台时间和档位整理。'));
  container.append(button(data.enabled?'停止自动排队':'以后这段聊天自动排队',async()=>{
   await api('library/intake-watch',{channel,enabled:!data.enabled});await renderIntake(channel);
  }));
  if(data.enabled)container.append(el('p','停止时会取消尚未发出的自动任务。已经返回的候选仍可核对。'));
 }
 const chosen=new Set(),group=el('div');
 for(const item of data.items)group.append(checkbox(item.snippet,item.id,chosen));
 if(data.items.length)group.append(button('把这页选中的对话排入整理',async()=>{
  if(!chosen.size)throw Error('请先勾选想整理的对话。');
  const result=await api('library/intake-submit',{channel,ids:[...chosen],confirm:true});
  await refresh();await renderIntake(channel);
  container.prepend(el('p','这次有 '+result.queued+' 段原话进入队列。'));
 }));
 else group.append(el('p',data.nextBefore?'这页没有待整理的对话。':'这一页已经看完。'));
 container.append(group);
 if(data.nextBefore){const more=button('再看早一些的对话',async()=>{await renderIntake(channel,data.nextBefore);more.remove();});container.append(more);}
}
$('intakePreview').onclick=()=>act(()=>{if(!$('channel').value)throw Error('请先在上方选择一段聊天。');return renderIntake($('channel').value);});
$('loadLanguage').onclick=()=>act(showLanguage);$('languageSource').onchange=()=>{$('quote').value=(()=>{if(!$('languageSource').value)return '';const [id,ref]=JSON.parse($('languageSource').value);return originals.get(id)?.evidence.find(u=>u.ref===ref)?.text.slice(0,1000)??'';})();};
$('learnWord').onclick=()=>act(async()=>{if(!$('languageSource').value)throw Error('请先选择一段原话。');const [source,ref]=JSON.parse($('languageSource').value);await api('library/learn',{channel:$('channel').value,term:$('term').value,meaning:$('meaning').value,sourceIds:[source],basis:[{ref,quote:$('quote').value}],confirm:true});await showLanguage();});
$('suggestWords').onclick=()=>act(async()=>{await api('library/enqueue',{kind:'vocabulary',sourceIds:[...selectedSources],channel:$('channel').value,effort:$('effort').value,operationId:crypto.randomUUID()});await refresh();});
$('loadInterests').onclick=()=>act(async()=>{const r=await api('agency/interest-page',{channel:$('channel').value,limit:100});$('interest').replaceChildren();for(const i of r.items.filter(i=>!i.contentUnavailable&&i.choice.status==='adopted')){const o=el('option',i.title);o.value=i.key;$('interest').append(o);}});
async function readingIdeas(){
 const channel=$('channel').value;
 if(!channel)throw Error('请先选择一段聊天。');
 const items=await api('library/explore-suggest',{channel});
 if($('channel').value!==channel)return;
 const out=$('readingPlan');out.replaceChildren();
 if(items.length){
  const sites=[...new Set(items.map(p=>new URL(p.url).origin))],label=el('label','让她从哪个站点挑一篇'),site=el('select');
  for(const origin of sites){const option=el('option',new URL(origin).hostname);option.value=origin;site.append(option);}label.append(site);
  const operationBySite=new Map();
  out.append(label,button('让她按兴趣挑一篇',async()=>{
   if(channel!==$('channel').value)throw Error('请先刷新当前聊天的阅读建议。');
   const origin=site.value,ids=items.filter(p=>new URL(p.url).origin===origin).map(p=>p.id);
   if(!operationBySite.has(origin))operationBySite.set(origin,crypto.randomUUID());
   const next=await api('library/explore-choose',{channel,origin,ids,confirm:true,operationId:operationBySite.get(origin)});
   await refresh();await readingIdeas();await exploreDetail(next.id);
  }));
 }
 if(!items.length)out.append(el('p','暂时没有合适的新文章。可以先安排一次阅读，或去谈谈别的兴趣。'));
 for(const item of items){
  const card=el('div');card.className='file-row';
  card.append(el('h3',item.title),el('p','在《'+item.pageTitle+'》里看到这条链接。标题提到了“'+item.matched.join('、')+'”，和“'+item.interest+'”有关。'),
   el('p',(item.entryKind==='product'?'商品 · ':item.entryKind==='post'?'帖子 · ':'')+item.url));
  if(item.external)card.append(el('p','这一条会打开另一个网站：'+new URL(item.url).hostname));
  if(item.positiveFeedback)card.append(el('p','你觉得上次阅读有收获，所以优先推荐。'));
  card.append(button('安排阅读这一页',async()=>{
   await api('library/explore-accept',{channel,id:item.id,confirm:true});
   await refresh();await readingIdeas();
  }));out.append(card);
 }
}
$('readingIdeas').onclick=()=>act(readingIdeas);
$('exploreStart').onclick=()=>act(async()=>{await api('library/explore',{channel:$('channel').value,key:$('interest').value,discover:$('discover').checked,urls:$('urls').value.split('\n').map(s=>s.trim()).filter(Boolean),operationId:crypto.randomUUID()});await refresh();});
const asInstant=id=>$(id).value?new Date($(id).value).toISOString():null;
function validityText(window){
 if(!window)return '普通记忆';
 if(window.state==='historical')return '仅作历史记录';
 if(window.state==='needs_check')return '待核实';
 const local=stamp=>new Date(stamp).toLocaleString();
 return [window.from?'从 '+local(window.from)+' 起':'',window.until?'到 '+local(window.until)+' 前':''].filter(Boolean).join('，')+' 可用于聊天';
}
async function previewLeaf(request,out){
 const expectedSnapshot=(await api('library/catalog',{limit:1})).snapshotId;
 const p=await api('library/leaf-preview',{...request,expectedSnapshot});
 out.replaceChildren(el('h4','当前版本'),el('p',p.before?p.before.topic+' · '+p.before.title+'\n'+p.before.text:'这条记忆当前已移出。'),
  el('h4','确认后'),el('p',p.after.topic+' · '+p.after.title+'\n'+p.after.text),el('small',validityText(p.after.validity)));
 out.append(button('确认发布为新版本',async()=>{
  const result=await api('library/leaf-confirm',{candidateId:p.candidateId,confirm:true});await catalog(true);
  out.replaceChildren(el('p','已保存为第 '+result.generation+' 版。'));
 }));
}
async function pastTree(selector){
 const out=$('pastTree');out.replaceChildren();const result=await api('library/tree-at',selector);
 if(result.status!=='ready'){out.append(el('p',result.status==='unknown_time'?'旧库没有保存准确发布时间，请按版本号查看。':'这个时间或版本没有可查看的发布。'));return;}
 const receipt=result.receipt,actions={experience:'更新经历',entry:'编辑记忆',identity:'初始化',organization:'整理原话',knowledge:'分类与关联',removal:'移出记忆',dialogue:'从对话发布',validity:'更新使用时段',exchange:'导入',review:'发布候选'};
 out.append(el('h3','第 '+result.generation+' 次发布 · 当前可读 '+result.entries.length+' 条'));
 if(receipt){out.append(el('p',new Date(receipt.at).toLocaleString()+' · '+(actions[receipt.action]??'其他操作')+' · 本机主人权限'));if(receipt.taskId)out.append(el('small','操作记录 '+receipt.taskId));}
 else out.append(el('p','旧版本未登记发布时间和操作来源。'));
 for(const n of result.entries){const row=el('details');row.append(el('summary',n.topic+' · '+n.title),el('small',validityText(n.validity)),el('p',n.text));if(!n.path.startsWith('identity/')){const preview=el('div');row.append(button('预览还原这条记忆',()=>previewLeaf({action:'restore',path:n.path,fromSnapshot:result.snapshotId},preview)),preview);}out.append(row);}
}
$('timeTravel').onclick=()=>act(()=>pastTree({at:asInstant('treeAt')}));
$('versionTravel').onclick=()=>act(()=>pastTree({generation:Number($('treeGeneration').value)}));
$('recallSave').onclick=()=>act(()=>api('library/recall-settings',{maxCandidates:Number($('recallCandidates').value),maxMemories:Number($('recallCount').value),maxCharacters:Number($('recallChars').value)}));
$('factSet').onclick=()=>act(async()=>{
 if(selectedPaths.size!==1)throw Error('请先勾选一条记忆。');
 const [path]=selectedPaths,state=$('factState').value,validity=state?{state,...(state==='bounded'?{from:asInstant('factFrom'),until:asInstant('factUntil')}:{})}:null;
 const expectedSnapshot=catalogSnapshot,out=$('factResult');out.replaceChildren(el('p',path+' · '+$('factState').selectedOptions[0].textContent+(state==='bounded'?' · '+($('factFrom').value||'不限')+' 至 '+($('factUntil').value||'不限'):'')),button('确认并保存新版本',async()=>{const p=await api('library/validity',{path,validity,expectedSnapshot,confirm:true});out.replaceChildren(el('p','已保存为第 '+p.generation+' 次发布。'));await catalog(true);}));
});
$('exchangeExport').onclick=()=>act(async()=>{const v=await api('library/export',{paths:[...selectedPaths]});$('exchangeResult').replaceChildren(el('p','已导出 '+v.count+' 条记忆和 '+v.sources+' 份原话。文件在 DSH 所在电脑：'),el('code',v.location));});
$('exchangeFile').onchange=()=>$('exchangeResult').replaceChildren();
$('exchangePreview').onclick=()=>act(async()=>{
 const input=$('exchangeFile').files[0],out=$('exchangeResult');out.replaceChildren();if(!input||input.size>1000000)throw Error('请选择一份 1 MB 以内的记忆交换文件。');
 const file=JSON.parse(await input.text()),p=await api('library/import-preview',{file});
 if(p.alreadyImported){out.append(el('p','这份文件已经导入过。'));return;}
 out.append(el('p',p.count+' 条记忆，'+p.sources+' 份原话。'));
 const sources=new Map(file.sources.map(s=>[s.id,s.text]));
 for(const n of file.entries){
  const entry=el('details');entry.append(el('summary',n.topic+' · '+n.title),el('small',validityText(n.validity)),el('p',n.text),el('strong','交换文件中的依据'));
  for(const id of n.sourceIds)entry.append(el('blockquote',sources.get(id)));
  out.append(entry);
 }
 if(p.conflicts.length){out.append(el('p','这些路径已存在：'+p.conflicts.join('、')));return;}
 out.append(button('确认导入并发布',async()=>{const v=await api('library/import-confirm',{file,previewHash:p.previewHash,confirm:true});out.replaceChildren(el('p','已导入第 '+v.generation+' 次发布。'));await catalog(true);}));
});
let dailyPolling=false,dailyEnabled=false,dailyEpoch=0;
setInterval(async()=>{
 if(document.hidden||busy||dailyPolling||!dailyEnabled||$('protect').classList.contains('hidden'))return;
 dailyPolling=true;const epoch=dailyEpoch;
 try{const p=await api('library/daily-state');if(!busy&&dailyEnabled&&dailyEpoch===epoch)showDailyBackup(p,false);}catch{}finally{dailyPolling=false;}
},5000);
function showDailyBackup(plan,fillInputs=true){
 if(fillInputs)dailyEpoch++;dailyEnabled=!!plan?.enabled;$('dailyBackup').hidden=!plan;if(!plan)return;
 if(fillInputs){$('dailyFolder').value=plan.folder;$('dailyHour').value=plan.hour;}
 $('dailyNow').hidden=!plan.enabled;$('dailyPause').hidden=!plan.enabled;
 $('dailyEnable').textContent=plan.enabled?'保存备份设置':'启用每日备份';
 const issues={damaged:'今天的副本校验失败，请检查备份盘。',full:'备份盘空间不足。',unavailable:'请检查备份盘的连接和写入权限。'};
 $('dailyState').textContent=plan.enabled?(plan.issue?(issues[plan.issue]+' 下次重试 '+new Date(plan.retryAt).toLocaleTimeString()):plan.busy?'正在备份。':'已启用，每天 '+plan.hour+' 时后在空闲时备份。'):'每日备份已关闭。';
 $('dailyLast').textContent=plan.last?'上次完成于 '+new Date(plan.last.asOf).toLocaleString()+'，包含 '+plan.last.stopped+' 条停用决定。副本位置 '+plan.last.folder:'还没有完成的每日备份。';
}
$('dailyEnable').onclick=()=>act(async()=>showDailyBackup(await api('library/daily-configure',{enabled:true,folder:$('dailyFolder').value.trim(),hour:$('dailyHour').value===''?null:Number($('dailyHour').value),confirm:true})));
$('dailyPause').onclick=()=>act(async()=>showDailyBackup(await api('library/daily-configure',{enabled:false,confirm:true})));
$('dailyNow').onclick=()=>act(async()=>{try{await api('library/daily-run');}finally{await refresh();}});
$('transferCode').oninput=()=>$('transferResult').replaceChildren();
$('transferPreview').onclick=()=>act(async()=>{
 const code=$('transferCode').value.trim(),out=$('transferResult');
 out.replaceChildren();
 const p=await api('library/transfer-preview',{code});
 out.replaceChildren(el('p',transferSummary(p)),el('p','已核对 '+p.files+' 个文件。接收后，你可以先查旧原话，再选择是否切换。'),
  button('确认接收到备份列表',async()=>{
   const loaded=await api('library/transfer-accept',{code,confirm:true});
   await refresh();out.replaceChildren(el('p','副本已接收。'));await restore(loaded.id);
  }));
});
$('backup').onclick=()=>act(async()=>{await api('library/backup');await refresh();});
function backupEvidence(plan){
 const section=el('section'),rows=el('div');
 async function page(before=null){
  const list=await api('library/backup-history',{before});
  if(!list.backups.length&&!before)rows.append(el('p','本库没有登记过手动备份。'));
  for(const copy of list.backups){
   const line=el('p',new Date(copy.createdAt).toLocaleString()+' · ');
   if(!copy.available)line.append('副本或底本不在本机，无法核对。');
   else line.append(button('核对这份备份',async()=>{
    const r=await api('library/removal-backup',{id:copy.id,manifestSha256:copy.manifestSha256,planId:plan.id,previewHash:plan.previewHash});
    line.replaceChildren(new Date(r.createdAt).toLocaleString()+' · '+retentionText(r,r.selected));
   }));
   rows.append(line);
  }
  if(list.nextBefore!=null){const more=button('更早的备份',async()=>{await page(list.nextBefore);more.remove();});rows.append(more);}
 }
 const open=button('查看哪些旧备份能读回原话',async()=>{await page();open.remove();});
 section.append(open,rows);return section;
}
if(!window.fishNavigate)$('removalMode').querySelector('option[value="permanent"]').remove();
$('removalMode').onchange=()=>act(async()=>{
 const available=$('removalMode').value==='permanent';
 $('stoppedPlanLabel').hidden=!available;
 if(!available)return;
 const picker=$('stoppedPlan');picker.replaceChildren(new Option('使用这次勾选的记忆或原话',''));
 for(const plan of await api('library/stopped-plans',{}))picker.append(new Option('此前停用的 '+plan.count+' 段 · '+plan.id.slice(0,8),plan.id));
});
$('removalPreview').onclick=()=>act(async()=>{
 const mode=$('removalMode').value,stoppedPlan=mode==='permanent'&&$('stoppedPlan').value;
 const selection=stoppedPlan?{stoppedPlan}:{...(selectedPaths.size?{paths:[...selectedPaths]}:{}),...(mode==='permanent'&&selectedSources.size?{sourceIds:[...selectedSources]}:{})};
 const p=await api('library/removal-preview',{...selection,mode}),out=$('removalDetail'),permanent=p.mode==='permanent',source=p.mode!=='memory';
 out.replaceChildren(el('p',p.note),el('h3','当前库会怎样变化'),el('p','本次影响 '+p.paths.length+' 条可见记忆、'+p.sourceIds.length+' 段原话，相关的 '+p.impact.evidenceLinks+' 条有依据的连线会从当前图中消失。'));
 for(const title of p.titles)out.append(el('p',title));
 if(p.impact.media){const m=p.impact.media;out.append(el('p','这些原话有 '+m.saved+' 份已保存附件、'+m.pending+' 份未传完。'+(p.mode==='permanent'?'它们会从当前库删除，历史备份仍保留。':'停用后也无法从这些原话打开附件。')));}
 const refs=p.impact.references;
 if(refs)out.append(el('h3','还有哪些地方引用了原话'),el('p','预览时有 '+refs.meanings+' 个在用词义、'+refs.proposals+' 份待处理的分类或关联建议、'+refs.jobs+' 个有来源的后台任务引用了这些原话。'),
  el('p',permanent?'依赖原话的聊天回执、日记条目和后台任务会一并清理。':source?'停用后，这些记录不能再使用这份依据。已经发出的请求和历史记录仍然保留。':'这次只移出树上的条目，原话仍可作为词义、建议和整理任务的依据。'));
 if(p.impact.shared.length){
  const siblings=el('details');siblings.append(el('summary',p.impact.shared.length+' 条其他记忆共用这些原话 · '+(source?'一并停止使用':'继续保留')));
  for(const n of p.impact.shared)siblings.append(el('p',n.title));out.append(siblings);
 }
 out.append(el('h3','搜索、聊天和历史'),
  el('p',source?'新搜索、聊天检索和历史回看都按当前限制过滤。依赖这些原话的词义、整理建议也不能继续采用。':'新搜索和聊天不再找回所选条目。旧版本、保存的原话及有独立依据的词义仍可查，日后也可能从原话重新整理。'),
  el('h3','已经保存的副本'),
  el('p','这次操作不会擦除已经导出的文件、早先的备份、DSH 聊天记录或 Bot 原库。旧备份可单独核对；恢复副本接入聊天前，会自动沿用后来停用的原话。'),
  backupEvidence(p));
 if(permanent){
  const location=await api('library/locations',{}),confirm=button('永久删除当前库中的这几段原话',async()=>{
   confirm.disabled=true;
   try{await api('library/permanent-delete',{id:p.id,previewHash:p.previewHash,library:location.active,confirm:true,keepBackups:true});selectedPaths.clear();selectedSources.clear();window.fishNavigate('/library#locations-erased');}
   catch(error){confirm.disabled=false;throw error;}
  });
  out.append(el('p','删除中途关闭插件，下次打开会先完成清理。用过原话的宿主聊天可以留作历史，请新开聊天继续。'),confirm);
  return;
 }
 out.append(button('确认按此范围处理',async()=>{await api('library/remove',{id:p.id,previewHash:p.previewHash,confirm:true});selectedPaths.clear();await catalog(true);out.replaceChildren(el('p','范围处理已完成。'));}));
});
void refreshWhole();
void refreshTopicSummaries();
act(async()=>{await refresh();await readSharedModels();await catalog(true);await sourcePage();
 const mediaRoute=(window.FISH_ROUTE_HASH||location.hash).match(/^#media\/([^/]{1,220})$/);
 if(mediaRoute){const source=decodeURIComponent(mediaRoute[1]);$('mediaSource').closest('details').open=true;
  if(!Array.from($('mediaSource').options).some(o=>o.value===source)){const o=el('option','从记忆树选中的原话');o.value=source;$('mediaSource').append(o);}
  $('mediaSource').value=source;await listMedia();$('mediaRows').scrollIntoView({block:'center'});}
 if(window.FISH_ROUTE_HASH==='#topic-summaries')$('topic-summaries').scrollIntoView({block:'start'});
 if(window.FISH_ROUTE_HASH?.startsWith('#locations-'))document.querySelector('[data-tab="protect"]').onclick();if(window.FISH_ROUTE_HASH==='#locations-erased')$('removalDetail').textContent='当前库的原话和相关记录已删除。旧备份仍可恢复。';},{initial:true});
