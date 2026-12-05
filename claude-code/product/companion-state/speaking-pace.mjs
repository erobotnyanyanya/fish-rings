// An unambiguous present choice needs no historical witness. Unrecognised
// wording keeps the ordinary dialogue review, so this list does not limit
// the language that the writer can use.
const now = /^(?:此刻|现在|这会儿|眼下)/u;
const wish = /^(?:还是|只是|只|就)?(?:希望|想要|愿意|想)/u;
const listen = /^(?:先|再)?听(?:听)?我(?:慢慢)?(?:(?:说|讲)(?:完|下去|一会儿|几句|两句|一句|一说|一讲)?|把(?:话|这段|这件事)(?:说|讲)完)$/u;
const speaking = /^(?:暂时|先|再|慢慢)?(?:自己(?:待(?:着)?|坐坐|想想|捋捋|静静)(?:一下|一会儿?|会儿)?|独处(?:一会儿?)?|安静(?:一会儿?|会儿)|(?:跟你|和你)(?:一起)?(?:商量|聊聊|想想)(?:一下)?|(?:讲|说)(?:完|几句|两句|下去)|把(?:话|这段|后半句)(?:说|讲)完|听听你的(?:意见|想法)|有人(?:先)?听|有人陪(?:着)?|不(?:聊|说)|晚点再(?:聊|说))$/u;
const undecided = /^(?:还是|还|有点)?(?:没想好|拿不准|难开口)$/u;
const holdAdvice = /^(?:先别|不用急着|不要急着|先不用|不用|别急着)(?:替我|帮我|给我)?(?:拿主意|出主意|想办法|提建议|给建议)$/u;

function isCurrentClause(clause, addressed) {
  const plain = clause.replace(/(?:好不好|好吗|好么|可以吗|吧|呢|呀|啊|吗)$/u, '');
  const voice = plain.replace(now, '').replace(/^我/u, '').replace(now, '');
  const personal = /^我/u.test(plain.replace(now, ''));
  const wishing = wish.test(voice) && personal;
  if (!addressed && !wishing && !(personal && (now.test(plain) || now.test(plain.slice(1))))) return false;
  if (undecided.test(voice)) return true;
  const action = voice.replace(wish, '');
  if (speaking.test(action)) return !action.includes('有人') || wishing;
  if (holdAdvice.test(action.replace(/^你/u, ''))) return true;
  // “有人愿意听我说” reports another person's willingness. A first-person
  // wish can mention a willing listener without making that claim.
  const request = wishing
    ? action.replace(/^(?:找|请|让)?(?:个人|有个人|有人|主人|你)?(?:能|愿意|可以)?/u, '')
    : action.replace(/^(?:请(?:你|主人)?|你)/u, '');
  if (addressed && /吗$/u.test(clause) && /^你/u.test(action)) {
    return listen.test(request.replace(/^(?:愿意|可以|能)/u, ''));
  }
  return listen.test(request);
}

export function presentSpeakingChoice(text, {addressed = true} = {}) {
  if (typeof text !== 'string' || /[“”「」『』"'‘’：:]/u.test(text)) return false;
  const clauses = text.trim().split(/[，,。.!！?？；;\n]+/u).map(part => part.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.every(part => isCurrentClause(part, addressed));
}

export function wantsExactWords(question) {
  const request = question.replace(/(?:不(?:需要|用|必)|别|无需)(?:再)?(?:背|念|引|复述|重复|照搬|照着|照|用|按)?(?:当时的)?(?:原话|原文|逐字(?:复述)?|一字不差)/gu, '');
  return /原话|原文|逐字|一字不差|原样|照(?:当时|那时)的话/u.test(request);
}

const otherSpeaker = /(?:你|主人)(?:当时|先|后来)?(?:先|跟我|提醒我)?(?:提|说|猜|问|答|补讲)|谁先|谁只答/u;
export function allowsMomentParaphrase(text, question) {
  return !wantsExactWords(question) && !/[“”「」『』"'‘’]/u.test(text) && !otherSpeaker.test(text) && !otherSpeaker.test(question);
}

function dayName(day) {
  return day === '前天' ? '2天前' : day;
}

// An exact quotation and date can be checked locally. For a paraphrase
// the ordinary fact review must also select the entire public source line.
export function matchesRecalledMoment(text, question, options, proof) {
  const words = text.trim();
  const askedDays = question.match(/昨天|前天|\d+天前/gu) ?? [];
  const eligible = options.filter(row => askedDays.every(day => dayName(day) === row.when));
  const quoted = /^(昨天|前天|\d+天前)我(?:说过|说的是|说)[：:]\s*[“「]([^”」]+)[”」][。！]?\s*(.*)$/su.exec(words);
  if (quoted) {
    return eligible.some(row => row.when === dayName(quoted[1]) && row.quote === quoted[2]) &&
      (!quoted[3] || presentSpeakingChoice(quoted[3]));
  }
  // Repeating her own words need not acquire a scripted “昨天我说过” prefix.
  if (!/谁先|谁只答|哪(?:一)?天|哪晚/u.test(question) &&
      eligible.some(row => words === row.quote || words === '当时' + row.quote)) return true;
  if (!allowsMomentParaphrase(words, question)) return false;
  if (presentSpeakingChoice(words)) return true;
  const row = Number.isInteger(proof?.ref) && options[proof.ref - 1];
  if (proof?.supported !== true || !eligible.includes(row) || proof.quote !== row.quote) return false;
  const worry = /担心|害怕|怕|生怕|万一|可能|也许|说不准|拿不准|恐怕|会不会|放心不下/u;
  if (/^我(?:当时|还|也|有点|最)?(?:担心|害怕|怕)/u.test(row.quote) &&
      !worry.test(words) && /果然|真的|确实|已经|成了事实/u.test(words)) return false;
  const dates = words.match(/昨天|前天|\d+天前/gu) ?? [];
  return dates.every(day => dayName(day) === row.when);
}
