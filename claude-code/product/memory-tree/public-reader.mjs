import {publicCatalog,publicMetadata,feedTypes} from '../../../dist/plugin/claude-code/product/memory-tree/page-metadata.js';
import {captionExcerpt} from '../../../dist/plugin/claude-code/product/memory-tree/captions.js';
import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {isIP} from 'node:net';
import {promisify} from 'node:util';
import {gunzip,inflate,brotliDecompress} from 'node:zlib';
const decompressors=new Map([['gzip',promisify(gunzip)],['deflate',promisify(inflate)],['br',promisify(brotliDecompress)]]);

export async function decodePublicBody(bytes,encoding,maxBytes){
 const coding=String(encoding??'').trim().toLowerCase();
 if(bytes.length>maxBytes)throw Error('explore_too_large');
 if(!coding||coding==='identity')return bytes;
 const decompress=decompressors.get(coding);
 if(!decompress)throw Error('explore_unsupported_encoding');
 try{
  return await decompress(bytes,{maxOutputLength:maxBytes});
 }catch(error){
  if(error.code==='ERR_BUFFER_TOO_LARGE')throw Error('explore_too_large',{cause:error});
  throw Error('explore_invalid_encoding',{cause:error});
 }
}
// Public pages only: no browser profile, cookies, login, posting or purchases.
export function publicIPv4(ip){if(isIP(ip)!==4)return false;const [a,b,c]=ip.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);}
export function publicURL(value){const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||u.href.length>2000||u.hostname==='localhost'||u.hostname.endsWith('.local')||isIP(u.hostname)&&!publicIPv4(u.hostname)||u.hostname.includes(':')||u.hostname.includes('['))throw Error('explore_public_only');u.hash='';return u;}
export async function readPublicPage(value,{signal,dns=lookup,maxBytes=1024*1024,allowedOrigins,original=false}={}){
 const originalTypes=['text/html','text/plain','image/png','image/jpeg','audio/wav','audio/x-wav','video/mp4','video/webm'];
 let url=publicURL(value);const combined=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
 for(let redirects=0;redirects<4;redirects++){
  if(allowedOrigins&&!allowedOrigins.includes(url.origin))throw Error('explore_site_changed');
  combined.throwIfAborted();const addresses=await dns(url.hostname,{family:4,all:true});if(!addresses.length||addresses.some(a=>!publicIPv4(a.address)))throw Error('explore_public_only');
  const response=await new Promise((resolve,reject)=>{
   const req=request(url,{method:'GET',signal:combined,headers:{'User-Agent':'FishRings/0.12 (public-page research)','Accept':original?originalTypes.join(','):'text/html,text/plain,text/vtt,application/feed+json,application/json,application/rss+xml,application/atom+xml,application/xml,text/xml'},lookup:(_host,options,cb)=>cb(null,options.all?addresses:addresses[0].address,4)},res=>{
    if([301,302,303,307,308].includes(res.statusCode)){res.resume();if(res.headers.location)resolve({redirect:res.headers.location});else reject(Error('explore_redirect_missing'));return;}
    if(res.statusCode!==200){res.resume();reject(Error('explore_http_'+res.statusCode));return;}
    const type=res.headers['content-type']??'';if(original?!originalTypes.includes(type.split(';')[0].trim().toLowerCase()):!/^(text\/html|text\/plain|text\/(?:vtt|xml)|application\/(?:json|xml|feed\+json|rss\+xml|atom\+xml))(;|$)/i.test(type)){res.resume();reject(Error('explore_unsupported_media'));return;}
    if(Number(res.headers['content-length'])>maxBytes){res.destroy();reject(Error('explore_too_large'));return;}
    let size=0;const chunks=[];res.on('data',b=>{size+=b.length;if(size>maxBytes){req.destroy(Error('explore_too_large'));return;}chunks.push(b);});res.on('error',reject);
    res.on('end',()=>resolve({bytes:Buffer.concat(chunks),encoding:res.headers['content-encoding'],type}));
   });req.on('error',reject);req.end();
  });
  if(response.redirect){url=publicURL(new URL(response.redirect,url).href);continue;}
  const body=await decodePublicBody(response.bytes,response.encoding,maxBytes);
  combined.throwIfAborted();
  response.raw=original?body:body.toString('utf8');
  const mediaType=response.type.split(';')[0].trim().toLowerCase();
  if(original)return {bytes:response.raw,mime:mediaType,url:url.href};
  if(mediaType==='text/vtt'||(mediaType==='text/plain'&&/^\uFEFF?WEBVTT(?:\s|$)/.test(response.raw))){
   return {...captionExcerpt(response.raw),url:url.href,title:'字幕 · '+url.hostname,links:[],contentType:mediaType,
    bytes:Buffer.byteLength(response.raw),retrievedAt:new Date().toISOString()};
  }
  const catalog=publicCatalog(response.raw,mediaType,url.href,publicURL);
  if(catalog)return {...catalog,url:url.href,contentType:mediaType,bytes:Buffer.byteLength(response.raw),retrievedAt:new Date().toISOString()};
  if(feedTypes.has(mediaType)||mediaType==='application/feed+json')throw Error('explore_unsupported_media');
  const html=response.raw,title=html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g,'').trim().slice(0,200)??url.hostname;
  const text=response.type.startsWith('text/html')?html.replace(/<(script|style|nav|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim():html;
  const links=[];if(response.type.startsWith('text/html'))for(const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)){try{const link=publicURL(new URL(m[1].replaceAll('&amp;','&'),url).href),label=m[2].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,200);if(label&&link.hostname===url.hostname&&link.href!==url.href&&!links.some(l=>l.url===link.href))links.push({url:link.href,title:label});}catch{}if(links.length>=100)break;}
  const item=mediaType==='text/html'?publicMetadata(html):null;
  if(item)return {...item,url:url.href,truncated:true,links,contentType:mediaType,bytes:Buffer.byteLength(html),retrievedAt:new Date().toISOString(),scope:'public-page-metadata'};
  return {url:url.href,title,text:text.slice(0,24000),truncated:text.length>24000,links,contentType:response.type,bytes:Buffer.byteLength(html),retrievedAt:new Date().toISOString(),scope:'public-page-text; not a video transcript or logged-in content'};
 }
 throw Error('explore_redirect_limit');
}
