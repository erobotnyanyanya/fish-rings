(()=>{
 const choices=$('videoChoices');
 let pending=null,accountView=0,previousSite='both';
 const resetAccount=()=>{
  accountView++;$('listReply').replaceChildren();
  $('listControls').hidden=$('visitMode').value!=='playlist';
  const site=$('visitSite'),fromList=['playlist','playlist-demo'].includes($('visitMode').value);
  if(fromList&&!site.disabled){previousSite=site.value;site.value='youtube';}
  if(!fromList&&site.disabled)site.value=previousSite;
  site.disabled=fromList;
 };
 for(const id of ['visitMode','channel'])$(id).addEventListener('change',resetAccount);
 $('listId').addEventListener('input',resetAccount);
 for(const [id,action] of [['listConnect','connect'],['listStatus','status'],['listDisconnect','disconnect']]){
  $(id).onclick=()=>act(async()=>{
   const view=++accountView,channel=$('channel').value;
   if(!channel)throw Error('请先选择已登记的私聊。');
   const r=await api('library/youtube-list',{channel,action,list:$('listId').value});
   if(view!==accountView)return;
   const reply=$('listReply');reply.replaceChildren();
   if(r.authorizeUrl){
    const url=el('input');url.readOnly=true;url.value=r.authorizeUrl;url.setAttribute('aria-label','Google 授权地址');url.onclick=()=>url.select();
    reply.append(el('p','在运行 DSH 的电脑上，把下面的地址复制到浏览器，按 Google 提示授权，然后回来查看连接状态。'),url);
   }else reply.textContent=r.connected?'已连接这份列表。':r.waiting?'正在等待 Google 授权。':'当前未连接这份列表。';
  });
 }
 $('visitStart').onclick=()=>act(async()=>{
  const channel=$('channel').value,mode=$('visitMode').value,platform=$('visitSite').value;
  if(!channel)throw Error('请先选择已采纳兴趣的聊天。');
  const list=mode==='playlist'?$('listId').value:undefined,key=$('interest').value||undefined;
  const signature=JSON.stringify([channel,mode,platform,list,key]);
  if(pending?.signature!==signature)pending={signature,operationId:crypto.randomUUID()};
  const job=await api('library/video-visit',{channel,platform,mode,list,key,operationId:pending.operationId});
  pending=null;$('visitStatus').textContent='已安排。到「探索所得」可查看选片和观看进度。';await refresh();await exploreDetail(job.id);
 });
 let generation=0,clipGeneration=0,stopDecode;
 const clear=()=>{generation++;choices.replaceChildren();};
 for(const id of ['channel','interest','videoPlatform','videoFeed'])$(id).addEventListener('change',clear);
 $('loadInterests').addEventListener('click',clear);
 $('videoFind').onclick=()=>act(async()=>{
  clear();const version=generation,channel=$('channel').value,key=$('interest').value,platform=$('videoPlatform').value,file=$('videoFeed').files[0];
  if(!key)throw Error('请先读取并选择一个已采纳的兴趣。');
  if(file&&file.size>90000)throw Error('请选择 90 KB 以内的搜索结果。');
  let response;if(file){try{response=JSON.parse(await file.text());if(!response)throw Error();}catch{throw Error('无法读取这个 JSON 文件。');}}
  const request={channel,key,platform,response},catalog=await api('library/video-catalog',request);
  if(version!==generation)return;
  choices.append(el('p',(catalog.synthetic?'合成目录':'导入的目录')+' · '+catalog.items.length+' 条相关结果'));
  for(const item of catalog.items){
   const box=el('div'),operationId=crypto.randomUUID();
   const pick=button('查看这条目录记录',async()=>{
    if(version!==generation)return;
    const job=await api('library/video-select',{...request,videoId:item.id,operationId,confirm:true});
    if(version!==generation)return;
    await refresh();await exploreDetail(job.id);
   });
   box.append(el('strong',item.title),el('p',item.author+' · 与兴趣相符的词：'+item.matched.join('、')),pick);choices.append(box);
  }
 });
 const out=$('videoFrames');
 function resetClip(){clipGeneration++;stopDecode?.();stopDecode=null;out.replaceChildren();$('videoSample').disabled=false;}
 const player=$('clipPlayer'),actionButton=$('clipAction'),answer=$('clipAnswer');
 let clipURL,playbackGeneration=0;
 function selectClip(){
  resetClip();playbackGeneration++;answer.replaceChildren();player.pause();player.removeAttribute('src');player.load();
  if(clipURL)URL.revokeObjectURL(clipURL);clipURL=null;
  const file=$('videoClip').files[0];player.hidden=actionButton.hidden=!file||file.size>256*1024*1024;
  actionButton.disabled=false;
  if(!player.hidden){clipURL=URL.createObjectURL(file);player.src=clipURL;}
 }
 $('videoClip').onchange=selectClip;
 window.addEventListener('pagehide',()=>{playbackGeneration++;if(clipURL)URL.revokeObjectURL(clipURL);});
 actionButton.onclick=async()=>{
  const revision=playbackGeneration,src=clipURL;
  if(!src||actionButton.disabled)return;actionButton.disabled=true;player.pause();
  const decoder=document.createElement('video');decoder.muted=true;decoder.preload='auto';
  function decode(event,fn){
   return new Promise((resolve,reject)=>{
    const finish=e=>{clearTimeout(timer);decoder.removeEventListener(event,ok);decoder.removeEventListener('error',bad);e?reject(e):resolve();};
    const ok=()=>finish(),bad=()=>finish(Error('读不到这个时间的画面，请重新选择视频。'));
    const timer=setTimeout(bad,10000);decoder.addEventListener(event,ok);decoder.addEventListener('error',bad);fn();
   });
  }
  try{
   answer.textContent='正在核对播放位置附近的三帧画面…';
   await decode('loadeddata',()=>{decoder.src=src;});
   const length=decoder.duration;if(!Number.isFinite(length)||length<.15||length>14400)throw Error('请选择 0.15 秒至 4 小时的视频。');
   const step=Math.min(.75,length/4),center=Math.max(step+.001,Math.min(length-step-.001,player.currentTime));
   const times=[center-step,center,center+step],frames=[];
   for(const time of times){
    if(revision!==playbackGeneration)return;
    await decode('seeked',()=>{decoder.currentTime=time;});
    const canvas=document.createElement('canvas');canvas.width=192;canvas.height=128;
    const ctx=canvas.getContext('2d');ctx.fillRect(0,0,192,128);
    const scale=Math.min(192/decoder.videoWidth,128/decoder.videoHeight),w=decoder.videoWidth*scale,h=decoder.videoHeight*scale;
    ctx.drawImage(decoder,(192-w)/2,(128-h)/2,w,h);
    const data=ctx.getImageData(0,0,192,128).data,rgb=new Uint8Array(192*128*3);
    for(let i=0,j=0;i<data.length;i+=4){rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2];}
    let chars='';for(let i=0;i<rgb.length;i+=4096)chars+=String.fromCharCode(...rgb.subarray(i,i+4096));
    frames.push({time,rgb:btoa(chars)});
   }
   if(revision!==playbackGeneration)return;
   let res=await api('library/clip-action',{frames});
   while(res.status==='waiting'){
    await new Promise(r=>setTimeout(r,1500));if(revision!==playbackGeneration)return;
    res=await api('library/clip-action',{id:res.id});
   }
   if(revision!==playbackGeneration)return;
   answer.replaceChildren(el('span',res.status==='observed'?res.text:res.status==='insufficient'?'这三帧不足以分清动作，留待核对。':'本机动作识别没有完成，可以回看原片。'));
   for(const time of res.times){const b=el('button',time.toFixed(2)+' 秒');b.onclick=()=>{player.pause();player.currentTime=time;};answer.append(' ',b);}
  }catch(error){if(revision===playbackGeneration)answer.textContent=window.FishWorkspace.errorMessage(error.message);}
  finally{decoder.removeAttribute('src');decoder.load();if(revision===playbackGeneration)actionButton.disabled=false;}
 };
 $('videoSample').onclick=async()=>{
  resetClip();const revision=clipGeneration,file=$('videoClip').files[0];
  if(!file||file.size>256*1024*1024){out.textContent='请选择 256 MB 以内的视频。';return;}
  const video=document.createElement('video'),url=URL.createObjectURL(file),controller=new AbortController();
  stopDecode=()=>controller.abort();video.muted=true;video.preload='auto';
  function waitFor(event,action){
   return new Promise((resolve,reject)=>{
    const done=error=>{clearTimeout(timer);video.removeEventListener(event,ready);video.removeEventListener('error',failed);controller.signal.removeEventListener('abort',failed);error?reject(error):resolve();};
    const ready=()=>done(),failed=()=>done(Error('无法解码这段视频，请试用其他本地 MP4 或 WebM 文件。'));
    const timer=setTimeout(failed,10000);video.addEventListener(event,ready,{once:true});video.addEventListener('error',failed,{once:true});controller.signal.addEventListener('abort',failed,{once:true});action();
   });
  }
  $('videoSample').disabled=true;out.textContent='正在从视频抽取画面…';
  try{
   await waitFor('loadeddata',()=>{video.src=url;});
   const duration=video.duration;
   if(!Number.isFinite(duration)||duration<=0||duration>14400)throw Error('无法读取时长，或视频超过四小时。');
   const count=Math.min(12,Math.max(1,Math.ceil(duration*2))),frames=[],previews=[];
   for(let i=0;i<count;i++){
    const time=duration*(i+.5)/count;
    await waitFor('seeked',()=>{video.currentTime=time;});
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=Math.max(1,Math.min(160,Math.round(128*video.videoHeight/video.videoWidth)));
    canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);previews.push(canvas);
    const small=document.createElement('canvas');small.width=32;small.height=18;const ctx=small.getContext('2d');ctx.drawImage(video,0,0,32,18);
    const data=ctx.getImageData(0,0,32,18).data,rgb=[];
    for(let p=0;p<data.length;p+=4)rgb.push(data[p],data[p+1],data[p+2]);
    frames.push({time,rgb:btoa(String.fromCharCode(...rgb))});
   }
   const result=await api('library/video-frames',{duration,frames});if(revision!==clipGeneration)return;
   out.replaceChildren(el('p','按时间抽样，可核对画面色块、位置及相邻采样的变化。'));
   result.frames.forEach((f,i)=>{const fig=el('figure');fig.append(previews[i],el('figcaption',f.time.toFixed(2)+' 秒 · '+f.color+'占 '+f.coverage+'% · 亮度 '+f.brightness+'/255'+(f.change===null?'':' · 相比 '+f.comparedTo.toFixed(2)+' 秒变化 '+f.change+'%'+(f.largeChange?'（明显变化）':''))));
    if(f.patch)fig.append(el('p',f.patch.color+'色块中心：距左 '+f.patch.x+'%、距顶 '+f.patch.y+'%'+(f.displacement?'；与上一帧同色块中心相比，横向 '+f.displacement.dx+'、纵向 '+f.displacement.dy+' 个百分点':'')));
    out.append(fig);});
  }catch(e){if(revision===clipGeneration)out.textContent=window.FishWorkspace.errorMessage(e.message);}
  finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);if(revision===clipGeneration){stopDecode=null;$('videoSample').disabled=false;}}
 };
})();
