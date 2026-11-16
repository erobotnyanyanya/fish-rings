import { readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
const base=resolve('dist/tests');
const collect=p=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?collect(join(p,e.name)):e.name.endsWith('.test.js')?[join(p,e.name)]:[]);
const files=existsSync(base)?collect(base).sort():[];
if(!files.length){console.error('NOT_RUN: no compiled implementation tests. Environment smoke is not E0 acceptance.');process.exit(2);}
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit'});
if(result.error)console.error(result.error.message);
process.exit(result.status??2);
