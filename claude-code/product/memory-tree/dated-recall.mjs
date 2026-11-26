import {calendarDay, dayLabel} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';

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

// A mention of an object or a plan to photograph it is insufficient.
function witnessedPhoto(line) {
  const match = /^我(?:路过码头[，,])?看见你(?:收起相机前)?把这艘([^，。！？?\n]{1,40})拍完了[。！？!?.]/u.exec(line);
  return match?.[1].trim() || null;
}

function sameSubject(subject, witness) {
  return witness === subject || witness.replace(/^(?:红色|蓝色|白色|黄色|黑色|绿色)/u, '') === subject;
}

export async function datedPhotoRecall({line, at, list, read, correctionSource}) {
  const request = photoDateRequest(line, at);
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

export async function journalPhotoRevision({channel, sourceId, at, body}, recall) {
  const original = /(?:今天|当天)两艘船(?:都收进相机里|都拍完了|都拍下来了)/u.exec(body)?.[0];
  if (!original) return null;
  const result = await recall({channel, line: '前天和昨天分别拍了什么？', at: at + dayMs});
  if (result?.items.length !== 3 || result.items[1].sourceId !== sourceId) return null;
  return {original, reply: result.reply, sources: result.items};
}
