import {calendarDay, dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {recallQueryTerms} from './recall.mjs';

const dayMs = 86400000;
const correctionPattern = /^昨天拍的是([^，。！？?\n]{1,40})[，,]\s*今天才是([^，。！？?\n]{1,40})[。！]?$/u;
const questionPattern = /^前天和昨天分别拍了什么[？?。]?$/u;

export function photoDateRequest(line, at) {
  const today = calendarDay(at);
  const correction = correctionPattern.exec(line.trim());
  if (correction) {
    const subjects = correction.slice(1).map(value => value.trim());
    if (subjects.every(Boolean) && subjects[0] !== subjects[1]) {
      return {kind: 'correction', dates: [dayLabel(today - 1), dayLabel(today)], subjects};
    }
  }
  if (questionPattern.test(line.trim())) {
    return {kind: 'question', dates: [dayLabel(today - 2), dayLabel(today - 1)]};
  }
  return null;
}

export function datedRequest(line, at) {
  const photo = photoDateRequest(line, at);
  if (photo) return {...photo, family:'photo'};
  if (line.length > 500) return null;
  const today = calendarDay(at);
  const narration = line.replace(/“[^”]*”|「[^」]*」|"[^"]*"/gu, '');
  const correction = /昨天|昨儿|昨日/u.test(narration) && /今天|今儿|今日/u.test(narration) &&
    /(?:记|写)(?:成|错|岔|反|串|混)|弄(?:错|反|混)|搞(?:错|反|混)/u.test(narration) &&
    !/[？?]|听说|转述|(?:没|没有|并未)(?:记|写|弄|搞)(?:成|错|岔|反|串|混)/u.test(narration);
  const question = /前两天|前两日|前天.{0,12}(?:昨天|昨儿)|(?:昨天|昨儿).{0,12}前天/u.test(narration) &&
    /分别|各自|各是|先.{0,60}(?:后|隔天|再|接着)/u.test(narration) &&
    /[？?]|什么|哪|记得吗/u.test(narration);
  if (!correction && !question) return null;
  const last = correction ? today : today - 1;
  return {family:'event', kind:correction?'correction':'question', dates:[dayLabel(last-1),dayLabel(last)]};
}

const dateWords = new Set('今天 昨天 前天 前两天 两天 隔天 分别 后来 先后 咱们 你们 我们 那天 那段 那会儿 已经 刚刚 终于 现在 当时 记成 轮到 一起 那个 都是'.split(' '));
function topics(line) {
  return [...recallQueryTerms(line)].filter(word=>!dateWords.has(word));
}
// Match a query word even when the segmenter joins it to a suffix in a quote.
const overlap = (words,text) => words.filter(word=>text.includes(word)).length;
const quotedMistake = line => /(?:记|写)成(?:了)?[“「]([^”」\n]{1,150})[”」]/u.exec(line)?.[1];

function dayAnchors(line) {
  const clauses=line.replace(/“[^”]*”|「[^」]*」|"[^"]*"/gu,'').split(/[，,。；;！!]/u);
  const markers=[/昨天|昨儿|昨日/u,/今天|今儿|今日/u];
  return markers.map((marker,i)=>{
    const clause=clauses.filter(c=>marker.test(c)&&!markers[1-i].test(c)).join(' ');
    // Character pairs also work for names that the dictionary splits into
    // single characters. Drop grammatical words before making the pairs.
    const concrete=clause.replace(/昨天|昨儿|昨日|今天|今儿|今日|咱们|我们|已经|轮到|才是|的是|[这那就才的了呀]|好了/gu,' ');
    return [...concrete.matchAll(/(?=([\p{L}\p{N}]{2}))/gu)].map(m=>m[1]);
  });
}

function datedEventRecall(request, line, originals, correctionSource) {
  const {dates,kind}=request;
  let witnesses=[],revision;
  if (kind==='correction') {
    const cue=topics(line),anchors=dayAnchors(line);
    for (const [i,date] of dates.entries()) {
      // Find one unambiguous, contemporary first-person report for each day.
      // A question, intention, quotation or later correction is not a witness.
      const candidates=originals.filter(o=>dayLabel(calendarDay(o.observedAt))===date &&
        !o.witnessIds && !/[？?“「"]|打算|准备|明天|改天|听说|昨天|前天|还没|没能|没有|如果|要是/u.test(o.quote) &&
        /了|完毕|完成|好了/u.test(o.quote) && overlap(cue,o.quote)>0 &&
        anchors[i].some(a=>!anchors[1-i].includes(a)&&o.quote.includes(a)));
      if (candidates.length===1) witnesses.push({...candidates[0],date});
    }
  } else {
    const cue=topics(line);
    const matches=originals.filter(o=>o.witnessIds && (correctionSource?o.sourceId===correctionSource:overlap(cue,o.quote)>0) &&
      datedRequest(o.quote,o.observedAt)?.dates.every((d,i)=>d===dates[i]));
    if(matches.length===1){
      revision=matches[0];
      // Resolve the captured IDs, never replace a missing source with a similar
      // later turn. A correction alone cannot stand in for either day's words.
      witnesses=dates.flatMap((date,i)=>{
        const hit=originals.find(o=>o.sourceId===revision.witnessIds[i]&&dayLabel(calendarDay(o.observedAt))===date);
        return hit?[{...hit,date}]:[];
      });
    }
  }
  const missing=dates.filter(date=>!witnesses.some(w=>w.date===date));
  // A readable correction attests the original links, even when their
  // contents cannot be read now. The cause of unavailability is not known.
  const unavailableDates=revision?missing:[];
  const items=[...witnesses,...(revision&&!missing.length?[revision]:[])].map(({witnessIds,...item})=>item);
  const previous=kind==='correction'&&!missing.length&&quotedMistake(line);
  const reply=(previous?'改的是“'+previous+'”这一处。\n':'')+witnesses.map(w=>w.date+'主人当时说：“'+w.quote+'”').join('\n')+
    (missing.length?'\n'+missing.join('、')+(revision?'的原出处这会儿暂时核对不了。':'这次还没找到可以核对的当日原话。'):'');
  return {family:'event',kind,items,dates,missing,unavailableDates,reply:reply.trim()};
}

// A mention of an object or a plan to photograph it is insufficient.
function witnessedPhoto(line) {
  const match = /^我(?:路过码头[，,])?看见你(?:收起相机前)?把这艘([^，。！？?\n]{1,40})拍完了[。！？!?.]/u.exec(line);
  return match?.[1].trim() || null;
}

function sameSubject(subject, witness) {
  return witness === subject || witness.replace(/^(?:红色|蓝色|白色|黄色|黑色|绿色)/u, '') === subject;
}

export async function datedPhotoRecall({line, at, list, read, correctionSource, request=datedRequest(line,at)}) {
  if (!request) return null;
  const [earliest, latest] = request.dates;
  const from = Date.parse(earliest + 'T00:00:00Z') - 8 * 3600000;
  const until = Date.parse(latest + 'T00:00:00Z') - 8 * 3600000 + dayMs;
  const pending = list(from, Math.min(until, at));
  const originals = [];
  if (pending.length <= 128) {
    for (const candidate of pending) {
      const original = await read(candidate);
      if (original) originals.push(original);
    }
  }
  if(request.family==='event')return datedEventRecall(request,line,originals,correctionSource);
  const corrections = originals.filter(original => {
    if (correctionSource && original.sourceId !== correctionSource) return false;
    const sourceRequest = photoDateRequest(original.quote, original.observedAt);
    return sourceRequest?.kind === 'correction' &&
      sourceRequest.dates.every((date, index) => date === request.dates[index]);
  });
  const correction = corrections.at(0);
  const subjects = request.subjects ?? (correction && photoDateRequest(correction.quote, correction.observedAt).subjects);
  const items = request.dates.map((date, index) => {
    const witnesses = originals.flatMap(original => {
      if (dayLabel(calendarDay(original.observedAt)) !== date) return [];
      const name = witnessedPhoto(original.quote);
      return name ? [{...original, name, date}] : [];
    });
    const names = new Set(witnesses.map(item => item.name));
    return subjects && names.size === 1 && sameSubject(subjects[index], witnesses[0].name)
      ? witnesses[0] : null;
  });
  const complete = items.every(Boolean);
  const description = complete ? items.map(item => item.date + '拍的是' + item.name).join('，') : '';
  const reply = !complete
    ? '我还拿不准这两天分别拍了什么，能核对的原话不够。'
    : request.kind === 'correction'
      ? '我改的是拍摄日期：把'+items[0].name+'那张从今天移回昨天，今天拍的是'+items[1].name+'。'+description+'。'
      : description + '。';
  return {kind: request.kind, reply, items: complete ? [...items, ...(correction ? [correction] : [])] : []};
}

export async function journalPhotoRevision({channel, sourceId, at, body}, recall, changes) {
  const revisions=await changes?.({journalSource:sourceId});
  for(const entry of revisions?.items??[]){
    const quote=entry.sources.at(-1)?.quote??'';
    const previous=quotedMistake(quote);
    if(previous&&body.includes(previous)&&entry.sources[1]?.channel===channel)
      return {original:previous,reply:entry.reply,sources:entry.sources};
  }
  const original = /(?:今天|当天)两艘船(?:都收进相机里|都拍完了|都拍下来了)/u.exec(body)?.[0];
  if (!original) return null;
  const result = await recall({channel, line: '前天和昨天分别拍了什么？', at: at + dayMs});
  if (result?.items.length !== 3 || result.items[1].sourceId !== sourceId) return null;
  return {original, reply: result.reply, sources: result.items};
}
