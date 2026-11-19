import {observeFrames} from './frame-observation.js';
import type {VisualSubject} from './video-subjects.js';
import type {VideoCue} from './video-cues.js';

type Sample = {time:number; rgb:string};
type Candidate = {index:number; change:number; caption?:VideoCue; matches:string[]; score:number; subject?:VisualSubject};
export const sampleRate = 2;
const windowSeconds = 1 / sampleRate;

function visualChange(current:Buffer, previous?:Buffer) {
  if (!previous) return 0;
  let difference = 0;
  for (let i = 0; i < current.length; i++) difference += Math.abs(current[i] - previous[i]);
  return Math.round(100 * difference / (current.length * 255));
}

function interestWords(interest:string) {
  const words = Array.from(new Intl.Segmenter('zh-CN', {granularity:'word'}).segment(interest),
    token => token.isWordLike && token.segment.length >= 2 ? token.segment.toLowerCase() : '');
  return [...new Set([interest.toLowerCase().trim(), ...words].filter(Boolean))];
}

// Latin-script interests must stand on their own: “art” in “start” is not evidence.
function captionMatches(text:string, words:string[]) {
  const lower=text.toLowerCase();
  return words.filter(word => {
    if(!/^[\p{Script=Latin}\p{Number} ]+$/u.test(word))return lower.includes(word);
    const pattern=new RegExp('(?<![\\p{Script=Latin}\\p{Number}])'+word+'(?![\\p{Script=Latin}\\p{Number}])','u');
    return pattern.test(lower);
  });
}

function describe(samples:Sample[], candidate:Candidate, interest:string) {
  const {index, caption, matches} = candidate;
  const pair = samples.slice(Math.max(0, index - 1), index + 1);
  const observation = observeFrames(pair, samples.at(-1)!.time + windowSeconds);
  const current = observation.at(-1)!, previous = observation[0];
  const baseline = '画面以' + current.color + '为主（约 ' + current.coverage + '%）';
  let text = baseline;
  if (index && current.largeChange && previous.color !== current.color) {
    text = '画面从' + previous.color + '为主转为' + current.color + '为主';
  } else if (current.displacement && Math.abs(current.displacement.dx) >= 12) {
    text = current.patch!.color + '色块的中心从画面宽度的 ' + previous.patch!.x + '% 移到 ' + current.patch!.x + '%';
  } else if (index && Math.abs(current.brightness - previous.brightness) >= 25) {
    text = baseline + '，比前一刻明显' + (current.brightness > previous.brightness ? '变亮' : '变暗');
  } else if (current.patch) {
    text = baseline + '，' + current.patch.color + '色块在画面' + (current.patch.x < 40 ? '左侧' : current.patch.x > 60 ? '右侧' : '中间');
  } else if (current.largeChange) {
    text = baseline + '，颜色分布与前一刻明显不同';
  }
  let interestNote:string;
  if (caption && matches.length) interestNote = '我在留意“' + interest + '”。这句字幕提到了“' + matches[0] + '”，我想回看它出现时的画面。';
  else if (current.largeChange || current.displacement && Math.abs(current.displacement.dx) >= 12) interestNote = '这次画面变化让我想回看前后两刻；它和“' + interest + '”的关系还不确定。';
  else interestNote = '这段留作前后对照，还没有足够线索把它和“' + interest + '”联系起来。';
  const subject=candidate.subject;
  if(subject?.kind && captionMatches(interest,[subject.kind]).length)interestNote='我在留意“'+interest+'”。这段连续画面里能辨认出'+subject.kind+'，可以回到动作开始时再看一遍。';
  return {...samples[index], text, interestNote, matches, change:candidate.change, ...(subject?{subject}:{}),
    ...(index ? {comparedTo:samples[index-1].time} : {}), ...(caption ? {caption} : {})};
}

// Reserve a representative of each third before ranking additional events.
// A repeated subtitle in the same interval does not earn another highlight.
export function selectHighlights(samples:Sample[], cues:VideoCue[], interest:string, subjects?:ReadonlyMap<number,VisualSubject>) {
  if (!samples.length || samples.length > 900 * sampleRate) throw Error('visit_no_evidence');
  const words = interestWords(interest);
  const ordered = [...cues].sort((a,b) => a.time-b.time);
  const cueMatches = new Map(ordered.map(cue => [cue,captionMatches(cue.text,words)]));
  let cueIndex = 0, active:VideoCue[] = [], previous:Buffer|undefined;
  const candidates:Candidate[] = samples.map((sample,index) => {
    const end = sample.time + windowSeconds;
    active = active.filter(cue => cue.end > sample.time);
    while (cueIndex < ordered.length && ordered[cueIndex].time < end) {
      const cue = ordered[cueIndex++];
      if (cue.end > sample.time) active.push(cue);
    }
    const pixels = Buffer.from(sample.rgb,'base64');
    const change = visualChange(pixels, previous);
    previous = pixels;
    let caption:VideoCue|undefined, matches:string[] = [];
    for (const cue of active) {
      const hits = cueMatches.get(cue)!;
      if (!caption || hits.length > matches.length) {caption = cue; matches = hits;}
    }
    const subject=subjects?.get(sample.time);
    const motionScore=subject?.status==='observed'?(subject.action==='动作未定'?20:95):0;
    return {index, change, caption, matches, subject,score: motionScore + Math.min(change,60) + (matches.length ? 75 : caption ? 8 : 0)};
  });
  const span = samples.at(-1)!.time + windowSeconds, selected:Candidate[] = [];
  const time = (c:Candidate) => samples[c.index].time;
  function distinct(c:Candidate) {
    return selected.every(s => Math.abs(time(s)-time(c)) >= Math.min(4,span/8)
      && (!c.caption || s.caption !== c.caption));
  }
  for (let third = 0; third < 3; third++) {
    const group = candidates.filter(c => Math.min(2,Math.floor(3*time(c)/span)) === third);
    if (!group.length) continue;
    const anchor = [0,span/2,samples.at(-1)!.time][third];
    group.sort((a,b) => b.score-a.score || Math.abs(time(a)-anchor)-Math.abs(time(b)-anchor));
    const best = group.find(distinct) ?? group[0];
    selected.push(best);
  }
  for (const c of [...candidates].sort((a,b) => b.score-a.score || time(a)-time(b))) {
    if (selected.length >= 5) break;
    if ((c.change >= 15 || c.matches.length || c.subject?.status==='observed') && distinct(c)) selected.push(c);
  }
  return selected.sort((a,b) => time(a)-time(b)).map(c => describe(samples,c,interest));
}
