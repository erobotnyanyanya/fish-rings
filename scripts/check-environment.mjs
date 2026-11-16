import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';

export const ROOT=resolve(import.meta.dirname,'..');
const require=createRequire(import.meta.url);
export function checkEnvironment({dependencies=true}={}) {
 const pkg=JSON.parse(readFileSync(resolve(ROOT,'package.json'),'utf8'));
 if(process.version!=='v'+pkg.engines.node)throw Error(`需要 Node.js ${pkg.engines.node}，当前是 ${process.version}。安装指定版本并重新打开终端。`);
 const npm=process.env.npm_config_user_agent?.match(/^npm\/([^ ]+)/)?.[1];
 if(npm&&npm!==pkg.engines.npm)throw Error(`需要 npm ${pkg.engines.npm}，当前是 ${npm}。`);
 const git=spawnSync('git',['--version'],{encoding:'utf8',windowsHide:true});
 if(git.status!==0)throw Error('需要安装 Git，并让 git 命令在 PATH 中可用。');
 if(dependencies){
  for(const [name,expected] of Object.entries({...pkg.dependencies,...pkg.devDependencies})){
   const actual=JSON.parse(readFileSync(resolve(ROOT,'node_modules',name,'package.json'),'utf8')).version;
   if(actual!==expected)throw Error(`${name} 需要 ${expected}，实际 ${actual}；请运行 npm ci。`);
  }
  const Database=require('better-sqlite3');const db=new Database(':memory:');
  try{if(db.prepare('SELECT 1 AS ok').get().ok!==1)throw Error('SQLite check failed');}finally{db.close();}
 }
 return {node:process.version,npm:npm??'未通过 npm 调用',git:git.stdout.trim(),sqlite:dependencies?'loaded':'not_checked'};
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)){
 try{console.log(JSON.stringify(checkEnvironment(),null,2));}catch(e){console.error(e.message);process.exitCode=1;}
}
