(()=>{
 let revision=0;
 const reset=()=>{revision++;$('voiceDraft').hidden=true;$('voiceText').value='';$('voiceStatus').textContent='';$('voiceListen').disabled=false;};
 $('voiceFile').onchange=reset;
 $('sessions').addEventListener('change',reset);
 for(const id of ['newSession','own','example'])$(id).addEventListener('click',reset);
 const view=()=>[workspace,$('sessions').value,viewEpoch].join(':');
 let sourceView;
 $('voiceListen').onclick=async()=>{
  reset();const rev=revision,context=view(),file=$('voiceFile').files[0];
  if(!file||file.size>690000){$('voiceStatus').textContent='请选择一段 670 KB 以内的 WAV 录音。';return;}
  $('voiceListen').disabled=true;$('voiceStatus').textContent='正在本机听写…';
  try{
   const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
   for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   const result=await api('speech-preview',{audio:btoa(binary)});
   if(rev!==revision||context!==view())return;
   $('voiceDraft').hidden=result.status!=='preview';$('voiceText').value=result.text;
   $('voiceStatus').textContent=result.text?'请听读核对，再放入输入框。':'没有辨认出文字，可重新录制或打字。';
   sourceView=context;
  }catch(e){if(rev===revision)$('voiceStatus').textContent=e.message;}
  finally{if(rev===revision)$('voiceListen').disabled=false;}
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
