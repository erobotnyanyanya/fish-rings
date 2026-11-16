import { existsSync,readFileSync,readdirSync,realpathSync } from 'node:fs';
import { resolve,relative,isAbsolute,join } from 'node:path';
import { createHash } from 'node:crypto';
export interface SealCheck { verified:boolean; profile:string; sealPath:string|null; sealSha256:string|null; declaredRevision:string|null; reason:string|null; mismatches:string[]; }
const hash=(p:string)=>createHash('sha256').update(readFileSync(p)).digest('hex');
const inside=(root:string,p:string)=>{const r=relative(root,p);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+(process.platform==='win32'?'\\':'/'));};
export function verifySeal(directory:string,id:string,explicitPath?:string,expectedSha256?:string):SealCheck {
 const root=resolve(directory);
 const result:SealCheck={verified:false,profile:id==='codex'?'codex-native':'claude-native',sealPath:null,sealSha256:null,declaredRevision:null,reason:'implementation seal missing',mismatches:[]};
 try{
  const contained=(p:string)=>inside(root,p)&&inside(realpathSync(root),realpathSync(p));
  let p:string;
  if(explicitPath!==undefined){p=resolve(root,explicitPath);if(!existsSync(p)||!contained(p))throw Error('explicit seal missing or outside implementation root');}
  else if(existsSync(join(root,'SEAL.json')))p=join(root,'SEAL.json');
  else {const d=join(root,'records'),choices=existsSync(d)?readdirSync(d).filter(n=>/^SEAL-.+\.json$/.test(n)).sort():[];
   if(!choices.length)return result;if(choices.length!==1)throw Error('multiple seal records: select the intended version with --seal=records/<file>.json');p=join(d,choices[0]!);}
  if(!contained(p))throw Error('seal path outside implementation root');
  result.sealPath=p;result.sealSha256=hash(p);
  if(expectedSha256!==undefined&&result.sealSha256!==expectedSha256.toLowerCase())throw Error('selected seal SHA-256 mismatch');
  const seal=JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));result.declaredRevision=seal.implementationRevision??seal.runnerRevision??null;
  let files:{path:string;sha256:string}[],snapshot:string|undefined;
  if(seal.manifestPath){
   const mp=resolve(root,seal.manifestPath);snapshot=resolve(root,seal.snapshotPath);
   if(seal.project!==id||!contained(mp)||!contained(snapshot)||hash(mp)!==seal.manifestSha256)throw Error('seal manifest identity/path/hash mismatch');
   const m=JSON.parse(readFileSync(mp,'utf8'));if(m.project!==id)throw Error('manifest implementation mismatch');files=m.files;
  }else{
   if(seal.implementationId!==id||!Array.isArray(seal.sourceFiles)||!Array.isArray(seal.builtFiles))throw Error('unsupported seal record');
   files=[...seal.sourceFiles,...seal.builtFiles];
   const rev=createHash('sha256').update(seal.sourceFiles.map((f:{path:string;sha256:string})=>f.path+':'+f.sha256).join('\n')).digest('hex');
   if(rev!==seal.implementationRevision)throw Error('seal revision mismatch');
  }
  if(!Array.isArray(files)||files.length===0)throw Error('empty seal file list');
  const listed=new Set(files.map(f=>f.path.replaceAll('\\','/')));
  if(listed.size!==files.length)throw Error('duplicate seal path');
  for(const required of ['acceptance-entry.ts','dist/acceptance-entry.js','package-lock.json'])if(!listed.has(required))throw Error('seal omits required executable/input: '+required);
  const checkExtra=(dir:string):void=>{if(!existsSync(dir))return;for(const x of readdirSync(dir,{withFileTypes:true})){const p=join(dir,x.name);if(x.isDirectory())checkExtra(p);else if(/\.(ts|js)$/.test(x.name)&&!listed.has(relative(root,p).replaceAll('\\','/')))result.mismatches.push('unsealed executable:'+relative(root,p));}};
  checkExtra(join(root,'src'));checkExtra(join(root,'dist/src'));
  for(const f of files){
   const live=resolve(root,f.path);
   if(!inside(root,live)||!existsSync(live)||!contained(live)||hash(live)!==f.sha256)result.mismatches.push(f.path);
   if(snapshot){const saved=resolve(snapshot,f.path);if(!inside(snapshot,saved)||!existsSync(saved)||hash(saved)!==f.sha256)result.mismatches.push('snapshot:'+f.path);}
  }
  result.verified=result.mismatches.length===0;result.reason=result.verified?null:'sealed source/build changed';
 }catch(e){result.reason=e instanceof Error?e.message:String(e);}
 return result;
}
