import {SaxesParser} from 'saxes';

const atom='http://www.w3.org/2005/Atom';
export const feedTypes=new Set(['application/rss+xml','application/atom+xml','application/xml','text/xml']);

// A feed supplies possible destinations. Only opening a chosen article supplies its text.
export function parseFeed(raw:string,base:string,add:(url:string,label:string)=>void):string|null {
 if(raw.length>1048576)throw Error('explore_too_large');
 const parser=new SaxesParser({xmlns:true});
 const stack:{name:string;base:string}[]=[];
 let format:'atom'|'rss'|null=null,feedTitle='',entry:{title:string;url:string}|null=null;
 let capture:{field:'title'|'url';depth:number;base:string;text:string}|null=null;
 parser.on('doctype',()=>{throw Error('explore_unsupported_media');});
 parser.on('opentag',tag=>{
  if(stack.length>=40)throw Error('explore_unsupported_media');
  const attr=(name:string)=>tag.attributes[name]?.value;
  const parentBase=stack.at(-1)?.base??base;
  const location=attr('xml:base')?new URL(attr('xml:base')!,parentBase).href:parentBase;
  if(!stack.length){
   if(tag.uri===atom&&tag.local==='feed')format='atom';
   else if(!tag.uri&&tag.local==='rss'&&attr('version')==='2.0')format='rss';
  }
  const name=tag.uri===(format==='atom'?atom:'')?tag.local:'';
  stack.push({name,base:location});
  const path=stack.map(f=>f.name).join('/');
  if(path==='feed/entry'||path==='rss/channel/item')entry={title:'',url:''};
  if(['feed/title','feed/entry/title','rss/channel/title','rss/channel/item/title','rss/channel/item/link'].includes(path)){
   capture={field:name==='link'?'url':'title',depth:stack.length,base:location,text:''};
  }
  if(path==='feed/entry/link'&&entry&&!entry.url&&(!attr('rel')||attr('rel')==='alternate')&&
     (!attr('type')||['text/html','application/xhtml+xml'].includes(attr('type')!))){
   const href=attr('href');if(href)try{entry.url=new URL(href,location).href;}catch{}
  }
 });
 const text=(part:string)=>{if(capture)capture.text+=part.slice(0,Math.max(0,2048-capture.text.length));};
 parser.on('text',text);parser.on('cdata',text);
 parser.on('closetag',()=>{
  if(capture?.depth===stack.length){
   const value=capture.text.trim();
   if(capture.field==='url'&&entry&&value){try{entry.url=new URL(value,capture.base).href;}catch{}}
   if(capture.field==='title'){if(entry)entry.title=value;else feedTitle=value;}
   capture=null;
  }
  const path=stack.map(f=>f.name).join('/');
  if(entry&&(path==='feed/entry'||path==='rss/channel/item')){
   if(entry.url&&entry.title)add(entry.url,entry.title);
   entry=null;
  }
  stack.pop();
 });
 try{parser.write(raw).close();}catch{throw Error('explore_unsupported_media');}
 return format?feedTitle:null;
}
