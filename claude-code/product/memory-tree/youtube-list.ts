import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { videoCatalog } from './video-catalog.js';

const scope = 'https://www.googleapis.com/auth/youtube.readonly';
type Client = { client_id: string; client_secret?: string };
type Grant = { owner: string; list: string; expires: number; token?: string; listener?: Server; timer?: NodeJS.Timeout };
type Json = { items?: Array<{ contentDetails?: { videoId?: string; duration?: string }; id?: string; snippet?: {liveBroadcastContent?:string}; status?: { privacyStatus?: string } }>; nextPageToken?: string };
function shortPublicClip(row: NonNullable<Json['items']>[number]) {
  const duration=/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(row.contentDetails?.duration??'');
  if (!duration || row.status?.privacyStatus!=='public' || row.snippet?.liveBroadcastContent!=='none') return false;
  const seconds=Number(duration[1]??0)*3600+Number(duration[2]??0)*60+Number(duration[3]??0);
  return seconds>0 && seconds<=900;
}
export function playlistId(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 512) throw Error('playlist_invalid');
  let id = raw.trim();
  if (id.startsWith('https://')) {
    const u = new URL(id);
    if (!['www.youtube.com','youtube.com'].includes(u.hostname) || u.pathname !== '/playlist' || u.port || u.username || u.password) throw Error('playlist_invalid');
    id = u.searchParams.get('list') ?? '';
  }
  if (!/^PL[A-Za-z0-9_-]{8,80}$/.test(id)) throw Error('playlist_invalid');
  return id;
}
async function desktopClient(): Promise<Client> {
  try {
    const path = process.env.FISH_RINGS_YOUTUBE_CLIENT_FILE;
    if (!path) throw Error();
    const client = JSON.parse(await readFile(path,'utf8')).installed;
    if (typeof client?.client_id !== 'string' || !client.client_id.endsWith('.apps.googleusercontent.com')) throw Error();
    return {client_id:client.client_id, client_secret:client.client_secret};
  } catch { throw Error('playlist_setup'); }
}
export function youtubeLists(http: typeof fetch = fetch, loadClient = desktopClient) {
  const grants = new Map<string, Grant>();
  function drop(owner: string) {
    const g = grants.get(owner);
    if (g) { grants.delete(owner); clearTimeout(g.timer); g.listener?.close(); g.token = undefined; }
  }
  function state(owner: string, list: string) {
    const g = grants.get(owner);
    if (g && g.expires <= Date.now()) drop(owner);
    return { connected: !!g?.token && g.list === list && grants.has(owner), waiting: !!g?.listener && !g.token && g.list === list && grants.has(owner) };
  }
  async function connect(owner: string, list: string) {
    drop(owner);
    const g: Grant = { owner, list, expires: Date.now()+300000 };
    grants.set(owner,g);
    let client: Client;
    try { client=await loadClient(); } catch { if(grants.get(owner)===g)drop(owner); throw Error('playlist_setup'); }
    if(grants.get(owner)!==g)throw Error('playlist_auth');
    const nonce = randomBytes(32).toString('base64url'), verifier = randomBytes(64).toString('base64url');
    let callback = '', exchanging = false;
    const server = createServer(async (req,res) => {
      const reply = (code: number, message: string) => { res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}); res.end(message); };
      if (!callback || req.method !== 'GET' || req.headers.host !== new URL(callback).host || !req.url?.startsWith('/callback?')) return reply(404,'未找到此入口。');
      const q = new URL(req.url,callback).searchParams, received = Buffer.from(q.get('state') ?? ''), expected = Buffer.from(nonce);
      if (received.length !== expected.length || !timingSafeEqual(received,expected) || grants.get(owner)!==g || exchanging) return reply(400,'此次连接无效，请回插件重新开始。');
      if (!q.get('code') || q.get('error')) { drop(owner); return reply(400,'已取消连接，可以关闭此页。'); }
      exchanging=true;
      try {
        const body = new URLSearchParams({client_id:client.client_id, code:q.get('code')!, code_verifier:verifier, grant_type:'authorization_code', redirect_uri:callback});
        if (client.client_secret) body.set('client_secret',client.client_secret);
        const response = await http('https://oauth2.googleapis.com/token',{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(15000)});
        if (!response.ok) throw Error();
        const data = await response.json() as { access_token?: string; expires_in?: number; scope?: string; token_type?: string };
        if (typeof data.access_token !== 'string' || !data.access_token || data.scope!==scope || data.token_type?.toLowerCase()!=='bearer' ||
            !Number.isFinite(data.expires_in) || data.expires_in! <= 0 || grants.get(owner)!==g || g.expires<=Date.now()) throw Error();
        clearTimeout(g.timer); g.token=data.access_token; const ttl=Math.min(data.expires_in!,3600)*1000; g.expires=Date.now()+ttl;
        g.timer=setTimeout(()=>drop(owner),ttl).unref(); server.close(); g.listener=undefined;
        reply(200,'已连接。回鱼的年轮，点“让她选片并写日记”。');
      } catch { if(grants.get(owner)===g) drop(owner); reply(400,'连接未完成。回插件重新连接即可。'); }
    });
    g.listener=server;
    try { await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);}); } catch { if(grants.get(owner)===g)drop(owner);throw Error('playlist_setup'); }
    const address=server.address();
    if (!address || typeof address==='string' || grants.get(owner)!==g) {server.close(); throw Error('playlist_auth');}
    callback='http://127.0.0.1:'+address.port+'/callback'; server.unref();
    g.timer=setTimeout(()=>drop(owner),300000).unref();
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search=new URLSearchParams({client_id:client.client_id,redirect_uri:callback,response_type:'code',scope,state:nonce,
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}).toString();
    return {authorizeUrl:url.href};
  }
  async function search(owner: string, list: string, interest: string, signal: AbortSignal) {
    const g=grants.get(owner);
    const valid=()=>{signal.throwIfAborted();if(!g?.token || grants.get(owner)!==g || g.list!==list || g.expires<=Date.now())throw Error('playlist_auth');};
    async function get(endpoint: string, query: Record<string,string>): Promise<Json> {
      valid();
      const url=new URL('https://www.googleapis.com/youtube/v3/'+endpoint);url.search=new URLSearchParams(query).toString();
      try {
        const res=await http(url,{headers:{Authorization:'Bearer '+g!.token},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
        if(res.status===401){if(grants.get(owner)===g)drop(owner); throw Error('playlist_auth');}
        if(!res.ok)throw Error('playlist_fetch');
        const data=await res.json() as Json;valid();if(!Array.isArray(data?.items))throw Error('playlist_fetch');return data;
      }catch(e){valid();throw Error('playlist_fetch');}
    }
    const ids=new Set<string>(), publicRows: object[]=[];
    let next='';
    for(let page=0;page<4;page++){
      const listing=await get('playlistItems',{part:'contentDetails',playlistId:list,maxResults:'50',fields:'nextPageToken,items(contentDetails/videoId)',...(next?{pageToken:next}:{})});
      const batch:string[]=[];
      for(const row of listing.items!){const id=row.contentDetails?.videoId;if(id && /^[A-Za-z0-9_-]{11}$/.test(id)&&!ids.has(id)){ids.add(id);batch.push(id);}}
      if(batch.length){
        const details=await get('videos',{part:'snippet,status,contentDetails',id:batch.join(','),fields:'items(id,status/privacyStatus,contentDetails/duration,snippet(title,channelTitle,description,liveBroadcastContent))'});
        for(const row of details.items!)if(row.id && batch.includes(row.id)&&shortPublicClip(row))
          publicRows.push({id:{videoId:row.id},snippet:row.snippet});
      }
      if (!listing.nextPageToken || listing.nextPageToken===next) break;
      next=listing.nextPageToken;
    }
    valid();return videoCatalog('youtube',{items:publicRows},interest,200).items;
  }
  return {connect,state,disconnect:drop,search,close(){for(const key of grants.keys())drop(key);}};
}
export type Difficulty = 'easier'|'deeper'|'any';
export function orderVideos<T extends {title:string;url:string;id:string;matched:string[]}>(items:T[], seen:Set<string>, difficulty:Difficulty) {
  function matches(item:T) {
    const basic=/入门|零基础|初学|beginner|introduct/i.test(item.title);
    const advanced=/进阶|高级|深入|advanced|in.depth/i.test(item.title);
    return basic!==advanced && ((difficulty==='easier' && basic)||(difficulty==='deeper' && advanced));
  }
  const choices=[...items].sort((a,b)=>Number(seen.has(a.url))-Number(seen.has(b.url))||Number(matches(b))-Number(matches(a))||b.matched.length-a.matched.length||a.id.localeCompare(b.id));
  const reason=!choices.length||difficulty==='any'?'':(difficulty==='easier'?'上次你想看容易一点的。':'上次你想看深入一点的。')+
    (matches(choices[0])?'这条标题标了'+(difficulty==='easier'?'入门':'进阶')+'。':'候选标题的难度与要求未能对上，按兴趣和观看记录挑选。');
  return {choices,reason};
}
