import assert from 'node:assert/strict';
import test from 'node:test';
import {generatePublicReply} from './ordinary-reply.mjs';
import {prepareReplyContext} from './ordinary-memory.mjs';
import {reviewSpeech, speechReviewer} from '../../claude-code/product/companion-state/speech-evidence.mjs';
import {presentSpeakingChoice, matchesRecalledMoment, wantsExactWords} from '../../claude-code/product/companion-state/speaking-pace.mjs';

const message = (role, text) => ({role, content: [{type: 'text', text}]});
const dialogue = (role, text, when) => ({role, text, when});
const noReading = () => assert.fail('这句话无需历史见证');

test('宿主准备本轮消息时，普通接话可直接选聊法，暂缓和对方没说完时给对方留话头', async () => {
  for (const [action, fresh, explicit] of [
    ['respond', true, true], ['consider', true, true], ['defer', true, false],
    ['listen', true, false], ['respond', false, false]
  ]) {
    const surface = await prepareReplyContext({workspace: 'own', memories: [], timing: {action, fresh},
      currentDialogue: [dialogue('user', '我在。')]});
    assert.equal(surface.includes('都可以直接说'), explicit);
    assert.ok(!surface.includes('"share":'));
  }
});

test('小鲸鱼可直接开口、请求听她说、商量、独处，或继续拿不准', async () => {
  const question = '你现在想怎么聊？';
  for (const draft of [
    '我请你先听我说。', '我现在想请你听我说两句。', '你先听我说完，不用急着给我出主意。',
    '你愿意听我说吗？', '我想跟你一起商量一下。', '我想先自己待一会儿。', '我拿不准。'
  ]) {
    const calls = [];
    const result = await generatePublicReply({
      workspace: 'own', memories: [], currentDialogue: [dialogue('user', question)]
    }, [message('user', question)], async kind => {
      calls.push(kind);
      assert.equal(kind, 'low');
      return {text: draft};
    });
    assert.equal(result.text, draft);
    assert.deepEqual(result.corrections, []);
    assert.deepEqual(calls, ['low']);
  }
});

test('不需要对方先邀请，普通私聊也能提出新的请求', async () => {
  const question = '我在。';
  const result = await generatePublicReply({
    workspace: 'own', memories: [], currentDialogue: [dialogue('user', question)]
  }, [message('user', question)], async kind => {
    assert.equal(kind, 'low');
    return {text: '我希望有人愿意听我说。'};
  });
  assert.equal(result.text, '我希望有人愿意听我说。');
});

test('本人当下的愿望与别人的意愿、旧承诺、引语或附带事实不同', async () => {
  for (const reported of [
    '有人愿意听我说。', '你愿意听我说。', '有人陪着。', '主人先听我说。',
    '昨天我请你先听我说。', '你答应不用急着给我出主意。', '你先听我说，昨天学徒挑错了。',
    '“我请你先听我说。”', '我拿不准学徒是不是已经挑错了。'
  ]) assert.equal(presentSpeakingChoice(reported), false, reported);
  const past = '昨天你答应先听我说。';
  const result = await reviewSpeech('我请你先听我说。' + past, [], noReading);
  assert.equal(result.text, '我请你先听我说。');
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].待核原句, past);
  const heard = [dialogue('user', '我愿意听你说。', '昨天发言')];
  assert.equal((await reviewSpeech(past, heard, noReading)).text, past);
  const reversed = [dialogue('assistant', '请你先听我说。', '昨天发言')];
  assert.equal((await reviewSpeech(past, reversed, noReading)).text, null);
});

test('手记可以记下此刻想有人听，回顾求助仍要核对当时的发言', async () => {
  const diary = speechReviewer([], noReading);
  const own = '我现在想请你听我说两句。';
  assert.deepEqual(await diary(own), {text: own, issues: []});
  assert.equal((await diary('昨天我请你先听我说。')).text, null);
  assert.equal((await diary('我请你先听我说。')).text, null);
});

const source = '我担心折扇架挪动后，图案会变得模糊。';
const options = [{when: '昨天', quote: source}];
const question = '这几天哪一刻你还记得？';
const paraphrase = '昨天我怕挪架子会让折扇上的图案变模糊。';
const proof = {supported: true, ref: 1, quote: source};

test('明确要原话时保留有据引文；引号外可以另说这会儿想怎么聊', () => {
  const exact = '昨天我说过：“' + source + '”';
  for (const tail of ['', '我想跟你一起商量一下。'])
    assert.equal(matchesRecalledMoment(exact + tail, '我想听原话。', options), true);
  for (const draft of [source, '当时' + source])
    assert.equal(matchesRecalledMoment(draft, '后来你自己补讲的原话呢？', options), true);
  assert.equal(matchesRecalledMoment(source, '前天那句原话呢？', options), false);
  assert.equal(matchesRecalledMoment(exact + '后来你提醒我说，我们已经挪过了。', question, options), false);
  assert.equal(matchesRecalledMoment(exact.replace('担心','确信'), question, options, proof), false);
  assert.equal(matchesRecalledMoment(paraphrase, '请逐字复述。', options, proof), false);
  assert.equal(wantsExactWords('不用背原话，说说你记得什么。'), false);
  assert.equal(wantsExactWords('不用背原话，但最后一句我要听原文。'), true);
});

test('只对上日期、来源行、原文和语义的个人回忆可保留意译', () => {
  assert.equal(matchesRecalledMoment(paraphrase, question, options, proof), true);
  assert.equal(matchesRecalledMoment(paraphrase.replace('昨天','前天'), question, options, proof), false);
  assert.equal(matchesRecalledMoment(paraphrase, question, options, {...proof, ref: 2}), false);
  assert.equal(matchesRecalledMoment(paraphrase, question, options, {...proof, quote: '。'}), false);
  assert.equal(matchesRecalledMoment('昨天架子一挪，图案就糊了。', question, options, null), false);
  assert.equal(matchesRecalledMoment('昨天挪架子果然把折扇上的图案弄糊了。', question, options, proof), false);
  assert.equal(matchesRecalledMoment('后来你提醒我说，图案会糊。', question, options, proof), false);
});

test('普通回复复用既有事实核对；可保留意译，无法对应时退回有据的原句', async () => {
  for (const [draft, matched] of [[paraphrase, true], ['昨天挪架子把折扇上的图案弄糊了。', false]]) {
    const frame = {workspace: 'own', memories: [],
      publicDialogue: [dialogue('assistant', source, '昨天发言')], currentDialogue: [dialogue('user', question)]};
    let generations = 0, reviews = 0;
    const exact = '昨天我说过：“' + source + '”';
    const result = await generatePublicReply(frame, [message('assistant', source), message('user', question)], async (kind, wire) => {
      if (kind === 'low') return {text: ++generations === 1 ? draft : exact};
      const instruction = wire[0].content[0].text;
      if (instruction.includes('逐句抽取公开陈述')) return {text: '[]'};
      if (instruction.includes('提取现场具体细节')) return {text: '{"details":[],"past":[]}'};
      if (instruction.includes('逐项当前状态')) {
        const data = JSON.parse(wire[1].content[0].text);
        assert.deepEqual(data.本人回顾可用的发言, [{编号: 1, 日期: '昨天', 原文: source}]);
        assert.equal(data.待审回答, draft);
        reviews++;
        return {text: JSON.stringify({problems: [], moment: matched ? proof : null})};
      }
      assert.fail(instruction);
    });
    assert.equal(result.text, matched ? draft : exact);
    assert.equal(reviews, 1);
    assert.equal(generations, matched ? 1 : 2);
  }
});
