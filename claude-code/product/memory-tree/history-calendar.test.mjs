import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';
const scope={};runInNewContext(readFileSync(new URL('./history-calendar.js',import.meta.url),'utf8'),scope);const {summarize}=scope.FishHistoryCalendar;
test('calendar counts only supplied readable changes and handles local year/week boundaries',()=>{
 const now=new Date(2027,0,1,12),r=summarize([{publishedAt:new Date(2026,11,31,12).toISOString(),changes:[{},{}]},{publishedAt:'invalid',changes:[{}]},{publishedAt:new Date(2027,0,1,12).toISOString(),changes:[]}],now);
 assert.equal(r.days.length,182);assert.equal(r.days[0].date,'2026-07-06');assert.equal(r.days.at(-1).date,'2027-01-03');assert.equal(r.days.filter(d=>d.future).length,2);assert.equal(r.days.find(d=>d.date==='2026-12-31').count,2);assert.equal(r.total,2);
 assert.equal(summarize([],now).total,0);assert.equal(summarize([],now).days.find(d=>d.date==='2026-12-31').count,0);
});

test('26-week total excludes older and future records even when history includes them',()=>{const now=new Date(2026,10,18,12),r=summarize([{publishedAt:new Date(2026,4,25,12).toISOString(),changes:[{}]},{publishedAt:new Date(2026,0,1,12).toISOString(),changes:[{},{}]},{publishedAt:new Date(2026,10,18,12).toISOString(),changes:[{}]},{publishedAt:new Date(2026,10,19,12).toISOString(),changes:[{}]}],now);assert.equal(r.total,2);assert.equal(r.days[0].date,'2026-05-25');assert.equal(r.days[0].count,1);assert.equal(r.days.filter(d=>!d.future).reduce((sum,d)=>sum+d.count,0),2);});
