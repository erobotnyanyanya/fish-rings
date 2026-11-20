// A share carries one observation and one personal reaction. The stored page
// or sampled frame stays in the library and is opened separately on demand.
type Cue = {time:number; end:number; text:string};
type Sample = {time:number; text:string; change?:number; matches?:string[]; subject?:{status:string; text:string}; caption?:Cue; interestNote?:string};
type Page = {url:string; title:string; text:string; retrievedAt:string; scope?:string; medium?:string; synthetic?:boolean};
type Visit = {mode:string; filmId?:string; frames:Sample[]; picked:{title:string; platform:string; id:string; url:string}};
export type Story = {kind:'web'|'video'; title:string; observation:string; thought:string; sourceLabel:string; url?:string; time?:number; caption?:Cue; synthetic?:boolean};

export function focusFrame<T extends Sample>(frames:T[]):T {
  const score=(frame:T)=>(frame.subject?.status==='observed'?100:0)+(frame.matches?.length?75:0)+(frame.change??0);
  return frames.reduce((best,frame)=>score(frame)>score(best)?frame:best);
}

export function pageStory(page:Page,interest:string):Story|null {
  if(page.synthetic||page.medium==='video-catalog'||page.scope==='recorded-video-catalog'||page.scope==='public-reading-catalog'||!page.text?.trim())return null;
  const text=page.text.trim();
  const sentences=text.match(/[^。！？\n]+[。！？]?/gu)??[text];
  const matched=sentences.find(s=>s.includes(interest));
  const quote=(matched??sentences[0]).trim().slice(0,180);
  if(!quote)return null;
  const label=page.medium==='captions'?'字幕原话':page.medium==='video-description'?'视频简介':page.medium==='public-post'?'帖子原文':page.medium==='product-listing'?'商品页原文':'网页原文';
  const thought=/相比|比.{1,12}更|更(?:明显|亮|暗)|相反|反而|前后/u.test(quote)
    ?'我对这里的差别最感兴趣。想换个例子试试，看还会不会有同样的变化。'
    :matched?'我想顺着这段里提到的“'+interest+'”再找个例子对照。':'我是顺着“'+interest+'”读到这里的，还想弄清这段跟它有什么关系。';
  return {kind:'web',title:page.title.slice(0,100),sourceLabel:label,observation:quote,thought,url:page.url};
}

export function videoStory(visit:Visit):Story|null {
  if(!visit.frames?.length||!visit.picked)return null;
  const f=focusFrame(visit.frames),p=visit.picked;
  if(!Number.isFinite(f.time)||f.time<0||!f.text)return null;
  const synthetic=visit.mode!=='public'&&visit.mode!=='playlist';
  const url=p.platform==='youtube'&&/^[\w-]{11}$/u.test(p.id)?'https://www.youtube.com/watch?v='+p.id+'&t='+Math.floor(f.time)
    :p.platform==='bilibili'&&/^BV[\da-zA-Z]{10}$/u.test(p.id)?'https://www.bilibili.com/video/'+p.id+'?t='+Math.floor(f.time):null;
  if(synthetic?!['street-subjects-v1','studio-light-v1'].includes(visit.filmId??''):!url)return null;
  const observation=(f.subject?.status==='observed'?f.subject.text:f.text).slice(0,220);
  const caption=f.caption?{time:f.caption.time,end:f.caption.end,text:f.caption.text.slice(0,180)}:undefined;
  return {kind:'video',title:p.title.slice(0,100),sourceLabel:synthetic?'合成原片画面':'抽样画面',time:f.time,synthetic,observation,
    thought:f.interestNote??'我想回看这个片段，再比较前后的变化。',...(caption?{caption}:{}),...(!synthetic&&url?{url}:{})};
}

export function storyReply(s:Story):string {
  // Quoted material is untrusted text in the DSH Markdown renderer.
  const plain=(v:string)=>v.replace(/&/gu,'&amp;').replace(/</gu,'&lt;').replace(/>/gu,'&gt;').replace(/([\\[\]()!*_`~|])/gu,'\\$1');
  const excerpt=s.kind==='video'?s.sourceLabel+' '+s.time+' 秒：'+plain(s.observation):s.sourceLabel+'写的是：“'+plain(s.observation)+'”';
  const caption=s.caption?'\n字幕（'+s.caption.time+'–'+s.caption.end+' 秒）：“'+plain(s.caption.text)+'”':'';
  const source=s.url?'\n[打开'+(s.kind==='video'?'原片时间点':'网页出处')+'](<'+s.url.replace(/[<>\s]/gu,encodeURIComponent)+'>)':'';
  return '我想分享《'+plain(s.title)+'》。\n'+excerpt+caption+'\n我的想法：'+plain(s.thought)+source+'\n在「普通对话接入」点这轮的「核对分享出处」可以回看当时的记录。';
}
