import test from 'node:test';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {testHost} from './test-host.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {runOneBotAcceptance} from './onebot-scenarios.mjs';
test('pinned OneBot bridge, native DSH recorder, real per-audience memory and reconnect/restart boundaries',async()=>{
 mkdirSync(RUNS,{recursive:true});const root=mkdtempSync(join(RUNS,'onebot-')),ctx=await testHost();
 try{await runOneBotAcceptance(ctx,root);}finally{await ctx.fiber.dispose();}
});
