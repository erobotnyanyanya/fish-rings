import {readFileSync,readdirSync,lstatSync,existsSync} from 'node:fs';
import {join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {ROOT} from './check-environment.mjs';

// Preserve the immutable first-push manifest. New reviewed source releases have
// their own allowlist; never rewrite historical hashes to describe new bytes.
const manifestPath=existsSync(join(ROOT,'baseline/source-release.json'))?'baseline/source-release.json':'baseline/first-push-files.json';
const manifest=JSON.parse(readFileSync(join(ROOT,manifestPath),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const allowed=new Set(manifest.files.map(f=>f.path));allowed.add(manifestPath);
const issues=[];
for(const f of manifest.files){
 try{const path=join(ROOT,f.path);if(!lstatSync(path).isFile())throw Error('not a regular file');
  if(sha(readFileSync(path))!==f.sha256)issues.push('hash: '+f.path);
 }catch{issues.push('missing or unsafe: '+f.path);}
}
const ignoredDirectories=new Set(['.git','node_modules','dist','runs','.runtime']);
function walk(dir){for(const e of readdirSync(dir,{withFileTypes:true})){
 const path=join(dir,e.name),rel=relative(ROOT,path).replaceAll('\\','/');
 if(e.isSymbolicLink()){issues.push('symlink: '+rel);continue;}
 if(e.isDirectory()){if(!ignoredDirectories.has(e.name))walk(path);}
 else if(!allowed.has(rel)&&e.name!=='WORKBENCH-SESSION.json'&&!/^LATEST-.*\.json$/.test(e.name))issues.push('unlisted: '+rel);
}}walk(ROOT);
const tracked=spawnSync('git',['ls-files','-z'],{cwd:ROOT,encoding:'utf8',windowsHide:true});
if(tracked.status===0)for(const p of tracked.stdout.split('\0').filter(Boolean))if(!allowed.has(p))issues.push('tracked outside allowlist: '+p);
if(issues.length){console.error(issues.join('\n'));process.exitCode=1;}
else console.log(`EXPORT VERIFIED ${manifest.files.length} files + allowlist; no unlisted tracked files.`);
