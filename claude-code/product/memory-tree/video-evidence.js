let recorderSource;
async function recorderSourceURLs() {
 if (!recorderSource) {
  recorderSource=api('library/recorder-film').then(film=>{
   const bytes=Uint8Array.from(atob(film.base64),character=>character.charCodeAt(0));
   return {film:URL.createObjectURL(new Blob([bytes],{type:'video/webm'})),
    captions:URL.createObjectURL(new Blob([film.subtitles],{type:'text/vtt'}))};
  }).catch(error=>{recorderSource=null;throw error;});
 }
 return recorderSource;
}

function renderVideoEvidence(video) {
 const container=document.createElement('div');
 const site=video.platform==='youtube'?'YouTube':'B站';
 const preview=document.createElement('div');
 let player,seekRequest=0;
 async function showRecording(time) {
  const request=++seekRequest;
  try {
   const sources=await recorderSourceURLs();
   if(request!==seekRequest)return;
   if(!player){
    player=document.createElement('video');
    player.controls=true;player.muted=true;player.width=288;player.preload='auto';
    player.setAttribute('aria-label','合成原片，可播放或核对时间');
    const track=document.createElement('track');
    track.kind='captions';track.srclang='zh';track.label='原片字幕';track.default=true;track.src=sources.captions;
    player.append(track);player.src=sources.film;preview.replaceChildren(player);
   }
   const seek=()=>{if(request===seekRequest){player.pause();player.currentTime=time;player.focus();}};
   if(player.readyState>=1)seek();
   else player.addEventListener('loadedmetadata',seek,{once:true});
  }catch{preview.textContent='暂时无法打开合成原片，请重试。';}
 }
 function sourceControl(time,label) {
  if(video.synthetic){
   const button=document.createElement('button');
   button.type='button';button.textContent=label;button.onclick=()=>showRecording(time);return button;
  }
  const url=new URL(video.platform==='youtube'?'https://www.youtube.com/watch':'https://www.bilibili.com/video/'+video.id);
  if(video.platform==='youtube')url.searchParams.set('v',video.id);
  url.searchParams.set('t',String(Math.floor(time)));
  const link=document.createElement('a');
  link.textContent=label;link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';
  if(window.fishVideoSource)link.onclick=event=>{event.preventDefault();window.fishVideoSource(url.href);};
  return link;
 }
 for(const sample of video.frames){
  const figure=document.createElement('figure'),canvas=document.createElement('canvas');
  canvas.width=32;canvas.height=18;canvas.setAttribute('aria-label','抽样画面');canvas.setAttribute('role','img');
  const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(32,18),rgb=atob(sample.rgb);
  for(let i=0;i<32*18;i++){for(let k=0;k<3;k++)pixels.data[4*i+k]=rgb.charCodeAt(3*i+k);pixels.data[4*i+3]=255;}
  ctx.putImageData(pixels,0,0);
  const label=document.createElement('figcaption');
  label.textContent=sample.time.toFixed(2)+' 秒 · '+sample.text;figure.append(canvas,label);
  if(sample.caption){
   const quote=document.createElement('blockquote');
   quote.textContent='字幕 '+sample.caption.time.toFixed(2)+'–'+sample.caption.end.toFixed(2)+' 秒：“'+sample.caption.text+'”';figure.append(quote);
  }
  if(sample.interestNote){
   const note=document.createElement('p');note.textContent=sample.interestNote;figure.append(note);
  }
  if(!video.synthetic||video.filmId==='studio-light-v1'){
   const label=video.synthetic?'核对合成原片':'去'+site+'核对这一刻';
   figure.append(sourceControl(sample.time,label));
   if(sample.caption&&sample.caption.time!==sample.time){
    figure.append(' · ',sourceControl(sample.caption.time,'核对字幕时间点'));
   }
  }else{
   const source=document.createElement('small');source.textContent='本地合成片段 · '+site+' 目录演练';figure.append(source);
  }
  container.append(figure);
 }
 container.append(preview);
 return container;
}
