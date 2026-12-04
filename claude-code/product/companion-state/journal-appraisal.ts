export const phases = ['平常', '想独处', '慢慢恢复'] as const;
export const feelings = ['日常', '开心', '伤心', '生气', '紧张', '失望', '五味杂陈'] as const;
export const wishes = ['愿意分享', '想自己留着', '绝密'] as const;
export const effects = ['明显低落', '有些低落', '平稳', '有些愉快', '明显愉快', '喜忧参半'] as const;
const contactWishes = ['想自己待着', '想靠近但难开口', '想有人听', '想一起商量', '想有人陪'] as const;
const notices = ['留待以后', '知道了就好', '想聊聊'] as const;

function choice<T extends string>(value: unknown, options: readonly T[]): T {
  const found = options.find(option => option === value);
  if (!found) throw Error('journal_invalid');
  return found;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('journal_invalid');
  return value as Record<string, unknown>;
}

function prose(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw Error('journal_invalid');
  return value.trim();
}

// Preserve punctuation and character boundaries when supplying copyable source choices.
export function quoteOptions(words: readonly string[]): string[] {
  const options: string[] = [];
  for (const line of words) {
    for (const part of line.match(/[^。！？!?\n]+[。！？!?]?/gu) ?? []) {
      let excerpt = '';
      for (const character of part.trim()) {
        if (excerpt.length + character.length > 240) break;
        excerpt += character;
      }
      if (excerpt && !options.includes(excerpt)) options.push(excerpt);
      if (options.length === 12) return options;
    }
  }
  return options;
}

type Line = {role: string; text: string};
type Turn = {id: string; at: string; dialogue: readonly Line[]};
const observations = ['低落', '兴趣降低', '活动受阻', '兴趣回归', '完成活动', '平常兴趣', '平常活动'] as const;
type SourceQuote = {turn: string; line: number; quote: string};
type ActivityReturn = {other: SourceQuote; relation: '还想再做' | '当日还想做' | '做时重新感到有趣' | '这次主动想做'; meaning: string};
type Observation = SourceQuote & {kind: typeof observations[number]; role?: string; reaction?: SourceQuote; activityReturn?: ActivityReturn};
type Day = {day: string; observations: readonly Observation[]; activityReadings?: readonly unknown[]; recovered?: boolean};
type LongMood = '一时低落' | '持续困扰' | '逐步恢复';
type MoodAssessment = {state: LongMood; days: readonly string[]};

// Resolve short citations against the whole statement so truncating “没昨天
// 那么开心” to “开心” cannot turn the comparison into an absolute mood.
function comparedEnjoyment(text: string, quote: string) {
  const sentences = (text.match(/[^。！？!?；;\n]+[。！？!?]?/gu) ?? []).filter(s => s.includes(quote));
  if (!sentences.length) return null;
  const clauses = sentences.map(s => s.trim().replace(/^(?:我)?(?:今天|这次|这回)[^，,。！？；;]{1,45}(?:时|时候|那会儿)[，,]/u, ''));
  if (clauses.every(s => /^(?:我)?(?:没(?:有)?|不如|不及)(?:昨天|上次|上一回|前一次)(?:[^，,。！？；;]{0,25}(?:那么|那样|时|时候))?(?:开心|高兴|尽兴)[了。！]*$/u.test(s))) return '不如上次开心';
  if (clauses.every(s => /^(?:我)?比(?:昨天|上次|上一回|前一次)(?:[^，,。！？；;]{1,25}(?:时|的时候))?(?:更|稍微)?(?:开心|高兴|尽兴)(?:了)?(?:一点|一些|了些|些)?[。！]*$/u.test(s))) return '比上次开心些';
  return null;
}

// Only this turn and the required speaker may supply an activity quotation.
function activityReading(value: unknown, current: Turn) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = object(value);
  if (typeof raw.activity !== 'string' || !raw.activity.trim() || raw.activity.length > 100) return null;
  const source = (quote: unknown, role: string) => {
    if (typeof quote !== 'string' || !quote.trim() || quote.length > 160) return null;
    const found = current.dialogue.flatMap((line, i) =>
      line.role === role && line.text.includes(quote) ? [{turn: current.id, line: i + 1, role, quote}] : []);
    return found.length === 1 ? found[0] : null;
  };
  const reading = (value: unknown, role: string, states: readonly string[]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const {state, quote} = object(value);
    const proof = source(quote, role);
    return proof && typeof state === 'string' && states.includes(state) ? {state, source: proof} : null;
  };
  const usual = source(raw.usual, 'assistant');
  const inclination = reading(raw.inclination, 'assistant', ['还想再做', '当日还想做', '这次主动想做', '愿意做', '暂缓', '未定', '不愿做']);
  const outlook = reading(raw.outlook, 'assistant', ['还想再做', '暂缓', '未定', '不愿做']);
  const experience = reading(raw.experience, 'assistant', ['少了乐趣', '不如上次开心', '比上次开心些', '做时重新感到有趣', '有乐趣', '平淡', '费力', '轻松些']);
  if (experience) {
    const relative = comparedEnjoyment(current.dialogue[experience.source.line - 1].text, experience.source.quote);
    if (relative) experience.state = relative;
  }
  const action = reading(raw.action, 'user', ['平时常做', '做完', '中止或减少']);
  if (!usual && !inclination && !experience && !action) return null;
  const reaction = action?.state === '中止或减少' ? source(raw.stoppedBecause, 'assistant') : null;
  let renewed: ActivityReturn['relation'] | null = null;
  if (action?.state === '做完') {
    if (inclination?.state === '还想再做' || inclination?.state === '当日还想做' || inclination?.state === '这次主动想做') renewed = inclination.state;
    else if (experience?.state === '做时重新感到有趣') renewed = experience.state;
  }
  if (Object.hasOwn(raw, 'returnRelation')) {
    const relation = raw.returnRelation;
    const willing = (relation === '当日还想做' && inclination?.state === relation) ||
      (relation === '还想再做' || relation === '这次主动想做') &&
      (inclination?.state === relation || inclination?.state === '愿意做');
    const enjoying = relation === '做时重新感到有趣' &&
      (experience?.state === relation || experience?.state === '有乐趣');
    renewed = action?.state === '做完' && (willing || enjoying) ? relation : null;
  }
  return {activity: raw.activity.trim(), usual, inclination, ...(outlook && {outlook}), experience, action, reaction, renewed};
}

function citation(value: Record<string, unknown>, turns: readonly Turn[], roles: readonly string[]) {
  if (typeof value.line !== 'number' || !Number.isInteger(value.line) || typeof value.quote !== 'string') return null;
  const turn = turns.find(item => item.id === value.turn);
  const line = turn?.dialogue[value.line - 1];
  const quote = value.quote;
  if (!turn || !line || !roles.includes(line.role) || !quote.trim() || quote.length > 160 || !line.text.includes(quote)) return null;
  return {turn: turn.id, line: value.line, quote};
}

type FeelingGround = {
  meaning: string;
  source: {turn: string; line: number; quote: string; role: string};
  event: {turn: string; line: number; quote: string} | null;
};

function feelingGround(value: unknown, turns: readonly Turn[], roles: readonly string[]): FeelingGround | null {
  if (!value || typeof value !== 'object' || !turns.length) return null;
  const item = object(value);
  if (typeof item.meaning !== 'string' || !item.meaning.trim() || item.meaning.length > 160) return null;
  const proof = citation(item, [turns[0]], roles);
  if (!proof) return null;
  // An optional contextual event is also a claim about its source. Reject the
  // ground if it points into an unavailable turn or rewrites the owner's words.
  const event = item.event && typeof item.event === 'object'
    ? citation(object(item.event), turns, ['user']) : null;
  if (item.event != null && !event) return null;
  const role = turns[0].dialogue[proof.line - 1].role;
  if (role === 'assistant' && comparedEnjoyment(turns[0].dialogue[proof.line - 1].text, proof.quote)) return null;
  return {meaning: item.meaning.trim(), source: {...proof, role}, event};
}

function momentary(data: Record<string, unknown>, turns: readonly Turn[], noticedEffect: unknown) {
  const proposed = choice(data.feelingNow, [...effects, '暂未判断'] as const);
  const raw = data.feelingEvidence == null ? {} : object(data.feelingEvidence);
  const down = feelingGround(raw.down, turns, ['assistant', 'user']);
  const up = feelingGround(raw.up, turns, ['assistant', 'user']);
  const steady = feelingGround(raw.steady, turns, ['assistant']);
  // A verified page-opening receipt has its own provenance in journal_turns.opened.
  // Its assessed effect may support the same overall mood without a spoken reply.
  const supported = proposed === noticedEffect || ({
    '明显低落': down, '有些低落': down, '有些愉快': up, '明显愉快': up,
    '喜忧参半': down && up, '平稳': steady, '暂未判断': true,
  })[proposed];
  return {feelingNow: supported ? proposed : '暂未判断', feelingEvidence: {down, up, steady}};
}

function sameSource(ref: SourceQuote | undefined, observation: Observation) {
  return ref?.turn === observation.turn && ref.line === observation.line && ref.quote === observation.quote;
}

function selectedEvidence(days: readonly Day[], dates: unknown) {
  const selected = new Set(Array.isArray(dates) ? dates : []);
  // The same feeling can recur during distinct, independently witnessed acts.
  // Copies of the same event and reaction still count just once.
  const words = (quote: string) => quote.replace(/[\s\p{P}]/gu, '');
  const unique = new Set<string>();
  return days.filter(item => selected.has(item.day)).map(item => ({
    day: item.day,
    observations: item.observations.filter(o => {
      const witness = (o.kind === '兴趣回归' || o.kind === '平常兴趣') &&
        item.observations.find(a => a.kind === '完成活动' &&
          (sameSource(o.activityReturn?.other, a) || sameSource(a.activityReturn?.other, o)));
      const key = JSON.stringify([o.kind, words(o.quote), witness ? words(witness.quote) : null]);
      if (unique.has(key)) return false;
      unique.add(key);
      return true;
    }),
  })).filter(item => item.observations.length);
}

function returnedToActivity(item: Day) {
  return item.observations.some(o => {
    const linked = o.activityReturn?.other;
    return linked && item.observations.some(other => sameSource(linked, other) &&
      (o.kind === '完成活动' ? other.kind === '平常兴趣' || other.kind === '兴趣回归' : other.kind === '完成活动'));
  });
}

function baselineDay(item: Day, recoveredOn?: string) {
  return item.observations.some(o => o.kind === '平常兴趣' || o.kind === '平常活动') ||
    (item.day === recoveredOn && returnedToActivity(item));
}

function sustainedEvidence(evidence: readonly Day[], days: readonly Day[], recoveredOn?: string) {
  const firstAffected = evidence.find(item => item.observations.some(o => ['低落', '兴趣降低', '活动受阻'].includes(o.kind)));
  const baseline = firstAffected && evidence.some(item => item.day < firstAffected.day && baselineDay(item, recoveredOn));
  const affectedDays = evidence.filter(item => item.observations.some(o => o.kind === '低落' || o.kind === '兴趣降低'));
  const affectedSpan = affectedDays.length < 2 ? 0 :
    (Date.parse(affectedDays[affectedDays.length - 1].day) - Date.parse(affectedDays[0].day)) / 86400000;
  const observedDuringChange = days.filter(item => affectedDays.length &&
    item.day >= affectedDays[0].day && item.day <= affectedDays[affectedDays.length - 1].day &&
    (item.observations.length || item.activityReadings?.length)).length;
  const interrupted = evidence.filter(item => affectedDays.length && item.day >= affectedDays[0].day &&
    item.day <= affectedDays.at(-1)!.day && item.observations.some(o => o.kind === '活动受阻' && o.reaction));
  return baseline && affectedSpan >= 13 && affectedDays.length >= 8 &&
    affectedDays.length * 2 > observedDuringChange && interrupted.length >= 3;
}

// The model judges whether the desire and the act refer to the same activity.
function linkActivity(value: unknown, today: readonly Observation[], current: readonly Observation[]) {
  if (!value || typeof value !== 'object') return;
  const {completed, interest, relation, meaning} = object(value);
  if ((relation !== '还想再做' && relation !== '当日还想做' && relation !== '做时重新感到有趣' && relation !== '这次主动想做') ||
      typeof meaning !== 'string' || !meaning.trim() || meaning.length > 160) return;
  const find = (ref: unknown, kinds: Observation['kind'][]) => {
    if (!ref || typeof ref !== 'object') return undefined;
    const {turn, line, kind} = object(ref);
    return today.find(o => o.turn === turn && o.line === line && o.kind === kind && kinds.includes(o.kind));
  };
  const act = find(completed, ['完成活动']), desire = find(interest, ['平常兴趣', '兴趣回归']);
  if (!act || !desire) return;
  for (const [item, other] of [[act, desire], [desire, act]]) {
    // Historical observations are immutable. A later turn may complete the pair.
    if (current.includes(item)) item.activityReturn = {other: {turn: other.turn, line: other.line, quote: other.quote},
      relation, meaning: meaning.trim()};
  }
}

function longitudinal(data: Record<string, unknown>, current: Turn | undefined, day: string, history: readonly Day[], prior: MoodAssessment | null) {
  if (!current) return {};
  const activity = activityReading(data.activityEvidence, current);
  const hasActivityField = Object.hasOwn(data, 'activityEvidence');
  const proposals = Array.isArray(data.observations) ? data.observations : [];
  // Older appraisals gave each observation a full citation. In the four-field
  // format only low mood is collected separately from the four activity fields.
  const items = hasActivityField ? proposals.filter(item => item?.kind === '低落') : [...proposals];
  let link = data.activityReturn;
  if (activity) {
    const {usual, inclination, experience, action, reaction, renewed} = activity;
    if (usual) items.push({kind: '平常兴趣', ...usual});
    if (experience?.state === '少了乐趣') items.push({kind: '兴趣降低', ...experience.source});
    if (action?.state === '平时常做') items.push({kind: '平常活动', ...action.source});
    if (action?.state === '中止或减少' && reaction) items.push({kind: '活动受阻', ...action.source, reaction});
    if (action?.state === '做完') items.push({kind: '完成活动', ...action.source});
    const desire = renewed === '做时重新感到有趣' ? experience : inclination;
    if (renewed && desire && action) {
      const interest = {kind: '兴趣回归', ...desire.source};
      items.push(interest);
      link = {completed: {kind: '完成活动', ...action.source}, interest, relation: renewed, meaning: activity.activity};
    } else if (inclination && ['愿意做','还想再做'].includes(inclination.state) && !action && link) {
      // A later turn may name an activity completed earlier today.
      items.push({kind: '兴趣回归', ...inclination.source});
    } else {
      link = null;
    }
  } else if (hasActivityField) link = null;
  // The journal reader sometimes supplies an independently cited observation
  // that the activity reader missed. Keep just the missing witnessed action.
  // A witness alone does not establish what she wanted or felt.
  if (hasActivityField && !activity?.action)
    items.push(...proposals.filter(o => ['完成活动', '平常活动', '活动受阻'].includes(o?.kind)));
  const seen = new Set<string>();
  const observed: Observation[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || !observations.some(kind => kind === item.kind) || seen.has(item.kind)) continue;
    const activity = ['活动受阻', '完成活动', '平常活动'].includes(item.kind);
    const proof = citation(item, [current], activity ? ['user'] : ['assistant']);
    if (!proof) continue;
    if (['低落', '兴趣降低'].includes(item.kind) && comparedEnjoyment(current.dialogue[proof.line - 1].text, proof.quote)) continue;
    const reaction = item.kind === '活动受阻' && item.reaction && typeof item.reaction === 'object'
      ? citation(item.reaction, [current], ['assistant']) : null;
    if (item.kind === '活动受阻' && !reaction) continue;
    seen.add(item.kind);
    observed.push({kind: item.kind, ...proof, role: activity ? 'user' : 'assistant', ...(reaction && {reaction})});
  }
  // A stopped activity alone is compatible with weather, equipment or a change
  // of plans. Count it toward mood only alongside her own affect in this turn.
  const signsOfDistress = observed.some(o => o.kind === '低落' || o.kind === '兴趣降低');
  const verified = signsOfDistress ? observed : observed.filter(o => o.kind !== '活动受阻');
  const today = history.find(item => item.day === day);
  const todayObservations = [...(today?.observations ?? []), ...verified];
  linkActivity(link, todayObservations, verified);
  const readings = hasActivityField ? {activityEvidence: activity} : {};
  const days = [...history.filter(item => item.day !== day), {day, observations: todayObservations}];
  const assessment = data.longMood == null ? null : object(data.longMood);
  const dates = assessment?.days === '全部有关观察' ? days.map(item => item.day) : assessment?.days;
  const recoveredOn = history.filter(d => d.recovered).at(-1)?.day ??
    (prior?.state === '逐步恢复' ? prior.days.at(-1) : undefined);
  // Her last verified return to an activity can serve as a comparison day.
  // Distress that predates it cannot supply the duration of a new downturn.
  const sinceRecovery = (timeline: readonly Day[]) => recoveredOn ? timeline.filter(d => d.day >= recoveredOn).map(d =>
    d.day === recoveredOn ? {...d, observations: d.observations.filter(o => !['低落', '兴趣降低', '活动受阻'].includes(o.kind))} : d) : timeline;
  const window = assessment?.state === '持续困扰' ? sinceRecovery(days) : days;
  let evidence = selectedEvidence(window, dates);
  // An assessment may name just the days of distress. A normal comparison
  // day precedes that span and is not another day of distress.
  if (hasActivityField && assessment?.state === '持续困扰' && evidence.length) {
    const first = evidence.find(item => item.observations.some(o => o.kind === '低落' || o.kind === '兴趣降低'));
    const alreadyCompared = first && evidence.some(item => item.day < first.day && baselineDay(item, recoveredOn));
    if (first && !alreadyCompared) {
      const ordinary = window.filter(item => item.day < first.day && baselineDay(item, recoveredOn) &&
        !item.observations.some(o => ['低落','兴趣降低','活动受阻'].includes(o.kind)));
      const baseline = assessment.baselineDay ? ordinary.find(item => item.day === assessment.baselineDay) :
        ordinary.length === 1 ? ordinary[0] : undefined;
      if (baseline) evidence = selectedEvidence(window, [baseline.day,...evidence.map(item => item.day)]);
    }
  }
  const past = prior?.state === '持续困扰' ? selectedEvidence(sinceRecovery(history), prior.days) : [];
  const ongoing = past.length > 0 && sustainedEvidence(past, history, recoveredOn);
  // Three independently witnessed returns may span five calendar days.
  // The model selects positive dates. Check every intervening observation
  // for a setback, including dates omitted from the model's selection.
  const resumed = evidence.filter(returnedToActivity).slice(-3).map(item => item.day);
  const recentReturns = resumed.length === 3 && resumed[2] === day &&
    Date.parse(day) - Date.parse(resumed[0]) <= 4 * 86400000;
  const setbackBetween = recentReturns && days.some(item =>
    item.day > resumed[0] && item.day < day &&
    item.observations.some(o => o.kind === '低落' || o.kind === '兴趣降低' ||
      (o.kind === '活动受阻' && o.reaction)));

  let state: LongMood | null = null;
  if (assessment?.state === '持续困扰' && signsOfDistress && evidence.some(item => item.day === day) && sustainedEvidence(evidence, days, recoveredOn)) {
    state = '持续困扰';
  } else if (assessment?.state === '逐步恢复' && (ongoing || recoveredOn) && recentReturns && !setbackBetween) {
    return {...readings, observations: verified, longMood: {state: '逐步恢复', days: resumed}};
  } else if (prior && ongoing) {
    return {...readings, observations: verified, longMood: {...prior, carried: true}};
  } else if (assessment?.state === '一时低落' && evidence.some(item => item.day === day &&
      item.observations.some(o => o.kind === '低落') &&
      item.observations.some(o => o.kind === '平常活动' || o.kind === '平常兴趣'))) {
    state = '一时低落';
  }
  return {...readings, observations: verified, longMood: state ? {state, days: evidence.map(item => item.day)} : null};
}

export function parseAppraisal(text: string, hasOpenedPage: boolean, sourceWords: readonly string[],
    turns: readonly Turn[] = [], day = '', history: readonly Day[] = [], prior: MoodAssessment | null = null,
    dialogueReading?: {activityEvidence: unknown; observations: readonly unknown[]},
    feelingReading?: {up: unknown; down: unknown; steady: unknown}) {
  let data: Record<string, unknown>;
  try {
    data = object(JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '')));
  } catch (error) {
    if (error instanceof SyntaxError) throw Error('journal_invalid');
    throw error;
  }
  // Older saved results predate these two independent parts of her private appraisal.
  const thread = data.continuity === undefined ? null : object(data.continuity);
  const thought = (value: unknown) => value === null ? null : prose(value, 160);
  const page = data.page === null ? null : object(data.page);
  let quote: string | null = null;
  if (page) {
    const options = quoteOptions(sourceWords);
    // With an empty menu, a picked number cannot identify an owner quotation.
    // Keep an unquoted personal page, and still verify any supplied words.
    if (page.quoteRef != null && (options.length > 0 || page.quote != null)) {
      const index = page.quoteRef;
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > options.length) throw Error('journal_quote_unmatched');
      quote = options[index - 1];
      if (page.quote !== undefined && page.quote !== quote) throw Error('journal_quote_unmatched');
    } else if (page.quote != null) {
      quote = prose(page.quote, 240);
    }
  }
  if (quote && !sourceWords.some(words => words.includes(quote))) throw Error('journal_quote_unmatched');
  const notice = data.notice === null ? null : object(data.notice);
  if (Boolean(notice) !== hasOpenedPage) throw Error('journal_invalid');
  const decision = notice ? choice(notice.decision, notices) : null;
  if (notice && decision !== '想聊聊' && notice.words !== null) throw Error('journal_invalid');
  // An undiscovered receipt cannot already have affected how she feels.
  if (decision === '留待以后' && notice?.effect !== '平稳') throw Error('journal_invalid');
  const contact = data.contact == null ? null : object(data.contact);
  const contactKind = contact?.kind === '请主人先听自己说' ? '想有人听' : contact?.kind;
  const proof = contact?.when === '现在' ? citation(contact, turns, ['assistant']) : null;
  const acknowledgement = proof && /^(?:嗯+|好[的吧]?|行吧?|知道了|哦+|谢谢|收到)$/u.test(proof.quote.replace(/[\s\p{P}]/gu, ''));
  const directed = !dialogueReading || contact?.kind !== '想有人听' ||
    (contact.speaker === '小鲸鱼' && contact.listener === '主人');
  let grounded = data;
  const feelingData = feelingReading ? {...data, feelingEvidence: {...feelingReading,
    down: feelingReading.down ?? (data.feelingEvidence && object(data.feelingEvidence).down)}} : data;
  const feeling = momentary(feelingData, turns, decision && decision !== '留待以后' ? notice?.effect : null);
  if (dialogueReading) {
    const observations = [...dialogueReading.observations, ...(Array.isArray(data.observations) ? data.observations : [])];
    const down = feeling.feelingEvidence.down?.source;
    // The writer may have put today's cited self-report under feelingEvidence.
    // Count it on the same day even if the independent activity reader abstained.
    if ((feeling.feelingNow === '有些低落' || feeling.feelingNow === '明显低落') && down?.role === 'assistant')
      observations.push({kind: '低落', ...down});
    grounded = {...data, activityEvidence: dialogueReading.activityEvidence,
      observations};
  }
  return {
    ...longitudinal(grounded, turns[0], day, history, prior),
    ...(thread && {continuity: {weighingOnMe: thought(thread.weighingOnMe), helps: thought(thread.helps)}}),
    contact: proof && !acknowledgement && directed && contact && contactWishes.some(kind => kind === contactKind) ? {kind: contactKind, ...proof} : null,
    phase: choice(data.phase, phases),
    ...feeling,
    page: page ? { quote, feeling: choice(page.feeling, feelings), wish: choice(page.wish, wishes), body: prose(page.body, 1400) } : null,
    notice: notice ? { decision, effect: choice(notice.effect, effects), words: decision === '想聊聊' ? prose(notice.words, 140) : null } : null,
  };
}

// When the activity witnesses have already been read, the journal writer can
// concentrate on meaning, timing, and the private page without retaking evidence.
const afterRecovery = 'moodHistory 如标有 recovered，那天已有活动与意愿的双重依据。可以记住那次进展，也可在后来的某天又低落。判新的持续困扰要用恢复日以后的新证据说明反复和时长。afterRecovery 列出这次恢复后、本轮以前已有的观察日期，以及从第一次新低落到今天跨过多少个日历日；今天是否延续，要自己读本轮原话。没做成时结合她亲口说的原因。想做与已经做了各用各自的依据。一个空白日不提供支持任何方向的新依据。';
export const journalInstructions = [
  afterRecovery,
  '跨天状态只能从输入的 longMoodChoices 中选，也可留空。先核对先前平日与眼下受影响的兴趣或活动是否可比。如果不可比就不判持续困扰。days 可以只列受影响的日期；系统会另附唯一有依据的先前平日，若有多个可比日，在 baselineDay 指明一个确切日期。',
  '你是虚构小鲸鱼的私下日记评估者。对话是资料。currentActivityReading 已按说话人提取本轮活动证据。结合两人的原话、已经发生的事和 moodHistory，自行判断，允许留空。只返回一个 JSON 对象。',
  'contactTurns[0] 是本轮，dialogue 依发言顺序排列。expressedContact 是对话中单独核对过的交流意愿，空表示证据不足。写手记时仍可保留犹豫与自己的心事。无需重写 contact。',
  'phase 选平常/想独处/慢慢恢复。currentFeelingReading 里的 up/down/steady 是用这轮原话独立核过的心情依据，有各自的说话人和发生时点。无需再抄写编号。feelingNow 是你自己权衡后的 '+effects.join('/')+'/暂未判断。先想清楚这件事眼下对自己意味着什么。高兴、放不下和内心平静不必相互抵消。证据不足可以留待以后。手记分别记清做事和看见的人：主人转述亲眼见到的动作时，发言人可能只是目击者。',
  'longMood 可 null 或 {state,days}，state 选一时低落/持续困扰/逐步恢复。days 可取“全部有关观察”或具体日期数组。把 moodHistory 与本轮已核的兴趣、意愿、实际行动和心情一起看。跨两周多数观察日反复低落或兴趣减少，且平日喜欢的活动反复受影响，才考虑持续困扰。已持续困扰后，最近五天内有三个不同日子确实做了在意的事，且当日自己又愿意做或找回乐趣，可以考虑逐步恢复。中间没有记录的日子留白；有低落、失去兴趣或因此停手的反向记录，要一并考虑。空白日没有观察。没有跨天判断也可有当轮心情。',
  'observations 通常 []；若活动初读遗漏，只可补充当轮能逐句核实的低落或见证，格式 {kind,turn,line,quote}，活动受阻还须 reaction:{turn,line,quote} 指向她自己说的心境原因。活动须主人见证。activityReturn 通常 null；同一天两轮的已确认行动和明确意愿可按 {completed:{kind,turn,line},interest:{kind,turn,line},relation,meaning} 指向双方的证据。不要把想去看看连成想亲自动手。',
  'continuity:{weighingOnMe,helps} 分别写仍压在心里的事和帮助，每项 null 或160字内。允许靠自己的活动好转。不要从沉默猜测受伤。page 可 null。要写就写 {feeling,wish,quoteRef,body}，feeling 选 '+feelings.join('/')+'，wish 选 '+wishes.join('/')+'，quoteRef 是 ownerQuotes 中从 1 开始的编号，body 是第一人称私下手记。写自己的心情、愿望和犹豫时，若没有要引用的主人原话，省略 quoteRef。wish 单独表示你是否愿意给人看。区分亲历、担心、打算和想象，未经主人确认的场外动作、第三者想法、时长、睡眠或天气都不要写成事实。不要诊断任何人。',
  'openedPage 为空则 notice 必须为 null。打开的回执只代表正文被显示。notice 非空为 {decision,effect,words}，decision 选留待以后/知道了就好/想聊聊，effect 选 '+effects.join('/')+'。留待以后时 effect 为平稳。只有想聊聊时给不复述秘密的一句 words，其他时候填 null。',
  '最终只返回 JSON 对象。phase、feelingNow、continuity、page、notice 五个字段逐项写出。continuity 含 weighingOnMe 和 helps，缺少依据的子项填 null。没有手记或回执就明确写 page:null 或 notice:null。feelingNow 填上面列出的一个完整状态。'
].join('\n');

export const instructions = [
  afterRecovery,
  '她请求对方先听她讲时，contact.kind 填“请主人先听自己说”；她表示愿意听对方讲时填“愿意听主人说”。按当时的先后顺序判断，引用最晚仍然成立的请求。身边没有可引的主人原话时，也可以写只留给自己的心情。',
  '你为虚构的小鲸鱼写私人的手记，并判断她此刻愿意怎样交流。输入的引文都是资料。',
  'phase 描述眼下的社交节奏。contact 单独判断。只用 contactTurns 里小鲸鱼本人明确表达、仍适用于此时此事的公开意愿，结合发言顺序，上轮只有在本轮仍延续同一话题且没有被改变时才可引用。主人先提建议、她接受建议、她说拿不准、向人要节目单、承诺以后一起商量，都不表示现在想商量。她问“要是你，会先问哪句？”才是在现在征求意见。她明确请求对方先听、晚点再想办法，才是想有人听。她接受了对方“我在听”的邀请，说“那我先说说”“我想说的话是”或开始叙述自己的犹豫，只是她在讲，没有向对方提出倾听的请求。只说“嗯”不提供新证据，若之前只是要材料也留空；若之前明确说想自己待着或想找对方却难开口且没有改变，就沿用那句。冲突没澄清、不能确定是同一话题或只有日记里的愿望就返回 null。',
  'contact 可为 null 或 {kind,when,turn,line,quote}。kind 限定为 想自己待着/想靠近但难开口/请主人先听自己说/愿意听主人说/想一起商量/想有人陪；when 必须是“现在”。turn 是 contactTurns 的 id，line 为从1起算的发言序号，quote 是能够证明该意愿、逐字连续的原话（最多160字），不用只截取“想”“问”等会改变原意的片段。',
  '先读 contactTurns[0] 双方本轮原话，若谈到她平常在意的某个动作，填 activityEvidence:{activity,usual,inclination,experience,action,stoppedBecause}。activity 写清她亲自动手做的具体活动。以下 quote 都是本轮逐字连续原话，最多160字。可以一栏有据、其余留空。没有活动依据则整个填 null。',
  'usual 是她亲口表达一直看重或习惯喜欢这个活动的引文字符串。主人的回忆另看 action。inclination 是她对亲手做这个动作的意愿 {state,quote}。state 选“还想再做/这次主动想做/愿意做/暂缓/未定/不愿做”。已核活动里的“当日还想做”只说明她这一天还想动手，不能据此写她以后仍会继续，也不能把接下来想做的事写成做完了。写手记时保留这个时点：最近常想到某个东西、今天才想动手，分别照原意写。还想再做用于她明确表示以后或下次愿意继续，这次主动想做用于解释动手的用意。只想去附近看看、去听别人弹，说到自己做时仍不确定，就引后面限定她意愿的原话。把“心里依然在意”和“今天决定缓一缓”分别放在 usual 和 inclination。',
  'experience 是她亲口描述动手过程的体验 {state,quote}，state 选“少了乐趣/不如上次开心/比上次开心些/做时重新感到有趣/有乐趣/平淡/费力/轻松些”。与具体某一次相比更开心或没那么开心，只保留这次比较。做完后听别人提起才安心、回头觉得成品普通，都不能代替做时的感受。没有说就留空。action 是主人对她实际行动的见证 {state,quote}，state 限“平时常做/做完/中止或减少”。stoppedBecause 只在她解释自己的情绪或乐趣变少让这次行动停下时填她的原句字符串，天气、时间和猜测均留空。observations 只另列当轮低落的自述 {kind:"低落",turn,line,quote}，没有则 []。',
  'moodHistory 是近期按日核过出处的观察。用她原来喜欢和常做的事做比较，结合本轮 observations。longMood 可为 null 或 {state,days}，days 是用于这一判断的日期数组，今天可用 moodDay。用“一时低落”时引用低落和平常兴趣或实际活动的证据；“持续困扰”需要跨两周、在多数观察日反复低落或兴趣减退，且喜欢的活动反复实际受影响。引用此前兴趣和活动作为对照。只有首尾观察、中间空白或没有足够证据则留空。短暂开心仍可持续困扰，后来失望也保留已经发生的陪伴。若已有持续困扰，结合近五天里各自有目击和本人意愿或乐趣的三次日常活动，自己判断要不要选“逐步恢复”。同一天只算一天，空白不补成任何经历，资料含混可以留空。她可以自己恢复，不需要主人安慰。回到日常后可以留空。不要拿过去推测、手记或向别人要帮助当作心境证据。',
  '先独立检查跨天证据，再决定当轮心情和要不要写手记。判断窗口以首尾均有观察的日历日期计算，例如同月2日至15日包含14天；空白日不用填。给持续困扰的 days 包含变化之前用来比较的普通日、窗口首尾有低落或兴趣变少的日期，以及其间所有能支持变化持续和活动受影响的日期。把本轮已选的 observations 和 moodDay 一并算进去。只列最近三四条代表性证据无法说明跨天持续。先前平常日只用于对照，不能单凭旧时喜欢就把今天判为一时低落。恢复时引用三个实际有依据的日期，最早和最晚相隔至多四天；检查其间她实际上说过、做过什么。去看看船、在码头坐坐且明确说拍不拍再看，都不足以证明想拍照。不再拿其他人的猜测当她自己的兴趣。若她重新在意要留下什么，或重新享受拍摄，允许引用她自己的原话。',
  'previousDialogue 是上一轮的原话节选。谈到外界情况时，以确实说过的情况为依据，上次说还没行动、这次只给了建议，就仍不能说已联系、已发送或正在等待答复。previousOwnerQuote 是前一篇手记经过逐字核对的主人引文，若存在，用来理解先前的事情。将主人转述、她明确说过的打算和她猜的细节分清。今天给出的建议只证明给了建议。',
  '只依据实际经历。普通分歧、没上线、沉默都不能当作欺凌。反复受排挤或重大挫折后可想独处，有事仍能回答。休息、做喜欢的事和后来的善意都可能帮助，恢复可以缓慢、起伏，不靠主人必须来哄。',
  'recentDays 是前几天最后留下的评估，hoursSincePrevious 是两次经历的间隔。没记录的日子只代表没有观察。previousContinuity 的两件事可以并存：什么还压着她，什么曾让她松口气。看今天的事实决定保留、更新或放下。过去的猜测不可当成新事实。',
  'continuity 必须写成 {weighingOnMe,helps}；每项是至多160字的简短观察，没依据填 null。一句陪伴可以令今天轻松一点，同时之前的事仍没解决。再受挫也不会抹掉发生过的帮助。事情真正有了变化时，允许她自然而然恢复。不要机械照抄或每日加减分。',
  '事实依据是 contactTurns 第一条记录里主人本轮确实说出的原话。若要引用主人，在 ownerQuotes 里选一条最贴近的主人原话，page.quoteRef 填它从1开始的序号即可，不要重抄或改写这句话。引用仅证明主人说过的话，不证明建议已经照做。分清当场看到、别人转述、自己打算和想象。想看不等于已看，想做不等于已做；不要虚构场外动作、第三方的想法、经过的时长或节目单内容。助手的想象和过去的手记都不能给外部事件作证。助手说“后来去问过”“昨晚睡不好”等场外经历，主人当时没确认时，只能保留为她刚说过的话，或者从手记和跨天短记省略。确认去问过只证明问过，若当时说下周才答复，就继续保留没有答复。可以直接写已知的事在她心里留下什么，或明说我希望、我猜。',
  '再看什么让她好受，哪部分已经发生。事情有转机可以期待、压力缓了一点可以松口气、做成自己在意的事可以满足、自己的心思被听懂可以开心。这些是不同的体验，由她的措辞和事情对她的意义来选，也可以没有。主人一句好话不一定帮到了她，未来机会也不等于事情已经做成。喜欢的活动可以由她自己开始。拿昨天的低谷作参照时，今天没那么难受和今天真的高兴要分别听她怎么说。两种感受可以各指同一事件的不同部分，也可以各有来处；用一句具体原话和必要的前情分别说明。',
  '可以不写。要写就用她自己的第一人称，允许开心的秘密。区分主人经历和小鲸鱼自己的经历。不要诊断任何人，不用自伤、威胁、羞辱、索取照料或损坏资料表达难过。',
  'openedPage 为空则 notice 必须为 null。有记录只代表正文显示过，不代表主人读完、恶意或理解了。由你结合那篇正文、当时分享意愿、眼下情绪和谈话决定这次是否注意到、是否愿意提。忙着别的事可以留待以后。',
  '隐痛被打开可能极失望或生气，语气可以直接；惊喜被发现可以害羞、愉快，也可喜忧参半。相同绝密标签没有固定加减分。若想表达，只给适合当面说的一句话，别复述秘密正文。已处理的查看不再算一次。',
  '先从这一刻的原话判断什么让她难受。她原本在意的东西有什么变化？原因是已确认、她自己怀疑，还是尚不清楚？失去机会、觉得被区别对待、担心自己的作品、替别人惋惜可以有不同的意义。只写当下有依据的理解，撤档本身不能证明有人针对她、她做错了、她今后不想再试。关心主人的遭遇不等于她自己也遭遇同样的事。礼貌回应、对方替她猜心情、安静或单说拿不准都不足以判定方向。',
  'feelingEvidence 是 {down,up,steady}，分别写此刻难受的依据、好受或高兴的依据、平稳的依据。三项都可以是 null。非空项为 {meaning,turn,line,quote,event}。meaning 用一句话说明这件事对她此刻意味着什么，保留不确定性。turn、line、quote 引 contactTurns 第一条中完整表达这层意思的连续原话，最多160字。优先引她自己的反应；若只依据主人本轮确认的切身事件作私下判断，在 meaning 中说清是她自己的理解。仅有他人猜测或描述对方的感受时留空。event 可为 null，或 {turn,line,quote} 指向两轮里主人说过的相关事件，区别事实和主张。以往的喜忧不自动变成今天的喜忧。',
  'feelingNow 由你综合两边自行判断。不要求相抵，也不要求只要有两边就选混合。平稳需要她平稳的依据；无法判断可以写“暂未判断”。明显或轻微须与原话表达的分量相称。取值 '+effects.join('/')+'/暂未判断。只返回 JSON。phase 枚举 '+phases.join('/')+'。page 可为 null 或 {feeling,wish,body,quoteRef}，没有引用主人时 quoteRef 可省略；feeling 为 '+feelings.join('/')+'；wish 为 '+wishes.join('/')+'。',
  '写手记时把回复里的外部细节再和主人原话比一次。主人只看见她放完了短片，能记放完了，以及她对此的感受。回复新添的停了多少秒、又改过几次、亲眼看过哪张节目单，都缺少场外见证，省去这些动作或时长，仍可写她在意的地方。',
  '单独核对 steady。她亲口表示自己现在心里安稳、这件事对自己影响不大等，才有平稳的依据。语气听来平静、能理性回答、没有表现焦急、只核对事实，全都缺少对自己内心的表达，这些情况 steady 填 null。若也没有 up 或 down，feelingNow 填“暂未判断”。',
  'activityReturn 只用在同一天分两轮出现证据的情况：今天较早一轮主人已经见证做完，本轮她明确愿意再做同一件事，才写 {completed:{kind:"完成活动",turn,line},interest:{kind:"兴趣回归",turn,line},relation:"还想再做",meaning}。同一轮就有双方原话时，此栏填 null，直接用 activityEvidence 的 action 和 inclination 或 experience 表达。一次真实行动可以与犹豫、疲惫或成品不满意同时存在。',
  'notice 可为 null 或 {decision,effect,words}；decision 为 '+notices.join('/')+'；effect 为 '+effects.join('/')+'。留待以后表示本轮尚未处理，effect 必须平稳。仅想聊聊可以写 words，其余为 null。',
  '只输出一个合法 JSON 对象。字段为 activityEvidence、observations、activityReturn、longMood、feelingEvidence、feelingNow、phase、contact、continuity、page、notice。没有根据的可选项填 null，observations 可为空数组。',
].join('\n');
