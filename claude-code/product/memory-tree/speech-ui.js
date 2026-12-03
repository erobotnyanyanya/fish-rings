(()=>{
 let revision=0,sourceView=null,recordView=null,mic;
 const view=()=>[workspace,$('sessions').value,viewEpoch].join(':');
 function controls(active,recording=false){
  $('micStart').disabled=active;$('micStop').disabled=!recording;$('micCancel').disabled=!active;$('voiceListen').disabled=active;
 }
 function reset(){
  revision++;mic?.cancel();recordView=null;sourceView=null;$('voiceDraft').hidden=true;$('voiceText').value='';$('voiceStatus').textContent='';controls(false);
 }
 $('voiceFile').onchange=reset;
 $('sessions').addEventListener('change',reset);
 for(const id of ['newSession','own','example'])$(id).addEventListener('click',reset);
 window.addEventListener('pagehide',reset);
 async function transcribe(audio,context,rev){
  if(context!==view()||rev!==revision)return;
  controls(true);$('voiceStatus').textContent='正在本机听写…';
  try{
   const result=await api('speech-preview',{audio});
   if(rev!==revision||context!==view())return;
   $('voiceDraft').hidden=result.status!=='preview';$('voiceText').value=result.text;
   $('voiceStatus').textContent=result.text?'请核对听写，再放入输入框。':'没有辨认出文字，可重新录制或打字。';sourceView=context;
  }catch(e){if(rev===revision)$('voiceStatus').textContent=window.FishWorkspace.errorMessage(e.message);}
  finally{if(rev===revision)controls(false);}
 }
 mic=(window.fishMicrophoneBridge||window.fishRingsMicrophone)((state,value)=>{
  if(recordView!==view()){reset();return;}
  if(state==='recording'){controls(true,true);$('voiceStatus').textContent='正在录音，最多 19 秒。';}
  if(state==='ready'){void transcribe(value,recordView,revision);}
  if(state==='error'){reset();$('voiceStatus').textContent=value;}
 });
 $('micStart').onclick=()=>{reset();recordView=view();controls(true);$('voiceStatus').textContent='等待浏览器打开麦克风…';mic.start();};
 $('micStop').onclick=()=>{controls(true);$('voiceStatus').textContent='正在结束录音…';mic.stop();};
 $('micCancel').onclick=()=>{reset();$('voiceStatus').textContent='录音已取消。';};
 $('voiceListen').onclick=async()=>{
  reset();const rev=revision,context=view(),file=$('voiceFile').files[0];
  if(!file||file.size>690000){$('voiceStatus').textContent='请选择一段 670 KB 以内的 WAV 录音。';return;}
  try{
   const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
   for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   await transcribe(btoa(binary),context,rev);
  }catch(e){if(rev===revision)$('voiceStatus').textContent=window.FishWorkspace.errorMessage(e.message);}
 };
 $('voiceDiscard').onclick=reset;
 $('voiceApply').onclick=()=>{
  if(sourceView!==view()){reset();return;}
  const input=$('input'),draft=$('voiceText').value.trim();if(!draft)return;
  const value=[input.value.trimEnd(),draft].filter(Boolean).join('\n');
  if(value.length>input.maxLength){$('voiceStatus').textContent='输入框放不下，请先缩短文字。';return;}
  input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));reset();input.focus();
 };
})();
