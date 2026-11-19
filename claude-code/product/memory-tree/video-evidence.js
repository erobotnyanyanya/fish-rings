function renderVideoEvidence(video){
 const container=document.createElement('div'),site=video.platform==='youtube'?'YouTube':'B站';
 for(const sample of video.frames){
  const figure=document.createElement('figure'),canvas=document.createElement('canvas');
  canvas.width=32;canvas.height=18;canvas.setAttribute('aria-label','抽样画面');canvas.setAttribute('role','img');
  const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(32,18),rgb=atob(sample.rgb);
  for(let i=0;i<32*18;i++){for(let k=0;k<3;k++)pixels.data[4*i+k]=rgb.charCodeAt(3*i+k);pixels.data[4*i+3]=255;}
  ctx.putImageData(pixels,0,0);const label=document.createElement('figcaption');
  label.textContent=sample.time.toFixed(2)+' 秒 · '+sample.text;figure.append(canvas,label);if(sample.caption){const quote=document.createElement('blockquote');quote.textContent='字幕 '+sample.caption.time.toFixed(2)+'–'+sample.caption.end.toFixed(2)+' 秒：“'+sample.caption.text+'”';figure.append(quote);}
  if(!video.synthetic){
   const url=new URL(video.platform==='youtube'?'https://www.youtube.com/watch':'https://www.bilibili.com/video/'+video.id);
   if(video.platform==='youtube')url.searchParams.set('v',video.id);
   url.searchParams.set('t',String(Math.floor(sample.time)));const a=document.createElement('a');a.textContent='去'+site+'核对这一刻';a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';
   const bind=(anchor,href)=>{anchor.href=href;anchor.target='_blank';anchor.rel='noopener noreferrer';if(window.fishVideoSource)anchor.onclick=e=>{e.preventDefault();window.fishVideoSource(href);};};
   bind(a,url.href);figure.append(a);
   if(sample.caption&&Math.floor(sample.caption.time)!==Math.floor(sample.time)){url.searchParams.set('t',String(Math.floor(sample.caption.time)));const c=document.createElement('a');c.textContent=' 核对字幕时间点';bind(c,url.href);figure.append(c);}
  }else{const source=document.createElement('small');source.textContent='本地合成片段 · '+site+' 目录演练';figure.append(source);}
  container.append(figure);
 }
 return container;
}
