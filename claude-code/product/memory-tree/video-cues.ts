type Cue={time:number;end:number;text:string};
export function videoCues(raw:string):Cue[]{
 if(typeof raw!=='string'||raw.length>1000000)return [];
 const cues:Cue[]=[];
 function add(start:unknown,end:unknown,content:unknown){
  if(typeof start!=='number'||typeof end!=='number'||!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>18||end<=start||typeof content!=='string')return;
  const text=content.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim().slice(0,180);
  if(text&&!cues.some(c=>c.text===text))cues.push({time:start,end,text});
 }
 if(raw.trimStart().startsWith('{')){
  try{const data=JSON.parse(raw);if(Array.isArray(data.body))for(const c of data.body)add(c?.from,c?.to,c?.content);}catch{return [];}
 }else{
  const seconds=(s:string)=>s.replace(',','.').split(':').reduce((n,v)=>60*n+Number(v),0);
  for(const block of raw.replace(/\r/g,'').split(/\n\s*\n/)){
   const match=block.match(/^(?:(?:\d+|[^\n]+)\n)?((?:\d+:)?\d\d:\d\d[.,]\d{3})\s+-->\s+((?:\d+:)?\d\d:\d\d[.,]\d{3})[^\n]*\n([\s\S]+)$/);
   if(match)add(seconds(match[1]),seconds(match[2]),match[3]);
  }
 }
 return cues.sort((a,b)=>a.time-b.time).slice(0,12);
}
export function attachVideoCues<T extends {time:number}>(frames:T[],cues:Cue[]){
 const last=frames.at(-1)?.time??-1;
 return frames.map((f,i)=>{const cue=cues.find(c=>c.time>=f.time&&c.time<(frames[i+1]?.time??last+.001));
  return cue?{...f,caption:cue}:f;});
}
