import {test} from 'node:test';
import assert from 'node:assert/strict';
import {subjectAt,subjectSampleIndices} from '../../../dist/plugin/claude-code/product/memory-tree/video-subjects.js';

function views({centers=[.30,.34,.38],backgrounds=[30,30,30],colors=[80,80,80],label=1,duplicate=false}={}) {
 return new Map(centers.map((cx,i)=>{
  const time=i*.5,box=[.20,cx-.1,.80,cx+.1],backdrop=Buffer.alloc(32*18*3,backgrounds[i]);
  for(let y=0;y<18;y++)for(let x=0;x<32;x++)if((x+.5)/32>box[1]&&(x+.5)/32<box[3]&&(y+.5)/18>box[0]&&(y+.5)/18<box[2]){
   backdrop.fill(colors[i],(y*32+x)*3,(y*32+x+1)*3);
  }
  const detections=[{label,confidence:.94,box}];
  if(duplicate&&i===1)detections.push({label,confidence:.61,box:[.1,.7,.9,.9]});
  return [time,{time,backdrop,detections}];
 }));
}
test('direction requires one consistent visible subject across three frames',()=>{
 assert.equal(subjectAt(views(),1).action,'向右移动');
 assert.equal(subjectAt(views({centers:[.38,.34,.3],label:6}),1).action,'向左移动');
 assert.equal(subjectAt(views({centers:[.3,.3,.3]}),1).action,'动作未定');
 for(const options of [{duplicate:true},{backgrounds:[30,160,160]},{colors:[80,220,220]},{label:38}]){
  assert.equal(subjectAt(views(options),1).status,'uncertain');
 }
 const gap=views();gap.delete(.5);assert.equal(subjectAt(gap,1).status,'uncertain');
 const weak=views();weak.get(.5).detections[0].confidence=.66;assert.equal(subjectAt(weak,1).status,'uncertain');
});
test('long films retain bounded observation windows at both ends and at candidate highlights',()=>{
 const samples=Array.from({length:1800},(_,i)=>({time:i/2})),indices=subjectSampleIndices(samples,[{time:887}]);
 assert.ok(indices.length<=78);assert.ok([0,1772,1773,1774,1797,1798,1799].every(i=>indices.includes(i)));
});
