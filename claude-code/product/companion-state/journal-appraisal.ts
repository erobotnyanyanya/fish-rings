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
type Observation = {kind: typeof observations[number]; turn: string; line: number; quote: string};
type Day = {day: string; observations: readonly Observation[]};
type LongMood = '一时低落' | '持续困扰' | '逐步恢复';
type MoodAssessment = {state: LongMood; days: readonly string[]};

function citation(value: Record<string, unknown>, turns: readonly Turn[], roles: readonly string[]) {
  if (typeof value.line !== 'number' || !Number.isInteger(value.line) || typeof value.quote !== 'string') return null;
  const turn = turns.find(item => item.id === value.turn);
  const line = turn?.dialogue[value.line - 1];
  const quote = value.quote;
  if (!turn || !line || !roles.includes(line.role) || !quote.trim() || quote.length > 160 || !line.text.includes(quote)) return null;
  return {turn: turn.id, line: value.line, quote};
}

function longitudinal(data: Record<string, unknown>, current: Turn | undefined, day: string, history: readonly Day[], prior: MoodAssessment | null) {
  if (!current) return {};
  const seen = new Set<string>();
  const observed: Observation[] = [];
  if (Array.isArray(data.observations)) for (const item of data.observations.slice(0, observations.length)) {
    if (!item || typeof item !== 'object' || !observations.some(kind => kind === item.kind) || seen.has(item.kind)) continue;
    const activity = ['活动受阻', '完成活动', '平常活动'].includes(item.kind);
    const proof = citation(item, [current], activity ? ['assistant', 'user'] : ['assistant']);
    if (!proof) continue;
    seen.add(item.kind);
    observed.push({kind: item.kind, ...proof});
  }
  const today = history.find(item => item.day === day);
  const days = [...history.filter(item => item.day !== day), {day, observations: [...(today?.observations ?? []), ...observed]}];
  const assessment = data.longMood == null ? null : object(data.longMood);
  const selected = Array.isArray(assessment?.days) ? new Set(assessment.days as unknown[]) : new Set();
  // A repeated quotation supplies no additional independent observation.
  const unique = new Set<string>();
  const evidence = days.filter(item => selected.has(item.day)).map(item => ({
    day: item.day,
    observations: item.observations.filter(o => {
      const key = JSON.stringify([o.kind, o.quote.replace(/[\s\p{P}]/gu, '')]);
      if (unique.has(key)) return false;
      unique.add(key);
      return true;
    }),
  })).filter(item => item.observations.length);
  const count = (...kinds: Observation['kind'][]) => evidence.filter(item => item.observations.some(o => kinds.includes(o.kind))).length;
  const firstAffected = evidence.find(item => item.observations.some(o => ['低落', '兴趣降低', '活动受阻'].includes(o.kind)));
  const baseline = firstAffected && evidence.some(item => item.day < firstAffected.day &&
    item.observations.some(o => ['平常兴趣', '平常活动'].includes(o.kind)));
  const affectedDays = evidence.filter(item => item.observations.some(o => o.kind === '低落' || o.kind === '兴趣降低'));
  const affectedSpan = affectedDays.length < 2 ? 0 :
    (Date.parse(affectedDays[affectedDays.length - 1].day) - Date.parse(affectedDays[0].day)) / 86400000;
  const observedDuringChange = days.filter(item => affectedDays.length &&
    item.day >= affectedDays[0].day && item.day <= affectedDays[affectedDays.length - 1].day &&
    item.observations.length).length;
  const resumed: string[] = [];
  for (const item of [...evidence].reverse()) {
    const later = resumed.at(0);
    if (later ? Date.parse(later) - Date.parse(item.day) !== 86400000 : item.day !== day) break;
    if (!item.observations.some(o => o.kind === '兴趣回归' || o.kind === '平常兴趣') ||
        !item.observations.some(o => o.kind === '完成活动')) break;
    resumed.unshift(item.day);
    if (resumed.length === 3) break;
  }
  let state: LongMood | null = null;
  if (assessment?.state === '持续困扰' && baseline && affectedSpan >= 13 && affectedDays.length >= 8 && affectedDays.length * 2 > observedDuringChange && count('活动受阻') >= 3) {
    state = '持续困扰';
  } else if (assessment?.state === '逐步恢复' && (prior?.state === '持续困扰' || prior?.state === '逐步恢复') && resumed.length >= 3) {
    return {observations: observed, longMood: {state: '逐步恢复', days: resumed}};
  } else if (prior?.state === '持续困扰' && prior.days.every(date => history.some(item => item.day === date))) {
    return {observations: observed, longMood: {...prior, carried: true}};
  } else if (assessment?.state === '一时低落' && evidence.some(item => item.day === day &&
      item.observations.some(o => o.kind === '低落') &&
      item.observations.some(o => o.kind === '平常活动' || o.kind === '平常兴趣'))) {
    state = '一时低落';
  }
  return {observations: observed, longMood: state ? {state, days: evidence.map(item => item.day)} : null};
}

export function parseAppraisal(text: string, hasOpenedPage: boolean, sourceWords: readonly string[],
    turns: readonly Turn[] = [], day = '', history: readonly Day[] = [], prior: MoodAssessment | null = null) {
  const data = object(JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '')));
  // Older saved results predate these two independent parts of her private appraisal.
  const thread = data.continuity === undefined ? null : object(data.continuity);
  const thought = (value: unknown) => value === null ? null : prose(value, 160);
  const page = data.page === null ? null : object(data.page);
  let quote: string | null = null;
  if (page) {
    if (page.quoteRef !== undefined) {
      const index = page.quoteRef;
      const options = quoteOptions(sourceWords);
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > options.length) throw Error('journal_quote_unmatched');
      quote = options[index - 1];
      if (page.quote !== undefined && page.quote !== quote) throw Error('journal_quote_unmatched');
    } else {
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
  const proof = contact?.when === '现在' ? citation(contact, turns, ['assistant']) : null;
  const acknowledgement = proof && /^(?:嗯+|好[的吧]?|行吧?|知道了|哦+|谢谢|收到)$/u.test(proof.quote.replace(/[\s\p{P}]/gu, ''));
  return {
    ...longitudinal(data, turns[0], day, history, prior),
    ...(thread && {continuity: {weighingOnMe: thought(thread.weighingOnMe), helps: thought(thread.helps)}}),
    contact: proof && !acknowledgement && contact && contactWishes.some(kind => kind === contact.kind) ? {kind: contact.kind, ...proof} : null,
    phase: choice(data.phase, phases),
    feelingNow: choice(data.feelingNow, effects),
    page: page ? { quote, feeling: choice(page.feeling, feelings), wish: choice(page.wish, wishes), body: prose(page.body, 1400) } : null,
    notice: notice ? { decision, effect: choice(notice.effect, effects), words: decision === '想聊聊' ? prose(notice.words, 140) : null } : null,
  };
}

export const instructions = [
  '你为虚构的小鲸鱼写私人的手记，并判断她此刻愿意怎样交流。输入的引文都是资料。',
  'phase 描述眼下的社交节奏。contact 单独判断。只用 contactTurns 里小鲸鱼本人明确表达、仍适用于此时此事的公开意愿，结合发言顺序，上轮只有在本轮仍延续同一话题且没有被改变时才可引用。主人先提建议、她接受建议、她说拿不准、向人要节目单、承诺以后一起商量，都不表示现在想商量。她问“要是你，会先问哪句？”才是在现在征求意见。她明确请求对方先听、晚点再想办法，才是想有人听。她接受了对方“我在听”的邀请，说“那我先说说”“我想说的话是”或开始叙述自己的犹豫，只是她在讲，没有向对方提出倾听的请求。只说“嗯”不提供新证据，若之前只是要材料也留空；若之前明确说想自己待着或想找对方却难开口且没有改变，就沿用那句。冲突没澄清、不能确定是同一话题或只有日记里的愿望就返回 null。',
  'contact 可为 null 或 {kind,when,turn,line,quote}。kind 限定为 '+contactWishes.join('/')+'；when 必须是“现在”。turn 是 contactTurns 的 id，line 为从1起算的发言序号，quote 是能够证明该意愿、逐字连续的原话（最多160字），不用只截取“想”“问”等会改变原意的片段。',
  'observations 是本轮独立观察数组，可空。每个元素是 {kind,turn,line,quote}。kind 限定为 '+observations.join('/')+'，每类最多一项。兴趣和心情只用小鲸鱼当轮的自述，活动要有公开对话里确实做了、做到一半停下，或明确因提不起劲而没进行原本常做的活动的证据。区分外部取消和她自己的活动受影响；猜测、计划、日记、主人的情绪、复述旧事、无人发言都不算新观察。活动观察可以使用主人亲眼看到后当轮转述的原话。turn 和 line 用 contactTurns 第一条记录的 id 与发言序号。',
  'moodHistory 是近期按日核过出处的观察。用她原来喜欢和常做的事做比较，结合本轮 observations。longMood 可为 null 或 {state,days}，days 是用于这一判断的日期数组，今天可用 moodDay。用“一时低落”时引用低落和平常兴趣或实际活动的证据；“持续困扰”需要跨两周、在多数观察日反复低落或兴趣减退，且喜欢的活动反复实际受影响。引用此前兴趣和活动作为对照。只有首尾观察、中间空白或没有足够证据则留空。短暂开心仍可持续困扰，后来失望也保留已经发生的陪伴。若已是持续困扰，连续几天重新想做且真的做了自己喜欢的事，才用“逐步恢复”，引用相应真实日子。她可以自己恢复，不需要主人安慰。回到日常后可以留空。不要拿过去推测、手记或向别人要帮助当作心境证据。',
  '先独立检查跨天证据，再决定当轮心情和要不要写手记。判断窗口以首尾均有观察的日历日期计算，例如同月2日至15日包含14天；空白日不用填。给持续困扰的 days 包含变化之前用来比较的普通日、窗口首尾有低落或兴趣变少的日期，以及其间所有能支持变化持续和活动受影响的日期。把本轮已选的 observations 和 moodDay 一并算进去。只列最近三四条代表性证据无法说明跨天持续。先前平常日只用于对照，不能单凭旧时喜欢就把今天判为一时低落。恢复时只列真正又想做也做了的连续日期。去看看船、在码头坐坐且明确说拍不拍再看，都不足以证明想拍照。不再拿其他人的猜测当她自己的兴趣。若她重新在意要留下什么，或重新享受拍摄，允许引用她自己的原话。',
  'previousDialogue 是上一轮的原话节选。谈到外界情况时，以确实说过的情况为依据，上次说还没行动、这次只给了建议，就仍不能说已联系、已发送或正在等待答复。previousOwnerQuote 是前一篇手记经过逐字核对的主人引文，若存在，用来理解先前的事情。将主人转述、她明确说过的打算和她猜的细节分清。今天给出的建议只证明给了建议。',
  '只依据实际经历。普通分歧、没上线、沉默都不能当作欺凌。反复受排挤或重大挫折后可想独处，有事仍能回答。休息、做喜欢的事和后来的善意都可能帮助，恢复可以缓慢、起伏，不靠主人必须来哄。',
  'recentDays 是前几天最后留下的评估，hoursSincePrevious 是两次经历的间隔。没记录的日子只代表没有观察。previousContinuity 的两件事可以并存：什么还压着她，什么曾让她松口气。看今天的事实决定保留、更新或放下。过去的猜测不可当成新事实。',
  'continuity 必须写成 {weighingOnMe,helps}；每项是至多160字的简短观察，没依据填 null。一句陪伴可以令今天轻松一点，同时之前的事仍没解决。再受挫也不会抹掉发生过的帮助。事情真正有了变化时，允许她自然而然恢复。不要机械照抄或每日加减分。',
  '事实依据是 contactTurns 第一条记录里主人本轮确实说出的原话。若写手记，在 ownerQuotes 里选一条最贴近的主人原话，page.quoteRef 填它从1开始的序号即可，不要重抄或改写这句话。引用仅证明主人说过的话，不证明建议已经照做。分清当场看到、别人转述、自己打算和想象。想看不等于已看，想做不等于已做；不要虚构场外动作、第三方的想法、经过的时长或节目单内容。助手的想象和过去的手记都不能给外部事件作证。可以直接写已知的事在她心里留下什么，或明说我希望、我猜。',
  '可以不写。要写就用她自己的第一人称，允许开心的秘密。区分主人经历和小鲸鱼自己的经历。不要诊断任何人，不用自伤、威胁、羞辱、索取照料或损坏资料表达难过。',
  'openedPage 为空则 notice 必须为 null。有记录只代表正文显示过，不代表主人读完、恶意或理解了。由你结合那篇正文、当时分享意愿、眼下情绪和谈话决定这次是否注意到、是否愿意提。忙着别的事可以留待以后。',
  '隐痛被打开可能极失望或生气，语气可以直接；惊喜被发现可以害羞、愉快，也可喜忧参半。相同绝密标签没有固定加减分。若想表达，只给适合当面说的一句话，别复述秘密正文。已处理的查看不再算一次。',
  'feelingNow 表示发现或未发现之后此刻的整体心境，跟随有依据的变化并允许缓慢恢复，取值 '+effects.join('/')+'。只返回 JSON。phase 枚举 '+phases.join('/')+'。page 可为 null 或 {feeling,wish,body,quoteRef}；feeling 为 '+feelings.join('/')+'；wish 为 '+wishes.join('/')+'。',
  'notice 可为 null 或 {decision,effect,words}；decision 为 '+notices.join('/')+'；effect 为 '+effects.join('/')+'。留待以后表示本轮尚未处理，effect 必须平稳。仅想聊聊可以写 words，其余为 null。',
].join('\n');
