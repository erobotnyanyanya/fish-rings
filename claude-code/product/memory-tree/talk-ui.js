const $=id=>document.getElementById(id),active=new Set(['queued','understand','retrieve','respond']);
let workspace=window.FishWorkspace?.initial??'own',state,selected=null,jobId=null,current=null,previewHash=null,timer,routes=[],operation=null,viewEpoch=0;
const labels={queued:'准备中',understand:'理解当前对话',retrieve:'找回相关经历',respond:'形成回应与候选',completed:'本轮完成',failed:'本轮未完成',cancelled:'已停止',interrupted:'上次运行中断'};
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function status(s){$('status').textContent=s;}
async function api(path,b={}){const requestedWorkspace=workspace;const r=await fetch('/api/talk/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...b,workspace})});const x=await r.json();if(requestedWorkspace!==workspace)throw Error('view_changed');if(!r.ok)throw Error(x.error);return x;}
async function safely(fn){const epoch=viewEpoch;try{await fn();}catch(e){if(epoch===viewEpoch&&e.message!=='view_changed')status(window.FishWorkspace.errorMessage(e.message));}}
function selectedSession(){return state.sessions.find(s=>s.id===selected);}
function linkState(){const l=state.link;$('setup').hidden=!!l.offlineOnly;$('transport').querySelector('[value=dsh]').disabled=!!l.offlineOnly;if(l.offlineOnly){$('setup').hidden=true;$('transport').value='demo';$('send').textContent='开始本地演练';$('modelStatus').textContent='当前资料库使用本地演练。在 DSH 的「我的记忆」可选择真实模型。';return;}$('linkHelp').textContent=l.integration==='dsh-native'?'已经在 DSH 内运行，直接读取已有模型列表即可。无需另装接头、复制目录或填写密钥。':l.prepared?'本地接头已准备好。在 DSH 点击“插件 → 添加插件”，粘贴下面的本地目录：\n'+l.installPath+'\n安装后点“立即启用”，回来点“检查连接”。目录内的配对信息只保存在本机，请勿上传。':'点击“准备连接聊天模型”，会生成一份供 DSH 安装的本地插件；不会读取旧聊天或修改模型密钥。';$('prepareLink').classList.toggle('hidden',l.integration==='dsh-native');$('modelStatus').textContent=l.route?'已选 DSH 模型：'+l.route.provider+' / '+l.route.model:'目前未连接 DSH 模型。可以先用本地演练检验整条流程。';}
async function refresh(){const epoch=viewEpoch,next=await api('state');if(epoch!==viewEpoch)return;state=next;if(!state.sessions.length){const s=await api('session');if(epoch!==viewEpoch)return;selected=s.id;const refreshed=await api('state');if(epoch!==viewEpoch)return;state=refreshed;}if(!state.sessions.some(s=>s.id===selected))selected=state.sessions[0].id;
 $('sessions').replaceChildren(...state.sessions.map(s=>{const o=el('option',s.label+' · '+s.seq+' 轮');o.value=s.id;return o;}));$('sessions').value=selected;linkState();
 $('jobs').replaceChildren(...state.jobs.filter(j=>j.sessionId===selected).map(j=>{const b=el('button',(j.mode==='demo'?'本地演练':'DSH 模型')+' · '+labels[j.status]+' · '+new Date(j.createdAt).toLocaleTimeString(),'history-item');b.onclick=()=>safely(()=>inspect(j.id));return b;}));
}
let speaking=null,voiceRequest=0;
function stopReading(){
 voiceRequest++;
 if(speaking){speaking=null;globalThis.speechSynthesis?.cancel();}
}
window.addEventListener('pagehide',stopReading);
function voiceControl(j){
 const button=el('button','朗读本轮回答');
 button.onclick=()=>safely(async()=>{
  if(speaking){stopReading();button.textContent='朗读本轮回答';return;}
  const service=globalThis.speechSynthesis;
  const voices=service?.getVoices().filter(v=>v.localService)??[];
  const voice=voices.find(v=>/^zh(?:-|_)/i.test(v.lang))??voices[0];
  if(!voice||!globalThis.SpeechSynthesisUtterance){status('这台设备暂无可用的本机语音。');return;}
  const ticket=++voiceRequest;
  const fresh=await api('inspect',{id:j.id});
  if(ticket!==voiceRequest||jobId!==j.id||!button.isConnected)return;
  if(fresh.contentUnavailable||fresh.status!=='completed'||!fresh.result?.reply){status('这轮回答已不可用。');return;}
  const line=new SpeechSynthesisUtterance(fresh.result.reply);line.voice=voice;line.lang=voice.lang;
  speaking=line;button.textContent='停止朗读';
  const end=()=>{if(speaking===line){speaking=null;button.textContent='朗读本轮回答';}};
  line.onend=end;line.onerror=()=>{if(speaking===line){end();status('设备未能播放这段语音。');}};
  service.speak(line);
 });return button;
}
function clearResult(){stopReading();$('send').disabled=false;$('cancel').disabled=true;$('retry').classList.add('hidden');current=null;previewHash=null;$('previewBody').replaceChildren();$('publish').disabled=true;$('candidate').classList.add('hidden');$('memories').replaceChildren();$('inputs').replaceChildren();$('ledger').replaceChildren();$('dialogue').replaceChildren();$('understanding').textContent='准备理解这轮对话…';}
function attemptDescription(attempt){
 const states={dispatched:'已发出，等待回答',received:'已收到回答',validated:'回答已核对',invalid:'回答格式无法使用',failed:'未能完成',unknown:'结果待确认'};
 const state=states[attempt.status]??'进度待核对';
 const model=attempt.simulated?'本地演练，无模型费用':attempt.route.provider+' / '+attempt.route.model;
 const amounts=[];
 if(Number.isFinite(attempt.usage?.inputTokens))amounts.push('输入 '+attempt.usage.inputTokens+' 个词元');
 if(Number.isFinite(attempt.usage?.outputTokens))amounts.push('输出 '+attempt.usage.outputTokens+' 个词元');
 const usage=amounts.length?amounts.join('，'):'未提供用量';
 return (attempt.stage==='understand'?'理解你的话':'准备回答')+' · '+state+' · '+model+'\n'+usage;
}
function render(j){stopReading();current=j;const busy=active.has(j.status);$('send').disabled=busy;$('cancel').disabled=!busy;$('retry').classList.toggle('hidden',!['failed','cancelled','interrupted'].includes(j.status)||j.contentUnavailable);status(labels[j.status]+(j.error?'；'+(j.error==='request_stale'?'来源已变化，请重新开始一轮。':'记录已保留，请检查连接或输入后明确重试。'):''));
 $('ledger').replaceChildren(...j.attempts.map(a=>el('p',attemptDescription(a))),el('small',j.cost));
 if(j.contentUnavailable){$('dialogue').replaceChildren(el('p',j.notice));$('understanding').textContent='来源状态已变化，旧内容已收起。';$('memories').replaceChildren();$('inputs').replaceChildren();$('candidate').classList.add('hidden');return;}
 $('dialogue').replaceChildren();for(const m of [...j.history,{role:'user',content:j.input},...(j.result?[{role:'assistant',content:j.result.reply}]:[])]){const row=el('div',undefined,'round');row.append(el('div',m.role==='user'?'你':j.mode==='demo'?'本地演练结果':'伙伴回应','role'),el('p',m.content,'prose'));$('dialogue').append(row);}
 if(j.status==='completed'&&j.result?.reply)$('dialogue').append(voiceControl(j));
 $('understanding').textContent=j.understanding?j.understanding.summary+'\n用来找记忆的词：'+(j.understanding.queries.join('、')||'无')+'\n'+j.understanding.uncertainties.join('\n'):'正在准备…';
 const replyRefs=new Set(j.result?.basisRefs??[]),candidateRefs=new Set(j.result?.candidate?.sourceRefs??[]),memories=j.memories??[];
 $('memories').replaceChildren();
 if(j.result){const cited=memories.filter(m=>replyRefs.has(m.ref)).length;$('memories').append(el('p','找回 '+memories.length+' 段经历，回应标注引用 '+cited+' 段。'+(replyRefs.has('U0')?'也引用了你本轮的话。':'')),el('small','引用由模型标注，不代表回答已经核实；展开经历可以核对原话。'));
  if(memories.length&&cited===0)$('memories').append(el('p','找回的经历没有被标注为回应依据。可以检查是否找偏，或本轮只需回应当前话题。','muted'));}
 for(const m of memories){const d=el('details'),use=[...(replyRefs.has(m.ref)?['回应引用']:[]),...(candidateRefs.has(m.ref)?['草稿引用']:[])];d.append(el('summary',m.title+' · '+(use.join(' / ')||(j.result?'仅找回，未引用':'已找回，等待回应'))),el('p',m.text,'prose'));if(m.recall)d.append(el('small','找回依据：'+m.recall.reasons.join('；')+'。请核对时间和人物。'));for(const o of m.originals)d.append(el('p','原话：'+o.text+(o.truncated?'（节选）':''),'source prose'));$('memories').append(d);}
 if(j.memories?.length===0)$('memories').append(el('p','这次没找到与这句话相关的记忆。','muted'));
 if(j.result?.uncertainties?.length)$('memories').append(el('p','仍需确认：'+j.result.uncertainties.join('；'),'muted'));
 const c=j.result?.candidate;$('candidate').classList.toggle('hidden',!c||!!j.publication);$('candidateHint').textContent=j.publication?'这条记忆已发布。可以到“我的记忆”按主题查看并核对原话。':c?(c.kind==='inference'?'这是一项推测，请尤其留意是否理解错了。':'这是对你本轮表达的整理，不代表已经查证属实。'):'这轮无需新增长期记忆，也可以正常回应。';
 if(c){$('candidateTitle').value=c.title;$('candidateTopic').value=c.topic;$('candidateText').value=c.text;}
 $('inputs').replaceChildren(...(j.inputs??[]).map(a=>{const d=el('details');d.append(el('summary',a.stage==='understand'?'理解你的话时参考的内容':'准备回答时参考的内容'));for(const m of a.messages)d.append(el('h3',m.category==='identity'?'规则与伙伴档案':m.category==='memory'?'本轮资料':'当前对话'),el('pre',m.text));return d;}));
}
async function inspect(id){const epoch=viewEpoch;clearTimeout(timer);jobId=id;previewHash=null;$('publish').disabled=true;$('previewBody').replaceChildren();const j=await api('inspect',{id});if(epoch!==viewEpoch||jobId!==id)return;render(j);if(active.has(j.status))timer=setTimeout(()=>safely(()=>inspect(id)),800);else await refresh();}
for(const w of ['own','example'])$(w).onclick=()=>safely(async()=>{viewEpoch++;clearTimeout(timer);workspace=w;window.FishWorkspace?.set(w);selected=null;jobId=null;operation=null;clearResult();for(const x of ['own','example'])$(x).setAttribute('aria-pressed',String(x===w));$('exampleNotice').classList.toggle('hidden',w!=='example');await refresh();status('已切换资料库。');});
 $('sessions').onchange=()=>safely(async()=>{viewEpoch++;clearTimeout(timer);selected=$('sessions').value;jobId=null;operation=null;clearResult();await refresh();});
 $('newSession').onclick=()=>safely(async()=>{viewEpoch++;clearTimeout(timer);const s=await api('session');selected=s.id;jobId=null;operation=null;clearResult();await refresh();status('新对话已准备好。');});
 $('transport').onchange=()=>{$('send').textContent=$('transport').value==='demo'?'开始本地演练':'交给已选 DSH 模型';operation=null;};$('input').oninput=()=>{operation=null;};
 $('talkForm').onsubmit=e=>{e.preventDefault();safely(async()=>{const epoch=viewEpoch;operation??=crypto.randomUUID();$('send').disabled=true;status('正在保存本轮输入…');try{const j=await api('start',{sessionId:selected,expectedSeq:selectedSession().seq,input:$('input').value,operationId:operation,mode:$('transport').value});if(epoch!==viewEpoch)return;clearResult();await inspect(j.id);operation=null;}finally{if(!active.has(current?.status))$('send').disabled=false;}});};
 $('cancel').onclick=()=>safely(async()=>{await api('cancel',{id:jobId});status('已请求停止；已发出的调用可能仍有费用，正在保存回执。');});
 $('retry').onclick=()=>safely(async()=>{await api('retry',{id:jobId});await inspect(jobId);});
 $('prepareLink').onclick=()=>safely(async()=>{await api('link-prepare');await refresh();status('接头已准备，请在 DSH 安装上方本地目录。');});
 $('checkLink').onclick=()=>safely(async()=>{status('正在检查本机 DSH 接头…');routes=(await api('link-models')).routes;$('route').replaceChildren(...routes.map((r,i)=>{const o=el('option',r.provider+' / '+r.label);o.value=i;return o;}));status(routes.length?'连接成功，请选模型。':'连接成功，但未找到可用模型。请先在 DSH 配置模型。');});
 $('saveRoute').onclick=()=>safely(async()=>{const r=routes[Number($('route').value)];if(!r)throw Error('请先检查连接并选择模型。');await api('link-choose',{provider:r.provider,model:r.model,reasoningEffort:$('effort').value});await refresh();status('已保存模型选择。不会自动发出对话。');});
 $('preview').onclick=()=>safely(async()=>{const epoch=viewEpoch,requestedJob=jobId;const p=await api('preview',{id:jobId,title:$('candidateTitle').value,topic:$('candidateTopic').value,text:$('candidateText').value});if(epoch!==viewEpoch||requestedJob!==jobId)return;previewHash=p.hash;$('previewBody').replaceChildren(el('p',p.node.text,'prose'),...p.sources.map(o=>el('p','原话：'+o.text,'source prose')));$('publish').disabled=false;status('已核对来源，请阅读预览后再确认发布。');});
 for(const id of ['candidateTitle','candidateTopic','candidateText'])$(id).oninput=()=>{previewHash=null;$('publish').disabled=true;};
 $('publish').onclick=()=>safely(async()=>{await api('publish',{id:jobId,previewHash,confirm:true});await inspect(jobId);status('记忆已发布，原话仍保留。');});
 safely(async()=>{await refresh();const latest=state.jobs.find(j=>j.sessionId===selected);if(latest)await inspect(latest.id);});
