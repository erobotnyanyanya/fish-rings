// Developer-only preview with a synthetic DSH host, never the user's DSH home.
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {activate} from '../integrations/dsh-plugin/index.mjs';
const runs=join(import.meta.dirname,'../runs');mkdirSync(runs,{recursive:true});
const dataHome=mkdtempSync(join(runs,'ordinary-ui-')),ctx=await testHost();
const plugin=await activate(ctx,{dataHome,previewPort:63720});
const s=await plugin.ordinary.start({workspace:'example'}),agent=ctx.agents.get(s.sessionId);
agent.send(createUserMessage({content:[{type:'text',text:'海边拍照的计划还记得吗？'}],source:{kind:'user'}}),'next-turn',true);await agent.whenIdle();
console.log(JSON.stringify({origin:plugin.app.origin,dataHome,synthetic:true}));
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await plugin.close();await ctx.fiber.dispose();process.exit(0);});
