import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {PNG}=createRequire(import.meta.url)('playwright-core/lib/utilsBundle');

// Identical witness window on both verified originals. Copy pixel rows
// losslessly so the fixture cannot acquire new visual cues during resampling.
export function cropHarbor(bytes){
 const original=PNG.sync.read(bytes);
 assert.deepEqual([original.width,original.height],[1536,1024]);
 const x=800,y=160,width=640,height=800;
 const crop=new PNG({width,height});
 PNG.bitblt(original,crop,x,y,width,height,0,0);
 return PNG.sync.write(crop);
}
