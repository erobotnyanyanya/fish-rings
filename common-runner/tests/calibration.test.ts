import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { calibrate } from '../src/calibration.js';
test('independent runner calibration accepts honest and rejects five deliberate defects',async()=>{
 const root=resolve(import.meta.dirname,'../../runs');mkdirSync(root,{recursive:true});const dir=mkdtempSync(join(root,'calibration-'));
 const report=await calibrate(dir);assert.equal(report.status,'pass');assert.equal(report.results.length,10);console.log('CALIBRATION '+dir);
});
