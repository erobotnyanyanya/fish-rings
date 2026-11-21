import {run} from './replay-qq-live-drafts.mjs';
import {setTimeout as pause} from 'node:timers/promises';

// Reuse the simulated peer, receipts and assertions with a local writer before buying a live call.
const [packageRoot,output]=process.argv.slice(2);
if(!packageRoot||!output)throw Error('Usage: node replay-qq-low-recorder.mjs <installed package> <new evidence directory with gate.json and overlap.json>');
await run({syntheticLowDrafts:true,packageRoot,output},{
 async prepareCall(config){
  return {config,async *stream(input){
   const material=JSON.parse(input.messages.at(-1).content[0].text);
   const quote=material.本群已核对的原话[0];
   if(!quote)throw Error('missing synthetic original');
   for(const text of ('我翻到上次说的是：'+quote).match(/.{1,4}/gu)){
    yield {type:'text-delta',text};await pause(40);
   }
   yield {type:'finish',reason:'stop'};
  }};
 }
});
