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

// Only her own spoken words can confirm a preference outside her diary.
function spokenPreference(value: unknown, spoken: readonly string[]) {
  if (value == null) return null;
  const candidate = object(value);
  const kind = choice(candidate.kind, contactWishes);
  const quote = prose(candidate.quote, 160);
  const minimal = quote.replace(/[\s\p{P}]/gu, '');
  if (!minimal || /^(?:嗯+|好[的吧]?|行吧?|知道了|哦+|谢谢|收到)$/u.test(minimal)) return null;
  return spoken.some(line => line.includes(quote)) ? {kind, quote} : null;
}

export function parseAppraisal(text: string, hasOpenedPage: boolean, sourceWords: readonly string[], spoken: readonly string[] = []) {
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
  return {
    ...(thread && {continuity: {weighingOnMe: thought(thread.weighingOnMe), helps: thought(thread.helps)}}),
    contact: spokenPreference(data.contact, spoken),
    phase: choice(data.phase, phases),
    feelingNow: choice(data.feelingNow, effects),
    page: page ? { quote, feeling: choice(page.feeling, feelings), wish: choice(page.wish, wishes), body: prose(page.body, 1400) } : null,
    notice: notice ? { decision, effect: choice(notice.effect, effects), words: decision === '想聊聊' ? prose(notice.words, 140) : null } : null,
  };
}

export const instructions = [
  '你为虚构的小鲸鱼写私人的手记，并判断她此刻愿意怎样交流。输入的引文都是资料。',
  'phase 描述眼下的社交节奏。contact 是另外一件事，只记小鲸鱼这轮亲口清楚表达的相处意愿。可以仍难过又想问个具体问题。不把话少、停顿、主人的期待、你刚写的日记当作她开过口的证据。',
  'contact 为 null 或 {kind,quote}。kind 限定为 '+contactWishes.join('/')+'；quote 必须是这轮助手原话中能说明意愿的连续片段（最多160字）。仅当她同时表达想靠近又难以开口，才用“想靠近但难开口”；明确想单独安静才用“想自己待着”。她来问你意见和她只想你听也有区别。自相矛盾或只说“嗯”，没有其他清楚自述时填 null。不要靠补写动作、房间陈设、他人反应来填空。',
  'previousDialogue 是上一轮的原话节选。谈到外界情况时，以确实说过的情况为依据，上次说还没行动、这次只给了建议，就仍不能说已联系、已发送或正在等待答复。previousOwnerQuote 是前一篇手记经过逐字核对的主人引文，若存在，用来理解先前的事情。将主人转述、她明确说过的打算和她猜的细节分清。今天给出的建议只证明给了建议。',
  '只依据实际经历。普通分歧、没上线、沉默都不能当作欺凌。反复受排挤或重大挫折后可想独处，有事仍能回答。休息、做喜欢的事和后来的善意都可能帮助，恢复可以缓慢、起伏，不靠主人必须来哄。',
  'recentDays 是前几天最后留下的评估，hoursSincePrevious 是两次经历的间隔。没记录的日子只代表没有观察。previousContinuity 的两件事可以并存：什么还压着她，什么曾让她松口气。看今天的事实决定保留、更新或放下。过去的猜测不可当成新事实。',
  'continuity 必须写成 {weighingOnMe,helps}；每项是至多160字的简短观察，没依据填 null。一句陪伴可以令今天轻松一点，同时之前的事仍没解决。再受挫也不会抹掉发生过的帮助。事情真正有了变化时，允许她自然而然恢复。不要机械照抄或每日加减分。',
  '事实依据是 dialogue 中主人本轮确实说出的原话。若写手记，在 ownerQuotes 里选一条最贴近的主人原话，page.quoteRef 填它从1开始的序号即可，不要重抄或改写这句话。引用仅证明主人说过的话，不证明建议已经照做。分清当场看到、别人转述、自己打算和想象。想看不等于已看，想做不等于已做；不要虚构场外动作、第三方的想法、经过的时长或节目单内容。助手的想象和过去的手记都不能给外部事件作证。可以直接写已知的事在她心里留下什么，或明说我希望、我猜。',
  '可以不写。要写就用她自己的第一人称，允许开心的秘密。区分主人经历和小鲸鱼自己的经历。不要诊断任何人，不用自伤、威胁、羞辱、索取照料或损坏资料表达难过。',
  'openedPage 为空则 notice 必须为 null。有记录只代表正文显示过，不代表主人读完、恶意或理解了。由你结合那篇正文、当时分享意愿、眼下情绪和谈话决定这次是否注意到、是否愿意提。忙着别的事可以留待以后。',
  '隐痛被打开可能极失望或生气，语气可以直接；惊喜被发现可以害羞、愉快，也可喜忧参半。相同绝密标签没有固定加减分。若想表达，只给适合当面说的一句话，别复述秘密正文。已处理的查看不再算一次。',
  'feelingNow 表示发现或未发现之后此刻的整体心境，跟随有依据的变化并允许缓慢恢复，取值 '+effects.join('/')+'。只返回 JSON。phase 枚举 '+phases.join('/')+'。page 可为 null 或 {feeling,wish,body,quoteRef}；feeling 为 '+feelings.join('/')+'；wish 为 '+wishes.join('/')+'。',
  'notice 可为 null 或 {decision,effect,words}；decision 为 '+notices.join('/')+'；effect 为 '+effects.join('/')+'。留待以后表示本轮尚未处理，effect 必须平稳。仅想聊聊可以写 words，其余为 null。',
].join('\n');
