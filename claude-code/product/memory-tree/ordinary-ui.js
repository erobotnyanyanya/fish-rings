'use strict';
const $=id=>document.getElementById(id);
const words={ordinary_recorder_only:'这个测试会话只允许本地记录器。请将模型切回“鱼的年轮 · 本地记录器”，再发送。',ordinary_input_conflict:'本轮发现重复或冲突，已停止。请核对下方记录。',request_stale:'准备输入时记忆或来源已变化。本轮未继续，请重新发送。',source_unavailable:'来源暂时无法使用。本轮未继续；原话和旧记录仍保留。',ordinary_busy:'这个会话还在处理，请等它结束后再改变设置。',ordinary_session_required:'请从本页新建测试会话后，在 DSH 聊天框里发送。',ordinary_text_only:'这轮先支持文字。请移除附件后再试。'};
const node=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=value;if(cls)e.className=cls;return e;};
async function api(method,body={}){const r=await fetch('/api/ordinary/'+method,{method:'POST',headers:{'Content-Type':'application/json','x-memfs-token':token},body:JSON.stringify(body)}),v=await r.json();if(!r.ok)throw Error(v.error||'连接中断，请刷新后重试。');return v;}
function status(s){$('status').textContent=s;}
async function action(button,fn){button.disabled=true;status('正在处理…');try{await fn();}catch(e){status(words[e.message]??e.message);}finally{button.disabled=false;}}
function openSession(id){if(window.fishOpenSession){window.fishOpenSession(id);status('正在打开 DSH 普通聊天。');}else status('请在 DSH 左侧会话列表打开：'+id+'。这个网页预览没有 DSH 聊天外壳。');}
async function inspect(id){const r=await api('inspect',{id});$('receiptTitle').textContent='这一轮实际收到的内容';$('badge').textContent=({recorded:'已记录',blocked:'已停止',prepared:'等待记录',interrupted:'上次已中断'})[r.status]??r.status;$('note').textContent=r.status==='recorded'?'没有调用真实模型。人设沿用 DSH；本轮相关记忆 '+r.memories.length+' 条。':words[r.error]??'本轮没有完成。原始记录保留；检查原因后，在 DSH 发送新的一轮。';$('diagnostics').replaceChildren(...(r.diagnostics??[]).map(d=>node('p',d.message,'notice')));$('parts').replaceChildren();
 for(const p of r.parts??[]){const section=node('section',undefined,'input-part');section.append(node('h3',({'identity':'DSH 人设与系统指令',memory:'鱼的年轮 · 相关记忆','other-context':'DSH 或其他插件的上下文',conversation:p.role==='assistant'?'之前的记录器回执':'当前对话与历史'})[p.category]??p.category),node('pre',p.text||'（空）'));$('parts').append(section);}
 $('rawBox').classList.toggle('hidden',!!r.contentUnavailable);$('raw').textContent=r.contentUnavailable?'':JSON.stringify(r,null,2);if(r.contentUnavailable)$('note').textContent=r.note;
}
async function refresh(){const s=await api('state');$('start').disabled=!s.available;$('availability').textContent=s.available?'接入已就绪：只使用本地记录器，不会调用已配置的真实模型。':'请在 DSH 中安装并打开鱼的年轮插件。独立网页预览不具备普通对话接入。';$('sessions').replaceChildren();
 if(!s.sessions.length)$('sessions').append(node('p','还没有测试会话。先用隔离示例库试一次。','muted'));
 for(const [i,b]of s.sessions.entries()){const row=node('div',undefined,'input-part');row.append(node('h3',(b.workspace==='example'?'示例记忆':'我的记忆')+' · 会话 '+(s.sessions.length-i)),node('small',b.id));const actions=node('div',undefined,'inline-actions'),open=node('button','去 DSH 聊天'),toggle=node('button',b.enabled?'暂停加入记忆':'恢复加入记忆');open.onclick=()=>openSession(b.id);toggle.onclick=()=>action(toggle,async()=>{await api('enable',{sessionId:b.id,enabled:!b.enabled});await refresh();status(b.enabled?'已暂停。旧证据保留，后续输入不再加入记忆。':'已恢复，下次发送时读取当前可用记忆。');});const companion=node('a','心情与主动安排');companion.href='/agency#workspace='+b.workspace+'&channel='+encodeURIComponent(b.id);actions.append(open,toggle,companion);row.append(actions);if(!b.live)row.append(node('p','会话当前未打开；在 DSH 打开后继续。','muted'));$('sessions').append(row);}
 $('history').replaceChildren();if(!s.recent.length)$('history').append(node('p','发出第一句话后，回来点“刷新记录”。','muted'));
 for(const r of s.recent){const btn=node('button',new Date(r.time).toLocaleTimeString()+' · '+({recorded:'查看输入',blocked:'检查停止原因',prepared:'准备中',interrupted:'已中断'})[r.status]);btn.onclick=()=>action(btn,async()=>{await inspect(r.id);status('已打开这轮记录。');});$('history').append(btn);}
 return s;
}
$('start').onclick=()=>action($('start'),async()=>{const r=await api('start',{workspace:$('workspace').value});await refresh();openSession(r.sessionId);});
$('refresh').onclick=()=>action($('refresh'),async()=>{await refresh();status('记录已刷新。');});
refresh().catch(e=>status(e.message));
