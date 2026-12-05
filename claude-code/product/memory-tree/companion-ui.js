const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;if(tag==='button')e.disabled=busy;return e;};
let workspace=window.FishWorkspace?.initial??'own',state,busy=false,epoch=0,sourceLimit=50,sourceList=[];
const preferenceStatus=el('p',undefined,'muted');$('tone').after(preferenceStatus);
const time=value=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const workErrors={process_interrupted:'上次关闭时尚未准备完。检查原话后，可以明确重试。',work_stale:'来源或记忆版本已变化，请重新选择当前原话。',source_unavailable:'原话目前不可读取，请重新选择可用资料。',maintenance_stale:'整理依据已经变化，请重新安排任务。',maintenance_identity_source:'伙伴档案请到“伙伴档案”页面修改，不能当作普通经历整理。',work_followup_disabled:'近况草稿已关闭。要继续准备，请先开启该偏好。',preparation_failed:'准备未完成，旧记录已保留。可以检查资料后重试。'};
async function api(route,b={}){const r=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...b,workspace})}),v=await r.json();if(!r.ok)throw Error(v.error);return v;}
async function act(fn){if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){$('status').textContent=window.FishWorkspace.errorMessage(e.message);}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
function renderSources(){const selected=new Set([...document.querySelectorAll('#sources input:checked')].map(c=>c.value));$('sources').replaceChildren();for(const o of sourceList.slice(0,sourceLimit)){const l=el('label',undefined,'source-option'),c=document.createElement('input');c.type='checkbox';c.value=o.eventId;c.checked=selected.has(o.eventId);l.append(c,el('span',o.displayText??o.text));$('sources').append(l);}if(!sourceList.length)$('sources').append(el('p','还没有可整理的原话。先记录一段，或看看示例。','muted'));$('moreSources').classList.toggle('hidden',sourceList.length<=sourceLimit);}
function renderTasks(){
 $('tasks').replaceChildren();
 for(const j of state.tasks){
  const label={queued:'等待执行',running:'正在准备',ready:'待你核对',published:'已发布为记忆',failed:'未完成',interrupted:'中断待恢复',cancelled:'已取消'}[j.status],b=el('button',undefined,'history-item');
  b.append(el('span',label+' · '+({organize:'整理经历',reflect:'反思核对',followup:'近况草稿'})[j.kind]),el('small',j.sourceCount+' 段原话 · '+(j.status==='queued'?'计划 '+time(j.dueAt):'已尝试 '+j.attempts+' 次')));
  b.onclick=()=>act(()=>inspect(j.id));$('tasks').append(b);
 }
 if(!state.tasks.length)$('tasks').append(el('p','还没有任务。不会偷偷读取旧聊天。','muted'));
}
async function refresh(reset=false){
 const ticket=epoch,r=await api('work/state');if(ticket!==epoch)return;state=r;renderTasks();
 $('pauseQueue').textContent=r.paused?'恢复后台整理':'暂停后台整理';$('queueStatus').textContent=r.paused?'已暂停；排队任务和旧证据保留。':'等待到期任务。普通聊天处理期间，不新开后台整理；已经开始的本地任务会完成。';
 const p=r.effectivePreferences;
 preferenceStatus.textContent='本轮实际使用：'+p.tone+'。'+(p.expired?'上次临时偏好已到期，以后回复时不再参考这段说明。':p.until?'保留到 '+time(p.until)+'。':'保留到你下次修改。');
 if(reset){$('tone').value=p.tone;$('interests').value=p.interests.join('，');$('note').value=p.note;$('followup').checked=p.allowDraftFollowup;const sources=await api('manage/state');if(ticket!==epoch)return;sourceList=sources.originals.filter(o=>o.organizable&&!o.corrected);renderSources();}
}
async function inspect(id){
 const j=await api('work/inspect',{id}),p=$('taskDetail');p.replaceChildren();p.classList.remove('hidden');
 if(j.contentUnavailable){p.append(el('h2','来源或版本已变化'),el('p','旧结果不再显示。请重新选择当前原话；旧任务记录保留。'));}
 else{
  p.append(el('h2',j.status==='queued'?'任务已排队':'核对这次准备'));
  if(j.status==='queued')p.append(el('p','计划在 '+time(j.dueAt)+' 准备。到时需要插件保持运行，关闭后会在下次开启时继续排队。'));
  if(j.error)p.append(el('p',workErrors[j.error]??workErrors.preparation_failed));
  if(j.result?.note)p.append(el('p',j.result.note));
  for(const q of j.result?.questions??[])p.append(el('p',q));
  if(j.result?.draft)p.append(el('p',j.result.draft,'prose'),el('small','尚未发送。当前没有 QQ 发送通道。'));
  for(const o of j.sources??[])p.append(el('p',o.text,'source'));
  if(j.publication)p.append(el('p','已发布为第 '+j.publication.generation+' 版。'));
  if(j.maintenanceId&&j.status!=='published'){const a=el('a','编辑候选并核对发布');a.href='/manage#workspace='+workspace+'&job='+encodeURIComponent(j.maintenanceId);p.append(a);}
 }
 if(!j.contentUnavailable&&['interrupted','failed'].includes(j.status)){
  if(j.attempts<3){const b=el('button','重试准备');b.onclick=()=>act(async()=>{await api('work/retry',{id});await refresh();p.classList.add('hidden');$('status').textContent='已重新排队；不会调用模型。';});p.append(b);}
  else p.append(el('p','已尝试 3 次，不再重复执行。请检查资料后新建任务，旧证据会保留。'));
 }
 if(['queued','failed','interrupted'].includes(j.status)){const b=el('button','取消任务');b.onclick=()=>act(async()=>{await api('work/cancel',{id});await refresh();p.classList.add('hidden');});p.append(b);}
 p.scrollIntoView({block:'nearest',behavior:'instant'});
}
$('save').onclick=()=>act(async()=>{await api('work/settings',{expectedRevision:state.preferences.revision,tone:$('tone').value,interests:$('interests').value.split(/[,，、]/).map(x=>x.trim()).filter(Boolean),note:$('note').value,hours:Number($('hours').value),allowDraftFollowup:$('followup').checked});await refresh();$('status').textContent='偏好已保存。下一轮可在输入记录中核对。';});
$('enqueue').onclick=()=>act(async()=>{const sourceIds=[...document.querySelectorAll('#sources input:checked')].map(x=>x.value);if(!sourceIds.length)throw Error('请勾选至少一段原话，每次最多 20 段。');await api('work/enqueue',{kind:$('kind').value,sourceIds,delayMinutes:Number($('delay').value),operationId:crypto.randomUUID()});await refresh();$('status').textContent='任务已保存到队列，结果会留在这里等你核对。';});
$('moreSources').onclick=()=>{sourceLimit+=50;renderSources();};
$('pauseQueue').onclick=()=>act(async()=>{await api('work/pause',{paused:!state.paused});await refresh();});
for(const w of ['own','example'])$(w).onclick=()=>act(async()=>{epoch++;workspace=w;window.FishWorkspace?.set(w);sourceLimit=50;$('sources').replaceChildren();$('tasks').replaceChildren();$('taskDetail').classList.add('hidden');$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));$('exampleNotice').classList.toggle('hidden',w!=='example');await refresh(true);$('status').textContent='';});
act(()=>refresh(true));const timer=setInterval(()=>{if(!busy)act(()=>refresh());},5000);addEventListener('pagehide',()=>clearInterval(timer),{once:true});
