// Owner controls on the existing library page. Only the selected message can be forwarded.
{
 const val=id=>$(id).value.trim(),chosen=()=>$('channel').value;
 const area=(id,lines)=>$(id).replaceChildren(...lines.map(s=>el('p',s)));
 const bind=(id,fn)=>{$(id).onclick=()=>act(fn);};
 const option=(select,label,value)=>{const o=el('option',label);o.value=value;select.append(o);};
 const money=id=>{const s=val(id);if(!/^\d+(?:\.\d{1,6})?$/.test(s))throw Error('请填写金额，最多六位小数。');return Math.round(Number(s)*1000000);};
 let calls=[];
 async function bills(op='state',fields={}){
  const s=await api('library/model-cost',{op,...fields});calls=s.calls;
  area('billResult',s.limits.length?s.limits.map(l=>l.currency+' · 今日已核销及预留 '+l.committed/1e6+' / '+l.cap/1e6):['尚未设置报价。']);
  $('billCall').replaceChildren();for(const c of calls)option($('billCall'),c.day+' · '+c.provider+' / '+c.model+' · '+(c.actual===null?(c.currency?'待核销，预留 '+c.reserved/1e6:'待补账单和币种'):'已核销 '+c.actual/1e6)+' '+c.currency+' · '+c.id,c.id);
 }
 bind('billRefresh',()=>bills());
 bind('billSet',()=>bills('configure',{confirm:true,provider:val('billProvider'),model:val('billModel'),currency:val('billCurrency'),input:money('billInput'),output:money('billOutput'),maxInput:Number(val('billContext')),cap:money('billCap')}));
 bind('billSettle',()=>{const c=calls.find(c=>c.id===val('billCall'));if(!c)throw Error('先选择供应商账单对应的请求。');return bills('reconcile',{id:c.id,provider:c.provider,currency:c.currency||val('billCurrency'),revision:c.revision+1,amount:money('billActual'),confirm:true});});
 bind('relationsRefresh',async()=>{const r=await api('library/relationship-cases',{channel:chosen()});
  const labels={open:'待澄清',paused:'对方希望暂缓',invited:'对方愿意再谈',resolved:'已说清'};
  const box=$('relationsResult');box.replaceChildren();for(const c of r.items){const details=el('details');details.append(el('summary',(c.topic??'未点明话题')+' · '+labels[c.phase]+' · '+c.participant));for(const s of c.steps)details.append(el('blockquote',s.quote));box.append(details);}
  for(const s of r.unassigned)box.append(el('p','还分不清指哪件事 · '+s.quote));if(!box.children.length)box.append(el('p','这段聊天暂无可核对的误会。'));
 });
 let accountView=0;
 const resetAccountResult=()=>{accountView++;$('accountResult').replaceChildren();};
 for(const id of ['accountSite','channel','interest'])$(id).addEventListener('change',resetAccountResult);
 for(const [buttonId,op] of Object.entries({accountLogin:'login',accountAllow:'allow',accountRead:'read',accountStop:'stop'}))bind(buttonId,async()=>{
  const view=++accountView,site=val('accountSite'),channel=chosen(),key=val('interest');
  const current=()=>view===accountView&&val('accountSite')===site&&chosen()===channel&&val('interest')===key;
  $('accountResult').replaceChildren();let r;
  try{r=await api('library/account-explore',{site,channel,key,op,confirm:op==='login'||op==='allow'});}catch(error){if(current())area('accountResult',[error.message]);throw error;}
  if(!current())return;
  area('accountResult',[{awaiting_login:'请在专用窗口登录，完成后回来点允许。',allowed:'已允许阅读所选网站。',stopped:'已停止阅读。',no_match:'这一页没有找到与所选兴趣有关的内容。',read:'本次按兴趣查到的原文和出处'}[r.status]]);
  if(r.from==='consented_snapshot')$('accountResult').append(el('p','来自你允许阅读时打开的页面 · '+new Date(r.at).toLocaleString()));
  for(const item of r.items??[]){const line=el('p',item.quote+' ');line.append(el('code',item.url));$('accountResult').append(line);}
 });
 const ids=id=>val(id).split(/[,，\s]+/).filter(Boolean).map(Number);
 $('qqMessage').addEventListener('change',()=>$('qqResult').replaceChildren());
 const autoLabels={noted:'约定线索',time_unknown:'原始时间不明，未自动回复',pending:'正在核对',cited:'已引用本群约定',choices:'已询问指哪件',clarify:'已请求补充',changed:'已询问最新安排',unknown:'发送待核对',unavailable:'原消息未核准',yielded:'群友已接话，草稿已收起',already_handled:'此条已有回复',silent:'本轮未开口'};
 const qq=fields=>api('library/qq-delivery',fields);
 async function refresh(){const r=await qq({op:'state'});area('qqResult',[r.connected?'已核验机器人 '+r.bot+(r.autoGroup?' · 本群约定自动接话已开启':' · 手动回复'):r.error?'账号核验未通过':r.bot?'正在等待核验账号':'当前未连接']);$('qqMessage').replaceChildren();
  for(const m of r.items)option($('qqMessage'),m.room+' · 成员 '+m.speaker+' · 消息 '+m.mid+(autoLabels[m.autoStatus]?' · '+autoLabels[m.autoStatus]:''),m.id);}
 bind('qqStart',async()=>{await qq({op:'start',confirm:true,autoGroup:$('qqAutoGroup').checked,port:Number(val('qqPort')),bot:Number(val('qqBot')),owner:Number(val('qqOwner')),rooms:[...ids('qqGroups').map(n=>'group:'+n),...ids('qqPrivate').map(n=>'private:'+n)],members:ids('qqMembers')});await refresh();});
 bind('qqStop',async()=>{await qq({op:'stop'});await refresh();});bind('qqRefresh',refresh);
 for(const [buttonId,op] of Object.entries({qqRead:'inspect',qqHear:'voice',qqReply:'reply',qqShare:'share-owner'}))bind(buttonId,async()=>{
  const id=val('qqMessage');area('qqResult',[]);if(!id)throw Error('先选一条来信。');
  let r;try{r=await qq({id,op,text:val('qqText'),confirm:['reply','share-owner'].includes(op)});}catch(error){area('qqResult',[error.message]);throw error;}
  const message=r.status==='acknowledged'?'桥端已确认，消息编号 '+r.mid:r.status==='unknown'?'发送结果待核对。再次点击会保留原回执。':r.status==='unrecognized'?'没有听清这段语音，未生成文字。':r.text||(r.hasVoice?'这是一条语音，可以点本机听写。':'没有可显示的文字。');
  area('qqResult',[message]);
 });
}
