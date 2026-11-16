import {readFileSync,readdirSync} from 'node:fs';
import {resolve,relative,isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
export const approvedInput={sha256:'cb9d41826ed31170b826ca2b2c9ef471f73e3c43c7050fb929bded4e6c9d331a',label:'CT-01..CT-18 / 2026-11-10'} as const;
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
export function verifyInput(directory:string,expectedSha256:string=approvedInput.sha256){
 const result:{verified:boolean;expectedSha256:string;actualSha256:string|null;revision:string|null;approvedLabel:string|null;files:number;mismatches:string[];extras:string[];errors:string[]}={verified:false,expectedSha256,actualSha256:null,revision:null,approvedLabel:null,files:0,mismatches:[],extras:[],errors:[]};
 try{
  const bytes=readFileSync(join(directory,'MANIFEST.json'));result.actualSha256=sha(bytes);result.revision='sha256:'+result.actualSha256;
  if(result.actualSha256===approvedInput.sha256)result.approvedLabel=approvedInput.label;
  if(result.actualSha256!==expectedSha256)result.errors.push('unexpected input manifest digest');
  const manifest=JSON.parse(bytes.toString('utf8'));
  if(!Array.isArray(manifest.files))throw new Error('manifest file list missing');
  const seen=new Set<string>();
  for(const item of manifest.files){
   if(typeof item.path!=='string'||typeof item.sha256!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256))throw new Error('invalid manifest entry');
   const p=resolve(directory,item.path),rel=relative(resolve(directory),p);
   if(!rel||rel.startsWith('..')||isAbsolute(rel)||seen.has(item.path))throw new Error('unsafe or duplicate manifest path');
   seen.add(item.path);result.files++;
   try{if(sha(readFileSync(p))!==item.sha256)result.mismatches.push(item.path);}catch{result.mismatches.push(item.path);}
  }
  const walk=(d:string):void=>{for(const entry of readdirSync(d,{withFileTypes:true})){
   const p=join(d,entry.name);if(entry.isDirectory())walk(p);else {const rel=relative(directory,p).replaceAll('\\','/');if(rel!=='MANIFEST.json'&&!seen.has(rel))result.extras.push(rel);}
  }};walk(directory);
  if(result.extras.length)result.errors.push('unlisted input files');
 }catch(e){result.errors.push('input manifest unavailable or invalid: '+(e instanceof Error?e.message:String(e)));}
 result.verified=result.errors.length===0&&result.mismatches.length===0;
 return result;
}
