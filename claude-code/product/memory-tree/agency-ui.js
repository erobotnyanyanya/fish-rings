'use strict';
const $=id=>document.getElementById(id),el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
const params=new URLSearchParams((window.FISH_ROUTE_HASH||location.hash).slice(1));
let workspace=params.get('workspace')==='example'?'example':'own',channel=params.get('channel')||'local',state,busy=false;
const reasons={needs_confirmation:'模型认为有一项约定，等你核对',eligible:'可以准备',waiting:'等一会儿',ready:'草稿已准备 · 尚未发送',not_due:'还没到时间',quiet_hours:'等安静时段结束',quiet_style:'安静陪伴中，先保留',paused:'主动已暂停',daily_limit:'今日已达到上限',cooldown:'先留一点间隔',expired:'已过期，可重新安排',dismissed:'这次先不聊',completed:'已标记完成',cancelled:'已取消',source_unavailable:'依据已变化'};
const origins={owner:'你手动设置',model:'模型判断',rehearsal:'本地演练'};
const time=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function api(path,body={}){const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace,channel})}),v=await r.json();if(!r.ok)throw Error(v.error||'操作未完成，请刷新后重试。');return v;}
async function act(fn){if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn();}catch(e){$('status').textContent=e.message;}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
function action(label,fn){const b=el('button',label);b.onclick=()=>act(fn);return b;}
async function inspect(type,id){const r=await api('agency/inspect',{type,id}),d=$('detail');d.replaceChildren(el('h2','这次变化的依据'));d.classList.remove('hidden');if(r.contentUnavailable)d.append(el('p','依据已经更正或不可用，旧正文不再显示；原始证据保留。'));else{d.append(el('p',r.item.note||'安排状态由你改变。'));for(const o of r.sources){const p=el('p',o.text);p.className='source';d.append(p);}if(!r.sources.length)d.append(el('p','这是手动设置，没有把它伪装成某段旧经历。'));}d.append(action('收起',()=>d.classList.add('hidden')));d.scrollIntoView({block:'nearest',behavior:'instant'});}
async function change(j,kind,minutes){await api('agency/change',{id:j.id,action:kind,minutes});await refresh();$('status').textContent='安排已更新，旧记录仍保留。';}
function render(){
 const v=state.view,p=state.settings;$('mood').textContent=v.mood;$('moodNote').textContent=v.basis.length?'来自这段对话中的设置或判断，随时间逐渐平复。':'尚无这段对话的心情记录。没有依据时保持平静。';
 $('basis').replaceChildren();for(const b of v.basis){const item=el('p',(origins[b.origin]||'状态记录')+'：'+b.note);item.append(' ',action('看依据',()=>inspect('event',b.id)));$('basis').append(item);}
 $('history').replaceChildren();for(const h of state.history){const item=el('li',h.contentUnavailable?'有一条旧依据已不可用':time(h.createdAt)+' · '+h.label+(h.note?'：'+h.note:''));$('history').append(item);}if(!state.history.length)$('history').append(el('li','还没有变化。'));
 $('activity').textContent=p.paused?'已暂停':({lively:'活泼主动',natural:'自然主动',quiet:'安静陪伴'})[p.style];$('pause').textContent=p.paused?'恢复主动':'暂停主动';$('pause').setAttribute('aria-pressed',String(p.paused));
 $('intents').replaceChildren();for(const j of state.intents){const row=el('article');row.className='agency-entry';row.append(el('h3',j.contentUnavailable?'依据已不可用的安排':j.title),el('small',j.contentUnavailable?'旧正文已隐藏':(reasons[j.reason]||j.reason)+' · '+time(j.dueAt)));
  if(!j.contentUnavailable){row.append(el('p',j.note));if(j.status==='ready'&&j.draft)row.append(el('pre',j.draft));const actions=el('div');actions.className='agency-actions';actions.append(action('看依据',()=>inspect('intent',j.id)));
   if(!['dismissed','completed','cancelled'].includes(j.status)){if(j.reason==='needs_confirmation')actions.append(action('确认这项约定',()=>change(j,'confirm')));if(j.reason==='eligible')actions.append(action('现在准备草稿',async()=>{const r=await api('agency/prepare',{id:j.id});await refresh();$('status').textContent=reasons[r.reason]||r.reason;}));actions.append(action('晚两小时',()=>change(j,'snooze',120)),action('这次先不聊',()=>change(j,'dismiss')),action('标记已完成',()=>change(j,'complete')));}row.append(actions);
  }$('intents').append(row);
 }if(!state.intents.length){$('intents').append(el('p','还没有挂念的事。可以记下一项约定或兴趣，模型之后提出的想法也会留在这里。'));}
 $('own').setAttribute('aria-pressed',String(workspace==='own'));$('example').setAttribute('aria-pressed',String(workspace==='example'));$('exampleNotice').classList.toggle('hidden',workspace!=='example');
}
async function refresh(reset=false){state=await api('agency/state');render();if(reset){const p=state.settings;for(const id of ['style','quietStart','quietEnd'])$(id).value=p[id];$('limit').value=p.dailyLimit;$('cooldown').value=p.cooldownMinutes;
 $('channel').replaceChildren();for(const [i,c]of state.channels.entries()){const option=el('option',c==='local'?'手动试用区':c.startsWith('fish-rings-')?'DSH 聊天 · '+c.slice(11,27).replace('T',' ').replaceAll('-',':'):'对话与理解 · 会话 '+i);option.value=c;$('channel').append(option);}$('channel').value=channel;
 const sources=await api('manage/state');$('source').replaceChildren(el('option','这次由我手动提出'));$('source').firstChild.value='';for(const o of sources.originals.filter(x=>x.organizable&&!x.corrected)){const option=el('option',o.text.slice(0,65));option.value=o.eventId;$('source').append(option);}
 }}
$('refresh').onclick=()=>act(()=>refresh(true));
$('channel').onchange=()=>act(async()=>{channel=$('channel').value;$('detail').classList.add('hidden');await refresh(true);});
for(const w of ['own','example'])$(w).onclick=()=>act(async()=>{workspace=w;channel='local';$('detail').classList.add('hidden');await refresh(true);});
$('pause').onclick=()=>act(async()=>{const p=state.settings;await api('agency/settings',{...p,expectedRevision:p.revision,paused:!p.paused});await refresh(true);$('status').textContent=state.settings.paused?'主动安排已暂停，旧安排保留。':'已恢复主动安排。';});
$('savePolicy').onclick=()=>act(async()=>{const p=state.settings;await api('agency/settings',{...p,expectedRevision:p.revision,style:$('style').value,dailyLimit:Number($('limit').value),cooldownMinutes:Number($('cooldown').value),quietStart:Number($('quietStart').value),quietEnd:Number($('quietEnd').value),utcOffsetMinutes:480});await refresh(true);$('status').textContent='主动节奏已保存。';});
$('setMood').onclick=()=>act(async()=>{await api('agency/mood',{kind:$('moodKind').value,note:$('moodNoteInput').value||'主人调整了本次表达倾向；原因尚未确定。',confidence:'low',sourceIds:[],operationId:crypto.randomUUID()});await refresh();$('mood').classList.remove('agency-reveal');requestAnimationFrame(()=>$('mood').classList.add('agency-reveal'));$('status').textContent='已保存为手动调整，下一轮可以在实际输入中核对。';});
$('offer').onclick=()=>act(async()=>{const dueAt=$('due').value?Date.parse($('due').value+':00+08:00'):Date.now();await api('agency/offer',{kind:$('intentKind').value,title:$('title').value,note:$('intentNote').value,sourceIds:$('source').value?[$('source').value]:[],dueAt,operationId:crypto.randomUUID()});await refresh();$('status').textContent='已经记下。它会按主动节奏准备草稿，仍不会自动发送。';});
act(()=>refresh(true));
