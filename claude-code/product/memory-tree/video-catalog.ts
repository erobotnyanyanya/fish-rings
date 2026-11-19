type Platform = 'bilibili'|'youtube';
type Entry = {id:string; title:string; author:string; description:string; url:string};
const clean = (s:unknown,max:number) => typeof s==='string' ? s.replace(/<[^>]{0,200}>/g,'').replace(/\s+/g,' ').trim().slice(0,max) : '';
const object = (v:unknown): Record<string,unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string,unknown> : {};

// Small recorded search responses in the two provider formats, for an offline rehearsal.
const demos = {
  bilibili:{data:{result:[{bvid:'BV1xx411c7mA',title:'海边摄影：日落的光线',author:'合成沙鸥',description:'用侧光观察海边。'},{bvid:'BV1xx411c7mB',title:'单车维修',author:'合成工坊'}]}},
  youtube:{items:[{id:{videoId:'DemoPhoto01'},snippet:{title:'海边摄影练习：构图',channelTitle:'合成摄影室',description:'观察海岸线与天空的比例。'}},{id:{videoId:'DemoMusic01'},snippet:{title:'节奏与音乐',channelTitle:'合成乐队'}}]}
};

export function videoCatalog(platform: Platform, response: unknown, interest:string, limit=12) {
  if(!Object.hasOwn(demos,platform) || typeof interest!=='string' || !interest.trim() || interest.length>500 || !Number.isInteger(limit) || limit<1 || limit>200) throw Error('catalog_invalid');
  const synthetic = response == null, feed=object(synthetic ? demos[platform] : response);
  const rows = platform==='bilibili' ? object(feed.data).result : feed.items;
  if(!Array.isArray(rows) || rows.length>200) throw Error('catalog_invalid');
  const words = [...new Set([interest.trim(), ...Array.from(new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(interest),
    s=>s.isWordLike && s.segment.length>=2 ? s.segment : '')].filter(Boolean).map(s=>s.toLowerCase()))];
  const entries = new Map<string,Entry & {matched:string[]}>();
  for(const row of rows){
    const item=object(row), bili=platform==='bilibili', meta=bili?item:object(item.snippet);
    const id = bili ? item.bvid : object(item.id).videoId;
    if(typeof id!=='string' || !(bili?/^BV[A-Za-z0-9]{10}$/:/^[A-Za-z0-9_-]{11}$/).test(id) || entries.has(id))continue;
    const title=clean(meta.title,160), author=clean(bili?meta.author:meta.channelTitle,100),description=clean(meta.description,500);
    const evidence=(title+' '+description).toLowerCase(),matched=words.filter(w=>evidence.includes(w));
    if(!title || !matched.length)continue;
    entries.set(id,{id,title,author,description,matched,url:bili?'https://www.bilibili.com/video/'+id:'https://www.youtube.com/watch?v='+id});
  }
  return {platform,synthetic,items:[...entries.values()].sort((a,b)=>b.matched.length-a.matched.length||a.id.localeCompare(b.id)).slice(0,limit)};
}
